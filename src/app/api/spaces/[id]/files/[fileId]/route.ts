import { and, eq } from "drizzle-orm";
import { NextResponse } from "next/server";
import { db } from "@/db";
import { files, folders, users } from "@/db/schema";
import { toFileSummary } from "@/lib/files";
import { getSpaceActorAccess, isValidUuid } from "@/lib/spaces";

export const dynamic = "force-dynamic";

export async function GET(
  _request: Request,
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

  if (!access || !access.permissions.canView) {
    return NextResponse.json(
      { error: "파일 조회 권한이 없습니다." },
      { status: 403 }
    );
  }

  const [row] = await db
    .select({
      file: files,
      uploaderName: users.name,
      folderPath: folders.path,
    })
    .from(files)
    .leftJoin(users, eq(files.uploadedBy, users.id))
    .leftJoin(folders, eq(files.folderId, folders.id))
    .where(and(eq(files.id, fileId), eq(files.spaceId, spaceId)))
    .limit(1);

  if (!row) {
    return NextResponse.json(
      { error: "파일을 찾을 수 없습니다." },
      { status: 404 }
    );
  }

  return NextResponse.json(
    {
      file: toFileSummary(row.file, {
        uploaderName: row.uploaderName ?? null,
        folderPath: row.folderPath ?? null,
      }),
    },
    {
      status: 200,
      headers: {
        "Cache-Control": "no-store",
      },
    }
  );
}
