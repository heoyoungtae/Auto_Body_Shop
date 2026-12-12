// 빠른 확인 계산(대표 2026-12-12 "상품앱과 관제도 그렇게 하면 안되나?", "상호 부담이 없어야 하는데?").
// 관제: 관제 화면이 10초마다 읽는 작업 보드(/api/kanban) 한 번 → 차마다 지문 → 바뀐 차만 상세를 읽는다.
// 상품화: 상품화 앱 화면이 쓰는 단계별 건수(/reconditioning_orders_counts/) 한 번 → 응답이 통째로 달라졌을 때만 상태 읽기.
// 응답 칸의 뜻은 짐작하지 않는다(대표 2026-12-11 원칙): 관제는 차 번호(vehicle_id)·번호판(car_number)·경과 분(elapsed_*)만 알아보고
// 나머지는 통째로 지문에 넣는다. 상품화 건수는 칸을 하나도 읽지 않고 통째로 비교한다.
import { createHash } from "node:crypto";

const sha = (x: unknown) => createHash("sha1").update(JSON.stringify(x)).digest("base64url");

/** 키 순서와 상관없이 같은 값이면 같은 글(지문용) */
function stable(x: unknown): unknown {
  if (Array.isArray(x)) return x.map(stable);
  if (x && typeof x === "object")
    return Object.keys(x as Record<string, unknown>)
      .sort()
      .map((k) => [k, stable((x as Record<string, unknown>)[k])]);
  return x;
}

export type KanbanCar = { plate: string; print: string };
/** 1분마다 저절로 늘어나는 칸(경과 분)은 지문에서 뺀다. 그대로 두면 모든 차가 매분 '바뀜'이 된다 */
const TICKING = /^elapsed/;

/**
 * 작업 보드 답 → 관제 차 번호마다 지문. 모양이 다르면(columns·sections·cards 또는 카드의 vehicle_id 없음) null:
 * 빠른 확인만 멈추고 평소 읽기(차 상세)는 그대로 둔다
 */
export function kanbanPrints(data: unknown): Map<number, KanbanCar> | null {
  const cols = (data as { columns?: unknown } | null)?.columns;
  if (!Array.isArray(cols)) return null;
  const cards = new Map<number, { plate: string; parts: unknown[] }>();
  for (const c of cols) {
    const col = (c ?? {}) as { id?: unknown; sections?: unknown };
    if (!Array.isArray(col.sections)) return null;
    for (const s of col.sections) {
      const sec = (s ?? {}) as { id?: unknown; cards?: unknown };
      if (!Array.isArray(sec.cards)) return null;
      for (const k of sec.cards) {
        const card = (k ?? {}) as Record<string, unknown>;
        const id = Number(card.vehicle_id);
        if (!Number.isInteger(id) || id <= 0) return null;
        const rest = Object.fromEntries(Object.entries(card).filter(([key]) => !TICKING.test(key)));
        const car = cards.get(id) ?? { plate: typeof card.car_number === "string" ? card.car_number : "", parts: [] };
        // 어느 칸·묶음에 있는지도 바뀜이다(자리를 옮긴 것)
        car.parts.push([String(col.id ?? ""), String(sec.id ?? ""), stable(rest)]);
        cards.set(id, car);
      }
    }
  }
  const out = new Map<number, KanbanCar>();
  for (const [id, c] of cards) out.set(id, { plate: c.plate, print: sha(c.parts.map((p) => JSON.stringify(p)).sort()) });
  return out;
}

/** 지난번과 달라진 관제 차 번호(새로 생김·바뀜·보드에서 빠짐). 지난번이 없으면(서버 켠 뒤 처음) 비교하지 않고 빈 목록 */
export function changedCars(prev: Map<number, KanbanCar> | null, next: Map<number, KanbanCar>): number[] {
  if (!prev) return [];
  const out = new Set<number>();
  for (const [id, c] of next) if (prev.get(id)?.print !== c.print) out.add(id);
  for (const id of prev.keys()) if (!next.has(id)) out.add(id);
  return [...out].sort((a, b) => a - b);
}

/** 상품화 건수 지문(통째로) */
export const countsPrint = (data: unknown) => sha(stable(data));

/** 느린 답: 이보다 오래 걸리면 다음 간격을 두 배로(상대 서버가 바쁠 때 덜 두드리기) */
export const SLOW_MS = 3000;
/** 늘린 간격의 끝(초) */
export const FAST_WAIT_MAX = 300;

/** 다음 확인까지 기다릴 초: 실패가 이어지면 2·4·8…배(최대 5분), 답이 느렸으면 두 배 */
export function fastWait(baseSec: number, fails: number, lastMs: number) {
  if (baseSec <= 0) return 0;
  let w = baseSec * 2 ** Math.min(Math.max(0, fails), 5);
  if (lastMs > SLOW_MS) w *= 2;
  return Math.min(Math.max(baseSec, FAST_WAIT_MAX), w);
}

/** 시간당 한도: 같은 시(서울 시각 "YYYY-MM-DD HH")면 더하고, 시가 바뀌면 0부터 */
export function hourCount(prev: { hour: string; n: number } | undefined, hour: string) {
  return prev && prev.hour === hour ? prev : { hour, n: 0 };
}
