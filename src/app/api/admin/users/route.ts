import { asc } from "drizzle-orm";
import { NextResponse } from "next/server";
import { db } from "@/db";
import { users } from "@/db/schema";
import { AuthError, publicUserColumns, requireAdmin } from "@/lib/auth";
import { hashPassword } from "@/lib/password";

export const dynamic = "force-dynamic";

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function isUniqueViolation(error: unknown): boolean {
  if (typeof error !== "object" || error === null) {
    return false;
  }
  const pgError = error as { code?: unknown; cause?: { code?: unknown } };
  return pgError.code === "23505" || pgError.cause?.code === "23505";
}

export async function GET() {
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

  const list = await db
    .select(publicUserColumns)
    .from(users)
    .orderBy(asc(users.createdAt));

  return NextResponse.json({ users: list }, { status: 200 });
}

export async function POST(request: Request) {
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

  const {
    email: rawEmail,
    name: rawName,
    password,
    canCreateSpace: rawCanCreateSpace,
  } = body as Record<string, unknown>;

  if (typeof rawEmail !== "string") {
    return NextResponse.json(
      { error: "올바른 이메일 주소를 입력해 주세요." },
      { status: 400 }
    );
  }

  const email = rawEmail.trim().toLowerCase();
  if (!EMAIL_PATTERN.test(email)) {
    return NextResponse.json(
      { error: "올바른 이메일 주소를 입력해 주세요." },
      { status: 400 }
    );
  }

  if (typeof rawName !== "string" || !rawName.trim()) {
    return NextResponse.json(
      { error: "이름을 입력해 주세요." },
      { status: 400 }
    );
  }
  const name = rawName.trim();

  if (typeof password !== "string" || password.length < 8) {
    return NextResponse.json(
      { error: "비밀번호는 8자 이상이어야 합니다." },
      { status: 400 }
    );
  }

  if (
    rawCanCreateSpace !== undefined &&
    typeof rawCanCreateSpace !== "boolean"
  ) {
    return NextResponse.json(
      { error: "스페이스 생성 권한 값이 올바르지 않습니다." },
      { status: 400 }
    );
  }
  const canCreateSpace = rawCanCreateSpace ?? false;

  const passwordHash = await hashPassword(password);

  try {
    const [created] = await db
      .insert(users)
      .values({
        email,
        name,
        passwordHash,
        role: "MEMBER",
        canCreateSpace,
      })
      .returning(publicUserColumns);

    return NextResponse.json({ user: created }, { status: 201 });
  } catch (error) {
    if (isUniqueViolation(error)) {
      return NextResponse.json(
        { error: "이미 등록된 이메일입니다." },
        { status: 409 }
      );
    }
    throw error;
  }
}
