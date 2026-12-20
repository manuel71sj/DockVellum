"use client";

import { useCallback, useEffect, useState, type FormEvent } from "react";
import type { UserRole } from "@/db/schema";
import type { GuestLinkSummary } from "@/lib/guest-auth";
import type { SpacePermissions } from "@/lib/spaces";

interface SpaceSharePanelProps {
  spaceId: string;
  spaceName: string;
}

interface MemberItem {
  userId: string;
  name: string;
  email: string;
  role: UserRole;
  canView: boolean;
  canUpload: boolean;
  canDownload: boolean;
  canDelete: boolean;
  createdAt: string;
}

interface CandidateUser {
  id: string;
  name: string;
  email: string;
}

type ShareSubTab = "members" | "guestLinks";

function formatDateInput(daysFromNow: number): string {
  const date = new Date(Date.now() + daysFromNow * 24 * 60 * 60 * 1000);
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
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

function getGuestLinkStatus(link: GuestLinkSummary): {
  status: "ACTIVE" | "EXPIRED" | "REVOKED";
  label: string;
  className: string;
} {
  if (link.revokedAt !== null) {
    return { status: "REVOKED", label: "폐기됨", className: "pill-danger" };
  }
  if (new Date(link.expiresAt).getTime() <= Date.now()) {
    return { status: "EXPIRED", label: "만료", className: "pill-neutral" };
  }
  return { status: "ACTIVE", label: "활성", className: "pill-ok" };
}

export function SpaceSharePanel({ spaceId, spaceName }: SpaceSharePanelProps) {
  const [subTab, setSubTab] = useState<ShareSubTab>("members");

  // Members state
  const [members, setMembers] = useState<MemberItem[]>([]);
  const [isLoadingMembers, setIsLoadingMembers] = useState(false);
  const [memberError, setMemberError] = useState<string | null>(null);
  const [memberInfo, setMemberInfo] = useState<string | null>(null);

  const [candidateQuery, setCandidateQuery] = useState("");
  const [candidates, setCandidates] = useState<CandidateUser[]>([]);
  const [isSearchingCandidates, setIsSearchingCandidates] = useState(false);
  const [selectedCandidateId, setSelectedCandidateId] = useState<string>("");
  const [invitePerms, setInvitePerms] = useState<SpacePermissions>({
    canView: true,
    canUpload: false,
    canDownload: false,
    canDelete: false,
  });
  const [isInviting, setIsInviting] = useState(false);
  const [updatingMemberId, setUpdatingMemberId] = useState<string | null>(null);

  // Guest links state
  const [guestLinks, setGuestLinks] = useState<GuestLinkSummary[]>([]);
  const [isLoadingLinks, setIsLoadingLinks] = useState(false);
  const [linkError, setLinkError] = useState<string | null>(null);
  const [linkInfo, setLinkInfo] = useState<string | null>(null);

  const [linkPassword, setLinkPassword] = useState("");
  const [linkExpiresAt, setLinkExpiresAt] = useState(() => formatDateInput(7));
  const [linkPerms, setLinkPerms] = useState<SpacePermissions>({
    canView: true,
    canUpload: false,
    canDownload: false,
    canDelete: false,
  });
  const [isCreatingLink, setIsCreatingLink] = useState(false);
  const [revokingLinkId, setRevokingLinkId] = useState<string | null>(null);
  const [copiedLinkId, setCopiedLinkId] = useState<string | null>(null);

  const loadMembers = useCallback(
    async (signal?: AbortSignal) => {
      setIsLoadingMembers(true);
      setMemberError(null);
      try {
        const response = await fetch(`/api/spaces/${spaceId}/members`, {
          signal,
        });
        const data = (await response.json().catch(() => null)) as {
          members?: MemberItem[];
          error?: string;
        } | null;

        if (signal?.aborted) {
          return;
        }

        if (!response.ok || !data?.members) {
          setMemberError(data?.error ?? "초대 목록을 불러오지 못했습니다.");
          return;
        }

        setMembers(data.members);
      } catch (err) {
        if (err instanceof DOMException && err.name === "AbortError") {
          return;
        }
        setMemberError("초대 목록을 불러오는 중 네트워크 오류가 발생했습니다.");
      } finally {
        if (!signal?.aborted) {
          setIsLoadingMembers(false);
        }
      }
    },
    [spaceId]
  );

  const loadCandidates = useCallback(
    async (query: string, signal?: AbortSignal) => {
      setIsSearchingCandidates(true);
      try {
        const qs = query.trim() ? `?q=${encodeURIComponent(query.trim())}` : "";
        const response = await fetch(
          `/api/spaces/${spaceId}/members/candidates${qs}`,
          { signal }
        );
        const data = (await response.json().catch(() => null)) as {
          candidates?: CandidateUser[];
          error?: string;
        } | null;

        if (signal?.aborted) {
          return;
        }

        if (!response.ok || !data?.candidates) {
          setCandidates([]);
          return;
        }

        setCandidates(data.candidates);
        setSelectedCandidateId((prev) =>
          data.candidates?.some((c) => c.id === prev)
            ? prev
            : (data.candidates?.[0]?.id ?? "")
        );
      } catch (err) {
        if (err instanceof DOMException && err.name === "AbortError") {
          return;
        }
        setCandidates([]);
      } finally {
        if (!signal?.aborted) {
          setIsSearchingCandidates(false);
        }
      }
    },
    [spaceId]
  );

  const loadGuestLinks = useCallback(
    async (signal?: AbortSignal) => {
      setIsLoadingLinks(true);
      setLinkError(null);
      try {
        const response = await fetch(`/api/spaces/${spaceId}/guest-links`, {
          signal,
        });
        const data = (await response.json().catch(() => null)) as {
          guestLinks?: GuestLinkSummary[];
          error?: string;
        } | null;

        if (signal?.aborted) {
          return;
        }

        if (!response.ok || !data?.guestLinks) {
          setLinkError(
            data?.error ?? "게스트 링크 목록을 불러오지 못했습니다."
          );
          return;
        }

        setGuestLinks(data.guestLinks);
      } catch (err) {
        if (err instanceof DOMException && err.name === "AbortError") {
          return;
        }
        setLinkError(
          "게스트 링크 목록을 불러오는 중 네트워크 오류가 발생했습니다."
        );
      } finally {
        if (!signal?.aborted) {
          setIsLoadingLinks(false);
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
      return Promise.all([
        loadMembers(controller.signal),
        loadCandidates("", controller.signal),
        loadGuestLinks(controller.signal),
      ]);
    });

    return () => {
      controller.abort();
    };
  }, [loadCandidates, loadGuestLinks, loadMembers]);

  async function handleSearchCandidates(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    await loadCandidates(candidateQuery);
  }

  async function handleInviteMember(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!selectedCandidateId || isInviting) {
      return;
    }

    setMemberError(null);
    setMemberInfo(null);
    setIsInviting(true);

    try {
      const response = await fetch(`/api/spaces/${spaceId}/members`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          userId: selectedCandidateId,
          ...invitePerms,
        }),
      });

      const data = (await response.json().catch(() => null)) as {
        member?: MemberItem;
        error?: string;
      } | null;

      if (!response.ok || !data?.member) {
        setMemberError(data?.error ?? "사용자 초대에 실패했습니다.");
        return;
      }

      setMemberInfo(`${data.member.name}님을 스페이스에 초대했습니다.`);
      setInvitePerms({
        canView: true,
        canUpload: false,
        canDownload: false,
        canDelete: false,
      });
      await Promise.all([loadMembers(), loadCandidates(candidateQuery)]);
    } catch {
      setMemberError("사용자 초대 중 네트워크 오류가 발생했습니다.");
    } finally {
      setIsInviting(false);
    }
  }

  async function handleToggleMemberPerm(
    member: MemberItem,
    key: keyof SpacePermissions,
    nextValue: boolean
  ) {
    if (updatingMemberId !== null) {
      return;
    }

    setMemberError(null);
    setMemberInfo(null);
    setUpdatingMemberId(member.userId);

    try {
      const response = await fetch(
        `/api/spaces/${spaceId}/members/${member.userId}`,
        {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ [key]: nextValue }),
        }
      );

      const data = (await response.json().catch(() => null)) as {
        member?: MemberItem;
        error?: string;
      } | null;

      if (!response.ok || !data?.member) {
        setMemberError(data?.error ?? "권한을 수정하지 못했습니다.");
        return;
      }

      const updatedMember = data.member;
      setMembers((prev) =>
        prev.map((item) =>
          item.userId === updatedMember.userId ? updatedMember : item
        )
      );
      setMemberInfo(`${updatedMember.name}님의 권한을 업데이트했습니다.`);
    } catch {
      setMemberError("권한 수정 중 네트워크 오류가 발생했습니다.");
    } finally {
      setUpdatingMemberId(null);
    }
  }

  async function handleRemoveMember(member: MemberItem) {
    if (updatingMemberId !== null) {
      return;
    }

    const confirmed = window.confirm(
      `${member.name}(${member.email})님의 스페이스 초대를 해제하시겠습니까?`
    );
    if (!confirmed) {
      return;
    }

    setMemberError(null);
    setMemberInfo(null);
    setUpdatingMemberId(member.userId);

    try {
      const response = await fetch(
        `/api/spaces/${spaceId}/members/${member.userId}`,
        { method: "DELETE" }
      );

      const data = (await response.json().catch(() => null)) as {
        error?: string;
      } | null;

      if (!response.ok) {
        setMemberError(data?.error ?? "초대를 해제하지 못했습니다.");
        return;
      }

      setMembers((prev) =>
        prev.filter((item) => item.userId !== member.userId)
      );
      setMemberInfo(`${member.name}님의 초대를 해제했습니다.`);
      await loadCandidates(candidateQuery);
    } catch {
      setMemberError("초대 해제 중 네트워크 오류가 발생했습니다.");
    } finally {
      setUpdatingMemberId(null);
    }
  }

  async function handleCreateGuestLink(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (isCreatingLink) {
      return;
    }

    setLinkError(null);
    setLinkInfo(null);
    setIsCreatingLink(true);

    try {
      const response = await fetch(`/api/spaces/${spaceId}/guest-links`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          password: linkPassword,
          expiresAt: linkExpiresAt,
          ...linkPerms,
        }),
      });

      const data = (await response.json().catch(() => null)) as {
        guestLink?: GuestLinkSummary;
        error?: string;
      } | null;

      if (!response.ok || !data?.guestLink) {
        setLinkError(data?.error ?? "게스트 링크를 발급하지 못했습니다.");
        return;
      }

      const createdLink = data.guestLink;
      setGuestLinks((prev) => [createdLink, ...prev]);
      setLinkPassword("");
      setLinkExpiresAt(formatDateInput(7));
      setLinkPerms({
        canView: true,
        canUpload: false,
        canDownload: false,
        canDelete: false,
      });
      setLinkInfo(
        `게스트 링크가 발급되었습니다. (/g/${createdLink.token})`
      );
    } catch {
      setLinkError("게스트 링크 발급 중 네트워크 오류가 발생했습니다.");
    } finally {
      setIsCreatingLink(false);
    }
  }

  async function handleRevokeLink(link: GuestLinkSummary) {
    if (revokingLinkId !== null) {
      return;
    }

    const confirmed = window.confirm(
      "이 게스트 링크를 즉시 폐기하시겠습니까? 현재 접속 중인 게스트 세션도 즉시 차단됩니다."
    );
    if (!confirmed) {
      return;
    }

    setLinkError(null);
    setLinkInfo(null);
    setRevokingLinkId(link.id);

    try {
      const response = await fetch(
        `/api/spaces/${spaceId}/guest-links/${link.id}/revoke`,
        { method: "POST" }
      );

      const data = (await response.json().catch(() => null)) as {
        guestLink?: GuestLinkSummary;
        error?: string;
      } | null;

      if (!response.ok || !data?.guestLink) {
        setLinkError(data?.error ?? "게스트 링크를 폐기하지 못했습니다.");
        return;
      }

      const updatedLink = data.guestLink;
      setGuestLinks((prev) =>
        prev.map((item) => (item.id === updatedLink.id ? updatedLink : item))
      );
      setLinkInfo("게스트 링크를 즉시 폐기하고 활성 세션을 차단했습니다.");
    } catch {
      setLinkError("게스트 링크 폐기 중 네트워크 오류가 발생했습니다.");
    } finally {
      setRevokingLinkId(null);
    }
  }

  async function handleCopyShareUrl(link: GuestLinkSummary) {
    const shareUrl =
      typeof window !== "undefined"
        ? `${window.location.origin}/g/${link.token}`
        : `/g/${link.token}`;

    try {
      await navigator.clipboard.writeText(shareUrl);
      setCopiedLinkId(link.id);
      setLinkInfo(`공유 링크를 클립보드에 복사했습니다. (${shareUrl})`);
      window.setTimeout(() => {
        setCopiedLinkId((prev) => (prev === link.id ? null : prev));
      }, 2000);
    } catch {
      setLinkInfo(`공유 URL: ${shareUrl}`);
    }
  }

  return (
    <div className="share-shell">
      <div className="share-header">
        <div>
          <h2 className="share-title">{spaceName} · 초대 및 권한 관리</h2>
          <p className="share-desc">
            조직 내 일반 사용자 초대와 외부 게스트 공유 링크의 4종 권한(조회·업로드·다운로드·삭제)을 관리합니다.
          </p>
        </div>

        <div className="wb-tabs" role="tablist" aria-label="초대 대상 구분">
          <button
            type="button"
            role="tab"
            aria-selected={subTab === "members"}
            className={
              subTab === "members" ? "wb-tab wb-tab-active" : "wb-tab"
            }
            onClick={() => setSubTab("members")}
          >
            일반 사용자 ({members.length})
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={subTab === "guestLinks"}
            className={
              subTab === "guestLinks" ? "wb-tab wb-tab-active" : "wb-tab"
            }
            onClick={() => setSubTab("guestLinks")}
          >
            게스트 링크 ({guestLinks.length})
          </button>
        </div>
      </div>

      {subTab === "members" ? (
        <div className="share-content">
          {memberError ? (
            <div className="alert-error" role="alert">
              {memberError}
            </div>
          ) : null}
          {memberInfo ? (
            <div className="alert-info" role="status">
              {memberInfo}
            </div>
          ) : null}

          <div className="share-card">
            <div className="sec-head">
              <span className="sec-label">일반 사용자 초대</span>
              <span className="mono text-muted">
                후보 {candidates.length}명
              </span>
            </div>

            <form
              className="share-search-row"
              onSubmit={handleSearchCandidates}
            >
              <input
                type="text"
                className="input"
                value={candidateQuery}
                onChange={(event) => setCandidateQuery(event.target.value)}
                placeholder="이름 또는 이메일로 초대 후보 검색"
                aria-label="초대 후보 검색"
              />
              <button
                type="submit"
                className="btn btn-xs"
                disabled={isSearchingCandidates}
              >
                {isSearchingCandidates ? "검색 중..." : "검색"}
              </button>
            </form>

            <form className="share-invite-form" onSubmit={handleInviteMember}>
              <div className="field">
                <label htmlFor="invite-candidate-select">초대 대상 사용자</label>
                <select
                  id="invite-candidate-select"
                  className="input"
                  value={selectedCandidateId}
                  onChange={(event) =>
                    setSelectedCandidateId(event.target.value)
                  }
                  disabled={candidates.length === 0 || isInviting}
                >
                  {candidates.length === 0 ? (
                    <option value="">초대 가능한 사용자가 없습니다</option>
                  ) : (
                    candidates.map((candidate) => (
                      <option key={candidate.id} value={candidate.id}>
                        {candidate.name} ({candidate.email})
                      </option>
                    ))
                  )}
                </select>
              </div>

              <div className="share-perm-checks">
                <label className="checkbox-row">
                  <input
                    type="checkbox"
                    checked={invitePerms.canView}
                    onChange={(event) =>
                      setInvitePerms((prev) => ({
                        ...prev,
                        canView: event.target.checked,
                      }))
                    }
                    disabled={isInviting}
                  />
                  조회
                </label>
                <label className="checkbox-row">
                  <input
                    type="checkbox"
                    checked={invitePerms.canUpload}
                    onChange={(event) =>
                      setInvitePerms((prev) => ({
                        ...prev,
                        canUpload: event.target.checked,
                      }))
                    }
                    disabled={isInviting}
                  />
                  업로드
                </label>
                <label className="checkbox-row">
                  <input
                    type="checkbox"
                    checked={invitePerms.canDownload}
                    onChange={(event) =>
                      setInvitePerms((prev) => ({
                        ...prev,
                        canDownload: event.target.checked,
                      }))
                    }
                    disabled={isInviting}
                  />
                  다운로드
                </label>
                <label className="checkbox-row">
                  <input
                    type="checkbox"
                    checked={invitePerms.canDelete}
                    onChange={(event) =>
                      setInvitePerms((prev) => ({
                        ...prev,
                        canDelete: event.target.checked,
                      }))
                    }
                    disabled={isInviting}
                  />
                  삭제
                </label>
              </div>

              <div className="share-form-actions">
                <button
                  type="submit"
                  className="btn btn-xs btn-pri"
                  disabled={!selectedCandidateId || isInviting}
                >
                  {isInviting ? "초대 중..." : "사용자 초대"}
                </button>
              </div>
            </form>
          </div>

          <div className="share-card">
            <div className="sec-head">
              <span className="sec-label">초대된 사용자 ({members.length})</span>
            </div>

            {isLoadingMembers ? (
              <div className="explorer-empty mono">목록을 불러오는 중...</div>
            ) : members.length === 0 ? (
              <div className="explorer-empty">
                아직 초대된 사용자가 없습니다. 위 폼에서 조직 사용자를 초대해
                주세요.
              </div>
            ) : (
              <div className="share-table" role="table" aria-label="초대된 사용자 목록">
                <div className="share-member-row share-row-head" role="row">
                  <div role="columnheader">사용자</div>
                  <div role="columnheader">조회</div>
                  <div role="columnheader">업로드</div>
                  <div role="columnheader">다운로드</div>
                  <div role="columnheader">삭제</div>
                  <div role="columnheader">관리</div>
                </div>

                {members.map((member) => {
                  const busy = updatingMemberId === member.userId;
                  return (
                    <div
                      key={member.userId}
                      className="share-member-row"
                      role="row"
                    >
                      <div className="user-meta" role="cell">
                        <span className="user-name">{member.name}</span>
                        <span className="user-email mono">{member.email}</span>
                      </div>
                      <div className="share-check-cell" role="cell">
                        <input
                          type="checkbox"
                          checked={member.canView}
                          disabled={updatingMemberId !== null}
                          onChange={(event) =>
                            handleToggleMemberPerm(
                              member,
                              "canView",
                              event.target.checked
                            )
                          }
                          aria-label={`${member.name} 조회 권한`}
                        />
                      </div>
                      <div className="share-check-cell" role="cell">
                        <input
                          type="checkbox"
                          checked={member.canUpload}
                          disabled={updatingMemberId !== null}
                          onChange={(event) =>
                            handleToggleMemberPerm(
                              member,
                              "canUpload",
                              event.target.checked
                            )
                          }
                          aria-label={`${member.name} 업로드 권한`}
                        />
                      </div>
                      <div className="share-check-cell" role="cell">
                        <input
                          type="checkbox"
                          checked={member.canDownload}
                          disabled={updatingMemberId !== null}
                          onChange={(event) =>
                            handleToggleMemberPerm(
                              member,
                              "canDownload",
                              event.target.checked
                            )
                          }
                          aria-label={`${member.name} 다운로드 권한`}
                        />
                      </div>
                      <div className="share-check-cell" role="cell">
                        <input
                          type="checkbox"
                          checked={member.canDelete}
                          disabled={updatingMemberId !== null}
                          onChange={(event) =>
                            handleToggleMemberPerm(
                              member,
                              "canDelete",
                              event.target.checked
                            )
                          }
                          aria-label={`${member.name} 삭제 권한`}
                        />
                      </div>
                      <div role="cell">
                        <button
                          type="button"
                          className="btn btn-xs btn-danger"
                          disabled={updatingMemberId !== null}
                          onClick={() => handleRemoveMember(member)}
                        >
                          {busy ? "처리 중..." : "해제"}
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      ) : (
        <div className="share-content">
          {linkError ? (
            <div className="alert-error" role="alert">
              {linkError}
            </div>
          ) : null}
          {linkInfo ? (
            <div className="alert-info" role="status">
              {linkInfo}
            </div>
          ) : null}

          <div className="share-card">
            <div className="sec-head">
              <span className="sec-label">새 게스트 공유 링크 발급</span>
            </div>

            <form
              className="share-link-form"
              onSubmit={handleCreateGuestLink}
            >
              <div className="share-link-grid">
                <div className="field">
                  <label htmlFor="guest-link-password">공유 비밀번호 (4자 이상)</label>
                  <input
                    id="guest-link-password"
                    type="password"
                    className="input"
                    value={linkPassword}
                    onChange={(event) => setLinkPassword(event.target.value)}
                    placeholder="게스트 입장용 비밀번호 입력"
                    minLength={4}
                    required
                    disabled={isCreatingLink}
                  />
                </div>

                <div className="field">
                  <label htmlFor="guest-link-expires">만료 날짜</label>
                  <div className="share-date-row">
                    <input
                      id="guest-link-expires"
                      type="date"
                      className="input"
                      value={linkExpiresAt}
                      min={formatDateInput(0)}
                      onChange={(event) => setLinkExpiresAt(event.target.value)}
                      required
                      disabled={isCreatingLink}
                    />
                    <button
                      type="button"
                      className="btn btn-xs"
                      onClick={() => setLinkExpiresAt(formatDateInput(1))}
                      disabled={isCreatingLink}
                    >
                      +1일
                    </button>
                    <button
                      type="button"
                      className="btn btn-xs"
                      onClick={() => setLinkExpiresAt(formatDateInput(7))}
                      disabled={isCreatingLink}
                    >
                      +7일
                    </button>
                    <button
                      type="button"
                      className="btn btn-xs"
                      onClick={() => setLinkExpiresAt(formatDateInput(30))}
                      disabled={isCreatingLink}
                    >
                      +30일
                    </button>
                  </div>
                </div>
              </div>

              <div className="share-perm-checks">
                <label className="checkbox-row">
                  <input
                    type="checkbox"
                    checked={linkPerms.canView}
                    onChange={(event) =>
                      setLinkPerms((prev) => ({
                        ...prev,
                        canView: event.target.checked,
                      }))
                    }
                    disabled={isCreatingLink}
                  />
                  조회
                </label>
                <label className="checkbox-row">
                  <input
                    type="checkbox"
                    checked={linkPerms.canUpload}
                    onChange={(event) =>
                      setLinkPerms((prev) => ({
                        ...prev,
                        canUpload: event.target.checked,
                      }))
                    }
                    disabled={isCreatingLink}
                  />
                  업로드
                </label>
                <label className="checkbox-row">
                  <input
                    type="checkbox"
                    checked={linkPerms.canDownload}
                    onChange={(event) =>
                      setLinkPerms((prev) => ({
                        ...prev,
                        canDownload: event.target.checked,
                      }))
                    }
                    disabled={isCreatingLink}
                  />
                  다운로드
                </label>
                <label className="checkbox-row">
                  <input
                    type="checkbox"
                    checked={linkPerms.canDelete}
                    onChange={(event) =>
                      setLinkPerms((prev) => ({
                        ...prev,
                        canDelete: event.target.checked,
                      }))
                    }
                    disabled={isCreatingLink}
                  />
                  삭제
                </label>
              </div>

              <div className="share-form-actions">
                <button
                  type="submit"
                  className="btn btn-xs btn-pri"
                  disabled={isCreatingLink}
                >
                  {isCreatingLink ? "발급 중..." : "게스트 링크 발급"}
                </button>
              </div>
            </form>
          </div>

          <div className="share-card">
            <div className="sec-head">
              <span className="sec-label">
                발급된 게스트 링크 ({guestLinks.length})
              </span>
            </div>

            {isLoadingLinks ? (
              <div className="explorer-empty mono">목록을 불러오는 중...</div>
            ) : guestLinks.length === 0 ? (
              <div className="explorer-empty">
                아직 발급된 게스트 링크가 없습니다.
              </div>
            ) : (
              <div className="share-link-list">
                {guestLinks.map((link) => {
                  const statusMeta = getGuestLinkStatus(link);
                  const isActive = statusMeta.status === "ACTIVE";
                  const isRevoking = revokingLinkId === link.id;

                  return (
                    <div key={link.id} className="share-link-item">
                      <div className="share-link-item-head">
                        <div className="share-link-url-group">
                          <span className={statusMeta.className}>
                            {statusMeta.label}
                          </span>
                          <code className="mono share-link-url">
                            /g/{link.token}
                          </code>
                        </div>

                        <div className="share-link-actions">
                          <button
                            type="button"
                            className="btn btn-xs"
                            onClick={() => handleCopyShareUrl(link)}
                          >
                            {copiedLinkId === link.id
                              ? "복사됨"
                              : "링크 복사"}
                          </button>
                          {isActive ? (
                            <button
                              type="button"
                              className="btn btn-xs btn-danger"
                              disabled={revokingLinkId !== null}
                              onClick={() => handleRevokeLink(link)}
                            >
                              {isRevoking ? "폐기 중..." : "즉시 폐기"}
                            </button>
                          ) : null}
                        </div>
                      </div>

                      <div className="share-link-item-meta">
                        <div className="space-perm-grid">
                          <span
                            className={
                              link.canView ? "pill-ok" : "pill-neutral"
                            }
                          >
                            조회 {link.canView ? "허용" : "불가"}
                          </span>
                          <span
                            className={
                              link.canUpload ? "pill-ok" : "pill-neutral"
                            }
                          >
                            업로드 {link.canUpload ? "허용" : "불가"}
                          </span>
                          <span
                            className={
                              link.canDownload ? "pill-ok" : "pill-neutral"
                            }
                          >
                            다운로드 {link.canDownload ? "허용" : "불가"}
                          </span>
                          <span
                            className={
                              link.canDelete ? "pill-ok" : "pill-neutral"
                            }
                          >
                            삭제 {link.canDelete ? "허용" : "불가"}
                          </span>
                        </div>

                        <span className="mono text-muted">
                          만료: {formatDateTime(link.expiresAt)}
                          {link.revokedAt
                            ? ` · 폐기: ${formatDateTime(link.revokedAt)}`
                            : ""}
                        </span>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
