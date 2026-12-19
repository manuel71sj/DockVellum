"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";

export function LogoutButton() {
  const router = useRouter();
  const [submitting, setSubmitting] = useState(false);

  async function handleLogout() {
    if (submitting) {
      return;
    }

    setSubmitting(true);
    try {
      await fetch("/api/auth/logout", {
        method: "POST",
      });
      router.push("/login");
      router.refresh();
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <button
      type="button"
      className="btn btn-xs"
      onClick={handleLogout}
      disabled={submitting}
    >
      {submitting ? "로그아웃 중..." : "로그아웃"}
    </button>
  );
}
