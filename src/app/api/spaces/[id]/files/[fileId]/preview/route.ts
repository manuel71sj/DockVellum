import { and, eq } from "drizzle-orm";
import { NextResponse } from "next/server";
import { db } from "@/db";
import { files } from "@/db/schema";
import { AuthError, requireUser } from "@/lib/auth";
import { getSpaceAccess, isValidUuid } from "@/lib/spaces";
import { getStorageObjectStream } from "@/lib/storage";

export const dynamic = "force-dynamic";

const DIRECT_PREVIEW_CONTENT_TYPES: Record<string, string> = {
  pdf: "application/pdf",
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  webp: "image/webp",
  gif: "image/gif",
  svg: "image/svg+xml",
  txt: "text/plain; charset=utf-8",
  md: "text/markdown; charset=utf-8",
  json: "application/json; charset=utf-8",
};

function resolvePreviewTarget(file: {
  extension: string;
  storageKey: string;
  previewKey: string | null;
  previewStatus: string;
}): { key: string; contentType: string } | null {
  if (file.previewStatus === "READY" && file.previewKey) {
    const lowerPreviewKey = file.previewKey.toLowerCase();
    if (lowerPreviewKey.endsWith(".pdf")) {
      return { key: file.previewKey, contentType: "application/pdf" };
    }
    if (lowerPreviewKey.endsWith(".svg")) {
      return { key: file.previewKey, contentType: "image/svg+xml" };
    }
  }

  const normalizedExt = file.extension.toLowerCase().replace(/^\./, "");
  const directContentType = DIRECT_PREVIEW_CONTENT_TYPES[normalizedExt];
  if (directContentType) {
    return { key: file.storageKey, contentType: directContentType };
  }

  return null;
}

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
  if (!access || !access.permissions.canView) {
    return NextResponse.json(
      { error: "파일 미리보기 권한이 없습니다." },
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

  if (file.previewStatus === "PENDING" || file.previewStatus === "PROCESSING") {
    return NextResponse.json(
      {
        status: file.previewStatus,
        message: "미리보기 변환이 진행 중입니다.",
      },
      {
        status: 202,
        headers: { "Cache-Control": "no-store" },
      }
    );
  }

  if (file.previewStatus === "FAILED") {
    return NextResponse.json(
      {
        status: file.previewStatus,
        error: "미리보기 변환에 실패했습니다.",
      },
      {
        status: 422,
        headers: { "Cache-Control": "no-store" },
      }
    );
  }

  const target = resolvePreviewTarget(file);
  if (!target) {
    return NextResponse.json(
      { error: "미리보기를 지원하지 않는 파일 형식입니다." },
      {
        status: 415,
        headers: { "Cache-Control": "no-store" },
      }
    );
  }

  const object = await getStorageObjectStream(target.key);
  if (!object) {
    return NextResponse.json(
      { error: "미리보기 파일을 스토리지에서 찾을 수 없습니다." },
      {
        status: 404,
        headers: { "Cache-Control": "no-store" },
      }
    );
  }

  const headers = new Headers({
    "Content-Type": target.contentType,
    "X-Content-Type-Options": "nosniff",
    "Cache-Control": "private, max-age=60",
    "Content-Disposition": "inline",
  });

  if (object.contentLength !== null && object.contentLength >= 0) {
    headers.set("Content-Length", String(object.contentLength));
  }

  if (target.contentType === "image/svg+xml") {
    headers.set(
      "Content-Security-Policy",
      "default-src 'none'; style-src 'unsafe-inline'; sandbox"
    );
  }

  return new Response(object.stream, {
    status: 200,
    headers,
  });
}
