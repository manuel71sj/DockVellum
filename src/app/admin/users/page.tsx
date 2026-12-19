import { asc } from "drizzle-orm";
import Link from "next/link";
import { redirect } from "next/navigation";
import {
  AdminUsersClient,
  type AdminUserItem,
} from "@/components/admin-users-client";
import { Topbar } from "@/components/topbar";
import { db } from "@/db";
import { users } from "@/db/schema";
import { getCurrentUser } from "@/lib/auth";

export const dynamic = "force-dynamic";

export default async function AdminUsersPage() {
  const user = await getCurrentUser();
  if (!user) {
    redirect("/login");
  }

  if (user.role !== "ADMIN") {
    return (
      <div className="app">
        <Topbar user={user} />

        <main className="canvas-stage" aria-label="접근 권한 없음">
          <div className="coord-hud">HTTP 403 · FORBIDDEN</div>
          <div className="canvas-card">
            <h1>403 접근 권한 없음</h1>
            <p>
              사용자 계정 및 권한 관리 화면은 시스템 관리자(ADMIN)만 접근할 수
              있습니다.
            </p>
            <div className="dock-row">
              <Link href="/" className="btn btn-pri">
                워크벤치로 돌아가기
              </Link>
            </div>
          </div>
        </main>
      </div>
    );
  }

  const initialUsers: AdminUserItem[] = await db
    .select({
      id: users.id,
      email: users.email,
      name: users.name,
      role: users.role,
      canCreateSpace: users.canCreateSpace,
    })
    .from(users)
    .orderBy(asc(users.createdAt));

  return (
    <div className="app">
      <Topbar user={user} />
      <AdminUsersClient initialUsers={initialUsers} />
    </div>
  );
}
