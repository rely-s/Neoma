import asyncio
import json
import logging
import subprocess
import sys
from contextlib import asynccontextmanager
from datetime import UTC, datetime
from pathlib import Path
from threading import Lock
from typing import Literal
from uuid import UUID, uuid4

from fastapi import BackgroundTasks, FastAPI, HTTPException
from pydantic import BaseModel, ConfigDict
from sqlalchemy import Engine, text
from sqlalchemy.exc import SQLAlchemyError

from model import MODEL, REVISION
from notes import Generate
from recurring import Evolution, Recurring
from summary_service import Summaries
from topics import Discover, TopicService
from worker_slot import WorkerSlot


class Analysis(BaseModel):
    model_config = ConfigDict(extra="forbid")
    stages: list[Literal["transcribe"]]
    language: Literal["auto", "id", "en"] = "auto"
    notice_version: Literal["pilot-2", "pilot-3"]
    attested: Literal[True]
    attested_at: datetime


class Jobs:
    def __init__(self, db: Engine, folder: Path, workspace: str, owner: str):
        self.lifecycle = Lock()
        self.db = db
        self.folder = folder
        self.scope = {"w": workspace, "a": owner}
        self.evolution = Evolution(db, self.scope, folder)
        self.recurring = Recurring(db, self.scope, folder)
        self.notes = Summaries(db, self.scope)
        self.topics = TopicService(self.notes, folder)
        self.preview = WorkerSlot(folder)
        self.worker = WorkerSlot(folder)
        self.upload_lock = asyncio.Lock()

    def purge(self, mid: UUID) -> str:
        with self.lifecycle:
            marker = self.folder / f"{mid}.deleted"
            if not marker.exists():
                consent = self.folder / f"{mid}.consent"
                if (
                    not consent.exists()
                    or json.loads(consent.read_text())["actor_id"] != self.scope["a"]
                ):
                    raise HTTPException(404)
                tmp = marker.with_suffix(".pending")
                tmp.write_text(str(uuid4()))
                tmp.replace(marker)
            self.evolution.invalidate(mid)
            self.recurring.invalidate(mid)
            self.preview.stop(mid)
            self.worker.stop(mid)
            self.topics.worker.stop(mid)
            with self.db.begin() as con:
                con.execute(
                    text(
                        "DELETE FROM issue_reviews WHERE workspace_id=:w AND actor_id=:a AND :m=ANY(meeting_ids)"
                    ),
                    self.scope | {"m": mid},
                )
                con.execute(
                    text(
                        "DELETE FROM asr_jobs WHERE workspace_id=:w AND actor_id=:a AND meeting_id=:m"
                    ),
                    self.scope | {"m": mid},
                )
            for ext in ("session", "receipt"):
                path = self.folder / f"{mid}.{ext}"
                if path.exists():
                    uid = UUID(json.loads(path.read_text(encoding="utf8"))["upload_id"])
                    (self.folder / f"{uid}.audio").unlink(missing_ok=True)
                    path.unlink()
            for ext in ("meeting", "consent", "tmp"):
                (self.folder / f"{mid}.{ext}").unlink(missing_ok=True)
            return marker.read_text()

    def verified(self, mid: UUID) -> dict:
        if (self.folder / f"{mid}.deleted").exists():
            raise HTTPException(404)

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
        return receipt | {"manual": consent.get("notice_version") == "pilot-3"}

    def enqueue(
        self, mid: UUID, at: datetime, version: str = "pilot-2", language: str = "auto"
    ) -> None:
        with self.lifecycle, self.db.begin() as con:
            r = self.verified(mid)
            if (version == "pilot-3") != r["manual"]:
                raise HTTPException(409)
            con.execute(
                text("""INSERT INTO asr_jobs(workspace_id,actor_id,meeting_id,upload_id,duration_ms,job_id,consent_version,attested_at,requested_language)
                VALUES(:w,:a,:m,:u,:duration_ms,:job,:version,:at,:language)
                ON CONFLICT(workspace_id,meeting_id) DO NOTHING"""),
                self.scope
                | {
                    "m": mid,
                    "job": uuid4(),
                    "at": at,
                    "version": version,
                    "language": language,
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
                RETURNING meeting_id as m,upload_id as u,generation as g,duration_ms,requested_language"""),
                    self.scope,
                )
                .mappings()
                .first()
            )
            return self.scope | dict(row) if row else None

    def publish(self, job: dict, result: dict | None, error: str | None = None) -> None:
        args = job | {
            "rev": uuid4(),
            "model": (result or {}).get("model", MODEL),
            "version": (result or {}).get("model_revision", REVISION),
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
            with self.worker.launch(
                job["m"],
                None,
                [
                    sys.executable,
                    str(Path(__file__).with_name("asr.py")),
                    str(self.folder / f"{job['u']}.audio"),
                    str(job["duration_ms"]),
                    job["requested_language"],
                ],
                stdin=subprocess.DEVNULL,
                stdout=subprocess.PIPE,
                stderr=subprocess.DEVNULL,
            ) as child:
                try:
                    raw, _ = child.communicate(timeout=1800)
                except subprocess.TimeoutExpired:
                    child.kill()
                    child.communicate()
                    raise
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

    def expire(self, now: datetime) -> None:
        for path in self.folder.glob("*.receipt"):
            try:
                deadline = json.loads(path.read_text(encoding="utf8")).get("expires_at")
                if deadline and datetime.fromisoformat(deadline) <= now:
                    self.purge(UUID(path.stem))
            except (
                ValueError,
                TypeError,
                KeyError,
                HTTPException,
                SQLAlchemyError,
                OSError,
            ):
                logging.getLogger(__name__).warning("RETENTION_RETRY")

    async def retention(self) -> None:
        while True:
            await asyncio.sleep(3600)
            async with self.upload_lock:
                await asyncio.to_thread(self.expire, datetime.now(UTC))

    @asynccontextmanager
    async def lifespan(self, app: FastAPI):
        for marker in self.folder.glob("*.deleted"):
            self.purge(UUID(marker.stem))
        self.expire(datetime.now(UTC))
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
        cleanup = asyncio.create_task(self.retention())
        task = asyncio.create_task(self.run())
        fit = asyncio.create_task(self.topics.run())
        try:
            yield
        finally:
            task.cancel()
            fit.cancel()
            cleanup.cancel()
            self.evolution.worker.stop()
            self.recurring.worker.stop()
            self.topics.worker.stop()
            self.preview.stop()
            self.worker.stop()
            await asyncio.gather(task, fit, cleanup, return_exceptions=True)

    def routes(self, app: FastAPI, base: str, protected: list) -> None:
        def invalidate():
            self.evolution.invalidate()
            self.recurring.invalidate()

        self.notes.routes(app, base, protected, invalidate)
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
            self.enqueue(mid, body.attested_at, body.notice_version, body.language)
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
                    receipt = self.verified(mid)
                    return {
                        "meeting_status": "draft",
                        "stages": [],
                        "manual": receipt["manual"],
                    }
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
