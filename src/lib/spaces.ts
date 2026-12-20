import { and, desc, eq, or } from "drizzle-orm";
import { db } from "@/db";
import { files, spaceMembers, spaces, type SpaceRow } from "@/db/schema";
import type { AuthUser } from "@/lib/auth";
import { deleteStorageObjects } from "@/lib/storage";

const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function isValidUuid(value: string): boolean {
  return UUID_PATTERN.test(value);
}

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

export interface SpaceAccess {
  space: SpaceRow;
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

export async function getSpaceAccess(
  user: Pick<AuthUser, "id" | "role">,
  spaceId: string
): Promise<SpaceAccess | null> {
  if (!isValidUuid(spaceId)) {
    return null;
  }

  const [space] = await db
    .select()
    .from(spaces)
    .where(eq(spaces.id, spaceId))
    .limit(1);

  if (!space) {
    return null;
  }

  if (space.ownerId === user.id) {
    return {
      space,
      role: "OWNER",
      permissions: FULL_SPACE_PERMISSIONS,
    };
  }

  if (user.role === "ADMIN") {
    return {
      space,
      role: "ADMIN",
      permissions: FULL_SPACE_PERMISSIONS,
    };
  }

  const [membership] = await db
    .select({
      canView: spaceMembers.canView,
      canUpload: spaceMembers.canUpload,
      canDownload: spaceMembers.canDownload,
      canDelete: spaceMembers.canDelete,
    })
    .from(spaceMembers)
    .where(
      and(eq(spaceMembers.spaceId, space.id), eq(spaceMembers.userId, user.id))
    )
    .limit(1);

  if (!membership) {
    return null;
  }

  return {
    space,
    role: "MEMBER",
    permissions: {
      canView: membership.canView,
      canUpload: membership.canUpload,
      canDownload: membership.canDownload,
      canDelete: membership.canDelete,
    },
  };
}

export async function cleanupSpaceStorage(
  keys: Array<string | null | undefined>
): Promise<void> {
  await deleteStorageObjects(keys);
}

export async function deleteSpace(spaceId: string): Promise<boolean> {
  const spaceFiles = await db
    .select({
      storageKey: files.storageKey,
      previewKey: files.previewKey,
    })
    .from(files)
    .where(eq(files.spaceId, spaceId));

  const deleted = await db
    .delete(spaces)
    .where(eq(spaces.id, spaceId))
    .returning({ id: spaces.id });

  if (deleted.length === 0) {
    return false;
  }

  const keys: Array<string | null> = [];
  for (const file of spaceFiles) {
    keys.push(file.storageKey, file.previewKey);
  }

  await cleanupSpaceStorage(keys);
  return true;
}
