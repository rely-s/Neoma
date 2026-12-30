"""Single-process, opt-in analysis. Never persist excerpts or embeddings here."""

import json
import os
import re
import subprocess
from pathlib import Path
from threading import Lock
from typing import Literal
from uuid import UUID, uuid4, uuid5

from fastapi import BackgroundTasks, FastAPI, HTTPException
from pydantic import BaseModel, ConfigDict
from sqlalchemy import Engine, text
from sqlalchemy.exc import SQLAlchemyError

from evolution import aggregate, build_windows
from windows_text import MINIMUM
from worker_slot import WorkerSlot

ROOT = Path(__file__).resolve().parents[2] / "ml"
CUE = re.compile(
    r"\b(?:masalah|kendala|hambatan|gagal|terlambat|tertunda|terhambat|rusak|lambat|bug|error|blocked|blocker|problem|delay|delayed|failed|failure)\b",
    re.IGNORECASE,
)


class Review(BaseModel):
    model_config = ConfigDict(extra="forbid")
    run_id: UUID
    status: Literal["unknown", "open", "resolved", "dismissed"]


class Combine(BaseModel):
    model_config = ConfigDict(extra="forbid")
    run_id: UUID
    ids: list[UUID]


def combine(wid: str, issues: list[dict], ids: list[UUID]) -> dict:
    chosen = [x for x in issues if x["id"] in ids and not x.get("combined_ids")]
    if len(chosen) != len(ids) or len(ids) < 2:
        raise ValueError("Select distinct unmerged issues")
    evidence = {e["segment_id"]: e for issue in chosen for e in issue["evidence"]}
    sources = sorted(evidence.values(), key=lambda e: (e["meeting_at"], e["start_ms"]))
    key = "merge:" + ":".join(sorted(map(str, ids)))
    return {
        "id": uuid5(UUID(wid), key),
        "combined_ids": ids,
        "meeting_ids": list(dict.fromkeys(e["meeting_id"] for e in sources)),
        "evidence": sources,
        "status": "unknown",
    }


def candidates(wid: str, rows: list[dict], labels: list[int]) -> list[dict]:
    groups: dict[int, list[dict]] = {}
    for row, label in zip(rows, labels, strict=True):
        if type(label) is not int or label < 0:
            raise ValueError
        groups.setdefault(label, []).append(row)
    results = []
    for sources in groups.values():
        mids = sorted({s["meeting_id"] for s in sources})
        if len(mids) < 2:
            continue
        key = ":".join(sorted(str(s["segment_id"]) for s in sources))
        results.append(
            {
                "id": uuid5(UUID(wid), key),
                "meeting_ids": mids,
                "evidence": sources,
                "status": "unknown",
            }
        )
    return sorted(results, key=lambda x: -len(x["meeting_ids"]))


class Recurring:
    evolution = False

    def __init__(self, db: Engine, scope: dict, folder: Path):
        self.db, self.scope, self.folder = db, scope, folder
        self.lock = Lock()
        self.worker = WorkerSlot(folder)
        self.originals: list[dict] = []
        self.members: set[UUID] = set()
        self.snapshot: dict = {"state": "idle"}

    def invalidate(self, mid: UUID | None = None) -> None:
        with self.lock:
            if self.members and (mid is None or mid in self.members):
                self.worker.stop(self.snapshot["run_id"])
                self.originals = []
                self.members.clear()
                self.snapshot = {"state": "idle"}

    def sources(self) -> tuple[set[UUID], list[dict]]:
        with self.db.connect() as con:
            rows = (
                con.execute(
                    text("""SELECT DISTINCT e.meeting_id,e.revision_id,e.segment_id,
                t.start_ms,t.end_ms,t.text
                FROM summaries s JOIN summary_evidence e USING(workspace_id,meeting_id,revision_id)
                JOIN transcript_segments t USING(workspace_id,meeting_id,revision_id,segment_id)
                WHERE s.workspace_id=:w AND s.actor_id=:a AND s.id=e.summary_id
                AND s.status='succeeded' AND s.review_status='approved'
                ORDER BY e.meeting_id,t.start_ms,e.segment_id"""),
                    self.scope,
                )
                .mappings()
                .all()
            )
        dates = {}
        evidence = []
        for row in rows:
            mid = row["meeting_id"]
            if mid not in dates:
                if (self.folder / f"{mid}.deleted").exists():
                    continue
                consent = json.loads(
                    (self.folder / f"{mid}.consent").read_text(encoding="utf8")
                )
                if (
                    consent.get("actor_id") != self.scope["a"]
                    or consent.get("attested") is not True
                ):
                    continue
                dates[mid] = json.loads(
                    (self.folder / f"{mid}.meeting").read_text(encoding="utf8")
                )["meeting_at"]
            if self.evolution or CUE.search(row["text"]):
                evidence.append(dict(row) | {"meeting_at": dates[mid]})
        return set(dates), sorted(evidence, key=lambda s: s["meeting_at"])

    def reviewed(self, con, originals):
        records = (
            con.execute(
                text(
                    "SELECT issue_id,status,combined_ids FROM issue_reviews WHERE workspace_id=:w AND actor_id=:a ORDER BY issue_id"
                ),
                self.scope,
            )
            .mappings()
            .all()
        )
        status = {r["issue_id"]: r["status"] for r in records}
        remaining = {
            x["id"]: x | {"status": status.get(x["id"], "unknown")} for x in originals
        }
        merged = []
        for record in records:
            ids = record["combined_ids"]
            if ids and set(ids) <= remaining.keys():
                item = combine(self.scope["w"], list(remaining.values()), ids)
                if item["id"] != record["issue_id"]:
                    continue
                merged.append(item | {"status": record["status"]})
                for iid in ids:
                    del remaining[iid]
        return merged + list(remaining.values())

    def fit(self, run: UUID, rows: list[dict]) -> None:
        try:
            python = (
                ROOT
                / ".venv"
                / ("Scripts/python.exe" if os.name == "nt" else "bin/python")
            )
            with self.lock:
                if self.snapshot.get("run_id") != run:
                    return
            with self.worker.launch(
                run,
                None,
                [
                    str(python),
                    str(ROOT / ("discover.py" if self.evolution else "recurring.py")),
                ],
                stdin=subprocess.PIPE,
                stdout=subprocess.PIPE,
                stderr=subprocess.DEVNULL,
                env={
                    k: v
                    for k, v in os.environ.items()
                    if k.upper()
                    in {
                        "SYSTEMROOT",
                        "PATH",
                        "TEMP",
                        "TMP",
                        "USERPROFILE",
                        "HOME",
                        "APPDATA",
                        "LOCALAPPDATA",
                        "WINDIR",
                    }
                },
            ) as child:
                with self.lock:
                    if self.snapshot.get("run_id") != run:
                        child.kill()
                        return
                try:
                    ids = {m: i for i, m in enumerate({r["meeting_id"] for r in rows})}
                    raw, _ = child.communicate(
                        json.dumps(
                            [r["text"] for r in rows]
                            if self.evolution
                            else {
                                "texts": [r["text"] for r in rows],
                                "meetings": [ids[r["meeting_id"]] for r in rows],
                            }
                        ).encode(),
                        timeout=600,
                    )
                except subprocess.TimeoutExpired:
                    child.kill()
                    child.communicate()
                    raise
                if child.returncode:
                    raise ValueError
            manifest = json.loads(raw)
            if self.evolution:
                outcome = aggregate(rows, manifest)
            else:
                pairs = [
                    {
                        "score": p["score"],
                        "evidence": [rows[p["left"]], rows[p["right"]]],
                    }
                    for p in manifest.pop("pairs")
                ]
                issues = candidates(self.scope["w"], rows, manifest.pop("labels"))
                originals = issues
                with self.db.connect() as con:
                    issues = self.reviewed(con, originals)
                outcome = {
                    "state": "ready",
                    "issues": issues,
                    "manifest": manifest,
                    "pairs": pairs,
                }
        except (
            IndexError,
            SQLAlchemyError,
            OSError,
            ValueError,
            KeyError,
            TypeError,
            subprocess.SubprocessError,
        ):
            outcome = {"state": "failed"}
        with self.lock:
            if self.snapshot.get("run_id") == run:
                if not self.evolution and outcome["state"] == "ready":
                    self.originals = originals
                self.snapshot = self.snapshot | outcome

    def routes(self, app: FastAPI, base: str, protected: list) -> None:
        @app.post(
            base + ("/topic-runs/evolution" if self.evolution else "/topic-runs"),
            dependencies=protected,
            status_code=202,
        )
        def begin(tasks: BackgroundTasks):
            with self.lock:
                if self.snapshot["state"] == "running":
                    raise HTTPException(409)
                members, rows = self.sources()
                if self.evolution:
                    rows = build_windows(rows)
                    members = {r["meeting_id"] for r in rows}
                run = uuid4()
                state = "running"
                if len(members) < 3 or self.evolution and len(rows) < MINIMUM:
                    state = "insufficient"
                elif len({r["meeting_id"] for r in rows}) < 2:
                    state = "empty"
                elif len(rows) > 500:
                    state = "limit"
                self.originals = []
                self.members = members
                self.snapshot = {
                    "run_id": run,
                    "state": state,
                    "count": len(members),
                    "cue_count": len(rows),
                    "cue_meetings": len({r["meeting_id"] for r in rows}),
                }
                if state == "running":
                    tasks.add_task(self.fit, run, rows)
                return self.snapshot

        @app.get(
            base
            + (
                "/insights/topic-evolution"
                if self.evolution
                else "/insights/recurring-issues"
            ),
            dependencies=protected,
        )
        def read():
            with self.lock:
                return self.snapshot

        if self.evolution:
            return

        @app.post(base + "/issues/combine", dependencies=protected)
        def regroup(body: Combine):
            with self.lock:
                if (
                    self.snapshot.get("run_id") != body.run_id
                    or self.snapshot["state"] != "ready"
                ):
                    raise HTTPException(409)
                issues = self.snapshot["issues"]
                with self.db.begin() as con:
                    if len(body.ids) == 1:
                        iid = body.ids[0]
                        if not any(
                            x["id"] == iid and x.get("combined_ids") for x in issues
                        ):
                            raise HTTPException(404)
                        con.execute(
                            text(
                                "DELETE FROM issue_reviews WHERE workspace_id=:w AND actor_id=:a AND issue_id=:id AND combined_ids IS NOT NULL"
                            ),
                            self.scope | {"id": iid},
                        )
                    else:
                        try:
                            item = combine(self.scope["w"], issues, body.ids)
                        except ValueError:
                            raise HTTPException(422) from None
                        con.execute(
                            text(
                                "DELETE FROM issue_reviews WHERE workspace_id=:w AND actor_id=:a AND combined_ids && CAST(:ids AS uuid[])"
                            ),
                            self.scope | {"ids": body.ids},
                        )
                        con.execute(
                            text("""INSERT INTO issue_reviews(workspace_id,actor_id,issue_id,meeting_ids,status,combined_ids)
                            VALUES(:w,:a,:id,:m,'unknown',:ids)"""),
                            self.scope
                            | {
                                "id": item["id"],
                                "m": item["meeting_ids"],
                                "ids": body.ids,
                            },
                        )
                    updated = self.reviewed(con, self.originals)
                self.snapshot = self.snapshot | {"issues": updated}
                return self.snapshot

        @app.patch(base + "/issues/{iid}", dependencies=protected)
        def review(iid: UUID, body: Review):
            with self.lock:
                if self.snapshot.get("run_id") != body.run_id:
                    raise HTTPException(409)
                issues = self.snapshot.get("issues", [])
                issue = next((x for x in issues if x["id"] == iid), None)
                if not issue:
                    raise HTTPException(404)
                with self.db.begin() as con:
                    con.execute(
                        text("""INSERT INTO issue_reviews(workspace_id,actor_id,issue_id,meeting_ids,status)
                    VALUES(:w,:a,:id,:m,:status) ON CONFLICT(workspace_id,actor_id,issue_id)
                    DO UPDATE SET status=excluded.status"""),
                        self.scope
                        | {"id": iid, "m": issue["meeting_ids"], "status": body.status},
                    )
                self.snapshot = self.snapshot | {
                    "issues": [
                        x | {"status": body.status} if x["id"] == iid else x
                        for x in issues
                    ]
                }
                return self.snapshot


class Evolution(Recurring):
    evolution = True
