import { and, eq, gte } from "drizzle-orm";
import { db } from "@/db";
import {
  auditActionEnum,
  auditActorTypeEnum,
  auditLogs,
  type AuditAction,
  type AuditActorType,
  type AuditLogRow,
} from "@/db/schema";

const CONTROL_CHAR_PATTERN = /[\u0000-\u001F\u007F]/g;
const POSITIVE_INT_PATTERN = /^\d+$/;

const MAX_IP_LENGTH = 64;
const MAX_UA_LENGTH = 512;
const MAX_EMAIL_LENGTH = 320;
const MAX_TARGET_PATH_LENGTH = 1024;
const MAX_SEARCH_QUERY_LENGTH = 200;
const PREVIEW_DEDUP_WINDOW_MS = 10_000;

export const AUDIT_ACTIONS: readonly AuditAction[] = auditActionEnum.enumValues;
export const AUDIT_ACTOR_TYPES: readonly AuditActorType[] =
  auditActorTypeEnum.enumValues;

export interface RequestMeta {
  ipAddress: string | null;
  userAgent: string | null;
}

export interface RecordAuditLogInput {
  spaceId: string;
  action: AuditAction;
  actorType: AuditActorType;
  actorUserId: string | null;
  actorEmail: string;
  targetPath: string;
  ipAddress?: string | null;
  userAgent?: string | null;
}

export interface AuditLogQuery {
  days: number | null;
  action: AuditAction | null;
  actorType: AuditActorType | null;
  q: string | null;
  limit: number;
}

export interface AuditLogSummary {
  id: string;
  spaceId: string;
  spaceName?: string;
  action: AuditAction;
  actorType: AuditActorType;
  actorUserId: string | null;
  actorEmail: string;
  targetPath: string;
  ipAddress: string | null;
  userAgent: string | null;
  createdAt: string;
}

export class AuditLogQueryError extends Error {
  readonly status = 400 as const;

  constructor(message: string) {
    super(message);
    this.name = "AuditLogQueryError";
  }
}

function sanitizeText(value: string, maxLength: number): string {
  return value.replace(CONTROL_CHAR_PATTERN, "").trim().slice(0, maxLength);
}

function sanitizeOptionalText(
  value: string | null | undefined,
  maxLength: number
): string | null {
  if (!value) {
    return null;
  }
  const cleaned = sanitizeText(value, maxLength);
  return cleaned.length > 0 ? cleaned : null;
}

export function extractRequestMeta(request: Request): RequestMeta {
  const forwardedFor = request.headers.get("x-forwarded-for");
  const firstForwardedIp = forwardedFor
    ? forwardedFor.split(",")[0]
    : undefined;
  const rawUserAgent = request.headers.get("user-agent");

  return {
    ipAddress:
      sanitizeOptionalText(firstForwardedIp, MAX_IP_LENGTH) ??
      sanitizeOptionalText(request.headers.get("x-real-ip"), MAX_IP_LENGTH),
    userAgent: sanitizeOptionalText(rawUserAgent, MAX_UA_LENGTH),
  };
}

export function formatTargetPath(
  folderPath: string | null | undefined,
  fileName: string
): string {
  const cleanFolder = folderPath
    ? sanitizeText(folderPath, MAX_TARGET_PATH_LENGTH).replace(/^\/+|\/+$/g, "")
    : "";
  const cleanName = sanitizeText(fileName, MAX_TARGET_PATH_LENGTH).replace(
    /^\/+|\/+$/g,
    ""
  );

  if (cleanFolder && cleanName) {
    return `/${cleanFolder}/${cleanName}`.slice(0, MAX_TARGET_PATH_LENGTH);
  }
  if (cleanName) {
    return `/${cleanName}`.slice(0, MAX_TARGET_PATH_LENGTH);
  }
  if (cleanFolder) {
    return `/${cleanFolder}`.slice(0, MAX_TARGET_PATH_LENGTH);
  }
  return "/";
}

export async function recordAuditLog(
  input: RecordAuditLogInput
): Promise<void> {
  const actorEmail = sanitizeText(input.actorEmail, MAX_EMAIL_LENGTH);
  const rawTargetPath = sanitizeText(input.targetPath, MAX_TARGET_PATH_LENGTH);
  const targetPath = rawTargetPath.length > 0 ? rawTargetPath : "/";
  const ipAddress = sanitizeOptionalText(input.ipAddress, MAX_IP_LENGTH);
  const userAgent = sanitizeOptionalText(input.userAgent, MAX_UA_LENGTH);

  try {
    if (input.action === "PREVIEW") {
      const cutoff = new Date(Date.now() - PREVIEW_DEDUP_WINDOW_MS);
      const [recent] = await db
        .select({ id: auditLogs.id })
        .from(auditLogs)
        .where(
          and(
            eq(auditLogs.spaceId, input.spaceId),
            eq(auditLogs.action, "PREVIEW"),
            eq(auditLogs.actorType, input.actorType),
            eq(auditLogs.actorEmail, actorEmail),
            eq(auditLogs.targetPath, targetPath),
            gte(auditLogs.createdAt, cutoff)
          )
        )
        .limit(1);

      if (recent) {
        return;
      }
    }

    await db.insert(auditLogs).values({
      spaceId: input.spaceId,
      action: input.action,
      actorType: input.actorType,
      actorUserId: input.actorUserId,
      actorEmail,
      targetPath,
      ipAddress,
      userAgent,
    });
  } catch (error) {
    console.error("[audit] Failed to record audit log:", error);
  }
}

export function parseAuditLogQuery(
  searchParams: URLSearchParams
): AuditLogQuery {
  const rawDays = searchParams.get("days")?.trim() ?? "";
  let days: number | null = null;
  if (rawDays.length > 0) {
    if (!POSITIVE_INT_PATTERN.test(rawDays)) {
      throw new AuditLogQueryError("days는 1 이상 365 이하의 정수여야 합니다.");
    }
    const parsed = Number.parseInt(rawDays, 10);
    if (parsed < 1 || parsed > 365) {
      throw new AuditLogQueryError("days는 1 이상 365 이하의 정수여야 합니다.");
    }
    days = parsed;
  }

  const rawAction = searchParams.get("action")?.trim() ?? "";
  let action: AuditAction | null = null;
  if (rawAction.length > 0) {
    if (!(AUDIT_ACTIONS as readonly string[]).includes(rawAction)) {
      throw new AuditLogQueryError("지원하지 않는 action 값입니다.");
    }
    action = rawAction as AuditAction;
  }

  const rawActorType = searchParams.get("actorType")?.trim() ?? "";
  let actorType: AuditActorType | null = null;
  if (rawActorType.length > 0) {
    if (!(AUDIT_ACTOR_TYPES as readonly string[]).includes(rawActorType)) {
      throw new AuditLogQueryError("지원하지 않는 actorType 값입니다.");
    }
    actorType = rawActorType as AuditActorType;
  }

  const rawQ = searchParams.get("q")?.trim() ?? "";
  const q =
    rawQ.length > 0
      ? sanitizeText(rawQ, MAX_SEARCH_QUERY_LENGTH) || null
      : null;

  const rawLimit = searchParams.get("limit")?.trim() ?? "";
  let limit = 50;
  if (rawLimit.length > 0) {
    if (!POSITIVE_INT_PATTERN.test(rawLimit)) {
      throw new AuditLogQueryError(
        "limit는 1 이상 200 이하의 정수여야 합니다."
      );
    }
    const parsed = Number.parseInt(rawLimit, 10);
    if (parsed < 1 || parsed > 200) {
      throw new AuditLogQueryError(
        "limit는 1 이상 200 이하의 정수여야 합니다."
      );
    }
    limit = parsed;
  }

  return { days, action, actorType, q, limit };
}

export function escapeLikePattern(value: string): string {
  return value.replace(/[\\%_]/g, "\\$&");
}

export function toAuditLogSummary(
  row: AuditLogRow,
  spaceName?: string
): AuditLogSummary {
  const summary: AuditLogSummary = {
    id: row.id,
    spaceId: row.spaceId,
    action: row.action,
    actorType: row.actorType,
    actorUserId: row.actorUserId,
    actorEmail: row.actorEmail,
    targetPath: row.targetPath,
    ipAddress: row.ipAddress,
    userAgent: row.userAgent,
    createdAt: row.createdAt.toISOString(),
  };

  if (spaceName !== undefined) {
    summary.spaceName = spaceName;
  }

  return summary;
}
