import argparse
import http.server
import json
import os
import signal
import subprocess
import sys
import threading
import time
import urllib.error
import urllib.request


class State:
    def __init__(self):
        self.cancel = threading.Event()
        self.lock = threading.Lock()
        self.process = None
        self.finished = False


def post_json(url, payload):
    request = urllib.request.Request(
        url, data=json.dumps(payload).encode(),
        headers={"Content-Type": "application/json"}, method="POST")
    with urllib.request.urlopen(request, timeout=5) as response:
        body = response.read()
        if body:
            result = json.loads(body)
            if isinstance(result, dict) and result.get("accepted") is False:
                return False
        return True


def terminate_group(process, grace_seconds):
    try:
        os.killpg(process.pid, signal.SIGTERM)
    except ProcessLookupError:
        return
    deadline = time.monotonic() + grace_seconds
    while time.monotonic() < deadline:
        try:
            os.killpg(process.pid, 0)
        except ProcessLookupError:
            return
        time.sleep(0.1)
    try:
        os.killpg(process.pid, signal.SIGKILL)
    except ProcessLookupError:
        pass


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--requirements-b64", default="")
    parser.add_argument("--run-id", default=os.environ.get("PGRAPH_RUN_ID"))
    parser.add_argument("--node-id", default=os.environ.get("PGRAPH_NODE_ID"))
    parser.add_argument("--scheduler-url", default=os.environ.get("PGRAPH_SCHEDULER_URL"))
    parser.add_argument("--pod-ip", default=os.environ.get("POD_IP", ""))
    parser.add_argument("--port", type=int, default=8081)
    parser.add_argument("--grace-seconds", type=float, default=10)
    args = parser.parse_args()
    if not args.run_id or not args.node_id or not args.scheduler_url:
        parser.error("PGRAPH_RUN_ID, PGRAPH_NODE_ID, and PGRAPH_SCHEDULER_URL are required")
    if not args.pod_ip:
        parser.error("POD_IP is required")

    state = State()

    class Handler(http.server.BaseHTTPRequestHandler):
        def do_POST(self):
            if self.path != "/cancel":
                self.send_error(404)
                return
            with state.lock:
                if state.finished:
                    self.send_error(409, "task already finished")
                    return
                state.cancel.set()
            self.send_response(202)
            self.end_headers()

        def log_message(self, fmt, *values):
            print("runner HTTP: " + fmt % values, file=sys.stderr)

    server = http.server.ThreadingHTTPServer(("0.0.0.0", args.port), Handler)
    server_thread = threading.Thread(target=server.serve_forever, daemon=True)
    server_thread.start()

    base = args.scheduler_url.rstrip("/")
    identity = {"runId": args.run_id, "nodeId": args.node_id}
    register_url = base + "/internal/runners/register"
    unregister_url = base + "/internal/runners/unregister"
    try:
        try:
            registered = post_json(register_url, {**identity, "address": args.pod_ip, "port": args.port})
        except (urllib.error.URLError, TimeoutError, OSError, ValueError) as error:
            print(f"runner registration failed; continuing without remote cancellation: {error}", file=sys.stderr)
        else:
            if not registered:
                print("runner registration was rejected; continuing without remote cancellation", file=sys.stderr)

        stages = []
        if args.requirements_b64:
            with open("/requirements.txt", "wb") as req_file:
                import base64
                req_file.write(base64.b64decode(args.requirements_b64))
            stages.append([sys.executable, "-m", "pip", "install", "--no-cache-dir", "-r", "/requirements.txt"])
        stages.append([sys.executable, "/code.py"])

        for command in stages:
            if state.cancel.is_set():
                break
            process = subprocess.Popen(command, start_new_session=True)
            with state.lock:
                state.process = process
                cancelled = state.cancel.is_set()
            if cancelled:
                terminate_group(process, args.grace_seconds)
            while process.poll() is None:
                if state.cancel.wait(0.1):
                    terminate_group(process, args.grace_seconds)
                    break
            code = process.wait()
            with state.lock:
                state.process = None
            if state.cancel.is_set():
                return 143
            if code:
                return code

        if state.cancel.is_set():
            return 143
        return 0
    finally:
        with state.lock:
            state.finished = True
        server.shutdown()
        server.server_close()
        try:
            post_json(unregister_url, identity)
        except (urllib.error.URLError, TimeoutError):
            pass


if __name__ == "__main__":
    raise SystemExit(main())
