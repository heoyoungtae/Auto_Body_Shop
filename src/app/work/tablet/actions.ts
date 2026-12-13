"use server";
// 작업장 태블릿 누름(대표 2026-12-10): 이름 고르기·칸 누르기(시작·끝·대기로 되돌리기).
// 고른 이름은 이 기기 쿠키(tablet_who = 작업자 id.마지막 누른 때)에 두고, 설정 '이름 풀림' 분이 지나면 서버도 받지 않는다.
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { getDb } from "@/db/runtime";
import { inArray } from "drizzle-orm";
import { appUser, workOrder } from "@/db/schema";
import { syncReportNow } from "@/modules/partner/result-photos";
import { plateSuspects, resolvePlate, type PlateGroup } from "@/modules/repair/plate-check";
import { addReportMedia, loadWorkReport, mayReport, removeReportMedia, saveWorkReport, type WorkReportView } from "@/modules/repair/work-report";
import { retryWorkReport } from "@/modules/repair/work-report-send";
import { addReturnPhoto, loadReturn, removeReturnPhoto, saveReturn, type ReturnView } from "@/modules/repair/holiday-return";
import { spComplete, spCompleteCheck, type SpCompleteCheck } from "@/modules/repair/techbay-complete";
import { quickInspect, quickInspectInfo } from "@/modules/repair/quick-inspect";
import type { ReportEdit } from "@/modules/repair/work-report-rules";
import { tabletEstimate, type TabletEstimate } from "@/modules/repair/tablet-estimate";
import { withLock } from "@/modules/platform/fresh";
import { enrollOnTablet, faceCheck, notePinAfterFace } from "@/modules/auth/face";
import { parseDesc, parseDescs } from "@/modules/auth/face-rules";
import { UserError } from "@/modules/platform/errors";
import { clockedIn, loadTablet, phoneAllowed, rolesOfUser, tabletAllowed, tabletContinue, tabletFinish, tabletFinishFor, tabletStart, tabletUnstart, tabletWorkers, workerPinOk } from "@/modules/repair/tablet";
import { errorUrl, requireUser, userMessage } from "../../_lib/session";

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
    const w = (await tabletWorkers(db)).find((x) => x.id === id);
    if (!w) throw new UserError("일하는 기술자가 아닙니다");
    if (cfg.clockFirst && !w.inToday) throw new UserError(`${w.name} 님은 오늘 출근을 누르지 않았습니다(출근해야 칸을 누릅니다)`);
    // 본인 확인(설정 › 작업장 태블릿): PIN·얼굴이면 여기서는 PIN 을 묻는다(얼굴은 faceCheckAction)
    if (cfg.verify !== "none" && !(await workerPinOk(db, id, pin))) throw new UserError("PIN 이 맞지 않습니다");
    if (cfg.verify === "face" && form.get("afterFace") === "1") await notePinAfterFace(db, id);
    await keep(id);
  } catch (e) {
    if (e && typeof e === "object" && "digest" in e) throw e;
    redirect(errorUrl(BACK, userMessage(e)));
  }
  redirect(BACK);
}

/**
 * 얼굴로 본인 확인(설정 '본인 확인: 얼굴', 대표 2026-12-11). 태블릿이 보낸 것은 얼굴 특징값(숫자 128개)과 걸린 시간뿐 — 사진은 오지 않는다.
 * 맞으면 이름을 고른 것으로 하고, 안 맞으면 남은 횟수를 돌려준다(0 이면 PIN 으로)
 */
export async function faceCheckAction(worker: string, desc: string, ms: number): Promise<{ ok: boolean; left: number; msg?: string }> {
  const user = await requireUser();
  try {
    const db = await getDb();
    const cfg = await loadTablet(db);
    if (!tabletAllowed(cfg, user)) throw new UserError("이 계정은 작업장 태블릿으로 쓰지 않습니다(설정 › 작업장 태블릿)");
    if (cfg.verify !== "face") throw new UserError("얼굴 확인이 꺼져 있습니다(설정 › 작업장 태블릿 › 본인 확인)");
    const w = (await tabletWorkers(db)).find((x) => x.id === worker);
    if (!w) throw new UserError("일하는 기술자가 아닙니다");
    if (cfg.clockFirst && !w.inToday) throw new UserError(`${w.name} 님은 오늘 출근을 누르지 않았습니다(출근해야 칸을 누릅니다)`);
    const probe = parseDesc(desc);
    if (!probe) throw new UserError("얼굴을 읽지 못했습니다");
    const r = await faceCheck(db, worker, probe, Number.isFinite(ms) ? ms : null, cfg.faceLevel, cfg.faceFails);
    if (r.ok) await keep(worker);
    return r;
  } catch (e) {
    if (e && typeof e === "object" && "digest" in e) throw e;
    return { ok: false, left: 0, msg: userMessage(e) };
  }
}

/** 태블릿 ⚙ › 얼굴 등록 2단계: 고른 작업자의 PIN 이 맞나(등록할 때 한 번 더 확인) */
export async function facePinAction(worker: string, pin: string): Promise<{ ok: boolean; msg?: string }> {
  const user = await requireUser();
  try {
    const db = await getDb();
    const cfg = await loadTablet(db);
    if (!tabletAllowed(cfg, user)) throw new UserError("이 계정은 작업장 태블릿으로 쓰지 않습니다");
    if (!(await tabletWorkers(db)).some((x) => x.id === worker)) throw new UserError("일하는 기술자가 아닙니다");
    if (!(await workerPinOk(db, worker, pin))) throw new UserError("PIN 이 맞지 않습니다");
    return { ok: true };
  } catch (e) {
    if (e && typeof e === "object" && "digest" in e) throw e;
    return { ok: false, msg: userMessage(e) };
  }
}

/** 태블릿 ⚙ › 얼굴 등록(대표 2026-12-11 "태블릿 하나에서만 등록"): 이름 → PIN → 동의 체크 → 세 번 찍기. 사진은 오지 않고 특징값만 */
export async function tabletFaceEnrollAction(worker: string, pin: string, consent: boolean, descs: string): Promise<{ ok: boolean; msg: string }> {
  const user = await requireUser();
  try {
    const db = await getDb();
    const cfg = await loadTablet(db);
    if (!tabletAllowed(cfg, user)) throw new UserError("이 계정은 작업장 태블릿으로 쓰지 않습니다");
    if (cfg.verify !== "face") throw new UserError("얼굴 확인이 꺼져 있습니다(설정 › 작업장 태블릿 › 본인 확인)");
    const w = (await tabletWorkers(db)).find((x) => x.id === worker);
    if (!w) throw new UserError("일하는 기술자가 아닙니다");
    if (!(await workerPinOk(db, worker, pin))) throw new UserError("PIN 이 맞지 않습니다");
    await enrollOnTablet(db, worker, consent, parseDescs(descs));
    return { ok: true, msg: `${w.name} 님 얼굴을 등록했습니다. 다음부터 이름을 누르고 얼굴을 비추면 됩니다` };
  } catch (e) {
    if (e && typeof e === "object" && "digest" in e) throw e;
    return { ok: false, msg: userMessage(e) };
  }
}

// 칸 누름(시작·끝·이어 받기·대기로 되돌리기). 화면을 새로 열지 않고 결과만 돌려준다:
// 예전엔 ?notice…#car-차 로 다시 열어 브라우저가 그 차를 맨 위로 끌어올려 스크롤이 튀었다(대표 2026-12-11). 화면은 router.refresh 로 그 자리에서 값만 바뀜
export async function tapAction(f: { intent: string; woId: string; cellId: string; workplaceId?: string; phone?: boolean }): Promise<{ ok: boolean; text: string }> {
  const user = await requireUser();
  const phone = !!f.phone;
  const intent = String(f.intent ?? "").trim();
  const woId = String(f.woId ?? "").trim();
  const cellId = String(f.cellId ?? "").trim();
  try {
    const root = await getDb();
    const cfg = await loadTablet(root);
    const id = phone ? phoneId(cfg, user) : await tabletId(cfg, user);
    if (cfg.clockFirst && !(await clockedIn(root, id))) throw new UserError(phone ? "출근을 먼저 누르세요(출근해야 칸을 누릅니다)" : "오늘 출근을 누른 사람만 칸을 누릅니다(설정 › 작업장 태블릿)");
    const worker = { id, roles: await rolesOfUser(root, id) };
    const t = { tablet: user, worker, woId, cellId };
    let msg: string;
    if (intent === "start") {
      const r = await withLock(root, workOrder, woId, (db) => tabletStart(db, { ...t, workplaceId: String(f.workplaceId ?? "").trim() || null }));
      msg = `시작${r.before.length ? ` · 차례 알림: ${r.before.join(", ")} 남음` : ""}`;
    } else if (intent === "finish") {
      await withLock(root, workOrder, woId, (db) => tabletFinish(db, t));
      msg = "끝";
    } else if (intent === "takeover") {
      await withLock(root, workOrder, woId, (db) => tabletFinish(db, { ...t, takeover: true }));
      msg = "이어 받아 끝";
    } else if (intent === "continue") {
      const r = await withLock(root, workOrder, woId, (db) => tabletContinue(db, t));
      msg = `${r.label} 이어서 작업`;
    } else if (intent === "finish_for") {
      await withLock(root, workOrder, woId, (db) => tabletFinishFor(db, t));
      msg = "대신 끝냄";
    } else if (intent === "unstart") {
      const r = await withLock(root, workOrder, woId, (db) => tabletUnstart(db, t));
      msg = `${r.label} 대기로 되돌림`;
    } else throw new UserError("알 수 없는 누름입니다");
    if (!phone) await keep(id);
    return { ok: true, text: msg };
  } catch (e) {
    if (e && typeof e === "object" && "digest" in e) throw e;
    return { ok: false, text: userMessage(e) };
  }
}

// ── 결과보고서(대표 2026-12-10) ── 태블릿은 고른 작업자 이름으로 남긴다. 창이 직접 부르고 결과를 받는다
type R<T> = ({ ok: true } & T) | { ok: false; error: string };

type Cfg = Awaited<ReturnType<typeof loadTablet>>;
type U = Awaited<ReturnType<typeof requireUser>>;
async function tabletId(cfg: Cfg, user: U) {
  if (!tabletAllowed(cfg, user)) throw new UserError("이 계정은 작업장 태블릿으로 쓰지 않습니다(설정 › 작업장 태블릿)");
  const id = await who(cfg.idleMin);
  if (!id) throw new UserError("이름을 먼저 고르세요(손 안 대면 이름이 풀립니다)");
  return id;
}
function phoneId(cfg: Cfg, user: U) {
  if (!phoneAllowed(cfg, user)) throw new UserError("휴대폰 '내 작업'이 꺼져 있습니다(설정 › 작업장 태블릿)");
  return user.id;
}

/** 누가 쓰나: false = 태블릿(고른 이름), true = 휴대폰(본인), "board" = 사무실 작업 보드(로그인한 본인, 대표 2026-12-11) */
type Mode = boolean | "board";
async function reporter(phone: Mode = false) {
  const user = await requireUser();
  const db = await getDb();
  const cfg = await loadTablet(db);
  const id = phone === "board" ? user.id : phone ? phoneId(cfg, user) : await tabletId(cfg, user);
  if (phone === false) await keep(id);
  return { db, actor: { id, roles: await rolesOfUser(db, id) }, by: id };
}

export async function reportLoadAction(roId: string, phone: Mode = false): Promise<R<{ report: WorkReportView; names: Record<string, string>; me: { id: string; roles: string[] } }>> {
  try {
    const { db, actor } = await reporter(phone);
    const report = await loadWorkReport(db, roId);
    const ids = [...new Set([report.updatedBy, ...report.items.flatMap((i) => [i.by, ...i.media.map((m) => m.by)])].filter((x): x is string => !!x))];
    const names = Object.fromEntries((await db.select({ id: appUser.id, name: appUser.name }).from(appUser).where(inArray(appUser.id, ids.length ? ids : ["00000000-0000-0000-0000-000000000000"]))).map((u) => [u.id, u.name]));
    return { ok: true, report, names, me: { id: actor.id, roles: [...actor.roles] } };
  } catch (e) {
    return { ok: false, error: userMessage(e) };
  }
}

/** 결과보고서 창을 열 때 그 차 한 대만 상품화 앱과 바로 맞춘다(대표 2026-12-11 "열 때는 즉시 동기화"). 창은 먼저 열고, 바뀐 게 있으면 다시 읽는다 */
export async function reportSyncAction(roId: string, phone: Mode = false): Promise<R<{ changed: boolean }>> {
  try {
    const { db } = await reporter(phone);
    const r = await syncReportNow(db, { roId });
    return { ok: true, changed: r.changed };
  } catch (e) {
    return { ok: false, error: userMessage(e) };
  }
}

export async function reportSaveAction(roId: string, edits: ReportEdit[], phone: Mode = false): Promise<R<{ msg: string }>> {
  try {
    const { db, actor, by } = await reporter(phone);
    const r = await saveWorkReport(db, actor, by, roId, edits);
    const msg = r.clash.length ? `저장했습니다. 그사이 다른 사람이 고친 항목은 그대로 두었습니다: ${r.clash.join(", ")}` : r.changed ? "저장했습니다" : "바뀐 것이 없습니다";
    return { ok: true, msg };
  } catch (e) {
    return { ok: false, error: userMessage(e) };
  }
}

export async function reportMediaAction(form: FormData): Promise<R<{ path: string; kind: "photo" | "video" }>> {
  try {
    const { db, actor, by } = await reporter(form.get("phone") === "board" ? "board" : form.get("phone") === "1");
    const file = form.get("file");
    if (!(file instanceof Blob)) throw new UserError("사진을 고르지 않았습니다");
    const t = Number(form.get("takenAt"));
    const head = form.get("head");
    const how = form.get("how") === "camera" ? "camera" : form.get("how") === "gallery" ? "gallery" : null;
    const device = form.get("phone") === "board" ? "board" : form.get("phone") === "1" ? "phone" : "tablet";
    const r = await addReportMedia(db, actor, by, String(form.get("roId") ?? ""), String(form.get("key") ?? ""), new Uint8Array(await file.arrayBuffer()), t ? new Date(t) : null, new Date(), {
      head: head instanceof Blob && head.size <= 256 * 1024 ? new Uint8Array(await head.arrayBuffer()) : null,
      how,
      device,
      result: String(form.get("result") ?? ""),
    });
    return { ok: true, ...r };
  } catch (e) {
    return { ok: false, error: userMessage(e) };
  }
}

/** 상품화 보내기가 멈춘 결과보고서를 다시 보낼 차례로(다음 1분 안에 보냄) */
export async function reportRetryAction(roId: string, phone: Mode = false): Promise<R<object>> {
  try {
    const { db, actor } = await reporter(phone);
    if (!mayReport(actor)) throw new UserError("결과보고서는 작업자·공장장이 다시 보냅니다");
    await retryWorkReport(db, actor.id, roId);
    return { ok: true };
  } catch (e) {
    return { ok: false, error: userMessage(e) };
  }
}

/** 상품화 완료 전 검사. 작업 보드·휴대폰은 로그인한 본인, 태블릿은 이름 고르기로 고른 사람(대표 2026-12-12 "태블릿·휴대폰에도") */
export async function reportCompleteCheckAction(roId: string, phone: Mode = "board"): Promise<R<{ check: SpCompleteCheck }>> {
  try {
    const { db, actor } = await reporter(phone);
    return { ok: true, check: await spCompleteCheck(db, actor, roId) };
  } catch (e) {
    return { ok: false, error: userMessage(e) };
  }
}

/** 상품화 완료 보내기(작업 보드·태블릿·휴대폰). 고른 최종 검사자로 합격 기록도 함께(대표 2026-12-11) — 작업 칸이 남았으면 다 끝날 때 */
export async function reportCompleteAction(roId: string, inspector = "", phone: Mode = "board"): Promise<R<{ sent: boolean; qc: string }>> {
  try {
    const { db, actor } = await reporter(phone);
    const r = await spComplete(db, actor, roId);
    let qc = "";
    if (inspector)
      try {
        qc = (await quickInspect(db, actor, roId, inspector, "sp")) === "passed" ? "최종 검사 합격으로 적었습니다(출고 대기)" : "작업 칸이 다 끝나면 최종 검사 합격으로 적습니다";
      } catch (e) {
        qc = `최종 검사는 적지 못했습니다: ${userMessage(e)}`;
      }
    return { ok: true, ...r, qc };
  } catch (e) {
    return { ok: false, error: userMessage(e) };
  }
}

export type QcInfo = Awaited<ReturnType<typeof quickInspectInfo>> & { me: string };

/** 최종 검사 창 열 때(작업 공정 화면 보고서 창): 자비·보험, 남은 칸, 고를 검사자 */
export async function reportQcInfoAction(roId: string, phone: Mode = "board"): Promise<R<{ info: QcInfo }>> {
  try {
    const { db, actor } = await reporter(phone);
    return { ok: true, info: { ...(await quickInspectInfo(db, roId)), me: actor.id } };
  } catch (e) {
    return { ok: false, error: userMessage(e) };
  }
}

/** 최종 검사(일반 자비 차): 고른 검사자로 합격. 보험 차는 창이 정식 검사 화면으로 보낸다 */
export async function reportQcAction(roId: string, inspector: string): Promise<R<{ result: "passed" | "pending" }>> {
  try {
    const { db, actor } = await reporter("board");
    return { ok: true, result: await quickInspect(db, actor, roId, inspector, "report") };
  } catch (e) {
    return { ok: false, error: userMessage(e) };
  }
}

export async function reportMediaRemoveAction(roId: string, key: string, path: string, phone: Mode = false): Promise<R<object>> {
  try {
    const { db, actor, by } = await reporter(phone);
    await removeReportMedia(db, actor, by, roId, key, path);
    return { ok: true };
  } catch (e) {
    return { ok: false, error: userMessage(e) };
  }
}

/** 휴일 반납 위치(대표 2026-12-14): 결과보고서 창 '반납 위치' 줄 */
export async function returnLoadAction(roId: string, phone: Mode = false): Promise<R<{ view: ReturnView }>> {
  try {
    const { db } = await reporter(phone);
    return { ok: true, view: await loadReturn(db, roId) };
  } catch (e) {
    return { ok: false, error: userMessage(e) };
  }
}

export async function returnSaveAction(roId: string, input: { kind: "holiday" | "business"; zone: string; spot: string }, phone: Mode = false): Promise<R<{ view: ReturnView }>> {
  try {
    const { db, actor, by } = await reporter(phone);
    await saveReturn(db, actor, by, roId, input);
    return { ok: true, view: await loadReturn(db, roId) };
  } catch (e) {
    return { ok: false, error: userMessage(e) };
  }
}

export async function returnPhotoAction(form: FormData): Promise<R<{ view: ReturnView }>> {
  try {
    const { db, actor, by } = await reporter(form.get("phone") === "board" ? "board" : form.get("phone") === "1");
    const file = form.get("file");
    if (!(file instanceof Blob)) throw new UserError("사진을 고르지 않았습니다");
    const roId = String(form.get("roId") ?? "");
    await addReturnPhoto(db, actor, by, roId, new Uint8Array(await file.arrayBuffer()));
    return { ok: true, view: await loadReturn(db, roId) };
  } catch (e) {
    return { ok: false, error: userMessage(e) };
  }
}

export async function returnPhotoRemoveAction(roId: string, path: string, phone: Mode = false): Promise<R<{ view: ReturnView }>> {
  try {
    const { db, actor, by } = await reporter(phone);
    await removeReturnPhoto(db, actor, by, roId, path);
    return { ok: true, view: await loadReturn(db, roId) };
  } catch (e) {
    return { ok: false, error: userMessage(e) };
  }
}

/** 차량번호 → 견적 항목 창(금액 없음). 이름을 안 골라도 본다 */
export async function estimateLoadAction(roId: string, phone = false): Promise<R<{ est: TabletEstimate }>> {
  try {
    const user = await requireUser();
    const db = await getDb();
    const cfg = await loadTablet(db);
    if (phone) phoneId(cfg, user);
    else if (!tabletAllowed(cfg, user)) throw new UserError("이 계정은 작업장 태블릿으로 쓰지 않습니다(설정 › 작업장 태블릿)");
    return { ok: true, est: await tabletEstimate(db, roId) };
  } catch (e) {
    return { ok: false, error: userMessage(e) };
  }
}

/** 확인 창 단추: 이 차가 맞음 · 그 차로 옮기기 · 빼기 */
export async function plateResolveAction(roId: string, paths: string[], action: "ok" | "move" | "drop", toRo = "", toKey = "", phone: Mode = false): Promise<R<{ groups: PlateGroup[] }>> {
  try {
    const { db, actor, by } = await reporter(phone);
    if (!mayReport(actor)) throw new UserError("결과보고서는 작업자·공장장이 고칩니다");
    await resolvePlate(db, actor, by, roId, paths, action, toRo || undefined, toKey || undefined);
    return { ok: true, groups: await plateSuspects(db, roId) };
  } catch (e) {
    return { ok: false, error: userMessage(e) };
  }
}
