// 관제 따라 공정 진행(대표 2026-12-05)의 설정·상태. 작업 지시서(work.ts)가 '이 차는 관제를 따르나'를 묻는 곳이라
// 작업 쪽 모듈을 불러오지 않는다(서로 부르는 고리 막기).
import { and, eq, inArray } from "drizzle-orm";
import type { Db } from "@/db/client";
import { appConfig, portalOrder, repairOrder } from "@/db/schema";

const KEY = "techbay-rsc";

/** 관제 작업 이름 → 우리 공정(빈 목록 = 기다림만 기록). 처음 값은 대표와 정한 대응(2026-12-05) */
export const FOLLOW_MAP_DEFAULT: Record<string, string[]> = {
  탈거: ["detach"],
  부품: [],
  판금: ["sheet"],
  샌딩: ["putty"],
  "조색/도장": ["color", "mask", "paint", "dry"],
  장착: ["assemble"],
};

export type FollowOpts = {
  /** 테크베이 차는 관제 기록으로 공정을 진행(담당 미리 정하지 않음) */
  on: boolean;
  /** 몇 분마다 읽나 */
  every: number;
  /** 이 시간 넘게 못 읽으면 관제 차도 지금 방식(자동 배정)으로 돌아감 */
  fallbackHours: number;
  /** 상품화 앱 결과보고서 사진을 받아 작업 사진으로 둔다(작업 중에도, 요청 줄별 공정에) */
  photos: boolean;
  /** 원본 보관 기간이 지나면 긴 쪽을 이 칸(픽셀)으로 줄인다(1200~4000) */
  photoEdge: number;
  /** 원본을 출고 뒤 몇 개월 그대로 두나(0이면 받을 때 바로 줄임, 0~24) */
  photoKeepMonths: number;
  /** 사진 공정 나누기: 작업이 끝난 뒤 이 분까지 찍은 사진은 그 작업 사진(0~120, 대표 2026-12-09) */
  photoMargin: number;
  /** 함께 누름으로 보는 분: 시작~끝이 이 안이면 사진 나누기에 쓰지 않음(0~30) */
  photoBurst: number;
  /** 사진 공정 나누기: 첫 작업 시작 뒤 이 분 안(판금·샌딩·도장 시작 전)에 찍은 사진은 '작업 전'(진단)(0~60, 대표 2026-12-13) */
  photoBefore: number;
  /** 사진 공정 나누기: 올린 사람이 찍고 이 분 안에 시작한 같은 파츠 칸은 그 칸 사진(사진부터 찍고 칸을 늦게 누름, 0~180, 대표 2026-12-22) */
  photoAfter: number;
  map: Record<string, string[]>;
  /** 관제 작업자 이름 → 우리 직원 id(이름이 같으면 따로 안 적어도 됨) */
  names: Record<string, string>;
  /** 우리 앱 기준(대표 2026-12-15): 진행 중인 차는 관제 값을 받지 않고 회사 관제 계정으로 관제를 우리 칸에 맞춤 */
  appBasis: boolean;
  /** 상품화가 먼저 완료된 주문만 우리 빈 칸을 관제 값으로 채움(관제에는 안 보냄) */
  fillDone: boolean;
  /** 관제가 출고 때 저절로 끝낸 칸(작업자 없음)은 채우지 않음 */
  skipAuto: boolean;
  /** 관제를 맞췄거나 맞추지 못했을 때 알림 받는 역할 */
  fixTo: string[];
  /**
   * 관제에서만 바뀐 값을 읽을 때 미리 관제를 고치기(대표 2026-12-18: "미리 조치할 것은 없다", 처음 끔).
   * 끄면 관제에서만 바뀐 값은 받지만 않고, 관제는 작업자가 우리 앱에서 누를 때 보내기 전에 맞춘다(tablet-rsc)
   */
  fixAhead: boolean;
};
export const FOLLOW_DEFAULTS: FollowOpts = { on: true, every: 10, fallbackHours: 2, photos: true, photoEdge: 2400, photoKeepMonths: 3, photoMargin: 15, photoBurst: 3, photoBefore: 10, photoAfter: 60, map: FOLLOW_MAP_DEFAULT, names: {}, appBasis: true, fillDone: true, skipAuto: true, fixTo: ["plant_manager"], fixAhead: false };

/** shape: 관제 모양이 바뀌었거나 로그인을 멈춰 둔 까닭(대표 2026-12-07). 있으면 기다리지 않고 바로 우리 앱 방식으로 */
export type FollowState = { lastTry?: string | null; lastOk?: string | null; fails?: number; lastError?: string | null; alertedAt?: string | null; shape?: string | null };
/** 관제에서 못 찾은(또는 그 차만 못 읽은) 수리 건: 처음 못 찾은 때, 까닭, 알린 때(알린 뒤엔 그 차만 우리 앱 방식) */
export type MissingCar = { since: string; why: string; docNo: string; plate: string; alerted?: string };

type Stored = { username?: string; passwordEnc?: string | null; follow?: Partial<FollowOpts>; followState?: FollowState; followBackfilled?: Record<string, string>; followMissing?: Record<string, MissingCar>; followCache?: FollowCache };

async function stored(db: Db): Promise<Stored> {
  const [c] = await db.select({ data: appConfig.data }).from(appConfig).where(eq(appConfig.key, KEY));
  return (c?.data ?? {}) as Stored;
}

export async function followOpts(db: Db): Promise<FollowOpts> {
  const f = (await stored(db)).follow ?? {};
  return { ...FOLLOW_DEFAULTS, ...f, map: { ...FOLLOW_MAP_DEFAULT, ...(f.map ?? {}) }, names: f.names ?? {} };
}

export async function followState(db: Db): Promise<FollowState> {
  return (await stored(db)).followState ?? {};
}

/** 관제에서 못 찾은 수리 건(수리 건 id → 기록) */
export async function followMissing(db: Db): Promise<Record<string, MissingCar>> {
  return (await stored(db)).followMissing ?? {};
}

/** 바뀐 것만 처리(대표 2026-12-11): 작업 지시서마다 맞춘 관제 차 번호(목록을 매번 안 읽게)와 마지막 상세 지문 */
export type FollowCache = { listAt?: string; ids?: Record<string, number>; sig?: Record<string, { s: string; at: string; o?: string }> };
export async function followCache(db: Db): Promise<FollowCache> {
  return (await stored(db)).followCache ?? {};
}

/** 관제 값으로 소급을 마친 끝난 작업 지시서(id → 때) */
export async function followBackfilled(db: Db) {
  return (await stored(db)).followBackfilled ?? {};
}

/**
 * 지금 관제를 따르나: 켜져 있고, 관제 계정이 있고, 정한 시간 넘게 못 읽고 있지 않을 때.
 * 못 읽는 동안은 false → 관제 차도 자동 배정·담당 없음 경고가 지금처럼 돈다(백업)
 */
export async function followActive(db: Db, now = new Date()) {
  const s = await stored(db);
  const o = { ...FOLLOW_DEFAULTS, ...(s.follow ?? {}) };
  if (!o.on || !s.username || !s.passwordEnc) return false;
  const st = s.followState ?? {};
  // 관제 모양이 바뀌었거나 로그인을 멈춰 둠: 바로 우리 앱 방식(대표 2026-12-07)
  if (st.shape) return false;
  if ((st.fails ?? 0) > 0) {
    const since = Date.parse(st.lastOk ?? "") || 0;
    if (!since || now.getTime() - since > o.fallbackHours * 3600_000) return false;
  }
  return true;
}

/** 이 수리 건들 중 테크베이 주문으로 들어온 것 */
export async function techbayRoIds(db: Db, roIds: string[]): Promise<Set<string>> {
  if (!roIds.length) return new Set();
  const rows = await db
    .select({ id: repairOrder.id })
    .from(repairOrder)
    .innerJoin(portalOrder, eq(portalOrder.consultationId, repairOrder.consultationId))
    .where(and(inArray(repairOrder.id, roIds), eq(portalOrder.platform, "techbay")));
  return new Set(rows.map((r) => r.id));
}

/** 관제를 따르는 수리 건(지금 따르고 있을 때만, 아니면 빈 집합) */
export async function followedRoIds(db: Db, roIds: string[], now = new Date()) {
  if (!roIds.length || !(await followActive(db, now))) return new Set<string>();
  const tb = await techbayRoIds(db, roIds);
  // 관제에서 정한 시간 넘게 못 찾은 차는 우리 앱 방식(대표 2026-12-07 점검 2번)
  const miss = (await stored(db)).followMissing ?? {};
  for (const [id, m] of Object.entries(miss)) if (m.alerted) tb.delete(id);
  return tb;
}

/** 이 수리 건이 관제를 따르나(작업 지시서 화면 한 대용) */
export async function followsRo(db: Db, roId: string, now = new Date()) {
  return (await followedRoIds(db, [roId], now)).has(roId);
}
