import { eq } from "drizzle-orm";
import { NextResponse } from "next/server";
import { db } from "@/db";
import { users } from "@/db/schema";
import { AuthError, publicUserColumns, requireAdmin } from "@/lib/auth";

export const dynamic = "force-dynamic";

const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function PATCH(
  request: Request,
  context: { params: Promise<{ id: string }> }
) {
  try {
    await requireAdmin();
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
      { error: "올바르지 않은 사용자 ID입니다." },
      { status: 400 }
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

  const { canCreateSpace } = body as Record<string, unknown>;
  if (typeof canCreateSpace !== "boolean") {
    return NextResponse.json(
      { error: "canCreateSpace 값은 boolean이어야 합니다." },
      { status: 400 }
    );
  }

  const [target] = await db
    .select(publicUserColumns)
    .from(users)
    .where(eq(users.id, id))
    .limit(1);

  if (!target) {
    return NextResponse.json(
      { error: "사용자를 찾을 수 없습니다." },
      { status: 404 }
    );
  }

  if (target.role === "ADMIN") {
    if (!canCreateSpace) {
      return NextResponse.json(
        { error: "관리자 계정의 스페이스 생성 권한은 회수할 수 없습니다." },
        { status: 400 }
      );
    }
    return NextResponse.json({ user: target }, { status: 200 });
  }

  const [updated] = await db
    .update(users)
    .set({
      canCreateSpace,
      updatedAt: new Date(),
    })
    .where(eq(users.id, id))
    .returning(publicUserColumns);

  return NextResponse.json({ user: updated }, { status: 200 });
}
