"use client";

import {
  useCallback,
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type ChangeEvent,
  type DragEvent,
  type FormEvent,
} from "react";
import type { PreviewStatus } from "@/db/schema";
import type { FileSummary, FolderSummary } from "@/lib/files";
import type { SpacePermissions } from "@/lib/spaces";
import { FilePreviewViewer } from "@/components/file-preview-viewer";

export interface SpaceFileExplorerProps {
  spaceId: string;
  spaceName: string;
  permissions: SpacePermissions;
  onAuthExpired?: () => void;
  onCountsChange?: (counts: { folders: number; files: number }) => void;
  onFolderChange?: (folder: FolderSummary | null) => void;
}

interface UploadCandidate {
  file: File;
  relativePath: string;
}

interface UploadProgress {
  total: number;
  completed: number;
  currentFileName: string;
  failed: string[];
}

interface WebkitEntry {
  isFile: boolean;
  isDirectory: boolean;
  name: string;
  fullPath?: string;
}

interface WebkitFileEntry extends WebkitEntry {
  file: (
    successCallback: (file: File) => void,
    errorCallback?: (error: DOMException) => void
  ) => void;
}

interface WebkitDirectoryReader {
  readEntries: (
    successCallback: (entries: WebkitEntry[]) => void,
    errorCallback?: (error: DOMException) => void
  ) => void;
}

interface WebkitDirectoryEntry extends WebkitEntry {
  createReader: () => WebkitDirectoryReader;
}

const CAD_EXTENSIONS = new Set(["dwg", "dxf"]);
const OFFICE_EXTENSIONS = new Set([
  "doc",
  "docx",
  "xls",
  "xlsx",
  "ppt",
  "pptx",
  "odt",
  "csv",
  "hwp",
  "hwpx",
]);
const IMAGE_EXTENSIONS = new Set([
  "png",
  "jpg",
  "jpeg",
  "gif",
  "webp",
  "svg",
  "bmp",
  "tif",
  "tiff",
]);

function getFileCategoryMeta(extension: string): {
  label: "CAD" | "PDF" | "OFFICE" | "IMAGE" | "FILE";
  className: string;
} {
  const ext = extension.toLowerCase();
  if (CAD_EXTENSIONS.has(ext)) {
    return { label: "CAD", className: "pill-ok" };
  }
  if (ext === "pdf") {
    return { label: "PDF", className: "pill-amber" };
  }
  if (OFFICE_EXTENSIONS.has(ext)) {
    return { label: "OFFICE", className: "pill-primary" };
  }
  if (IMAGE_EXTENSIONS.has(ext)) {
    return { label: "IMAGE", className: "pill-ok" };
  }
  return { label: "FILE", className: "pill-neutral" };
}

function getPreviewStatusMeta(
  status: PreviewStatus
): { label: string; className: string } | null {
  switch (status) {
    case "PENDING":
      return { label: "변환 대기", className: "pill-amber" };
    case "PROCESSING":
      return { label: "변환 중", className: "pill-primary" };
    case "READY":
      return { label: "미리보기", className: "pill-ok" };
    case "FAILED":
      return { label: "변환 실패", className: "pill-danger" };
    case "NONE":
      return null;
  }
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) {
    return `${bytes} B`;
  }
  const units = ["KB", "MB", "GB", "TB"];
  let value = bytes / 1024;
  let unitIndex = 0;
  while (value >= 1024 && unitIndex < units.length - 1) {
    value /= 1024;
    unitIndex += 1;
  }
  return `${value >= 100 ? value.toFixed(0) : value.toFixed(1)} ${units[unitIndex]}`;
}

function extractFileNameFromContentDisposition(
  headerValue: string | null,
  fallback: string
): string {
  if (!headerValue) {
    return fallback;
  }

  const utf8Match = headerValue.match(/filename\*\s*=\s*UTF-8''([^;\r\n]+)/i);
  if (utf8Match?.[1]) {
    try {
      const decoded = decodeURIComponent(utf8Match[1].trim());
      if (decoded.length > 0) {
        return decoded;
      }
    } catch {
      // Fall through to quoted/plain filename
    }
  }

  const quotedMatch = headerValue.match(/filename\s*=\s*"([^"\r\n]+)"/i);
  if (quotedMatch?.[1]) {
    const trimmed = quotedMatch[1].trim();
    if (trimmed.length > 0) {
      return trimmed;
    }
  }

  const plainMatch = headerValue.match(/filename\s*=\s*([^;\r\n]+)/i);
  if (plainMatch?.[1]) {
    const trimmed = plainMatch[1].trim();
    if (trimmed.length > 0) {
      return trimmed;
    }
  }

  return fallback;
}

async function readAllDirectoryEntries(
  directoryEntry: WebkitDirectoryEntry
): Promise<WebkitEntry[]> {
  const reader = directoryEntry.createReader();
  const entries: WebkitEntry[] = [];

  while (true) {
    const batch = await new Promise<WebkitEntry[]>((resolve, reject) => {
      reader.readEntries(resolve, reject);
    });
    if (batch.length === 0) {
      break;
    }
    entries.push(...batch);
  }

  return entries;
}

async function collectEntries(
  entry: WebkitEntry,
  parentPath: string
): Promise<UploadCandidate[]> {
  const currentPath = parentPath ? `${parentPath}/${entry.name}` : entry.name;

  if (entry.isFile) {
    const fileEntry = entry as WebkitFileEntry;
    const file = await new Promise<File>((resolve, reject) => {
      fileEntry.file(resolve, reject);
    });
    return [{ file, relativePath: currentPath }];
  }

  if (entry.isDirectory) {
    const dirEntry = entry as WebkitDirectoryEntry;
    const children = await readAllDirectoryEntries(dirEntry);
    const results: UploadCandidate[] = [];
    for (const child of children) {
      const nested = await collectEntries(child, currentPath);
      results.push(...nested);
    }
    return results;
  }

  return [];
}

async function extractDroppedFiles(
  dataTransfer: DataTransfer
): Promise<UploadCandidate[]> {
  const items = Array.from(dataTransfer.items ?? []);
  const entries: WebkitEntry[] = [];

  for (const item of items) {
    if (item.kind !== "file") {
      continue;
    }
    const maybeEntry = (
      item as DataTransferItem & { webkitGetAsEntry?: () => WebkitEntry | null }
    ).webkitGetAsEntry?.();
    if (maybeEntry) {
      entries.push(maybeEntry);
    }
  }

  if (entries.length > 0) {
    const candidates: UploadCandidate[] = [];
    for (const entry of entries) {
      const collected = await collectEntries(entry, "");
      candidates.push(...collected);
    }
    return candidates;
  }

  return Array.from(dataTransfer.files ?? []).map((file) => {
    const rel = (file as File & { webkitRelativePath?: string })
      .webkitRelativePath;
    return {
      file,
      relativePath: rel && rel.trim().length > 0 ? rel : file.name,
    };
  });
}

const TABLET_QUERY = "(768px <= width < 1024px)";

function subscribeToTabletViewport(onChange: () => void) {
  const media = window.matchMedia(TABLET_QUERY);
  media.addEventListener("change", onChange);
  return () => media.removeEventListener("change", onChange);
}

function isTabletViewport() {
  return window.matchMedia(TABLET_QUERY).matches;
}

function isTabletViewportOnServer() {
  return false;
}

export function SpaceFileExplorer({
  spaceId,
  spaceName,
  permissions,
  onAuthExpired,
  onCountsChange,
  onFolderChange,
}: SpaceFileExplorerProps) {
  const [currentFolderId, setCurrentFolderId] = useState<string | null>(null);
  const [currentFolder, setCurrentFolder] = useState<FolderSummary | null>(
    null
  );
  const [ancestors, setAncestors] = useState<FolderSummary[]>([]);
  const [folderItems, setFolderItems] = useState<FolderSummary[]>([]);
  const [fileItems, setFileItems] = useState<FileSummary[]>([]);
  const [isLoadingItems, setIsLoadingItems] = useState(false);
  const [explorerError, setExplorerError] = useState<string | null>(null);
  const [explorerInfo, setExplorerInfo] = useState<string | null>(null);

  const [selectedFolderIds, setSelectedFolderIds] = useState<Set<string>>(
    () => new Set()
  );
  const [selectedFileIds, setSelectedFileIds] = useState<Set<string>>(
    () => new Set()
  );
  const [activeFileId, setActiveFileId] = useState<string | null>(null);
  const [previewFullscreenOnly, setPreviewFullscreenOnly] = useState(false);
  const [isSelecting, setIsSelecting] = useState(false);
  const [tabletView, setTabletView] = useState<"cards" | "list">("cards");
  const isTablet = useSyncExternalStore(
    subscribeToTabletViewport,
    isTabletViewport,
    isTabletViewportOnServer
  );
  const activeFileTriggerRef = useRef<HTMLButtonElement>(null);

  const [isNewFolderOpen, setIsNewFolderOpen] = useState(false);
  const [newFolderName, setNewFolderName] = useState("");
  const [isCreatingFolder, setIsCreatingFolder] = useState(false);
  const [isDeletingItems, setIsDeletingItems] = useState(false);
  const [isDownloadingZip, setIsDownloadingZip] = useState(false);

  const [uploadProgress, setUploadProgress] = useState<UploadProgress | null>(
    null
  );
  const [isDragOver, setIsDragOver] = useState(false);
  const dragDepthRef = useRef(0);

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const folderInputRef = useRef<HTMLInputElement | null>(null);

  const canViewFiles = permissions.canView;
  const canUploadFiles = permissions.canUpload;
  const canDownloadFiles = permissions.canDownload;
  const canDeleteFiles = permissions.canDelete;

  const currentFolderIdRef = useRef<string | null>(currentFolderId);
  useEffect(() => {
    currentFolderIdRef.current = currentFolderId;
  }, [currentFolderId]);

  const onAuthExpiredRef = useRef(onAuthExpired);
  const onCountsChangeRef = useRef(onCountsChange);
  const onFolderChangeRef = useRef(onFolderChange);
  useEffect(() => {
    onAuthExpiredRef.current = onAuthExpired;
    onCountsChangeRef.current = onCountsChange;
    onFolderChangeRef.current = onFolderChange;
  }, [onAuthExpired, onCountsChange, onFolderChange]);

  const handleFileUpdated = useCallback((updated: FileSummary) => {
    setFileItems((prev) =>
      prev.map((item) => (item.id === updated.id ? updated : item))
    );
  }, []);

  const loadItems = useCallback(
    async (folderId: string | null, signal?: AbortSignal) => {
      setIsLoadingItems(true);
      setExplorerError(null);

      try {
        const query = folderId
          ? `?folderId=${encodeURIComponent(folderId)}`
          : "";
        const response = await fetch(`/api/spaces/${spaceId}/items${query}`, {
          signal,
        });

        if (signal?.aborted) {
          return;
        }

        if (response.status === 401) {
          onAuthExpiredRef.current?.();
        }

        const data = (await response.json().catch(() => null)) as {
          currentFolder?: FolderSummary | null;
          ancestors?: FolderSummary[];
          folders?: FolderSummary[];
          files?: FileSummary[];
          error?: string;
        } | null;

        if (signal?.aborted) {
          return;
        }

        if (!response.ok || !data) {
          setExplorerError(data?.error ?? "파일 목록을 불러오지 못했습니다.");
          setCurrentFolder(null);
          setAncestors([]);
          setFolderItems([]);
          setFileItems([]);
          setSelectedFolderIds(new Set());
          setSelectedFileIds(new Set());
          setActiveFileId(null);
          onCountsChangeRef.current?.({ folders: 0, files: 0 });
          onFolderChangeRef.current?.(null);
          return;
        }

        const nextFolder = data.currentFolder ?? null;
        const nextFolders = data.folders ?? [];
        const nextFiles = data.files ?? [];

        setCurrentFolder(nextFolder);
        setAncestors(data.ancestors ?? []);
        setFolderItems(nextFolders);
        setFileItems(nextFiles);
        setSelectedFolderIds(new Set());
        setSelectedFileIds(new Set());
        setActiveFileId((prev) =>
          nextFiles.some((file) => file.id === prev) ? prev : null
        );
        onCountsChangeRef.current?.({
          folders: nextFolders.length,
          files: nextFiles.length,
        });
        onFolderChangeRef.current?.(nextFolder);
      } catch (err) {
        if (err instanceof DOMException && err.name === "AbortError") {
          return;
        }
        setExplorerError(
          "파일 목록을 불러오는 중 네트워크 오류가 발생했습니다."
        );
      } finally {
        if (!signal?.aborted) {
          setIsLoadingItems(false);
        }
      }
    },
    [spaceId]
  );

  useEffect(() => {
    if (!canViewFiles) {
      return;
    }

    const controller = new AbortController();
    void Promise.resolve().then(() => {
      if (!controller.signal.aborted) {
        return loadItems(currentFolderId, controller.signal);
      }
    });

    return () => {
      controller.abort();
    };
  }, [canViewFiles, currentFolderId, loadItems]);

  async function handleCreateFolder(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!canUploadFiles) {
      return;
    }

    const trimmed = newFolderName.trim();
    if (!trimmed) {
      setExplorerError("폴더 이름을 입력해 주세요.");
      return;
    }

    setExplorerError(null);
    setExplorerInfo(null);
    setIsCreatingFolder(true);

    try {
      const response = await fetch(`/api/spaces/${spaceId}/folders`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          relativePath: trimmed,
          parentFolderId: currentFolderId,
        }),
      });

      if (response.status === 401) {
        onAuthExpiredRef.current?.();
      }

      const data = (await response.json().catch(() => null)) as {
        folder?: FolderSummary;
        error?: string;
      } | null;

      if (!response.ok || !data?.folder) {
        setExplorerError(data?.error ?? "폴더를 생성하지 못했습니다.");
        return;
      }

      setNewFolderName("");
      setIsNewFolderOpen(false);
      setExplorerInfo(`"${data.folder.name}" 폴더가 준비되었습니다.`);
      if (canViewFiles && currentFolderIdRef.current === currentFolderId) {
        await loadItems(currentFolderId);
      }
    } catch {
      setExplorerError("폴더 생성 중 네트워크 오류가 발생했습니다.");
    } finally {
      setIsCreatingFolder(false);
    }
  }

  async function uploadCandidates(candidates: UploadCandidate[]) {
    if (!canUploadFiles || candidates.length === 0) {
      return;
    }

    setExplorerError(null);
    setExplorerInfo(null);

    const failed: string[] = [];
    let completed = 0;

    setUploadProgress({
      total: candidates.length,
      completed: 0,
      currentFileName: candidates[0].relativePath,
      failed: [],
    });

    for (const item of candidates) {
      setUploadProgress({
        total: candidates.length,
        completed,
        currentFileName: item.relativePath,
        failed: [...failed],
      });

      const contentType = item.file.type || "application/octet-stream";

      try {
        const presignRes = await fetch(
          `/api/spaces/${spaceId}/uploads/presign`,
          {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              relativePath: item.relativePath,
              contentType,
              sizeBytes: item.file.size,
              parentFolderId: currentFolderId,
            }),
          }
        );

        if (presignRes.status === 401) {
          onAuthExpiredRef.current?.();
          failed.push(`${item.relativePath}: 인증이 만료되었습니다.`);
          break;
        }

        const presignData = (await presignRes.json().catch(() => null)) as {
          fileId?: string;
          storageKey?: string;
          uploadUrl?: string;
          headers?: Record<string, string>;
          normalizedPath?: string;
          error?: string;
        } | null;

        if (
          !presignRes.ok ||
          !presignData?.fileId ||
          !presignData.storageKey ||
          !presignData.uploadUrl
        ) {
          failed.push(
            `${item.relativePath}: ${presignData?.error ?? "업로드 URL 발급 실패"}`
          );
          continue;
        }

        const putRes = await fetch(presignData.uploadUrl, {
          method: "PUT",
          headers: presignData.headers ?? { "Content-Type": contentType },
          body: item.file,
        });

        if (!putRes.ok) {
          failed.push(
            `${item.relativePath}: 스토리지 업로드 실패 (${putRes.status})`
          );
          continue;
        }

        const completeRes = await fetch(
          `/api/spaces/${spaceId}/uploads/complete`,
          {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              fileId: presignData.fileId,
              storageKey: presignData.storageKey,
              relativePath: presignData.normalizedPath ?? item.relativePath,
              mimeType: contentType,
              parentFolderId: currentFolderId,
            }),
          }
        );

        if (completeRes.status === 401) {
          onAuthExpiredRef.current?.();
          failed.push(`${item.relativePath}: 인증이 만료되었습니다.`);
          break;
        }

        const completeData = (await completeRes.json().catch(() => null)) as {
          file?: FileSummary;
          error?: string;
        } | null;

        if (!completeRes.ok || !completeData?.file) {
          failed.push(
            `${item.relativePath}: ${completeData?.error ?? "업로드 완료 처리 실패"}`
          );
          continue;
        }

        completed += 1;
      } catch {
        failed.push(`${item.relativePath}: 네트워크 오류`);
      }
    }

    setUploadProgress(null);

    if (failed.length > 0) {
      setExplorerError(
        `${completed}/${candidates.length}개 완료 · 실패 ${failed.length}건 (${failed[0]})`
      );
    } else {
      setExplorerInfo(`${completed}개 파일이 업로드되었습니다.`);
    }

    if (canViewFiles && currentFolderIdRef.current === currentFolderId) {
      await loadItems(currentFolderId);
    }
  }

  function handleFileInputChange(event: ChangeEvent<HTMLInputElement>) {
    const files = Array.from(event.target.files ?? []);
    event.target.value = "";
    if (files.length === 0) {
      return;
    }

    const candidates: UploadCandidate[] = files.map((file) => {
      const rel = (file as File & { webkitRelativePath?: string })
        .webkitRelativePath;
      return {
        file,
        relativePath: rel && rel.trim().length > 0 ? rel : file.name,
      };
    });

    void uploadCandidates(candidates);
  }

  function handleDragEnter(event: DragEvent<HTMLDivElement>) {
    if (!canUploadFiles) {
      return;
    }
    event.preventDefault();
    event.stopPropagation();
    dragDepthRef.current += 1;
    setIsDragOver(true);
  }

  function handleDragOver(event: DragEvent<HTMLDivElement>) {
    if (!canUploadFiles) {
      return;
    }
    event.preventDefault();
    event.stopPropagation();
  }

  function handleDragLeave(event: DragEvent<HTMLDivElement>) {
    if (!canUploadFiles) {
      return;
    }
    event.preventDefault();
    event.stopPropagation();
    dragDepthRef.current = Math.max(0, dragDepthRef.current - 1);
    if (dragDepthRef.current === 0) {
      setIsDragOver(false);
    }
  }

  async function handleDrop(event: DragEvent<HTMLDivElement>) {
    if (!canUploadFiles || uploadProgress !== null) {
      event.preventDefault();
      event.stopPropagation();
      dragDepthRef.current = 0;
      setIsDragOver(false);
      return;
    }
    event.preventDefault();
    event.stopPropagation();
    dragDepthRef.current = 0;
    setIsDragOver(false);

    try {
      const candidates = await extractDroppedFiles(event.dataTransfer);
      if (candidates.length === 0) {
        return;
      }

      await uploadCandidates(candidates);
    } catch {
      setExplorerError("드롭한 파일 또는 폴더를 읽지 못했습니다.");
    }
  }

  async function handleDownloadZipSelectedItems() {
    if (!canDownloadFiles || isDownloadingZip || isDeletingItems) {
      return;
    }

    const folderIds = Array.from(selectedFolderIds);
    const fileIds = Array.from(selectedFileIds);
    if (folderIds.length === 0 && fileIds.length === 0) {
      return;
    }

    setExplorerError(null);
    setExplorerInfo(null);
    setIsDownloadingZip(true);

    try {
      const response = await fetch(`/api/spaces/${spaceId}/downloads/zip`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ folderIds, fileIds }),
      });

      if (response.status === 401) {
        onAuthExpiredRef.current?.();
      }

      if (!response.ok) {
        const data = (await response.json().catch(() => null)) as {
          error?: string;
        } | null;
        setExplorerError(data?.error ?? "ZIP 파일을 생성하지 못했습니다.");
        return;
      }

      const fallbackFileName = `${spaceName}.zip`;
      const downloadFileName = extractFileNameFromContentDisposition(
        response.headers.get("Content-Disposition"),
        fallbackFileName
      );
      const blob = await response.blob();
      const objectUrl = URL.createObjectURL(blob);
      try {
        const anchor = document.createElement("a");
        anchor.href = objectUrl;
        anchor.download = downloadFileName;
        document.body.appendChild(anchor);
        anchor.click();
        anchor.remove();
      } finally {
        window.setTimeout(() => {
          URL.revokeObjectURL(objectUrl);
        }, 1000);
      }

      setExplorerInfo(`ZIP 다운로드가 시작되었습니다. (${downloadFileName})`);
    } catch {
      setExplorerError("ZIP 다운로드 중 네트워크 오류가 발생했습니다.");
    } finally {
      setIsDownloadingZip(false);
    }
  }

  async function handleDeleteSelectedItems() {
    if (!canDeleteFiles || isDeletingItems || isDownloadingZip) {
      return;
    }

    const folderIds = Array.from(selectedFolderIds);
    const fileIds = Array.from(selectedFileIds);
    const totalCount = folderIds.length + fileIds.length;
    if (totalCount === 0) {
      return;
    }

    const confirmed = window.confirm(
      `선택한 항목 ${totalCount}개(폴더 ${folderIds.length}개, 파일 ${fileIds.length}개)를 삭제하시겠습니까? 폴더 선택 시 하위 파일도 함께 삭제됩니다.`
    );
    if (!confirmed) {
      return;
    }

    setExplorerError(null);
    setExplorerInfo(null);
    setIsDeletingItems(true);

    try {
      const response = await fetch(`/api/spaces/${spaceId}/items`, {
        method: "DELETE",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ folderIds, fileIds }),
      });

      if (response.status === 401) {
        onAuthExpiredRef.current?.();
      }

      const data = (await response.json().catch(() => null)) as {
        deletedFolderCount?: number;
        deletedFileCount?: number;
        error?: string;
      } | null;

      if (!response.ok) {
        setExplorerError(data?.error ?? "선택한 항목을 삭제하지 못했습니다.");
        return;
      }

      setExplorerInfo(
        `삭제 완료 (폴더 ${data?.deletedFolderCount ?? 0}개 · 파일 ${data?.deletedFileCount ?? 0}개)`
      );
      if (canViewFiles && currentFolderIdRef.current === currentFolderId) {
        await loadItems(currentFolderId);
      }
    } catch {
      setExplorerError("항목 삭제 중 네트워크 오류가 발생했습니다.");
    } finally {
      setIsDeletingItems(false);
    }
  }

  const totalItemCount = folderItems.length + fileItems.length;
  const selectedTotalCount = selectedFolderIds.size + selectedFileIds.size;
  const isAllSelected =
    totalItemCount > 0 && selectedTotalCount === totalItemCount;
  const showSelectionControls = canDownloadFiles || canDeleteFiles;

  function clearSelection() {
    setSelectedFolderIds(new Set());
    setSelectedFileIds(new Set());
  }

  function toggleSelectAll() {
    if (isAllSelected) {
      clearSelection();
      return;
    }
    setSelectedFolderIds(new Set(folderItems.map((folder) => folder.id)));
    setSelectedFileIds(new Set(fileItems.map((file) => file.id)));
  }

  function toggleFolderSelection(folderId: string) {
    setSelectedFolderIds((prev) => {
      const next = new Set(prev);
      if (next.has(folderId)) {
        next.delete(folderId);
      } else {
        next.add(folderId);
      }
      return next;
    });
  }

  function toggleFileSelection(fileId: string) {
    setSelectedFileIds((prev) => {
      const next = new Set(prev);
      if (next.has(fileId)) {
        next.delete(fileId);
      } else {
        next.add(fileId);
      }
      return next;
    });
  }

  function navigateToParent() {
    if (!currentFolder) {
      return;
    }
    setCurrentFolderId(currentFolder.parentId);
  }

  const activeFile =
    fileItems.find((file) => file.id === activeFileId) ?? null;

  if (!canViewFiles) {
    return (
      <>
        <div className="coord-hud">
          ACCESS: RESTRICTED · SPACE: {spaceName}
        </div>
        <div className="canvas-card">
          <h1>{spaceName}</h1>
          <p>
            이 스페이스의 파일 조회 권한(`canView`)이 부여되지 않았습니다.
            스페이스 소유자 또는 시스템 관리자에게 권한을 요청해 주세요.
          </p>
        </div>
      </>
    );
  }

  return (
    <div className="workbench-split">
      <div
        className={
          isDragOver
            ? "explorer-shell explorer-shell-dragover"
            : "explorer-shell"
        }
        onDragEnter={handleDragEnter}
        onDragOver={handleDragOver}
        onDragLeave={handleDragLeave}
        onDrop={handleDrop}
      >
        <input
          ref={fileInputRef}
          type="file"
          multiple
          className="sr-only"
          onChange={handleFileInputChange}
          aria-hidden="true"
          tabIndex={-1}
        />
        <input
          ref={(el) => {
            folderInputRef.current = el;
            if (el) {
              el.setAttribute("webkitdirectory", "");
              el.setAttribute("directory", "");
            }
          }}
          type="file"
          multiple
          className="sr-only"
          onChange={handleFileInputChange}
          aria-hidden="true"
          tabIndex={-1}
        />

        <div className="explorer-toolbar">
          <nav className="breadcrumb" aria-label="폴더 경로">
            <button
              type="button"
              className={
                currentFolderId === null
                  ? "breadcrumb-btn breadcrumb-btn-current"
                  : "breadcrumb-btn"
              }
              onClick={() => setCurrentFolderId(null)}
            >
              루트
            </button>
            {ancestors.map((ancestor, idx) => {
              const isLast = idx === ancestors.length - 1;
              return (
                <span key={ancestor.id} className="breadcrumb-seg">
                  <span className="breadcrumb-sep">/</span>
                  <button
                    type="button"
                    className={
                      isLast
                        ? "breadcrumb-btn breadcrumb-btn-current"
                        : "breadcrumb-btn"
                    }
                    onClick={() => setCurrentFolderId(ancestor.id)}
                  >
                    {ancestor.name}
                  </button>
                </span>
              );
            })}
          </nav>

          <div className="explorer-actions">
            <div className="explorer-view-options" role="group" aria-label="파일 표시 방식">
              <button
                type="button"
                className="btn btn-xs"
                aria-pressed={tabletView === "cards"}
                onClick={() => setTabletView("cards")}
              >
                카드 보기
              </button>
              <button
                type="button"
                className="btn btn-xs"
                aria-pressed={tabletView === "list"}
                onClick={() => setTabletView("list")}
              >
                리스트 보기
              </button>
            </div>
            {currentFolder ? (
              <button
                type="button"
                className="btn btn-xs"
                onClick={navigateToParent}
              >
                ↑ 상위 폴더
              </button>
            ) : null}

            {canUploadFiles ? (
              <>
                <button
                  type="button"
                  className="btn btn-xs"
                  onClick={() => {
                    setIsNewFolderOpen((prev) => !prev);
                    setExplorerError(null);
                  }}
                  disabled={uploadProgress !== null}
                >
                  {isNewFolderOpen ? "취소" : "+ 새 폴더"}
                </button>
                <button
                  type="button"
                  className="btn btn-xs btn-pri explorer-upload"
                  onClick={() => fileInputRef.current?.click()}
                  disabled={uploadProgress !== null}
                >
                  파일 업로드
                </button>
                <button
                  type="button"
                  className="btn btn-xs"
                  onClick={() => folderInputRef.current?.click()}
                  disabled={uploadProgress !== null}
                >
                  폴더 업로드
                </button>
              </>
            ) : null}

            {showSelectionControls && totalItemCount > 0 ? (
              <button
                type="button"
                className="btn btn-xs explorer-selection-toggle"
                aria-pressed={isSelecting || selectedTotalCount > 0}
                onClick={() => {
                  if (isSelecting || selectedTotalCount > 0) {
                    clearSelection();
                    setIsSelecting(false);
                  } else {
                    setIsSelecting(true);
                  }
                }}
              >
                {isSelecting || selectedTotalCount > 0 ? "선택 종료" : "다중 선택"}
              </button>
            ) : null}
          </div>

          {showSelectionControls && (selectedTotalCount > 0 || (isTablet && isSelecting && totalItemCount > 0)) ? (
            <div className="explorer-selection-actions" role="group" aria-label="선택한 항목 작업">
              {isTablet ? (
                <button type="button" className="btn btn-xs" onClick={toggleSelectAll}>
                  {isAllSelected ? "전체 선택 해제" : "전체 선택"}
                </button>
              ) : null}
              {canDownloadFiles && selectedTotalCount > 0 ? (
                <button
                  type="button"
                  className="btn btn-xs btn-pri"
                  onClick={handleDownloadZipSelectedItems}
                  disabled={isDownloadingZip || isDeletingItems}
                >
                  {isDownloadingZip ? "ZIP 생성 중..." : `ZIP 다운로드 (${selectedTotalCount})`}
                </button>
              ) : null}
              {canDeleteFiles && selectedTotalCount > 0 ? (
                <button
                  type="button"
                  className="btn btn-xs btn-danger"
                  onClick={handleDeleteSelectedItems}
                  disabled={isDeletingItems || isDownloadingZip}
                >
                  {isDeletingItems ? "삭제 중..." : `선택 삭제 (${selectedTotalCount})`}
                </button>
              ) : null}
            </div>
          ) : null}
        </div>

        {isNewFolderOpen && canUploadFiles ? (
          <form
            className="explorer-folder-form"
            onSubmit={handleCreateFolder}
            aria-label="새 폴더 생성"
          >
            <input
              type="text"
              className="input"
              value={newFolderName}
              onChange={(event) => setNewFolderName(event.target.value)}
              placeholder="폴더 이름 또는 중첩 경로 (예: 01_건축/평면도)"
              disabled={isCreatingFolder}
              autoFocus
            />
            <button
              type="submit"
              className="btn btn-xs btn-pri"
              disabled={isCreatingFolder}
            >
              {isCreatingFolder ? "생성 중..." : "생성"}
            </button>
            <button
              type="button"
              className="btn btn-xs"
              onClick={() => {
                setIsNewFolderOpen(false);
                setNewFolderName("");
              }}
              disabled={isCreatingFolder}
            >
              취소
            </button>
          </form>
        ) : null}

        {uploadProgress ? (
          <div className="alert-info mono" role="status">
            업로드 중 ({uploadProgress.completed}/{uploadProgress.total}) ·{" "}
            {uploadProgress.currentFileName}
          </div>
        ) : null}

        {explorerError ? (
          <div className="alert-error" role="alert">
            {explorerError}
          </div>
        ) : null}

        {explorerInfo ? (
          <div className="alert-info" role="status">
            {explorerInfo}
          </div>
        ) : null}

        <div
          className={isSelecting || selectedTotalCount > 0 ? "explorer-table explorer-table-selecting" : "explorer-table"}
          data-tablet-view={tabletView}
          role="table"
          aria-label="파일 목록"
        >
          <div className="explorer-row explorer-row-head" role="row">
            <div className="explorer-cell-check" role="columnheader">
              {showSelectionControls ? (
                <input
                  type="checkbox"
                  checked={isAllSelected}
                  onChange={toggleSelectAll}
                  disabled={totalItemCount === 0}
                  aria-label="전체 항목 선택"
                />
              ) : null}
            </div>
            <div role="columnheader">이름</div>
            <div className="explorer-cell-badges" role="columnheader">유형 / 상태</div>
            <div className="explorer-cell-size" role="columnheader">
              크기
            </div>
          </div>

          <div className="explorer-body">
            {isLoadingItems ? (
              <div className="explorer-empty mono">목록을 불러오는 중...</div>
            ) : totalItemCount === 0 ? (
              <div className="explorer-empty">
                <div>이 폴더에 파일이나 하위 폴더가 없습니다.</div>
                {canUploadFiles ? (
                  <div className="text-muted">
                    파일 또는 폴더를 이 영역으로 드래그 앤 드롭하거나 상단
                    업로드 버튼을 사용해 추가하세요.
                  </div>
                ) : null}
              </div>
            ) : (
              <>
                {folderItems.map((folder) => {
                  const checked = selectedFolderIds.has(folder.id);
                  return (
                    <div
                      key={folder.id}
                      role="row"
                      className={
                        checked
                          ? "explorer-row explorer-row-selected"
                          : "explorer-row"
                      }
                    >
                      <div className="explorer-cell-check" role="cell">
                        {showSelectionControls ? (
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={() => toggleFolderSelection(folder.id)}
                            aria-label={`${folder.name} 폴더 선택`}
                          />
                        ) : null}
                      </div>
                      <div className="explorer-cell-name" role="cell">
                        <button
                          type="button"
                          className="explorer-name-btn"
                          onClick={() => setCurrentFolderId(folder.id)}
                        >
                          <span
                            className="explorer-icon-folder mono"
                            aria-hidden="true"
                          >
                            [DIR]
                          </span>
                          <span className="explorer-item-label">
                            {folder.name}
                          </span>
                        </button>
                      </div>
                      <div className="explorer-cell-badges" role="cell">
                        <span className="pill-neutral">FOLDER</span>
                      </div>
                      <div
                        className="explorer-cell-size mono text-muted"
                        role="cell"
                      >
                        —
                      </div>
                    </div>
                  );
                })}

                {fileItems.map((file) => {
                  const checked = selectedFileIds.has(file.id);
                  const isActive = activeFileId === file.id;
                  const category = getFileCategoryMeta(file.extension);
                  const preview = getPreviewStatusMeta(file.previewStatus);

                  return (
                    <div
                      key={file.id}
                      role="row"
                      className={
                        isActive
                          ? "explorer-row explorer-row-active"
                          : checked
                            ? "explorer-row explorer-row-selected"
                            : "explorer-row"
                      }
                    >
                      <div className="explorer-cell-check" role="cell">
                        {showSelectionControls ? (
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={() => toggleFileSelection(file.id)}
                            aria-label={`${file.name} 파일 선택`}
                          />
                        ) : null}
                      </div>
                      <div className="explorer-cell-name" role="cell">
                        <button
                          type="button"
                          className="explorer-name-btn"
                          aria-haspopup={isTablet ? "dialog" : undefined}
                          onClick={(event) => {
                            activeFileTriggerRef.current = event.currentTarget;
                            setActiveFileId(file.id);
                            setPreviewFullscreenOnly(isTablet);
                          }}
                        >
                          <span className="explorer-item-label">
                            {file.name}
                          </span>
                        </button>
                      </div>
                      <div className="explorer-cell-badges" role="cell">
                        <span className={category.className}>
                          {category.label}
                        </span>
                        {preview ? (
                          <span className={preview.className}>
                            {preview.label}
                          </span>
                        ) : null}
                      </div>
                      <div className="explorer-cell-size mono" role="cell">
                        {formatBytes(file.sizeBytes)}
                      </div>
                    </div>
                  );
                })}
              </>
            )}
          </div>
        </div>

        {isDragOver && canUploadFiles ? (
          <div className="explorer-drop-overlay" aria-hidden="true">
            <div className="explorer-drop-box">
              <strong>여기에 놓아 업로드</strong>
              <span className="mono text-muted">
                대상 경로: /{currentFolder ? currentFolder.path : "루트"}
              </span>
            </div>
          </div>
        ) : null}
      </div>

      {activeFile ? (
        <FilePreviewViewer
          spaceId={spaceId}
          file={activeFile}
          canDownload={canDownloadFiles}
          onFileUpdated={handleFileUpdated}
          fullscreenOnly={previewFullscreenOnly}
          onFullscreenClose={() => {
            if (!previewFullscreenOnly && !isTablet) {
              return false;
            }
            setActiveFileId(null);
            activeFileTriggerRef.current?.focus({ preventScroll: true });
            return true;
          }}
        />
      ) : (
        <div
          className="preview-panel preview-panel-empty"
          aria-label="미리보기 대기 영역"
        >
          <div className="preview-state-card">
            <div className="preview-state-title">
              파일을 선택해 미리보기를 확인하세요
            </div>
            <p className="text-muted">
              PDF, Office 문서, 2D CAD 도면, 이미지, 텍스트 파일을 클릭하면 이
              캔버스에 인라인 미리보기가 표시됩니다.
            </p>
          </div>
        </div>
      )}
    </div>
  );
}
