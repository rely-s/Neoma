"""Isolated checks for crash recovery, retries and late worker results."""

import tempfile
from datetime import UTC, datetime
from pathlib import Path
from uuid import uuid4

from sqlalchemy import text

from jobs import Jobs
from main import write
from postgres import cluster


def check() -> None:
    with tempfile.TemporaryDirectory(prefix="neoma-queue-test-") as tmp:
        root = Path(tmp)
        mid, uid, owner, wid = uuid4(), uuid4(), str(uuid4()), str(uuid4())
        folder = root / wid
        folder.mkdir()
        write(folder / f"{mid}.consent", {"attested": True, "actor_id": owner})
        write(
            folder / f"{mid}.receipt",
            {"upload_id": str(uid), "verified": True, "bytes": 4, "duration_ms": 500},
        )
        (folder / f"{uid}.audio").write_bytes(b"test")
        with cluster(root, 55436) as db:
            queue = Jobs(db, folder, wid, owner)
            queue.enqueue(mid, datetime.now(UTC))
            queue.enqueue(mid, datetime.now(UTC))
            assert Jobs(db, folder, str(uuid4()), owner).claim() is None
            first = queue.claim()
            assert first and queue.claim() is None
            with db.begin() as con:
                con.execute(
                    text("UPDATE asr_jobs SET lease_until=now()-interval '1 second'")
                )
            second = queue.claim()
            assert second and second["g"] > first["g"]
            queue.publish(first, {"language": None, "segments": []})
            queue.publish(second, None, "ASR_FAILED")
            with db.begin() as con:
                assert con.scalar(text("SELECT status FROM asr_jobs")) == "failed"
                con.execute(
                    text("UPDATE asr_jobs SET status='pending',generation=generation+1")
                )
            retry = queue.claim()
            assert retry
            with db.begin() as con:
                con.execute(
                    text(
                        "UPDATE asr_jobs SET status='cancelled',generation=generation+1"
                    )
                )
            queue.publish(retry, {"language": None, "segments": []})
            with db.connect() as con:
                assert (
                    con.scalar(text("SELECT count(*) FROM transcript_revisions")) == 0
                )
                assert con.scalar(text("SELECT status FROM asr_jobs")) == "cancelled"
            print(
                "Queue isolation, deduplication, lease recovery and stale result guards passed"
            )


if __name__ == "__main__":
    check()
