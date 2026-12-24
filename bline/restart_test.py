"""Verify that two fresh bline processes can use the same SQLite file."""

import json
import selectors
import subprocess
from contextlib import contextmanager
from pathlib import Path
from tempfile import TemporaryDirectory
from urllib.request import Request, urlopen


@contextmanager
def server(executable, db):
    with subprocess.Popen(
        [executable, "--db", db, "--port", "0"],
        stdout=subprocess.PIPE,
        text=True,
    ) as process:
        try:
            with selectors.DefaultSelector() as selector:
                selector.register(process.stdout, selectors.EVENT_READ)
                assert selector.select(timeout=10), "bline did not report readiness"
            line = process.stdout.readline().strip()
            prefix = "Bloodline listening on "
            assert line.startswith(prefix), f"unexpected startup output: {line!r}"
            yield line[len(prefix):]
        finally:
            process.terminate()
            try:
                status = process.wait(timeout=10)
            except subprocess.TimeoutExpired:
                process.kill()
                raise
        assert status == 0, f"bline exited with status {status}"


def request(base, path, status, *, method="GET", body=None):
    headers = {"Content-Type": "application/json"} if body is not None else {}
    data = json.dumps(body).encode() if body is not None else None
    req = Request(base + path, data=data, headers=headers, method=method)
    with urlopen(req, timeout=5) as response:
        assert response.status == status
        payload = response.read()
        if status == 204:
            assert not payload
            return None
        assert response.headers.get_content_type() == "application/json"
        return json.loads(payload)


def main():
    executable = Path(__file__).resolve().with_name("bline")
    feed = "/users/alice/feed"
    follow = "/users/alice/following/bob"
    with TemporaryDirectory(prefix="bline-restart-") as directory:
        db = Path(directory) / "bloodline.sqlite"
        with server(executable, db) as base:
            post = request(
                base, "/users/bob/posts", 201, method="POST",
                body={"body": "See you after the restart."},
            )
            request(base, follow, 204, method="PUT")
            assert request(base, feed, 200) == {"posts": [post], "next_cursor": None}

        assert db.is_file()
        with server(executable, db) as base:
            assert request(base, feed, 200) == {"posts": [post], "next_cursor": None}
            request(base, follow, 204, method="DELETE")
            assert request(base, feed, 200) == {"posts": [], "next_cursor": None}
            assert request(base, "/users/bob/feed", 200)["posts"] == [post]
    print("ok: posts and follows survive a server restart")


if __name__ == "__main__":
    main()
