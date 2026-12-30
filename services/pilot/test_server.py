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
            if "--issues" in sys.argv:
                seed_issues(path, db)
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


def seed_issues(path, db):
    from datetime import UTC, datetime
    from uuid import uuid4

    from jobs import Jobs
    from main import load, write

    identity = load(path / "identity.json")
    folder = path / identity["workspace"]
    folder.mkdir()
    queue = Jobs(db, folder, identity["workspace"], identity["owner"])
    sys.path.insert(0, str(Path(__file__).resolve().parents[2] / "ml"))
    from experiment import fixture

    from notes import Item

    examples = fixture()
    for index in range(3):
        mid, uid = uuid4(), uuid4()
        write(
            folder / f"{mid}.meeting",
            {"meeting_at": f"2026-0{[1, 3, 4][index]}-01T10:00:00Z"},
        )
        write(
            folder / f"{mid}.consent", {"actor_id": identity["owner"], "attested": True}
        )
        write(
            folder / f"{mid}.receipt",
            {
                "upload_id": str(uid),
                "bytes": 4,
                "verified": True,
                "duration_ms": 340000,
            },
        )
        (folder / f"{uid}.audio").write_bytes(b"test")
        queue.enqueue(mid, datetime.now(UTC))
        phrase = (
            "Masalah pembayaran kartu gagal diproses."
            if index < 2
            else "Kendala pengiriman paket terlambat."
        )
        queue.publish(
            queue.claim(),
            {
                "language": "id",
                "segments": [
                    {"start_ms": i * 3000, "end_ms": i * 3000 + 2500, "text": phrase}
                    for i in range(2)
                ]
                + (
                    [
                        {
                            "start_ms": 6000,
                            "end_ms": 7900,
                            "text": "Kendala pengiriman paket terlambat.",
                        }
                    ]
                    if index == 0
                    else []
                )
                + [
                    {
                        "text": s["text"],
                        "start_ms": 8000 + i * 32000,
                        "end_ms": 39000 + i * 32000,
                    }
                    for i, s in enumerate(examples[index * 10 : index * 10 + 10])
                ],
            },
        )
        from sqlalchemy import text

        with db.begin() as con:
            args, sources = queue.notes.sources(con, mid)
            args.update(sid=uuid4(), job=uuid4())
            con.execute(
                text("""INSERT INTO summaries(workspace_id,actor_id,meeting_id,revision_id,id,job_id,status,provider,provider_model,prompt_version,provider_opt_in,notice_version,selected)
                VALUES(:w,:a,:m,:r,:sid,:job,'running','local','synthetic','test',false,'test','{}')"""),
                args,
            )
            items = [
                Item(kind="overview", text=s["text"], evidence_segment_ids=[sid])
                for sid, s in sources.items()
            ]
            if index == 0:
                items.append(
                    Item(
                        kind="action",
                        text="Periksa pembayaran kartu",
                        evidence_segment_ids=[next(iter(sources))],
                    )
                )
            queue.notes.store(con, args, items, sources, True)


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
