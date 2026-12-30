import http.client
import json
from collections.abc import Callable
from typing import Literal
from uuid import UUID, uuid4

from fastapi import BackgroundTasks, FastAPI, HTTPException, Response
from sqlalchemy import Connection, Engine, text
from sqlalchemy.exc import SQLAlchemyError

import notes

SCOPE = "workspace_id=:w AND actor_id=:a AND meeting_id=:m AND revision_id=:r"


class Summaries:
    def __init__(self, db: Engine, scope: dict):
        self.db = db
        self.scope = scope

    def recover(self, con: Connection):
        # Never replay an external request after a crash.
        con.execute(
            text(
                "UPDATE summaries SET status='failed',error_code='INTERRUPTED' WHERE workspace_id=:w AND actor_id=:a AND status='running'"
            ),
            self.scope,
        )

    def sources(self, con: Connection, mid: UUID) -> tuple[dict, dict]:
        args = self.scope | {"m": mid}
        rev = con.scalar(
            text("""SELECT r.id FROM transcript_revisions r JOIN asr_jobs j USING(workspace_id,meeting_id)
            WHERE j.workspace_id=:w AND j.actor_id=:a AND j.meeting_id=:m AND j.status='succeeded'
            ORDER BY r.revision_no DESC LIMIT 1"""),
            args,
        )
        if not rev:
            raise HTTPException(404)
        args["r"] = rev
        rows = con.execute(
            text("""SELECT segment_id,start_ms,end_ms,text FROM transcript_segments
            WHERE workspace_id=:w AND meeting_id=:m AND revision_id=:r ORDER BY seq"""),
            args,
        ).mappings()
        return args, {s["segment_id"]: dict(s) for s in rows}

    def read(self, con: Connection, args: dict, lock: bool = False):
        return (
            con.execute(
                text(
                    "SELECT id,job_id,status,version,provider,provider_model,revision_id,review_status,items,error_code,rejected FROM summaries WHERE "
                    + SCOPE
                    + (" FOR UPDATE" if lock else "")
                ),
                args,
            )
            .mappings()
            .first()
        )

    def begin(self, mid: UUID, body: notes.Generate, tasks: BackgroundTasks):
        external = body.provider == "gemini"
        model = notes.enabled_model() if external else "excerpts-v1"
        if (
            not model
            or body.provider_opt_in != external
            or external != bool(body.selected)
        ):
            raise HTTPException(403)
        with self.db.begin() as con:
            args, sources = self.sources(con, mid)
            if args["r"] != body.revision_id:
                raise HTTPException(409)
            if not sources or not set(body.selected).issubset(sources):
                raise HTTPException(422)
            args.update(
                job=body.idempotency_key,
                sid=uuid4(),
                p=body.provider,
                model=model,
                opt=external,
                v=notes.VERSION,
                selected=body.selected,
            )
            started = con.scalar(
                text("""INSERT INTO summaries(workspace_id,meeting_id,revision_id,id,actor_id,job_id,status,provider,provider_model,prompt_version,provider_opt_in,notice_version,selected)
                  VALUES(:w,:m,:r,:sid,:a,:job,'running',:p,:model,:v,:opt,:v,CAST(:selected AS uuid[]))
                  ON CONFLICT(workspace_id,meeting_id,revision_id) DO UPDATE SET
                  job_id=:job,status='running',provider=:p,provider_model=:model,provider_opt_in=:opt,
                  requested_at=now(),selected=excluded.selected,error_code=NULL,notice_version=:v,prompt_version=:v
                  WHERE summaries.actor_id=:a AND summaries.status IN ('failed','cancelled') AND summaries.job_id<>:job
                  RETURNING id"""),
                args,
            )
            if not started:
                row = self.read(con, args)
                if not row or row["job_id"] != body.idempotency_key:
                    raise HTTPException(409)
                return {"job_id": body.idempotency_key}
            args["sid"] = started
        tasks.add_task(self.run, args)
        return {"job_id": body.idempotency_key}

    def store(
        self,
        con: Connection,
        args: dict,
        items: list[notes.Item],
        sources: dict,
        approved: bool,
        tokens: int | None = None,
        rejected: int | None = None,
    ):
        refs = []
        for i, item in enumerate(items):
            for sid in item.evidence_segment_ids:
                if sid not in sources:
                    raise HTTPException(422)
                refs.append(args | {"n": i, "source": sid})
        con.execute(
            text(
                """DELETE FROM summary_evidence WHERE workspace_id=:w AND meeting_id=:m AND revision_id=:r AND summary_id=:sid"""
            ),
            args,
        )
        con.execute(
            text("""INSERT INTO summary_evidence(workspace_id,meeting_id,revision_id,summary_id,item_no,segment_id)
            VALUES(:w,:m,:r,:sid,:n,:source)"""),
            refs,
        )
        con.execute(
            text(
                """UPDATE summaries SET version=version+1,status='succeeded',review_status=:review,items=CAST(:payload AS jsonb),
          usage_tokens=coalesce(:usage,usage_tokens),rejected=coalesce(:bad,rejected) WHERE """
                + SCOPE
                + " AND id=:sid"
            ),
            args
            | {
                "review": "approved" if approved else "draft",
                "payload": json.dumps([i.model_dump(mode="json") for i in items]),
                "usage": tokens,
                "bad": rejected,
            },
        )

    def run(self, args: dict):
        def active():
            with self.db.connect() as con:
                return bool(
                    con.scalar(
                        text(
                            "SELECT 1 FROM summaries WHERE "
                            + SCOPE
                            + " AND status='running' AND job_id=:job AND provider_opt_in"
                        ),
                        args,
                    )
                )

        try:
            with self.db.connect() as con:
                scope, sources = self.sources(con, args["m"])
                if scope["r"] != args["r"]:
                    raise ValueError
            if args["opt"]:
                selected = set(args["selected"])
                items, tokens, bad = notes.generate(
                    args["model"],
                    [s for k, s in sources.items() if k in selected],
                    active,
                )
            else:
                items, tokens, bad = notes.highlights(list(sources.values())), 0, 0
            with self.db.begin() as con:
                row = self.read(con, args, True)
                if (
                    not row
                    or row["job_id"] != args["job"]
                    or row["status"] != "running"
                ):
                    return
                latest, current = self.sources(con, args["m"])
                if latest["r"] != args["r"]:
                    raise ValueError
                self.store(con, args, items, current, False, tokens, bad)
        except (
            ValueError,
            KeyError,
            TypeError,
            IndexError,
            AttributeError,
            OSError,
            http.client.HTTPException,
            SQLAlchemyError,
            HTTPException,
        ):
            with self.db.begin() as con:
                con.execute(
                    text(
                        "UPDATE summaries SET status='failed',error_code='SUMMARY_FAILED' WHERE "
                        + SCOPE
                        + " AND job_id=:job AND status='running'"
                    ),
                    args,
                )

    def stage(self, con: Connection, mid: UUID):
        row = (
            con.execute(
                text("""SELECT s.job_id, s.status, s.error_code
            FROM summaries s JOIN transcript_revisions r
            ON r.id=s.revision_id AND r.workspace_id=s.workspace_id AND r.meeting_id=s.meeting_id
            WHERE s.workspace_id=:w AND s.actor_id=:a AND s.meeting_id=:m
            ORDER BY r.revision_no DESC LIMIT 1"""),
                self.scope | {"m": mid},
            )
            .mappings()
            .first()
        )
        return [dict(row) | {"stage": "summary", "progress": None}] if row else []

    def cancel(self, mid: UUID, jid: UUID) -> bool:
        with self.db.begin() as con:
            return bool(
                con.execute(
                    text("""UPDATE summaries SET status='cancelled'
                WHERE workspace_id=:w AND actor_id=:a AND meeting_id=:m AND job_id=:job AND status='running'"""),
                    self.scope | {"m": mid, "job": jid},
                ).rowcount
            )

    def routes(
        self, app: FastAPI, base: str, protected: list, invalidate: Callable[[], None]
    ):
        @app.get(base + "/summary", dependencies=protected)
        def summary(mid: UUID):
            with self.db.connect() as con:
                args, _ = self.sources(con, mid)
                return {
                    "summary": self.read(con, args),
                    "gemini_model": notes.enabled_model(),
                }

        @app.patch(base + "/summary/{sid}", dependencies=protected)
        def edit(mid: UUID, sid: UUID, body: notes.Edit):
            with self.db.begin() as con:
                args, sources = self.sources(con, mid)
                row = self.read(con, args, True)
                if not row or row["id"] != sid:
                    raise HTTPException(404)
                if row["status"] != "succeeded" or row["version"] != body.base_version:
                    raise HTTPException(409)
                if body.approve == (body.edits is not None):
                    raise HTTPException(422)
                items = body.edits or [
                    notes.Item.model_validate(i) for i in row["items"]
                ]
                self.store(con, args | {"sid": sid}, items, sources, body.approve)
                result = self.read(con, args)
            invalidate()
            return result

        @app.get(base + "/export", dependencies=protected)
        def export(mid: UUID, format: Literal["md", "txt"]):
            with self.db.connect() as con:
                args, sources = self.sources(con, mid)
                row = self.read(con, args)
                if not row or row["status"] != "succeeded":
                    raise HTTPException(404)
                return Response(
                    notes.export_notes(row, sources, format == "md"),
                    media_type="text/plain",
                    headers={
                        "Content-Disposition": f'attachment; filename="neoma-{mid}.{format}"',
                        "X-Content-Type-Options": "nosniff",
                    },
                )
