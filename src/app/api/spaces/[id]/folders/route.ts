import { NextResponse } from "next/server";
import {
  ensureFolderPath,
  findSpaceFolder,
  normalizePathSegments,
  toFolderSummary,
} from "@/lib/files";
import { getSpaceActorAccess, isValidUuid } from "@/lib/spaces";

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
      { error: "폴더 생성 권한이 없습니다." },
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

  const { name, relativePath, parentFolderId } = body as Record<
    string,
    unknown
  >;

  let resolvedParentId: string | null = null;
  if (parentFolderId !== undefined && parentFolderId !== null && parentFolderId !== "") {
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
    resolvedParentId = parentFolder.id;
  }

  const rawPath =
    typeof relativePath === "string" && relativePath.trim().length > 0
      ? relativePath
      : typeof name === "string"
        ? name
        : "";

  const segments = normalizePathSegments(rawPath);
  if (!segments || segments.length === 0) {
    return NextResponse.json(
      { error: "올바르지 않은 폴더 이름 또는 경로입니다." },
      { status: 400 }
    );
  }

  const folder = await ensureFolderPath({
    spaceId,
    parentFolderId: resolvedParentId,
    segments,
    createdBy: access.actorType === "MEMBER" ? access.user.id : null,
  });

  if (!folder) {
    return NextResponse.json(
      { error: "폴더를 생성하지 못했습니다." },
      { status: 400 }
    );
  }

  return NextResponse.json(
    { folder: toFolderSummary(folder) },
    { status: 201 }
  );
}
