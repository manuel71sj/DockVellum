from __future__ import annotations

import sys
import time
from pathlib import Path

from worker.converters.process import (
    build_sanitized_env,
    run_command_with_timeout,
)

CAD_EXTENSIONS: frozenset[str] = frozenset({"dxf", "dwg"})


def convert_dwg_to_dxf(
    input_path: Path,
    output_dir: Path,
    timeout_sec: int,
) -> Path:
    output_dir.mkdir(parents=True, exist_ok=True)
    output_path = output_dir / "output.dxf"

    cmd = [
        "dwg2dxf",
        "-y",
        "-o",
        str(output_path),
        str(input_path),
    ]

    result = run_command_with_timeout(
        cmd,
        timeout_sec=timeout_sec,
        cwd=output_dir,
        env=build_sanitized_env({"HOME": str(output_dir)}),
    )

    if result.returncode != 0:
        detail = (result.stderr or result.stdout or "").strip()
        raise RuntimeError(
            f"dwg2dxf failed with exit code {result.returncode}: {detail}"
        )

    if not output_path.is_file() or output_path.stat().st_size == 0:
        detail = (result.stderr or result.stdout or "").strip()
        raise RuntimeError(
            f"dwg2dxf did not produce a valid DXF output: {detail}"
        )

    return output_path


def convert_dxf_to_svg(
    dxf_path: Path,
    output_path: Path,
    timeout_sec: int,
    *,
    libredwg_r11: bool = False,
) -> Path:
    output_path.parent.mkdir(parents=True, exist_ok=True)
    cmd = [
        sys.executable,
        "-m",
        "worker.converters.dxf_render",
        str(dxf_path),
        str(output_path),
    ]
    if libredwg_r11:
        cmd.append("--libredwg-r11")

    result = run_command_with_timeout(
        cmd,
        timeout_sec=timeout_sec,
        env=build_sanitized_env({"HOME": str(output_path.parent)}),
    )

    if result.returncode != 0:
        detail = (result.stderr or result.stdout or "").strip()
        raise RuntimeError(
            f"dxf_render failed with exit code {result.returncode}: {detail}"
        )

    if not output_path.is_file() or output_path.stat().st_size == 0:
        raise RuntimeError("dxf_render did not produce a valid SVG output.")

    return output_path


def convert_cad_to_svg(
    input_path: Path,
    output_dir: Path,
    extension: str,
    timeout_sec: int,
) -> Path:
    ext = extension.strip().lower().lstrip(".")
    output_svg = output_dir / "preview.svg"

    if ext == "dwg":
        deadline = time.monotonic() + timeout_sec
        dxf_path = convert_dwg_to_dxf(input_path, output_dir, timeout_sec)
        # LibreDWG classifies the shared R11/R12 DWG signature as R_11.
        with input_path.open("rb") as dwg:
            libredwg_r11 = dwg.read(6) == b"AC1009"
        remaining = max(1, int(deadline - time.monotonic()))
        return convert_dxf_to_svg(
            dxf_path, output_svg, remaining, libredwg_r11=libredwg_r11
        )

    if ext == "dxf":
        return convert_dxf_to_svg(input_path, output_svg, timeout_sec)

    raise ValueError(f"Unsupported CAD extension: {extension}")
