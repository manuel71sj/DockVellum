import { randomBytes } from "node:crypto";
import { desc, eq } from "drizzle-orm";
import { NextResponse } from "next/server";
import { db } from "@/db";
import { guestLinks } from "@/db/schema";
import { AuthError, requireUser } from "@/lib/auth";
import { toGuestLinkSummary } from "@/lib/guest-auth";
import { hashPassword } from "@/lib/password";
import { requireSpaceManager, SpaceManagerError } from "@/lib/spaces";

export const dynamic = "force-dynamic";

const DATE_ONLY_PATTERN = /^\d{4}-\d{2}-\d{2}$/;
const MIN_PASSWORD_LENGTH = 4;
const MAX_PASSWORD_LENGTH = 128;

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

function parseExpiresAt(value: unknown): Date | null {
  if (typeof value !== "string") {
    return null;
  }

  const trimmed = value.trim();
  if (trimmed.length === 0) {
    return null;
  }

  if (DATE_ONLY_PATTERN.test(trimmed)) {
    const [yearStr, monthStr, dayStr] = trimmed.split("-");
    const year = Number(yearStr);
    const month = Number(monthStr);
    const day = Number(dayStr);
    const parsed = new Date(`${trimmed}T23:59:59.999Z`);
    if (
      Number.isNaN(parsed.getTime()) ||
      parsed.getUTCFullYear() !== year ||
      parsed.getUTCMonth() + 1 !== month ||
      parsed.getUTCDate() !== day
    ) {
      return null;
    }
    return parsed;
  }

  const parsed = new Date(trimmed);
  if (Number.isNaN(parsed.getTime())) {
    return null;
  }

  return parsed;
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
    .select()
    .from(guestLinks)
    .where(eq(guestLinks.spaceId, spaceId))
    .orderBy(desc(guestLinks.createdAt));

  return NextResponse.json(
    {
      guestLinks: rows.map(toGuestLinkSummary),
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
  const password = record.password;
  if (
    typeof password !== "string" ||
    password.length < MIN_PASSWORD_LENGTH ||
    password.length > MAX_PASSWORD_LENGTH
  ) {
    return NextResponse.json(
      {
        error: `비밀번호는 ${MIN_PASSWORD_LENGTH}자 이상 ${MAX_PASSWORD_LENGTH}자 이하여야 합니다.`,
      },
      { status: 400 }
    );
  }

  const expiresAt = parseExpiresAt(record.expiresAt);
  if (!expiresAt) {
    return NextResponse.json(
      { error: "유효한 만료 일시(expiresAt)를 입력해 주세요." },
      { status: 400 }
    );
  }

  if (expiresAt.getTime() <= Date.now()) {
    return NextResponse.json(
      { error: "만료 일시는 현재 시각보다 미래여야 합니다." },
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

  const token = randomBytes(24).toString("base64url");
  const passwordHash = await hashPassword(password);

  const [created] = await db
    .insert(guestLinks)
    .values({
      spaceId,
      token,
      passwordHash,
      canView,
      canUpload,
      canDownload,
      canDelete,
      expiresAt,
      createdBy: user.id,
    })
    .returning();

  return NextResponse.json(
    {
      guestLink: toGuestLinkSummary(created),
    },
    { status: 201 }
  );
}
