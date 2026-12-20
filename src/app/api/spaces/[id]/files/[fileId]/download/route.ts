import { and, eq } from "drizzle-orm";
import { NextResponse } from "next/server";
import { db } from "@/db";
import { files } from "@/db/schema";
import { AuthError, requireUser } from "@/lib/auth";
import {
  buildAttachmentContentDisposition,
  sanitizeContentType,
} from "@/lib/download";
import { getSpaceAccess, isValidUuid } from "@/lib/spaces";
import { getStorageObjectStream } from "@/lib/storage";

export const dynamic = "force-dynamic";

export async function GET(
  _request: Request,
  context: { params: Promise<{ id: string; fileId: string }> }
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

  const { id: spaceId, fileId } = await context.params;
  if (!isValidUuid(spaceId) || !isValidUuid(fileId)) {
    return NextResponse.json(
      { error: "올바르지 않은 스페이스 또는 파일 ID입니다." },
      { status: 400 }
    );
  }

  const access = await getSpaceAccess(user, spaceId);
  if (!access || !access.permissions.canDownload) {
    return NextResponse.json(
      { error: "파일 다운로드 권한이 없습니다." },
      { status: 403 }
    );
  }

  const [file] = await db
    .select()
    .from(files)
    .where(and(eq(files.id, fileId), eq(files.spaceId, spaceId)))
    .limit(1);

  if (!file) {
    return NextResponse.json(
      { error: "파일을 찾을 수 없습니다." },
      { status: 404 }
    );
  }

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
