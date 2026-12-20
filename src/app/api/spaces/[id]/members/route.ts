import { asc, eq } from "drizzle-orm";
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

function parseBooleanField(
  value: unknown,
  defaultValue: boolean
): boolean | null {
  if (value === undefined) {
    return defaultValue;
  }
  if (typeof value !== "boolean") {
    return null;
  }
  return value;
}

export async function GET(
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

  const { id: spaceId } = await context.params;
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

  const rows = await db
    .select({
      userId: spaceMembers.userId,
      name: users.name,
      email: users.email,
      role: users.role,
      canView: spaceMembers.canView,
      canUpload: spaceMembers.canUpload,
      canDownload: spaceMembers.canDownload,
      canDelete: spaceMembers.canDelete,
      createdAt: spaceMembers.createdAt,
    })
    .from(spaceMembers)
    .innerJoin(users, eq(spaceMembers.userId, users.id))
    .where(eq(spaceMembers.spaceId, spaceId))
    .orderBy(asc(users.name), asc(users.email));

  return NextResponse.json(
    {
      members: rows.map((row) => ({
        userId: row.userId,
        name: row.name,
        email: row.email,
        role: row.role,
        canView: row.canView,
        canUpload: row.canUpload,
        canDownload: row.canDownload,
        canDelete: row.canDelete,
        createdAt: row.createdAt.toISOString(),
      })),
    },
    { status: 200 }
  );
}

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
  let space;
  try {
    space = await requireSpaceManager(user, spaceId);
  } catch (error) {
    if (error instanceof SpaceManagerError) {
      return NextResponse.json(
        { error: error.message },
        { status: error.status }
      );
    }
    throw error;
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
  const targetUserId = record.userId;
  if (typeof targetUserId !== "string" || !isValidUuid(targetUserId)) {
    return NextResponse.json(
      { error: "올바르지 않은 사용자 ID입니다." },
      { status: 400 }
    );
  }

  const canView = parseBooleanField(record.canView, true);
  const canUpload = parseBooleanField(record.canUpload, false);
  const canDownload = parseBooleanField(record.canDownload, false);
  const canDelete = parseBooleanField(record.canDelete, false);

  if (
    canView === null ||
    canUpload === null ||
    canDownload === null ||
    canDelete === null
  ) {
    return NextResponse.json(
      { error: "권한 필드는 boolean 값이어야 합니다." },
      { status: 400 }
    );
  }

  if (targetUserId === space.ownerId) {
    return NextResponse.json(
      { error: "스페이스 소유자는 별도로 초대할 수 없습니다." },
      { status: 400 }
    );
  }

  const [targetUser] = await db
    .select({
      id: users.id,
      name: users.name,
      email: users.email,
      role: users.role,
    })
    .from(users)
    .where(eq(users.id, targetUserId))
    .limit(1);

  if (!targetUser) {
    return NextResponse.json(
      { error: "초대할 사용자를 찾을 수 없습니다." },
      { status: 404 }
    );
  }

  if (targetUser.role === "ADMIN") {
    return NextResponse.json(
      { error: "시스템 관리자는 기본 전체 권한을 보유하므로 별도로 초대할 수 없습니다." },
      { status: 400 }
    );
  }

  try {
    const [inserted] = await db
      .insert(spaceMembers)
      .values({
        spaceId,
        userId: targetUser.id,
        canView,
        canUpload,
        canDownload,
        canDelete,
      })
      .returning();

    return NextResponse.json(
      {
        member: {
          userId: targetUser.id,
          name: targetUser.name,
          email: targetUser.email,
          role: targetUser.role,
          canView: inserted.canView,
          canUpload: inserted.canUpload,
          canDownload: inserted.canDownload,
          canDelete: inserted.canDelete,
          createdAt: inserted.createdAt.toISOString(),
        },
      },
      { status: 201 }
    );
  } catch (error) {
    const pgError = error as { code?: string; cause?: { code?: string } };
    const code = pgError.code ?? pgError.cause?.code;
    if (code === "23505") {
      return NextResponse.json(
        { error: "이미 스페이스에 초대된 사용자입니다." },
        { status: 409 }
      );
    }
    throw error;
  }
}
