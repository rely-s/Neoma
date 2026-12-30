"""Synthetic-only T01/T26 drill. No access to the live pilot profile."""

import json
import os
import secrets
import socket
import subprocess
import tempfile
import time
from base64 import b64encode
from contextlib import contextmanager
from datetime import UTC, datetime
from http.client import HTTPConnection
from pathlib import Path
from threading import Thread
from uuid import UUID, uuid4

import uvicorn
from cryptography.fernet import Fernet
from sqlalchemy import Engine, text

from jobs import Jobs
from main import WEB, create_app, init, load, write
from postgres import cluster


class Account:
    def __init__(self, home: Path):
        self.home = home
        self.password = secrets.token_hex(20)
        init(home, self.password)
        identity = load(home / "identity.json")
        self.wid = identity["workspace"]
        self.owner = identity["owner"]
        self.base = f"/api/v1/workspaces/{self.wid}/meetings"
        self.data = home / self.wid
        self.data.mkdir()

    def seed(self, db: Engine, mid: UUID, label: str) -> UUID:
        uid = uuid4()
        write(self.data / f"{mid}.consent", {"attested": True, "actor_id": self.owner})
        write(
            self.data / f"{mid}.meeting", {"meeting_at": datetime.now(UTC).isoformat()}
        )
        write(
            self.data / f"{mid}.session",
            {"upload_id": str(uid), "input": {"declared_bytes": 4}},
        )
        write(
            self.data / f"{mid}.receipt",
            {"upload_id": str(uid), "verified": True, "bytes": 4, "duration_ms": 500},
        )
        (self.data / f"{uid}.audio").write_bytes(b"test")
        queue = Jobs(db, self.data, self.wid, self.owner)
        queue.enqueue(mid, datetime.now(UTC))
        job = queue.claim()
        assert job and job["m"] == mid
        queue.publish(
            job,
            {
                "language": "id",
                "segments": [{"start_ms": 0, "end_ms": 500, "text": label}],
            },
        )
        return uid

    def request(
        self,
        path: str,
        status: int = 200,
        method: str = "GET",
        auth: str | None = None,
        payload: dict | None = None,
    ):
        conn = HTTPConnection("127.0.0.1", self.port, timeout=60)
        try:
            conn.request(
                method,
                path,
                body=json.dumps(payload) if payload else None,
                headers={
                    "Content-Type": "application/json",
                    "Origin": WEB,
                    "Authorization": self.auth if auth is None else auth,
                },
            )
            response = conn.getresponse()
            body = response.read()
            assert response.status == status, (method, path, status, response.status)
            assert response.getheader("Cache-Control") == "no-store"
            return json.loads(body) if body else None
        finally:
            conn.close()

    @contextmanager
    def serve(self, db: Engine):
        with socket.socket() as listener:
            listener.bind(("127.0.0.1", 0))
            self.port = listener.getsockname()[1]
            server = uvicorn.Server(
                uvicorn.Config(
                    create_app(self.home, db), access_log=False, log_level="warning"
                )
            )
            thread = Thread(
                target=server.run, kwargs={"sockets": [listener]}, daemon=True
            )
            thread.start()
            try:
                for _ in range(300):
                    if server.started:
                        break
                    assert thread.is_alive()
                    time.sleep(0.05)
                assert server.started
                basic = b64encode(("pilot:" + self.password).encode()).decode()
                self.auth = (
                    "Bearer "
                    + self.request("/api/v1/me", auth="Basic " + basic)["access_token"]
                )
                yield
            finally:
                server.should_exit = True
                thread.join(10)
                assert not thread.is_alive()


def postgres_archive(db: Engine, payload: bytes | None = None) -> bytes:
    tool = (
        ["pg_dump", "-Fc", "--data-only", "--exclude-table=alembic_version"]
        if payload is None
        else ["pg_restore", "--single-transaction", "--no-owner"]
    )
    return subprocess.run(
        [
            *tool,
            "-h",
            "127.0.0.1",
            "-p",
            str(db.url.port),
            "-U",
            "neoma",
            "-d",
            "postgres",
            "-w",
        ],
        env={**os.environ, "PGPASSWORD": str(db.url.password)},
        input=payload,
        stdout=subprocess.PIPE,
        check=True,
    ).stdout


def isolate(a: Account, b: Account, shared: UUID, private: UUID, upload: UUID) -> None:
    for caller, other in ((a, b), (b, a)):
        caller.request(caller.base, 401, auth=other.auth)
        caller.request(caller.base, 401, auth="")
        caller.request(other.base, 404)
        workspace = other.base.removesuffix("/meetings")
        caller.request(workspace + "/actions", 404)
        caller.request(workspace + "/insights/topic-evolution", 404)
        caller.request(workspace + "/topic-runs/evolution", 404, "POST")
        caller.request(
            workspace + "/issues/combine",
            404,
            "POST",
            payload={"run_id": str(uuid4()), "ids": [str(uuid4()), str(uuid4())]},
        )
        caller.request(workspace + "/topic-runs", 404, "POST")
        caller.request(workspace + "/insights/recurring-issues", 404)
        caller.request(
            workspace + "/issues/" + str(uuid4()),
            404,
            "PATCH",
            payload={"run_id": str(uuid4()), "status": "open"},
        )
        caller.request(f"{other.base}/{shared}", 404, "DELETE")
        for suffix in (
            "jobs",
            "playback",
            "transcript",
            "summary",
            "topics",
            "export?format=md",
        ):
            denial = caller.request(f"{other.base}/{shared}/{suffix}", 404)
            assert denial == {"detail": "Not Found"}
    foreign = f"{a.base}/{private}"
    for suffix in (
        "jobs",
        "playback",
        "transcript",
        "summary",
        "topics",
        "export?format=txt",
    ):
        a.request(f"{foreign}/{suffix}", 404)
    a.request(f"{foreign}/uploads/{upload}", 404, "HEAD")
    a.request(foreign, 404, "DELETE")
    assert len(a.request(a.base)["items"]) == 1
    assert len(b.request(b.base)["items"]) == 2
    for account, label in ((a, "alpha"), (b, "beta")):
        result = account.request(f"{account.base}/{shared}/transcript")
        assert [s["text"] for s in result["segments"]] == [label]
        path = f"{account.base}/{shared}"
        account.request(
            path + "/analysis",
            202,
            "POST",
            payload={
                "stages": ["summary"],
                "provider": "local",
                "provider_opt_in": False,
                "notice_version": "notes-1",
                "revision_id": result["revision_id"],
                "idempotency_key": str(uuid4()),
            },
        )
        for _ in range(100):
            summary = account.request(path + "/summary")["summary"]
            if summary and summary["status"] == "succeeded":
                break
            time.sleep(0.05)
        assert summary["items"][0]["text"] == label
    other_path = f"{b.base}/{shared}"
    own_path = f"{a.base}/{shared}"
    sid = summary["id"]
    for base in (own_path, other_path):
        a.request(
            f"{base}/summary/{sid}",
            404,
            "PATCH",
            payload={"base_version": 1, "approve": True},
        )
    for action in ("retry", "cancel"):
        a.request(f"{other_path}/jobs/{summary['job_id']}/{action}", 404, "POST")
    assert b.request(other_path + "/summary")["summary"] == summary


def check(root: Path) -> None:
    source, restore = root / "source", root / "restore"
    source.mkdir()
    restore.mkdir()
    a, b = Account(source / "a"), Account(source / "b")
    shared, private = uuid4(), uuid4()
    key = Fernet(Fernet.generate_key())
    archive = root / "snapshot.enc"
    journal = root / "deletions.enc"
    with cluster(source, 55437) as db:
        removed = a.seed(db, shared, "alpha")
        kept = b.seed(db, shared, "beta")
        upload = b.seed(db, private, "private")
        with a.serve(db), b.serve(db):
            isolate(a, b, shared, private, upload)
            print(
                "T01: separate tokens, workspace paths, shared IDs and foreign records passed"
            )
            # Quiescent synthetic accounts, snapshot before owner deletion.
            files = {
                str(p.relative_to(source)): p.read_bytes().hex()
                for user in (a, b)
                for p in user.home.rglob("*")
                if p.is_file()
            }
            archive.write_bytes(
                key.encrypt(
                    json.dumps(
                        {"sql": postgres_archive(db).hex(), "files": files}
                    ).encode()
                )
            )
            a.request(f"{a.base}/{shared}", 202, "DELETE")
            assert not a.request(a.base)["items"]
            assert (
                b.request(f"{b.base}/{shared}/transcript")["segments"][0]["text"]
                == "beta"
            )
            marker = a.data / f"{shared}.deleted"
            journal.write_bytes(key.encrypt(marker.read_bytes()))
    # New PostgreSQL cluster and fresh filesystem. Require the newer journal before serving.
    snapshot = json.loads(key.decrypt(archive.read_bytes()))
    for name, data in snapshot["files"].items():
        path = restore / name
        assert path.resolve().is_relative_to(restore.resolve())
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_bytes(bytes.fromhex(data))
    for user in (a, b):
        user.home = restore / user.home.name
        user.data = user.home / user.wid
    with cluster(restore, 55438) as db:
        postgres_archive(db, bytes.fromhex(snapshot["sql"]))
        with db.connect() as con:
            assert con.scalar(text("SELECT count(*) FROM transcript_segments")) == 3
            assert con.scalar(text("SELECT count(*) FROM summary_evidence")) == 2
        assert (a.data / f"{removed}.audio").exists()
        (a.data / marker.name).write_bytes(key.decrypt(journal.read_bytes()))
        old = a.auth
        with a.serve(db), b.serve(db):
            a.request(a.base, 401, auth=old)
            assert not a.request(a.base)["items"]
            a.request(f"{a.base}/{shared}/transcript", 404)
            assert not (a.data / f"{removed}.audio").exists()
            assert (b.data / f"{kept}.audio").read_bytes() == b"test"
            assert (
                b.request(f"{b.base}/{shared}/transcript")["segments"][0]["text"]
                == "beta"
            )
            assert (
                b.request(f"{b.base}/{private}/transcript")["segments"][0]["text"]
                == "private"
            )
            with db.connect() as con:
                assert con.scalar(text("SELECT count(*) FROM transcript_segments")) == 2
                assert con.scalar(text("SELECT count(*) FROM summary_evidence")) == 1
            assert (
                b.request(f"{b.base}/{shared}/summary")["summary"]["items"][0]["text"]
                == "beta"
            )
        print(
            "T26: encrypted snapshot, fresh cluster, deletion replay and surviving account passed"
        )


if __name__ == "__main__":
    if not __debug__:
        raise RuntimeError("Assertions required")
    with tempfile.TemporaryDirectory(prefix="neoma-recovery-") as tmp:
        check(Path(tmp))
