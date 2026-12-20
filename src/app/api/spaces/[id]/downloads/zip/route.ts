import { PassThrough, Readable } from "node:stream";
import type { ReadableStream as NodeReadableStream } from "node:stream/web";
import archiver from "archiver";
import { and, asc, eq, inArray, or } from "drizzle-orm";
import { NextResponse } from "next/server";
import { db } from "@/db";
import { files, folders } from "@/db/schema";
import { extractRequestMeta, recordAuditLog } from "@/lib/audit";
import {
  buildAttachmentContentDisposition,
  buildZipDownloadFileName,
  createUniqueZipEntryPath,
  normalizeZipEntryPath,
} from "@/lib/download";
import { collectDescendantFolderIds } from "@/lib/files";
import { getSpaceActorAccess, isValidUuid } from "@/lib/spaces";
import { getMaxZipSizeBytes, getStorageObjectStream } from "@/lib/storage";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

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

export async function POST(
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

  if (!access || !access.permissions.canDownload) {
    return NextResponse.json(
      { error: "파일 다운로드 권한이 없습니다." },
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
      { error: "다운로드할 파일 또는 폴더를 선택해 주세요." },
      { status: 400 }
    );
  }

  const descendantFolderIds = await collectDescendantFolderIds(
    spaceId,
    folderIds
  );

  const fileWhereConditions = [];
  if (descendantFolderIds.length > 0) {
    fileWhereConditions.push(inArray(files.folderId, descendantFolderIds));
  }
  if (fileIds.length > 0) {
    fileWhereConditions.push(inArray(files.id, fileIds));
  }

  if (fileWhereConditions.length === 0) {
    return NextResponse.json(
      { error: "다운로드할 파일을 찾을 수 없습니다." },
      { status: 404 }
    );
  }

  const targetFiles = await db
    .select({
      id: files.id,
      name: files.name,
      sizeBytes: files.sizeBytes,
      storageKey: files.storageKey,
      folderPath: folders.path,
    })
    .from(files)
    .leftJoin(folders, eq(files.folderId, folders.id))
    .where(
      and(
        eq(files.spaceId, spaceId),
        fileWhereConditions.length === 1
          ? fileWhereConditions[0]
          : or(...fileWhereConditions)
      )
    )
    .orderBy(asc(folders.path), asc(files.name));

  if (targetFiles.length === 0) {
    return NextResponse.json(
      { error: "다운로드할 파일을 찾을 수 없습니다." },
      { status: 404 }
    );
  }

  const totalSizeBytes = targetFiles.reduce(
    (sum, item) => sum + item.sizeBytes,
    0
  );
  const maxZipSizeBytes = getMaxZipSizeBytes();
  if (totalSizeBytes > maxZipSizeBytes) {
    const limitMb = Math.floor(maxZipSizeBytes / (1024 * 1024));
    return NextResponse.json(
      {
        error: `ZIP 다운로드 용량 제한(${limitMb}MB)을 초과했습니다.`,
      },
      { status: 413 }
    );
  }

  const usedLowerPaths = new Set<string>();
  const entries = targetFiles.map((file) => {
    const normalizedPath = normalizeZipEntryPath(file.folderPath, file.name);
    const zipPath = createUniqueZipEntryPath(normalizedPath, usedLowerPaths);
    return {
      storageKey: file.storageKey,
      zipPath,
    };
  });

  const zipTargetPath =
    entries.length === 1
      ? `/${entries[0].zipPath}`
      : `/${entries[0].zipPath} 외 ${entries.length - 1}건`;

  await recordAuditLog({
    spaceId,
    action: "DOWNLOAD_ZIP",
    actorType: access.actorType,
    actorUserId: access.actorType === "MEMBER" ? access.user.id : null,
    actorEmail:
      access.actorType === "MEMBER" ? access.user.email : access.guestEmail,
    targetPath: zipTargetPath,
    ...extractRequestMeta(request),
  });

  const archive = archiver("zip", { zlib: { level: 6 } });
  const passThrough = new PassThrough();

  let cleanedUp = false;
  let activeNodeStream: Readable | null = null;
  let cancelCurrentWait: (() => void) | null = null;

  function detachListeners() {
    request.signal.removeEventListener("abort", handleAbort);
    passThrough.off("close", handlePassThroughClose);
    passThrough.off("error", handlePassThroughError);
  }

  let resolveAbortPromise: (() => void) | null = null;
  const abortPromise = new Promise<void>((resolve) => {
    resolveAbortPromise = resolve;
  });

  function cleanup(err?: unknown) {
    if (cleanedUp) {
      return;
    }
    cleanedUp = true;

    detachListeners();

    if (resolveAbortPromise) {
      const resolveAbort = resolveAbortPromise;
      resolveAbortPromise = null;
      resolveAbort();
    }

    if (activeNodeStream) {
      activeNodeStream.destroy();
      activeNodeStream = null;
    }

    if (cancelCurrentWait) {
      const cancel = cancelCurrentWait;
      cancelCurrentWait = null;
      cancel();
    }

    try {
      archive.abort();
    } catch {
      // Ignore abort errors during cleanup
    }

    if (!passThrough.destroyed) {
      if (err instanceof Error) {
        passThrough.destroy(err);
      } else if (err !== undefined) {
        passThrough.destroy(new Error(String(err)));
      } else {
        passThrough.destroy();
      }
    }
  }

  function handleAbort() {
    cleanup();
  }

  function handlePassThroughClose() {
    detachListeners();
    if (!passThrough.writableEnded) {
      cleanup();
    }
  }

  function handlePassThroughError(err: Error) {
    cleanup(err);
  }

  archive.on("warning", (warning) => {
    if (warning.code === "ENOENT") {
      console.warn("[zip-download] Archiver warning:", warning);
    } else {
      cleanup(warning);
    }
  });

  archive.on("error", (err) => {
    cleanup(err);
  });

  request.signal.addEventListener("abort", handleAbort, { once: true });
  passThrough.on("close", handlePassThroughClose);
  passThrough.on("error", handlePassThroughError);

  archive.pipe(passThrough);

  void (async () => {
    try {
      if (request.signal.aborted || cleanedUp) {
        cleanup();
        return;
      }

      for (const entry of entries) {
        if (request.signal.aborted || cleanedUp) {
          cleanup();
          return;
        }

        const object = await getStorageObjectStream(entry.storageKey);
        if (!object) {
          console.warn(
            `[zip-download] Skipping missing storage object: ${entry.storageKey}`
          );
          continue;
        }

        const nodeStream = Readable.fromWeb(
          object.stream as unknown as NodeReadableStream<Uint8Array>
        );
        // Prevent unhandled 'error' events if stream emits after destroy/cleanup
        nodeStream.on("error", () => {});

        if (request.signal.aborted || cleanedUp) {
          nodeStream.destroy();
          cleanup();
          return;
        }

        activeNodeStream = nodeStream;

        await new Promise<void>((resolve, reject) => {
          let settled = false;

          const finish = (streamErr?: unknown) => {
            if (settled) {
              return;
            }
            settled = true;
            nodeStream.off("end", onEnd);
            nodeStream.off("close", onClose);
            nodeStream.off("error", onError);
            if (cancelCurrentWait === onCancel) {
              cancelCurrentWait = null;
            }
            if (activeNodeStream === nodeStream) {
              activeNodeStream = null;
            }
            if (streamErr !== undefined) {
              reject(streamErr);
            } else {
              resolve();
            }
          };

          const onEnd = () => finish();
          const onClose = () => {
            if (nodeStream.readableEnded || cleanedUp || request.signal.aborted) {
              finish();
            } else {
              finish(new Error(`Stream closed prematurely: ${entry.storageKey}`));
            }
          };
          const onError = (streamErr: Error) => finish(streamErr);
          const onCancel = () => finish();

          cancelCurrentWait = onCancel;
          nodeStream.once("end", onEnd);
          nodeStream.once("close", onClose);
          nodeStream.once("error", onError);

          archive.append(nodeStream, { name: entry.zipPath });
        });
      }

      if (request.signal.aborted || cleanedUp) {
        cleanup();
        return;
      }

      await Promise.race([archive.finalize(), abortPromise]);
    } catch (err) {
      console.error("[zip-download] Streaming ZIP failed:", err);
      cleanup(err);
    }
  })();

  const zipFileName = buildZipDownloadFileName(access.space.name);
  const headers = new Headers({
    "Content-Type": "application/zip",
    "Content-Disposition": buildAttachmentContentDisposition(zipFileName),
    "X-Content-Type-Options": "nosniff",
    "Cache-Control": "private, no-store",
  });

  return new Response(
    Readable.toWeb(passThrough) as unknown as ReadableStream<Uint8Array>,
    {
      status: 200,
      headers,
    }
  );
}
