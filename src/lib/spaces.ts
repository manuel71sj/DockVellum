import { and, desc, eq, or } from "drizzle-orm";
import { db } from "@/db";
import { files, spaceMembers, spaces, type SpaceRow } from "@/db/schema";
import { getCurrentUser, type AuthUser } from "@/lib/auth";
import { getCurrentGuestSession } from "@/lib/guest-auth";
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

export interface MemberSpaceAccess {
  actorType: "MEMBER";
  user: AuthUser;
  space: SpaceRow;
  role: SpaceRole;
  permissions: SpacePermissions;
}

export interface GuestSpaceAccess {
  actorType: "GUEST";
  guestEmail: string;
  guestLinkId: string;
  space: SpaceRow;
  permissions: SpacePermissions;
}

export type SpaceActorAccess = MemberSpaceAccess | GuestSpaceAccess;

export interface SpaceActorAccessResult {
  authenticated: boolean;
  access: SpaceActorAccess | null;
}

export class SpaceManagerError extends Error {
  readonly status: 400 | 403 | 404;

  constructor(message: string, status: 400 | 403 | 404) {
    super(message);
    this.name = "SpaceManagerError";
    this.status = status;
  }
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

export async function getSpaceActorAccess(
  spaceId: string
): Promise<SpaceActorAccessResult> {
  const user = await getCurrentUser();
  if (user) {
    const memberAccess = await getSpaceAccess(user, spaceId);
    if (memberAccess) {
      return {
        authenticated: true,
        access: {
          actorType: "MEMBER",
          user,
          space: memberAccess.space,
          role: memberAccess.role,
          permissions: memberAccess.permissions,
        },
      };
    }
  }

  const guestSession = await getCurrentGuestSession();
  if (guestSession) {
    if (guestSession.spaceId === spaceId) {
      return {
        authenticated: true,
        access: {
          actorType: "GUEST",
          guestEmail: guestSession.email,
          guestLinkId: guestSession.guestLinkId,
          space: guestSession.space,
          permissions: guestSession.permissions,
        },
      };
    }

    return {
      authenticated: true,
      access: null,
    };
  }

  if (user) {
    return {
      authenticated: true,
      access: null,
    };
  }

  return {
    authenticated: false,
    access: null,
  };
}

export async function requireSpaceManager(
  user: Pick<AuthUser, "id" | "role">,
  spaceId: string
): Promise<SpaceRow> {
  if (!isValidUuid(spaceId)) {
    throw new SpaceManagerError("올바르지 않은 스페이스 ID입니다.", 400);
  }

  const [space] = await db
    .select()
    .from(spaces)
    .where(eq(spaces.id, spaceId))
    .limit(1);

  if (!space) {
    throw new SpaceManagerError("스페이스를 찾을 수 없습니다.", 404);
  }

  if (space.ownerId !== user.id && user.role !== "ADMIN") {
    throw new SpaceManagerError("스페이스 관리 권한이 없습니다.", 403);
  }

  return space;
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
