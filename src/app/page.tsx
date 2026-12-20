import Link from "next/link";
import { SpaceWorkbench } from "@/components/space-workbench";
import { Topbar } from "@/components/topbar";
import { getCurrentUser } from "@/lib/auth";
import { listSpacesForUser } from "@/lib/spaces";

export const dynamic = "force-dynamic";

export default async function HomePage() {
  const user = await getCurrentUser();

  if (user) {
    const initialSpaces = await listSpacesForUser(user);

    return (
      <div className="app">
        <Topbar user={user} />
        <SpaceWorkbench
          user={{
            id: user.id,
            name: user.name,
            email: user.email,
            role: user.role,
            canCreateSpace: user.canCreateSpace,
          }}
          initialSpaces={initialSpaces}
        />
      </div>
    );
  }

  return (
    <div className="app">
      <Topbar user={null} />

      <div className="studio">
        <aside className="left-pane" aria-label="스페이스 및 파일 패널">
          <div className="pane-section">
            <div className="sec-head">
              <span className="sec-label">계정 세션</span>
              <span className="pill-neutral">GUEST</span>
            </div>

            <div className="auth-form">
              <div className="text-muted">
                로그인 후 스페이스와 도면 파일을 확인할 수 있습니다.
              </div>
              <Link href="/login" className="btn btn-pri">
                로그인
              </Link>
            </div>
          </div>

          <div className="pane-section">
            <div className="sec-head">
              <span className="sec-label">스페이스 생성·삭제</span>
              <span className="pill-neutral">로그인 필요</span>
            </div>
            <div className="mono text-muted">미인증 상태</div>
          </div>

          <div className="pane-empty">
            <div className="pane-empty-title">파일 목록 영역</div>
            <div>
              후속 이슈에서 스페이스 관리, 파일 트리, 업로드 및 선택 다운로드
              기능이 연결됩니다.
            </div>
          </div>
        </aside>

        <main className="workbench">
          <div className="wb-bar">
            <div className="wb-file">
              <span>도면 워크벤치</span>
              <span className="ver">VERSION B · SLATE STUDIO</span>
            </div>
            <span className="mono text-muted">AUTH REQUIRED</span>
          </div>

          <section className="canvas-stage" aria-label="도면 캔버스">
            <div className="coord-hud">
              GRID: 20px · THEME: PRECISION SLATE STUDIO
            </div>

            <div className="canvas-card">
              <h1>로그인이 필요합니다</h1>
              <p>
                DockVellum은 조직 내부 도면·문서 공유 워크벤치입니다. 시스템
                관리자가 발급한 계정으로 로그인해 주세요.
              </p>
              <div className="dock-row">
                <Link href="/login" className="btn btn-pri">
                  로그인 페이지로 이동
                </Link>
                <a href="/api/health" className="pill-primary">
                  GET /api/health 상태 확인
                </a>
              </div>
            </div>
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
    </div>
  );
}
