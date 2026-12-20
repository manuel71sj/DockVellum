import { randomUUID } from "node:crypto";
import { NextResponse } from "next/server";
import { AuthError, requireUser } from "@/lib/auth";
import {
  buildOriginalStorageKey,
  findSpaceFolder,
  normalizeRelativePath,
} from "@/lib/files";
import { getSpaceAccess, isValidUuid } from "@/lib/spaces";
import { createPresignedUploadUrl, getMaxFileSizeBytes } from "@/lib/storage";

export const dynamic = "force-dynamic";

const PRESIGN_EXPIRES_IN_SECONDS = 900;

export async function POST(
  request: Request,
  context: { params: Promise<{ id: string }> }
) {
  let user;
  try {
    user = await requireUser();
  } catch (error) {
    if (error instanceof AuthError) {
      return NextResponse.json(
        { error: error.message },
        { status: error.status }
      );
    }
    throw error;
  }

  const { id: spaceId } = await context.params;
  if (!isValidUuid(spaceId)) {
    return NextResponse.json(
      { error: "올바르지 않은 스페이스 ID입니다." },
      { status: 400 }
    );
  }

  const access = await getSpaceAccess(user, spaceId);
  if (!access || !access.permissions.canUpload) {
    return NextResponse.json(
      { error: "파일 업로드 권한이 없습니다." },
      { status: 403 }
    );
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json(
      { error: "요청 형식이 올바르지 않습니다." },
      { status: 400 }
    );
  }

  if (typeof body !== "object" || body === null || Array.isArray(body)) {
    return NextResponse.json(
      { error: "요청 형식이 올바르지 않습니다." },
      { status: 400 }
    );
  }

  const { relativePath, fileName, contentType, sizeBytes, parentFolderId } =
    body as Record<string, unknown>;

  const rawPath =
    typeof relativePath === "string" && relativePath.trim().length > 0
      ? relativePath
      : typeof fileName === "string"
        ? fileName
        : "";

  const normalized = normalizeRelativePath(rawPath);
  if (!normalized) {
    return NextResponse.json(
      { error: "올바르지 않은 파일 경로입니다." },
      { status: 400 }
    );
  }

  if (
    typeof sizeBytes !== "number" ||
    !Number.isInteger(sizeBytes) ||
    sizeBytes < 0
  ) {
    return NextResponse.json(
      { error: "파일 크기는 0 이상의 정수여야 합니다." },
      { status: 400 }
    );
  }

  const maxFileSizeBytes = getMaxFileSizeBytes();
  if (sizeBytes > maxFileSizeBytes) {
    const maxMb = Math.round(maxFileSizeBytes / (1024 * 1024));
    return NextResponse.json(
      { error: `파일 크기가 최대 허용 용량(${maxMb}MB)을 초과했습니다.` },
      { status: 413 }
    );
  }

  if (
    parentFolderId !== undefined &&
    parentFolderId !== null &&
    parentFolderId !== ""
  ) {
    if (typeof parentFolderId !== "string" || !isValidUuid(parentFolderId)) {
      return NextResponse.json(
        { error: "올바르지 않은 상위 폴더 ID입니다." },
        { status: 400 }
      );
    }

    const parentFolder = await findSpaceFolder(spaceId, parentFolderId);
    if (!parentFolder) {
      return NextResponse.json(
        { error: "상위 폴더를 찾을 수 없습니다." },
        { status: 404 }
      );
    }
  }

  const mimeType =
    typeof contentType === "string" && contentType.trim().length > 0
      ? contentType.trim()
      : "application/octet-stream";

  const fileId = randomUUID();
  const storageKey = buildOriginalStorageKey(
    spaceId,
    fileId,
    normalized.fileName
  );

  const uploadUrl = await createPresignedUploadUrl({
    key: storageKey,
    contentType: mimeType,
    contentLength: sizeBytes,
    expiresIn: PRESIGN_EXPIRES_IN_SECONDS,
  });

  return NextResponse.json(
    {
      fileId,
      storageKey,
      uploadUrl,
      method: "PUT",
      headers: {
        "Content-Type": mimeType,
      },
      normalizedPath: normalized.normalizedPath,
      expiresIn: PRESIGN_EXPIRES_IN_SECONDS,
    },
    { status: 200 }
  );
}
