import json
import os
from pathlib import Path

_output_dir = Path(os.environ.get("PGRAPH_OUTPUT_DIR") or "/outputs")

inputs: dict[str, Path] = {
    name: Path("/inputs") / name
    for name in json.loads(os.environ.get("PGRAPH_INPUTS", "[]"))
}
outputs: dict[str, Path] = {
    name: _output_dir / name
    for name in os.environ.get("PGRAPH_OUTPUTS", "").split()
}
