import { and, desc, eq, gte, ilike, or, type SQL } from "drizzle-orm";
import { NextResponse } from "next/server";
import { db } from "@/db";
import { auditLogs } from "@/db/schema";
import {
  AuditLogQueryError,
  escapeLikePattern,
  parseAuditLogQuery,
  toAuditLogSummary,
} from "@/lib/audit";
import { AuthError, requireUser } from "@/lib/auth";
import { requireSpaceManager, SpaceManagerError } from "@/lib/spaces";

export const dynamic = "force-dynamic";

const DAY_MS = 24 * 60 * 60 * 1000;

export async function GET(
  request: Request,
  context: { params: Promise<{ id: string }> }
) {
  const { id: spaceId } = await context.params;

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

  const url = new URL(request.url);
  let query;
  try {
    query = parseAuditLogQuery(url.searchParams);
  } catch (error) {
    if (error instanceof AuditLogQueryError) {
      return NextResponse.json(
        { error: error.message },
        { status: error.status }
      );
    }
    throw error;
  }

  const conditions: SQL[] = [eq(auditLogs.spaceId, spaceId)];

  if (query.days !== null) {
    conditions.push(
      gte(auditLogs.createdAt, new Date(Date.now() - query.days * DAY_MS))
    );
  }
  if (query.action !== null) {
    conditions.push(eq(auditLogs.action, query.action));
  }
  if (query.actorType !== null) {
    conditions.push(eq(auditLogs.actorType, query.actorType));
  }
  if (query.q !== null) {
    const pattern = `%${escapeLikePattern(query.q)}%`;
    const searchCond = or(
      ilike(auditLogs.actorEmail, pattern),
      ilike(auditLogs.targetPath, pattern)
    );
    if (searchCond) {
      conditions.push(searchCond);
    }
  }

  const rows = await db
    .select()
    .from(auditLogs)
    .where(and(...conditions))
    .orderBy(desc(auditLogs.createdAt))
    .limit(query.limit);

  return NextResponse.json(
    { logs: rows.map((row) => toAuditLogSummary(row)) },
    { status: 200 }
  );
}
