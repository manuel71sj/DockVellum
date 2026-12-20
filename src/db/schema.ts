import {
  bigint,
  boolean,
  index,
  pgEnum,
  pgTable,
  text,
  timestamp,
  unique,
  uuid,
  type AnyPgColumn,
} from "drizzle-orm/pg-core";

export const userRoleEnum = pgEnum("user_role", ["ADMIN", "MEMBER"]);
export const previewStatusEnum = pgEnum("preview_status", [
  "NONE",
  "PENDING",
  "PROCESSING",
  "READY",
  "FAILED",
]);
export const conversionJobStatusEnum = pgEnum("conversion_job_status", [
  "PENDING",
  "PROCESSING",
  "DONE",
  "FAILED",
]);
export const auditActionEnum = pgEnum("audit_action", [
  "PREVIEW",
  "DOWNLOAD_FILE",
  "DOWNLOAD_ZIP",
  "UPLOAD",
  "DELETE",
  "GUEST_ENTER",
]);
export const auditActorTypeEnum = pgEnum("audit_actor_type", [
  "MEMBER",
  "GUEST",
]);

export const users = pgTable("users", {
  id: uuid("id").defaultRandom().primaryKey(),
  email: text("email").notNull().unique(),
  name: text("name").notNull(),
  passwordHash: text("password_hash").notNull(),
  role: userRoleEnum("role").notNull().default("MEMBER"),
  canCreateSpace: boolean("can_create_space").notNull().default(false),
  createdAt: timestamp("created_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
});

export const sessions = pgTable("sessions", {
  id: uuid("id").defaultRandom().primaryKey(),
  tokenHash: text("token_hash").notNull().unique(),
  userId: uuid("user_id")
    .notNull()
    .references(() => users.id, { onDelete: "cascade" }),
  expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
  createdAt: timestamp("created_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
});

export const spaces = pgTable("spaces", {
  id: uuid("id").defaultRandom().primaryKey(),
  name: text("name").notNull(),
  description: text("description"),
  ownerId: uuid("owner_id")
    .notNull()
    .references(() => users.id, { onDelete: "cascade" }),
  createdAt: timestamp("created_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
});

export const spaceMembers = pgTable(
  "space_members",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    spaceId: uuid("space_id")
      .notNull()
      .references(() => spaces.id, { onDelete: "cascade" }),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    canView: boolean("can_view").notNull().default(true),
    canUpload: boolean("can_upload").notNull().default(false),
    canDownload: boolean("can_download").notNull().default(false),
    canDelete: boolean("can_delete").notNull().default(false),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    unique("space_members_space_id_user_id_unique").on(
      table.spaceId,
      table.userId
    ),
  ]
);

export const folders = pgTable(
  "folders",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    spaceId: uuid("space_id")
      .notNull()
      .references(() => spaces.id, { onDelete: "cascade" }),
    parentId: uuid("parent_id").references((): AnyPgColumn => folders.id, {
      onDelete: "cascade",
    }),
    name: text("name").notNull(),
    path: text("path").notNull(),
    createdBy: uuid("created_by").references(() => users.id, {
      onDelete: "set null",
    }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    unique("folders_space_id_path_unique").on(table.spaceId, table.path),
    index("folders_space_id_parent_id_idx").on(table.spaceId, table.parentId),
  ]
);

export const files = pgTable(
  "files",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    spaceId: uuid("space_id")
      .notNull()
      .references(() => spaces.id, { onDelete: "cascade" }),
    folderId: uuid("folder_id").references(() => folders.id, {
      onDelete: "cascade",
    }),
    name: text("name").notNull(),
    extension: text("extension").notNull(),
    mimeType: text("mime_type").notNull(),
    sizeBytes: bigint("size_bytes", { mode: "number" }).notNull(),
    storageKey: text("storage_key").notNull().unique(),
    previewKey: text("preview_key"),
    previewStatus: previewStatusEnum("preview_status")
      .notNull()
      .default("NONE"),
    uploadedBy: uuid("uploaded_by").references(() => users.id, {
      onDelete: "set null",
    }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    index("files_space_id_folder_id_idx").on(table.spaceId, table.folderId),
  ]
);

export const conversionJobs = pgTable(
  "conversion_jobs",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    fileId: uuid("file_id")
      .notNull()
      .references(() => files.id, { onDelete: "cascade" }),
    status: conversionJobStatusEnum("status").notNull().default("PENDING"),
    errorMessage: text("error_message"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    startedAt: timestamp("started_at", { withTimezone: true }),
    completedAt: timestamp("completed_at", { withTimezone: true }),
  },
  (table) => [
    index("conversion_jobs_status_created_at_idx").on(
      table.status,
      table.createdAt
    ),
    index("conversion_jobs_file_id_idx").on(table.fileId),
  ]
);

export const guestLinks = pgTable(
  "guest_links",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    spaceId: uuid("space_id")
      .notNull()
      .references(() => spaces.id, { onDelete: "cascade" }),
    token: text("token").notNull().unique(),
    passwordHash: text("password_hash").notNull(),
    canView: boolean("can_view").notNull().default(true),
    canUpload: boolean("can_upload").notNull().default(false),
    canDownload: boolean("can_download").notNull().default(false),
    canDelete: boolean("can_delete").notNull().default(false),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    revokedAt: timestamp("revoked_at", { withTimezone: true }),
    createdBy: uuid("created_by").references(() => users.id, {
      onDelete: "set null",
    }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [index("guest_links_space_id_idx").on(table.spaceId)]
);

export const guestSessions = pgTable(
  "guest_sessions",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    tokenHash: text("token_hash").notNull().unique(),
    guestLinkId: uuid("guest_link_id")
      .notNull()
      .references(() => guestLinks.id, { onDelete: "cascade" }),
    spaceId: uuid("space_id")
      .notNull()
      .references(() => spaces.id, { onDelete: "cascade" }),
    email: text("email").notNull(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    index("guest_sessions_guest_link_id_idx").on(table.guestLinkId),
    index("guest_sessions_space_id_idx").on(table.spaceId),
  ]
);

export const auditLogs = pgTable(
  "audit_logs",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    spaceId: uuid("space_id")
      .notNull()
      .references(() => spaces.id, { onDelete: "cascade" }),
    action: auditActionEnum("action").notNull(),
    actorType: auditActorTypeEnum("actor_type").notNull(),
    actorUserId: uuid("actor_user_id").references(() => users.id, {
      onDelete: "set null",
    }),
    actorEmail: text("actor_email").notNull(),
    targetPath: text("target_path").notNull(),
    ipAddress: text("ip_address"),
    userAgent: text("user_agent"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    index("audit_logs_space_id_created_at_idx").on(
      table.spaceId,
      table.createdAt
    ),
  ]
);

export type UserRole = (typeof userRoleEnum.enumValues)[number];
export type PreviewStatus = (typeof previewStatusEnum.enumValues)[number];
export type ConversionJobStatus =
  (typeof conversionJobStatusEnum.enumValues)[number];
export type AuditAction = (typeof auditActionEnum.enumValues)[number];
export type AuditActorType = (typeof auditActorTypeEnum.enumValues)[number];
export type UserRow = typeof users.$inferSelect;
export type SessionRow = typeof sessions.$inferSelect;
export type SpaceRow = typeof spaces.$inferSelect;
export type SpaceMemberRow = typeof spaceMembers.$inferSelect;
export type FolderRow = typeof folders.$inferSelect;
export type FileRow = typeof files.$inferSelect;
export type ConversionJobRow = typeof conversionJobs.$inferSelect;
export type GuestLinkRow = typeof guestLinks.$inferSelect;
export type GuestSessionRow = typeof guestSessions.$inferSelect;
export type AuditLogRow = typeof auditLogs.$inferSelect;
