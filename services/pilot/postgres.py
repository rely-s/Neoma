"""Private, loopback-only pilot cluster. Never modify a system database."""

import secrets
import subprocess
from collections.abc import Iterator
from contextlib import contextmanager
from pathlib import Path

from alembic import command
from alembic.config import Config
from sqlalchemy import URL, Engine, create_engine


@contextmanager
def cluster(folder: Path, port: int = 55434) -> Iterator[Engine]:
    home = folder / "postgres"
    key = folder / "pg.password"

    def run(*args: str) -> None:
        subprocess.run(
            args, check=True, stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL
        )

    if not home.exists():
        if not key.exists():
            with key.open("x", encoding="ascii") as f:
                f.write(secrets.token_urlsafe(40))
        run(
            "initdb",
            "-D",
            str(home),
            "-U",
            "neoma",
            "--auth=scram-sha-256",
            "--encoding=UTF8",
            "--locale=C",
            "--pwfile=" + str(key),
        )
    password = key.read_text(encoding="ascii").strip()
    run(
        "pg_ctl",
        "-D",
        str(home),
        "-l",
        str(folder / "pg.log"),
        "-o",
        f"-p {port} -h 127.0.0.1 -c log_statement=none -c log_min_error_statement=panic -c log_parameter_max_length_on_error=0",
        "-w",
        "start",
    )
    try:
        engine = create_engine(
            URL.create(
                "postgresql+psycopg",
                username="neoma",
                password=password,
                host="127.0.0.1",
                port=port,
                database="postgres",
            ),
            hide_parameters=True,
            pool_pre_ping=True,
        )
        try:
            cfg = Config()
            cfg.set_main_option(
                "script_location", str(Path(__file__).parent / "migrations")
            )
            with engine.begin() as con:
                cfg.attributes["connection"] = con
                command.upgrade(cfg, "head")
            yield engine
        finally:
            engine.dispose()
    finally:
        run("pg_ctl", "-D", str(home), "-m", "fast", "-w", "stop")
