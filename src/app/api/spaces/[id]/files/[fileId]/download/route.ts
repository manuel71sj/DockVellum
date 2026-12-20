import { and, eq } from "drizzle-orm";
import { NextResponse } from "next/server";
import { db } from "@/db";
import { files, folders } from "@/db/schema";
import {
  extractRequestMeta,
  formatTargetPath,
  recordAuditLog,
} from "@/lib/audit";
import {
  buildAttachmentContentDisposition,
  sanitizeContentType,
} from "@/lib/download";
import { getSpaceActorAccess, isValidUuid } from "@/lib/spaces";
import { getStorageObjectStream } from "@/lib/storage";

export const dynamic = "force-dynamic";

export async function GET(
  request: Request,
  context: { params: Promise<{ id: string; fileId: string }> }
) {
  const { id: spaceId, fileId } = await context.params;
  const { authenticated, access } = await getSpaceActorAccess(spaceId);
  if (!authenticated) {
    return NextResponse.json(
      { error: "로그인이 필요합니다." },
      { status: 401 }
    );
  }

  if (!isValidUuid(spaceId) || !isValidUuid(fileId)) {
    return NextResponse.json(
      { error: "올바르지 않은 스페이스 또는 파일 ID입니다." },
      { status: 400 }
    );
  }

  if (!access || !access.permissions.canDownload) {
    return NextResponse.json(
      { error: "파일 다운로드 권한이 없습니다." },
      { status: 403 }
    );
  }

  const [row] = await db
    .select({
      file: files,
      folderPath: folders.path,
    })
    .from(files)
    .leftJoin(folders, eq(files.folderId, folders.id))
    .where(and(eq(files.id, fileId), eq(files.spaceId, spaceId)))
    .limit(1);

  if (!row) {
    return NextResponse.json(
      { error: "파일을 찾을 수 없습니다." },
      { status: 404 }
    );
  }

  const { file, folderPath } = row;

  const object = await getStorageObjectStream(file.storageKey);
  if (!object) {
    return NextResponse.json(
      { error: "파일을 스토리지에서 찾을 수 없습니다." },
      {
        status: 404,
        headers: { "Cache-Control": "no-store" },
      }
    );
  }

  await recordAuditLog({
    spaceId,
    action: "DOWNLOAD_FILE",
    actorType: access.actorType,
    actorUserId: access.actorType === "MEMBER" ? access.user.id : null,
    actorEmail:
      access.actorType === "MEMBER" ? access.user.email : access.guestEmail,
    targetPath: formatTargetPath(folderPath, file.name),
    ...extractRequestMeta(request),
  });

  const headers = new Headers({
    "Content-Type": sanitizeContentType(file.mimeType, object.contentType),
    "Content-Disposition": buildAttachmentContentDisposition(file.name),
    "X-Content-Type-Options": "nosniff",
    "Cache-Control": "private, no-store",
  });

  if (object.contentLength !== null && object.contentLength >= 0) {
    headers.set("Content-Length", String(object.contentLength));
  }

  return new Response(object.stream, {
    status: 200,
    headers,
  });
}
