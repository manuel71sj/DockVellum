from __future__ import annotations

import logging
import os
import signal
import tempfile
import threading
from dataclasses import dataclass
from pathlib import Path
from typing import Any

import psycopg

from worker.converters.cad import CAD_EXTENSIONS, convert_cad_to_svg
from worker.converters.office import OFFICE_EXTENSIONS, convert_office_to_pdf
from worker.storage import StorageClient

logging.basicConfig(
    level=logging.INFO,
    format="%(asctime)s [%(levelname)s] %(name)s: %(message)s",
)
logger = logging.getLogger("dockvellum.worker")

ALLOWED_EXTENSIONS: frozenset[str] = OFFICE_EXTENSIONS | CAD_EXTENSIONS
MAX_ERROR_MESSAGE_LENGTH = 2000

RECOVER_STALE_JOBS_SQL = """
WITH recovered AS (
    UPDATE conversion_jobs
    SET status = 'PENDING',
        started_at = NULL
    WHERE status = 'PROCESSING'
    RETURNING file_id
)
UPDATE files
SET preview_status = 'PENDING'
WHERE id IN (SELECT file_id FROM recovered)
  AND preview_status = 'PROCESSING'
"""

CLAIM_NEXT_JOB_SQL = """
WITH next_job AS (
    SELECT id, file_id
    FROM conversion_jobs
    WHERE status = 'PENDING'
    ORDER BY created_at ASC
    FOR UPDATE SKIP LOCKED
    LIMIT 1
),
claimed_job AS (
    UPDATE conversion_jobs cj
    SET status = 'PROCESSING',
        started_at = NOW(),
        error_message = NULL
    FROM next_job
    WHERE cj.id = next_job.id
    RETURNING cj.id, cj.file_id
),
updated_file AS (
    UPDATE files f
    SET preview_status = 'PROCESSING'
    FROM claimed_job
    WHERE f.id = claimed_job.file_id
    RETURNING f.id, f.space_id, f.storage_key, f.extension
)
SELECT
    cj.id,
    uf.id,
    uf.space_id,
    uf.storage_key,
    uf.extension
FROM claimed_job cj
JOIN updated_file uf ON uf.id = cj.file_id
"""

MARK_JOB_DONE_SQL = """
UPDATE conversion_jobs
SET status = 'DONE',
    completed_at = NOW(),
    error_message = NULL
WHERE id = %s
"""

MARK_FILE_READY_SQL = """
UPDATE files
SET preview_status = 'READY',
    preview_key = %s
WHERE id = %s
"""

MARK_JOB_FAILED_SQL = """
UPDATE conversion_jobs
SET status = 'FAILED',
    error_message = %s,
    completed_at = NOW()
WHERE id = %s
"""

MARK_FILE_FAILED_SQL = """
UPDATE files
SET preview_status = 'FAILED'
WHERE id = %s
"""


@dataclass(frozen=True)
class ClaimedJob:
    job_id: str
    file_id: str
    space_id: str
    storage_key: str
    extension: str


def _get_positive_float(name: str, default: float) -> float:
    raw = os.environ.get(name, "").strip()
    if not raw:
        return default
    try:
        value = float(raw)
    except ValueError:
        return default
    return value if value > 0 else default


def _get_positive_int(name: str, default: int) -> int:
    raw = os.environ.get(name, "").strip()
    if not raw:
        return default
    try:
        value = int(raw)
    except ValueError:
        return default
    return value if value > 0 else default


def _format_error(exc: Exception) -> str:
    text = str(exc).strip()
    message = text if text else type(exc).__name__
    return message[:MAX_ERROR_MESSAGE_LENGTH]


def recover_stale_jobs(conn: psycopg.Connection[Any]) -> int:
    with conn.transaction():
        with conn.cursor() as cur:
            cur.execute(RECOVER_STALE_JOBS_SQL)
            return cur.rowcount or 0


def claim_next_job(conn: psycopg.Connection[Any]) -> ClaimedJob | None:
    with conn.transaction():
        with conn.cursor() as cur:
            cur.execute(CLAIM_NEXT_JOB_SQL)
            row = cur.fetchone()
            if row is None:
                return None
            return ClaimedJob(
                job_id=str(row[0]),
                file_id=str(row[1]),
                space_id=str(row[2]),
                storage_key=str(row[3]),
                extension=str(row[4]),
            )


def mark_job_done(
    conn: psycopg.Connection[Any],
    job: ClaimedJob,
    preview_key: str,
) -> None:
    with conn.transaction():
        with conn.cursor() as cur:
            cur.execute(MARK_JOB_DONE_SQL, (job.job_id,))
            cur.execute(MARK_FILE_READY_SQL, (preview_key, job.file_id))


def mark_job_failed(
    conn: psycopg.Connection[Any],
    job: ClaimedJob,
    error_message: str,
) -> None:
    with conn.transaction():
        with conn.cursor() as cur:
            cur.execute(MARK_JOB_FAILED_SQL, (error_message, job.job_id))
            cur.execute(MARK_FILE_FAILED_SQL, (job.file_id,))


def convert_and_upload(
    storage: StorageClient,
    job: ClaimedJob,
    timeout_sec: int,
) -> str:
    ext = job.extension.strip().lower().lstrip(".")
    if ext not in ALLOWED_EXTENSIONS:
        raise ValueError(f"Unsupported file extension for conversion: '{job.extension}'")

    with tempfile.TemporaryDirectory(prefix="dockvellum-job-") as tmp_dir:
        work_dir = Path(tmp_dir)
        input_path = work_dir / f"input.{ext}"
        storage.download_file(job.storage_key, input_path)

        if ext in OFFICE_EXTENSIONS:
            output_path = convert_office_to_pdf(input_path, work_dir, timeout_sec)
            preview_key = f"spaces/{job.space_id}/previews/{job.file_id}/preview.pdf"
            content_type = "application/pdf"
        else:
            output_path = convert_cad_to_svg(input_path, work_dir, ext, timeout_sec)
            preview_key = f"spaces/{job.space_id}/previews/{job.file_id}/preview.svg"
            content_type = "image/svg+xml"

        storage.upload_file(preview_key, output_path, content_type)
        return preview_key


def process_job(
    conn: psycopg.Connection[Any],
    storage: StorageClient,
    job: ClaimedJob,
    timeout_sec: int,
) -> None:
    logger.info(
        "Processing job=%s file=%s ext=%s",
        job.job_id,
        job.file_id,
        job.extension,
    )
    try:
        preview_key = convert_and_upload(storage, job, timeout_sec)
    except Exception as exc:
        error_message = _format_error(exc)
        logger.error(
            "Conversion failed for job=%s file=%s: %s",
            job.job_id,
            job.file_id,
            error_message,
        )
        mark_job_failed(conn, job, error_message)
        return

    mark_job_done(conn, job, preview_key)
    logger.info(
        "Conversion completed for job=%s file=%s preview_key=%s",
        job.job_id,
        job.file_id,
        preview_key,
    )


def main() -> None:
    database_url = os.environ.get("DATABASE_URL", "").strip()
    if not database_url:
        raise RuntimeError("DATABASE_URL environment variable is not set.")

    poll_interval = _get_positive_float("WORKER_POLL_INTERVAL_SECONDS", 2.0)
    timeout_sec = _get_positive_int("WORKER_CONVERSION_TIMEOUT_SECONDS", 120)
    storage = StorageClient()

    shutdown_event = threading.Event()

    def _handle_signal(signum: int, _frame: Any) -> None:
        logger.info("Received signal %s, shutting down worker...", signum)
        shutdown_event.set()

    signal.signal(signal.SIGTERM, _handle_signal)
    signal.signal(signal.SIGINT, _handle_signal)

    logger.info(
        "Worker started (poll_interval=%ss, conversion_timeout=%ss)",
        poll_interval,
        timeout_sec,
    )

    conn: psycopg.Connection[Any] | None = None

    try:
        while not shutdown_event.is_set():
            try:
                if conn is None or conn.closed:
                    conn = psycopg.connect(database_url)
                    recovered = recover_stale_jobs(conn)
                    if recovered > 0:
                        logger.warning(
                            "Recovered %d stale PROCESSING job(s) back to PENDING",
                            recovered,
                        )

                job = claim_next_job(conn)
                if job is None:
                    shutdown_event.wait(poll_interval)
                    continue

                process_job(conn, storage, job, timeout_sec)
            except psycopg.Error as exc:
                logger.exception("Database error in worker loop: %s", exc)
                if conn is not None and not conn.closed:
                    try:
                        conn.close()
                    except Exception:
                        pass
                conn = None
                shutdown_event.wait(poll_interval)
            except Exception as exc:
                logger.exception("Unexpected error in worker loop: %s", exc)
                shutdown_event.wait(poll_interval)
    finally:
        if conn is not None and not conn.closed:
            conn.close()
        logger.info("Worker stopped.")


if __name__ == "__main__":
    main()
