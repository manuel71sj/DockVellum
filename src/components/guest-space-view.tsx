"use client";

import { useRouter } from "next/navigation";
import { useCallback, useState } from "react";
import type { FolderSummary } from "@/lib/files";
import type { SpacePermissions } from "@/lib/spaces";
import { SpaceFileExplorer } from "@/components/space-file-explorer";

interface GuestSpaceViewProps {
  spaceId: string;
  spaceName: string;
  guestEmail: string;
  linkExpiresAt: string;
  permissions: SpacePermissions;
}

function formatDateTime(iso: string): string {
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
  });
}

export function GuestSpaceView({
  spaceId,
  spaceName,
  guestEmail,
  linkExpiresAt,
  permissions,
}: GuestSpaceViewProps) {
  const router = useRouter();
  const [currentFolder, setCurrentFolder] = useState<FolderSummary | null>(
    null
  );
  const [isLoggingOut, setIsLoggingOut] = useState(false);

  const handleAuthExpired = useCallback(() => {
    router.refresh();
  }, [router]);

  async function handleLogout() {
    if (isLoggingOut) {
      return;
    }
    setIsLoggingOut(true);
    try {
      await fetch("/api/guest/logout", { method: "POST" });
    } finally {
      router.refresh();
      setIsLoggingOut(false);
    }
  }

  return (
    <div className="guest-shell">
      <header className="topbar">
        <div className="brand">
          <span className="dot" aria-hidden="true" />
          <span>DockVellum</span>
          <span className="pill-amber">GUEST</span>
          <span className="wb-space-name">{spaceName}</span>
          <span className="ver">
            /{currentFolder ? currentFolder.path : ""}
          </span>
        </div>

        <div className="top-right">
          <span className="mono text-muted">{guestEmail}</span>
          <span className="ver">만료 {formatDateTime(linkExpiresAt)}</span>
          <button
            type="button"
            className="btn btn-xs"
            onClick={handleLogout}
            disabled={isLoggingOut}
          >
            {isLoggingOut ? "종료 중..." : "게스트 로그아웃"}
          </button>
        </div>
      </header>

      <div className="guest-perm-bar">
        <span className="sec-label">부여된 권한</span>
        <div className="space-perm-grid">
          <span className={permissions.canView ? "pill-ok" : "pill-neutral"}>
            조회 {permissions.canView ? "허용" : "불가"}
          </span>
          <span className={permissions.canUpload ? "pill-ok" : "pill-neutral"}>
            업로드 {permissions.canUpload ? "허용" : "불가"}
          </span>
          <span
            className={permissions.canDownload ? "pill-ok" : "pill-neutral"}
          >
            다운로드 {permissions.canDownload ? "허용" : "불가"}
          </span>
          <span className={permissions.canDelete ? "pill-ok" : "pill-neutral"}>
            삭제 {permissions.canDelete ? "허용" : "불가"}
          </span>
        </div>
      </div>

      <main
        className={
          permissions.canView
            ? "canvas-stage canvas-stage-explorer"
            : "canvas-stage"
        }
        aria-label="게스트 스페이스 파일 탐색기"
      >
        <SpaceFileExplorer
          spaceId={spaceId}
          spaceName={spaceName}
          permissions={permissions}
          onAuthExpired={handleAuthExpired}
          onFolderChange={setCurrentFolder}
        />
      </main>
    </div>
  );
}
