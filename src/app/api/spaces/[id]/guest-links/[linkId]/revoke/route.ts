import { and, eq } from "drizzle-orm";
import { NextResponse } from "next/server";
import { db } from "@/db";
import { guestLinks, guestSessions } from "@/db/schema";
import { AuthError, requireUser } from "@/lib/auth";
import { toGuestLinkSummary } from "@/lib/guest-auth";
import {
  isValidUuid,
  requireSpaceManager,
  SpaceManagerError,
} from "@/lib/spaces";

export const dynamic = "force-dynamic";

export async function POST(
  _request: Request,
  context: { params: Promise<{ id: string; linkId: string }> }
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

  const { id: spaceId, linkId } = await context.params;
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

  if (!isValidUuid(linkId)) {
    return NextResponse.json(
      { error: "올바르지 않은 게스트 링크 ID입니다." },
      { status: 400 }
    );
  }

  const revoked = await db.transaction(async (tx) => {
    const [existing] = await tx
      .select()
      .from(guestLinks)
      .where(and(eq(guestLinks.id, linkId), eq(guestLinks.spaceId, spaceId)))
      .limit(1);

    if (!existing) {
      return null;
    }

    const now = new Date();
    const [updated] = existing.revokedAt
      ? [existing]
      : await tx
          .update(guestLinks)
          .set({ revokedAt: now })
          .where(
            and(eq(guestLinks.id, linkId), eq(guestLinks.spaceId, spaceId))
          )
          .returning();

    await tx
      .delete(guestSessions)
      .where(eq(guestSessions.guestLinkId, existing.id));

    return updated;
  });

  if (!revoked) {
    return NextResponse.json(
      { error: "게스트 링크를 찾을 수 없습니다." },
      { status: 404 }
    );
  }

  return NextResponse.json(
    {
      guestLink: toGuestLinkSummary(revoked),
    },
    { status: 200 }
  );
}
