import { NextResponse } from "next/server";
import { db } from "@/db";
import { conversionJobs, files } from "@/db/schema";
import {
  extractRequestMeta,
  formatTargetPath,
  recordAuditLog,
} from "@/lib/audit";
import {
  buildOriginalStorageKey,
  ensureFolderPath,
  extractExtension,
  findSpaceFolder,
  getInitialPreviewStatus,
  normalizeRelativePath,
  toFileSummary,
} from "@/lib/files";
import { getSpaceActorAccess, isValidUuid } from "@/lib/spaces";
import {
  deleteStorageObjects,
  getMaxFileSizeBytes,
  headStorageObject,
} from "@/lib/storage";

export const dynamic = "force-dynamic";

export async function POST(
  request: Request,
  context: { params: Promise<{ id: string }> }
) {
  const { id: spaceId } = await context.params;
  const { authenticated, access } = await getSpaceActorAccess(spaceId);
  if (!authenticated) {
    return NextResponse.json(
      { error: "로그인이 필요합니다." },
      { status: 401 }
    );
  }

  if (!isValidUuid(spaceId)) {
    return NextResponse.json(
      { error: "올바르지 않은 스페이스 ID입니다." },
      { status: 400 }
    );
  }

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

  const {
    fileId,
    storageKey,
    relativePath,
    fileName,
    mimeType,
    parentFolderId,
  } = body as Record<string, unknown>;

  if (typeof fileId !== "string" || !isValidUuid(fileId)) {
    return NextResponse.json(
      { error: "올바르지 않은 파일 ID입니다." },
      { status: 400 }
    );
  }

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

  const expectedStorageKey = buildOriginalStorageKey(
    spaceId,
    fileId,
    normalized.fileName
  );

  if (typeof storageKey !== "string" || storageKey !== expectedStorageKey) {
    return NextResponse.json(
      { error: "유효하지 않은 스토리지 키입니다." },
      { status: 400 }
    );
  }

  let parentFolder = null;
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

    parentFolder = await findSpaceFolder(spaceId, parentFolderId);
    if (!parentFolder) {
      return NextResponse.json(
        { error: "상위 폴더를 찾을 수 없습니다." },
        { status: 404 }
      );
    }
  }

  const head = await headStorageObject(storageKey);
  if (!head) {
    return NextResponse.json(
      { error: "스토리지에 업로드된 파일을 찾을 수 없습니다." },
      { status: 400 }
    );
  }

  const maxFileSizeBytes = getMaxFileSizeBytes();
  if (head.contentLength > maxFileSizeBytes) {
    await deleteStorageObjects([storageKey]);
    const maxMb = Math.round(maxFileSizeBytes / (1024 * 1024));
    return NextResponse.json(
      { error: `업로드된 파일 크기가 최대 허용 용량(${maxMb}MB)을 초과했습니다.` },
      { status: 413 }
    );
  }

  const actorUserId = access.actorType === "MEMBER" ? access.user.id : null;

  const targetFolder =
    normalized.folderSegments.length > 0
      ? await ensureFolderPath({
          spaceId,
          parentFolderId: parentFolder?.id ?? null,
          segments: normalized.folderSegments,
          createdBy: actorUserId,
        })
      : parentFolder;

  if (normalized.folderSegments.length > 0 && !targetFolder) {
    return NextResponse.json(
      { error: "상위 폴더를 찾을 수 없습니다." },
      { status: 404 }
    );
  }

  const extension = extractExtension(normalized.fileName);
  const previewStatus = getInitialPreviewStatus(extension);
  const headMime = head.contentType?.trim();
  const resolvedMimeType =
    headMime && headMime.length > 0 && headMime !== "application/octet-stream"
      ? headMime
      : typeof mimeType === "string" && mimeType.trim().length > 0
        ? mimeType.trim()
        : headMime || "application/octet-stream";

  try {
    const created = await db.transaction(async (tx) => {
      const [inserted] = await tx
        .insert(files)
        .values({
          id: fileId,
          spaceId,
          folderId: targetFolder?.id ?? null,
          name: normalized.fileName,
          extension,
          mimeType: resolvedMimeType,
          sizeBytes: head.contentLength,
          storageKey,
          previewStatus,
          uploadedBy: actorUserId,
        })
        .returning();

      if (previewStatus === "PENDING") {
        await tx.insert(conversionJobs).values({
          fileId: inserted.id,
          status: "PENDING",
        });
      }

      return inserted;
    });

    await recordAuditLog({
      spaceId,
      action: "UPLOAD",
      actorType: access.actorType,
      actorUserId,
      actorEmail:
        access.actorType === "MEMBER" ? access.user.email : access.guestEmail,
      targetPath: formatTargetPath(targetFolder?.path ?? null, created.name),
      ...extractRequestMeta(request),
    });

    return NextResponse.json({ file: toFileSummary(created) }, { status: 201 });
  } catch (error) {
    const pgError = error as { code?: string; cause?: { code?: string } };
    const code = pgError.code ?? pgError.cause?.code;
    if (code === "23505") {
      return NextResponse.json(
        { error: "이미 완료 처리된 파일입니다." },
        { status: 409 }
      );
    }
    throw error;
  }
}
