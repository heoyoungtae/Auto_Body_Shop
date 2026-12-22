import { describe, expect, it } from "vitest";
import { checkSync, isDue, isWorkTime, listMark, nextAt, normSync, slowed, SYNC_DEFAULTS } from "@/modules/partner/sync-timing-rules";
import { unchanged } from "@/modules/partner/service";

describe("동기화 시간(대표 2026-12-11)", () => {
  it("처음 값·고친 값 정리", () => {
    expect(normSync(undefined)).toEqual(SYNC_DEFAULTS);
    const t = normSync({ from: "07:30", to: "20:00", spState: { work: 1, off: 0 }, rsc: { work: 999, off: "x" }, batch: 3 });
    expect(t.from).toBe("07:30");
    expect(t.spState).toEqual({ work: 2, off: 0 });
    expect(t.rsc).toEqual({ work: 240, off: 30 });
    expect(t.batch).toBe(40);
  });
  it("예전 화면별 간격은 동기화 시간에 값이 없을 때만 쓴다(점검 ⑧)", () => {
    const t = normSync({}, { spNew: 7, rscFill: 15, floor: 1 });
    expect(t.spNew).toEqual({ work: 7, off: 7 });
    expect(t.rscFill).toEqual({ work: 15, off: 15 });
    expect(t.floor).toEqual({ work: 2, off: 2 });
    expect(normSync({ spNew: { work: 3, off: 0 } }, { spNew: 7 }).spNew).toEqual({ work: 3, off: 0 });
    expect(normSync({}, {}).floor).toEqual(SYNC_DEFAULTS.floor);
  });
  it("저장 전 검사", () => {
    const ok = { from: "08:00", to: "19:00", spState: { work: 5, off: 60 }, spDetail: { work: 5, off: 0 }, rsc: { work: 3, off: 30 }, batch: 40 };
    expect(checkSync(normSync(ok), ok)).toBeNull();
    expect(checkSync(normSync({ ...ok, rsc: { work: 1, off: 30 } }), { ...ok, rsc: { work: 1, off: 30 } })).toMatch(/2~240/);
    expect(checkSync(normSync({ ...ok, from: "19:00", to: "08:00" }), { ...ok, from: "19:00", to: "08:00" })).toMatch(/늦어야/);
    expect(checkSync(normSync({ ...ok, floor: { work: 1, off: 5 } }), { ...ok, floor: { work: 1, off: 5 } })).toMatch(/배치도/);
  });
  it("근무 시간·간격·실패 늘림", () => {
    const t = SYNC_DEFAULTS;
    expect(isWorkTime(t, "08:00", true)).toBe(true);
    expect(isWorkTime(t, "19:00", true)).toBe(false);
    expect(isWorkTime(t, "10:00", false)).toBe(false);
    const now = new Date("2026-12-11T01:00:00Z");
    const ago = (m: number) => new Date(now.getTime() - m * 60_000).toISOString();
    expect(isDue(t, "rsc", true, ago(3), 0, now)).toBe(true);
    expect(isDue(t, "rsc", true, ago(2), 0, now)).toBe(false);
    expect(isDue(t, "rsc", false, ago(20), 0, now)).toBe(false);
    expect(isDue(t, "spDetail", false, null, 0, now)).toBe(false);
    expect(slowed(t, 3, 1)).toBe(3);
    expect(slowed(t, 3, 2)).toBe(6);
    expect(slowed(t, 3, 9)).toBe(24);
    expect(slowed({ ...t, slow: false }, 3, 9)).toBe(3);
    expect(isDue(t, "rsc", true, ago(4), 2, now)).toBe(false);
    expect(nextAt(t, "rsc", true, ago(1), 0, now)!.getTime()).toBe(now.getTime() + 2 * 60_000);
    expect(nextAt(t, "spDetail", false, ago(1), 0, now)).toBeNull();
  });
  it("바뀐 것만: 목록 표시가 있으면 그것만, 없으면 간격", () => {
    expect(listMark({ hash_id: "a", revision: 7 })).toBe("revision:7");
    expect(listMark({ hash_id: "a", updated_at: "2026-12-11T01:00:00Z" })).toBe("updated_at:2026-12-11T01:00:00Z");
    expect(listMark({ hash_id: "a" })).toBe("");
    // 표시가 같아도 정한 간격이 지나면 다시 읽는다(표시 칸을 실제로 확인 못 함, 점검 ①)
    expect(unchanged({ mark: "revision:7" }, "revision:7", 99 * 60_000, 5 * 60_000)).toBe(false);
    expect(unchanged({ mark: "revision:7" }, "revision:7", 4 * 60_000, 5 * 60_000)).toBe(true);
    expect(unchanged({ mark: "revision:7" }, "revision:7", 99 * 60_000, null)).toBe(true);
    expect(unchanged({ mark: "revision:7" }, "revision:8", 0, 5 * 60_000)).toBe(false);
    expect(unchanged({}, "", 4 * 60_000, 5 * 60_000)).toBe(true);
    expect(unchanged({}, "", 6 * 60_000, 5 * 60_000)).toBe(false);
    expect(unchanged({}, "", 999 * 60_000, null)).toBe(true);
  });
});

describe("관제 그대로일 때 다시 맞추기(대표 2026-12-22, 박혀 있던 30분을 설정으로)", () => {
  it("처음 값 30분, 0은 안 함, 범위 밖은 끝값으로", () => {
    expect(normSync({}).again).toBe(30);
    expect(normSync({ again: 0 }).again).toBe(0);
    expect(normSync({ again: 1 }).again).toBe(2);
    expect(normSync({ again: 999 }).again).toBe(240);
  });
  it("저장 때 범위를 검사한다", () => {
    const base = { from: "08:00", to: "19:00", batch: 40 };
    expect(checkSync(normSync({ ...base, again: 1 }), { ...base, again: 1 })).toContain("다시 맞추기");
    expect(checkSync(normSync({ ...base, again: 10 }), { ...base, again: 10 })).toBeNull();
  });
});
