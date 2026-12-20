import { and, asc, eq, inArray, isNull, or } from "drizzle-orm";
import { NextResponse } from "next/server";
import { db } from "@/db";
import { files, folders, users } from "@/db/schema";
import {
  extractRequestMeta,
  formatTargetPath,
  recordAuditLog,
} from "@/lib/audit";
import {
  collectDescendantFolderIds,
  findSpaceFolder,
  getFolderAncestors,
  toFileSummary,
  toFolderSummary,
} from "@/lib/files";
import { getSpaceActorAccess, isValidUuid } from "@/lib/spaces";
import { deleteStorageObjects } from "@/lib/storage";

export const dynamic = "force-dynamic";

export async function GET(
  request: Request,
  context: { params: Promise<{ id: string }> }
) {
  const { id: spaceId } = await context.params;
  const { authenticated, access } = await getSpaceActorAccess(spaceId);
  if (!authenticated) {
    return NextResponse.json(
      { error: "로그인이 필요합니다." },
      { status: 401 }
    );
  }

  if (!isValidUuid(spaceId)) {
    return NextResponse.json(
      { error: "올바르지 않은 스페이스 ID입니다." },
      { status: 400 }
    );
  }

  if (!access || !access.permissions.canView) {
    return NextResponse.json(
      { error: "스페이스 파일 조회 권한이 없습니다." },
      { status: 403 }
    );
  }

  const url = new URL(request.url);
  const rawFolderId = url.searchParams.get("folderId")?.trim() || null;

  let currentFolder = null;
  if (rawFolderId !== null) {
    if (!isValidUuid(rawFolderId)) {
      return NextResponse.json(
        { error: "올바르지 않은 폴더 ID입니다." },
        { status: 400 }
      );
    }

    currentFolder = await findSpaceFolder(spaceId, rawFolderId);
    if (!currentFolder) {
      return NextResponse.json(
        { error: "폴더를 찾을 수 없습니다." },
        { status: 404 }
      );
    }
  }

  const [ancestors, childFolders, childFiles] = await Promise.all([
    currentFolder
      ? getFolderAncestors(spaceId, currentFolder.id)
      : Promise.resolve([]),
    db
      .select()
      .from(folders)
      .where(
        and(
          eq(folders.spaceId, spaceId),
          currentFolder
            ? eq(folders.parentId, currentFolder.id)
            : isNull(folders.parentId)
        )
      )
      .orderBy(asc(folders.name)),
    db
      .select({
        file: files,
        uploaderName: users.name,
      })
      .from(files)
      .leftJoin(users, eq(files.uploadedBy, users.id))
      .where(
        and(
          eq(files.spaceId, spaceId),
          currentFolder
            ? eq(files.folderId, currentFolder.id)
            : isNull(files.folderId)
        )
      )
      .orderBy(asc(files.name)),
  ]);

  return NextResponse.json(
    {
      currentFolder: currentFolder ? toFolderSummary(currentFolder) : null,
      ancestors,
      folders: childFolders.map(toFolderSummary),
      files: childFiles.map((row) =>
        toFileSummary(row.file, {
          uploaderName: row.uploaderName ?? null,
          folderPath: currentFolder?.path ?? null,
        })
      ),
    },
    { status: 200 }
  );
}

function parseUuidArray(value: unknown): string[] | null {
  if (value === undefined) {
    return [];
  }
  if (!Array.isArray(value)) {
    return null;
  }

  const result: string[] = [];
  for (const item of value) {
    if (typeof item !== "string" || !isValidUuid(item)) {
      return null;
    }
    result.push(item);
  }
  return Array.from(new Set(result));
}

export async function DELETE(
  request: Request,
  context: { params: Promise<{ id: string }> }
) {
  const { id: spaceId } = await context.params;
  const { authenticated, access } = await getSpaceActorAccess(spaceId);
  if (!authenticated) {
    return NextResponse.json(
      { error: "로그인이 필요합니다." },
      { status: 401 }
    );
  }

  if (!isValidUuid(spaceId)) {
    return NextResponse.json(
      { error: "올바르지 않은 스페이스 ID입니다." },
      { status: 400 }
    );
  }

  if (!access || !access.permissions.canDelete) {
    return NextResponse.json(
      { error: "파일 또는 폴더 삭제 권한이 없습니다." },
      { status: 403 }
    );
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json(
      { error: "요청 형식이 올바르지 않습니다." },
      { status: 400 }
    );
  }

  if (typeof body !== "object" || body === null || Array.isArray(body)) {
    return NextResponse.json(
      { error: "요청 형식이 올바르지 않습니다." },
      { status: 400 }
    );
  }

  const record = body as Record<string, unknown>;
  const folderIds = parseUuidArray(record.folderIds);
  const fileIds = parseUuidArray(record.fileIds);

  if (folderIds === null || fileIds === null) {
    return NextResponse.json(
      { error: "folderIds와 fileIds는 유효한 UUID 배열이어야 합니다." },
      { status: 400 }
    );
  }

  if (folderIds.length === 0 && fileIds.length === 0) {
    return NextResponse.json(
      { error: "삭제할 파일 또는 폴더를 선택해 주세요." },
      { status: 400 }
    );
  }

  let deletedFileCount = 0;
  let deletedFolderCount = 0;
  const keysToDelete: Array<string | null> = [];
  let primaryDeletedPath: string | null = null;

  await db.transaction(async (tx) => {
    const descendantFolderIds = await collectDescendantFolderIds(
      spaceId,
      folderIds,
      tx
    );

    const fileWhereConditions = [];
    if (descendantFolderIds.length > 0) {
      fileWhereConditions.push(inArray(files.folderId, descendantFolderIds));
    }
    if (fileIds.length > 0) {
      fileWhereConditions.push(inArray(files.id, fileIds));
    }

    let deletedFiles: Array<{
      id: string;
      name: string;
      folderId: string | null;
      storageKey: string;
      previewKey: string | null;
    }> = [];

    if (fileWhereConditions.length > 0) {
      deletedFiles = await tx
        .delete(files)
        .where(
          and(
            eq(files.spaceId, spaceId),
            fileWhereConditions.length === 1
              ? fileWhereConditions[0]
              : or(...fileWhereConditions)
          )
        )
        .returning({
          id: files.id,
          name: files.name,
          folderId: files.folderId,
          storageKey: files.storageKey,
          previewKey: files.previewKey,
        });
      deletedFileCount = deletedFiles.length;
      for (const file of deletedFiles) {
        keysToDelete.push(file.storageKey, file.previewKey);
      }
    }

    const fileFolderIds = Array.from(
      new Set(
        deletedFiles
          .map((file) => file.folderId)
          .filter((id): id is string => id !== null)
      )
    );
    const folderPathMap = new Map<string, string>();
    if (fileFolderIds.length > 0) {
      const folderRows = await tx
        .select({ id: folders.id, path: folders.path })
        .from(folders)
        .where(
          and(eq(folders.spaceId, spaceId), inArray(folders.id, fileFolderIds))
        );
      for (const folder of folderRows) {
        folderPathMap.set(folder.id, folder.path);
      }
    }

    let deletedFolders: Array<{ id: string; path: string }> = [];
    if (descendantFolderIds.length > 0) {
      deletedFolders = await tx
        .delete(folders)
        .where(
          and(
            eq(folders.spaceId, spaceId),
            inArray(folders.id, descendantFolderIds)
          )
        )
        .returning({ id: folders.id, path: folders.path });
      deletedFolderCount = deletedFolders.length;
    }

    if (deletedFolders.length > 0) {
      const requestedFolderIdSet = new Set(folderIds);
      const topDeletedFolder =
        deletedFolders.find((folder) => requestedFolderIdSet.has(folder.id)) ??
        deletedFolders[0];
      primaryDeletedPath = formatTargetPath(topDeletedFolder.path, "");
    } else if (deletedFiles.length > 0) {
      const firstFile = deletedFiles[0];
      const folderPath = firstFile.folderId
        ? (folderPathMap.get(firstFile.folderId) ?? null)
        : null;
      primaryDeletedPath = formatTargetPath(folderPath, firstFile.name);
    }
  });

  await deleteStorageObjects(keysToDelete);

  const totalDeletedCount = deletedFileCount + deletedFolderCount;
  if (totalDeletedCount > 0 && primaryDeletedPath) {
    const deleteTargetPath =
      totalDeletedCount === 1
        ? primaryDeletedPath
        : `${primaryDeletedPath} 외 ${totalDeletedCount - 1}건`;

    await recordAuditLog({
      spaceId,
      action: "DELETE",
      actorType: access.actorType,
      actorUserId: access.actorType === "MEMBER" ? access.user.id : null,
      actorEmail:
        access.actorType === "MEMBER" ? access.user.email : access.guestEmail,
      targetPath: deleteTargetPath,
      ...extractRequestMeta(request),
    });
  }

  return NextResponse.json(
    {
      deletedFolderCount,
      deletedFileCount,
    },
    { status: 200 }
  );
}
