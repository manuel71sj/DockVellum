import Link from "next/link";
import type { AuthUser } from "@/lib/auth";
import { LogoutButton } from "./logout-button";

interface TopbarProps {
  user: AuthUser | null;
}

export function Topbar({ user }: TopbarProps) {
  return (
    <header className="topbar">
      <Link href="/" className="brand">
        <span className="dot" aria-hidden="true" />
        <span>DockVellum</span>
        <span className="ver">PRECISION SLATE STUDIO</span>
      </Link>

      <div className="top-right">
        {user ? (
          <>
            <span className="top-user-name">{user.name}</span>
            <span
              className={user.role === "ADMIN" ? "pill-amber" : "pill-neutral"}
            >
              {user.role}
            </span>
            {user.role === "ADMIN" ? (
              <Link href="/admin/users" className="pill-primary">
                사용자 권한 관리
              </Link>
            ) : null}
            <LogoutButton />
          </>
        ) : (
          <Link href="/login" className="pill-primary">
            로그인
          </Link>
        )}
      </div>
    </header>
  );
}
