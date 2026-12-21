"use client";

import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type KeyboardEvent,
} from "react";
import type { PreviewStatus } from "@/db/schema";
import type { FileSummary } from "@/lib/files";
import { PdfCanvasViewer, usePreviewGestures } from "@/components/pdf-canvas-viewer";
import styles from "./file-preview-viewer.module.css";

interface FilePreviewViewerProps {
  spaceId: string;
  file: FileSummary;
  canDownload: boolean;
  onFileUpdated?: (updated: FileSummary) => void;
  fullscreenOnly?: boolean;
  onFullscreenClose?: () => boolean;
}

type PreviewMode = "pdf" | "image" | "text" | "converting" | "failed" | "unsupported";

const PREVIEW_IMAGE_EXTENSIONS = new Set([
  "png",
  "jpg",
  "jpeg",
  "webp",
  "gif",
  "svg",
]);

const PREVIEW_TEXT_EXTENSIONS = new Set(["txt", "md", "json"]);

const IMAGE_MIN_SCALE = 0.25;
const IMAGE_MAX_SCALE = 5;
const CAD_MAX_SCALE = 10;
const IMAGE_SCALE_STEP = 0.25;
const POLL_INTERVAL_MS = 3000;

function normalizeExtension(extension: string): string {
  return extension.toLowerCase().replace(/^\./, "");
}

function resolvePreviewMode(file: FileSummary): PreviewMode {
  if (file.previewStatus === "PENDING" || file.previewStatus === "PROCESSING") {
    return "converting";
  }

  if (file.previewStatus === "FAILED") {
    return "failed";
  }

  if (file.previewStatus === "READY" && file.previewKey) {
    const lowerKey = file.previewKey.toLowerCase();
    if (lowerKey.endsWith(".pdf")) {
      return "pdf";
    }
    if (lowerKey.endsWith(".svg")) {
      return "image";
    }
  }

  const ext = normalizeExtension(file.extension);
  if (ext === "pdf") {
    return "pdf";
  }
  if (PREVIEW_IMAGE_EXTENSIONS.has(ext)) {
    return "image";
  }
  if (PREVIEW_TEXT_EXTENSIONS.has(ext)) {
    return "text";
  }

  return "unsupported";
}

function getPreviewBadge(mode: PreviewMode, file: FileSummary): {
  label: string;
  className: string;
} {
  if (mode === "converting") {
    return file.previewStatus === "PROCESSING"
      ? { label: "변환 중", className: "pill-primary" }
      : { label: "변환 대기", className: "pill-amber" };
  }
  if (mode === "failed") {
    return { label: "변환 실패", className: "pill-danger" };
  }
  if (mode === "pdf") {
    return file.previewStatus === "READY"
      ? { label: "PDF 변환본", className: "pill-ok" }
      : { label: "PDF", className: "pill-amber" };
  }
  if (mode === "image") {
    return file.previewStatus === "READY"
      ? { label: "2D CAD SVG", className: "pill-ok" }
      : { label: "IMAGE", className: "pill-ok" };
  }
  if (mode === "text") {
    return { label: "TEXT", className: "pill-primary" };
  }
  return { label: "미지원 형식", className: "pill-neutral" };
}

function getPreviewStatusLabel(status: PreviewStatus): string {
  switch (status) {
    case "NONE":
      return "원본 직접 미리보기";
    case "PENDING":
      return "변환 대기";
    case "PROCESSING":
      return "변환 중";
    case "READY":
      return "변환 완료";
    case "FAILED":
      return "변환 실패";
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

function formatDateTime(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) {
    return iso;
  }
  return new Intl.DateTimeFormat("ko-KR", {
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  }).format(date);
}

function clampImageScale(value: number, maxScale: number): number {
  return Math.min(maxScale, Math.max(IMAGE_MIN_SCALE, value));
}

function applyImageView(
  image: HTMLImageElement | null,
  { x, y, scale }: { x: number; y: number; scale: number }
) {
  if (image) {
    image.style.transform = `translate(${x}px, ${y}px) scale(${scale})`;
  }
}

function ImagePanZoomViewer({
  url,
  fileName,
  isFullscreen,
  maxScale,
}: {
  url: string;
  fileName: string;
  isFullscreen: boolean;
  maxScale: number;
}) {
  const [scale, setScale] = useState(1);
  const [hasError, setHasError] = useState(false);
  const viewportRef = useRef<HTMLDivElement | null>(null);
  const imageRef = useRef<HTMLImageElement | null>(null);
  const viewRef = useRef({ x: 0, y: 0, scale: 1 });

  useEffect(() => {
    const el = viewportRef.current;
    if (!el) {
      return;
    }

    function onNativeWheel(event: globalThis.WheelEvent) {
      event.preventDefault();
      const delta = event.deltaY < 0 ? IMAGE_SCALE_STEP : -IMAGE_SCALE_STEP;
      const view = viewRef.current;
      view.scale = clampImageScale(view.scale + delta, maxScale);
      applyImageView(imageRef.current, view);
      setScale(view.scale);
    }

    el.addEventListener("wheel", onNativeWheel, { passive: false });
    return () => {
      el.removeEventListener("wheel", onNativeWheel);
    };
  }, [maxScale]);

  function changeZoom(delta: number) {
    const view = viewRef.current;
    view.scale = clampImageScale(view.scale + delta, maxScale);
    applyImageView(imageRef.current, view);
    setScale(view.scale);
  }

  function handleResetView() {
    viewRef.current = { x: 0, y: 0, scale: 1 };
    applyImageView(imageRef.current, viewRef.current);
    setScale(1);
  }

  function handleViewportKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    const view = viewRef.current;
    const step = 40;
    switch (event.key) {
      case "ArrowLeft":
        view.x += step;
        break;
      case "ArrowRight":
        view.x -= step;
        break;
      case "ArrowUp":
        view.y += step;
        break;
      case "ArrowDown":
        view.y -= step;
        break;
      default:
        return;
    }
    event.preventDefault();
    applyImageView(imageRef.current, view);
  }

  const gestureHandlers = usePreviewGestures({
    allowDrag: true,
    allowPinch: isFullscreen,
    onStart(surface) {
      surface.classList.add("preview-image-viewport-dragging");
    },
    onMove(surface, fromX, fromY, toX, toY, ratio) {
      const view = viewRef.current;
      if (ratio !== 1) {
        const nextScale = clampImageScale(view.scale * ratio, maxScale);
        if (nextScale !== view.scale) {
          const bounds = surface.getBoundingClientRect();
          const change = 1 - nextScale / view.scale;
          view.x += (fromX - bounds.left - bounds.width / 2 - view.x) * change;
          view.y += (fromY - bounds.top - bounds.height / 2 - view.y) * change;
          view.scale = nextScale;
        }
      }
      view.x += toX - fromX;
      view.y += toY - fromY;
      applyImageView(imageRef.current, view);
    },
    onEnd(surface) {
      surface.classList.remove("preview-image-viewport-dragging");
      if (viewRef.current.scale !== scale) {
        setScale(viewRef.current.scale);
      }
    },
  });

  if (hasError) {
    return (
      <div className="preview-state-card" role="alert">
        <div className="preview-state-title">
          이미지 또는 도면 미리보기를 불러오지 못했습니다.
        </div>
        <p className="text-muted mono">{fileName}</p>
      </div>
    );
  }

  return (
    <div className="preview-image-root">
      <div className="preview-controls-bar" role="toolbar" aria-label="이미지 제어 도구">
        <div className="preview-control-group">
          <button
            type="button"
            className="btn btn-xs"
            onClick={() => changeZoom(-IMAGE_SCALE_STEP)}
            disabled={scale <= IMAGE_MIN_SCALE}
            aria-label="축소"
          >
            −
          </button>
          <span className="preview-zoom-indicator mono">
            {Math.round(scale * 100)}%
          </span>
          <button
            type="button"
            className="btn btn-xs"
            onClick={() => changeZoom(IMAGE_SCALE_STEP)}
            disabled={scale >= maxScale}
            aria-label="확대"
          >
            +
          </button>
          <button
            type="button"
            className="btn btn-xs"
            onClick={handleResetView}
          >
            맞춤
          </button>
        </div>
        <span className={`preview-hint mono text-muted${isFullscreen ? ` ${styles.desktopHint}` : ""}`}>
          드래그 이동 · 휠 확대/축소
        </span>
        {isFullscreen ? (
          <span className={`preview-hint mono text-muted ${styles.touchHint}`}>
            한 손가락으로 이동 · 두 손가락으로 확대/축소
          </span>
        ) : null}
      </div>

      <div
        ref={viewportRef}
        className="preview-image-viewport"
        role="region"
        aria-label={`${fileName} 이미지 보기`}
        tabIndex={0}
        onKeyDown={handleViewportKeyDown}
        {...gestureHandlers}
      >
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img
          ref={imageRef}
          src={url}
          alt={fileName}
          draggable={false}
          className="preview-image-asset"
          onError={() => setHasError(true)}
        />
      </div>
    </div>
  );
}

function TextPreviewViewer({ url, fileName }: { url: string; fileName: string }) {
  const [content, setContent] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [isLoading, setIsLoading] = useState(true);

  useEffect(() => {
    const controller = new AbortController();

    async function fetchText() {
      try {
        const response = await fetch(url, { signal: controller.signal });
        if (!response.ok) {
          throw new Error(`HTTP ${response.status}`);
        }
        const text = await response.text();
        if (!controller.signal.aborted) {
          setContent(text);
          setError(null);
          setIsLoading(false);
        }
      } catch (err) {
        if (controller.signal.aborted) {
          return;
        }
        if (err instanceof DOMException && err.name === "AbortError") {
          return;
        }
        setError("텍스트 미리보기를 불러오지 못했습니다.");
        setIsLoading(false);
      }
    }

    void fetchText();

    return () => {
      controller.abort();
    };
  }, [url]);

  if (isLoading) {
    return (
      <div className="preview-state-card">
        <div className="preview-state-title mono">텍스트 불러오는 중...</div>
        <p className="text-muted">{fileName}</p>
      </div>
    );
  }

  if (error) {
    return (
      <div className="preview-state-card" role="alert">
        <div className="preview-state-title">{error}</div>
        <p className="text-muted mono">{fileName}</p>
      </div>
    );
  }

  return (
    <div className="preview-text-wrap">
      <pre className="preview-text-pre mono">{content ?? ""}</pre>
    </div>
  );
}

function FileMetadataList({ file }: { file: FileSummary }) {
  const normalizedExt = normalizeExtension(file.extension);
  const displayPath = file.folderPath ? `/${file.folderPath}` : "/";

  return (
    <dl className="preview-meta-list">
      <div className="preview-meta-row">
        <dt>파일명</dt>
        <dd className="preview-meta-break">{file.name}</dd>
      </div>
      <div className="preview-meta-row">
        <dt>확장자</dt>
        <dd className="mono">{normalizedExt ? `.${normalizedExt}` : "없음"}</dd>
      </div>
      <div className="preview-meta-row">
        <dt>크기</dt>
        <dd className="mono">{formatBytes(file.sizeBytes)}</dd>
      </div>
      <div className="preview-meta-row">
        <dt>MIME</dt>
        <dd className="mono preview-meta-break">{file.mimeType}</dd>
      </div>
      <div className="preview-meta-row">
        <dt>경로</dt>
        <dd className="mono preview-meta-break">{displayPath}</dd>
      </div>
      <div className="preview-meta-row">
        <dt>업로더</dt>
        <dd>{file.uploaderName ?? "알 수 없음"}</dd>
      </div>
      <div className="preview-meta-row">
        <dt>업로드 일시</dt>
        <dd className="mono">{formatDateTime(file.createdAt)}</dd>
      </div>
      <div className="preview-meta-row">
        <dt>미리보기 상태</dt>
        <dd>{getPreviewStatusLabel(file.previewStatus)}</dd>
      </div>
    </dl>
  );
}

export function FilePreviewViewer({
  spaceId,
  file,
  canDownload,
  onFileUpdated,
  fullscreenOnly = false,
  onFullscreenClose,
}: FilePreviewViewerProps) {
  const [isInlineFullscreenOpen, setIsInlineFullscreenOpen] = useState(false);
  const isFullscreen = fullscreenOnly || isInlineFullscreenOpen;
  const fullscreenButtonRef = useRef<HTMLButtonElement | null>(null);
  const dialogRef = useRef<HTMLDialogElement | null>(null);

  const mode = resolvePreviewMode(file);
  const badge = getPreviewBadge(mode, file);
  const previewUrl = `/api/spaces/${spaceId}/files/${file.id}/preview?v=${encodeURIComponent(
    file.previewKey ?? file.previewStatus
  )}`;
  const downloadUrl = `/api/spaces/${spaceId}/files/${file.id}/download`;

  useEffect(() => {
    if (mode !== "converting") {
      return;
    }

    let cancelled = false;
    let timerId: number | null = null;
    let activeController: AbortController | null = null;

    async function pollFileStatus() {
      const controller = new AbortController();
      activeController = controller;
      try {
        const response = await fetch(
          `/api/spaces/${spaceId}/files/${file.id}`,
          { cache: "no-store", signal: controller.signal }
        );
        if (!response.ok || cancelled) {
          return;
        }
        const data = (await response.json().catch(() => null)) as {
          file?: FileSummary;
        } | null;

        if (!cancelled && data?.file) {
          if (
            data.file.previewStatus !== file.previewStatus ||
            data.file.previewKey !== file.previewKey
          ) {
            onFileUpdated?.(data.file);
            return;
          }
        }
      } catch {
        // Retry on next schedule
      } finally {
        if (!cancelled) {
          timerId = window.setTimeout(() => {
            void pollFileStatus();
          }, POLL_INTERVAL_MS);
        }
      }
    }

    timerId = window.setTimeout(() => {
      void pollFileStatus();
    }, POLL_INTERVAL_MS);

    return () => {
      cancelled = true;
      if (timerId !== null) {
        window.clearTimeout(timerId);
      }
      activeController?.abort();
    };
  }, [spaceId, file.id, file.previewStatus, file.previewKey, mode, onFileUpdated]);

  useLayoutEffect(() => {
    const dialog = dialogRef.current;
    if (isFullscreen && dialog && !dialog.open) {
      dialog.showModal();
    }
  }, [isFullscreen]);

  function handleFullscreenClose() {
    setIsInlineFullscreenOpen(false);
    if (!onFullscreenClose?.()) {
      fullscreenButtonRef.current?.focus({ preventScroll: true });
    }
  }

  function renderViewerBody(keyPrefix: string) {
    if (mode === "pdf") {
      return (
        <PdfCanvasViewer
          key={`${keyPrefix}-${previewUrl}`}
          url={previewUrl}
          fileName={file.name}
          isFullscreen={isFullscreen}
        />
      );
    }

    if (mode === "image") {
      const extension = normalizeExtension(file.extension);
      return (
        <ImagePanZoomViewer
          key={`${keyPrefix}-${previewUrl}`}
          url={previewUrl}
          fileName={file.name}
          isFullscreen={isFullscreen}
          maxScale={extension === "dwg" || extension === "dxf" ? CAD_MAX_SCALE : IMAGE_MAX_SCALE}
        />
      );
    }

    if (mode === "text") {
      return (
        <TextPreviewViewer
          key={`${keyPrefix}-${previewUrl}`}
          url={previewUrl}
          fileName={file.name}
        />
      );
    }

    if (mode === "converting") {
      return (
        <div className="preview-state-card" role="status">
          <span className={badge.className}>{badge.label}</span>
          <div className="preview-state-title">
            {file.previewStatus === "PROCESSING"
              ? "미리보기 변환을 처리하고 있습니다..."
              : "미리보기 변환 대기 중입니다..."}
          </div>
          <p className="text-muted">
            변환이 완료되면 3초 간격으로 자동 갱신되어 미리보기가 표시됩니다.
          </p>
        </div>
      );
    }

    return (
      <div className="preview-state-card preview-state-card-wide">
        <div className="preview-state-head">
          <span className={badge.className}>{badge.label}</span>
          <div className="preview-state-title">
            {mode === "failed"
              ? "미리보기 변환에 실패했습니다."
              : "브라우저 인라인 미리보기를 지원하지 않는 파일입니다."}
          </div>
        </div>
        <FileMetadataList file={file} />
        {canDownload ? (
          <div className="preview-download-box">
            <a
              href={downloadUrl}
              download={file.name}
              className="btn btn-xs btn-pri"
            >
              원본 다운로드
            </a>
          </div>
        ) : null}
      </div>
    );
  }

  return (
    <>
      {!fullscreenOnly ? (
        <div className="preview-panel" aria-label="파일 미리보기 패널">
          <div className="preview-toolbar">
            <div className="preview-toolbar-title">
              <span className="preview-file-name" title={file.name}>
                {file.name}
              </span>
              <span className={badge.className}>{badge.label}</span>
              <span className="mono text-muted">{formatBytes(file.sizeBytes)}</span>
            </div>
            <div className="preview-toolbar-actions">
              {canDownload ? (
                <a
                  href={downloadUrl}
                  download={file.name}
                  className="btn btn-xs btn-pri"
                >
                  원본 다운로드
                </a>
              ) : null}
              <button
                ref={fullscreenButtonRef}
                type="button"
                className="btn btn-xs"
                aria-haspopup="dialog"
                onClick={() => setIsInlineFullscreenOpen(true)}
              >
                전체 화면
              </button>
            </div>
          </div>

          <div className="preview-stage">
            {!isFullscreen ? renderViewerBody("inline") : null}
          </div>
        </div>
      ) : null}

      {isFullscreen ? (
        <dialog
          ref={dialogRef}
          className={`preview-modal-backdrop ${styles.fullscreenDialog}`}
          aria-label={`${file.name} 전체 화면 미리보기`}
          onClose={handleFullscreenClose}
        >
          <div className="preview-modal">
            <div className="preview-modal-canvas">
              <div className="preview-toolbar">
                <div className="preview-toolbar-title">
                  <span className="preview-file-name" title={file.name}>
                    {file.name}
                  </span>
                  <span className={badge.className}>{badge.label}</span>
                </div>
                <div className="preview-toolbar-actions">
                  <button
                    type="button"
                    className="btn btn-xs"
                    onClick={() => dialogRef.current?.close()}
                  >
                    닫기 (ESC)
                  </button>
                </div>
              </div>
              <div className="preview-stage">{renderViewerBody("modal")}</div>
            </div>

            <aside className="preview-modal-meta" aria-label="파일 메타정보">
              <div className="sec-head">
                <span className="sec-label">파일 메타정보</span>
                <span className="mono text-muted">INSPECTOR</span>
              </div>

              <FileMetadataList file={file} />

              {canDownload ? (
                <div className="preview-modal-actions">
                  <a
                    href={downloadUrl}
                    download={file.name}
                    className="btn btn-pri"
                  >
                    원본 다운로드
                  </a>
                </div>
              ) : null}
            </aside>
          </div>
        </dialog>
      ) : null}
    </>
  );
}
