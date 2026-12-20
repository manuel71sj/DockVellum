import { and, desc, eq, gte, ilike, or, type SQL } from "drizzle-orm";
import { NextResponse } from "next/server";
import { db } from "@/db";
import { auditLogs, spaces } from "@/db/schema";
import {
  AuditLogQueryError,
  escapeLikePattern,
  parseAuditLogQuery,
  toAuditLogSummary,
} from "@/lib/audit";
import { AuthError, requireAdmin } from "@/lib/auth";

export const dynamic = "force-dynamic";

const DAY_MS = 24 * 60 * 60 * 1000;

export async function GET(request: Request) {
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

  const conditions: SQL[] = [];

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

  const baseQuery = db
    .select({
      log: auditLogs,
      spaceName: spaces.name,
    })
    .from(auditLogs)
    .innerJoin(spaces, eq(auditLogs.spaceId, spaces.id));

  const rows =
    conditions.length > 0
      ? await baseQuery
          .where(and(...conditions))
          .orderBy(desc(auditLogs.createdAt))
          .limit(query.limit)
      : await baseQuery.orderBy(desc(auditLogs.createdAt)).limit(query.limit);

  return NextResponse.json(
    {
      logs: rows.map((row) => toAuditLogSummary(row.log, row.spaceName)),
    },
    { status: 200 }
  );
}
