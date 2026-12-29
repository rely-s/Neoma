import asyncio
import json
import logging
import subprocess
import sys
from contextlib import asynccontextmanager
from datetime import datetime
from pathlib import Path
from typing import Literal
from uuid import UUID, uuid4

from fastapi import BackgroundTasks, FastAPI, HTTPException
from pydantic import BaseModel, ConfigDict
from sqlalchemy import Engine, text
from sqlalchemy.exc import SQLAlchemyError

from model import MODEL, REVISION
from notes import Generate
from summary_service import Summaries
from topics import Discover, TopicService


class Analysis(BaseModel):
    model_config = ConfigDict(extra="forbid")
    stages: list[Literal["transcribe"]]
    notice_version: Literal["pilot-2"]
    attested: Literal[True]
    attested_at: datetime


class Jobs:
    def __init__(self, db: Engine, folder: Path, workspace: str, owner: str):
        self.db = db
        self.folder = folder
        self.scope = {"w": workspace, "a": owner}
        self.notes = Summaries(db, self.scope)
        self.topics = TopicService(self.notes)
        self.child: subprocess.Popen | None = None

    def verified(self, mid: UUID) -> dict:
        def read(ext: str) -> dict:
            path = self.folder / f"{mid}.{ext}"
            if not path.is_file():
                raise HTTPException(404)
            return json.loads(path.read_text(encoding="utf8"))

        receipt = read("receipt")
        consent = read("consent")
        audio = self.folder / f"{UUID(receipt['upload_id'])}.audio"
        if not (
            consent["attested"]
            and consent["actor_id"] == self.scope["a"]
            and receipt["verified"]
            and audio.is_file()
            and audio.stat().st_size == receipt["bytes"]
        ):
            raise HTTPException(404)
        return receipt

    def enqueue(self, mid: UUID, at: datetime) -> None:
        r = self.verified(mid)
        with self.db.begin() as con:
            con.execute(
                text("""INSERT INTO asr_jobs(workspace_id,actor_id,meeting_id,upload_id,duration_ms,job_id,consent_version,attested_at)
                VALUES(:w,:a,:m,:u,:duration_ms,:job,'pilot-2',:at)
                ON CONFLICT(workspace_id,meeting_id) DO NOTHING"""),
                self.scope
                | {
                    "m": mid,
                    "job": uuid4(),
                    "at": at,
                    "u": r["upload_id"],
                    "duration_ms": r["duration_ms"],
                },
            )

    def claim(self) -> dict | None:
        with self.db.begin() as con:
            con.execute(
                text("""UPDATE asr_jobs SET status='failed',error_code='LEASE_EXPIRED'
                WHERE workspace_id=:w AND actor_id=:a AND status='running' AND lease_until<now() AND attempts>=3"""),
                self.scope,
            )
            row = (
                con.execute(
                    text("""UPDATE asr_jobs SET status='running',attempts=attempts+1,
                generation=generation+1,lease_until=now()+interval '31 minutes'
                WHERE job_id=(SELECT job_id FROM asr_jobs WHERE workspace_id=:w AND actor_id=:a
                AND (status='pending' OR (status='running' AND lease_until<now() AND attempts<3))
                ORDER BY created_at LIMIT 1 FOR UPDATE SKIP LOCKED)
                RETURNING meeting_id as m,upload_id as u,generation as g,duration_ms"""),
                    self.scope,
                )
                .mappings()
                .first()
            )
            return self.scope | dict(row) if row else None

    def publish(self, job: dict, result: dict | None, error: str | None = None) -> None:
        args = job | {
            "rev": uuid4(),
            "model": MODEL,
            "version": REVISION,
            "error": error,
            "state": "failed" if error else "succeeded",
        }
        with self.db.begin() as con:
            updated = con.execute(
                text("""UPDATE asr_jobs SET status=:state,error_code=:error,lease_until=NULL
                WHERE workspace_id=:w AND actor_id=:a AND meeting_id=:m AND generation=:g AND status='running'"""),
                args,
            )
            if updated.rowcount != 1 or result is None:
                return
            con.execute(
                text("""INSERT INTO transcript_revisions(workspace_id,meeting_id,id,model,model_revision,language)
                VALUES(:w,:m,:rev,:model,:version,:language)"""),
                args | {"language": result["language"]},
            )
            rows = [
                args | s | {"id": uuid4(), "seq": i}
                for i, s in enumerate(result["segments"])
            ]
            if rows:
                con.execute(
                    text("""INSERT INTO transcript_segments(workspace_id,meeting_id,revision_id,segment_id,seq,start_ms,end_ms,text)
                VALUES(:w,:m,:rev,:id,:seq,:start_ms,:end_ms,:text)"""),
                    rows,
                )

    def process(self, job: dict) -> None:
        try:
            r = self.verified(job["m"])
            if UUID(r["upload_id"]) != job["u"]:
                raise HTTPException(404)
            with subprocess.Popen(
                [
                    sys.executable,
                    str(Path(__file__).with_name("asr.py")),
                    str(self.folder / f"{job['u']}.audio"),
                    str(job["duration_ms"]),
                ],
                stdin=subprocess.DEVNULL,
                stdout=subprocess.PIPE,
                stderr=subprocess.DEVNULL,
            ) as child:
                self.child = child
                try:
                    raw, _ = child.communicate(timeout=1800)
                except subprocess.TimeoutExpired:
                    child.kill()
                    child.communicate()
                    raise
                finally:
                    self.child = None
                if child.returncode:
                    raise RuntimeError
            self.verified(job["m"])
            self.publish(job, json.loads(raw))
        except (
            RuntimeError,
            ValueError,
            KeyError,
            TypeError,
            HTTPException,
            SQLAlchemyError,
            OSError,
            subprocess.SubprocessError,
        ) as err:
            self.publish(
                job,
                None,
                "ASR_TIMEOUT"
                if isinstance(err, subprocess.TimeoutExpired)
                else "ASR_FAILED",
            )

    async def run(self) -> None:
        while True:
            try:
                job = await asyncio.to_thread(self.claim)
                if job:
                    await asyncio.to_thread(self.process, job)
                    continue
            except SQLAlchemyError:
                logging.getLogger(__name__).warning("ASR_QUEUE_UNAVAILABLE")
            await asyncio.sleep(1)

    @asynccontextmanager
    async def lifespan(self, app: FastAPI):
        # Only one API owns this dedicated pg_ctl cluster.
        with self.db.begin() as con:
            con.execute(
                text(
                    "UPDATE asr_jobs SET lease_until=now() WHERE workspace_id=:w AND actor_id=:a AND status='running'"
                ),
                self.scope,
            )
            self.notes.recover(con)
            self.topics.recover(con)
        task = asyncio.create_task(self.run())
        fit = asyncio.create_task(self.topics.run())
        try:
            yield
        finally:
            task.cancel()
            fit.cancel()
            self.topics.stop()
            child = self.child
            if child and child.poll() is None:
                child.terminate()
            await asyncio.gather(task, fit, return_exceptions=True)

    def routes(self, app: FastAPI, base: str, protected: list) -> None:
        self.notes.routes(app, base, protected)
        self.topics.routes(app, base, protected)

        @app.post(base + "/analysis", dependencies=protected, status_code=202)
        def analyze(
            mid: UUID, body: Analysis | Generate | Discover, tasks: BackgroundTasks
        ):
            if isinstance(body, Discover):
                return self.topics.begin(mid, body)
            if isinstance(body, Generate):
                return self.notes.begin(mid, body, tasks)
            if body.stages != ["transcribe"] or not body.attested_at.tzinfo:
                raise HTTPException(422)
            self.enqueue(mid, body.attested_at)
            return status(mid)

        @app.get(base + "/jobs", dependencies=protected)
        def status(mid: UUID):
            with self.db.connect() as con:
                row = (
                    con.execute(
                        text("""SELECT job_id,status,error_code FROM asr_jobs
                    WHERE workspace_id=:w AND actor_id=:a AND meeting_id=:m"""),
                        self.scope | {"m": mid},
                    )
                    .mappings()
                    .first()
                )
                if not row:
                    self.verified(mid)
                    return {"meeting_status": "draft", "stages": []}
                extra = (
                    self.notes.stage(con, mid) + self.topics.stage(con, mid)
                    if row["status"] == "succeeded"
                    else []
                )
                return {
                    "meeting_status": {
                        "pending": "queued",
                        "running": "processing",
                        "failed": "failed",
                        "succeeded": (
                            "partial"
                            if any(e["status"] == "failed" for e in extra)
                            else "ready"
                        ),
                        "cancelled": "draft",
                    }[row["status"]],
                    "stages": [dict(row) | {"stage": "transcribe", "progress": None}]
                    + extra,
                }

        def update(mid: UUID, jid: UUID, retry: bool):
            with self.db.begin() as con:
                row = con.execute(
                    text("""UPDATE asr_jobs SET status=:state,error_code=NULL,generation=generation+1,attempts=0,lease_until=NULL
                    WHERE workspace_id=:w AND actor_id=:a AND meeting_id=:m AND job_id=:j AND status IN (:s1,:s2)"""),
                    self.scope
                    | {
                        "m": mid,
                        "j": jid,
                        "state": "pending" if retry else "cancelled",
                        "s1": "failed" if retry else "pending",
                        "s2": "cancelled" if retry else "running",
                    },
                )
                if row.rowcount != 1:
                    raise HTTPException(409)
            return status(mid)

        @app.post(base + "/jobs/{jid}/retry", dependencies=protected)
        def retry(mid: UUID, jid: UUID):
            return update(mid, jid, True)

        @app.post(base + "/jobs/{jid}/cancel", dependencies=protected)
        def cancel(mid: UUID, jid: UUID):
            if self.topics.cancel(mid, jid) or self.notes.cancel(mid, jid):
                return status(mid)
            return update(mid, jid, False)

        @app.get(base + "/transcript", dependencies=protected)
        def transcript(mid: UUID):
            with self.db.connect() as con:
                args = self.scope | {"m": mid}
                row = (
                    con.execute(
                        text("""SELECT r.id AS revision_id,r.language,r.model,r.model_revision
                    FROM transcript_revisions r JOIN asr_jobs j USING(workspace_id,meeting_id)
                    WHERE j.workspace_id=:w AND j.actor_id=:a AND j.meeting_id=:m AND j.status='succeeded'"""),
                        args,
                    )
                    .mappings()
                    .first()
                )
                if not row:
                    raise HTTPException(404)
                segments = con.execute(
                    text("""SELECT segment_id,start_ms,end_ms,text FROM transcript_segments
                    WHERE workspace_id=:w AND meeting_id=:m AND revision_id=:revision_id ORDER BY seq"""),
                    args | dict(row),
                ).mappings()
                return dict(row) | {"segments": [dict(s) for s in segments]}
