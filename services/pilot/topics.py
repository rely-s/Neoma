"""Authenticated local topic jobs. One isolated encoder process at a time."""

import asyncio
import hashlib
import json
import logging
import math
import os
import subprocess
from pathlib import Path
from typing import Literal
from uuid import UUID, uuid4

from fastapi import FastAPI, HTTPException
from pydantic import BaseModel, ConfigDict
from sqlalchemy import Connection, text
from sqlalchemy.exc import SQLAlchemyError

from summary_service import Summaries
from windows_text import MINIMUM, VERSION, windows

ROOT = Path(__file__).resolve().parents[2] / "ml"
SCOPE = "workspace_id=:w AND actor_id=:a AND meeting_id=:m AND revision_id=:r"
STATES = {"ok": "succeeded", "unreliable": "succeeded", "insufficient_data": "skipped"}


class Discover(BaseModel):
    model_config = ConfigDict(extra="forbid")
    stages: tuple[Literal["topics"]]
    revision_id: UUID
    idempotency_key: UUID
    attested: Literal[True]


def corpus(rows: list[dict]) -> str:
    return hashlib.sha256(json.dumps(rows, sort_keys=True).encode()).hexdigest()


def validate(result: dict, n: int) -> None:
    assignments = result["assignments"]
    labels = [a["label"] for a in assignments]
    if len(labels) != n or any(type(i) is not int or i < -1 for i in labels):
        raise ValueError
    if (
        set(labels) - {-1} != {g["label"] for g in result["groups"]}
        or labels.count(-1) != result["metrics"]["noise"]
    ):
        raise ValueError
    if result["manifest"]["dimensions"] != 384 or result["state"] not in (
        "ok",
        "unreliable",
    ):
        raise ValueError
    for group in result["groups"]:
        if (
            group["count"] != labels.count(group["label"])
            or not group["terms"]
            or not group["representatives"]
            or any(
                not 0 <= i < n or labels[i] != group["label"]
                for i in group["representatives"]
            )
        ):
            raise ValueError
    if result["state"] == "ok":
        if not result["groups"] or labels.count(-1) > n * 0.4:
            raise ValueError
        for a in assignments:
            if len(a["xy"]) != 2 or not all(math.isfinite(x) for x in a["xy"]):
                raise ValueError


class TopicService:
    def __init__(self, notes: Summaries):
        self.notes = notes
        self.db = notes.db
        self.scope = notes.scope
        self.child = None
        self.active = None

    def current(self, con: Connection, mid: UUID):
        args, sources = self.notes.sources(con, mid)
        return args, windows(list(sources.values()))

    def begin(self, mid: UUID, body: Discover):
        with self.db.begin() as con:
            args, rows = self.current(con, mid)
            if args["r"] != body.revision_id:
                raise HTTPException(409)
            args.update(
                run=uuid4(),
                job=body.idempotency_key,
                n=len(rows),
                hash=corpus(rows),
                v=VERSION,
                state="pending" if len(rows) >= MINIMUM else "insufficient_data",
            )
            started = con.scalar(
                text("""INSERT INTO topic_runs(workspace_id,actor_id,meeting_id,revision_id,run_id,job_id,window_count,corpus_hash,segmenter,state)
            VALUES(:w,:a,:m,:r,:run,:job,:n,:hash,:v,:state) ON CONFLICT DO NOTHING RETURNING run_id"""),
                args,
            )
            if not started:
                existing = con.scalar(
                    text(
                        "SELECT job_id FROM topic_runs WHERE "
                        + SCOPE
                        + " AND (job_id=:job OR state NOT IN ('failed','cancelled')) ORDER BY created_at DESC LIMIT 1"
                    ),
                    args,
                )
                if not existing:
                    raise HTTPException(409)
                return {"job_id": existing}
            refs = [
                args | {"i": i, "sid": sid}
                for i, row in enumerate(rows)
                for sid in row["segment_ids"]
            ]
            if refs:
                con.execute(
                    text("""INSERT INTO topic_sources(workspace_id,meeting_id,revision_id,run_id,window_no,segment_id)
                VALUES(:w,:m,:r,:run,:i,:sid)"""),
                    refs,
                )
            return {"job_id": args["job"]}

    def stage(self, con: Connection, mid: UUID):
        row = (
            con.execute(
                text(
                    """SELECT job_id,state,error_code FROM topic_runs WHERE workspace_id=:w AND actor_id=:a AND meeting_id=:m ORDER BY created_at DESC LIMIT 1"""
                ),
                self.scope | {"m": mid},
            )
            .mappings()
            .first()
        )
        return (
            [
                {
                    "stage": "topics",
                    "status": STATES.get(row["state"], row["state"]),
                    "job_id": row["job_id"],
                    "error_code": row["error_code"],
                    "progress": None,
                }
            ]
            if row
            else []
        )

    def recover(self, con: Connection):
        con.execute(
            text(
                "UPDATE topic_runs SET state='pending' WHERE workspace_id=:w AND actor_id=:a AND state='running'"
            ),
            self.scope,
        )

    def claim(self):
        with self.db.begin() as con:
            row = (
                con.execute(
                    text("""UPDATE topic_runs SET state='running' WHERE job_id=(SELECT job_id FROM topic_runs
                WHERE workspace_id=:w AND actor_id=:a AND state='pending' ORDER BY created_at LIMIT 1 FOR UPDATE SKIP LOCKED)
                RETURNING meeting_id AS m, revision_id AS r, job_id AS job, corpus_hash AS hash"""),
                    self.scope,
                )
                .mappings()
                .first()
            )
            return self.scope | dict(row) if row else None

    def cancel(self, mid: UUID, jid: UUID) -> bool:
        with self.db.begin() as con:
            changed = con.execute(
                text(
                    """UPDATE topic_runs SET state='cancelled',completed_at=now() WHERE workspace_id=:w AND actor_id=:a AND meeting_id=:m AND job_id=:job AND state IN ('running','pending')"""
                ),
                self.scope | {"m": mid, "job": jid},
            ).rowcount
        if changed and self.active == jid:
            self.stop()
        return bool(changed)

    def stop(self):
        child = self.child
        if child and child.poll() is None:
            child.terminate()

    def process(self, job: dict):
        error = "TOPIC_FAILED"
        try:
            with self.db.connect() as con:
                args, rows = self.current(con, job["m"])
                if args["r"] != job["r"] or corpus(rows) != job["hash"]:
                    raise ValueError
            python = (
                ROOT
                / ".venv"
                / ("Scripts/python.exe" if os.name == "nt" else "bin/python")
            )
            if not python.exists() or not (ROOT / "weights").is_dir():
                error = "MODEL_MISSING"
                raise FileNotFoundError
            payload = json.dumps([s["text"] for s in rows]).encode()
            with subprocess.Popen(
                [str(python), str(ROOT / "discover.py")],
                stdin=subprocess.PIPE,
                stdout=subprocess.PIPE,
                stderr=subprocess.DEVNULL,
                env={
                    k: v
                    for k, v in os.environ.items()
                    if k.upper()
                    in {
                        "SYSTEMROOT",
                        "WINDIR",
                        "TEMP",
                        "TMP",
                        "PATH",
                        "USERPROFILE",
                        "APPDATA",
                        "LOCALAPPDATA",
                        "HOME",
                        "SYSTEMDRIVE",
                        "COMSPEC",
                        "PROCESSOR_ARCHITECTURE",
                        "NUMBER_OF_PROCESSORS",
                    }
                },
            ) as child:
                self.child = child
                self.active = job["job"]
                try:
                    raw, _ = child.communicate(payload, timeout=900)
                except subprocess.TimeoutExpired:
                    child.kill()
                    child.communicate()
                    error = "TOPIC_TIMEOUT"
                    raise
                finally:
                    self.active = None
                    self.child = None
                if child.returncode:
                    raise ValueError
            result = json.loads(raw)
            validate(result, len(rows))
            with self.db.begin() as con:
                args, latest = self.current(con, job["m"])
                if args["r"] != job["r"] or corpus(latest) != job["hash"]:
                    raise ValueError
                con.execute(
                    text(
                        "UPDATE topic_runs SET state=:state,result=CAST(:data AS jsonb),completed_at=now() WHERE "
                        + SCOPE
                        + " AND job_id=:job AND state='running'"
                    ),
                    job
                    | {
                        "state": result["state"],
                        "data": json.dumps(result, allow_nan=False),
                    },
                )
        except (
            ValueError,
            KeyError,
            TypeError,
            IndexError,
            OSError,
            HTTPException,
            subprocess.SubprocessError,
            SQLAlchemyError,
        ):
            with self.db.begin() as con:
                con.execute(
                    text(
                        "UPDATE topic_runs SET state='failed',error_code=:err,completed_at=now() WHERE "
                        + SCOPE
                        + " AND job_id=:job AND state='running'"
                    ),
                    job | {"err": error},
                )

    async def run(self):
        while True:
            try:
                job = await asyncio.to_thread(self.claim)
                if job:
                    await asyncio.to_thread(self.process, job)
                    continue
            except SQLAlchemyError:
                logging.getLogger(__name__).warning("TOPIC_QUEUE_UNAVAILABLE")
            await asyncio.sleep(2)

    def routes(self, app: FastAPI, base: str, protected: list):
        @app.get(base + "/topics", dependencies=protected)
        def topics(mid: UUID):
            with self.db.connect() as con:
                args, rows = self.current(con, mid)
                row = (
                    con.execute(
                        text(
                            "SELECT run_id,job_id,state,window_count,corpus_hash,segmenter,result,error_code,created_at,completed_at FROM topic_runs WHERE "
                            + SCOPE
                            + " ORDER BY created_at DESC LIMIT 1"
                        ),
                        args,
                    )
                    .mappings()
                    .first()
                )
                if not row:
                    return {
                        "revision_id": args["r"],
                        "state": "insufficient_data"
                        if len(rows) < MINIMUM
                        else "available",
                        "window_count": len(rows),
                        "minimum": MINIMUM,
                    }
                if row["corpus_hash"] != corpus(rows):
                    raise HTTPException(409)
                output = dict(row) | {"minimum": MINIMUM, "revision_id": args["r"]}
                if row["result"]:
                    output["windows"] = [
                        {k: v for k, v in rec.items() if k != "text"} for rec in rows
                    ]
                return output
