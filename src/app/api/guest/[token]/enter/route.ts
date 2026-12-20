import { and, eq, gt, isNull } from "drizzle-orm";
import { NextResponse } from "next/server";
import { db } from "@/db";
import { guestLinks } from "@/db/schema";
import { extractRequestMeta, recordAuditLog } from "@/lib/audit";
import { createGuestSession } from "@/lib/guest-auth";
import { verifyPassword } from "@/lib/password";

export const dynamic = "force-dynamic";

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export async function POST(
  request: Request,
  context: { params: Promise<{ token: string }> }
) {
  const { token } = await context.params;
  if (!token || token.trim().length === 0) {
    return NextResponse.json(
      { error: "유효하지 않은 공유 링크입니다." },
      { status: 404 }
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
  const rawEmail = typeof record.email === "string" ? record.email.trim() : "";
  const password = typeof record.password === "string" ? record.password : "";

  if (
    rawEmail.length > 320 ||
    /[\u0000-\u001F\u007F]/.test(rawEmail) ||
    !EMAIL_PATTERN.test(rawEmail)
  ) {
    return NextResponse.json(
      { error: "올바른 이메일 주소를 입력해 주세요." },
      { status: 400 }
    );
  }

  if (password.length === 0) {
    return NextResponse.json(
      { error: "비밀번호를 입력해 주세요." },
      { status: 400 }
    );
  }

  const [link] = await db
    .select()
    .from(guestLinks)
    .where(eq(guestLinks.token, token))
    .limit(1);

  if (!link) {
    return NextResponse.json(
      { error: "유효하지 않은 공유 링크입니다." },
      { status: 404 }
    );
  }

  if (link.revokedAt !== null) {
    return NextResponse.json(
      { error: "폐기된 공유 링크입니다." },
      { status: 403 }
    );
  }

  if (link.expiresAt.getTime() <= Date.now()) {
    return NextResponse.json(
      { error: "만료된 공유 링크입니다." },
      { status: 403 }
    );
  }

  const valid = await verifyPassword(password, link.passwordHash);
  if (!valid) {
    return NextResponse.json(
      { error: "비밀번호가 올바르지 않습니다." },
      { status: 401 }
    );
  }

  // Re-verify link is still active after async scrypt verification (prevents TOCTOU)
  const [stillActive] = await db
    .select({ id: guestLinks.id, expiresAt: guestLinks.expiresAt })
    .from(guestLinks)
    .where(
      and(
        eq(guestLinks.id, link.id),
        isNull(guestLinks.revokedAt),
        gt(guestLinks.expiresAt, new Date())
      )
    )
    .limit(1);

  if (!stillActive) {
    return NextResponse.json(
      { error: "만료되었거나 폐기된 공유 링크입니다." },
      { status: 403 }
    );
  }

  const normalizedEmail = rawEmail.toLowerCase();
  const { expiresAt } = await createGuestSession({
    guestLinkId: link.id,
    spaceId: link.spaceId,
    email: normalizedEmail,
    linkExpiresAt: stillActive.expiresAt,
  });

  await recordAuditLog({
    spaceId: link.spaceId,
    action: "GUEST_ENTER",
    actorType: "GUEST",
    actorUserId: null,
    actorEmail: normalizedEmail,
    targetPath: "/",
    ...extractRequestMeta(request),
  });

  return NextResponse.json(
    {
      guest: {
        email: normalizedEmail,
        spaceId: link.spaceId,
        expiresAt: expiresAt.toISOString(),
        permissions: {
          canView: link.canView,
          canUpload: link.canUpload,
          canDownload: link.canDownload,
          canDelete: link.canDelete,
        },
      },
    },
    { status: 200 }
  );
}
