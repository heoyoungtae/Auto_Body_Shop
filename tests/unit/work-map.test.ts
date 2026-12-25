// 수리 건 작업 그림(대표 2026-12-07): 차체·탈부착·탈부착 없는 부위 나누기. 예시는 대표가 보낸 테크베이 차(요1 앞범퍼 한판도색·요2 가니시 교체·요3 사이드실 부분도색)
import { describe, expect, it } from "vitest";
import { damageStates, DEFAULT_DETACH_KINDS, inspectState, sinceText, workMapRows, type WmCell, type WmDamage, type WmLine } from "@/modules/repair/work-map";

const t0 = new Date("2026-12-07T01:00:00Z");
const cell = (id: string, part: string, process: string, lineIds: string[], st: "wait" | "doing" | "done", extra: Partial<WmCell> = {}): WmCell => ({
  id,
  part,
  process,
  lineIds,
  startedAt: st === "wait" ? null : t0,
  endedAt: st === "done" ? t0 : null,
  who: st === "wait" ? null : "박기사",
  place: "A구역",
  stat: null,
  ...extra,
});
const damages: WmDamage[] = [
  { id: "d1", seq: 1, part: "f_bumper", subPart: null },
  { id: "d2", seq: 2, part: "f_bumper", subPart: null },
  { id: "d3", seq: 3, part: "r_sill", subPart: null },
  { id: "d4", seq: 4, part: "l_f_fender", subPart: null },
];
const lines: WmLine[] = [
  { id: "l11", damageId: "d1", name: "앞범퍼 탈부착", category: "detach", laborCode: "RI-bumper" },
  { id: "l12", damageId: "d1", name: "앞범퍼 도장", category: "paint", laborCode: "PNT-bumper" },
  { id: "l21", damageId: "d2", name: "(g30) 앞범퍼 몰딩 우측", category: "part", laborCode: null },
  { id: "l35", damageId: "d3", name: "조수석 사이드실 복원", category: "restore", laborCode: "RST-sill" },
  { id: "l32", damageId: "d3", name: "조수석 사이드실 도장", category: "spot", laborCode: "SPOT" },
  { id: "l41", damageId: "d4", name: "운전석 앞펜더 판금", category: "sheet", laborCode: "SHT-fender" },
];
const cells: WmCell[] = [
  cell("a1", "앞범퍼", "detach", ["l11"], "doing"),
  cell("a2", "앞범퍼", "putty", ["l12"], "wait"),
  cell("a3", "앞범퍼", "paint", ["l12"], "wait"),
  cell("a4", "앞범퍼", "assemble", ["l11"], "wait"),
  cell("b1", "차체", "detach", ["l11"], "doing", { stat: "follow" }),
  cell("b2", "차체", "assemble", ["l11"], "wait", { stat: "follow" }),
  cell("b3", "차체", "sheet", ["l41"], "doing", { who: "최기사" }),
  cell("g1", "가니시", "detach", ["l21"], "done"),
  cell("g2", "가니시", "parts", ["l21"], "doing", { who: "김기사" }),
  cell("g3", "가니시", "assemble", ["l21"], "wait"),
  cell("e1", "기타 부품", "detach", ["l35"], "doing", { stat: "rsc_only" }),
  cell("e2", "기타 부품", "assemble", ["l35"], "wait", { stat: "rsc_only" }),
  cell("e3", "기타 부품", "putty", ["l35", "l32"], "wait"),
  cell("e4", "기타 부품", "paint", ["l32"], "wait"),
];

describe("작업 그림 나누기", () => {
  const rows = workMapRows(cells, lines, damages, { detachKinds: DEFAULT_DETACH_KINDS }, { rscPlace: new Map([["앞범퍼", "샌딩룸#12-1"]]) });
  const by = (p: string) => rows.find((r) => r.rscPart === p)!;
  it("견적에 탈부착·교체가 있는 파츠만 탈부착", () => {
    expect(by("앞범퍼").detach).toBe(true);
    expect(by("가니시").detach).toBe(true);
    expect(by("기타 부품").detach).toBe(false);
    expect(by("차체").detach).toBe(false);
    expect(by("차체").body).toBe(true);
  });
  it("떼어 있음·그림 자리: 범퍼는 빗금 자리, 작은 부품(가니시)은 그림 구역 없음", () => {
    expect(by("앞범퍼").off).toBe(true);
    expect(by("앞범퍼").mapPart).toBe("f_bumper");
    expect(by("가니시").off).toBe(true);
    expect(by("가니시").mapPart).toBeNull();
    // 작은 부품은 종류별 그림(줄 이름 '몰딩')
    expect(by("가니시").smallKind).toBe("molding");
    expect(by("앞범퍼").smallKind).toBeNull();
    // 뗀 동안 붙어 있던 부위 안 작은 자리에 빗금+차체
    expect(by("가니시").spotPart).toBe("f_bumper");
    expect(by("앞범퍼").spotPart).toBeNull();
  });
  it("견적에 없는 관제 탈착·부착은 점선(extra), 진행에는 빼고 셈", () => {
    const e = by("기타 부품");
    expect(e.tasks.detach?.mark).toBe("extra");
    expect(e.state).toBe("wait");
    expect(e.now).toEqual({ process: "putty", doing: false, since: null });
    expect(e.name).toBe("조수석 사이드실");
  });
  it("차체: 진행만 칸, 본 일(판금)의 진단 줄은 앞펜더", () => {
    const b = by("차체");
    expect(b.tasks.detach?.mark).toBe("follow");
    expect(b.damageIds).toEqual(["d4"]);
    expect(b.now?.process).toBe("sheet");
    expect(b.who).toBe("최기사");
  });
  it("자리: 관제 이동 기록이 먼저", () => {
    expect(by("앞범퍼").place).toBe("샌딩룸#12-1");
    expect(by("가니시").place).toBe("A구역");
  });
  it("교체를 탈부착으로 안 보게 설정하면 가니시는 차 그림 쪽", () => {
    const r2 = workMapRows(cells, lines, damages, { detachKinds: ["detach"] });
    expect(r2.find((r) => r.rscPart === "가니시")!.detach).toBe(false);
  });
  it("진단 줄 진행: 진행만·관제만 칸은 빼고", () => {
    const st = damageStates(rows, cells, lines);
    expect(st.get("d4")).toBe("doing");
    expect(st.get("d3")).toBe("wait");
    expect(st.get("d2")).toBe("doing");
  });
  it("걸린 시간 말", () => {
    expect(sinceText(t0, new Date(t0.getTime() + 80 * 60000))).toBe("1시간 20분째");
    expect(sinceText(t0, new Date(t0.getTime() + 25 * 60000))).toBe("25분째");
  });
  it("끝난 줄 작업자 = 마지막으로 끝낸 사람(대표 2026-12-09)", () => {
    const t1 = new Date(t0.getTime() + 3600000);
    const done = [
      cell("x1", "뒷범퍼", "detach", ["l11"], "done", { who: "이기사" }),
      cell("x2", "뒷범퍼", "paint", ["l12"], "done", { who: "정기사", endedAt: t1 }),
      cell("x3", "뒷범퍼", "assemble", ["l11"], "done", { who: "한기사" }),
    ];
    const r = workMapRows(done, lines, damages, { detachKinds: DEFAULT_DETACH_KINDS }).find((x) => x.rscPart === "뒷범퍼")!;
    expect(r.state).toBe("done");
    expect(r.who).toBe("정기사");
  });
  it("최종 검사 한 줄: 검사 전·건너뜀·마지막 회차", () => {
    expect(inspectState([], "working")).toEqual({ kind: "before" });
    expect(inspectState([], "inspecting")).toEqual({ kind: "before" });
    expect(inspectState([], "ready")).toEqual({ kind: "skipped" });
    const r = inspectState(
      [
        { round: 1, who: "공장장", result: "fail", startedAt: t0, judgedAt: t0 },
        { round: 2, who: "공장장", result: "pass", startedAt: t0, judgedAt: null },
      ],
      "ready",
    );
    expect(r).toEqual({ kind: "pass", round: 2, who: "공장장", at: t0 });
    expect(inspectState([{ round: 1, who: "김", result: null, startedAt: t0, judgedAt: null }], "inspecting").kind).toBe("doing");
  });
});

describe("같은 이름 파츠 ①·②(107서2553 도어캐치 2개, 대표 2026-12-11)", () => {
  it("관제 파츠 번호가 다르면 줄을 나눈다", () => {
    const cs = [
      cell("a", "도어캐치", "detach", [], "done", { rscPart: 1 }),
      cell("b", "도어캐치", "assemble", [], "done", { rscPart: 1 }),
      cell("c", "도어캐치", "detach", [], "done", { rscPart: 2 }),
      cell("d", "도어캐치", "assemble", [], "doing", { rscPart: 2 }),
    ];
    const r = workMapRows(cs, [], [], { detachKinds: DEFAULT_DETACH_KINDS });
    expect(r.map((x) => x.name)).toEqual(["도어캐치 #1", "도어캐치 #2"]);
    expect(r.map((x) => x.state)).toEqual(["done", "doing"]);
    expect(new Set(r.map((x) => x.key)).size).toBe(2);
  });
});

describe("칸 작업에 맞는 견적 줄만(대표 2026-12-12)", () => {
  it("도어캐치 탈착 칸에는 도장 줄을 붙이지 않는다", async () => {
    const { fitLineIds } = await import("@/modules/repair/parts-task");
    const kind = (id: string) => (id === "d" ? "detach" : id === "p" ? "paint" : id === "s" ? "sheet" : null) as never;
    expect(fitLineIds("detach", ["d", "p"], kind)).toEqual(["d"]);
    expect(fitLineIds("paint", ["d", "p"], kind)).toEqual(["p"]);
    expect(fitLineIds("putty", ["s", "p", "d"], kind)).toEqual(["s", "p"]);
    // 맞는 줄이 없으면 그대로
    expect(fitLineIds("parts", ["p"], kind)).toEqual(["p"]);
  });
});

// 대표 2026-12-25 WO-2612-0240: '뒷범퍼,리어램프 탈부착' 줄의 뒷범퍼가 램프 낱말 때문에 작은 부품(작은 네모·램프 그림)으로 나왔다
describe("뒷범퍼,리어램프 탈부착 줄은 범퍼째 떼는 것", () => {
  const dm: WmDamage[] = [{ id: "d6", seq: 6, part: "r_bumper", subPart: null }];
  const ln: WmLine[] = [
    { id: "l61", damageId: "d6", name: "뒷범퍼,리어램프 탈부착", category: "bumper", laborCode: "RI-bumper:rear" },
    { id: "l62", damageId: "d6", name: "뒷범퍼 조수석 부분 도장", category: "spot", laborCode: "SPOT-bumper" },
  ];
  const cs: WmCell[] = [
    cell("r1", "뒷범퍼", "detach", ["l61"], "done"),
    cell("r2", "뒷범퍼", "putty", ["l62"], "doing"),
    cell("r3", "뒷범퍼", "assemble", ["l61"], "wait"),
  ];
  it("차 그림 자리 = 뒷범퍼 구역, 작은 부품 아님", () => {
    const r = workMapRows(cs, ln, dm, { detachKinds: DEFAULT_DETACH_KINDS })[0];
    expect(r.mapPart).toBe("r_bumper");
    expect(r.smallKind).toBeNull();
    expect(r.spotPart).toBeNull();
    expect(r.name).toBe("뒷범퍼");
  });
});

describe("관제 파츠 이름(대표 2026-12-15 우리 앱 기준, 12-25 335부1065)", () => {
  const dm: WmDamage[] = [{ id: "c1", seq: 1, part: "f_bumper", subPart: "클래딩" }];
  const ls: WmLine[] = [
    { id: "a", damageId: "c1", name: "앞범퍼 탈부착", category: "bumper", laborCode: null },
    { id: "c", damageId: "c1", name: "앞범퍼(클래딩) 탈부착", category: "detach", laborCode: null },
    { id: "p", damageId: "c1", name: "앞범퍼(클래딩) 도장", category: "spot", laborCode: null },
  ];
  it("관제에 있는 파츠는 진단 이름이 아니라 관제 이름, 앱에만 파츠는 진단 이름", () => {
    const rows = workMapRows(
      [
        cell("1", "앞범퍼", "detach", ["a"], "done", { rsc: true }),
        cell("2", "앞범퍼", "assemble", ["a"], "wait", { rsc: true }),
        cell("3", "가니시", "detach", ["c"], "done", { rsc: true }),
        cell("4", "가니시", "paint", ["p"], "wait", { rsc: true }),
        cell("5", "가니시", "assemble", ["c"], "wait", { rsc: true }),
      ],
      ls,
      dm,
      { detachKinds: DEFAULT_DETACH_KINDS },
    );
    expect(rows.filter((r) => !r.body).map((r) => r.name).sort()).toEqual(["가니시", "앞범퍼"]);
    const app = workMapRows([cell("1", "앞범퍼", "detach", ["c"], "done"), cell("2", "앞범퍼", "assemble", ["c"], "wait")], ls, dm, { detachKinds: DEFAULT_DETACH_KINDS });
    expect(app[0].name).toBe("앞범퍼(클래딩)");
  });
});

describe("떼는 부품 그림(대표 2026-12-25 51루1411 휠하우스가 휠 그림)", () => {
  const dm: WmDamage[] = [{ id: "d4", seq: 4, part: "l_f_fender", subPart: "클래딩" }];
  const ls: WmLine[] = [{ id: "w", damageId: "d4", name: "운전석 앞 타이어,휠하우스 탈부착", category: "detach", laborCode: null }];
  it("휠하우스 줄은 휠 그림이 아니고, 관제 도어캐치는 줄과 상관없이 캐치 그림", () => {
    const rows = workMapRows(
      [
        cell("1", "기타 부품", "detach", ["w"], "done", { rsc: true }),
        cell("2", "기타 부품", "assemble", ["w"], "wait", { rsc: true }),
        cell("3", "도어캐치", "detach", ["w"], "done", { rsc: true }),
        cell("4", "도어캐치", "assemble", ["w"], "wait", { rsc: true }),
      ],
      ls,
      dm,
      { detachKinds: DEFAULT_DETACH_KINDS },
    );
    const kinds = rows.filter((r) => !r.body).map((r) => [r.rscPart, r.smallKind]);
    expect(kinds).toContainEqual(["도어캐치", "catch"]);
    expect(kinds.find((k) => k[0] === "기타 부품")?.[1]).not.toBe("wheel");
    // 관제 기타 부품은 판(펜더)째 뗀 그림이 아니다
    expect(rows.find((r) => r.rscPart === "기타 부품")?.mapPart).toBeNull();
  });
});
