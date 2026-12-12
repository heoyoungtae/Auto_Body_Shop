// 상품화 앱·관제 주소 설정(대표 2026-12-12): 설정 › 테크베이 › 연결 '주소'.
// partner-endpoints = 대표가 정하는 값(바꾼 이력에 남음), partner-endpoints-state = 앱이 적는 상태(진단·지문·되돌릴 값, 이력에서 뺌).
import { eq, sql } from "drizzle-orm";
import type { Db } from "@/db/client";
import { appConfig } from "@/db/schema";
import { ALLOW_DEFAULT, cleanBase, pathProblem, type Sys } from "./endpoints";

export const EP_KEY = "partner-endpoints";
export const EP_STATE_KEY = "partner-endpoints-state";

export type EpAuto = {
  /** 주소가 바뀐 것을 알아채면 스스로 찾아 바꾸기(처음 켬) */
  on: boolean;
  /** 자동으로 바꿔도 되는 도메인 끝(쉼표로 여럿, 처음 prnd.co.kr) */
  allow: string;
  /** 하루에 자동으로 바꾸는 횟수 한도(처음 3) */
  perDay: number;
  /** 바꾼 뒤 이 분 안에 새 주소도 막히면 예전 주소로 되돌려 본다(처음 30) */
  rollbackMin: number;
  /** 화면 프로그램 파일 비교 간격(시간, 0 = 매일 점검 때만). 업데이트 예고가 있을 때 짧게 */
  scanHours: number;
};
export const AUTO_DEFAULTS: EpAuto = { on: true, allow: ALLOW_DEFAULT, perDay: 3, rollbackMin: 30, scanHours: 0 };

export type EpConf = {
  tb: { api?: string; paths?: Record<string, string> };
  rsc: { paths?: Record<string, string> };
  auto: EpAuto;
};

export type DiagRow = { step: string; ok: boolean | null; msg: string };
/** 자동으로 못 바꾸고 대표 확인을 기다리는 후보(경로 이름 → 새 경로, 또는 base = 새 주소) */
export type Candidate = { base?: string; paths?: Record<string, string>; why: string; at: string };
export type SysState = {
  /** 주소 문제로 보내기를 멈춰 둠(고쳐지면 풀림) */
  held?: { at: string; why: string } | null;
  diag?: { at: string; rows: DiagRow[]; verdict: string } | null;
  candidate?: Candidate | null;
  /** 마지막 자동 바꿈(되돌리기용 예전 값) */
  prev?: { base?: string; paths?: Record<string, string>; at: string; to: string } | null;
  switches?: { day: string; n: number };
  /** 바꾼 뒤 보내기는 한 건 먼저(보내져 확인되면 풀림) */
  probation?: string | null;
  finger?: { at: string; src: string[]; hash: string; bases: string[]; paths: string[] } | null;
  lastScan?: string | null;
  /** 같은 까닭으로 알림을 한 번만 */
  told?: string | null;
};
export type EpState = Partial<Record<Sys, SysState>>;

const obj = (v: unknown) => (v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {});
const num = (v: unknown, d: number, lo: number, hi: number) => (Number.isInteger(v) && (v as number) >= lo && (v as number) <= hi ? (v as number) : d);

function cleanPaths(sys: Sys, v: unknown) {
  const out: Record<string, string> = {};
  for (const [k, x] of Object.entries(obj(v))) if (typeof x === "string" && x.trim() && !pathProblem(sys, k, x)) out[k] = x.trim();
  return out;
}

export function epConfOf(raw: unknown): EpConf {
  const d = obj(raw);
  const tb = obj(d.tb);
  const a = obj(d.auto);
  const api = typeof tb.api === "string" ? cleanBase(tb.api) : null;
  return {
    tb: { ...(api ? { api } : {}), paths: cleanPaths("tb", tb.paths) },
    rsc: { paths: cleanPaths("rsc", obj(d.rsc).paths) },
    auto: {
      on: typeof a.on === "boolean" ? a.on : AUTO_DEFAULTS.on,
      allow: typeof a.allow === "string" && a.allow.trim() ? a.allow.trim() : AUTO_DEFAULTS.allow,
      perDay: num(a.perDay, AUTO_DEFAULTS.perDay, 0, 20),
      rollbackMin: num(a.rollbackMin, AUTO_DEFAULTS.rollbackMin, 5, 240),
      scanHours: num(a.scanHours, AUTO_DEFAULTS.scanHours, 0, 24),
    },
  };
}

async function read(db: Db, key: string) {
  const [c] = await db.select({ data: appConfig.data }).from(appConfig).where(eq(appConfig.key, key));
  return c?.data ?? {};
}
async function merge(db: Db, key: string, patch: Record<string, unknown>, by: string | null) {
  const data = JSON.parse(JSON.stringify(patch)) as Record<string, unknown>;
  await db
    .insert(appConfig)
    .values({ key, data, updatedBy: by })
    .onConflictDoUpdate({ target: appConfig.key, set: { data: sql`${appConfig.data} || excluded.data`, updatedBy: by, updatedAt: new Date() } });
}

export async function loadEp(db: Db): Promise<EpConf> {
  return epConfOf(await read(db, EP_KEY));
}
/** 설정 저장(바꾼 묶음 통째: tb·rsc·auto 중 준 것만) */
export async function saveEp(db: Db, patch: Partial<EpConf>, by: string | null) {
  await merge(db, EP_KEY, patch as Record<string, unknown>, by);
}
export async function loadEpState(db: Db): Promise<EpState> {
  return obj(await read(db, EP_STATE_KEY)) as EpState;
}
/** 상태 한 시스템 몫만 고친다(다른 시스템 상태는 그대로) */
export async function patchEpState(db: Db, sys: Sys, patch: Partial<SysState>) {
  const cur = (await loadEpState(db))[sys] ?? {};
  await merge(db, EP_STATE_KEY, { [sys]: { ...cur, ...patch } }, null);
}

/** 주소 문제로 상품화 앱 보내기를 멈춰 두었는지(결과보고서 보내기 차례가 실패로 닳지 않게) */
export async function epHeld(db: Db, sys: Sys) {
  return !!(await loadEpState(db))[sys]?.held;
}
