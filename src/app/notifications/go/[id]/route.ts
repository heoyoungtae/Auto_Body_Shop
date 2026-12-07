// 알림을 누르면 그 알림을 읽음으로 하고 가리키는 화면으로 간다(대표 2026-12-07: 눌러 봐도 읽음이 안 돼 종 99+).
// 알림 화면에서는 미리 읽기(prefetch)로 읽음이 되지 않게 <a> 로만 건다.
import { NextResponse } from "next/server";
import { getDb } from "@/db/runtime";
import { openNotice } from "@/modules/platform/notify";
import { currentUser } from "../../../_lib/session";

export const dynamic = "force-dynamic";

export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const base = process.env.APP_URL || new URL(req.url).origin;
  const user = await currentUser();
  if (!user) return NextResponse.redirect(new URL("/login", base), 303);
  const { id } = await params;
  const to = /^[0-9a-f-]{36}$/i.test(id) ? await openNotice(await getDb(), user.id, id) : null;
  return NextResponse.redirect(new URL(to ?? "/notifications", base), 303);
}
