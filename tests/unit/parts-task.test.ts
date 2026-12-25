// 파츠×작업 규칙(대표 2026-12-05): 견적 줄 → 칸, 관제 학습, 관제 따라가기, 한 줄 요약
import { describe, expect, it } from "vitest";
import {
  cellStat,
  noEval,
  buildCells,
  cellSummary,
  DEFAULT_PARTS_TASK,
  learn,
  lineKey,
  planFollowParts,
  rulePart,
  namedLines,
  cellKey,
  partOf,
  lineTag,
  partRows,
  planCells,
  isLampSetLine,
  namedOffLines,
  pickOffLines,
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

  it("견적 줄을 파츠×작업 칸으로: 같은 파츠·작업은 한 칸, 탈부착 시간은 탈거·장착 반씩", () => {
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
    // 파츠 2개 이상이면 모든 파츠 탈거·장착(대표 2026-12-19), 차체는 떼는 줄에 잇고 시간 0
    expect(at("차체", "detach")).toMatchObject({ lineIds: ["b"], stdMinutes: 0 });
    expect(at("차체", "assemble")).toMatchObject({ lineIds: ["b"], stdMinutes: 0 });
    const off = buildCells([line("b", "앞범퍼 탈부착", "detach", "DET-f_bumper", 40, "f_bumper"), line("c", "운전석 앞도어 판금", "sheet", "SHT-door", 90, "l_f_door")], { ...DEFAULT_PARTS_TASK, allDetach: false });
    expect(off.some((c) => c.part === "차체" && c.process === "detach")).toBe(false);
  });

  it("예외 없음(대표 2026-12-19): 범퍼·도어캐치 탈거·장착은 견적 탈부착 줄로만, 차체 하나뿐이면 탈거·장착 없음", () => {
    const bumper = buildCells([line("p", "뒷범퍼 부분도색", "spot", "SPOT-r_bumper", 60, "r_bumper")], DEFAULT_PARTS_TASK);
    expect(bumper.some((c) => c.process === "detach" || c.process === "assemble")).toBe(false);
    expect(bumper.map((c) => c.process).sort()).toEqual(["paint", "putty"]);
    const door = buildCells([line("d", "운전석 뒷도어 도장", "paint", "PNT-door", 60, "l_r_door")], DEFAULT_PARTS_TASK);
    expect(door.some((c) => c.part === "도어캐치" || c.process === "detach")).toBe(false);
    // 캐치 줄이 있으면 도어캐치 파츠 + 차체, 둘 다 탈거·장착
    const withCatch = buildCells([line("d", "운전석 뒷도어 도장", "paint", "PNT-door", 60, "l_r_door"), line("k", "운전석 뒤도어 캐치,트립 탈부착", "detach", "RI-catch", 30, lineKey({ name: "운전석 뒤도어 캐치,트립 탈부착" }, "l_r_door"))], DEFAULT_PARTS_TASK);
    expect(withCatch.find((c) => c.part === "도어캐치" && c.process === "detach")).toMatchObject({ lineIds: ["k"], stdMinutes: 15 });
    expect(withCatch.find((c) => c.part === "차체" && c.process === "detach")).toMatchObject({ lineIds: ["k"], stdMinutes: 0 });
  });

  it("줄마다 칸(대표 2026-12-19): 교환=탈거·부품·장착, 판금·복원=판금·샌딩, 도장=샌딩·도장, 교환 줄 '도장(O)'만으로는 도장 칸 없음", () => {
    const at = (cs: ReturnType<typeof buildCells>, part: string) => cs.filter((c) => c.part === part).map((c) => c.process).sort();
    const ex = buildCells([line("x", "앞범퍼 교환", "part", "", 0, "f_bumper")], DEFAULT_PARTS_TASK);
    expect(at(ex, "앞범퍼")).toEqual(["assemble", "detach", "parts"]);
    expect(at(ex, "차체")).toEqual(["assemble", "detach"]);
    // 교환한 그 부품을 칠하는 도장 줄은 샌딩 없이 도장만(탈부착 줄도 같은 부품)
    const exPaint = buildCells([line("x", "앞범퍼 교환", "part", "", 0, "f_bumper"), line("z", "앞범퍼 탈부착·재조립", "bumper", "RR-f_bumper", 30, "f_bumper"), line("y", "앞범퍼 도장", "paint", "PNT-f_bumper", 60, "f_bumper")], DEFAULT_PARTS_TASK);
    expect(at(exPaint, "앞범퍼")).toEqual(["assemble", "detach", "paint", "parts"]);
    // 칠하지 않는 줄(리어램프 탈부착)이 섞여도 새 범퍼를 칠하는 도장 줄은 도장만(대표 2026-12-24 67러3099)
    const mixed = planCells([line("x", "뒷범퍼 부품", "part", "", 0, "r_bumper"), line("y", "뒷범퍼 도장", "paint", "PNT-r_bumper", 60, "r_bumper"), line("l", "리어램프(양쪽) 탈부착·재조립", "detach", "", 30, "r_bumper:lamp")], DEFAULT_PARTS_TASK, [{ id: 1, name: "뒷범퍼", lineIds: ["x", "y", "l"] }, { id: 2, name: "차체", lineIds: [] }]);
    expect(mixed.filter((c) => c.rscPart === 1).map((c) => c.process).sort()).toEqual(["assemble", "detach", "paint", "parts"]);
    // 같은 파츠에 교환 안 한 판을 칠하는 줄이나 판금 줄이 있으면 그 줄이 샌딩을 켬
    const withGarnish = planCells([line("x", "뒷범퍼 부품", "part", "", 0, "r_bumper"), line("y", "뒷범퍼 도장", "paint", "PNT-r_bumper", 60, "r_bumper"), line("g", "뒷범퍼 가니시 도장", "paint", "", 30, "r_bumper:garnish")], DEFAULT_PARTS_TASK, [{ id: 1, name: "뒷범퍼", lineIds: ["x", "y", "g"] }]);
    expect(withGarnish.find((c) => c.rscPart === 1 && c.process === "putty")?.lineIds).toEqual(["g"]);
    // 진단 하나에 요청 둘(앞범퍼 교체·하단 그릴 교체): 그릴 줄은 관제 기타 부품으로, 앞범퍼 도장은 도장만(823다8890)
    const two = [line("d", "앞범퍼 탈부착(교환)", "bumper", "RR-bumper", 30, "f_bumper"), line("p", "앞범퍼 도장", "paint", "PNT-bumper", 60, "f_bumper"), line("b", "현대 스타리아 앞범퍼", "part", "", 0, "f_bumper"), line("r", "현대 스타리아 앞범퍼 그릴", "part", "", 0, "f_bumper:grille")];
    const ids = two.map((l) => l.id);
    const grille = planCells(two, DEFAULT_PARTS_TASK, [{ id: 1, name: "앞범퍼", lineIds: ids }, { id: 2, name: "기타 부품", lineIds: ids }, { id: 3, name: "차체", lineIds: [] }]);
    expect(grille.filter((c) => c.rscPart === 1).map((c) => c.process).sort()).toEqual(["assemble", "detach", "paint", "parts"]);
    expect(grille.find((c) => c.rscPart === 2 && c.process === "parts")?.lineIds).toEqual(["r"]);
    // 요청을 맡지 않은 관제 앞범퍼(가니시를 떼려고 둠): '앞범퍼 탈부착'만 앞범퍼, 클래딩 줄은 요청 파츠 가니시에(대표 2026-12-25 335부1065)
    const clad = [line("a", "앞범퍼 탈부착", "bumper", "", 30, "f_bumper"), line("c", "앞범퍼(클래딩) 탈부착", "detach", "", 20, "f_bumper"), line("p", "앞범퍼(클래딩) 도장", "spot", "", 60, "f_bumper"), line("x", "현대 쏘나타 (DN8) 앞범퍼 클래딩", "part", "", 0, "f_bumper")];
    const cl = planCells(clad, DEFAULT_PARTS_TASK, [{ id: 5, name: "앞범퍼", lineIds: [] }, { id: 6, name: "가니시", lineIds: clad.map((l) => l.id) }, { id: 7, name: "차체", lineIds: [] }]);
    expect(cl.filter((c) => c.rscPart === 5).map((c) => [c.process, c.lineIds])).toEqual([["detach", ["a"]], ["assemble", ["a"]]]);
    expect([...new Set(cl.filter((c) => c.rscPart === 6).flatMap((c) => c.lineIds))].sort()).toEqual(["c", "p", "x"]);
    expect(cl.find((c) => c.rscPart === 6 && c.process === "parts")?.lineIds).toEqual(["x"]);
    // '가니쉬'(표준 이름 가니시) 교환 줄은 설정 낱말에 '가니시'만 있어도 판 통째 교환이 아님 → 문짝 도장은 샌딩·도장(180조6020)
    const gCfg = { ...DEFAULT_PARTS_TASK, small: { ...DEFAULT_PARTS_TASK.small, garnish: ["가니시"] } };
    const door = planCells([line("p", "조수석 앞도어 도장", "paint", "", 60, "r_f_door"), line("g", "조수석 앞도어 가니쉬 (도장O)", "part", "", 0, "r_f_door")], gCfg, [{ id: 1, name: "가니시", lineIds: ["p", "g"] }, { id: 2, name: "차체", lineIds: [] }]);
    expect(door.some((c) => c.rscPart === 1 && c.process === "putty")).toBe(true);
    // 같은 진단 번호의 다른 부품은 각각 우리 파츠(대표 2026-12-24 88어1294 "떼어낸 부품은 각각 파츠"), 같은 부품의 탈부착·교환 줄은 한 파츠
    const gate = planCells([
      { ...line("s", "KG모빌리티 렉스턴 스포츠 칸 적재함 뒷문 스티커", "part", "", 0, "bed_gate"), damageId: "d1" },
      { ...line("e", "KG모빌리티 렉스턴 스포츠 칸 적재함 뒷문 4X4 엠블럼", "part", "", 0, "bed_gate"), damageId: "d1" },
      { ...line("p", "적재함 뒷문 판금", "sheet", "", 30, "bed_gate"), damageId: "d1" },
    ], DEFAULT_PARTS_TASK, [{ id: 1, name: "차체", lineIds: ["p", "s", "e"] }, { id: 2, name: "뒷범퍼", lineIds: [] }]);
    const own = gate.filter((c) => c.rscPart == null && c.process === "parts");
    expect(own.map((c) => c.lineIds)).toEqual([["s"], ["e"]]);
    const pair = planCells([
      { ...line("d", "운전석 내캐치 탈부착", "detach", "", 20, "l_f_door:catch"), damageId: "d2" },
      { ...line("x", "기아 K5 운전석 내캐치", "part", "", 0, "l_f_door:catch"), damageId: "d2" },
    ], DEFAULT_PARTS_TASK, [{ id: 1, name: "차체", lineIds: [] }, { id: 2, name: "앞범퍼", lineIds: [] }]);
    expect(pair.filter((c) => c.rscPart == null && c.process === "detach").length).toBe(1);
    // 작은 부품(마크·범퍼 립) 교환 + 판 도장은 판을 칠하므로 샌딩·도장
    const bit = buildCells([line("m", "앞범퍼 마크", "part", "", 0, "f_bumper"), line("r", "모닝 앞범퍼 립", "part", "", 0, "f_bumper"), line("y", "앞범퍼 도장", "paint", "PNT-f_bumper", 60, "f_bumper")], DEFAULT_PARTS_TASK);
    expect(at(bit, "앞범퍼")).toContain("putty");
    const garnish = buildCells([line("g", "운전석 가니시 교환 (도장O)", "part", "", 0, lineKey({ name: "운전석 가니시 교환" }, "l_f_door"))], DEFAULT_PARTS_TASK);
    expect(garnish.some((c) => c.process === "paint" || c.process === "putty")).toBe(false);
    const rst = buildCells([line("r", "앞범퍼 복원", "restore", "RST-f_bumper", 60, "f_bumper")], DEFAULT_PARTS_TASK);
    expect(rst.map((c) => c.process).sort()).toEqual(["putty", "sheet"]);
  });

  it("관제 파츠에 이어진 줄로 칸(대표 2026-12-19): 관제 파츠 2개+면 모두 탈거·장착, 관제에 없는 떼는 줄은 우리 파츠(앱만)", () => {
    const ls = [
      { ...line("a", "앞범퍼 부분 도장", "spot", "SPOT-f_bumper", 60, "f_bumper") },
      { ...line("b", "조수석 사이드실 도장", "paint", "PNT-sill", 60, "r_sill") },
      { ...line("t", "트렁크 탈부착", "detach", "RI-trunk", 40, "trunk") },
      { ...line("m", "앞범퍼 브라켓 교환", "part", "", 0, "f_bumper") },
    ];
    const cs = planCells(ls, DEFAULT_PARTS_TASK, [{ id: 1, name: "차체", lineIds: ["b"] }, { id: 2, name: "앞범퍼", lineIds: ["a"] }, { id: 3, name: "기타 부품", lineIds: ["b"] }]);
    const of = (rp: number | null, part?: string) => cs.filter((c) => c.rscPart === rp && (!part || c.part === part)).map((c) => c.process).sort();
    // 사이드실 줄은 관제 기타 부품(차체보다 먼저)
    expect(of(3)).toEqual(["assemble", "detach", "paint", "putty"]);
    // 요청이 안 이어진 브라켓 교환 줄은 같은 이름 관제 파츠(앞범퍼)로
    expect(of(2)).toEqual(["assemble", "detach", "paint", "parts", "putty"]);
    expect(of(1)).toEqual(["assemble", "detach"]);
    // 요청이 안 이어진 트렁크 탈부착은 같은 이름(기타 부품) 관제 파츠로
    expect(cs.find((c) => c.rscPart === 3 && c.process === "detach")?.lineIds).toContain("t");
    // 관제에 그 이름 파츠가 없으면 우리 파츠 '기타 부품'(앱만), 차체도 탈거·장착
    const own = planCells([line("p", "앞범퍼 도장", "paint", "PNT-f_bumper", 60, "f_bumper"), line("t", "트렁크 탈부착", "detach", "RI-trunk", 40, "trunk")], DEFAULT_PARTS_TASK, [{ id: 1, name: "차체", lineIds: [] }, { id: 2, name: "앞범퍼", lineIds: ["p"] }]);
    expect(own.filter((c) => c.rscPart == null).map((c) => `${c.part}|${c.process}`).sort()).toEqual(["기타 부품|assemble", "기타 부품|detach"]);
    expect(own.filter((c) => c.rscPart === 1).map((c) => c.process).sort()).toEqual(["assemble", "detach"]);
    // 관제 파츠에 이미 들어 있는 떼는 줄은 그 파츠(374버2829 리어램프 요2 = 관제 차체), 관제가 차체 하나뿐이면 우리 파츠(51보2293)
    const lamp = [line("p", "앞범퍼 도장", "paint", "PNT-f_bumper", 60, "f_bumper"), line("l", "리어램프(양쪽) 탈부착", "detach", "RI-taillamp", 30, "l_taillamp:lamp")];
    const multi = planCells(lamp, DEFAULT_PARTS_TASK, [{ id: 1, name: "차체", lineIds: ["l"] }, { id: 2, name: "앞범퍼", lineIds: ["p"] }]);
    expect(multi.some((c) => c.rscPart == null)).toBe(false);
    expect(multi.find((c) => c.rscPart === 1 && c.process === "detach")?.lineIds).toEqual(["l"]);
    const solo = planCells([line("s", "스페어 타이어 케이스 탈부착", "detach", "RI-x", 30, "trunk"), line("q", "트렁크 도장", "paint", "PNT-trunk", 60, "trunk")], DEFAULT_PARTS_TASK, [{ id: 9, name: "차체", lineIds: ["s", "q"] }]);
    expect(solo.filter((c) => c.rscPart == null).map((c) => c.process).sort()).toEqual(["assemble", "detach"]);
    expect(solo.filter((c) => c.rscPart === 9).map((c) => c.process).sort()).toEqual(["assemble", "detach", "paint", "putty"]);
    // 관제가 차체 하나뿐일 때 교환해 뺀 부품을 칠하는 줄(같은 진단 번호)도 그 우리 파츠로, 도장만(51보2293 케이스)
    const caseLines = [line("s", "스페어 타이어 케이스 탈부착", "detach", "", 30, "trunk"), line("c", "스페어 타이어 케이스", "part", "", 0, "trunk"), line("q", "스페어 타이어 케이스 도장", "paint", "", 60, "trunk")].map((l) => ({ ...l, damageId: "d1" }));
    const cs2 = planCells(caseLines, DEFAULT_PARTS_TASK, [{ id: 9, name: "차체", lineIds: ["s", "c", "q"] }]);
    expect(cs2.filter((c) => c.rscPart == null).map((c) => c.process).sort()).toEqual(["assemble", "detach", "paint", "parts"]);
    expect(cs2.filter((c) => c.rscPart === 9).map((c) => c.process).sort()).toEqual(["assemble", "detach"]);
    // 교환 줄은 관제가 차체에 두었어도 떼어 낸 파츠로(대표 2026-12-19 20루8996: 트렁크 마크·엠블럼 → 기타 부품 탈거·부품·장착)
    const emb = [line("m", "트렁크 테슬라 마크", "part", "", 0, "trunk"), line("e", "듀얼 모터 엠블럼", "part", "", 0, "trunk:emblem"), line("q", "트렁크 도장", "paint", "PNT-trunk", 60, "trunk")].map((l) => ({ ...l, damageId: "t1" }));
    const ec = planCells(emb, DEFAULT_PARTS_TASK, [{ id: 1, name: "차체", lineIds: ["m", "e", "q"] }, { id: 2, name: "앞범퍼", lineIds: [] }, { id: 3, name: "기타 부품", lineIds: [] }]);
    // 마크·엠블럼은 다른 부품이라 파츠도 둘(대표 2026-12-24 "떼어낸 부품은 각각 파츠")
    expect(ec.filter((c) => c.rscPart == null).map((c) => `${c.part}|${c.process}`).sort()).toEqual(["기타 부품|assemble", "기타 부품|assemble", "기타 부품|detach", "기타 부품|detach", "기타 부품|parts", "기타 부품|parts"]);
    expect(ec.filter((c) => c.rscPart == null && c.process === "parts").map((c) => c.lineIds)).toEqual([["m"], ["e"]]);
    expect(ec.some((c) => c.rscPart === 1 && c.process === "parts")).toBe(false);
    expect(ec.some((c) => c.rscPart === 3 && c.process === "parts")).toBe(false);
    // 관제가 차체에 부품 칸까지 만들었으면 관제를 따른다(대표 2026-12-24 "그 칸이 존재하면 예외")
    const eb = planCells(emb, DEFAULT_PARTS_TASK, [{ id: 1, name: "차체", lineIds: ["m", "e", "q"], procs: ["parts", "paint"] }, { id: 3, name: "기타 부품", lineIds: [] }]);
    expect(eb.filter((c) => c.rscPart == null)).toEqual([]);
    expect(eb.find((c) => c.rscPart === 1 && c.process === "parts")?.lineIds.sort()).toEqual(["e", "m"]);
    // 관제 파츠가 차체 하나뿐이고 떼는 줄 없음 → 탈거·장착 없음
    const one = planCells([line("d", "운전석 앞도어 판금", "sheet", "SHT-door", 60, "l_f_door")], DEFAULT_PARTS_TASK, [{ id: 9, name: "차체", lineIds: ["d"] }]);
    expect(one.map((c) => c.process).sort()).toEqual(["putty", "sheet"]);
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
      [s(["탈거", "장착"]), s(["탈거", "장착"]), s(["장착"]), plain, plain],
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
        name: "장착",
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

  it("관제에 없는 부품 칸(견적 승인 때 시작, 도착 전)은 지우지 않고 앱만으로(대표 2026-12-21 266소4055)", () => {
    const t0 = new Date("2026-12-21T02:12:00Z");
    const cells = [
      { id: "d", process: "detach", part: "기타 부품", startedAt: null, endedAt: null, assignee: null, rscTaskId: 1 },
      // 관제 기타 부품엔 부품 작업이 없음: 견적 승인 때 시작한 부품 칸
      { id: "p", process: "parts", part: "기타 부품", startedAt: t0, endedAt: null, assignee: null, rscTaskId: null },
      // 이미 도착(끝)한 부품 칸·이미 앱만인 칸은 건드리지 않음
      { id: "q", process: "parts", part: "뒷범퍼", startedAt: t0, endedAt: t0, assignee: null, rscTaskId: null },
      { id: "r", process: "parts", part: "가니시", startedAt: t0, endedAt: null, assignee: null, rscTaskId: null, rscLocal: true },
    ];
    const tasks = [{ id: 1, partName: "기타 부품", name: "탈거", status: "대기", startedAt: null, workStartedAt: null, completedAt: null }];
    const { drops, parks } = planFollowParts(cells, tasks, []);
    expect(parks).toEqual(["p"]);
    expect(drops).not.toContain("p");
  });

  it("관제 대기(아무도 안 잡음)면 작업 중 아님·담당 비움, 잡은 사람이 있으면 그 사람을 따라감(대표 2026-12-11)", () => {
    const t1 = new Date("2026-12-11T02:00:00Z");
    const t2 = new Date("2026-12-11T03:00:00Z");
    // 우리 칸: 앞범퍼 장착이 앞 작업자(최송필) 이름으로 작업 중(잘못 들어감), 차체 장착은 처음 잡은 사람(최송필)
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
      { id: 11, partName: "앞범퍼", name: "장착", status: "진행중", ...base, claimed: false, claimedBy: null },
      // 김은주가 이어 잡음
      { id: 12, partName: "차체", name: "장착", status: "진행중", ...base, workStartedAt: t2, claimed: true, claimedBy: "김은주" },
      // 잡았는데 잡은 사람을 모름: 앞 작업자(시작 기록) 이름을 쓰지 않는다
      { id: 15, partName: "도어캐치", name: "장착", status: "진행중", ...base, workStartedAt: t2, claimed: true, claimedBy: null },
      { id: 13, partName: "뒷범퍼", name: "장착", status: "진행중", ...base, claimed: false, claimedBy: null },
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
    ).toBe("앞범퍼 장착·차체 샌딩");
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

describe("칸 통계·평가 구분", () => {
  it("관제만 = 우리 계획에 없는 관제 칸, 차체 샌딩·도장=공통(판 수)", () => {
    expect(cellStat({ part: "차량전체", process: "paint" }, ["paint", "paint", "detach"])).toEqual({ stat: "common", panels: 2 });
    expect(cellStat({ part: "차체", process: "putty" }, [])).toEqual({ stat: "common", panels: 1 });
    expect(cellStat({ part: "차체", process: "detach" }, ["detach"]).stat).toBeNull();
    expect(cellStat({ part: "앞범퍼", process: "paint" }, ["paint"]).stat).toBeNull();
    const want = new Set(["putty", "paint"]);
    expect(cellStat({ part: "앞범퍼", process: "detach", rscTaskId: 5 }, ["paint"], undefined, want).stat).toBe("rsc_only");
    expect(cellStat({ part: "앞범퍼", process: "detach", rscTaskId: 5, statFixed: true }, ["paint"], undefined, want).stat).toBeNull();
    expect(cellStat({ part: "앞범퍼", process: "paint", rscTaskId: 5 }, ["paint"], undefined, want).stat).toBeNull();
    expect(cellStat({ part: "앞범퍼", process: "detach" }, ["paint"], undefined, want).stat).toBeNull();
    expect(cellStat({ part: "앞범퍼", process: "detach", rscTaskId: 5 }, ["paint"], { common: true, rscOnly: false }, want).stat).toBeNull();
    // 계획을 모르면(견적 없음) 관제만으로 매기지 않음
    expect(cellStat({ part: "앞범퍼", process: "detach", rscTaskId: 5 }, ["paint"]).stat).toBeNull();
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
});

describe("도장 없는 판금(대표 2026-12-24 88라6343 포터 리어램프 받침)", () => {
  const cells = (ls: ReturnType<typeof line>[], cfg = DEFAULT_PARTS_TASK) => planCells(ls, cfg, []).map((c) => `${c.part}:${c.process}`).sort();
  it("램프 받침 판금은 차체, 판금(도장 없이)은 판금 칸만, 램프는 탈거·장착", () => {
    const br = { name: "조수석 리어램프(브래킷) 판금(도장 없이)" };
    expect(lineKey(br, "r_taillamp")).toBe("r_taillamp:bracket");
    expect(rulePart("r_taillamp:bracket")).toBe("차체");
    const ls = [line("s", br.name, "sheet", "SHT-lamp", 30, lineKey(br, "r_taillamp")), line("d", "조수석 리어램프 탈부착", "detach", "RI-taillamp", 20, lineKey({ name: "조수석 리어램프 탈부착" }, "r_taillamp"))];
    expect(cells(ls)).toEqual(["기타 부품:assemble", "기타 부품:detach", "차체:assemble", "차체:detach", "차체:sheet"]);
  });
  it("낱말을 비우면 판금 줄은 예전처럼 판금·샌딩, 같은 파츠에 도장 줄이 있으면 샌딩·도장도 켬(합집합)", () => {
    const s = line("s", "조수석 앞도어 판금(도장 없이)", "sheet", "SHT-door", 60, "r_f_door");
    expect(cells([s])).toEqual(["차체:sheet"]);
    expect(cells([s], { ...DEFAULT_PARTS_TASK, sheetOnly: [] })).toEqual(["차체:putty", "차체:sheet"]);
    expect(cells([s, line("p", "조수석 뒷도어 도장", "paint", "PNT-door", 60, "r_r_door")])).toEqual(["차체:paint", "차체:putty", "차체:sheet"]);
    expect(cells([line("x", "조수석 앞도어 판금", "sheet", "SHT-door", 60, "r_f_door")])).toEqual(["차체:putty", "차체:sheet"]);
  });
});

describe("떼는 작은 부품마다 파츠 하나(대표 2026-12-24 내캐치 세 짝)", () => {
  it("관제에 없는 같은 이름 우리 파츠는 부위 번호마다 따로, 도장 줄은 같은 번호 파츠로", () => {
    const mk = (s: string, part: string, i: number) => [
      { ...line(`p${i}`, `${s}(내캐치) 도장`, "spot", "PNT-molding", 60, `${part}:catch`), damageId: `D${i}` },
      { ...line(`d${i}`, `${s}(내캐치) 탈부착`, "detach", "RI-handle", 20, `${part}:catch`), damageId: `D${i}` },
    ];
    const cs = planCells([...mk("조수석 앞도어", "r_f_door", 1), ...mk("운전석 앞도어", "l_f_door", 2), ...mk("조수석 뒷도어", "r_r_door", 3)], DEFAULT_PARTS_TASK);
    const paint = cs.filter((c) => c.part === "도어캐치" && c.process === "paint");
    expect(paint.map((c) => c.lineIds)).toEqual([["p1"], ["p2"], ["p3"]]);
    expect(cs.filter((c) => c.part === "도어캐치" && c.process === "detach").length).toBe(3);
    expect(cs.filter((c) => c.part === "차체").map((c) => c.process).sort()).toEqual(["assemble", "detach"]);
  });
});

describe("뒷범퍼/리어램프 세트 줄(대표 2026-12-24 55가7729): 세트만의 규칙 없이 두 부품으로 읽는다", () => {
  const set = line("s", "뒷범퍼/리어램프(양쪽) 탈부착", "detach", "RI-bumper:rear", 40, lineKey({ name: "뒷범퍼/리어램프(양쪽) 탈부착" }, "r_bumper"));
  it("열쇠는 범퍼 쪽", () => {
    expect(lineKey({ name: "뒷범퍼/리어램프(양쪽) 탈부착" }, "r_bumper")).toBe("r_bumper");
  });
  it("일반 차: 뒷범퍼 파츠와 리어램프(기타 부품) 파츠 각각 탈거·장착", () => {
    const cs = planCells([set, line("p", "뒷범퍼 도장", "paint", "PNT-bumper", 60, "r_bumper")], DEFAULT_PARTS_TASK);
    const at = (part: string) => cs.filter((c) => c.part === part).map((c) => c.process).sort();
    expect(at("뒷범퍼")).toEqual(["assemble", "detach", "paint", "putty"]);
    expect(at("기타 부품")).toEqual(["assemble", "detach"]);
    expect(cs.find((c) => c.part === "기타 부품" && c.process === "detach")!.lineIds).toEqual(["s"]);
  });
  it("관제 파츠가 이 줄을 이미 맡았으면 기존 규칙대로 그 파츠를 따른다", () => {
    const cs = planCells([set], DEFAULT_PARTS_TASK, [{ id: 1, name: "뒷범퍼", lineIds: ["s"] }, { id: 2, name: "차체", lineIds: [] }]);
    expect(cs.some((c) => c.part === "기타 부품")).toBe(false);
    expect(cs.filter((c) => c.part === "뒷범퍼").map((c) => c.process).sort()).toEqual(["assemble", "detach"]);
  });
});

describe("51루1411 휠하우스·맡은 줄 없는 파츠(대표 2026-12-25 '진행')", () => {
  it("'휠하우스'·'휠가이드'는 휠(바퀴)로 보지 않는다, 휠은 그대로", () => {
    expect(lineKey({ name: "운전석 앞 타이어,휠하우스 탈부착" }, "l_f_fender")).toBe("l_f_fender");
    expect(lineKey({ name: "기아 디 올 뉴 니로 EV 운전석 앞 휠하우스 커버" }, "l_f_fender")).toBe("l_f_fender");
    expect(lineKey({ name: "운전석 앞휀다 휠가이드 탈부착" }, "l_f_fender")).toBe("l_f_fender");
    expect(lineKey({ name: "운전석 앞휠 칠날림" }, "l_f_wheel")).toBe("l_f_wheel:wheel");
    // 설정에서 '작은 부품 아닌 말'을 비우면 예전처럼
    expect(lineKey({ name: "휠하우스 커버" }, "l_f_fender", { ...DEFAULT_PARTS_TASK.small, not: [] })).toBe("l_f_fender:wheel");
  });
  const D: Record<string, string> = { "1": "f_bumper", "2": "f_bumper", "4": "l_f_fender", "5": "l_f_fender", "6": "l_f_door", "7": "l_r_door" };
  const L: [string, string, string, string][] = [
    ["a1", "1", "bumper", "앞범퍼 탈부착"],
    ["b1", "2", "detach", "앞범퍼(클래딩) 탈부착"],
    ["b2", "2", "spot", "앞범퍼 부분 도장"],
    ["b4", "2", "part", "기아 디 올 뉴 니로 EV 앞범퍼 클래딩"],
    ["b5", "2", "detach", "전방 중앙 언더커버 고정키 분실 - 재장착"],
    ["d1", "4", "detach", "운전석 앞 타이어,휠하우스 탈부착"],
    ["d2", "4", "spot", "운전석 앞펜더(클래딩) 도장"],
    ["e1", "5", "part", "기아 디 올 뉴 니로 EV 운전석 앞 휠하우스 커버"],
    ["f1", "6", "spot", "운전석 앞도어(클래딩) 도장"],
  ];
  const lines = L.map(([id, d, category, name]) => ({ id, category, name, laborMinutes: 0, damageId: "d" + d, key: lineKey({ name }, D[d]) }));
  const refs = [
    { id: 17, name: "기타 부품", lineIds: [] },
    { id: 19, name: "기타 부품", lineIds: ["f1"] },
    { id: 20, name: "기타 부품", lineIds: ["d1", "d2"] },
    { id: 21, name: "앞범퍼", lineIds: ["b1", "b2", "b4", "b5"] },
    { id: 22, name: "차체", lineIds: [] },
    { id: 23, name: "도어캐치", lineIds: [] },
    { id: 24, name: "기타 부품", lineIds: ["e1"] },
    { id: 25, name: "기타 부품", lineIds: [] },
  ];
  it("요청 없는 도어캐치·견적 줄 없는 기타 부품은 남의 떼는 줄을 받지 않고, 차체는 그 차 떼는 줄 전부", () => {
    const cs = planCells(lines, DEFAULT_PARTS_TASK, refs);
    for (const id of [17, 23, 25]) {
      const mine = cs.filter((c) => c.rscPart === id);
      expect(mine.map((c) => c.process).sort()).toEqual(["assemble", "detach"]);
      expect(mine.flatMap((c) => c.lineIds)).toEqual([]);
    }
    expect(cs.find((c) => c.rscPart === 22 && c.process === "detach")!.lineIds.sort()).toEqual(["a1", "b1", "b4", "b5", "d1", "e1"]);
  });
  it("요청 없는 도어캐치는 캐치 줄만, 범퍼는 범퍼 낱말 줄도", () => {
    const ls = [
      { id: "c", category: "detach", name: "조수석 뒷도어 캐치/트림 탈부착", key: lineKey({ name: "조수석 뒷도어 캐치/트림 탈부착" }, "r_r_door") },
      { id: "f", category: "bumper", name: "앞범퍼 탈부착", key: "f_bumper" },
      { id: "r", category: "detach", name: "뒷범퍼,리어램프 탈부착", key: "r_taillamp" },
      { id: "p", category: "spot", name: "조수석 뒷도어 도장", key: "r_r_door" },
    ];
    expect(namedOffLines("도어캐치", ls, DEFAULT_PARTS_TASK)).toEqual(["c"]);
    expect(namedOffLines("뒷범퍼", ls, DEFAULT_PARTS_TASK)).toEqual(["r"]);
    expect(namedOffLines("기타 부품", ls, DEFAULT_PARTS_TASK)).toEqual([]);
    expect(namedOffLines("차체", ls, DEFAULT_PARTS_TASK)).toEqual([]);
  });
});

describe("견적 한 줄은 한 파츠(대표 2026-12-25 '진행')", () => {
  const D: Record<string, string> = { d1: "l_f_door", d2: "l_r_door", d3: "f_bumper" };
  const mk = (rows: [string, string, string, string][]) => rows.map(([id, damageId, category, name]) => ({ id, category, name, laborMinutes: 0, damageId, key: lineKey({ name }, D[damageId]) }));
  const off = (cs: ReturnType<typeof planCells>, id: number) => cs.find((c) => c.rscPart === id && c.process === "detach")?.lineIds;
  const doors = mk([
    ["a", "d1", "detach", "운전석 앞도어 캐치/트림/미러 탈부착"],
    ["ap", "d1", "spot", "운전석 앞도어 도장"],
    ["b", "d2", "detach", "운전석 뒷도어 캐치/트림 탈부착"],
    ["bp", "d2", "spot", "운전석 뒷도어 도장"],
  ]);
  const all = doors.map((l) => l.id);
  it("도어캐치 하나에 도어 한 짝: 관제 번호 차례 ↔ 견적 줄 차례, 남는 도어캐치는 비움(243노9271)", () => {
    const cs = planCells(doors, DEFAULT_PARTS_TASK, [{ id: 3, name: "도어캐치", lineIds: [] }, { id: 2, name: "도어캐치", lineIds: [] }, { id: 1, name: "차체", lineIds: all }, { id: 4, name: "도어캐치", lineIds: [] }]);
    expect([2, 3, 4].map((id) => off(cs, id))).toEqual([["a"], ["b"], []]);
    expect(off(cs, 1)!.sort()).toEqual(["a", "b"]);
  });
  it("이미 도어 한 짝이 붙은 도어캐치는 그 도어를 지킨다", () => {
    const m = pickOffLines([{ id: 2, name: "도어캐치" }, { id: 3, name: "도어캐치" }], doors, new Set(), DEFAULT_PARTS_TASK, new Map([[2, ["b"]]]));
    expect([m.get(2), m.get(3)]).toEqual([["b"], ["a"]]);
  });
  it("어느 요청에도 없는 캐치 줄도 도어캐치마다 도어 한 짝", () => {
    const cs = planCells(doors, DEFAULT_PARTS_TASK, [{ id: 1, name: "차체", lineIds: ["ap", "bp"] }, { id: 2, name: "도어캐치", lineIds: [] }, { id: 3, name: "도어캐치", lineIds: [] }]);
    expect([off(cs, 2), off(cs, 3)]).toEqual([["a"], ["b"]]);
  });
  it("제 줄이 없는 범퍼는 다른 파츠의 줄을 받지 않는다(192노6951), 제 줄은 받는다(17더2877)", () => {
    const refs = [{ id: 1, name: "앞범퍼", lineIds: [] }, { id: 2, name: "기타 부품", lineIds: ["c", "cp", "own"] }];
    const clad = mk([["c", "d3", "detach", "운전석 앞범퍼 측면 클래딩 탈부착"], ["cp", "d3", "spot", "운전석 앞범퍼 측면 클래딩 도장"]]);
    const cs = planCells(clad, DEFAULT_PARTS_TASK, refs);
    expect([off(cs, 1), off(cs, 2)]).toEqual([[], ["c"]]);
    const cs2 = planCells([...clad, ...mk([["own", "d3", "detach", "앞범퍼 탈부착·재조립"]])], DEFAULT_PARTS_TASK, refs);
    expect([off(cs2, 1), off(cs2, 2)]).toEqual([["own"], ["c"]]);
  });
  it("범퍼·램프 세트 줄은 두 파츠에 붙을 수 있다(41오3097)", () => {
    expect(["뒷범퍼/리어램프(양쪽) 탈부착", "뒷범퍼,리어램프 탈부착"].map(isLampSetLine)).toEqual([true, true]);
    expect(["뒷범퍼 탈부착", "리어램프(양쪽) 탈부착", "앞범퍼 측면 클래딩 탈부착"].map(isLampSetLine)).toEqual([false, false, false]);
  });
});
