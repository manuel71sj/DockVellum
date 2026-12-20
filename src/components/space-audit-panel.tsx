"use client";

import { useCallback, useEffect, useState, type FormEvent } from "react";
import type { AuditAction, AuditActorType } from "@/db/schema";
import type { AuditLogSummary } from "@/lib/audit";

interface SpaceAuditPanelProps {
  spaceId: string;
  spaceName: string;
}

export function getAuditActionMeta(action: AuditAction): {
  label: string;
  className: string;
} {
  switch (action) {
    case "PREVIEW":
      return { label: "미리보기", className: "pill-ok" };
    case "DOWNLOAD_FILE":
      return { label: "파일 다운로드", className: "pill-primary" };
    case "DOWNLOAD_ZIP":
      return { label: "ZIP 다운로드", className: "pill-primary" };
    case "UPLOAD":
      return { label: "업로드", className: "pill-ok" };
    case "DELETE":
      return { label: "삭제", className: "pill-danger" };
    case "GUEST_ENTER":
      return { label: "게스트 입장", className: "pill-amber" };
  }
}

export function getAuditActorMeta(actorType: AuditActorType): {
  label: string;
  className: string;
} {
  return actorType === "GUEST"
    ? { label: "게스트", className: "pill-amber" }
    : { label: "회원", className: "pill-neutral" };
}

export function formatAuditTimestamp(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) {
    return iso;
  }
  return date.toLocaleString("ko-KR", {
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hour12: false,
  });
}

export function SpaceAuditPanel({ spaceId, spaceName }: SpaceAuditPanelProps) {
  const [days, setDays] = useState<string>("");
  const [action, setAction] = useState<string>("");
  const [actorType, setActorType] = useState<string>("");
  const [searchInput, setSearchInput] = useState<string>("");
  const [appliedQuery, setAppliedQuery] = useState<string>("");
  const [reloadTick, setReloadTick] = useState<number>(0);

  const [logs, setLogs] = useState<AuditLogSummary[]>([]);
  const [isLoading, setIsLoading] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);

  const loadLogs = useCallback(
    async (
      filters: {
        days: string;
        action: string;
        actorType: string;
        q: string;
      },
      signal?: AbortSignal
    ) => {
      setIsLoading(true);
      setError(null);
      try {
        const params = new URLSearchParams();
        if (filters.days) {
          params.set("days", filters.days);
        }
        if (filters.action) {
          params.set("action", filters.action);
        }
        if (filters.actorType) {
          params.set("actorType", filters.actorType);
        }
        if (filters.q.trim()) {
          params.set("q", filters.q.trim());
        }
        params.set("limit", "100");

        const qs = params.toString();
        const response = await fetch(
          `/api/spaces/${spaceId}/audit-logs${qs ? `?${qs}` : ""}`,
          { signal }
        );
        const data = (await response.json().catch(() => null)) as {
          logs?: AuditLogSummary[];
          error?: string;
        } | null;

        if (signal?.aborted) {
          return;
        }

        if (!response.ok || !data?.logs) {
          setLogs([]);
          setError(data?.error ?? "감사 로그를 불러오지 못했습니다.");
          return;
        }

        setLogs(data.logs);
      } catch (err) {
        if (err instanceof DOMException && err.name === "AbortError") {
          return;
        }
        setLogs([]);
        setError("감사 로그를 불러오는 중 네트워크 오류가 발생했습니다.");
      } finally {
        if (!signal?.aborted) {
          setIsLoading(false);
        }
      }
    },
    [spaceId]
  );

  useEffect(() => {
    const controller = new AbortController();
    void Promise.resolve().then(() => {
      if (controller.signal.aborted) {
        return;
      }
      return loadLogs(
        { days, action, actorType, q: appliedQuery },
        controller.signal
      );
    });

    return () => {
      controller.abort();
    };
  }, [action, actorType, appliedQuery, days, loadLogs, reloadTick]);

  function handleSearchSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const trimmed = searchInput.trim();
    if (trimmed === appliedQuery) {
      setReloadTick((prev) => prev + 1);
    } else {
      setAppliedQuery(trimmed);
    }
  }

  return (
    <div className="audit-shell" aria-label="스페이스 감사 로그">
      <div className="share-header">
        <div>
          <h2 className="share-title">{spaceName} · 감사 로그</h2>
          <p className="share-desc">
            미리보기·다운로드·업로드·삭제 및 게스트 입장 이력을 조회합니다.
          </p>
        </div>
        <div className="top-right">
          <span className="mono text-muted">총 {logs.length}건</span>
          <button
            type="button"
            className="btn btn-xs"
            onClick={() => setReloadTick((prev) => prev + 1)}
            disabled={isLoading}
          >
            {isLoading ? "불러오는 중..." : "새로고침"}
          </button>
        </div>
      </div>

      <form
        className="audit-filters"
        onSubmit={handleSearchSubmit}
        aria-label="감사 로그 필터"
      >
        <select
          className="input audit-select"
          aria-label="기간 필터"
          value={days}
          onChange={(event) => setDays(event.target.value)}
        >
          <option value="">기간: 전체</option>
          <option value="1">최근 1일</option>
          <option value="7">최근 7일</option>
          <option value="30">최근 30일</option>
          <option value="90">최근 90일</option>
        </select>

        <select
          className="input audit-select"
          aria-label="행위 필터"
          value={action}
          onChange={(event) => setAction(event.target.value)}
        >
          <option value="">행위: 전체</option>
          <option value="PREVIEW">미리보기</option>
          <option value="DOWNLOAD_FILE">파일 다운로드</option>
          <option value="DOWNLOAD_ZIP">ZIP 다운로드</option>
          <option value="UPLOAD">업로드</option>
          <option value="DELETE">삭제</option>
          <option value="GUEST_ENTER">게스트 입장</option>
        </select>

        <select
          className="input audit-select"
          aria-label="구분 필터"
          value={actorType}
          onChange={(event) => setActorType(event.target.value)}
        >
          <option value="">구분: 전체</option>
          <option value="MEMBER">회원</option>
          <option value="GUEST">게스트</option>
        </select>

        <div className="audit-search-group">
          <input
            type="search"
            className="input"
            aria-label="이메일 또는 파일명 검색"
            placeholder="이메일 또는 대상 경로 검색"
            value={searchInput}
            onChange={(event) => setSearchInput(event.target.value)}
          />
          <button
            type="submit"
            className="btn btn-xs btn-pri"
            disabled={isLoading}
          >
            검색
          </button>
        </div>
      </form>

      {error ? (
        <div className="alert-error" role="alert">
          {error}
        </div>
      ) : null}

      <div className="audit-table" role="table" aria-label="감사 로그 목록">
        <div className="audit-row audit-row-head" role="row">
          <span role="columnheader">시각</span>
          <span role="columnheader">행위</span>
          <span role="columnheader">구분</span>
          <span role="columnheader">행위자</span>
          <span role="columnheader">대상 경로</span>
          <span role="columnheader">IP</span>
        </div>

        {isLoading && logs.length === 0 ? (
          <div className="audit-empty">감사 로그를 불러오는 중입니다...</div>
        ) : logs.length === 0 ? (
          <div className="audit-empty">조건에 맞는 감사 로그가 없습니다.</div>
        ) : (
          logs.map((log) => {
            const actionMeta = getAuditActionMeta(log.action);
            const actorMeta = getAuditActorMeta(log.actorType);

            return (
              <div key={log.id} className="audit-row" role="row">
                <span className="audit-cell mono text-muted" role="cell">
                  <span className="audit-mobile-label">시각</span>
                  <span>{formatAuditTimestamp(log.createdAt)}</span>
                </span>
                <span className="audit-cell" role="cell">
                  <span className="audit-mobile-label">행위</span>
                  <span className={actionMeta.className}>
                    {actionMeta.label}
                  </span>
                </span>
                <span className="audit-cell" role="cell">
                  <span className="audit-mobile-label">구분</span>
                  <span className={actorMeta.className}>{actorMeta.label}</span>
                </span>
                <span
                  className="audit-cell audit-ellipsis mono"
                  role="cell"
                  title={log.actorEmail}
                >
                  <span className="audit-mobile-label">행위자</span>
                  <span className="audit-ellipsis-text">{log.actorEmail}</span>
                </span>
                <span
                  className="audit-cell audit-ellipsis mono"
                  role="cell"
                  title={log.targetPath}
                >
                  <span className="audit-mobile-label">대상 경로</span>
                  <span className="audit-ellipsis-text">{log.targetPath}</span>
                </span>
                <span
                  className="audit-cell mono text-muted"
                  role="cell"
                  title={log.ipAddress ?? "-"}
                >
                  <span className="audit-mobile-label">IP</span>
                  <span>{log.ipAddress ?? "-"}</span>
                </span>
              </div>
            );
          })
        )}
      </div>
    </div>
  );
}
