import { and, asc, eq, ilike, ne, notInArray, or } from "drizzle-orm";
import { NextResponse } from "next/server";
import { db } from "@/db";
import { spaceMembers, users } from "@/db/schema";
import { AuthError, requireUser } from "@/lib/auth";
import { requireSpaceManager, SpaceManagerError } from "@/lib/spaces";

export const dynamic = "force-dynamic";

const MAX_CANDIDATES = 20;

function escapeLikePattern(value: string): string {
  return value.replace(/[\\%_]/g, (char) => `\\${char}`);
}

export async function GET(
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

  const url = new URL(request.url);
  const query = url.searchParams.get("q")?.trim() ?? "";

  const existingMembers = await db
    .select({ userId: spaceMembers.userId })
    .from(spaceMembers)
    .where(eq(spaceMembers.spaceId, spaceId));

  const excludedIds = Array.from(
    new Set([space.ownerId, ...existingMembers.map((row) => row.userId)])
  );

  const conditions = [ne(users.role, "ADMIN")];
  if (excludedIds.length === 1) {
    conditions.push(ne(users.id, excludedIds[0]));
  } else if (excludedIds.length > 1) {
    conditions.push(notInArray(users.id, excludedIds));
  }

  if (query.length > 0) {
    const pattern = `%${escapeLikePattern(query)}%`;
    const searchCond = or(ilike(users.name, pattern), ilike(users.email, pattern));
    if (searchCond) {
      conditions.push(searchCond);
    }
  }

  const candidates = await db
    .select({
      id: users.id,
      name: users.name,
      email: users.email,
    })
    .from(users)
    .where(conditions.length > 0 ? and(...conditions) : undefined)
    .orderBy(asc(users.name), asc(users.email))
    .limit(MAX_CANDIDATES);

  return NextResponse.json({ candidates }, { status: 200 });
}
