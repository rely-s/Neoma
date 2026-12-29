"""Temporary backend for synthetic browser tests only."""

import asyncio
import sys
import tempfile
from pathlib import Path

import uvicorn

from main import create_app, init
from postgres import cluster


async def test_server() -> None:
    with tempfile.TemporaryDirectory(
        prefix="neoma-synthetic-", dir=Path(__file__).parent / ".venv"
    ) as tmp:
        path = Path(tmp)
        init(path, sys.stdin.readline().strip())
        with cluster(path, 55435) as db:
            if "--topics" in sys.argv:
                seed_topics(path, db)
            await serve(path, db)


def seed_topics(path, db):
    from datetime import UTC, datetime
    from uuid import uuid4

    from jobs import Jobs
    from main import load, write

    sys.path.insert(0, str(Path(__file__).resolve().parents[2] / "ml"))
    from experiment import fixture

    identity = load(path / "identity.json")
    folder = path / identity["workspace"]
    folder.mkdir()
    jobs = Jobs(db, folder, identity["workspace"], identity["owner"])
    mid, uid = uuid4(), uuid4()
    write(folder / f"{mid}.consent", {"attested": True, "actor_id": identity["owner"]})
    write(folder / f"{mid}.meeting", {"meeting_at": "2026-01-01T00:00:00Z"})
    write(
        folder / f"{mid}.receipt",
        {"upload_id": str(uid), "verified": True, "bytes": 4, "duration_ms": 960000},
    )
    (folder / f"{uid}.audio").write_bytes(b"test")
    jobs.enqueue(mid, datetime.now(UTC))
    job = jobs.claim()
    jobs.publish(job, {"language": "id", "segments": fixture()})
    from sqlalchemy import text

    with db.begin() as con:
        con.execute(
            text(
                "UPDATE transcript_revisions SET model='Synthetic fixture',model_revision='scripted-id-30' WHERE meeting_id=:mid"
            ),
            {"mid": mid},
        )


async def serve(path, db):
    server = uvicorn.Server(
        uvicorn.Config(
            create_app(path, db),
            host="127.0.0.1",
            port=8012,
            access_log=False,
            log_level="warning",
        )
    )

    async def shutdown():
        while not server.started:
            await asyncio.sleep(0.05)
        print("ready", flush=True)
        await asyncio.to_thread(sys.stdin.readline)
        server.should_exit = True

    task = asyncio.create_task(shutdown())
    await server.serve()
    await task


if __name__ == "__main__":
    asyncio.run(test_server())
