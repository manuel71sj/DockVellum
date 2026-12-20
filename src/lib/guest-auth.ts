import { createHash, randomBytes } from "node:crypto";
import { and, eq, gt, isNull } from "drizzle-orm";
import { cookies } from "next/headers";
import { db } from "@/db";
import {
  guestLinks,
  guestSessions,
  spaces,
  type GuestLinkRow,
  type SpaceRow,
} from "@/db/schema";

export const GUEST_SESSION_COOKIE_NAME = "dv_guest_session";
export const GUEST_SESSION_TTL_MS = 1000 * 60 * 60 * 24;

export interface GuestLinkSummary {
  id: string;
  spaceId: string;
  token: string;
  canView: boolean;
  canUpload: boolean;
  canDownload: boolean;
  canDelete: boolean;
  expiresAt: string;
  revokedAt: string | null;
  createdAt: string;
}

export function toGuestLinkSummary(
  row: Pick<
    GuestLinkRow,
    | "id"
    | "spaceId"
    | "token"
    | "canView"
    | "canUpload"
    | "canDownload"
    | "canDelete"
    | "expiresAt"
    | "revokedAt"
    | "createdAt"
  >
): GuestLinkSummary {
  return {
    id: row.id,
    spaceId: row.spaceId,
    token: row.token,
    canView: row.canView,
    canUpload: row.canUpload,
    canDownload: row.canDownload,
    canDelete: row.canDelete,
    expiresAt: row.expiresAt.toISOString(),
    revokedAt: row.revokedAt ? row.revokedAt.toISOString() : null,
    createdAt: row.createdAt.toISOString(),
  };
}

export interface CurrentGuestSession {
  sessionId: string;
  guestLinkId: string;
  linkToken: string;
  spaceId: string;
  space: SpaceRow;
  email: string;
  expiresAt: Date;
  linkExpiresAt: Date;
  permissions: {
    canView: boolean;
    canUpload: boolean;
    canDownload: boolean;
    canDelete: boolean;
  };
}

function hashGuestSessionToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

export async function createGuestSession(params: {
  guestLinkId: string;
  spaceId: string;
  email: string;
  linkExpiresAt: Date;
}): Promise<{ expiresAt: Date }> {
  const token = randomBytes(32).toString("base64url");
  const tokenHash = hashGuestSessionToken(token);
  const expiresAt = new Date(
    Math.min(Date.now() + GUEST_SESSION_TTL_MS, params.linkExpiresAt.getTime())
  );

  await db.insert(guestSessions).values({
    tokenHash,
    guestLinkId: params.guestLinkId,
    spaceId: params.spaceId,
    email: params.email,
    expiresAt,
  });

  const cookieStore = await cookies();
  cookieStore.set(GUEST_SESSION_COOKIE_NAME, token, {
    httpOnly: true,
    sameSite: "lax",
    path: "/",
    secure: process.env.NODE_ENV === "production",
    expires: expiresAt,
  });

  return { expiresAt };
}

export async function getCurrentGuestSession(): Promise<CurrentGuestSession | null> {
  const cookieStore = await cookies();
  const token = cookieStore.get(GUEST_SESSION_COOKIE_NAME)?.value;
  if (!token) {
    return null;
  }

  const tokenHash = hashGuestSessionToken(token);
  const now = new Date();

  const rows = await db
    .select({
      sessionId: guestSessions.id,
      guestLinkId: guestSessions.guestLinkId,
      spaceId: guestSessions.spaceId,
      email: guestSessions.email,
      expiresAt: guestSessions.expiresAt,
      linkToken: guestLinks.token,
      linkExpiresAt: guestLinks.expiresAt,
      canView: guestLinks.canView,
      canUpload: guestLinks.canUpload,
      canDownload: guestLinks.canDownload,
      canDelete: guestLinks.canDelete,
      space: spaces,
    })
    .from(guestSessions)
    .innerJoin(guestLinks, eq(guestSessions.guestLinkId, guestLinks.id))
    .innerJoin(spaces, eq(guestSessions.spaceId, spaces.id))
    .where(
      and(
        eq(guestSessions.tokenHash, tokenHash),
        gt(guestSessions.expiresAt, now),
        isNull(guestLinks.revokedAt),
        gt(guestLinks.expiresAt, now),
        eq(guestSessions.spaceId, guestLinks.spaceId)
      )
    )
    .limit(1);

  const row = rows[0];
  if (!row) {
    return null;
  }

  return {
    sessionId: row.sessionId,
    guestLinkId: row.guestLinkId,
    linkToken: row.linkToken,
    spaceId: row.spaceId,
    space: row.space,
    email: row.email,
    expiresAt: row.expiresAt,
    linkExpiresAt: row.linkExpiresAt,
    permissions: {
      canView: row.canView,
      canUpload: row.canUpload,
      canDownload: row.canDownload,
      canDelete: row.canDelete,
    },
  };
}

export async function destroyGuestSession(): Promise<void> {
  const cookieStore = await cookies();
  const token = cookieStore.get(GUEST_SESSION_COOKIE_NAME)?.value;

  if (token) {
    await db
      .delete(guestSessions)
      .where(eq(guestSessions.tokenHash, hashGuestSessionToken(token)));
  }

  cookieStore.delete(GUEST_SESSION_COOKIE_NAME);
}
