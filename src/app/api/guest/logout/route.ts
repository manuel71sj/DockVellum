import { NextResponse } from "next/server";
import { destroyGuestSession } from "@/lib/guest-auth";

export const dynamic = "force-dynamic";

export async function POST() {
  await destroyGuestSession();
  return NextResponse.json({ ok: true }, { status: 200 });
}
