// 입고 차량 현황 '작업별 보기'(대표 2026-12-05): 12/5 현황(관제)과 같은 모양으로 칸 나누기·차례·같은 색·견적 범위·어긋남
import { describe, expect, it } from "vitest";
import { buildBatch, laneOfTask, parseAlias, splitLines, type BatchCar, type BatchLine } from "@/modules/dashboard/shop-batch";
import type { RscCar, RscPart } from "@/modules/partner/rsc";

const T = (name: string, order: number, st: "done" | "doing" | "wait" = "wait", since: string | null = null) => ({ name, order, status: st, done: st === "done", doing: st === "doing", who: st === "doing" ? "정민섭" : null, since });
const P = (name: string, tasks: ReturnType<typeof T>[], location: string | null = null): RscPart => ({ name, location, status: "", tasks });
const rsc = (plate: string, parts: RscPart[], code: string | null = null, coat: number | null = 2): RscCar => ({ id: 1, plate, model: "", status: "공정 진행 중", group: "in_progress", intakeAt: null, urgent: false, parts, info: { colorName: "흰색", colorCode: code, coat, gloss: null, colorKind: null, origin: null, year: null }, extras: [], memo: "" });
const car = (no: number, plate: string, r: RscCar | null, extra: Partial<BatchCar> = {}): BatchCar => ({
  no, key: `k${no}`, ro: `ro${no}`, plate, due: "2026-12-05", late: 0, today: true, rsc: r, state: "work", steps: [], lines: [],
  color: r ? { name: r.info.colorName, code: r.info.colorCode, coat: r.info.coat } : null, ...extra,
});
const L = (name: string, category: string, part: string | null = null, po: BatchLine["po"] = null): BatchLine => ({ name, category, part, po });
const OPTS = { paintMin: 75, catchAll: ["차체", "기타 부품", "차량전체"], alias: parseAlias("도어캐치: 캐치 / 가니쉬: 가니시·가니쉬") };

describe("작업별 보기", () => {
  it("관제 작업 이름을 칸으로", () => {
    expect(["부품", "조색/도장", "샌딩", "판금", "탈착", "부착", "광택"].map(laneOfTask)).toEqual(["parts", "paint", "sand", "sheet", "detach", "attach", "other"]);
  });

  it("견적 줄을 관제 파츠에 나눔: 이름 → 진단 부위 → 나머지(차체)", () => {
    const { by, lost } = splitLines(
      ["앞범퍼", "차체", "가니시", "도어캐치"],
      [L("앞범퍼 도색", "paint", "f_bumper"), L("앞범퍼 탈부착", "detach", "f_bumper"), L("운전석 앞도어 판금", "sheet", "l_f_door"), L("트렁크 가니시 도색", "spot", "trunk"), L("외캐치 탈부착", "detach", "l_f_door")],
      OPTS,
    );
    expect(by.get("앞범퍼")!.map((l) => l.name)).toEqual(["앞범퍼 도색", "앞범퍼 탈부착"]);
    expect(by.get("차체")!.map((l) => l.name)).toEqual(["운전석 앞도어 판금"]);
    expect(by.get("가니시")!.map((l) => l.name)).toEqual(["트렁크 가니시 도색"]);
    expect(by.get("도어캐치")!.map((l) => l.name)).toEqual(["외캐치 탈부착"]);
    expect(lost).toEqual([]);
  });

  it("이름에 파츠 낱말이 둘이면 뒤 낱말: '뒷범퍼(가니시) 탈부착' → 가니시", () => {
    const { by } = splitLines(
      ["뒷범퍼", "가니시", "차체"],
      [L("뒷범퍼 탈부착·재조립", "bumper", "r_bumper"), L("뒷범퍼 부분 도장", "spot", "r_bumper"), L("뒷범퍼(가니시) 탈부착", "detach", "r_bumper"), L("뒷범퍼(가니시) 도장", "spot", "r_bumper")],
      OPTS,
    );
    expect(by.get("뒷범퍼")!.map((l) => l.name)).toEqual(["뒷범퍼 탈부착·재조립", "뒷범퍼 부분 도장"]);
    expect(by.get("가니시")!.map((l) => l.name)).toEqual(["뒷범퍼(가니시) 탈부착", "뒷범퍼(가니시) 도장"]);
  });

  it("설정 낱말 '클래딩'이면 '앞범퍼(클래딩) 도장' → 가니시(254어4900)", () => {
    const { by } = splitLines(["앞범퍼", "가니시"], [L("앞범퍼 탈부착", "bumper", "f_bumper"), L("앞범퍼(클래딩) 탈부착", "detach", "f_bumper"), L("앞범퍼(클래딩) 도장", "spot", "f_bumper")], { ...OPTS, alias: parseAlias("가니시: 가니시·가니시·클래딩") });
    expect(by.get("앞범퍼")!.map((l) => l.name)).toEqual(["앞범퍼 탈부착"]);
    expect(by.get("가니시")!.map((l) => l.name)).toEqual(["앞범퍼(클래딩) 탈부착", "앞범퍼(클래딩) 도장"]);
  });

  it("12/5 모양: 부품 대기 맨 위·지연 먼저, 도장 지금/곧, 부착만 남음, 같은 색 번호", () => {
    const b = buildBatch(
      [
        car(1, "121수6561", rsc("121수6561", [P("기타 부품", [T("탈착", 1, "done"), T("부품", 2, "doing", "2026-12-03T06:23:00.000Z"), T("부착", 6)]), P("가니시", [T("부품", 2, "doing", "2026-12-03T06:23:00.000Z"), T("조색/도장", 5), T("부착", 6)])], "SWP", 3), { due: "2026-12-04", late: 1, today: false, lines: [L("가니시 부품", "part", null, "sent"), L("가니시 도색", "paint")] }),
        car(2, "03소8346", rsc("03소8346", [P("앞범퍼", [T("조색/도장", 5, "done"), T("부착", 6)]), P("차체", [T("조색/도장", 5, "done"), T("부착", 6)])]), { due: "2026-12-04", late: 1, today: false }),
        car(3, "130가7452", rsc("130가7452", [P("차체", [T("샌딩", 4, "done"), T("조색/도장", 5), T("부착", 6)]), P("뒷범퍼", [T("샌딩", 4, "doing"), T("조색/도장", 5), T("부착", 6)])], "UD", 2), { due: "2026-12-04", late: 1, today: false }),
        car(5, "31수8439", rsc("31수8439", [P("앞범퍼", [T("조색/도장", 5), T("부착", 6)])], "UD", 2)),
        car(6, "149버1445", rsc("149버1445", [P("앞범퍼", [T("샌딩", 4, "doing"), T("조색/도장", 5), T("부착", 6)])], "TKS", 2)),
      ],
      OPTS,
    );
    expect(b.lanes.map((l) => l.key)).toEqual(["parts", "paint", "sand", "attach"]);
    const parts = b.lanes[0];
    expect(parts.ready.map((x) => `${x.no}${x.part}`)).toEqual(["1기타 부품", "1가니시"]);
    expect(parts.ready[1].po).toBe("발주 보냄");
    expect(parts.ready[1].since).toBe("2026-12-03T06:23:00.000Z");
    const paint = b.lanes[1];
    // 지금 칠할 수 있는 판: 지연 차(3번) 먼저
    expect(paint.ready.map((x) => `${x.no}${x.part}`)).toEqual(["3차체", "5앞범퍼"]);
    expect(paint.soon.map((x) => `${x.no}${x.part}`)).toEqual(["3뒷범퍼", "6앞범퍼"]);
    // UD 2코트 = 3번·5번 같은 색 ①, TKS 는 한 대뿐이라 번호 없음
    expect(paint.ready.map((x) => x.same)).toEqual([1, 1]);
    expect(paint.soon.map((x) => x.same)).toEqual([1, null]);
    expect(b.paintCars).toBe(3);
    expect(b.paintMinutes).toBe(225);
    expect(b.lanes[3].ready.map((x) => `${x.no}${x.part}`)).toEqual(["2앞범퍼", "2차체"]);
    // 견적이 있는 1번: '기타 부품'은 나머지 받는 파츠(요청 없는 딸림)라 견적 줄이 없어도 알리지 않음(대표 2026-12-09)
    expect(b.mismatch).toEqual([]);
  });

  it("청구 빠짐 알림: 요청 맡은 파츠만, 요청 없는 차체·기타 부품은 알리지 않음, 같은 글은 한 번", () => {
    const Pi = (name: string, items: string[]): RscPart => ({ ...P(name, [T("탈착", 1), T("부착", 6)]), items });
    const b = buildBatch(
      [car(1, "242거5822", rsc("242거5822", [Pi("앞범퍼", ["1"]), Pi("기타 부품", []), Pi("기타 부품", []), Pi("차체", []), Pi("가니시", ["2"]), Pi("휀다", ["3"]), Pi("휀다", ["4"])]), { lines: [L("앞범퍼 도색", "paint", "f_bumper")] })],
      OPTS,
    );
    expect(b.mismatch.map((m) => m.text)).toEqual(["관제 '가니시' 작업에 맞는 견적 줄이 없습니다(청구 빠짐인지 확인)", "관제 '휀다' 작업에 맞는 견적 줄이 없습니다(청구 빠짐인지 확인)"]);
  });

  it("맡은 요청 칸이 없는 응답이면 나머지 받는 파츠(차체·기타 부품)만 빼고 알림", () => {
    const b = buildBatch([car(1, "1가1111", rsc("1가1111", [P("앞범퍼", [T("부착", 6)]), P("차체", [T("부착", 6)]), P("기타 부품", [T("부착", 6)]), P("가니시", [T("부착", 6)])]), { lines: [L("앞범퍼 도색", "paint", "f_bumper")] })], OPTS);
    expect(b.mismatch.map((m) => m.text)).toEqual(["관제 '가니시' 작업에 맞는 견적 줄이 없습니다(청구 빠짐인지 확인)"]);
  });

  it("색 코드가 없으면 색 이름이 같아도 같은 색 번호를 붙이지 않음", () => {
    const b = buildBatch(
      [car(1, "1가1111", rsc("1가1111", [P("앞범퍼", [T("조색/도장", 5)])], null)), car(2, "2가2222", rsc("2가2222", [P("앞범퍼", [T("조색/도장", 5)])], null))],
      OPTS,
    );
    expect(b.lanes[0].ready.map((x) => x.same)).toEqual([null, null]);
    expect(b.lanes[0].ready[0].color).toBe("흰색 · 색 코드 없음 · 2코트");
  });

  it("우리 앱 차: 부품·외주 대기는 부품 칸, 작업 중은 끝나지 않은 첫 공정 칸", () => {
    const b = buildBatch(
      [
        car(1, "11가1111", null, { state: "hold", lines: [L("앞범퍼", "part", "f_bumper", null)] }),
        car(2, "22가2222", null, { steps: [{ label: "판금·용접", process: "sheet", started: true, ended: true, assignee: null }, { label: "퍼티·서페이서", process: "putty", started: false, ended: false, assignee: null }, { label: "조색", process: "color", started: false, ended: false, assignee: null }], lines: [L("앞범퍼 판금", "sheet"), L("앞범퍼 도색", "paint")] }),
      ],
      OPTS,
    );
    expect(b.lanes.map((l) => l.key)).toEqual(["parts", "paint", "sand"]);
    expect(b.lanes[0].ready[0].po).toBe("발주 전");
    expect(b.lanes[2].ready[0].scope).toEqual(["판금", "한판 도장"]);
    expect(b.lanes[1].soon[0].task).toBe("퍼티·서페이서");
  });
});

describe("관제 파츠 이름은 표준 이름으로(대표 2026-12-17)", () => {
  it("관제 '가니쉬'·'휀다'는 가니시·펜더로 읽고, 예전 설정 '가니쉬:'도 가니시로", async () => {
    const { rscCarOf, rscDetailOf, rscPartName } = await import("@/modules/partner/rsc");
    expect(rscPartName("가니쉬")).toBe("가니시");
    expect(rscPartName("휀다")).toBe("펜더");
    expect(rscPartName("기타 부품")).toBe("기타 부품");
    const v = { id: 1, car_number: "1가1111", parts: [{ id: 7, part_type: { name: "가니쉬" }, assigned_tasks: [] }] };
    expect(rscCarOf(v).parts.map((p) => p.name)).toEqual(["가니시"]);
    expect(Object.keys(parseAlias("가니쉬: 가니시·클래딩"))).toEqual(["가니시"]);
    expect(rscDetailOf({ ...v, parts: [{ ...v.parts[0], assigned_tasks: [{ id: 3, task_type: { name: "탈착" }, status: "대기" }] }] }).tasks[0].partName).toBe("가니시");
  });
});

describe("관제 작업 '탈착'은 우리 이름 '탈거'(대표 2026-12-17)", () => {
  it("관제 상세의 작업·기록 이름 탈착 → 탈거, 공정은 detach", async () => {
    const { rscCarOf, rscDetailOf, rscTaskName } = await import("@/modules/partner/rsc");
    const { rscProc } = await import("@/modules/repair/parts-task");
    expect(rscTaskName("탈착")).toBe("탈거");
    expect(rscTaskName("탈착", [])).toBe("탈거");
    const { fixWords, DEFAULT_ALIASES } = await import("@/modules/repair/sub-alias");
    expect(fixWords("앞범퍼 탈착", DEFAULT_ALIASES.words)).toBe("앞범퍼 탈부착");
    expect(rscTaskName("부착")).toBe("장착");
    const v = { id: 1, car_number: "1가1111", parts: [{ id: 7, part_type: { name: "앞범퍼" }, assigned_tasks: [{ id: 3, task_type: { name: "탈착" }, status: "대기" }] }], task_events: [{ id: 9, assigned_task_id: 3, task_name: "탈착", event_type: "started", recorded_at: "2026-12-17T01:00:00Z", recorded_by: "김기사" }] };
    expect(rscCarOf(v).parts[0].tasks.map((t) => t.name)).toEqual(["탈거"]);
    const d = rscDetailOf(v);
    expect(d.tasks[0].name).toBe("탈거");
    expect(d.events[0].task).toBe("탈거");
    expect(rscProc("탈거")).toBe("detach");
  });
});

describe("관제 작업 '부착'은 우리 이름 '장착'(대표 2026-12-17)", () => {
  it("부착 → 장착, 공정은 assemble, 탈부착은 그대로", async () => {
    const { rscTaskName } = await import("@/modules/partner/rsc");
    const { rscProc } = await import("@/modules/repair/parts-task");
    expect(rscTaskName("부착")).toBe("장착");
    expect(rscProc("장착")).toBe("assemble");
    expect(rscTaskName("탈부착")).toBe("탈부착");
  });
});
