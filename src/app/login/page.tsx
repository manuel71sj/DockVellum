import { redirect } from "next/navigation";
import { LoginForm } from "@/components/login-form";
import { Topbar } from "@/components/topbar";
import { getCurrentUser } from "@/lib/auth";

export const dynamic = "force-dynamic";

export default async function LoginPage() {
  const user = await getCurrentUser();
  if (user) {
    redirect("/");
  }

  return (
    <div className="app">
      <Topbar user={null} />

      <main className="canvas-stage" aria-label="로그인">
        <div className="coord-hud">AUTH · SESSION COOKIE</div>
        <div className="canvas-card">
          <h1>DockVellum 로그인</h1>
          <p>발급된 조직 계정으로 로그인하여 도면 워크벤치를 이용하세요.</p>
          <LoginForm />
          <p className="auth-note">
            계정은 시스템 관리자가 발급합니다. 계정이 없거나 비밀번호를 잊은
            경우 관리자에게 문의하세요.
          </p>
        </div>
      </main>
    </div>
  );
}
