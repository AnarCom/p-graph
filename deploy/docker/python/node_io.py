import base64
import json
import math
import os
from pathlib import Path

_output_dir = Path(os.environ.get("PGRAPH_OUTPUT_DIR") or "/outputs")

_inputs: dict[str, Path] = {
    name: Path("/inputs") / name
    for name in json.loads(os.environ.get("PGRAPH_INPUTS", "[]"))
}
_outputs: dict[str, Path] = {
    name: _output_dir / name
    for name in json.loads(os.environ.get("PGRAPH_OUTPUTS", "[]"))
}

_parameter_inputs = json.loads(os.environ.get("PGRAPH_PARAMETER_INPUTS", "null")) or {}
_parameter_outputs = json.loads(os.environ.get("PGRAPH_PARAMETER_OUTPUTS", "{}"))
_scalar_types = {"integer": int, "float": float, "boolean": bool}
_structured_types = {"json", "multipart"}

type PortValue = None | int | float | bool | str | list[PortValue] | dict[str, PortValue]


def _check_value(name: str, data_type: str, value: object) -> None:
    if data_type == "json":
        return
    if data_type == "multipart":
        if not isinstance(value, dict) or not all(isinstance(key, str) for key in value):
            raise ValueError(f"Port {name!r} expects a dictionary with string keys")
        return
    if type(value) is not _scalar_types[data_type]:
        raise ValueError(f"Port {name!r} expects {data_type}, got {type(value).__name__}")
    if data_type == "float" and not math.isfinite(value):
        raise ValueError(f"Port {name!r} expects a finite float")


def _finite_float(raw: str) -> float:
    value = float(raw)
    if not math.isfinite(value):
        raise ValueError("non-finite JSON number")
    return value


def _decode_value(name: str, data_type: str, raw: str) -> PortValue:
    try:
        value = json.loads(raw, parse_float=_finite_float, parse_constant=_finite_float)
    except ValueError as error:
        raise ValueError(f"Port {name!r} expects a JSON {data_type}") from error
    _check_value(name, data_type, value)
    return value


def get_input_file(name: str) -> Path:
    if name in _parameter_inputs:
        raise ValueError(f"Input port {name!r} is a parameter. Use read_value({name!r}).")
    return _inputs[name]


def get_output_file(name: str) -> Path:
    return _outputs[name]


def read_value(name: str) -> PortValue:
    if not isinstance(name, str):
        raise TypeError(
            "read_value() expects a parameter port name such as read_value('count'). "
            "For input files, use get_input_file('file')."
        )
    if name in _inputs:
        raise ValueError(f"Input port {name!r} is a file. Use get_input_file({name!r}).")
    data_type = _parameter_inputs[name]
    raw = os.environ["PGRAPH_VALUE_" + name]
    if data_type in _structured_types:
        raw = base64.b64decode(raw, validate=True).decode("utf-8")
    return _decode_value(name, data_type, raw)


def write_value(name: str, value: PortValue) -> None:
    if name in _outputs and name not in _parameter_outputs:
        raise ValueError(f"Output port {name!r} is a file. Use get_output_file({name!r}).")
    _check_value(name, _parameter_outputs[name], value)
    _outputs[name].write_text(json.dumps(value, allow_nan=False), encoding="utf-8")


def validate_parameter_outputs() -> None:
    for name, data_type in _parameter_outputs.items():
        path = _outputs[name]
        raw = path.read_text(encoding="utf-8")
        _decode_value(name, data_type, raw)
        if data_type in _structured_types:
            path.write_bytes(base64.b64encode(raw.encode("utf-8")))


if __name__ == "__main__":
    validate_parameter_outputs()
