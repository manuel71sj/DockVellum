import { and, desc, eq, or } from "drizzle-orm";
import { db } from "@/db";
import { spaceMembers, spaces, type SpaceRow } from "@/db/schema";
import type { AuthUser } from "@/lib/auth";

export type SpaceRole = "OWNER" | "MEMBER" | "ADMIN";

export interface SpacePermissions {
  canView: boolean;
  canUpload: boolean;
  canDownload: boolean;
  canDelete: boolean;
}

export interface SpaceSummary {
  id: string;
  name: string;
  description: string | null;
  ownerId: string;
  createdAt: string;
  updatedAt: string;
  role: SpaceRole;
  permissions: SpacePermissions;
}

export const FULL_SPACE_PERMISSIONS: SpacePermissions = {
  canView: true,
  canUpload: true,
  canDownload: true,
  canDelete: true,
};

export function toSpaceSummary(
  row: SpaceRow,
  role: SpaceRole,
  permissions: SpacePermissions
): SpaceSummary {
  return {
    id: row.id,
    name: row.name,
    description: row.description,
    ownerId: row.ownerId,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
    role,
    permissions,
  };
}

export function canUserCreateSpace(
  user: Pick<AuthUser, "role" | "canCreateSpace">
): boolean {
  return user.role === "ADMIN" || user.canCreateSpace;
}

export async function listSpacesForUser(
  user: Pick<AuthUser, "id" | "role">
): Promise<SpaceSummary[]> {
  if (user.role === "ADMIN") {
    const rows = await db
      .select()
      .from(spaces)
      .orderBy(desc(spaces.createdAt));

    return rows.map((row) =>
      toSpaceSummary(
        row,
        row.ownerId === user.id ? "OWNER" : "ADMIN",
        FULL_SPACE_PERMISSIONS
      )
    );
  }

  const rows = await db
    .select({
      space: spaces,
      membership: {
        canView: spaceMembers.canView,
        canUpload: spaceMembers.canUpload,
        canDownload: spaceMembers.canDownload,
        canDelete: spaceMembers.canDelete,
      },
    })
    .from(spaces)
    .leftJoin(
      spaceMembers,
      and(eq(spaceMembers.spaceId, spaces.id), eq(spaceMembers.userId, user.id))
    )
    .where(or(eq(spaces.ownerId, user.id), eq(spaceMembers.userId, user.id)))
    .orderBy(desc(spaces.createdAt));

  return rows.map(({ space, membership }) => {
    if (space.ownerId === user.id) {
      return toSpaceSummary(space, "OWNER", FULL_SPACE_PERMISSIONS);
    }

    return toSpaceSummary(space, "MEMBER", {
      canView: membership?.canView ?? false,
      canUpload: membership?.canUpload ?? false,
      canDownload: membership?.canDownload ?? false,
      canDelete: membership?.canDelete ?? false,
    });
  });
}

// 후속 이슈(#4)에서 MinIO/S3 객체 정리 로직을 연결하기 위한 훅
export async function cleanupSpaceStorage(spaceId: string): Promise<void> {
  void spaceId;
}

export async function deleteSpace(spaceId: string): Promise<boolean> {
  const deleted = await db
    .delete(spaces)
    .where(eq(spaces.id, spaceId))
    .returning({ id: spaces.id });

  if (deleted.length === 0) {
    return false;
  }

  await cleanupSpaceStorage(spaceId);
  return true;
}
