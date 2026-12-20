"use client";

import type { PDFDocumentProxy } from "pdfjs-dist";
import { useEffect, useRef, useState, type FormEvent } from "react";

interface PdfCanvasViewerProps {
  url: string;
  fileName: string;
}

const MIN_SCALE = 0.5;
const MAX_SCALE = 3.0;
const SCALE_STEP = 0.25;

function clampScale(value: number): number {
  return Math.min(MAX_SCALE, Math.max(MIN_SCALE, Math.round(value * 100) / 100));
}

function isCancelledRenderError(error: unknown): boolean {
  if (typeof error !== "object" || error === null) {
    return false;
  }
  const name = (error as { name?: string }).name;
  return name === "RenderingCancelledException" || name === "AbortException";
}

export function PdfCanvasViewer({ url, fileName }: PdfCanvasViewerProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  const [pdfDoc, setPdfDoc] = useState<PDFDocumentProxy | null>(null);
  const [numPages, setNumPages] = useState(0);
  const [pageNumber, setPageNumber] = useState(1);
  const [scale, setScale] = useState(1);
  const [isFitWidth, setIsFitWidth] = useState(true);
  const [fitTrigger, setFitTrigger] = useState(0);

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
        let effectiveScale = scale;

        if (isFitWidth && containerRef.current) {
          const availableWidth = Math.max(
            240,
            containerRef.current.clientWidth - 32
          );
          effectiveScale = clampScale(availableWidth / baseViewport.width);
          if (Math.abs(effectiveScale - scale) > 0.01) {
            setScale(effectiveScale);
            setIsRendering(false);
            return;
          }
        }

        const viewport = page.getViewport({ scale: effectiveScale });
        const dpr = Math.min(window.devicePixelRatio || 1, 2);

        canvas.width = Math.max(1, Math.floor(viewport.width * dpr));
        canvas.height = Math.max(1, Math.floor(viewport.height * dpr));
        canvas.style.width = `${Math.floor(viewport.width)}px`;
        canvas.style.height = `${Math.floor(viewport.height)}px`;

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
  }, [pdfDoc, pageNumber, scale, isFitWidth, fitTrigger]);

  function handlePrevPage() {
    setPageNumber((prev) => Math.max(1, prev - 1));
  }

  function handleNextPage() {
    setPageNumber((prev) => Math.min(numPages || 1, prev + 1));
  }

  function handleZoomOut() {
    setIsFitWidth(false);
    setScale((prev) => clampScale(prev - SCALE_STEP));
  }

  function handleZoomIn() {
    setIsFitWidth(false);
    setScale((prev) => clampScale(prev + SCALE_STEP));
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
            disabled={scale <= MIN_SCALE}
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
            className="input preview-search-input"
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

      <div ref={containerRef} className="preview-pdf-viewport">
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
