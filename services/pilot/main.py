"""Single-process loopback pilot. No cloud storage or downstream jobs."""

import asyncio
import getpass
import hashlib
import json
import os
import secrets
import subprocess
import sys
import tempfile
import time
from datetime import UTC, datetime, timedelta
from pathlib import Path
from typing import Annotated, BinaryIO, Literal
from uuid import UUID, uuid4

import jwt
import uvicorn
from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PrivateKey
from fastapi import Depends, FastAPI, Header, HTTPException, Request, Response
from fastapi.middleware.cors import CORSMiddleware
from fastapi.security import (
    HTTPAuthorizationCredentials,
    HTTPBasic,
    HTTPBasicCredentials,
    HTTPBearer,
)
from pydantic import BaseModel, ConfigDict, Field
from sqlalchemy import Engine
from starlette.middleware.trustedhost import TrustedHostMiddleware
from starlette.responses import StreamingResponse

import actions
from jobs import Jobs
from postgres import cluster

ROOT = "/api/v1"
W = ROOT + "/workspaces/{wid}"
U = W + "/meetings/{mid}/uploads"
T = U + "/{uid}"
CHUNK = 1024 * 1024
WEB = "http://127.0.0.1:3011"


class Payload(BaseModel):
    model_config = ConfigDict(extra="forbid")


class Consent(Payload):
    notice_version: Literal["pilot-1", "pilot-2", "pilot-3"]
    source: Literal["record", "upload"]
    attested: Literal[True]
    attested_at: datetime
    provider_opt_in: Literal[False]
    research_opt_in: Literal[False]
    retention_days: Literal[30, 90] | None = None


class Meeting(Payload):
    title: str = Field(max_length=128)
    meeting_at: datetime
    consent_id: UUID
    client_idempotency_key: UUID


class Upload(Payload):
    declared_bytes: int = Field(gt=0, le=104857600)
    mime: str = Field(pattern=r"^audio/(mpeg|mp4|wav|webm|ogg)(;codecs=opus)?$")
    filename: str = Field(pattern=r"^[a-f0-9-]+\.(wav|mp3|m4a|webm|ogg)$")


def derive(password: str, salt: bytes) -> bytes:
    return hashlib.scrypt(
        password.encode(), salt=salt, n=2**15, r=8, p=3, maxmem=67108864
    )


def write(path: Path, data: dict) -> None:
    tmp = path.with_suffix(".tmp")
    tmp.write_text(json.dumps(data), encoding="utf8")
    os.replace(tmp, path)


def load(path: Path) -> dict:
    if not path.is_file():
        raise HTTPException(404)
    return json.loads(path.read_text(encoding="utf8"))


def init(folder: Path, password: str) -> None:
    if len(password) < 14 or not password.isascii():
        raise ValueError("Gunakan minimal 14 karakter ASCII.")
    folder.mkdir(mode=0o700, parents=True, exist_ok=True)
    salt = secrets.token_bytes(16)
    with (folder / "identity.json").open("x", encoding="utf8") as f:
        json.dump(
            {
                "owner": str(uuid4()),
                "workspace": str(uuid4()),
                "salt": salt.hex(),
                "verifier": derive(password, salt).hex(),
            },
            f,
        )


def create_app(folder: Path, db: Engine | None = None) -> FastAPI:
    identity = load(folder / "identity.json")
    workspace, owner = identity["workspace"], identity["owner"]
    data = folder / workspace
    data.mkdir(mode=0o700, exist_ok=True)
    key = Ed25519PrivateKey.generate()
    attempts: list[float] = []
    jobs = Jobs(db, data, workspace, owner) if db is not None else None
    lock = jobs.upload_lock if jobs else asyncio.Lock()
    app = FastAPI(
        lifespan=jobs.lifespan if jobs else None,
        docs_url=None,
        redoc_url=None,
        openapi_url=None,
    )
    app.add_middleware(TrustedHostMiddleware, allowed_hosts=["127.0.0.1"])
    app.add_middleware(
        CORSMiddleware,
        allow_origins=[WEB],
        allow_methods=["GET", "POST", "HEAD", "PATCH", "DELETE"],
        allow_headers=[
            "Authorization",
            "Idempotency-Key",
            "Upload-Offset",
            "Tus-Resumable",
            "Content-Type",
        ],
        expose_headers=["Upload-Length", "Upload-Offset", "Tus-Resumable"],
    )

    @app.middleware("http")
    async def restrict(request: Request, call_next):
        if request.headers.get("origin") != WEB:
            return Response(status_code=403)
        response = await call_next(request)
        response.headers["Cache-Control"] = "no-store"
        return response

    @app.get(ROOT + "/me")
    async def login(auth: Annotated[HTTPBasicCredentials, Depends(HTTPBasic())]):
        now = time.time()
        attempts[:] = [t for t in attempts if t > now - 60]
        if len(attempts) >= 5:
            raise HTTPException(429)
        attempts.append(now)
        verifier = await asyncio.to_thread(
            derive, auth.password, bytes.fromhex(identity["salt"])
        )
        if auth.username != "pilot" or not secrets.compare_digest(
            verifier.hex(), identity["verifier"]
        ):
            raise HTTPException(401)
        exp = int(now) + 900
        token = jwt.encode(
            {
                "sub": owner,
                "wid": workspace,
                "exp": exp,
                "iss": "neoma-pilot",
                "aud": "capture",
            },
            key,
            algorithm="EdDSA",
        )
        return {
            "user_id": owner,
            "workspace_id": workspace,
            "access_token": token,
            "expires_at": exp * 1000,
        }

    async def member(
        request: Request,
        wid: UUID,
        auth: Annotated[HTTPAuthorizationCredentials, Depends(HTTPBearer())],
    ):
        try:
            claims = jwt.decode(
                auth.credentials,
                key.public_key(),
                algorithms=["EdDSA"],
                issuer="neoma-pilot",
                audience="capture",
                options={"require": ["sub", "wid", "exp"]},
            )
        except jwt.InvalidTokenError:
            raise HTTPException(401) from None
        if (
            claims["sub"] != owner
            or claims["wid"] != workspace
            or str(wid) != workspace
        ):
            raise HTTPException(404)

        raw = request.path_params.get("mid")
        if raw and request.method != "DELETE":
            try:
                ensure_live(UUID(raw))
            except ValueError:
                raise HTTPException(404) from None

    def ensure_live(mid: UUID) -> None:
        if (data / f"{mid}.deleted").exists():
            raise HTTPException(404)

    protected = [Depends(member)]

    if jobs:
        actions.routes(app, W + "/actions", protected, jobs.db, jobs.scope, data)
        jobs.evolution.routes(app, W, protected)
        jobs.recurring.routes(app, W, protected)
        jobs.routes(app, W + "/meetings/{mid}", protected)

        def preview_file():
            # Keep the temporary file open through the streamed response.
            with tempfile.TemporaryFile() as file:
                yield file

        @app.get(W + "/meetings/{mid}/playback", dependencies=protected)
        def playback(mid: UUID, wav: Annotated[BinaryIO, Depends(preview_file)]):
            receipt = jobs.verified(mid)
            path = data / f"{UUID(receipt['upload_id'])}.audio"
            try:
                with jobs.preview.launch(
                    mid,
                    None,
                    [
                        sys.executable,
                        str(Path(__file__).with_name("playback.py")),
                        str(path),
                    ],
                    stdin=subprocess.DEVNULL,
                    stdout=wav,
                    stderr=subprocess.DEVNULL,
                ) as process:
                    try:
                        code = process.wait(timeout=90)
                    except subprocess.TimeoutExpired:
                        jobs.preview.stop(mid)
                        raise
                ensure_live(mid)
                if code:
                    raise HTTPException(415)
                size = wav.seek(0, os.SEEK_END)
                wav.seek(0)
            except (OSError, subprocess.SubprocessError):
                raise HTTPException(503) from None

            def chunks():
                with wav:
                    while not (data / f"{mid}.deleted").exists() and (
                        part := wav.read(65536)
                    ):
                        yield part

            return StreamingResponse(
                chunks(),
                media_type="audio/wav",
                headers={
                    "Content-Length": str(size),
                    "X-Content-Type-Options": "nosniff",
                },
            )

        @app.delete(W + "/meetings/{mid}", dependencies=protected, status_code=202)
        async def delete_meeting(mid: UUID):
            async with lock:
                try:
                    request_id = jobs.purge(mid)
                except OSError:
                    raise HTTPException(503) from None
                return {"deletion_request_id": request_id}

        @app.get(W + "/meetings", dependencies=protected)
        def library():
            items = []
            for path in data.glob("*.receipt"):
                try:
                    mid = UUID(path.stem)
                    receipt = jobs.verified(mid)
                    meeting = load(data / f"{mid}.meeting")
                    items.append(
                        {
                            "id": mid,
                            "meeting_at": meeting["meeting_at"],
                            "duration_ms": receipt["duration_ms"],
                            "expires_at": receipt.get("expires_at"),
                        }
                    )
                except (ValueError, HTTPException, KeyError, FileNotFoundError):
                    continue
            return {
                "items": sorted(items, key=lambda row: row["meeting_at"], reverse=True),
                "next_cursor": None,
            }

    @app.post(W + "/consents", dependencies=protected)
    async def consent(body: Consent, idempotency_key: Annotated[UUID, Header()]):
        ensure_live(idempotency_key)
        path = data / f"{idempotency_key}.consent"
        obj = body.model_dump(mode="json", exclude_none=True) | {"actor_id": owner}
        if path.exists() and load(path) != obj:
            raise HTTPException(409)
        write(path, obj)
        return {"id": idempotency_key}

    @app.post(W + "/meetings", dependencies=protected)
    async def meeting(body: Meeting):
        mid = body.client_idempotency_key
        if mid != body.consent_id:
            raise HTTPException(409)
        load(data / f"{mid}.consent")
        path = data / f"{mid}.meeting"
        obj = body.model_dump(mode="json")
        if path.exists() and load(path) != obj:
            raise HTTPException(409)
        write(path, obj)
        return {"id": mid}

    @app.post(U, dependencies=protected, status_code=201)
    async def start(mid: UUID, body: Upload):
        load(data / f"{mid}.meeting")
        path = data / f"{mid}.session"
        if path.exists():
            obj = load(path)
            if obj["input"] != body.model_dump():
                raise HTTPException(409)
        else:
            obj = {"upload_id": str(uuid4()), "input": body.model_dump()}
            write(path, obj)
        return {
            "upload_id": obj["upload_id"],
            "protocol": "tus",
            "chunk_bytes": CHUNK,
            "upload_url": "http://127.0.0.1:8011"
            + T.format(wid=workspace, mid=mid, uid=obj["upload_id"]),
        }

    def session(mid: UUID, uid: UUID) -> tuple[Path, int, int]:
        meta = load(data / f"{mid}.session")
        if meta["upload_id"] != str(uid):
            raise HTTPException(404)
        path = data / f"{uid}.audio"
        return (
            path,
            meta["input"]["declared_bytes"],
            path.stat().st_size if path.exists() else 0,
        )

    @app.head(T, dependencies=protected)
    async def head(mid: UUID, uid: UUID):
        _, size, offset = session(mid, uid)
        return Response(
            headers={
                "Tus-Resumable": "1.0.0",
                "Upload-Length": str(size),
                "Upload-Offset": str(offset),
            }
        )

    @app.patch(T, dependencies=protected)
    async def patch(
        mid: UUID, uid: UUID, request: Request, upload_offset: Annotated[int, Header()]
    ):
        if (
            request.headers.get("tus-resumable") != "1.0.0"
            or request.headers.get("content-type") != "application/offset+octet-stream"
        ):
            raise HTTPException(415)
        if not 0 < int(request.headers.get("content-length", "0")) <= CHUNK:
            raise HTTPException(413)
        buf = await request.body()
        async with lock:
            path, size, n = session(mid, uid)
            if upload_offset != n:
                raise HTTPException(409)
            if n + len(buf) > size:
                raise HTTPException(413)
            with path.open("ab") as f:
                f.write(buf)
                f.flush()
                os.fsync(f.fileno())
            return Response(
                status_code=204,
                headers={"Tus-Resumable": "1.0.0", "Upload-Offset": str(n + len(buf))},
            )

    @app.post(T + "/complete", dependencies=protected)
    async def finish(mid: UUID, uid: UUID):
        async with lock:
            path, size, n = session(mid, uid)
            if n != size:
                raise HTTPException(409)
            consent = load(data / f"{mid}.consent")
            receipt = data / f"{mid}.receipt"
            if not receipt.exists():
                try:
                    result = await asyncio.to_thread(
                        subprocess.run,
                        [
                            sys.executable,
                            str(Path(__file__).with_name("probe.py")),
                            str(path),
                        ],
                        stdin=subprocess.DEVNULL,
                        capture_output=True,
                        timeout=45,
                        check=True,
                    )
                    duration = int(result.stdout)
                except (subprocess.SubprocessError, ValueError):
                    raise HTTPException(415) from None
                days = consent.get("retention_days")
                write(
                    receipt,
                    {
                        "upload_id": str(uid),
                        "bytes": size,
                        "duration_ms": duration,
                        "verified": True,
                        "expires_at": (
                            datetime.now(UTC) + timedelta(days=days)
                        ).isoformat()
                        if days
                        else None,
                    },
                )
            return load(receipt)

    return app


if __name__ == "__main__":
    folder = Path.home() / ".neoma-local-pilot"
    if not (folder / "identity.json").exists():
        password = getpass.getpass("Buat sandi lokal (minimal 14 karakter ASCII): ")
        if getpass.getpass("Ulangi sandi: ") != password:
            sys.exit("Sandi tidak cocok.")
        init(folder, password)
        del password
    with cluster(folder) as db:
        uvicorn.run(
            create_app(folder, db), host="127.0.0.1", port=8011, access_log=False
        )
