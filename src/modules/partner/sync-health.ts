// 테크베이 연결 점검(대표 2026-12-07 "상품화·관제가 막히거나 예고 없이 업데이트될 때 바로 대응").
// 상품화 앱과 관제를 한 번씩 읽어 로그인·목록·상세 모양을 확인하고 초록(정상)·노랑(살펴볼 것)·빨강(멈춤)으로 보인다.
// 매일 정한 시각(영업일)에 저절로 하고, 초록이 아니면 대표에게 알린다. 설정 › 테크베이 › 연결에서 '지금 점검'도 할 수 있다.
// 읽기만 한다(상품화 앱·관제에 아무것도 보내지 않음).
import { eq, inArray, like, sql } from "drizzle-orm";
import type { Db } from "@/db/client";
import { appConfig, workReport } from "@/db/schema";
import { can } from "@/modules/auth/permissions";
import type { Role } from "@/modules/auth/roles";
import { loadShopCalendar } from "@/modules/platform/calendar";
import { isBusinessDay } from "@/modules/platform/business-days";
import { writeAudit } from "@/modules/platform/audit";
import { UserError } from "@/modules/platform/errors";
import { notifyRole } from "@/modules/platform/notify";
import { seoulDate, seoulDateTime } from "@/modules/platform/time";
import { RscLoginBlocked, RscShapeError } from "./rsc";
import { followMissing, followOpts, followState } from "./rsc-follow-state";
import { rscClient, rscInfo } from "./rsc-service";
import { TechbayShapeError } from "./techbay";
import { josa } from "@/modules/platform/josa";

const KEY = "techbay-health";
type Actor = { id: string; roles: Role[] };
export type Level = "ok" | "warn" | "stop";
export type HealthRow = { name: string; level: Level; msg: string };
export type Health = { at: string; rows: HealthRow[]; by: "auto" | "manual" };
/** at: 매일 점검 시각("06:00", 빈 값 = 하지 않음) */
export type HealthConf = { at: string; last?: Health | null; lastDay?: string | null };
/** 매일 점검(일상점검) 처음 시각: 출근 전에 끝나게 06:00(대표 2026-12-12) */
export const HEALTH_DEFAULT_AT = "06:00";
const HM = /^([01]\d|2[0-3]):[0-5]\d$/;

async function load(db: Db): Promise<HealthConf> {
  const [c] = await db.select({ data: appConfig.data }).from(appConfig).where(eq(appConfig.key, KEY));
  const d = (c?.data ?? {}) as Partial<HealthConf>;
  return { at: typeof d.at === "string" && (d.at === "" || HM.test(d.at)) ? d.at : HEALTH_DEFAULT_AT, last: d.last ?? null, lastDay: d.lastDay ?? null };
}
async function save(db: Db, patch: Partial<HealthConf>, by: string | null) {
  const data = JSON.parse(JSON.stringify(patch)) as Record<string, unknown>;
  await db
    .insert(appConfig)
    .values({ key: KEY, data, updatedBy: by })
    .onConflictDoUpdate({ target: appConfig.key, set: { data: sql`${appConfig.data} || excluded.data`, updatedBy: by, updatedAt: new Date() } });
}

export const levelOf = (rows: HealthRow[]): Level => (rows.some((r) => r.level === "stop") ? "stop" : rows.some((r) => r.level === "warn") ? "warn" : "ok");

/** 상품화 앱: 로그인·두 목록·주문 상세 한 건 모양 */
async function checkTechbay(db: Db, f?: typeof fetch): Promise<HealthRow> {
  const { techbayClient, techbayStatus } = await import("./service");
  const st = await techbayStatus(db);
  if (!st.connected) return { name: "상품화 앱", level: "stop", msg: "로그인이 끊겨 있습니다. 설정 › 테크베이 › 연결에서 인증번호로 다시 로그인하세요" };
  try {
    const c = await techbayClient(db, null, f);
    const req = await c.listBrief("requested");
    const rec = req ? await c.listBrief("reception_completed") : null;
    if (!req || !rec) return { name: "상품화 앱", level: "stop", msg: "로그인이 끊겼습니다. 인증번호로 다시 로그인하세요" };
    const one = req[0] ?? rec[0];
    if (one) {
      const o = await c.order(one.id);
      if (!o) return { name: "상품화 앱", level: "stop", msg: "로그인이 끊겼습니다. 인증번호로 다시 로그인하세요" };
      if (!o.items.length) return { name: "상품화 앱", level: "warn", msg: `주문 ${one.plate || one.id.slice(0, 10)}에 요청 항목이 없습니다(상품화 앱이 바뀌었는지 확인)` };
    }
    return { name: "상품화 앱", level: "ok", msg: `상품화접수 ${req.length}건 · 입고완료 ${rec.length}건 읽음` };
  } catch (e) {
    if (e instanceof TechbayShapeError) return { name: "상품화 앱", level: "stop", msg: `${e.message}. 불러오기를 멈췄습니다` };
    return { name: "상품화 앱", level: "warn", msg: e instanceof Error ? e.message.slice(0, 120) : "읽지 못함" };
  }
}

/** 관제: 로그인(멈춤 포함)·차 목록·상세 한 대 모양, 따라가기 상태·못 찾은 차 */
async function checkRsc(db: Db, f?: typeof fetch): Promise<HealthRow[]> {
  const info = await rscInfo(db);
  if (!info.username || !info.hasPassword) return [{ name: "관제", level: "warn", msg: "관제 아이디·비밀번호가 없습니다(설정 › 테크베이 › 관제시스템)" }];
  const rows: HealthRow[] = [];
  try {
    const c = await rscClient(db, f);
    const list = await c.allCars();
    if (!list.length) rows.push({ name: "관제", level: "warn", msg: "관제 차 목록이 비어 있습니다(관제가 바뀌었는지 확인)" });
    else {
      const d = await c.detail(list[0].id);
      rows.push(d.shapeWarn?.length ? { name: "관제", level: "warn", msg: `차 상세에 ${d.shapeWarn.join(", ")} 칸이 없습니다(작업자·생긴 때를 모름)` } : { name: "관제", level: "ok", msg: `차 ${list.length}대 읽음` });
    }
  } catch (e) {
    const msg = e instanceof Error ? e.message.slice(0, 140) : "읽지 못함";
    rows.push({ name: "관제", level: e instanceof RscShapeError || e instanceof RscLoginBlocked ? "stop" : "warn", msg });
  }
  const [o, st, miss] = await Promise.all([followOpts(db), followState(db), followMissing(db)]);
  if (o.on) {
    if (st.shape) rows.push({ name: "관제 따라가기", level: "stop", msg: `멈춤: ${st.shape}` });
    else if ((st.fails ?? 0) >= 2) rows.push({ name: "관제 따라가기", level: "warn", msg: `잇달아 ${st.fails}번 못 읽음(마지막 성공 ${st.lastOk ? seoulDateTime(st.lastOk) : "없음"})` });
    const lost = Object.values(miss).filter((m) => m.alerted);
    if (lost.length) rows.push({ name: "관제 따라가기", level: "warn", msg: `관제에서 못 찾은 차 ${lost.length}대: ${lost.map((m) => `${m.plate}(${m.docNo})`).join(", ").slice(0, 100)}` });
    if (!rows.some((r) => r.name === "관제 따라가기")) rows.push({ name: "관제 따라가기", level: "ok", msg: st.lastOk ? `마지막으로 읽은 때 ${seoulDateTime(st.lastOk)}` : "아직 읽지 않음" });
  }
  return rows;
}

/**
 * 보내기 쪽(점검 ⑥, 우리 앱 기록만 읽음): 멈춘 결과보고서, 상품화 완료 뒤라 못 간 것(미전송), 관제 보내기 멈춘 작업자, 오래 기다리는 맡긴 최종 검사
 */
async function checkSend(db: Db, now: Date): Promise<HealthRow> {
  const reps = await db.select({ st: workReport.spState }).from(workReport).where(inArray(workReport.spState, ["failed", "late"]));
  const failed = reps.filter((r) => r.st === "failed").length;
  const late = reps.filter((r) => r.st === "late").length;
  const [tab] = await db.select({ data: appConfig.data }).from(appConfig).where(eq(appConfig.key, "work.tablet.rsc"));
  const stopped = Object.keys(((tab?.data ?? {}) as { stopped?: Record<string, string> }).stopped ?? {}).length;
  const qc = await db.select({ data: appConfig.data }).from(appConfig).where(like(appConfig.key, "qc.pending:%"));
  const hours = (await followOpts(db)).fallbackHours;
  const waiting = qc.filter((q) => now.getTime() - Date.parse(String((q.data as { at?: string })?.at ?? "")) > hours * 3600_000).length;
  const bits = [failed ? `상품화 앱 보내기 멈춘 결과보고서 ${failed}건('다시 보내기')` : "", late ? `상품화 완료 뒤라 못 간 것 있는 차 ${late}대(미전송 표시)` : "", stopped ? `관제 보내기 멈춘 작업자 ${stopped}명(본인이 내 계정에서 관제 계정 다시 저장)` : "", waiting ? `${hours}시간 넘게 기다리는 맡긴 최종 검사 ${waiting}건` : ""].filter(Boolean);
  return bits.length ? { name: "보내기", level: "warn", msg: bits.join(" · ") } : { name: "보내기", level: "ok", msg: "멈춘 보내기 없음" };
}

/** 점검 한 번(읽기만). 결과를 남기고 돌려준다 */
export async function runHealthCheck(db: Db, by: "auto" | "manual", now = new Date(), f?: typeof fetch): Promise<Health> {
  // 주소(대표 2026-12-12): 화면 프로그램 파일을 지난번과 비교해 주소·경로가 바뀌었으면 미리 바꾼다(읽기만)
  const addr = await import("./endpoint-guard").then((m) => m.endpointHealthRows(db, now, f)).catch((e) => [{ name: "주소", level: "warn" as const, msg: e instanceof Error ? e.message.slice(0, 120) : "확인 못 함" }]);
  const rows = [...addr, await checkTechbay(db, f), ...(await checkRsc(db, f)), await checkSend(db, now)];
  const h: Health = { at: now.toISOString(), rows, by };
  await save(db, { last: h }, null);
  await writeAudit(db, { actorId: null, action: "techbay.health", entityType: "app_config", entityId: KEY, after: { by, level: levelOf(rows), rows } });
  return h;
}

/** 설정 화면: 마지막 점검과 매일 점검 시각 */
export async function healthInfo(db: Db) {
  return load(db);
}

/** '지금 점검'(대표·공장장·상담원) */
export async function healthCheckNow(db: Db, actor: Actor, now = new Date(), f?: typeof fetch) {
  if (!can(actor, "portal.order") && !can(actor, "settings.edit")) throw new UserError("연결 점검은 대표·공장장·상담원이 합니다");
  return runHealthCheck(db, "manual", now, f);
}

/** 매일 점검 시각 바꾸기(대표). 빈 값이면 하지 않는다 */
export async function healthSettings(db: Db, actor: Actor, at: string) {
  if (!can(actor, "settings.edit")) throw new UserError("매일 점검 시각은 대표가 정합니다");
  const v = at.trim();
  if (v && !HM.test(v)) throw new UserError("점검 시각은 '06:00'처럼 시:분으로 적어 주세요(비우면 하지 않음)");
  await save(db, { at: v }, actor.id);
  await writeAudit(db, { actorId: actor.id, action: "techbay.health_settings", entityType: "app_config", entityId: KEY, after: { at: v || null } });
}

/** 미니 PC 1분 보고마다: 영업일 정한 시각이 지났고 오늘 아직 안 했으면 점검하고, 초록이 아니면 대표에게 알린다 */
export async function healthTick(db: Db, now = new Date(), f?: typeof fetch) {
  const c = await load(db);
  if (!c.at) return;
  const day = seoulDate(now);
  if (c.lastDay === day) return;
  if (seoulDateTime(now).slice(11, 16) < c.at) return;
  if (!isBusinessDay(await loadShopCalendar(db), day)) return;
  await save(db, { lastDay: day }, null);
  const h = await runHealthCheck(db, "auto", now, f);
  const lv = levelOf(h.rows);
  if (lv !== "ok") {
    const bad = h.rows.filter((r) => r.level !== "ok");
    await notifyRole(db, "owner", `테크베이 연결 점검 ${lv === "stop" ? "빨강(멈춤)" : "노랑(살펴볼 것)"}: ${bad.map((r) => `${r.name} ${r.msg}`).join(" / ").slice(0, 220)}`, `tb-health-${day}`, "/settings/techbay");
    if (lv === "stop") await notifyRole(db, "plant_manager", `테크베이 연결 점검 빨강: ${bad.map((r) => r.name).join("·")}${josa(bad.map((r) => r.name).join("·"), "이")} 멈췄습니다. ? 도움말 '막혔을 때' 순서로 처리하세요`, `tb-health-pm-${day}`, "/settings/techbay");
  }
}
