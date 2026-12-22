import { describe, expect, it } from "vitest";
import { bodyAutoPlan, bodyMoves, type BodyCellIn } from "@/modules/repair/body-auto";
import { aheadOf, cellStat, DEFAULT_AHEAD } from "@/modules/repair/parts-task";

const T = (s: string) => new Date(s);
let n = 0;
const cell = (part: string, process: string, start: string | null, end: string | null, by: string | null = "kim", eb: string | null = by, wp: string | null = null): BodyCellIn => ({
  id: `c${++n}`,
  part,
  process,
  startedAt: start ? T(start) : null,
  startedBy: start ? by : null,
  assignee: start ? by : null,
  endedAt: end ? T(end) : null,
  endedBy: end ? eb : null,
  workplaceId: wp,
});

describe("차체 탈거·장착 자동(대표 2026-12-22)", () => {
  it("125나9499 실제 기록: 탈거 끝 = 차체 판금 첫 시작, 장착 = 차체 도장 끝 뒤 다음 장착 시작(도어캐치)", () => {
    const p = bodyAutoPlan([
      cell("차체", "detach", null, null),
      cell("차체", "assemble", null, null),
      cell("차체", "sheet", "2026-12-01T06:40:21.757Z", "2026-12-01T07:55:40.697Z", "kim"),
      cell("차체", "putty", "2026-12-01T23:43:34.316Z", "2026-12-02T02:40:05.351Z", "dong"),
      cell("차체", "paint", "2026-12-02T04:26:03.863Z", "2026-12-02T05:57:42.056Z", "choi"),
      cell("뒷범퍼", "detach", "2026-12-01T06:40:21.751Z", "2026-12-01T07:22:34.225Z", "kim", "kim", "wp1"),
      cell("뒷범퍼", "assemble", "2026-12-01T07:22:34.242Z", "2026-12-01T07:56:50.586Z", "dong"),
      cell("도어캐치", "detach", "2026-12-01T06:40:21.761Z", "2026-12-01T07:55:40.833Z", "kim"),
      cell("도어캐치", "assemble", "2026-12-02T07:25:02.525Z", "2026-12-02T07:25:22.779Z", "kim", "kim", "wp2"),
    ]);
    expect(p.detach).toEqual({ startedAt: T("2026-12-01T06:40:21.751Z"), startedBy: "kim", workplaceId: "wp1", endedAt: T("2026-12-01T06:40:21.757Z"), endedBy: "kim" });
    expect(p.assemble).toEqual({ startedAt: T("2026-12-02T07:25:02.525Z"), startedBy: "kim", workplaceId: "wp2", endedAt: T("2026-12-02T07:25:22.779Z"), endedBy: "kim" });
  });

  it("탈거: 첫 시작~마지막 끝, 다른 파츠가 남았으면 끝 없음", () => {
    const base = [cell("차체", "detach", null, null), cell("앞범퍼", "detach", "2026-12-22T01:00:00Z", "2026-12-22T01:20:00Z", "a"), cell("뒷범퍼", "detach", "2026-12-22T01:05:00Z", null, "b")];
    expect(bodyAutoPlan(base).detach).toMatchObject({ startedAt: T("2026-12-22T01:00:00Z"), startedBy: "a", endedAt: null });
    const done = [...base.slice(0, 2), cell("뒷범퍼", "detach", "2026-12-22T01:05:00Z", "2026-12-22T01:40:00Z", "b")];
    expect(bodyAutoPlan(done).detach).toMatchObject({ endedAt: T("2026-12-22T01:40:00Z"), endedBy: "b" });
  });

  it("부품을 떼기 전에 차체 작업이 먼저 시작: 그 순간 0분, 차체 작업자", () => {
    const p = bodyAutoPlan([cell("차체", "detach", null, null), cell("차체", "putty", "2026-12-22T00:30:00Z", null, "c"), cell("앞범퍼", "detach", null, null)]);
    expect(p.detach).toMatchObject({ startedAt: T("2026-12-22T00:30:00Z"), endedAt: T("2026-12-22T00:30:00Z"), startedBy: "c", endedBy: "c" });
  });

  it("장착: 차체 도장 끝 때 진행 중인 장착이 있으면 그 순간, 먼저 시작한 작업자", () => {
    const p = bodyAutoPlan([
      cell("차체", "assemble", null, null),
      cell("차체", "paint", "2026-12-22T01:00:00Z", "2026-12-22T03:00:00Z", "p"),
      cell("앞범퍼", "assemble", "2026-12-22T02:00:00Z", null, "a", null, "wpA"),
      cell("뒷범퍼", "assemble", "2026-12-22T02:30:00Z", null, "b"),
    ]);
    expect(p.assemble).toMatchObject({ startedAt: T("2026-12-22T03:00:00Z"), startedBy: "a", workplaceId: "wpA", endedAt: null });
  });

  it("장착: 도장 안 끝났으면 대기, 끝났는데 진행 중 없으면 다음 장착까지 대기", () => {
    const paintOpen = [cell("차체", "assemble", null, null), cell("차체", "paint", "2026-12-22T01:00:00Z", null, "p"), cell("앞범퍼", "assemble", "2026-12-22T00:50:00Z", null, "a")];
    expect(bodyAutoPlan(paintOpen).assemble).toBeNull();
    const waiting = [cell("차체", "assemble", null, null), cell("차체", "paint", "2026-12-22T01:00:00Z", "2026-12-22T02:00:00Z", "p"), cell("앞범퍼", "assemble", null, null)];
    expect(bodyAutoPlan(waiting).assemble).toBeNull();
  });

  it("장착: 부품 장착이 차체 도장 끝 전에 모두 끝남 → 도장 끝 순간 0분, 마지막 장착한 사람", () => {
    const p = bodyAutoPlan([
      cell("차체", "assemble", null, null),
      cell("차체", "paint", "2026-12-22T01:00:00Z", "2026-12-22T05:00:00Z", "p"),
      cell("앞범퍼", "assemble", "2026-12-22T02:00:00Z", "2026-12-22T02:10:00Z", "a"),
      cell("뒷범퍼", "assemble", "2026-12-22T03:00:00Z", "2026-12-22T03:10:00Z", "b"),
    ]);
    expect(p.assemble).toMatchObject({ startedAt: T("2026-12-22T05:00:00Z"), endedAt: T("2026-12-22T05:00:00Z"), startedBy: "b", endedBy: "b" });
  });

  it("장착: 차체 도장 칸이 없으면 첫 장착 시작~마지막 장착 끝", () => {
    const p = bodyAutoPlan([cell("차체", "assemble", null, null), cell("앞범퍼", "assemble", "2026-12-22T02:00:00Z", "2026-12-22T02:10:00Z", "a"), cell("뒷범퍼", "assemble", "2026-12-22T02:05:00Z", "2026-12-22T02:30:00Z", "b")]);
    expect(p.assemble).toMatchObject({ startedAt: T("2026-12-22T02:00:00Z"), startedBy: "a", endedAt: T("2026-12-22T02:30:00Z"), endedBy: "b" });
  });

  it("근거 칸이 없으면 손대지 않음(파츠가 줄어 차체만 남음)", () => {
    expect(bodyAutoPlan([cell("차체", "detach", "2026-12-22T00:00:00Z", "2026-12-22T00:10:00Z")])).toEqual({ detach: undefined, assemble: undefined });
  });

  it("관제에 보낼 단계: 시작·끝·되돌리기", () => {
    const at = { startedAt: T("2026-12-22T01:00:00Z"), startedBy: "a", workplaceId: null, endedAt: null, endedBy: null };
    expect(bodyMoves({ startedAt: null, endedAt: null }, at)).toEqual(["start"]);
    expect(bodyMoves({ startedAt: null, endedAt: null }, { ...at, endedAt: T("2026-12-22T01:00:00Z") })).toEqual(["finish"]);
    expect(bodyMoves({ startedAt: at.startedAt, endedAt: T("2026-12-22T02:00:00Z") }, at)).toEqual(["reopen"]);
    expect(bodyMoves({ startedAt: at.startedAt, endedAt: T("2026-12-22T02:00:00Z") }, null)).toEqual(["reopen", "unstart"]);
    expect(bodyMoves({ startedAt: at.startedAt, endedAt: null }, at)).toEqual([]);
  });

  it("칸 구분: 파츠 2개 이상이면 차체 탈거·장착 = 자동, 관제만이 먼저", () => {
    expect(cellStat({ part: "차체", process: "detach" }, [], undefined, null, true).stat).toBe("follow");
    expect(cellStat({ part: "차체", process: "detach" }, [], undefined, null, false).stat).toBeNull();
    expect(cellStat({ part: "차체", process: "assemble", rscTaskId: 1 }, [], undefined, new Set(["paint"]), true).stat).toBe("rsc_only");
    // 파츠가 줄어도 이미 시작한 자동 칸은 자동 그대로
    expect(cellStat({ part: "차체", process: "detach", stat: "follow", startedAt: new Date() }, [], undefined, null, false).stat).toBe("follow");
    expect(cellStat({ part: "앞범퍼", process: "detach" }, [], undefined, null, true).stat).toBeNull();
  });

  it("앞 공정: 차체 탈거는 차체 판금·샌딩·도장의 앞 공정이 아님(설정으로 켤 수 있음)", () => {
    const row = [
      { id: "d", process: "detach", part: "차체", state: "wait" },
      { id: "s", process: "sheet", part: "차체", state: "wait" },
    ];
    expect(aheadOf(DEFAULT_AHEAD, row, row[1])).toEqual([]);
    expect(aheadOf({ ...DEFAULT_AHEAD, bodyDetach: true }, row, row[1]).map((x) => x.cell.id)).toEqual(["d"]);
    const bumper = [
      { id: "d", process: "detach", part: "앞범퍼", state: "wait" },
      { id: "s", process: "sheet", part: "앞범퍼", state: "wait" },
    ];
    expect(aheadOf(DEFAULT_AHEAD, bumper, bumper[1]).map((x) => x.cell.id)).toEqual(["d"]);
  });
});
