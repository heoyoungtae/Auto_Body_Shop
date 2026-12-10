"use server";
// 작업장 태블릿 누름(대표 2026-12-10): 이름 고르기·칸 누르기(시작·끝·대기로 되돌리기).
// 고른 이름은 이 기기 쿠키(tablet_who = 작업자 id.마지막 누른 때)에 두고, 설정 '이름 풀림' 분이 지나면 서버도 받지 않는다.
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { getDb } from "@/db/runtime";
import { workOrder } from "@/db/schema";
import { withLock } from "@/modules/platform/fresh";
import { UserError } from "@/modules/platform/errors";
import { loadTablet, rolesOfUser, tabletAllowed, tabletFinish, tabletStart, tabletUnstart, tabletWorkers, workerPinOk } from "@/modules/repair/tablet";
import { errorUrl, noticeUrl, requireUser, userMessage } from "../../_lib/session";

const BACK = "/work/tablet";
const WHO_COOKIE = "tablet_who";

async function who(idleMin: number) {
  const v = (await cookies()).get(WHO_COOKIE)?.value ?? "";
  const [id, at] = v.split(".");
  if (!id || !at || Date.now() - Number(at) > idleMin * 60_000) return null;
  return id;
}
async function keep(id: string | null) {
  const c = await cookies();
  if (!id) c.delete(WHO_COOKIE);
  else c.set(WHO_COOKIE, `${id}.${Date.now()}`, { httpOnly: true, sameSite: "lax", path: "/work/tablet", secure: process.env.NODE_ENV === "production", maxAge: 3600 });
}

export async function pickWorkerAction(form: FormData) {
  const user = await requireUser();
  const id = String(form.get("worker") ?? "");
  const pin = String(form.get("pin") ?? "");
  try {
    const db = await getDb();
    const cfg = await loadTablet(db);
    if (!tabletAllowed(cfg, user)) throw new UserError("이 계정은 작업장 태블릿으로 쓰지 않습니다(설정 › 작업장 태블릿)");
    if (!id) {
      await keep(null);
      redirect(BACK);
    }
    if (!(await tabletWorkers(db)).some((w) => w.id === id)) throw new UserError("일하는 기술자가 아닙니다");
    if (cfg.pinAsk && !(await workerPinOk(db, id, pin))) throw new UserError("PIN 이 맞지 않습니다");
    await keep(id);
  } catch (e) {
    if (e && typeof e === "object" && "digest" in e) throw e;
    redirect(errorUrl(BACK, userMessage(e)));
  }
  redirect(BACK);
}

export async function tapAction(form: FormData) {
  const user = await requireUser();
  const s = (k: string) => String(form.get(k) ?? "").trim();
  const intent = s("intent");
  const woId = s("woId");
  const cellId = s("cellId");
  let msg = "";
  try {
    const root = await getDb();
    const cfg = await loadTablet(root);
    if (!tabletAllowed(cfg, user)) throw new UserError("이 계정은 작업장 태블릿으로 쓰지 않습니다(설정 › 작업장 태블릿)");
    const id = await who(cfg.idleMin);
    if (!id) throw new UserError("이름을 먼저 고르세요(손 안 대면 이름이 풀립니다)");
    const worker = { id, roles: await rolesOfUser(root, id) };
    const t = { tablet: user, worker, woId, cellId };
    if (intent === "start") {
      const r = await withLock(root, workOrder, woId, (db) => tabletStart(db, { ...t, workplaceId: s("workplaceId") || null }));
      msg = `시작${r.before.length ? ` · 차례 알림: ${r.before.join(", ")} 남음` : ""}`;
    } else if (intent === "finish") {
      await withLock(root, workOrder, woId, (db) => tabletFinish(db, t));
      msg = "끝";
    } else if (intent === "unstart") {
      const r = await withLock(root, workOrder, woId, (db) => tabletUnstart(db, t));
      msg = `${r.label} 대기로 되돌림`;
    } else throw new UserError("알 수 없는 누름입니다");
    await keep(id);
  } catch (e) {
    redirect(errorUrl(BACK, userMessage(e)) + (woId ? `#car-${woId}` : ""));
  }
  redirect(noticeUrl(BACK, msg) + `#car-${woId}`);
}
