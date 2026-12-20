from __future__ import annotations

from pathlib import Path

from worker.converters.process import (
    build_sanitized_env,
    run_command_with_timeout,
)

OFFICE_EXTENSIONS: frozenset[str] = frozenset(
    {"doc", "docx", "xls", "xlsx", "ppt", "pptx", "odt", "csv"}
)


def convert_office_to_pdf(
    input_path: Path,
    output_dir: Path,
    timeout_sec: int,
) -> Path:
    output_dir.mkdir(parents=True, exist_ok=True)
    profile_dir = output_dir / "lo_profile"
    profile_dir.mkdir(parents=True, exist_ok=True)

    env = build_sanitized_env({"HOME": str(profile_dir)})

    cmd = [
        "soffice",
        "--headless",
        "--nologo",
        "--nodefault",
        "--nofirststartwizard",
        f"-env:UserInstallation={profile_dir.as_uri()}",
        "--convert-to",
        "pdf",
        "--outdir",
        str(output_dir),
        str(input_path),
    ]

    result = run_command_with_timeout(
        cmd,
        timeout_sec=timeout_sec,
        cwd=output_dir,
        env=env,
    )

    if result.returncode != 0:
        detail = (result.stderr or result.stdout or "").strip()
        raise RuntimeError(
            f"soffice failed with exit code {result.returncode}: {detail}"
        )

    pdf_path = output_dir / f"{input_path.stem}.pdf"
    if not pdf_path.is_file() or pdf_path.stat().st_size == 0:
        detail = (result.stderr or result.stdout or "").strip()
        raise RuntimeError(
            f"soffice did not produce a valid PDF output: {detail}"
        )

    return pdf_path
