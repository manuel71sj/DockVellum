"use client";

import Link from "next/link";
import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type ChangeEvent,
  type DragEvent,
  type FormEvent,
} from "react";
import type { PreviewStatus, UserRole } from "@/db/schema";
import type { FileSummary, FolderSummary } from "@/lib/files";
import type { SpaceRole, SpaceSummary } from "@/lib/spaces";
import { FilePreviewViewer } from "@/components/file-preview-viewer";

interface WorkbenchUser {
  id: string;
  name: string;
  email: string;
  role: UserRole;
  canCreateSpace: boolean;
}

interface SpaceWorkbenchProps {
  user: WorkbenchUser;
  initialSpaces: SpaceSummary[];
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

function getRoleMeta(role: SpaceRole): { label: string; className: string } {
  switch (role) {
    case "OWNER":
      return { label: "소유자", className: "pill-ok" };
    case "ADMIN":
      return { label: "관리자", className: "pill-amber" };
    case "MEMBER":
      return { label: "초대됨", className: "pill-neutral" };
  }
}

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

export function SpaceWorkbench({ user, initialSpaces }: SpaceWorkbenchProps) {
  const [spaces, setSpaces] = useState<SpaceSummary[]>(initialSpaces);
  const [selectedSpaceId, setSelectedSpaceId] = useState<string | null>(
    initialSpaces[0]?.id ?? null
  );
  const [isCreateOpen, setIsCreateOpen] = useState(false);
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [isCreating, setIsCreating] = useState(false);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  // File explorer state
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

  const canCreate = user.role === "ADMIN" || user.canCreateSpace;
  const selectedSpace =
    spaces.find((space) => space.id === selectedSpaceId) ?? spaces[0] ?? null;
  const activeSpaceId = selectedSpace?.id ?? null;
  const canViewFiles = selectedSpace?.permissions.canView ?? false;
  const canUploadFiles = selectedSpace?.permissions.canUpload ?? false;
  const canDownloadFiles = selectedSpace?.permissions.canDownload ?? false;
  const canDeleteFiles = selectedSpace?.permissions.canDelete ?? false;

  const handleFileUpdated = useCallback((updated: FileSummary) => {
    setFileItems((prev) =>
      prev.map((item) => (item.id === updated.id ? updated : item))
    );
  }, []);

  const activeSpaceIdRef = useRef<string | null>(activeSpaceId);
  const currentFolderIdRef = useRef<string | null>(currentFolderId);
  useEffect(() => {
    activeSpaceIdRef.current = activeSpaceId;
    currentFolderIdRef.current = currentFolderId;
  }, [activeSpaceId, currentFolderId]);

  const loadItems = useCallback(
    async (
      spaceId: string,
      folderId: string | null,
      signal?: AbortSignal
    ) => {
      setIsLoadingItems(true);
      setExplorerError(null);

      try {
        const query = folderId
          ? `?folderId=${encodeURIComponent(folderId)}`
          : "";
        const response = await fetch(`/api/spaces/${spaceId}/items${query}`, {
          signal,
        });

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
          return;
        }

        setCurrentFolder(data.currentFolder ?? null);
        setAncestors(data.ancestors ?? []);
        setFolderItems(data.folders ?? []);
        setFileItems(data.files ?? []);
        setSelectedFolderIds(new Set());
        setSelectedFileIds(new Set());
        setActiveFileId((prev) =>
          (data.files ?? []).some((file) => file.id === prev) ? prev : null
        );
      } catch (err) {
        if (err instanceof DOMException && err.name === "AbortError") {
          return;
        }
        setExplorerError("파일 목록을 불러오는 중 네트워크 오류가 발생했습니다.");
      } finally {
        if (!signal?.aborted) {
          setIsLoadingItems(false);
        }
      }
    },
    []
  );

  const resetExplorerState = useCallback(() => {
    setCurrentFolderId(null);
    setCurrentFolder(null);
    setAncestors([]);
    setFolderItems([]);
    setFileItems([]);
    setSelectedFolderIds(new Set());
    setSelectedFileIds(new Set());
    setActiveFileId(null);
    setExplorerError(null);
    setExplorerInfo(null);
    setIsNewFolderOpen(false);
    setNewFolderName("");
  }, []);

  useEffect(() => {
    if (!activeSpaceId || !canViewFiles) {
      return;
    }

    const controller = new AbortController();
    void Promise.resolve().then(() => {
      if (!controller.signal.aborted) {
        return loadItems(activeSpaceId, currentFolderId, controller.signal);
      }
    });

    return () => {
      controller.abort();
    };
  }, [activeSpaceId, canViewFiles, currentFolderId, loadItems]);

  async function handleCreateSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const trimmedName = name.trim();
    if (!trimmedName) {
      setError("스페이스 이름을 입력해 주세요.");
      return;
    }

    setError(null);
    setIsCreating(true);
    try {
      const response = await fetch("/api/spaces", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: trimmedName,
          description: description.trim() || null,
        }),
      });

      const data = (await response.json().catch(() => null)) as {
        space?: SpaceSummary;
        error?: string;
      } | null;

      if (!response.ok || !data?.space) {
        setError(data?.error ?? "스페이스를 생성하지 못했습니다.");
        return;
      }

      const createdSpace = data.space;
      setSpaces((prev) => [createdSpace, ...prev]);
      setSelectedSpaceId(createdSpace.id);
      resetExplorerState();
      setName("");
      setDescription("");
      setIsCreateOpen(false);
    } catch {
      setError("스페이스 생성 중 네트워크 오류가 발생했습니다.");
    } finally {
      setIsCreating(false);
    }
  }

  async function handleDeleteSpace(space: SpaceSummary) {
    if (deletingId !== null) {
      return;
    }

    const confirmed = window.confirm(
      `"${space.name}" 스페이스를 삭제하시겠습니까? 삭제 후 복구할 수 없습니다.`
    );
    if (!confirmed) {
      return;
    }

    setError(null);
    setDeletingId(space.id);
    try {
      const response = await fetch(`/api/spaces/${space.id}`, {
        method: "DELETE",
      });

      const data = (await response.json().catch(() => null)) as {
        deletedId?: string;
        error?: string;
      } | null;

      if (!response.ok) {
        setError(data?.error ?? "스페이스를 삭제하지 못했습니다.");
        return;
      }

      setSpaces((prev) => prev.filter((item) => item.id !== space.id));
      if (selectedSpace?.id === space.id) {
        setSelectedSpaceId(null);
        resetExplorerState();
      }
    } catch {
      setError("스페이스 삭제 중 네트워크 오류가 발생했습니다.");
    } finally {
      setDeletingId(null);
    }
  }

  async function handleCreateFolder(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!activeSpaceId || !canUploadFiles) {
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
      const response = await fetch(`/api/spaces/${activeSpaceId}/folders`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          relativePath: trimmed,
          parentFolderId: currentFolderId,
        }),
      });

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
      if (
        activeSpaceIdRef.current === activeSpaceId &&
        currentFolderIdRef.current === currentFolderId
      ) {
        await loadItems(activeSpaceId, currentFolderId);
      }
    } catch {
      setExplorerError("폴더 생성 중 네트워크 오류가 발생했습니다.");
    } finally {
      setIsCreatingFolder(false);
    }
  }

  async function uploadCandidates(candidates: UploadCandidate[]) {
    if (!activeSpaceId || !canUploadFiles || candidates.length === 0) {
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
          `/api/spaces/${activeSpaceId}/uploads/presign`,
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
          `/api/spaces/${activeSpaceId}/uploads/complete`,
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

    if (
      canViewFiles &&
      activeSpaceIdRef.current === activeSpaceId &&
      currentFolderIdRef.current === currentFolderId
    ) {
      await loadItems(activeSpaceId, currentFolderId);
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
    if (
      !activeSpaceId ||
      !selectedSpace ||
      !canDownloadFiles ||
      isDownloadingZip ||
      isDeletingItems
    ) {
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
      const response = await fetch(
        `/api/spaces/${activeSpaceId}/downloads/zip`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ folderIds, fileIds }),
        }
      );

      if (!response.ok) {
        const data = (await response.json().catch(() => null)) as {
          error?: string;
        } | null;
        setExplorerError(data?.error ?? "ZIP 파일을 생성하지 못했습니다.");
        return;
      }

      const fallbackFileName = `${selectedSpace.name}.zip`;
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
    if (
      !activeSpaceId ||
      !canDeleteFiles ||
      isDeletingItems ||
      isDownloadingZip
    ) {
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
      const response = await fetch(`/api/spaces/${activeSpaceId}/items`, {
        method: "DELETE",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ folderIds, fileIds }),
      });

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
      if (
        activeSpaceIdRef.current === activeSpaceId &&
        currentFolderIdRef.current === currentFolderId
      ) {
        await loadItems(activeSpaceId, currentFolderId);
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

  function toggleSelectAll() {
    if (isAllSelected) {
      setSelectedFolderIds(new Set());
      setSelectedFileIds(new Set());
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

  const selectedRoleMeta = selectedSpace
    ? getRoleMeta(selectedSpace.role)
    : null;
  const activeFile =
    fileItems.find((file) => file.id === activeFileId) ?? null;

  return (
    <div className="studio">
      <aside className="left-pane" aria-label="스페이스 및 파일 패널">
        <div className="pane-section">
          <div className="sec-head">
            <span className="sec-label">계정 세션</span>
            <span
              className={user.role === "ADMIN" ? "pill-amber" : "pill-neutral"}
            >
              {user.role}
            </span>
          </div>

          <div className="user-meta">
            <span className="user-name">{user.name}</span>
            <span className="user-email mono">{user.email}</span>
          </div>
        </div>

        <div className="pane-section space-section">
          <div className="sec-head">
            <span className="sec-label">스페이스 ({spaces.length})</span>
            {canCreate ? (
              <button
                type="button"
                className="btn btn-xs btn-pri"
                onClick={() => {
                  setIsCreateOpen((prev) => !prev);
                  setError(null);
                }}
              >
                {isCreateOpen ? "취소" : "+ 새 스페이스"}
              </button>
            ) : null}
          </div>

          {error ? (
            <div className="alert-error" role="alert">
              {error}
            </div>
          ) : null}

          {isCreateOpen && canCreate ? (
            <form
              className="space-create-form"
              onSubmit={handleCreateSubmit}
              aria-label="새 스페이스 생성 폼"
            >
              <div className="field">
                <label htmlFor="space-name">스페이스 이름</label>
                <input
                  id="space-name"
                  name="name"
                  type="text"
                  className="input"
                  value={name}
                  onChange={(event) => setName(event.target.value)}
                  placeholder="예: 2026 플랜트 배관 도면"
                  required
                  disabled={isCreating}
                />
              </div>

              <div className="field">
                <label htmlFor="space-description">설명 (선택)</label>
                <input
                  id="space-description"
                  name="description"
                  type="text"
                  className="input"
                  value={description}
                  onChange={(event) => setDescription(event.target.value)}
                  placeholder="스페이스 용도나 프로젝트 메모"
                  disabled={isCreating}
                />
              </div>

              <div className="space-form-actions">
                <button
                  type="button"
                  className="btn btn-xs"
                  onClick={() => {
                    setIsCreateOpen(false);
                    setError(null);
                  }}
                  disabled={isCreating}
                >
                  취소
                </button>
                <button
                  type="submit"
                  className="btn btn-xs btn-pri"
                  disabled={isCreating}
                >
                  {isCreating ? "생성 중..." : "생성"}
                </button>
              </div>
            </form>
          ) : null}

          <div className="space-list" role="list" aria-label="내 스페이스 목록">
            {spaces.length === 0 ? (
              <div className="space-empty">
                {canCreate
                  ? "아직 생성된 스페이스가 없습니다. 상단의 + 새 스페이스 버튼으로 첫 스페이스를 만들어 보세요."
                  : "참여 중인 스페이스가 없습니다. 스페이스 소유자 또는 관리자의 초대를 기다려 주세요."}
              </div>
            ) : (
              spaces.map((space) => {
                const isSelected = space.id === selectedSpace?.id;
                const roleMeta = getRoleMeta(space.role);
                const canDeleteSpace =
                  space.role === "OWNER" || user.role === "ADMIN";
                const isDeleting = deletingId === space.id;

                return (
                  <div
                    key={space.id}
                    role="listitem"
                    className={
                      isSelected ? "space-item space-item-active" : "space-item"
                    }
                  >
                    <button
                      type="button"
                      className="space-item-select"
                      aria-current={isSelected ? "true" : undefined}
                      onClick={() => {
                        if (activeSpaceId !== space.id) {
                          setSelectedSpaceId(space.id);
                          resetExplorerState();
                        }
                      }}
                    >
                      <div className="space-item-head">
                        <span className="space-item-name">{space.name}</span>
                        <span className={roleMeta.className}>
                          {roleMeta.label}
                        </span>
                      </div>
                      {space.description ? (
                        <span className="space-item-desc">
                          {space.description}
                        </span>
                      ) : null}
                    </button>

                    {canDeleteSpace ? (
                      <div className="space-item-actions">
                        <button
                          type="button"
                          className="btn btn-xs btn-danger"
                          disabled={deletingId !== null}
                          onClick={() => handleDeleteSpace(space)}
                        >
                          {isDeleting ? "삭제 중..." : "삭제"}
                        </button>
                      </div>
                    ) : null}
                  </div>
                );
              })
            )}
          </div>
        </div>

        <div className="pane-section space-pane-footer">
          <div className="sec-head">
            <span className="sec-label">스페이스 권한</span>
            {selectedSpace ? (
              <span className="mono text-muted">
                {folderItems.length}D · {fileItems.length}F
              </span>
            ) : null}
          </div>
          {selectedSpace ? (
            <div className="space-perm-grid">
              <span
                className={
                  selectedSpace.permissions.canView ? "pill-ok" : "pill-neutral"
                }
              >
                조회 {selectedSpace.permissions.canView ? "허용" : "불가"}
              </span>
              <span
                className={
                  selectedSpace.permissions.canUpload
                    ? "pill-ok"
                    : "pill-neutral"
                }
              >
                업로드 {selectedSpace.permissions.canUpload ? "허용" : "불가"}
              </span>
              <span
                className={
                  selectedSpace.permissions.canDownload
                    ? "pill-ok"
                    : "pill-neutral"
                }
              >
                다운로드{" "}
                {selectedSpace.permissions.canDownload ? "허용" : "불가"}
              </span>
              <span
                className={
                  selectedSpace.permissions.canDelete
                    ? "pill-ok"
                    : "pill-neutral"
                }
              >
                삭제 {selectedSpace.permissions.canDelete ? "허용" : "불가"}
              </span>
            </div>
          ) : (
            <div className="text-muted">스페이스를 선택해 주세요.</div>
          )}
        </div>
      </aside>

      <main className="workbench">
        <div className="wb-bar">
          <div className="wb-file">
            {selectedSpace && selectedRoleMeta ? (
              <>
                <span className="wb-space-name">{selectedSpace.name}</span>
                <span className={selectedRoleMeta.className}>
                  {selectedRoleMeta.label}
                </span>
                <span className="ver">
                  /{currentFolder ? currentFolder.path : ""}
                </span>
              </>
            ) : (
              <>
                <span>도면 워크벤치</span>
                <span className="ver">VERSION B · SLATE STUDIO</span>
              </>
            )}
          </div>
          <div className="top-right">
            {user.role === "ADMIN" ? (
              <Link href="/admin/users" className="btn btn-xs">
                사용자 관리
              </Link>
            ) : null}
            <span className="mono text-muted">SIGNED IN · {user.role}</span>
          </div>
        </div>

        <section
          className={
            selectedSpace && canViewFiles
              ? "canvas-stage canvas-stage-explorer"
              : "canvas-stage"
          }
          aria-label="파일 탐색기 및 도면 영역"
        >
          {!selectedSpace || !selectedRoleMeta ? (
            <>
              <div className="coord-hud">
                GRID: 20px · THEME: PRECISION SLATE STUDIO
              </div>
              <div className="canvas-card">
                <h1>선택된 스페이스가 없습니다</h1>
                <p>
                  {canCreate
                    ? "좌측 패널의 + 새 스페이스 버튼으로 새 도면 스페이스를 생성해 작업을 시작하세요."
                    : "현재 접근 가능한 스페이스가 없습니다. 스페이스에 초대되면 좌측 목록에 자동으로 표시됩니다."}
                </p>
                <div className="dock-row">
                  {user.role === "ADMIN" ? (
                    <Link href="/admin/users" className="btn btn-pri">
                      사용자 권한 관리
                    </Link>
                  ) : null}
                  <a href="/api/health" className="pill-primary">
                    GET /api/health 상태 확인
                  </a>
                </div>
              </div>
            </>
          ) : !canViewFiles ? (
            <>
              <div className="coord-hud">
                ACCESS: RESTRICTED · SPACE: {selectedSpace.name}
              </div>
              <div className="canvas-card">
                <div className="space-card-head">
                  <h1>{selectedSpace.name}</h1>
                  <span className={selectedRoleMeta.className}>
                    {selectedRoleMeta.label}
                  </span>
                </div>
                <p>
                  이 스페이스의 파일 조회 권한(`canView`)이 부여되지 않았습니다.
                  스페이스 소유자 또는 시스템 관리자에게 권한을 요청해 주세요.
                </p>
              </div>
            </>
          ) : (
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
              {/* Hidden file/folder inputs */}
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
                        className="btn btn-xs btn-pri"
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

                  {canDownloadFiles && selectedTotalCount > 0 ? (
                    <button
                      type="button"
                      className="btn btn-xs btn-pri"
                      onClick={handleDownloadZipSelectedItems}
                      disabled={isDownloadingZip || isDeletingItems}
                    >
                      {isDownloadingZip
                        ? "ZIP 생성 중..."
                        : `ZIP 다운로드 (${selectedTotalCount})`}
                    </button>
                  ) : null}

                  {canDeleteFiles && selectedTotalCount > 0 ? (
                    <button
                      type="button"
                      className="btn btn-xs btn-danger"
                      onClick={handleDeleteSelectedItems}
                      disabled={isDeletingItems || isDownloadingZip}
                    >
                      {isDeletingItems
                        ? "삭제 중..."
                        : `선택 삭제 (${selectedTotalCount})`}
                    </button>
                  ) : null}
                </div>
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
                  업로드 중 ({uploadProgress.completed}/{uploadProgress.total})
                  · {uploadProgress.currentFileName}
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

              <div className="explorer-table" role="table" aria-label="파일 목록">
                <div className="explorer-row explorer-row-head" role="row">
                  <div className="explorer-cell-check" role="columnheader">
                    <input
                      type="checkbox"
                      checked={isAllSelected}
                      onChange={toggleSelectAll}
                      disabled={totalItemCount === 0}
                      aria-label="전체 항목 선택"
                    />
                  </div>
                  <div role="columnheader">이름</div>
                  <div role="columnheader">유형 / 상태</div>
                  <div className="explorer-cell-size" role="columnheader">
                    크기
                  </div>
                </div>

                <div className="explorer-body">
                  {isLoadingItems ? (
                    <div className="explorer-empty mono">
                      목록을 불러오는 중...
                    </div>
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
                              <input
                                type="checkbox"
                                checked={checked}
                                onChange={() => toggleFolderSelection(folder.id)}
                                aria-label={`${folder.name} 폴더 선택`}
                              />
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
                              <input
                                type="checkbox"
                                checked={checked}
                                onChange={() => toggleFileSelection(file.id)}
                                aria-label={`${file.name} 파일 선택`}
                              />
                            </div>
                            <div className="explorer-cell-name" role="cell">
                              <button
                                type="button"
                                className="explorer-name-btn"
                                onClick={() => setActiveFileId(file.id)}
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
                            <div
                              className="explorer-cell-size mono"
                              role="cell"
                            >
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

              {activeFile && activeSpaceId ? (
                <FilePreviewViewer
                  spaceId={activeSpaceId}
                  file={activeFile}
                  canDownload={canDownloadFiles}
                  onFileUpdated={handleFileUpdated}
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
                      PDF, Office 문서, 2D CAD 도면, 이미지, 텍스트 파일을 클릭하면
                      이 캔버스에 인라인 미리보기가 표시됩니다.
                    </p>
                  </div>
                </div>
              )}
            </div>
          )}
        </section>

        <footer className="status-dock" aria-label="시스템 상태 도크">
          <div className="dock-head">
            <span className="sec-label">인프라 및 헬스체크</span>
            <span className="mono text-muted">POSTGRESQL 16 · MINIO S3</span>
          </div>
          <div className="dock-row">
            <span className="mono text-primary">DATABASE</span>
            <span>PostgreSQL 16 + Drizzle ORM</span>
            <span className="text-muted">·</span>
            <span className="mono text-primary">STORAGE</span>
            <span>MinIO S3 Compatible</span>
            <span className="text-muted">·</span>
            <a href="/api/health" className="pill-primary">
              /api/health
            </a>
          </div>
        </footer>
      </main>
    </div>
  );
}
