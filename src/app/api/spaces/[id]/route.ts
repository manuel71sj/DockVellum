import { eq } from "drizzle-orm";
import { NextResponse } from "next/server";
import { db } from "@/db";
import { spaces } from "@/db/schema";
import { AuthError, requireUser } from "@/lib/auth";
import { deleteSpace } from "@/lib/spaces";

export const dynamic = "force-dynamic";

const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function DELETE(
  _request: Request,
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

  const { id } = await context.params;
  if (!UUID_PATTERN.test(id)) {
    return NextResponse.json(
      { error: "올바르지 않은 스페이스 ID입니다." },
      { status: 400 }
    );
  }

  const [space] = await db
    .select({ id: spaces.id, ownerId: spaces.ownerId })
    .from(spaces)
    .where(eq(spaces.id, id))
    .limit(1);

  if (!space) {
    return NextResponse.json(
      { error: "스페이스를 찾을 수 없습니다." },
      { status: 404 }
    );
  }

  if (space.ownerId !== user.id && user.role !== "ADMIN") {
    return NextResponse.json(
      { error: "스페이스 삭제 권한이 없습니다." },
      { status: 403 }
    );
  }

  const deleted = await deleteSpace(space.id);
  if (!deleted) {
    return NextResponse.json(
      { error: "스페이스를 찾을 수 없습니다." },
      { status: 404 }
    );
  }

  return NextResponse.json({ deletedId: space.id }, { status: 200 });
}
