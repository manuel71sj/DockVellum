import { NextResponse } from "next/server";
import { db } from "@/db";
import { spaces } from "@/db/schema";
import { AuthError, requireUser } from "@/lib/auth";
import {
  canUserCreateSpace,
  FULL_SPACE_PERMISSIONS,
  listSpacesForUser,
  toSpaceSummary,
} from "@/lib/spaces";

export const dynamic = "force-dynamic";

export async function GET() {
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

  const list = await listSpacesForUser(user);
  return NextResponse.json({ spaces: list }, { status: 200 });
}

export async function POST(request: Request) {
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

  if (!canUserCreateSpace(user)) {
    return NextResponse.json(
      { error: "스페이스 생성 권한이 없습니다." },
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

  const { name, description } = body as Record<string, unknown>;

  if (typeof name !== "string" || name.trim().length === 0) {
    return NextResponse.json(
      { error: "스페이스 이름을 입력해 주세요." },
      { status: 400 }
    );
  }

  if (
    description !== undefined &&
    description !== null &&
    typeof description !== "string"
  ) {
    return NextResponse.json(
      { error: "스페이스 설명 형식이 올바르지 않습니다." },
      { status: 400 }
    );
  }

  const trimmedName = name.trim();
  const normalizedDescription =
    typeof description === "string" && description.trim().length > 0
      ? description.trim()
      : null;

  const [created] = await db
    .insert(spaces)
    .values({
      name: trimmedName,
      description: normalizedDescription,
      ownerId: user.id,
    })
    .returning();

  return NextResponse.json(
    {
      space: toSpaceSummary(created, "OWNER", FULL_SPACE_PERMISSIONS),
    },
    { status: 201 }
  );
}
