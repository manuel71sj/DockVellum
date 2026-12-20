"use client";

import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";
import type { SpacePermissions } from "@/lib/spaces";

interface GuestEnterFormProps {
  token: string;
  spaceName: string;
  expiresAt: string;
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

export function GuestEnterForm({
  token,
  spaceName,
  expiresAt,
  permissions,
}: GuestEnterFormProps) {
  const router = useRouter();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);
    setIsSubmitting(true);

    try {
      const response = await fetch(
        `/api/guest/${encodeURIComponent(token)}/enter`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            email: email.trim(),
            password,
          }),
        }
      );

      const data = (await response.json().catch(() => null)) as {
        error?: string;
      } | null;

      if (!response.ok) {
        setError(data?.error ?? "게스트 입장에 실패했습니다.");
        if (response.status === 403 || response.status === 404) {
          router.refresh();
        }
        return;
      }

      router.refresh();
    } catch {
      setError("입장 처리 중 네트워크 오류가 발생했습니다.");
    } finally {
      setIsSubmitting(false);
    }
  }

  return (
    <div className="canvas-card guest-entry-card">
      <div className="space-card-head">
        <h1>{spaceName}</h1>
        <span className="pill-amber">GUEST SHARE</span>
      </div>
      <p>
        공유 링크로 접근하려면 이메일과 공유 비밀번호를 입력해 주세요.
      </p>

      <div className="guest-meta-row">
        <span className="mono text-muted">
          만료: {formatDateTime(expiresAt)}
        </span>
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

      {error ? (
        <div className="alert-error" role="alert">
          {error}
        </div>
      ) : null}

      <form className="auth-form" onSubmit={handleSubmit}>
        <div className="field">
          <label htmlFor="guest-email">이메일</label>
          <input
            id="guest-email"
            name="email"
            type="email"
            className="input"
            value={email}
            onChange={(event) => setEmail(event.target.value)}
            placeholder="guest@partner.com"
            autoComplete="email"
            autoCapitalize="none"
            spellCheck={false}
            enterKeyHint="next"
            required
            disabled={isSubmitting}
          />
        </div>

        <div className="field">
          <label htmlFor="guest-password">공유 비밀번호</label>
          <input
            id="guest-password"
            name="password"
            type="password"
            className="input"
            value={password}
            onChange={(event) => setPassword(event.target.value)}
            placeholder="공유받은 비밀번호 입력"
            autoComplete="current-password"
            enterKeyHint="go"
            required
            disabled={isSubmitting}
          />
        </div>

        <button
          type="submit"
          className="btn btn-pri"
          disabled={isSubmitting}
        >
          {isSubmitting ? "확인 중..." : "스페이스 입장"}
        </button>
      </form>
    </div>
  );
}
