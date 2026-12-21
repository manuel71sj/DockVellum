"use client";

import Link from "next/link";
import { useCallback, useEffect, useId, useRef, useState, type FormEvent } from "react";
import type { UserRole } from "@/db/schema";
import type { AuditLogSummary } from "@/lib/audit";
import type { FolderSummary } from "@/lib/files";
import type { SpaceRole, SpaceSummary } from "@/lib/spaces";
import {
  formatAuditTimestamp,
  getAuditActionMeta,
  getAuditActorMeta,
  SpaceAuditPanel,
} from "@/components/space-audit-panel";
import { SpaceFileExplorer } from "@/components/space-file-explorer";
import { SpaceSharePanel } from "@/components/space-share-panel";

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

type WorkbenchTab = "explorer" | "share" | "audit";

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

export function SpaceWorkbench({ user, initialSpaces }: SpaceWorkbenchProps) {
  const [spaces, setSpaces] = useState<SpaceSummary[]>(initialSpaces);
  const [selectedSpaceId, setSelectedSpaceId] = useState<string | null>(
    initialSpaces[0]?.id ?? null
  );
  const [activeTab, setActiveTab] = useState<WorkbenchTab>("explorer");
  const [isSpaceNavigationOpen, setIsSpaceNavigationOpen] = useState(false);
  const spaceNavigationId = useId();
  const spaceNavigationRef = useRef<HTMLElement>(null);
  const spaceNavigationToggleRef = useRef<HTMLButtonElement>(null);
  const [isCreateOpen, setIsCreateOpen] = useState(false);
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [isCreating, setIsCreating] = useState(false);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const [itemCounts, setItemCounts] = useState<{
    folders: number;
    files: number;
  }>({ folders: 0, files: 0 });
  const [currentFolder, setCurrentFolder] = useState<FolderSummary | null>(
    null
  );
  const [recentAuditState, setRecentAuditState] = useState<{
    spaceId: string | null;
    logs: AuditLogSummary[];
  }>({ spaceId: null, logs: [] });
  const [isLoadingRecentAudit, setIsLoadingRecentAudit] = useState(false);
  const [recentAuditError, setRecentAuditError] = useState<string | null>(null);

  const canCreate = user.role === "ADMIN" || user.canCreateSpace;
  const selectedSpace =
    spaces.find((space) => space.id === selectedSpaceId) ?? spaces[0] ?? null;
  const activeSpaceId = selectedSpace?.id ?? null;
  const recentAuditLogs =
    activeSpaceId && recentAuditState.spaceId === activeSpaceId
      ? recentAuditState.logs
      : [];
  const canManageSpace = selectedSpace
    ? selectedSpace.role === "OWNER" || user.role === "ADMIN"
    : false;
  const effectiveTab: WorkbenchTab = canManageSpace ? activeTab : "explorer";

  useEffect(() => {
    if (!activeSpaceId || !canManageSpace) {
      return;
    }

    const controller = new AbortController();
    void Promise.resolve().then(async () => {
      if (controller.signal.aborted) {
        return;
      }
      setIsLoadingRecentAudit(true);
      setRecentAuditError(null);
      try {
        const response = await fetch(
          `/api/spaces/${activeSpaceId}/audit-logs?limit=5`,
          { signal: controller.signal }
        );
        const data = (await response.json().catch(() => null)) as {
          logs?: AuditLogSummary[];
          error?: string;
        } | null;

        if (controller.signal.aborted) {
          return;
        }

        if (!response.ok || !data?.logs) {
          setRecentAuditState({ spaceId: activeSpaceId, logs: [] });
          setRecentAuditError(
            data?.error ?? "최근 감사 로그를 불러오지 못했습니다."
          );
          return;
        }

        setRecentAuditState({ spaceId: activeSpaceId, logs: data.logs });
      } catch (err) {
        if (err instanceof DOMException && err.name === "AbortError") {
          return;
        }
        setRecentAuditState({ spaceId: activeSpaceId, logs: [] });
        setRecentAuditError("최근 감사 로그를 불러오지 못했습니다.");
      } finally {
        if (!controller.signal.aborted) {
          setIsLoadingRecentAudit(false);
        }
      }
    });

    return () => {
      controller.abort();
    };
  }, [activeSpaceId, canManageSpace, effectiveTab]);

  const handleCountsChange = useCallback(
    (counts: { folders: number; files: number }) => {
      setItemCounts(counts);
    },
    []
  );

  const handleFolderChange = useCallback((folder: FolderSummary | null) => {
    setCurrentFolder(folder);
  }, []);

  useEffect(() => {
    if (isSpaceNavigationOpen) {
      spaceNavigationRef.current?.focus();
    }
  }, [isSpaceNavigationOpen]);

  function closeSpaceNavigation() {
    setIsSpaceNavigationOpen(false);
    spaceNavigationToggleRef.current?.focus();
  }

  function selectSpace(space: SpaceSummary) {
    if (activeSpaceId === space.id) {
      return;
    }
    setSelectedSpaceId(space.id);
    setItemCounts({ folders: 0, files: 0 });
    setCurrentFolder(null);
    if (space.role !== "OWNER" && user.role !== "ADMIN") {
      setActiveTab("explorer");
    }
  }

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
      setActiveTab("explorer");
      setItemCounts({ folders: 0, files: 0 });
      setCurrentFolder(null);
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
        setActiveTab("explorer");
        setItemCounts({ folders: 0, files: 0 });
        setCurrentFolder(null);
      }
    } catch {
      setError("스페이스 삭제 중 네트워크 오류가 발생했습니다.");
    } finally {
      setDeletingId(null);
    }
  }

  const selectedRoleMeta = selectedSpace
    ? getRoleMeta(selectedSpace.role)
    : null;
  const isExplorerStage =
    selectedSpace !== null &&
    (effectiveTab === "share" ||
      effectiveTab === "audit" ||
      selectedSpace.permissions.canView);

  return (
    <div className="studio">
      <aside
        id={spaceNavigationId}
        ref={spaceNavigationRef}
        tabIndex={-1}
        className="left-pane"
        data-space-navigation-open={isSpaceNavigationOpen}
        aria-label="스페이스 및 파일 패널"
        onKeyDown={(event) => {
          if (event.key === "Escape" && isSpaceNavigationOpen) {
            event.preventDefault();
            closeSpaceNavigation();
          }
        }}
      >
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

          {selectedSpace ? (
            <div className="mobile-space-picker">
              <select
                className="input"
                aria-label="스페이스 선택"
                value={selectedSpace.id}
                onChange={(event) => {
                  const space = spaces.find((item) => item.id === event.target.value);
                  if (space) selectSpace(space);
                }}
              >
                {spaces.map((space) => (
                  <option key={space.id} value={space.id}>{space.name}</option>
                ))}
              </select>
              {canManageSpace ? (
                <button
                  type="button"
                  className="btn btn-xs btn-danger"
                  disabled={deletingId !== null}
                  onClick={() => handleDeleteSpace(selectedSpace)}
                >
                  {deletingId === selectedSpace.id ? "삭제 중..." : "스페이스 삭제"}
                </button>
              ) : null}
            </div>
          ) : null}

          <div
            className={selectedSpace ? "space-list space-list-desktop" : "space-list"}
            role="list"
            aria-label="내 스페이스 목록"
          >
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
                        selectSpace(space);
                        if (isSpaceNavigationOpen) closeSpaceNavigation();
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
                {itemCounts.folders}D · {itemCounts.files}F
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
            <button
              ref={spaceNavigationToggleRef}
              type="button"
              className="btn btn-xs tablet-space-navigation-toggle"
              aria-controls={spaceNavigationId}
              aria-expanded={isSpaceNavigationOpen}
              onClick={() => {
                if (isSpaceNavigationOpen) closeSpaceNavigation();
                else setIsSpaceNavigationOpen(true);
              }}
            >
              스페이스 탐색
            </button>
            {selectedSpace && selectedRoleMeta ? (
              <>
                <span className="wb-space-name">{selectedSpace.name}</span>
                <span className={selectedRoleMeta.className}>
                  {selectedRoleMeta.label}
                </span>
                {effectiveTab === "explorer" ? (
                  <span className="ver">
                    /{currentFolder ? currentFolder.path : ""}
                  </span>
                ) : effectiveTab === "share" ? (
                  <span className="ver">ACCESS CONTROL</span>
                ) : (
                  <span className="ver">AUDIT LOG</span>
                )}
              </>
            ) : (
              <>
                <span>도면 워크벤치</span>
                <span className="ver">VERSION B · SLATE STUDIO</span>
              </>
            )}
          </div>

          <div className="top-right">
            {selectedSpace && canManageSpace ? (
              <div className="wb-tabs" role="tablist" aria-label="워크벤치 탭">
                <button
                  type="button"
                  role="tab"
                  aria-selected={effectiveTab === "explorer"}
                  className={
                    effectiveTab === "explorer"
                      ? "wb-tab wb-tab-active"
                      : "wb-tab"
                  }
                  onClick={() => setActiveTab("explorer")}
                >
                  파일 탐색기
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={effectiveTab === "share"}
                  className={
                    effectiveTab === "share" ? "wb-tab wb-tab-active" : "wb-tab"
                  }
                  onClick={() => setActiveTab("share")}
                >
                  초대·권한
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={effectiveTab === "audit"}
                  className={
                    effectiveTab === "audit" ? "wb-tab wb-tab-active" : "wb-tab"
                  }
                  onClick={() => setActiveTab("audit")}
                >
                  감사 로그
                </button>
              </div>
            ) : null}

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
            isExplorerStage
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
                    ? "스페이스 패널의 + 새 스페이스 버튼으로 새 도면 스페이스를 생성해 작업을 시작하세요."
                    : "현재 접근 가능한 스페이스가 없습니다. 스페이스에 초대되면 목록에 자동으로 표시됩니다."}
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
          ) : effectiveTab === "share" ? (
            <SpaceSharePanel
              key={selectedSpace.id}
              spaceId={selectedSpace.id}
              spaceName={selectedSpace.name}
            />
          ) : effectiveTab === "audit" ? (
            <SpaceAuditPanel
              key={selectedSpace.id}
              spaceId={selectedSpace.id}
              spaceName={selectedSpace.name}
            />
          ) : (
            <SpaceFileExplorer
              key={selectedSpace.id}
              spaceId={selectedSpace.id}
              spaceName={selectedSpace.name}
              permissions={selectedSpace.permissions}
              onCountsChange={handleCountsChange}
              onFolderChange={handleFolderChange}
            />
          )}
        </section>

        <footer
          className="status-dock"
          aria-label={
            selectedSpace && canManageSpace
              ? "최근 감사 로그 도크"
              : "시스템 상태 도크"
          }
        >
          {selectedSpace && canManageSpace ? (
            <>
              <div className="dock-head">
                <span className="sec-label">
                  감사 스트림 · {selectedSpace.name} (최근 5건)
                </span>
                <button
                  type="button"
                  className="btn btn-xs"
                  onClick={() => setActiveTab("audit")}
                >
                  전체 보기
                </button>
              </div>
              {recentAuditError ? (
                <div className="dock-row text-muted">{recentAuditError}</div>
              ) : isLoadingRecentAudit && recentAuditLogs.length === 0 ? (
                <div className="dock-row text-muted">
                  최근 감사 로그를 불러오는 중...
                </div>
              ) : recentAuditLogs.length === 0 ? (
                <div className="dock-row text-muted">
                  기록된 감사 로그가 없습니다.
                </div>
              ) : (
                <ul className="audit-stream-list" aria-label="최근 감사 로그">
                  {recentAuditLogs.map((log) => {
                    const actionMeta = getAuditActionMeta(log.action);
                    const actorMeta = getAuditActorMeta(log.actorType);
                    return (
                      <li key={log.id} className="audit-stream-item">
                        <span className="mono text-muted audit-stream-time">
                          {formatAuditTimestamp(log.createdAt)}
                        </span>
                        <span className={`audit-stream-type ${actorMeta.className}`}>
                          {actorMeta.label}
                        </span>
                        <span className={actionMeta.className}>
                          {actionMeta.label}
                        </span>
                        <span
                          className="mono audit-stream-actor"
                          title={log.actorEmail}
                        >
                          {log.actorEmail}
                        </span>
                        <span
                          className="mono audit-stream-path"
                          title={log.targetPath}
                        >
                          {log.targetPath}
                        </span>
                      </li>
                    );
                  })}
                </ul>
              )}
            </>
          ) : (
            <>
              <div className="dock-head">
                <span className="sec-label">인프라 및 헬스체크</span>
                <span className="mono text-muted">
                  POSTGRESQL 16 · MINIO S3
                </span>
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
            </>
          )}
        </footer>
      </main>
    </div>
  );
}
