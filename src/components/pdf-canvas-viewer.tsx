"use client";

import type { PDFDocumentProxy } from "pdfjs-dist";
import {
  useEffect,
  useRef,
  useState,
  type FormEvent,
  type PointerEvent,
} from "react";
import styles from "./file-preview-viewer.module.css";

interface PdfCanvasViewerProps {
  url: string;
  fileName: string;
  isFullscreen: boolean;
}

const MIN_SCALE = 0.5;
const MAX_SCALE = 3.0;
const SCALE_STEP = 0.25;
const TOUCH_POINTER_QUERY = "(any-pointer: coarse)";
const MAX_TOUCH_CANVAS_SIDE = 4096;

function clampScale(value: number, minimum = MIN_SCALE): number {
  return Math.min(MAX_SCALE, Math.max(minimum, value));
}

function sizeCanvas(canvas: HTMLCanvasElement, width: number, height: number) {
  canvas.style.width = `${Math.max(1, Math.floor(width))}px`;
  canvas.style.height = `${Math.max(1, Math.floor(height))}px`;
}

interface PreviewGestureOptions {
  allowDrag: boolean;
  allowPinch: boolean;
  onMove: (
    surface: HTMLDivElement,
    fromX: number,
    fromY: number,
    toX: number,
    toY: number,
    ratio: number
  ) => void;
  onStart?: (surface: HTMLDivElement) => void;
  onEnd: (surface: HTMLDivElement) => void;
}

export function usePreviewGestures({
  allowDrag,
  allowPinch,
  onMove,
  onStart,
  onEnd,
}: PreviewGestureOptions) {
  const pointers = useRef<{ id: number; type: string; x: number; y: number }[]>([]);

  function handlePointerDown(event: PointerEvent<HTMLDivElement>) {
    const active = pointers.current;
    const isTouch = event.pointerType === "touch";
    if (
      event.button !== 0 ||
      (!allowDrag && !(allowPinch && isTouch)) ||
      active.length === 2 ||
      (active.length === 1 &&
        !(allowPinch && isTouch && active[0].type === "touch"))
    ) {
      return;
    }

    event.currentTarget.setPointerCapture(event.pointerId);
    if (active.length === 0) {
      onStart?.(event.currentTarget);
    }
    active.push({
      id: event.pointerId,
      type: event.pointerType,
      x: event.clientX,
      y: event.clientY,
    });
  }

  function handlePointerMove(event: PointerEvent<HTMLDivElement>) {
    const first = pointers.current[0];
    const second = pointers.current[1];
    const pointer = first?.id === event.pointerId
      ? first
      : second?.id === event.pointerId ? second : null;
    if (!pointer || (event.clientX === pointer.x && event.clientY === pointer.y)) {
      return;
    }

    const { x: fromX, y: fromY } = pointer;
    pointer.x = event.clientX;
    pointer.y = event.clientY;
    const other = pointer === first ? second : first;
    if (!other) {
      onMove(event.currentTarget, fromX, fromY, pointer.x, pointer.y, 1);
      return;
    }

    const fromDistance = Math.hypot(fromX - other.x, fromY - other.y);
    const toDistance = Math.hypot(pointer.x - other.x, pointer.y - other.y);
    onMove(
      event.currentTarget,
      (fromX + other.x) / 2,
      (fromY + other.y) / 2,
      (pointer.x + other.x) / 2,
      (pointer.y + other.y) / 2,
      Math.max(1, toDistance) / Math.max(1, fromDistance)
    );
  }

  function handlePointerEnd(event: PointerEvent<HTMLDivElement>) {
    const active = pointers.current;
    const index = active.findIndex(({ id }) => id === event.pointerId);
    if (index === -1) {
      return;
    }

    if (event.type === "pointerup") {
      handlePointerMove(event);
    }
    // The remaining pointer keeps its last position as the next pan origin.
    active.splice(index, 1);
    if (active.length === 0) {
      onEnd(event.currentTarget);
    }
  }

  return {
    onPointerDown: handlePointerDown,
    onPointerMove: handlePointerMove,
    onPointerUp: handlePointerEnd,
    onPointerCancel: handlePointerEnd,
    onLostPointerCapture: handlePointerEnd,
  };
}

function isCancelledRenderError(error: unknown): boolean {
  if (typeof error !== "object" || error === null) {
    return false;
  }
  const name = (error as { name?: string }).name;
  return name === "RenderingCancelledException" || name === "AbortException";
}

export function PdfCanvasViewer({ url, fileName, isFullscreen }: PdfCanvasViewerProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const pageViewRef = useRef<{ width: number; height: number; scale: number } | null>(null);
  const hasPinchZoomRef = useRef(false);

  const [pdfDoc, setPdfDoc] = useState<PDFDocumentProxy | null>(null);
  const [numPages, setNumPages] = useState(0);
  const [pageNumber, setPageNumber] = useState(1);
  const [scale, setScale] = useState(1);
  const [minimumScale, setMinimumScale] = useState(MIN_SCALE);
  const [isFitWidth, setIsFitWidth] = useState(true);
  const [fitTrigger, setFitTrigger] = useState(0);
  const manualScale = isFitWidth ? null : scale;

  const [isLoading, setIsLoading] = useState(true);
  const [isRendering, setIsRendering] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [searchInput, setSearchInput] = useState("");
  const [activeQuery, setActiveQuery] = useState("");
  const [matchPages, setMatchPages] = useState<number[]>([]);
  const [matchIndex, setMatchIndex] = useState(-1);
  const [isSearching, setIsSearching] = useState(false);
  const searchRunIdRef = useRef(0);

  useEffect(() => {
    let cancelled = false;
    let loadingTask: {
      promise: Promise<PDFDocumentProxy>;
      destroy: () => Promise<void>;
    } | null = null;
    let loadedDoc: PDFDocumentProxy | null = null;

    async function loadPdf() {
      try {
        const pdfjs = await import("pdfjs-dist");
        if (cancelled) {
          return;
        }

        pdfjs.GlobalWorkerOptions.workerSrc = "/pdf.worker.min.mjs";

        const task = pdfjs.getDocument({
          url,
          withCredentials: true,
        });
        loadingTask = task;

        const doc = await task.promise;
        if (cancelled) {
          await doc.destroy();
          return;
        }

        loadedDoc = doc;
        setPdfDoc(doc);
        setNumPages(doc.numPages);
        setError(null);
        setIsLoading(false);
      } catch (err) {
        if (cancelled) {
          return;
        }
        const detail =
          err instanceof Error && err.message ? ` (${err.message})` : "";
        setError(`PDF 문서를 불러오지 못했습니다.${detail}`);
        setIsLoading(false);
      }
    }

    void loadPdf();

    return () => {
      cancelled = true;
      searchRunIdRef.current += 1;
      if (loadedDoc) {
        void loadedDoc.destroy().catch(() => {});
      } else if (loadingTask) {
        void loadingTask.destroy().catch(() => {});
      }
    };
  }, [url]);

  useEffect(() => {
    const container = containerRef.current;
    if (!pdfDoc || !isFitWidth || !container) {
      return;
    }

    let lastWidth = container.clientWidth;
    const observer = new ResizeObserver(() => {
      const width = container.clientWidth;
      if (width !== lastWidth) {
        lastWidth = width;
        setFitTrigger((prev) => prev + 1);
      }
    });
    observer.observe(container);
    return () => observer.disconnect();
  }, [pdfDoc, isFitWidth]);

  useEffect(() => {
    if (!pdfDoc || pageNumber < 1 || pageNumber > pdfDoc.numPages) {
      return;
    }

    let cancelled = false;
    let renderTask: { promise: Promise<void>; cancel: () => void } | null = null;

    async function renderPage() {
      try {
        const page = await pdfDoc!.getPage(pageNumber);
        if (cancelled) {
          return;
        }

        const canvas = canvasRef.current;
        if (!canvas) {
          return;
        }

        const context = canvas.getContext("2d");
        if (!context) {
          return;
        }

        setIsRendering(true);

        const baseViewport = page.getViewport({ scale: 1 });
        const useTouchCanvasLimit = isFullscreen && window.matchMedia(TOUCH_POINTER_QUERY).matches;
        const container = containerRef.current;
        let fitScale = 1;
        if (container) {
          const style = getComputedStyle(container);
          const availableWidth = container.clientWidth -
            parseFloat(style.paddingLeft) - parseFloat(style.paddingRight) - 2;
          fitScale = Math.min(MAX_SCALE, Math.max(1, availableWidth) / baseViewport.width);
        }

        const effectiveScale = manualScale ?? fitScale;
        if (manualScale === null) {
          setScale(effectiveScale);
        }
        setMinimumScale(Math.min(MIN_SCALE, fitScale));

        const viewport = page.getViewport({ scale: effectiveScale });
        let dpr = Math.min(window.devicePixelRatio || 1, 2);
        if (useTouchCanvasLimit) {
          dpr = Math.min(dpr, MAX_TOUCH_CANVAS_SIDE / Math.max(viewport.width, viewport.height));
        }

        // A pending raster render must not reset the dimensions of an active pinch.
        const displayScale = hasPinchZoomRef.current
          ? pageViewRef.current?.scale ?? effectiveScale
          : effectiveScale;
        pageViewRef.current = {
          width: baseViewport.width,
          height: baseViewport.height,
          scale: displayScale,
        };
        sizeCanvas(canvas, baseViewport.width * displayScale, baseViewport.height * displayScale);
        canvas.width = Math.max(1, Math.floor(viewport.width * dpr));
        canvas.height = Math.max(1, Math.floor(viewport.height * dpr));

        context.setTransform(dpr, 0, 0, dpr, 0, 0);
        context.clearRect(0, 0, viewport.width, viewport.height);

        const task = page.render({
          canvasContext: context,
          viewport,
        });
        renderTask = task;

        await task.promise;
        if (!cancelled) {
          setIsRendering(false);
        }
      } catch (err) {
        if (cancelled || isCancelledRenderError(err)) {
          return;
        }
        setError("PDF 페이지를 렌더링하지 못했습니다.");
        setIsRendering(false);
      }
    }

    void renderPage();

    return () => {
      cancelled = true;
      if (renderTask) {
        renderTask.cancel();
      }
    };
  }, [pdfDoc, pageNumber, manualScale, fitTrigger, isFullscreen]);

  const gestureHandlers = usePreviewGestures({
    allowDrag: false,
    allowPinch: isFullscreen,
    onMove(container, fromX, fromY, toX, toY, ratio) {
      const canvas = canvasRef.current;
      const view = pageViewRef.current;
      if (ratio !== 1 && canvas && view) {
        const nextScale = clampScale(view.scale * ratio, minimumScale);
        if (nextScale !== view.scale) {
          const before = canvas.getBoundingClientRect();
          view.scale = nextScale;
          hasPinchZoomRef.current = true;
          // Resize the existing bitmap first, then keep the pinch midpoint over the same page point.
          sizeCanvas(canvas, view.width * nextScale, view.height * nextScale);
          const after = canvas.getBoundingClientRect();
          container.scrollBy(
            after.left + (fromX - before.left) * (after.width / before.width) - toX,
            after.top + (fromY - before.top) * (after.height / before.height) - toY
          );
          return;
        }
      }
      container.scrollBy(fromX - toX, fromY - toY);
    },
    onEnd() {
      if (!hasPinchZoomRef.current) {
        return;
      }

      hasPinchZoomRef.current = false;
      const nextScale = pageViewRef.current?.scale;
      if (nextScale !== undefined && nextScale !== scale) {
        setIsFitWidth(false);
        setScale(nextScale);
      }
    },
  });

  function handlePrevPage() {
    setPageNumber((prev) => Math.max(1, prev - 1));
  }

  function handleNextPage() {
    setPageNumber((prev) => Math.min(numPages || 1, prev + 1));
  }

  function handleZoomOut() {
    setIsFitWidth(false);
    setScale((prev) => clampScale(prev - SCALE_STEP, minimumScale));
  }

  function handleZoomIn() {
    setIsFitWidth(false);
    setScale((prev) => clampScale(prev + SCALE_STEP, minimumScale));
  }

  function handleFitWidth() {
    setIsFitWidth(true);
    setFitTrigger((prev) => prev + 1);
  }

  async function handleSearchSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const trimmed = searchInput.trim();
    const runId = searchRunIdRef.current + 1;
    searchRunIdRef.current = runId;

    if (!trimmed || !pdfDoc) {
      setActiveQuery("");
      setMatchPages([]);
      setMatchIndex(-1);
      return;
    }

    setIsSearching(true);
    setActiveQuery(trimmed);

    try {
      const needle = trimmed.toLowerCase();
      const matched: number[] = [];

      for (let i = 1; i <= pdfDoc.numPages; i += 1) {
        if (searchRunIdRef.current !== runId) {
          return;
        }
        const page = await pdfDoc.getPage(i);
        const content = await page.getTextContent();
        const pageText = content.items
          .map((item) => ("str" in item ? item.str : ""))
          .join(" ")
          .toLowerCase();
        if (pageText.includes(needle)) {
          matched.push(i);
        }
      }

      if (searchRunIdRef.current !== runId) {
        return;
      }

      setMatchPages(matched);
      if (matched.length > 0) {
        setMatchIndex(0);
        setPageNumber(matched[0]);
      } else {
        setMatchIndex(-1);
      }
    } catch {
      if (searchRunIdRef.current === runId) {
        setMatchPages([]);
        setMatchIndex(-1);
      }
    } finally {
      if (searchRunIdRef.current === runId) {
        setIsSearching(false);
      }
    }
  }

  function handleMatchStep(delta: number) {
    if (matchPages.length === 0) {
      return;
    }
    const nextIdx =
      matchIndex < 0
        ? 0
        : (matchIndex + delta + matchPages.length) % matchPages.length;
    setMatchIndex(nextIdx);
    setPageNumber(matchPages[nextIdx]);
  }

  if (isLoading) {
    return (
      <div className="preview-state-card">
        <div className="preview-state-title mono">PDF 문서 로딩 중...</div>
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
    <div className="preview-pdf-root">
      <div className="preview-controls-bar" role="toolbar" aria-label="PDF 제어 도구">
        <div className="preview-control-group">
          <button
            type="button"
            className="btn btn-xs"
            onClick={handlePrevPage}
            disabled={pageNumber <= 1}
            aria-label="이전 페이지"
          >
            ◀
          </button>
          <span className="preview-page-indicator mono">
            {pageNumber} / {numPages}
          </span>
          <button
            type="button"
            className="btn btn-xs"
            onClick={handleNextPage}
            disabled={pageNumber >= numPages}
            aria-label="다음 페이지"
          >
            ▶
          </button>
        </div>

        <div className="preview-control-group">
          <button
            type="button"
            className="btn btn-xs"
            onClick={handleZoomOut}
            disabled={scale <= minimumScale}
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
            onClick={handleZoomIn}
            disabled={scale >= MAX_SCALE}
            aria-label="확대"
          >
            +
          </button>
          <button
            type="button"
            className={isFitWidth ? "btn btn-xs btn-pri" : "btn btn-xs"}
            onClick={handleFitWidth}
          >
            맞춤
          </button>
        </div>

        <form
          className="preview-search-form"
          onSubmit={handleSearchSubmit}
          aria-label="PDF 텍스트 검색"
        >
          <input
            type="search"
            className={`input preview-search-input${isFullscreen ? ` ${styles.fullscreenSearchInput}` : ""}`}
            value={searchInput}
            onChange={(event) => setSearchInput(event.target.value)}
            placeholder="본문 검색..."
            aria-label="검색어"
          />
          <button
            type="submit"
            className="btn btn-xs"
            disabled={isSearching}
          >
            {isSearching ? "검색 중" : "검색"}
          </button>
          {activeQuery ? (
            <div className="preview-search-nav">
              <span className="mono text-muted">
                {matchPages.length > 0
                  ? `${matchIndex + 1}/${matchPages.length}p`
                  : "0건"}
              </span>
              {matchPages.length > 1 ? (
                <>
                  <button
                    type="button"
                    className="btn btn-xs"
                    onClick={() => handleMatchStep(-1)}
                    aria-label="이전 검색 결과"
                  >
                    ↑
                  </button>
                  <button
                    type="button"
                    className="btn btn-xs"
                    onClick={() => handleMatchStep(1)}
                    aria-label="다음 검색 결과"
                  >
                    ↓
                  </button>
                </>
              ) : null}
            </div>
          ) : null}
        </form>
      </div>

      <div
        ref={containerRef}
        className={`preview-pdf-viewport${isFullscreen ? ` ${styles.fullscreenPdfViewport}` : ""}`}
        role="region"
        aria-label={`${fileName} PDF 보기`}
        tabIndex={0}
        {...gestureHandlers}
      >
        <div className="preview-pdf-canvas-wrap">
          <canvas
            ref={canvasRef}
            className="preview-pdf-canvas"
            aria-label={`${fileName} ${pageNumber}페이지`}
          />
          {isRendering ? (
            <div className="preview-rendering-badge mono">렌더링 중...</div>
          ) : null}
        </div>
      </div>
    </div>
  );
}
