import { and, eq, sql } from "drizzle-orm";
import { db } from "@/db";
import {
  folders,
  type FileRow,
  type FolderRow,
  type PreviewStatus,
} from "@/db/schema";
import { isValidUuid } from "@/lib/spaces";

const CONTROL_CHAR_PATTERN = /[\u0000-\u001f\u007f]/;
const CONTROL_CHAR_GLOBAL_PATTERN = /[\u0000-\u001f\u007f]/g;
const MAX_SEGMENT_LENGTH = 255;
const MAX_STORAGE_FILENAME_LENGTH = 180;

const PENDING_PREVIEW_EXTENSIONS = new Set([
  "doc",
  "docx",
  "xls",
  "xlsx",
  "ppt",
  "pptx",
  "odt",
  "csv",
  "dwg",
  "dxf",
]);

export interface FolderSummary {
  id: string;
  spaceId: string;
  parentId: string | null;
  name: string;
  path: string;
  createdBy: string | null;
  createdAt: string;
}

export interface FileSummary {
  id: string;
  spaceId: string;
  folderId: string | null;
  name: string;
  extension: string;
  mimeType: string;
  sizeBytes: number;
  storageKey: string;
  previewKey: string | null;
  previewStatus: PreviewStatus;
  uploadedBy: string | null;
  uploaderName: string | null;
  folderPath: string | null;
  createdAt: string;
}

export interface FileSummaryExtras {
  uploaderName?: string | null;
  folderPath?: string | null;
}

export function toFolderSummary(row: FolderRow): FolderSummary {
  return {
    id: row.id,
    spaceId: row.spaceId,
    parentId: row.parentId,
    name: row.name,
    path: row.path,
    createdBy: row.createdBy,
    createdAt: row.createdAt.toISOString(),
  };
}

export function toFileSummary(
  row: FileRow,
  extras?: FileSummaryExtras
): FileSummary {
  return {
    id: row.id,
    spaceId: row.spaceId,
    folderId: row.folderId,
    name: row.name,
    extension: row.extension,
    mimeType: row.mimeType,
    sizeBytes: row.sizeBytes,
    storageKey: row.storageKey,
    previewKey: row.previewKey,
    previewStatus: row.previewStatus,
    uploadedBy: row.uploadedBy,
    uploaderName: extras?.uploaderName ?? null,
    folderPath: extras?.folderPath ?? null,
    createdAt: row.createdAt.toISOString(),
  };
}

export function normalizePathSegments(rawPath: string): string[] | null {
  if (typeof rawPath !== "string" || CONTROL_CHAR_PATTERN.test(rawPath)) {
    return null;
  }

  const unified = rawPath.replace(/\\/g, "/").replace(/^\/+|\/+$/g, "");
  if (unified.length === 0) {
    return null;
  }

  const rawSegments = unified.split("/");
  const segments: string[] = [];

  for (const rawSegment of rawSegments) {
    const trimmed = rawSegment.trim();
    if (
      trimmed.length === 0 ||
      trimmed === "." ||
      trimmed === ".." ||
      trimmed.length > MAX_SEGMENT_LENGTH
    ) {
      return null;
    }
    segments.push(trimmed);
  }

  return segments;
}

export interface NormalizedRelativePath {
  folderSegments: string[];
  fileName: string;
  normalizedPath: string;
}

export function normalizeRelativePath(
  rawPath: string
): NormalizedRelativePath | null {
  const segments = normalizePathSegments(rawPath);
  if (!segments || segments.length === 0) {
    return null;
  }

  const fileName = segments[segments.length - 1];
  const folderSegments = segments.slice(0, -1);

  return {
    folderSegments,
    fileName,
    normalizedPath: segments.join("/"),
  };
}

export function extractExtension(fileName: string): string {
  const dotIndex = fileName.lastIndexOf(".");
  if (dotIndex <= 0 || dotIndex === fileName.length - 1) {
    return "";
  }
  return fileName.slice(dotIndex + 1).toLowerCase();
}

export function getInitialPreviewStatus(extension: string): PreviewStatus {
  return PENDING_PREVIEW_EXTENSIONS.has(extension.toLowerCase())
    ? "PENDING"
    : "NONE";
}

export function sanitizeStorageFileName(fileName: string): string {
  const cleaned = fileName
    .trim()
    .replace(/[/\\]/g, "_")
    .replace(CONTROL_CHAR_GLOBAL_PATTERN, "")
    .replace(/[^a-zA-Z0-9._\-가-힣]/g, "_")
    .replace(/_+/g, "_")
    .replace(/^\.+/, "");

  if (cleaned.length === 0) {
    return "file";
  }

  if (cleaned.length <= MAX_STORAGE_FILENAME_LENGTH) {
    return cleaned;
  }

  const ext = extractExtension(cleaned);
  if (ext && ext.length < 20) {
    const suffix = `.${ext}`;
    const stemMax = MAX_STORAGE_FILENAME_LENGTH - suffix.length;
    return `${cleaned.slice(0, Math.max(1, stemMax))}${suffix}`;
  }

  return cleaned.slice(0, MAX_STORAGE_FILENAME_LENGTH);
}

export function buildOriginalStorageKey(
  spaceId: string,
  fileId: string,
  fileName: string
): string {
  return `spaces/${spaceId}/originals/${fileId}/${sanitizeStorageFileName(fileName)}`;
}

export async function findSpaceFolder(
  spaceId: string,
  folderId: string
): Promise<FolderRow | null> {
  if (!isValidUuid(folderId)) {
    return null;
  }

  const [folder] = await db
    .select()
    .from(folders)
    .where(and(eq(folders.id, folderId), eq(folders.spaceId, spaceId)))
    .limit(1);

  return folder ?? null;
}

export interface EnsureFolderPathParams {
  spaceId: string;
  parentFolderId: string | null;
  segments: string[];
  createdBy: string | null;
}

export async function ensureFolderPath({
  spaceId,
  parentFolderId,
  segments,
  createdBy,
}: EnsureFolderPathParams): Promise<FolderRow | null> {
  let currentFolder: FolderRow | null = null;

  if (parentFolderId) {
    currentFolder = await findSpaceFolder(spaceId, parentFolderId);
    if (!currentFolder) {
      return null;
    }
  }

  if (segments.length === 0) {
    return currentFolder;
  }

  let currentParentId = currentFolder?.id ?? null;
  let currentPath = currentFolder?.path ?? "";

  for (const segment of segments) {
    const nextPath = currentPath ? `${currentPath}/${segment}` : segment;

    await db
      .insert(folders)
      .values({
        spaceId,
        parentId: currentParentId,
        name: segment,
        path: nextPath,
        createdBy,
      })
      .onConflictDoNothing({
        target: [folders.spaceId, folders.path],
      });

    const [resolved] = await db
      .select()
      .from(folders)
      .where(and(eq(folders.spaceId, spaceId), eq(folders.path, nextPath)))
      .limit(1);

    if (!resolved) {
      throw new Error(`Failed to resolve folder path: ${nextPath}`);
    }

    currentFolder = resolved;
    currentParentId = resolved.id;
    currentPath = resolved.path;
  }

  return currentFolder;
}

interface AncestorRow {
  id: string;
  space_id: string;
  parent_id: string | null;
  name: string;
  path: string;
  created_by: string | null;
  created_at: Date | string;
  depth: number;
}

export async function getFolderAncestors(
  spaceId: string,
  folderId: string
): Promise<FolderSummary[]> {
  if (!isValidUuid(folderId)) {
    return [];
  }

  const rows = await db.execute(sql`
    WITH RECURSIVE ancestor_chain AS (
      SELECT id, space_id, parent_id, name, path, created_by, created_at, 0 AS depth
      FROM folders
      WHERE id = ${folderId}::uuid AND space_id = ${spaceId}::uuid
      UNION ALL
      SELECT f.id, f.space_id, f.parent_id, f.name, f.path, f.created_by, f.created_at, ac.depth + 1
      FROM folders f
      INNER JOIN ancestor_chain ac ON f.id = ac.parent_id
      WHERE f.space_id = ${spaceId}::uuid
    )
    SELECT id, space_id, parent_id, name, path, created_by, created_at, depth
    FROM ancestor_chain
    ORDER BY depth DESC
  `);

  return (Array.from(rows) as unknown as AncestorRow[]).map((row) => ({
    id: row.id,
    spaceId: row.space_id,
    parentId: row.parent_id,
    name: row.name,
    path: row.path,
    createdBy: row.created_by,
    createdAt:
      row.created_at instanceof Date
        ? row.created_at.toISOString()
        : new Date(row.created_at).toISOString(),
  }));
}

export async function collectDescendantFolderIds(
  spaceId: string,
  folderIds: string[],
  executor: Pick<typeof db, "execute"> = db
): Promise<string[]> {
  const validIds = Array.from(new Set(folderIds.filter(isValidUuid)));
  if (validIds.length === 0) {
    return [];
  }

  const idList = sql.join(
    validIds.map((id) => sql`${id}::uuid`),
    sql`, `
  );

  const rows = await executor.execute(sql`
    WITH RECURSIVE folder_tree AS (
      SELECT id
      FROM folders
      WHERE space_id = ${spaceId}::uuid AND id IN (${idList})
      UNION
      SELECT f.id
      FROM folders f
      INNER JOIN folder_tree ft ON f.parent_id = ft.id
      WHERE f.space_id = ${spaceId}::uuid
    )
    SELECT id FROM folder_tree
  `);

  return (Array.from(rows) as unknown as Array<{ id: string }>).map(
    (row) => row.id
  );
}
