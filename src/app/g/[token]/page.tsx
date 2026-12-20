import { eq } from "drizzle-orm";
import Link from "next/link";
import { db } from "@/db";
import { guestLinks, spaces } from "@/db/schema";
import { getCurrentUser } from "@/lib/auth";
import {
  getCurrentGuestSession,
  toGuestLinkSummary,
} from "@/lib/guest-auth";
import { getSpaceAccess } from "@/lib/spaces";
import { GuestEnterForm } from "@/components/guest-enter-form";
import { GuestSpaceView } from "@/components/guest-space-view";

export const dynamic = "force-dynamic";

function isExpiredIso(iso: string): boolean {
  return new Date(iso).getTime() <= Date.now();
}

function GuestErrorCard({
  code,
  title,
  message,
}: {
  code: string;
  title: string;
  message: string;
}) {
  return (
    <div className="app">
      <header className="topbar">
        <Link href="/login" className="brand">
          <span className="dot" aria-hidden="true" />
          <span>DockVellum</span>
          <span className="pill-amber">GUEST</span>
        </Link>
        <div className="top-right">
          <Link href="/login" className="btn btn-xs">
            로그인
          </Link>
        </div>
      </header>

      <main className="canvas-stage" aria-label="공유 링크 상태 안내">
        <div className="coord-hud">GUEST SHARE · {code}</div>
        <div className="canvas-card">
          <h1>{title}</h1>
          <p>{message}</p>
          <div className="dock-row">
            <Link href="/login" className="btn btn-pri">
              로그인 페이지로 이동
            </Link>
          </div>
        </div>
      </main>
    </div>
  );
}

export default async function GuestSharePage({
  params,
}: {
  params: Promise<{ token: string }>;
}) {
  const { token } = await params;

  const [row] = await db
    .select({
      link: guestLinks,
      spaceName: spaces.name,
    })
    .from(guestLinks)
    .innerJoin(spaces, eq(guestLinks.spaceId, spaces.id))
    .where(eq(guestLinks.token, token))
    .limit(1);

  if (!row) {
    return (
      <GuestErrorCard
        code="NOT FOUND"
        title="유효하지 않은 공유 링크입니다"
        message="요청하신 공유 링크를 찾을 수 없거나 스페이스가 삭제되었습니다. 링크를 발급한 담당자에게 다시 확인해 주세요."
      />
    );
  }

  const linkSummary = toGuestLinkSummary(row.link);

  if (linkSummary.revokedAt !== null) {
    return (
      <GuestErrorCard
        code="REVOKED"
        title="폐기된 공유 링크입니다"
        message="이 공유 링크는 소유자에 의해 즉시 폐기되어 더 이상 접근할 수 없습니다."
      />
    );
  }

  if (isExpiredIso(linkSummary.expiresAt)) {
    return (
      <GuestErrorCard
        code="EXPIRED"
        title="만료된 공유 링크입니다"
        message="이 공유 링크의 유효 기간이 만료되었습니다. 새로운 공유 링크 발급을 요청해 주세요."
      />
    );
  }

  const permissions = {
    canView: linkSummary.canView,
    canUpload: linkSummary.canUpload,
    canDownload: linkSummary.canDownload,
    canDelete: linkSummary.canDelete,
  };

  const guestSession = await getCurrentGuestSession();
  if (guestSession && guestSession.guestLinkId === linkSummary.id) {
    // Keep UI permissions consistent with getSpaceActorAccess (member access takes precedence if present)
    const currentUser = await getCurrentUser();
    const memberAccess = currentUser
      ? await getSpaceAccess(currentUser, linkSummary.spaceId)
      : null;
    const effectivePermissions = memberAccess
      ? memberAccess.permissions
      : permissions;

    return (
      <GuestSpaceView
        spaceId={linkSummary.spaceId}
        spaceName={row.spaceName}
        guestEmail={guestSession.email}
        linkExpiresAt={linkSummary.expiresAt}
        permissions={effectivePermissions}
      />
    );
  }

  return (
    <div className="app">
      <header className="topbar">
        <Link href="/login" className="brand">
          <span className="dot" aria-hidden="true" />
          <span>DockVellum</span>
          <span className="pill-amber">GUEST</span>
        </Link>
        <div className="top-right">
          <Link href="/login" className="btn btn-xs">
            조직 계정 로그인
          </Link>
        </div>
      </header>

      <main className="canvas-stage" aria-label="게스트 링크 인증">
        <div className="coord-hud">GUEST ACCESS · PASSWORD VERIFICATION</div>
        <GuestEnterForm
          token={linkSummary.token}
          spaceName={row.spaceName}
          expiresAt={linkSummary.expiresAt}
          permissions={permissions}
        />
      </main>
    </div>
  );
}
