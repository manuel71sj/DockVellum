"use client";

import Link from "next/link";
import { useState, type FormEvent } from "react";
import type { UserRole } from "@/db/schema";

export interface AdminUserItem {
  id: string;
  email: string;
  name: string;
  role: UserRole;
  canCreateSpace: boolean;
}

interface AdminUsersClientProps {
  initialUsers: AdminUserItem[];
}

export function AdminUsersClient({ initialUsers }: AdminUsersClientProps) {
  const [users, setUsers] = useState<AdminUserItem[]>(initialUsers);
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [canCreateSpace, setCanCreateSpace] = useState(false);

  const [creating, setCreating] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [formInfo, setFormInfo] = useState<string | null>(null);

  const [pendingUserId, setPendingUserId] = useState<string | null>(null);
  const [listError, setListError] = useState<string | null>(null);

  async function handleCreateUser(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (creating) {
      return;
    }

    setFormError(null);
    setFormInfo(null);
    setCreating(true);

    try {
      const response = await fetch("/api/admin/users", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          name,
          email,
          password,
          canCreateSpace,
        }),
      });

      const data = (await response.json().catch(() => null)) as {
        user?: AdminUserItem;
        error?: string;
      } | null;

      if (!response.ok || !data?.user) {
        setFormError(data?.error ?? "사용자 생성에 실패했습니다.");
        return;
      }

      const created: AdminUserItem = {
        id: data.user.id,
        email: data.user.email,
        name: data.user.name,
        role: data.user.role,
        canCreateSpace: data.user.canCreateSpace,
      };

      setUsers((prev) => [...prev, created]);
      setName("");
      setEmail("");
      setPassword("");
      setCanCreateSpace(false);
      setFormInfo(`${created.name} (${created.email}) 계정이 생성되었습니다.`);
    } catch {
      setFormError("네트워크 오류가 발생했습니다. 잠시 후 다시 시도해 주세요.");
    } finally {
      setCreating(false);
    }
  }

  async function handleTogglePermission(target: AdminUserItem) {
    if (pendingUserId !== null || target.role === "ADMIN") {
      return;
    }

    setListError(null);
    setPendingUserId(target.id);

    try {
      const response = await fetch(`/api/admin/users/${target.id}`, {
        method: "PATCH",
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          canCreateSpace: !target.canCreateSpace,
        }),
      });

      const data = (await response.json().catch(() => null)) as {
        user?: AdminUserItem;
        error?: string;
      } | null;

      if (!response.ok || !data?.user) {
        setListError(data?.error ?? "권한 변경에 실패했습니다.");
        return;
      }

      const updated: AdminUserItem = {
        id: data.user.id,
        email: data.user.email,
        name: data.user.name,
        role: data.user.role,
        canCreateSpace: data.user.canCreateSpace,
      };

      setUsers((prev) =>
        prev.map((item) => (item.id === updated.id ? updated : item))
      );
    } catch {
      setListError("네트워크 오류가 발생했습니다. 잠시 후 다시 시도해 주세요.");
    } finally {
      setPendingUserId(null);
    }
  }

  return (
    <main className="admin-shell" aria-label="관리자 사용자 권한 관리">
      <div className="admin-inner">
        <section className="admin-panel">
          <div className="admin-head">
            <div className="admin-title-group">
              <h1>시스템 관리자 · 조직 사용자 권한</h1>
              <span className="pill-amber">Admin</span>
            </div>
            <Link href="/" className="btn btn-xs">
              워크벤치로 돌아가기
            </Link>
          </div>
        </section>

        <section className="admin-panel" aria-label="새 일반 사용자 생성">
          <h2>새 일반 사용자 생성</h2>

          {formError ? (
            <div className="alert-error" role="alert">
              {formError}
            </div>
          ) : null}
          {formInfo ? (
            <div className="alert-info" role="status">
              {formInfo}
            </div>
          ) : null}

          <form className="auth-form" onSubmit={handleCreateUser}>
            <div className="admin-form-grid">
              <div className="field">
                <label htmlFor="new-user-name">이름</label>
                <input
                  id="new-user-name"
                  name="name"
                  type="text"
                  className="input"
                  placeholder="홍길동"
                  value={name}
                  onChange={(event) => setName(event.target.value)}
                  required
                  disabled={creating}
                />
              </div>

              <div className="field">
                <label htmlFor="new-user-email">이메일</label>
                <input
                  id="new-user-email"
                  name="email"
                  type="email"
                  className="input"
                  placeholder="member@dockvellum.local"
                  value={email}
                  onChange={(event) => setEmail(event.target.value)}
                  required
                  disabled={creating}
                />
              </div>

              <div className="field">
                <label htmlFor="new-user-password">초기 비밀번호 (8자 이상)</label>
                <input
                  id="new-user-password"
                  name="password"
                  type="password"
                  className="input"
                  placeholder="8자 이상 입력"
                  minLength={8}
                  value={password}
                  onChange={(event) => setPassword(event.target.value)}
                  required
                  disabled={creating}
                />
              </div>
            </div>

            <div className="admin-form-actions">
              <label className="checkbox-row">
                <input
                  type="checkbox"
                  checked={canCreateSpace}
                  onChange={(event) => setCanCreateSpace(event.target.checked)}
                  disabled={creating}
                />
                <span>스페이스 생성·삭제 허용</span>
              </label>

              <button
                type="submit"
                className="btn btn-pri"
                disabled={creating}
              >
                {creating ? "생성 중..." : "사용자 생성"}
              </button>
            </div>
          </form>
        </section>

        <section className="admin-panel" aria-label="조직 사용자 목록">
          <div className="admin-head">
            <h2>사용자 목록</h2>
            <span className="mono text-muted">총 {users.length}명</span>
          </div>

          {listError ? (
            <div className="alert-error" role="alert">
              {listError}
            </div>
          ) : null}

          <div className="user-table" role="table" aria-label="사용자 권한 표">
            <div className="user-row user-row-head" role="row">
              <span role="columnheader">사용자</span>
              <span role="columnheader">역할</span>
              <span role="columnheader">스페이스 생성·삭제</span>
            </div>

            {users.map((item) => {
              const isAdmin = item.role === "ADMIN";
              const isPending = pendingUserId === item.id;

              return (
                <div key={item.id} className="user-row" role="row">
                  <div className="user-meta" role="cell">
                    <span className="user-name">{item.name}</span>
                    <span className="user-email mono">{item.email}</span>
                  </div>

                  <div role="cell">
                    <span className={isAdmin ? "pill-amber" : "pill-neutral"}>
                      {item.role}
                    </span>
                  </div>

                  <div className="perm-cell" role="cell">
                    {isAdmin ? (
                      <span className="pill-ok">기본 허용</span>
                    ) : (
                      <>
                        <span
                          className={
                            item.canCreateSpace ? "pill-ok" : "pill-neutral"
                          }
                        >
                          {item.canCreateSpace ? "허용" : "미허용"}
                        </span>
                        <button
                          type="button"
                          className={
                            item.canCreateSpace
                              ? "btn btn-xs btn-danger"
                              : "btn btn-xs"
                          }
                          onClick={() => handleTogglePermission(item)}
                          disabled={pendingUserId !== null}
                        >
                          {isPending
                            ? "처리 중..."
                            : item.canCreateSpace
                              ? "회수"
                              : "허용"}
                        </button>
                      </>
                    )}
                  </div>
                </div>
              );
            })}
          </div>

          <p className="admin-footnote">
            ※ 스페이스 생성 권한이 없는 사용자는 새 스페이스 버튼이
            비표시됩니다.
          </p>
        </section>
      </div>
    </main>
  );
}
