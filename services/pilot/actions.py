from datetime import date
from pathlib import Path
from typing import Literal
from uuid import UUID, uuid4

from fastapi import FastAPI, HTTPException
from pydantic import Field
from sqlalchemy import Engine, text

from notes import Strict


class Change(Strict):
    version: int = Field(ge=0)
    owner: str | None = Field(max_length=100)
    due_date: date | None
    status: Literal["todo", "in_progress", "done", "dismissed"]


class Start(Change):
    summary_id: UUID
    summary_version: int
    item_no: int = Field(ge=0, lt=100)


def routes(
    app: FastAPI, base: str, protected: list, db: Engine, scope: dict, folder: Path
):
    @app.get(base, dependencies=protected)
    def actions():
        with db.connect() as con:
            rows = con.execute(
                text("""SELECT s.id AS summary_id,s.version AS summary_version,s.meeting_id,
                (i.num-1)::int AS item_no,i.val->>'text' AS title,i.val->'evidence_segment_ids' AS sources,
                a.id,a.status,coalesce(a.version,0) AS version,
                CASE WHEN a.id IS NULL THEN i.val->>'owner' ELSE a.owner END AS owner,
                CASE WHEN a.id IS NULL THEN i.val->>'due_date' ELSE a.due_date::text END AS due_date
                FROM summaries s CROSS JOIN LATERAL jsonb_array_elements(s.items) WITH ORDINALITY AS i(val,num)
                LEFT JOIN action_reviews a ON a.workspace_id=s.workspace_id AND a.actor_id=s.actor_id AND a.summary_id=s.id AND a.item_no=i.num-1
                WHERE s.workspace_id=:w AND s.actor_id=:a AND s.review_status='approved' AND s.status='succeeded' AND i.val->>'kind'='action'
                ORDER BY s.requested_at DESC,i.num"""),
                scope,
            ).mappings()
            return [
                dict(row)
                for row in rows
                if not (folder / f"{row['meeting_id']}.deleted").exists()
            ]

    @app.post(base, dependencies=protected, status_code=201)
    def start(body: Start):
        if body.version != 0:
            raise HTTPException(409)
        with db.begin() as con:
            params = scope | body.model_dump() | {"id": uuid4()}
            row = (
                con.execute(
                    text("""SELECT meeting_id,revision_id,items FROM summaries
                WHERE workspace_id=:w AND actor_id=:a AND id=:summary_id AND version=:summary_version
                AND review_status='approved' AND status='succeeded' FOR UPDATE"""),
                    params,
                )
                .mappings()
                .first()
            )
            if (
                not row
                or body.item_no >= len(row["items"])
                or (folder / f"{row['meeting_id']}.deleted").exists()
            ):
                raise HTTPException(404)
            item = row["items"][body.item_no]
            if item["kind"] != "action":
                raise HTTPException(422)
            created = con.scalar(
                text("""INSERT INTO action_reviews(id,workspace_id,actor_id,meeting_id,revision_id,summary_id,item_no,segment_id,owner,due_date,status)
                VALUES(:id,:w,:a,:m,:r,:summary_id,:item_no,:segment,:owner,:due_date,:status)
                ON CONFLICT DO NOTHING RETURNING id"""),
                params
                | {
                    "m": row["meeting_id"],
                    "r": row["revision_id"],
                    "segment": item["evidence_segment_ids"][0],
                },
            )
            if not created:
                raise HTTPException(409)
            return {"id": created, "version": 1}

    @app.patch(base + "/{aid}", dependencies=protected)
    def update(aid: UUID, body: Change):
        with db.begin() as con:
            row = (
                con.execute(
                    text("""UPDATE action_reviews SET version=version+1,owner=:owner,due_date=:due_date,status=:status
                WHERE workspace_id=:w AND actor_id=:a AND id=:id AND version=:version RETURNING meeting_id,version"""),
                    scope | body.model_dump() | {"id": aid},
                )
                .mappings()
                .first()
            )
            if not row or (folder / f"{row['meeting_id']}.deleted").exists():
                raise HTTPException(409)
            return {"id": aid, "version": row["version"]}
