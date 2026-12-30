"""A single local inference subprocess bound to its meeting."""

import os
import subprocess
from collections.abc import Iterator
from contextlib import contextmanager
from pathlib import Path
from threading import Lock
from uuid import UUID


class WorkerSlot:
    def __init__(self, folder: Path):
        self.folder = folder
        self.lock = Lock()
        self.active: tuple[UUID, UUID | None, subprocess.Popen] | None = None
        self.closed = False

    @contextmanager
    def launch(
        self, mid: UUID, jid: UUID | None, *args, **kwargs
    ) -> Iterator[subprocess.Popen]:
        with self.lock:
            if self.closed or self.active or (self.folder / f"{mid}.deleted").exists():
                raise FileNotFoundError
            child = subprocess.Popen(*args, **kwargs)
            self.active = (mid, jid, child)
        try:
            with child:
                yield child
        finally:
            with self.lock:
                self.active = None

    def stop(self, mid: UUID | None = None, jid: UUID | None = None) -> None:
        with self.lock:
            if mid is None:
                self.closed = True
            if not self.active:
                return
            meeting, job, child = self.active
            if (mid is not None and mid != meeting) or (jid is not None and job != jid):
                return
            if child.poll() is None:
                if os.name == "nt":
                    # A Windows venv launcher may delegate to a second Python process.
                    result = subprocess.run(
                        [
                            str(
                                Path(os.environ["SystemRoot"])
                                / "System32"
                                / "taskkill.exe"
                            ),
                            "/PID",
                            str(child.pid),
                            "/T",
                            "/F",
                        ],
                        stdin=subprocess.DEVNULL,
                        stdout=subprocess.DEVNULL,
                        stderr=subprocess.DEVNULL,
                        check=False,
                    )
                    if result.returncode and child.poll() is None:
                        raise OSError("Worker termination failed")
                else:
                    child.kill()
                child.wait()
