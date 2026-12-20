from __future__ import annotations

import os
from pathlib import Path

import boto3
from botocore.config import Config


def _require_env(name: str) -> str:
    value = os.environ.get(name, "").strip()
    if not value:
        raise RuntimeError(f"{name} environment variable is not set.")
    return value


class StorageClient:
    def __init__(self) -> None:
        self.bucket = _require_env("STORAGE_BUCKET")
        endpoint = os.environ.get("STORAGE_ENDPOINT", "").strip() or None
        region = os.environ.get("STORAGE_REGION", "").strip() or "us-east-1"
        force_path_style = (
            os.environ.get("STORAGE_FORCE_PATH_STYLE", "").strip().lower() == "true"
        )
        access_key_id = _require_env("STORAGE_ACCESS_KEY_ID")
        secret_access_key = _require_env("STORAGE_SECRET_ACCESS_KEY")

        config = (
            Config(s3={"addressing_style": "path"}) if force_path_style else None
        )

        self._client = boto3.client(
            "s3",
            endpoint_url=endpoint,
            region_name=region,
            aws_access_key_id=access_key_id,
            aws_secret_access_key=secret_access_key,
            config=config,
        )

    def download_file(self, key: str, dest_path: Path) -> None:
        dest_path.parent.mkdir(parents=True, exist_ok=True)
        self._client.download_file(self.bucket, key, str(dest_path))

    def upload_file(self, key: str, src_path: Path, content_type: str) -> None:
        self._client.upload_file(
            str(src_path),
            self.bucket,
            key,
            ExtraArgs={"ContentType": content_type},
        )
