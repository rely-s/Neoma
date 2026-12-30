"""Isolated checks for crash recovery, retries and late worker results."""

import asyncio
import subprocess
import sys
import tempfile
from datetime import UTC, datetime, timedelta
from pathlib import Path
from uuid import uuid4

from fastapi import FastAPI
from sqlalchemy import text

from jobs import Jobs
from main import load, write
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
            queue.enqueue(mid, datetime.now(UTC), language="id")
            queue.enqueue(mid, datetime.now(UTC))
            assert Jobs(db, folder, str(uuid4()), owner).claim() is None
            first = queue.claim()
            assert (
                first and first["requested_language"] == "id" and queue.claim() is None
            )
            with db.begin() as con:
                con.execute(
                    text("UPDATE asr_jobs SET lease_until=now()-interval '1 second'")
                )
            second = queue.claim()
            assert (
                second
                and second["g"] > first["g"]
                and second["requested_language"] == "id"
            )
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
            with db.begin() as con:
                con.execute(text("UPDATE asr_jobs SET status='pending'"))
            running = queue.claim()
            assert running
            with db.begin() as con:
                con.execute(
                    text("CREATE TABLE synthetic_snapshot AS SELECT * FROM asr_jobs")
                )
            receipt = folder / f"{mid}.receipt"
            deadline = datetime.now(UTC)
            queue.expire(deadline)
            assert receipt.exists()
            write(receipt, load(receipt) | {"expires_at": deadline.isoformat()})
            queue.expire(deadline - timedelta(seconds=1))
            assert receipt.exists()
            command = [
                sys.executable,
                "-c",
                "import time; print('ready',flush=True); time.sleep(8); print('survived')",
            ]
            with (
                queue.worker.launch(
                    mid, None, command, stdout=subprocess.PIPE
                ) as speech,
                queue.topics.worker.launch(
                    mid, uuid4(), command, stdout=subprocess.PIPE
                ) as topics,
            ):
                for process in (speech, topics):
                    assert process.stdout.readline().strip() == b"ready"
                queue.worker.stop(uuid4())
                assert speech.poll() is None and topics.poll() is None
                queue.expire(deadline)
                assert speech.poll() is not None and topics.poll() is not None
                for process in (speech, topics):
                    assert process.stdout.read() == b""
            assert not receipt.exists()
            request = (folder / f"{mid}.deleted").read_text()
            # Simulate restored files, keeping the persistent deletion marker.
            write(receipt, {"upload_id": str(uid)})
            (folder / f"{uid}.audio").write_bytes(b"test")
            print("Retention boundary, legacy exemption and worker termination passed")
            with db.begin() as con:
                con.execute(
                    text("INSERT INTO asr_jobs SELECT * FROM synthetic_snapshot")
                )

            async def restart() -> None:
                restored = Jobs(db, folder, wid, owner)
                async with restored.lifespan(FastAPI()):
                    assert not receipt.exists()
                    assert not (folder / f"{uid}.audio").exists()
                    with db.connect() as con:
                        assert not con.scalar(text("SELECT count(*) FROM asr_jobs"))

            asyncio.run(restart())
            print("Startup replay after simulated file and SQL restoration passed")
            assert queue.purge(mid) == request
            assert not (folder / f"{uid}.audio").exists()
            assert not (folder / f"{mid}.consent").exists()
            queue.publish(running, {"language": None, "segments": []})
            with db.connect() as con:
                assert not con.scalar(text("SELECT count(*) FROM asr_jobs"))
                assert not con.scalar(text("SELECT count(*) FROM transcript_revisions"))
            print("Deletion and late publication checks passed")
            print(
                "Queue isolation, deduplication, lease recovery and stale result guards passed"
            )


if __name__ == "__main__":
    check()
