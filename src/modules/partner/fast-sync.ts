// 빠른 확인(대표 2026-12-12 "상품앱과 관제도 그렇게 하면 안되나?", "상호 부담이 없어야 하는데?", "근무시간은 모두 퇴근한 시각까지").
// 우리 서버 한 곳만(기기 수와 상관없이) 가벼운 주소 하나를 짧은 간격으로 보고, 바뀐 것이 보이면 그것만 곧바로 읽는다.
//  - 관제: 작업 보드(/api/kanban, 관제 화면이 10초마다 읽는 것과 같은 주소) → 지문이 바뀐 관제 차와 짝인 우리 차만 상세(rscFollowCars)
//  - 상품화: 단계별 건수(/reconditioning_orders_counts/) → 응답이 달라졌을 때만 주문 상태 읽기·새 주문 감시를 바로(techbayWatchTick force)
// 부담 막기: 근무 시간(출퇴근 기록, workNow)에만, 진행 중인 차·주문이 있을 때만, 주소 멈춤(endpoint-guard) 중엔 쉼,
// 실패·느린 답이면 간격을 늘리고(fastWait), 시간당 한도를 넘으면 그 시간 남은 동안 쉰다. 평소 읽기(1분 틱의 간격)는 그대로 안전망.
// 상태는 서버 메모리에만 둔다(5초마다 DB 에 쓰지 않게). 서버를 다시 켜면 첫 확인은 기준만 잡는다.
import type { Db } from "@/db/client";
import { notifyRole } from "@/modules/platform/notify";
import { seoulDate, seoulDateTime } from "@/modules/platform/time";
import { epHeld } from "./endpoint-conf";
import { changedCars, countsPrint, fastWait, hourCount, kanbanPrints, type KanbanCar } from "./fast-sync-rules";
import { RscError } from "./rsc";
import { loadSync, workNow } from "./sync-timing";
import { takeRscSync } from "./rsc-sync-queue";
import type { SyncTiming } from "./sync-timing-rules";

export type FastSide = {
  /** 다음 확인 때(ms) */
  next: number;
  fails: number;
  lastMs: number;
  lastAt: string | null;
  lastOk: string | null;
  /** 바뀐 것을 보고 곧바로 읽은 때 */
  lastHit: string | null;
  err: string | null;
  /** 지금 쉬는 까닭(없으면 확인 중) */
  why: string | null;
  hour: { hour: string; n: number };
  /** 서버 켠 뒤 확인 횟수·바뀜을 본 횟수 */
  total: number;
  hits: number;
};
type Mem = { rsc: FastSide; sp: FastSide; prints: Map<number, KanbanCar> | null; counts: string | null; busy: boolean; conf: SyncTiming | null; confAt: number; work: boolean; workAt: number; timer?: ReturnType<typeof setInterval> };

const side = (): FastSide => ({ next: 0, fails: 0, lastMs: 0, lastAt: null, lastOk: null, lastHit: null, err: null, why: null, hour: { hour: "", n: 0 }, total: 0, hits: 0 });
const G = globalThis as unknown as { __fastSync?: Mem };
const mem = (): Mem => (G.__fastSync ??= { rsc: side(), sp: side(), prints: null, counts: null, busy: false, conf: null, confAt: 0, work: false, workAt: 0 });

/** 시험용: 메모리 비우기 */
export function resetFastSync() {
  const t = G.__fastSync?.timer;
  G.__fastSync = undefined;
  if (t) mem().timer = t;
}
/** 설정 화면 표시용 */
export function fastSyncState() {
  const m = mem();
  return { rsc: { ...m.rsc }, sp: { ...m.sp } };
}

/** 설정·근무 시간은 30초에 한 번만 다시 읽는다(5초 틱마다 DB 를 보지 않게) */
async function ctx(db: Db, now: Date) {
  const m = mem();
  if (!m.conf || now.getTime() - m.confAt > 30_000) {
    m.conf = await loadSync(db);
    m.confAt = now.getTime();
    m.work = await workNow(db, m.conf, now);
    m.workAt = now.getTime();
  }
  return { t: m.conf, work: m.work };
}

const hourKey = (now: Date) => seoulDateTime(now).slice(0, 13);
const nextHour = (now: Date) => {
  const d = new Date(now.getTime());
  d.setUTCMinutes(60, 0, 0);
  return d.getTime();
};

/** 확인해도 되나(간격·근무 시간·한도). 안 되면 까닭을 적고 false */
function gate(s: FastSide, base: number, t: SyncTiming, work: boolean, now: Date) {
  if (now.getTime() < s.next) return false;
  if (base <= 0) {
    s.why = "꺼짐";
    s.next = now.getTime() + 60_000;
    return false;
  }
  if (!work) {
    s.why = "쉬는 시간(평소 간격만)";
    s.next = now.getTime() + 60_000;
    return false;
  }
  s.hour = hourCount(s.hour, hourKey(now));
  if (s.hour.n >= t.fast.hour) {
    s.why = `시간당 한도 ${t.fast.hour}번`;
    s.next = nextHour(now);
    return false;
  }
  return true;
}
function rest(s: FastSide, why: string, now: Date, ms = 60_000) {
  s.why = why;
  s.next = now.getTime() + ms;
}
function begin(s: FastSide, now: Date) {
  s.why = null;
  s.hour = { ...s.hour, n: s.hour.n + 1 };
  s.total++;
  s.lastAt = now.toISOString();
}
function end(s: FastSide, base: number, ok: boolean, ms: number, now: Date, err?: string) {
  s.lastMs = ms;
  if (ok) {
    s.fails = 0;
    s.err = null;
    s.lastOk = now.toISOString();
  } else {
    s.fails++;
    s.err = (err ?? "읽지 못함").slice(0, 160);
  }
  s.next = now.getTime() + fastWait(base, s.fails, ms) * 1000;
}

async function rscSide(db: Db, t: SyncTiming, work: boolean, now: Date, f?: typeof fetch) {
  const m = mem();
  const s = m.rsc;
  if (!gate(s, t.fast.rsc, t, work, now)) return;
  const { followOpts } = await import("./rsc-follow-state");
  const { rscInfo, rscClient } = await import("./rsc-service");
  const { rscHasOpen, rscFollowCars } = await import("./rsc-follow");
  if (!(await followOpts(db)).on) return rest(s, "관제 따라가기 꺼짐", now);
  const info = await rscInfo(db);
  if (!info.username || !info.hasPassword) return rest(s, "관제 계정 없음", now);
  if (await epHeld(db, "rsc")) return rest(s, "관제 주소 확인 중(멈춤)", now);
  if (!(await rscHasOpen(db))) return rest(s, "진행 중인 차 없음", now);
  begin(s, now);
  const t0 = Date.now();
  try {
    const c = await rscClient(db, f);
    const data = await c.kanban();
    const ms = Date.now() - t0;
    const prints = kanbanPrints(data);
    if (!prints) {
      end(s, t.fast.rsc, false, ms, now, "관제 작업 보드 모양이 바뀜");
      // 빠른 확인만 멈춘다(평소 읽기는 그대로). 대표에게 하루 한 번
      s.next = now.getTime() + 60 * 60_000;
      s.why = "모양 바뀜(한 시간 쉼)";
      await notifyRole(db, "owner", "관제 작업 보드 모양이 바뀌어 빠른 확인을 멈췄습니다. 평소 간격 읽기는 그대로 합니다", `fast-rsc-shape-${seoulDate(now)}`, "/settings/techbay?tab=sync");
      return;
    }
    const before = m.prints;
    const changed = changedCars(before, prints);
    m.prints = prints;
    end(s, t.fast.rsc, true, ms, now);
    if (changed.length) {
      const plates = changed.map((id) => prints.get(id)?.plate || before?.get(id)?.plate || "").filter(Boolean);
      const r = await rscFollowCars(db, changed, plates, now, f);
      if (r.read) {
        s.hits++;
        s.lastHit = now.toISOString();
      }
      // 관제 출고된 차(대표 2026-12-21): 남은 칸 닫고 상품화 상태 바로 읽어 검사·출고까지 곧바로
      if (r.ro?.length) await (await import("@/modules/repair/techbay-auto-out")).rscOutSeen(db, r.ro, now, f).catch(() => 0);
      // 공정·작업 기록이 바뀌면 DB 쪽 알림(작업 보드 실시간 반영)이 화면에 밀어 준다
    }
  } catch (e) {
    end(s, t.fast.rsc, false, Date.now() - t0, now, e instanceof RscError || e instanceof Error ? e.message : "읽지 못함");
  }
}

async function spSide(db: Db, t: SyncTiming, work: boolean, now: Date, f?: typeof fetch) {
  const m = mem();
  const s = m.sp;
  if (!gate(s, t.fast.sp, t, work, now)) return;
  const { techbayFastReady, techbayClient, techbayWatchTick } = await import("./service");
  const why = await techbayFastReady(db, now);
  if (why) return rest(s, why, now);
  if (await epHeld(db, "tb")) return rest(s, "상품화 주소 확인 중(멈춤)", now);
  begin(s, now);
  const t0 = Date.now();
  try {
    const c = await techbayClient(db, null, f);
    const r = await c.counts();
    const ms = Date.now() - t0;
    if (!r) {
      end(s, t.fast.sp, false, ms, now, "로그인 끊김");
      m.counts = null;
      return;
    }
    const p = countsPrint(r.data);
    const before = m.counts;
    m.counts = p;
    end(s, t.fast.sp, true, ms, now);
    if (before && before !== p) {
      s.hits++;
      s.lastHit = now.toISOString();
      await techbayWatchTick(db, now, f, true);
    }
  } catch (e) {
    end(s, t.fast.sp, false, Date.now() - t0, now, e instanceof Error ? e.message : "읽지 못함");
  }
}

/** 5초마다(startFastSync). 앞 확인이 아직 안 끝났으면 건너뛴다 */
export async function fastSyncTick(db: Db, now = new Date(), f?: typeof fetch) {
  const m = mem();
  if (m.busy) return;
  m.busy = true;
  try {
    const { t, work } = await ctx(db, now);
    // 칸이 생기거나 바뀐 차(작업 지시서 만들기·변경 견적 잇기)는 그 차만 관제를 읽어 맞춘다(대표 2026-12-22).
    // 근무 시간에만(쉬는 시간엔 남겨 두었다가 근무 시간 첫 확인 때, 그 사이 3분 읽기가 우리 칸 지문으로 먼저 맞출 수 있음)
    if (work) {
      const asked = takeRscSync();
      if (asked.length) {
        const { rscSyncRo } = await import("./rsc-follow");
        for (const roId of asked) await rscSyncRo(db, roId, now, f).catch(() => null);
      }
    }
    await rscSide(db, t, work, now, f).catch(() => {});
    await spSide(db, t, work, now, f).catch(() => {});
  } finally {
    m.busy = false;
  }
}

/** 앱이 켜질 때 한 번(instrumentation.ts). 끄려면 설정 › 테크베이 › 동기화 시간에서 간격 0 */
export function startFastSync(getDb: () => Promise<Db>) {
  const m = mem();
  if (m.timer) return;
  m.timer = setInterval(() => {
    void getDb()
      .then((db) => fastSyncTick(db))
      .catch(() => {});
  }, 5000);
  m.timer.unref?.();
}
