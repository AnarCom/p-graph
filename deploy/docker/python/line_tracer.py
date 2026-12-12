import json
import os
import sys
import threading
import traceback
import urllib.request
from collections import deque

CODE_FILE = "/code.py"
LINE_QUEUE_SIZE = 4

RUN_ID = os.environ.get("PGRAPH_RUN_ID", "")
NODE_ID = os.environ.get("PGRAPH_NODE_ID", "")
BASE_URL = os.environ.get("PGRAPH_SCHEDULER_URL", "")
URL = (
    f"{BASE_URL}/internal/runs/{RUN_ID}/nodes/{NODE_ID}/line"
    if BASE_URL and RUN_ID and NODE_ID
    else None
)


def _send_line(line):
    try:
        request = urllib.request.Request(
            URL,
            data=json.dumps({"line": line}).encode(),
            headers={"Content-Type": "application/json"},
            method="POST",
        )
        with urllib.request.urlopen(request, timeout=2) as response:
            response.read()
    except Exception:
        pass


def _run_code() -> int:
    try:
        with open(CODE_FILE, "rb") as file:
            source = file.read()
        code = compile(source, CODE_FILE, "exec")
    except Exception:
        traceback.print_exc()
        return 1

    try:
        exec(code, {"__name__": "__main__", "__file__": CODE_FILE})
        return 0
    except SystemExit as exit_code:
        if isinstance(exit_code.code, int):
            return exit_code.code
        return 0 if exit_code.code is None else 1
    except BaseException:
        traceback.print_exc()
        return 1


def main() -> int:
    if not URL:
        return _run_code()

    lines = deque(maxlen=LINE_QUEUE_SIZE)
    lines_ready = threading.Condition()
    accepting_lines = True

    def on_line(frame_code, line_number):
        if frame_code.co_filename == CODE_FILE:
            with lines_ready:
                if accepting_lines:
                    lines.append(line_number)
                    lines_ready.notify()

    def send_lines():
        while True:
            with lines_ready:
                lines_ready.wait_for(lambda: lines or not accepting_lines)
                if not lines:
                    return
                line = lines.popleft()
            _send_line(line)

    monitoring = sys.monitoring
    monitoring.use_tool_id(1, "pgraph-line-tracker")
    monitoring.register_callback(1, monitoring.events.LINE, on_line)
    sender = threading.Thread(target=send_lines, daemon=True)
    sender.start()
    try:
        monitoring.set_events(1, monitoring.events.LINE)
        return _run_code()
    finally:
        with lines_ready:
            accepting_lines = False
            lines_ready.notify()
        try:
            monitoring.set_events(1, 0)
            monitoring.free_tool_id(1)
        except Exception:
            pass
        sender.join()


if __name__ == "__main__":
    sys.exit(main())
