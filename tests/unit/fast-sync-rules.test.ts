import { describe, expect, it } from "vitest";
import { changedCars, countsPrint, fastWait, hourCount, kanbanPrints } from "@/modules/partner/fast-sync-rules";
import { checkSync, normSync } from "@/modules/partner/sync-timing-rules";

const card = (id: number, over: Record<string, unknown> = {}) => ({ vehicle_id: id, car_number: `${id}가1234`, part_id: id * 10, status: "대기", elapsed_minutes: 3, ...over });
const board = (cards: unknown[], col = "sheet") => ({ columns: [{ id: col, sections: [{ id: "s", cards }] }] });

describe("빠른 확인 계산", () => {
  it("작업 보드 지문: 경과 분·키 순서는 무시, 상태·자리 옮김은 바뀜", () => {
    const a = kanbanPrints(board([card(1), card(2)]))!;
    expect(a.size).toBe(2);
    expect(a.get(1)!.plate).toBe("1가1234");
    const b = kanbanPrints(board([card(1, { elapsed_minutes: 9 }), Object.fromEntries(Object.entries(card(2)).reverse())]))!;
    expect(changedCars(a, b)).toEqual([]);
    const c = kanbanPrints(board([card(1, { status: "작업중" }), card(2)]))!;
    expect(changedCars(a, c)).toEqual([1]);
    const d = kanbanPrints(board([card(1), card(2)], "paint"))!;
    expect(changedCars(a, d)).toEqual([1, 2]);
    // 보드에서 빠진 차·새 차
    const e = kanbanPrints(board([card(1), card(3)]))!;
    expect(changedCars(a, e)).toEqual([2, 3]);
    // 처음은 비교하지 않음
    expect(changedCars(null, a)).toEqual([]);
  });

  it("모양이 다르면 null", () => {
    expect(kanbanPrints(null)).toBeNull();
    expect(kanbanPrints({ items: [] })).toBeNull();
    expect(kanbanPrints({ columns: [{ id: 1 }] })).toBeNull();
    expect(kanbanPrints(board([{ part_id: 1 }]))).toBeNull();
    expect(kanbanPrints({ columns: [] })!.size).toBe(0);
  });

  it("상품화 건수는 통째로 비교(키 순서 무시)", () => {
    expect(countsPrint({ a: 1, b: 2 })).toBe(countsPrint({ b: 2, a: 1 }));
    expect(countsPrint({ a: 1, b: 2 })).not.toBe(countsPrint({ a: 1, b: 3 }));
  });

  it("실패·느린 답이면 간격을 늘리고 5분에서 멈춘다", () => {
    expect(fastWait(10, 0, 100)).toBe(10);
    expect(fastWait(10, 1, 100)).toBe(20);
    expect(fastWait(10, 0, 5000)).toBe(20);
    expect(fastWait(10, 9, 100)).toBe(300);
    expect(fastWait(0, 0, 0)).toBe(0);
  });

  it("시간당 횟수는 시가 바뀌면 0부터", () => {
    expect(hourCount({ hour: "2026-12-12 10", n: 5 }, "2026-12-12 10").n).toBe(5);
    expect(hourCount({ hour: "2026-12-12 10", n: 5 }, "2026-12-12 11").n).toBe(0);
  });

  it("설정: 처음 값 관제 10초·상품화 30초·시간당 400번, 범위 밖은 거절", () => {
    expect(normSync({}).fast).toEqual({ rsc: 10, sp: 30, hour: 400 });
    expect(normSync({ fast: { rsc: 0, sp: 1, hour: 5 } }).fast).toEqual({ rsc: 0, sp: 10, hour: 30 });
    const base = { from: "08:00", to: "19:00", batch: 40 };
    expect(checkSync(normSync(base), { ...base, fast: { rsc: 3, sp: 30, hour: 400 } })).toMatch(/관제 빠른 확인/);
    expect(checkSync(normSync(base), { ...base, fast: { rsc: 10, sp: 30, hour: 10 } })).toMatch(/한도/);
    expect(checkSync(normSync(base), { ...base, fast: { rsc: 0, sp: 0, hour: 400 } })).toBeNull();
  });
});
