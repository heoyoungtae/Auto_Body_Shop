// 파츠×작업 규칙(대표 2026-12-05): 견적 줄 → 칸, 관제 학습, 관제 따라가기, 한 줄 요약
import { describe, expect, it } from "vitest";
import {
  cellStat,
  noEval,
  buildCells,
  rscPuttySkip,
  cellSummary,
  DEFAULT_PARTS_TASK,
  learn,
  lineKey,
  planFollowParts,
  rulePart,
  namedLines,
  cellKey,
  partOf,
  pairMoved,
  withMoved,
  lineTag,
  partRows,
  DEFAULT_CELL_STATS,
  type LearnSample,
} from "@/modules/repair/parts-task";

const line = (
  id: string,
  name: string,
  category: string,
  laborCode: string,
  laborMinutes: number,
  key: string,
) => ({ id, name, category, laborCode, laborMinutes, key });

describe("파츠×작업", () => {
  it("이름 규칙: 범퍼는 범퍼, 캐치·가니시·미러는 따로, 나머지 패널은 차체", () => {
    expect(lineKey({ name: "앞범퍼 도장" }, null)).toBe("f_bumper");
    expect(lineKey({ name: "운전석 앞도어 외캐치 탈부착" }, "l_f_door")).toBe(
      "l_f_door:catch",
    );
    expect(rulePart("l_f_door:catch")).toBe("도어캐치");
    expect(rulePart("f_bumper")).toBe("앞범퍼");
    expect(rulePart("l_f_door")).toBe("차체");
  });

  it("견적 줄을 파츠×작업 칸으로: 같은 파츠·작업은 한 칸, 탈부착 시간은 탈거·부착 반씩", () => {
    const cells = buildCells(
      [
        line("a", "앞범퍼 도장", "paint", "PNT-f_bumper", 120, "f_bumper"),
        line("b", "앞범퍼 탈부착", "detach", "DET-f_bumper", 40, "f_bumper"),
        line("c", "운전석 앞도어 판금", "sheet", "SHT-door", 90, "l_f_door"),
      ],
      DEFAULT_PARTS_TASK,
    );
    const at = (part: string, p: string) =>
      cells.find((c) => c.part === part && c.process === p);
    expect(at("앞범퍼", "paint")?.stdMinutes).toBe(120);
    expect(at("앞범퍼", "detach")?.stdMinutes).toBe(20);
    expect(at("앞범퍼", "assemble")?.stdMinutes).toBe(20);
    expect(at("앞범퍼", "putty")?.lineIds).toEqual(["a"]);
    expect(at("차체", "sheet")?.stdMinutes).toBe(90);
    expect(
      cells.filter((c) => c.part === "앞범퍼" && c.process === "detach"),
    ).toHaveLength(1);
    // 떼는 파츠가 있으면 차체 탈거·부착도(대표 2026-12-06), 그 탈부착 줄에 잇고 시간 0
    expect(at("차체", "detach")).toMatchObject({ lineIds: ["b"], stdMinutes: 0 });
    expect(at("차체", "assemble")).toMatchObject({ lineIds: ["b"], stdMinutes: 0 });
    const off = buildCells([line("b", "앞범퍼 탈부착", "detach", "DET-f_bumper", 40, "f_bumper")], { ...DEFAULT_PARTS_TASK, bodyDetach: false });
    expect(off.some((c) => c.part === "차체")).toBe(false);
  });

  it("도장할 때 떼는 파츠(대표 2026-12-14 62모6971): 탈부착 줄 없는 범퍼 부분 도장도 탈거·부착·차체 탈부착 칸", () => {
    const cells = buildCells([line("p", "뒷범퍼 부분도색", "spot", "SPOT-r_bumper", 60, "r_bumper")], DEFAULT_PARTS_TASK);
    const at = (part: string, p: string) => cells.find((c) => c.part === part && c.process === p);
    expect(at("뒷범퍼", "detach")).toMatchObject({ lineIds: ["p"], stdMinutes: 0 });
    expect(at("뒷범퍼", "assemble")).toMatchObject({ lineIds: ["p"], stdMinutes: 0 });
    expect(at("차체", "detach")).toBeTruthy();
    expect(buildCells([line("p", "뒷범퍼 부분도색", "spot", "SPOT-r_bumper", 60, "r_bumper")], { ...DEFAULT_PARTS_TASK, paintDetach: [] }).some((c) => c.process === "detach")).toBe(false);
    // 차체 판(도어) 도장은 고르지 않으면 그대로(도어캐치는 따로 '도어 한판 도장 때 도어캐치')
    expect(buildCells([line("d", "뒷도어 도장", "paint", "PNT-door", 60, "r_r_door")], { ...DEFAULT_PARTS_TASK, doorCatch: false }).some((c) => c.process === "detach")).toBe(false);
  });

  it("관제 기록으로 학습: 그 줄에 붙는 파츠와 작업", () => {
    const s = (tasks: string[]): LearnSample => ({
      lines: [
        { key: "l_f_door:catch", kind: "detach" },
        { key: "l_f_door", kind: "paint" },
      ],
      rsc: [
        { part: "도어캐치", tasks },
        { part: "차체", tasks: ["샌딩", "조색/도장"] },
      ],
    });
    // 캐치 줄이 없는 차도 있어야 '캐치 줄 → 도어캐치'가 우연이 아님을 안다
    const plain: LearnSample = {
      lines: [{ key: "l_f_door", kind: "paint" }],
      rsc: [{ part: "차체", tasks: ["샌딩", "조색/도장"] }],
    };
    const l = learn(
      [s(["탈거", "부착"]), s(["탈거", "부착"]), s(["부착"]), plain, plain],
      50,
    );
    expect(l.parts["l_f_door:catch"]).toMatchObject({ part: "도어캐치", n: 3 });
    expect(l.parts["l_f_door"]?.part).toBe("차체");
    expect(l.tasks["도어캐치|detach"]).toEqual({
      tasks: ["detach", "assemble"],
      n: 3,
    });
    expect(l.tasks["차체|paint"]).toEqual({ tasks: ["putty", "paint"], n: 5 });
  });

  it("관제 '차량전체'(떼어낸 부품 없는 차체)는 차체로 합쳐 배운다(대표 2026-12-06)", () => {
    const body: LearnSample = { lines: [{ key: "hood", kind: "paint" }], rsc: [{ part: "차체", tasks: ["샌딩", "조색/도장"] }] };
    const whole: LearnSample = { lines: [{ key: "hood", kind: "paint" }], rsc: [{ part: "차량전체", tasks: ["샌딩", "조색/도장"] }] };
    const l = learn([body, whole, whole], 50);
    expect(l.parts["hood"]).toMatchObject({ part: "차체", n: 3, share: 100 });
    expect(l.tasks["차체|paint"]?.n).toBe(3);
  });

  it("관제 따라가기: 끝난 칸은 끝낸 사람, 출고 때 저절로 완료는 auto, 관제에 없는 시작 전 칸은 뺌", () => {
    const t0 = new Date("2026-12-01T01:00:00Z");
    const t1 = new Date("2026-12-01T02:00:00Z");
    const cells = [
      {
        id: "c1",
        process: "detach",
        part: "앞범퍼",
        startedAt: null,
        endedAt: null,
        assignee: null,
      },
      {
        id: "c2",
        process: "assemble",
        part: "앞범퍼",
        startedAt: null,
        endedAt: null,
        assignee: null,
      },
      {
        id: "c3",
        process: "sheet",
        part: "차체",
        startedAt: null,
        endedAt: null,
        assignee: null,
      },
    ];
    const tasks = [
      {
        id: 1,
        partName: "앞범퍼",
        name: "탈거",
        status: "완료",
        startedAt: t0,
        workStartedAt: t0,
        completedAt: t1,
      },
      {
        id: 2,
        partName: "앞범퍼",
        name: "부착",
        status: "완료",
        startedAt: t1,
        workStartedAt: null,
        completedAt: t1,
      },
    ];
    const events = [
      { taskId: 1, event: "completed", worker: "김기술", auto: false, at: t1 },
      { taskId: 2, event: "completed", worker: null, auto: true, at: t1 },
    ];
    const { ups, drops } = planFollowParts(cells, tasks, events);
    expect(ups.find((u) => u.id === "c1")).toMatchObject({
      worker: "김기술",
      auto: false,
      minutes: 60,
    });
    expect(ups.find((u) => u.id === "c2")).toMatchObject({ auto: true });
    expect(drops).toEqual(["c3"]);
  });

  it("관제 대기(아무도 안 잡음)면 작업 중 아님·담당 비움, 잡은 사람이 있으면 그 사람을 따라감(대표 2026-12-11)", () => {
    const t1 = new Date("2026-12-11T02:00:00Z");
    const t2 = new Date("2026-12-11T03:00:00Z");
    // 우리 칸: 앞범퍼 부착이 앞 작업자(최송필) 이름으로 작업 중(잘못 들어감), 차체 부착은 처음 잡은 사람(최송필)
    const cells = [
      { id: "a", process: "assemble", part: "앞범퍼", startedAt: t1, endedAt: null, assignee: "u-choi", rscTaskId: 11 },
      { id: "b", process: "assemble", part: "차체", startedAt: t1, endedAt: null, assignee: "u-choi", rscTaskId: 12 },
      { id: "c", process: "assemble", part: "뒷범퍼", startedAt: null, endedAt: null, assignee: null, rscTaskId: 13 },
      { id: "p", process: "parts", part: "가니시", startedAt: null, endedAt: null, assignee: null, rscTaskId: 14 },
      { id: "d", process: "assemble", part: "도어캐치", startedAt: null, endedAt: null, assignee: null, rscTaskId: 15 },
    ];
    const base = { startedAt: t1, workStartedAt: null, completedAt: null, claimKnown: true };
    const tasks = [
      // 관제가 '진행중'으로 바꿔 두었지만 아무도 안 잡음(관제 화면 대기)
      { id: 11, partName: "앞범퍼", name: "부착", status: "진행중", ...base, claimed: false, claimedBy: null },
      // 김은주가 이어 잡음
      { id: 12, partName: "차체", name: "부착", status: "진행중", ...base, workStartedAt: t2, claimed: true, claimedBy: "김은주" },
      // 잡았는데 잡은 사람을 모름: 앞 작업자(시작 기록) 이름을 쓰지 않는다
      { id: 15, partName: "도어캐치", name: "부착", status: "진행중", ...base, workStartedAt: t2, claimed: true, claimedBy: null },
      { id: 13, partName: "뒷범퍼", name: "부착", status: "진행중", ...base, claimed: false, claimedBy: null },
      // 부품은 사람이 잡지 않는다: 예전처럼 상태로
      { id: 14, partName: "가니시", name: "부품", status: "진행중", ...base, claimed: false, claimedBy: null },
    ];
    const events = [
      { taskId: 11, event: "started", worker: "최송필", auto: false, at: t1 },
      { taskId: 12, event: "started", worker: "최송필", auto: false, at: t1 },
      { taskId: 12, event: "started", worker: "김은주", auto: false, at: t2 },
      { taskId: 13, event: "started", worker: "최송필", auto: false, at: t1 },
      { taskId: 15, event: "started", worker: "최송필", auto: false, at: t1 },
    ];
    const { ups } = planFollowParts(cells, tasks, events);
    expect(ups.find((u) => u.id === "a")).toMatchObject({ reset: true, worker: null });
    expect(ups.find((u) => u.id === "b")).toMatchObject({ follow: true, worker: "김은주", start: t2 });
    // 비어 있는 대기 칸은 건드릴 것 없음
    expect(ups.find((u) => u.id === "c")).toBeUndefined();
    expect(ups.find((u) => u.id === "d")).toMatchObject({ follow: true, worker: null, start: t2 });
    expect(ups.find((u) => u.id === "p")).toMatchObject({ start: t1 });
    expect(ups.find((u) => u.id === "p")?.reset).toBeUndefined();
    // 잡은 사람 칸이 없는 옛 응답은 예전 그대로(상태로)
    const old = planFollowParts(cells, tasks.map((t) => ({ ...t, claimKnown: undefined })), events);
    expect(old.ups.find((u) => u.id === "a")).toMatchObject({ worker: "최송필" });
    expect(old.ups.find((u) => u.id === "a")?.reset).toBeUndefined();
  });

  it("앱만 칸 기준: 견적 줄 이름에 그 작업이 적힌 칸만(대표 2026-12-14)", () => {
    const lines = [
      { id: "a", name: "앞범퍼 탈부착", category: "detach", laborCode: "RR-1" },
      { id: "b", name: "앞범퍼 도장", category: "paint", laborCode: "PNT-1" },
      { id: "c", name: "앞도어 판금", category: "sheet", laborCode: "SHT-1" },
    ];
    const partOfLine = (l: { id: string }) => (l.id === "c" ? "차체" : "앞범퍼");
    expect(namedLines({ part: "앞범퍼", process: "detach" }, lines, partOfLine).map((l) => l.id)).toEqual(["a"]);
    expect(namedLines({ part: "앞범퍼", process: "assemble" }, lines, partOfLine).map((l) => l.id)).toEqual(["a"]);
    expect(namedLines({ part: "앞범퍼", process: "paint" }, lines, partOfLine).map((l) => l.id)).toEqual(["b"]);
    // 샌딩은 규칙이 짐작으로 넣는 칸
    expect(namedLines({ part: "앞범퍼", process: "putty" }, lines, partOfLine)).toEqual([]);
    // 차체 탈거는 앞범퍼 탈부착 줄을 따라 만든 칸이라 이름이 적힌 칸이 아님
    expect(namedLines({ part: "차체", process: "detach" }, lines, partOfLine)).toEqual([]);
    expect(namedLines({ part: "차체", process: "sheet" }, lines, partOfLine).map((l) => l.id)).toEqual(["c"]);
    expect(cellKey("차량전체", "paint")).toBe(cellKey("차체", "paint"));
  });

  it("앱만 칸은 관제 작업이 모두 끝나도 저절로 끝내지 않는다(실제 작업, 대표 2026-12-14)", () => {
    const t1 = new Date("2026-12-01T02:00:00Z");
    const cells = [
      { id: "c1", process: "detach", part: "앞범퍼", startedAt: null, endedAt: null, assignee: null },
      { id: "m", process: "detach", part: "사이드미러", startedAt: null, endedAt: null, assignee: null, rscLocal: true },
    ];
    const tasks = [{ id: 1, partName: "앞범퍼", name: "탈거", status: "완료", startedAt: t1, workStartedAt: t1, completedAt: t1 }];
    const { ups, drops } = planFollowParts(cells, tasks, []);
    expect(drops).toEqual(["m"]);
    expect(ups.find((u) => u.id === "m")).toBeUndefined();
  });

  it("한 줄 요약: 파츠마다 지금(없으면 다음) 작업", () => {
    const d = new Date();
    expect(
      cellSummary([
        { part: "앞범퍼", process: "detach", startedAt: d, endedAt: d },
        { part: "앞범퍼", process: "assemble", startedAt: null, endedAt: null },
        { part: "차체", process: "putty", startedAt: d, endedAt: null },
      ]),
    ).toBe("앞범퍼 부착·차체 샌딩");
  });
});

describe("기타 부품 이름 딱지(대표 2026-12-14 358오7838)", () => {
  it("견적 줄 이름에서 작업 낱말을 떼고, 기타 부품은 한 줄이어도 딱지를 보인다", () => {
    expect(lineTag("리어램프(양쪽) 탈부착")).toBe("리어램프(양쪽)");
    expect(lineTag("앞범퍼 브라켓 교환")).toBe("앞범퍼 브라켓");
    const rows = partRows([
      { part: "기타 부품", process: "detach", rscPart: null, rscTag: "리어램프(양쪽)" },
      { part: "앞범퍼", process: "paint", rscPart: null, rscTag: "앞범퍼" },
    ]);
    expect(rows.find((r) => r.part === "기타 부품")?.tag).toBe("리어램프(양쪽)");
    expect(rows.find((r) => r.part === "앞범퍼")?.tag).toBeNull();
  });
});

describe("칸 통계·평가 구분(대표 2026-12-07)", () => {
  it("차체 탈거·부착=진행만, 차체 샌딩·도장=공통(판 수), 견적에 탈부착 없는 관제 탈거=관제만", () => {
    expect(cellStat({ part: "차체", process: "detach" }, ["detach"])).toEqual({ stat: "follow", panels: null });
    expect(cellStat({ part: "차량전체", process: "paint" }, ["paint", "paint", "detach"])).toEqual({ stat: "common", panels: 2 });
    expect(cellStat({ part: "차체", process: "putty" }, [])).toEqual({ stat: "common", panels: 1 });
    expect(cellStat({ part: "앞범퍼", process: "paint" }, ["paint"]).stat).toBeNull();
    expect(cellStat({ part: "앞범퍼", process: "detach", rscTaskId: 5 }, ["paint"]).stat).toBe("rsc_only");
    expect(cellStat({ part: "앞범퍼", process: "detach", rscTaskId: 5, statFixed: true }, ["paint"]).stat).toBeNull();
    expect(cellStat({ part: "앞범퍼", process: "detach", rscTaskId: 5 }, ["detach"]).stat).toBeNull();
    expect(cellStat({ part: "앞범퍼", process: "detach" }, ["paint"]).stat).toBeNull();
    // 교체(부품 교환)도 탈부착으로 본다(대표 2026-12-07), 설정에서 '탈부착만'이면 관제만
    expect(cellStat({ part: "가니시", process: "detach", rscTaskId: 6 }, ["part"]).stat).toBeNull();
    expect(cellStat({ part: "가니시", process: "detach", rscTaskId: 6 }, ["part"], undefined, ["detach"]).stat).toBe("rsc_only");
    expect(cellStat({ part: "차체", process: "detach" }, [], { follow: false, common: true, rscOnly: true, byLine: true }).stat).toBeNull();
    expect(cellStat({ part: "기타 부품", process: "detach", rscTaskId: 5 }, [], undefined, undefined, new Set(["차체|paint"])).stat).toBe("rsc_only");
    // 규칙이 만들 칸이면(도장할 때 떼는 파츠) 탈부착 줄이 없어도 관제만 아님
    expect(cellStat({ part: "뒷범퍼", process: "assemble", rscTaskId: 5 }, ["paint"], undefined, undefined, new Set(["뒷범퍼|assemble"])).stat).toBeNull();
    expect(noEval({ stat: "follow" }) && noEval({ stat: "rsc_only" }) && !noEval({ stat: "common" })).toBe(true);
  });
});

describe("판 줄 오판 바로잡기(대표 2026-12-14 180두8049)", () => {
  const learned = { ...DEFAULT_PARTS_TASK.learned, parts: { r_r_door: { part: "도어캐치", n: 9, share: 80 }, "r_r_door:garnish": { part: "차체", n: 9, share: 90 } } };
  it("판 줄은 배운 짝과 상관없이 차체, 작은 부품 줄은 배운 짝", () => {
    const cfg = { ...DEFAULT_PARTS_TASK, learned, useLearned: true };
    expect(partOf("r_r_door", cfg)).toEqual({ part: "차체", from: "rule" });
    expect(partOf("r_r_door:garnish", cfg).from).toBe("learned");
    expect(partOf("r_r_door", { ...cfg, panelBody: false }).part).toBe("도어캐치");
    expect(partOf("r_r_door", { ...cfg, parts: { r_r_door: "가니시" } }).part).toBe("가니시");
    // 학습 끔(처음 값): 작은 부품 줄도 이름 규칙
    expect(partOf("r_r_door:garnish", { ...cfg, useLearned: false })).toEqual({ part: "가니시", from: "rule" });
    // 램프 줄은 늘 기타 부품(05노5249 리어램프가 뒷범퍼로 감)
    expect(partOf("l_quarter:lamp", { ...cfg, learned: { ...learned, parts: { "l_quarter:lamp": { part: "뒷범퍼", n: 9, share: 90 } } } })).toEqual({ part: "기타 부품", from: "rule" });
  });
  it("같은 작업을 다른 파츠로 적은 관제 칸은 실제 작업(파츠 어긋남)", () => {
    const exp = new Set(["도어캐치|sheet", "도어캐치|paint", "가니시|parts", "차체|detach"]);
    const rsc = ["차체|sheet", "차체|paint", "차체|putty", "차체|detach", "도어캐치|detach"];
    const m = pairMoved(rsc, exp);
    expect(m.get("차체|sheet")).toBe("도어캐치|sheet");
    expect(m.get("차체|paint")).toBe("도어캐치|paint");
    expect(m.has("차체|putty")).toBe(false);
    expect(m.has("도어캐치|detach")).toBe(false);
    const w = withMoved(rsc, exp);
    expect(w.expected.has("차체|sheet")).toBe(true);
    expect(w.covered.has("도어캐치|sheet")).toBe(true);
    expect(w.covered.has("가니시|parts")).toBe(false);
  });

  // 전수 점검(대표 2026-12-14, 12월 테크베이 95대 중 어긋난 35대)에서 맞음·틀림을 확인한 실제 사례
  describe("전수 점검 실제 사례", () => {
    const own = (ls: Parameters<typeof buildCells>[0]) => new Set(buildCells(ls, DEFAULT_PARTS_TASK).map((c) => c.process));
    const exp = (ls: Parameters<typeof buildCells>[0]) => new Set(buildCells(ls, DEFAULT_PARTS_TASK).map((c) => cellKey(c.part, c.process)));
    it("62모6971 사이드스커트: 관제 기타 부품 샌딩·도장은 실제(같은 요청 줄), 탈부착 줄 없는 탈거는 관제만", () => {
      const req = [line("s1", "조수석 사이드실 판금", "sheet", "SHT-sill", 60, "r_sill"), line("s2", "조수석 사이드실 부분 도장", "spot", "SPOT-sill", 60, "r_sill")];
      const e = exp(req);
      const o = own(req);
      expect(cellStat({ part: "기타 부품", process: "putty", rscTaskId: 1 }, ["sheet", "paint"], undefined, undefined, e, o).stat).toBeNull();
      expect(cellStat({ part: "기타 부품", process: "paint", rscTaskId: 2 }, ["sheet", "paint"], undefined, undefined, e, o).stat).toBeNull();
      expect(cellStat({ part: "기타 부품", process: "detach", rscTaskId: 3 }, ["sheet", "paint"], undefined, undefined, e, o).stat).toBe("rsc_only");
      // 설정에서 끄면 예전대로 관제만
      expect(cellStat({ part: "기타 부품", process: "paint", rscTaskId: 2 }, ["paint"], { ...DEFAULT_CELL_STATS, byLine: false }, undefined, e, o).stat).toBe("rsc_only");
    });
    it("254어4900 클래딩: 견적 앞범퍼(클래딩) 탈부착·도장 = 관제 가니시 탈거·부착·도장(실제)", () => {
      const req = [line("a", "앞범퍼 탈부착", "detach", "RI-f_bumper", 40, "f_bumper"), line("b", "앞범퍼(클래딩) 탈부착", "detach", "RI-molding", 20, lineKey({ name: "앞범퍼(클래딩) 탈부착" }, "f_bumper")), line("c", "앞범퍼(클래딩) 도장", "spot", "PNT-molding", 30, lineKey({ name: "앞범퍼(클래딩) 도장" }, "f_bumper"))];
      const e = exp(req);
      const o = own(req);
      for (const p of ["detach", "assemble", "paint"]) expect(cellStat({ part: "가니시", process: p, rscTaskId: 9 }, [], undefined, undefined, e, o).stat).toBeNull();
    });
    it("130가7452 요청은 '교체'인데 견적은 복원·도장: 관제 앞범퍼 부품은 관제만(실제로 교환 안 함)", () => {
      const req = [line("a", "앞범퍼 탈부착", "detach", "RI-f_bumper", 40, "f_bumper"), line("b", "SM6 신형 앞범퍼 복원", "restore", "RST-f_bumper", 60, "f_bumper"), line("c", "앞범퍼 도장", "paint", "PNT-f_bumper", 60, "f_bumper")];
      expect(cellStat({ part: "앞범퍼", process: "parts", rscTaskId: 4 }, ["detach", "sheet", "paint"], undefined, undefined, exp(req), own(req)).stat).toBe("rsc_only");
    });
    it("82수2821 떼는 파츠 없는 차체(앞도어 안쪽 도장): 관제 차체 탈거·부착은 관제만", () => {
      const req = [line("a", "운전석 앞도어 안쪽(내판) 도장", "paint", "INR-door", 60, "l_f_door")];
      const cells = buildCells(req, DEFAULT_PARTS_TASK);
      expect(cells.some((c) => c.process === "detach")).toBe(false);
      expect(cellStat({ part: "차체", process: "detach", rscTaskId: 5 }, ["paint"], undefined, undefined, exp(req), own(req)).stat).toBe("rsc_only");
    });
    it("03소8346 도어 한판 도장(캐치 줄 없음): 도어캐치 탈거·부착과 차체 탈거·부착 칸, 캐치 줄 있으면 그 줄로", () => {
      const cells = buildCells([line("d", "운전석 뒷도어 도장", "paint", "PNT-door", 60, "l_r_door")], DEFAULT_PARTS_TASK);
      const at = (part: string, p: string) => cells.find((c) => c.part === part && c.process === p);
      expect(at("도어캐치", "detach")).toMatchObject({ lineIds: ["d"], stdMinutes: 0 });
      expect(at("도어캐치", "assemble")).toBeTruthy();
      expect(at("차체", "detach")).toBeTruthy();
      // 부분 도장·끄면 없음
      expect(buildCells([line("d", "운전석 뒷도어 부분 도장", "spot", "SPOT-door", 30, "l_r_door")], DEFAULT_PARTS_TASK).some((c) => c.part === "도어캐치")).toBe(false);
      expect(buildCells([line("d", "운전석 뒷도어 도장", "paint", "PNT-door", 60, "l_r_door")], { ...DEFAULT_PARTS_TASK, doorCatch: false }).some((c) => c.part === "도어캐치")).toBe(false);
      // 캐치 줄이 있으면 그 줄(시간 그대로)
      const withCatch = buildCells([line("d", "운전석 뒷도어 도장", "paint", "PNT-door", 60, "l_r_door"), line("k", "운전석 뒤도어 캐치,트립 탈부착", "detach", "RI-catch", 30, lineKey({ name: "운전석 뒤도어 캐치,트립 탈부착" }, "l_r_door"))], DEFAULT_PARTS_TASK);
      expect(withCatch.find((c) => c.part === "도어캐치" && c.process === "detach")).toMatchObject({ lineIds: ["k"], stdMinutes: 15 });
    });
    it("119조2813 교환한 앞범퍼 도장: 처음 값은 샌딩 칸 둠(작은 부품만 교환한 범퍼도 샌딩), '샌딩 없음'을 고르면 뺌", () => {
      const req = [line("a", "앞범퍼 탈부착(교환)", "detach", "RI-f_bumper", 40, "f_bumper"), line("b", "앞범퍼 도장", "paint", "PNT-f_bumper", 60, "f_bumper"), line("c", "더뉴 레이 범퍼 부품(앞범퍼)", "part", "", 0, "f_bumper")];
      expect(buildCells(req, DEFAULT_PARTS_TASK).some((c) => c.part === "앞범퍼" && c.process === "putty")).toBe(true);
      expect(buildCells(req, { ...DEFAULT_PARTS_TASK, partNoPutty: true }).some((c) => c.part === "앞범퍼" && c.process === "putty")).toBe(false);
      expect(buildCells([...req, line("d", "앞범퍼 판금", "sheet", "SHT-f_bumper", 30, "f_bumper")], { ...DEFAULT_PARTS_TASK, partNoPutty: true }).some((c) => c.part === "앞범퍼" && c.process === "putty")).toBe(true);
    });
    it("119조2813 관제를 따름: 관제에 앞범퍼 칸은 있고 샌딩이 없으면 샌딩 칸을 만들지 않음, 관제에 샌딩이 있거나 판금이 있으면 둠", () => {
      const exp = ["앞범퍼|detach", "앞범퍼|parts", "앞범퍼|putty", "앞범퍼|paint", "앞범퍼|assemble"];
      const rsc = ["앞범퍼|detach", "앞범퍼|parts", "앞범퍼|paint", "앞범퍼|assemble"];
      expect([...rscPuttySkip(exp, rsc, DEFAULT_PARTS_TASK)]).toEqual(["앞범퍼|putty"]);
      expect(rscPuttySkip(exp, [...rsc, "앞범퍼|putty"], DEFAULT_PARTS_TASK).size).toBe(0);
      expect(rscPuttySkip([...exp, "앞범퍼|sheet"], rsc, DEFAULT_PARTS_TASK).size).toBe(0);
      expect(rscPuttySkip(exp, ["차체|paint"], DEFAULT_PARTS_TASK).size).toBe(0);
      expect(rscPuttySkip(exp, rsc, { puttyByRsc: false }).size).toBe(0);
      expect(rscPuttySkip(exp.filter((k) => k !== "앞범퍼|parts"), rsc, DEFAULT_PARTS_TASK).size).toBe(0);
    });
  });
});
