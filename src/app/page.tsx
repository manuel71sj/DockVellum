export default function HomePage() {
  return (
    <div className="app">
      <header className="topbar">
        <div className="brand">
          <span className="dot" aria-hidden="true" />
          <span>DockVellum</span>
          <span className="ver">PRECISION SLATE STUDIO</span>
        </div>
        <div className="top-right">
          <span className="pill-amber">PHASE 1 · SETUP</span>
          <a href="/api/health" className="pill-primary">
            /api/health
          </a>
        </div>
      </header>

      <div className="studio">
        <aside className="left-pane" aria-label="스페이스 및 파일 패널">
          <div className="pane-section">
            <div className="sec-head">
              <span className="sec-label">스페이스</span>
              <span className="mono text-muted">0</span>
            </div>
            <div className="mono text-muted">초기 구성 단계</div>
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
            <span className="mono text-muted">OKLCH DESIGN TOKENS READY</span>
          </div>

          <section className="canvas-stage" aria-label="도면 캔버스">
            <div className="coord-hud">
              GRID: 20px · THEME: PRECISION SLATE STUDIO
            </div>
            <div className="canvas-card">
              <h1>DockVellum 초기 프로젝트 구성 완료</h1>
              <p>
                Next.js App Router, PostgreSQL + Drizzle ORM, MinIO(S3 호환),
                Version B Precision Slate Studio 디자인 토큰이 준비되었습니다.
              </p>
              <div className="dock-row">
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
