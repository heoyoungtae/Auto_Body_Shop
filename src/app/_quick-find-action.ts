"use server";
// 메뉴 찾기 칸의 바로 가기(전표번호·차량번호·전화번호·이름). 권한은 서버에서 다시 본다.
import { getDb } from "@/db/runtime";
import { can } from "@/modules/auth/permissions";
import { quickFind, type QuickHit } from "@/modules/customer/quick-find";
import { docFind } from "@/modules/platform/doc-find";
import { currentUser } from "./_lib/session";

export async function quickFindAction(q: string): Promise<QuickHit[]> {
  const user = await currentUser();
  if (!user || user.mustChangePassword || typeof q !== "string" || q.length > 40) return [];
  const db = await getDb();
  // 전표번호가 맞으면 그 전표를 먼저, 그다음 차량번호·고객
  const [docs, rest] = await Promise.all([docFind(db, q, user), quickFind(db, q, can(user, "customer.write"))]);
  const seen = new Set(docs.map((h) => h.href));
  return [...docs, ...rest.filter((h) => !seen.has(h.href))].slice(0, 8);
}
