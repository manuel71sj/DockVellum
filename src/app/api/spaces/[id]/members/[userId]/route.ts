import { and, eq } from "drizzle-orm";
import { NextResponse } from "next/server";
import { db } from "@/db";
import { spaceMembers, users } from "@/db/schema";
import { AuthError, requireUser } from "@/lib/auth";
import {
  isValidUuid,
  requireSpaceManager,
  SpaceManagerError,
} from "@/lib/spaces";

export const dynamic = "force-dynamic";

export async function PATCH(
  request: Request,
  context: { params: Promise<{ id: string; userId: string }> }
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

  const { id: spaceId, userId } = await context.params;
  try {
    await requireSpaceManager(user, spaceId);
  } catch (error) {
    if (error instanceof SpaceManagerError) {
      return NextResponse.json(
        { error: error.message },
        { status: error.status }
      );
    }
    throw error;
  }

  if (!isValidUuid(userId)) {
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

  const record = body as Record<string, unknown>;
  const updates: Partial<{
    canView: boolean;
    canUpload: boolean;
    canDownload: boolean;
    canDelete: boolean;
  }> = {};

  for (const key of [
    "canView",
    "canUpload",
    "canDownload",
    "canDelete",
  ] as const) {
    if (record[key] !== undefined) {
      if (typeof record[key] !== "boolean") {
        return NextResponse.json(
          { error: "권한 필드는 boolean 값이어야 합니다." },
          { status: 400 }
        );
      }
      updates[key] = record[key];
    }
  }

  if (Object.keys(updates).length === 0) {
    return NextResponse.json(
      { error: "수정할 권한 항목을 하나 이상 지정해 주세요." },
      { status: 400 }
    );
  }

  const [updated] = await db
    .update(spaceMembers)
    .set(updates)
    .where(
      and(eq(spaceMembers.spaceId, spaceId), eq(spaceMembers.userId, userId))
    )
    .returning();

  if (!updated) {
    return NextResponse.json(
      { error: "스페이스 멤버를 찾을 수 없습니다." },
      { status: 404 }
    );
  }

  const [targetUser] = await db
    .select({
      name: users.name,
      email: users.email,
      role: users.role,
    })
    .from(users)
    .where(eq(users.id, userId))
    .limit(1);

  return NextResponse.json(
    {
      member: {
        userId: updated.userId,
        name: targetUser?.name ?? "",
        email: targetUser?.email ?? "",
        role: targetUser?.role ?? "MEMBER",
        canView: updated.canView,
        canUpload: updated.canUpload,
        canDownload: updated.canDownload,
        canDelete: updated.canDelete,
        createdAt: updated.createdAt.toISOString(),
      },
    },
    { status: 200 }
  );
}

export async function DELETE(
  _request: Request,
  context: { params: Promise<{ id: string; userId: string }> }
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

  const { id: spaceId, userId } = await context.params;
  try {
    await requireSpaceManager(user, spaceId);
  } catch (error) {
    if (error instanceof SpaceManagerError) {
      return NextResponse.json(
        { error: error.message },
        { status: error.status }
      );
    }
    throw error;
  }

  if (!isValidUuid(userId)) {
    return NextResponse.json(
      { error: "올바르지 않은 사용자 ID입니다." },
      { status: 400 }
    );
  }

  const deleted = await db
    .delete(spaceMembers)
    .where(
      and(eq(spaceMembers.spaceId, spaceId), eq(spaceMembers.userId, userId))
    )
    .returning({ userId: spaceMembers.userId });

  if (deleted.length === 0) {
    return NextResponse.json(
      { error: "스페이스 멤버를 찾을 수 없습니다." },
      { status: 404 }
    );
  }

  return NextResponse.json({ deletedUserId: userId }, { status: 200 });
}
