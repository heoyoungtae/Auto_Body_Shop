import { describe, expect, it } from "vitest";
import { BODY_PARTS, BODY_TYPES, bodyByYear, bodyGuess, bodyOf, carOf, cellPoint, partsOf, viewDefsOf, type BodyType, cellAt, cellLabel, cellsLabel, fromLegacy, isPart, sideCell, parseCells, partName, shapeOf, SUB_PARTS, VIEW_DEFS, viewsOf } from "@/modules/repair/body-map";
import { cleanMarks, damageSeverity } from "@/modules/repair/rules";
import { partGroup } from "@/modules/repair/labor";
import { normBodyWords } from "@/modules/repair/estimate-basis";

describe("차량 전개도", () => {
  it("모든 부위가 그림 어딘가에 있고, 그림의 부위는 모두 부위 목록에 있다", () => {
    for (const p of BODY_PARTS) expect(viewsOf(p.id).length, p.id).toBeGreaterThan(0);
    for (const v of VIEW_DEFS) for (const s of v.shapes) expect(isPart(s.part), `${v.view} ${s.part}`).toBe(true);
  });

  it("한 면에 같은 부위가 두 번 나오지 않고, 칸 사각형은 면 안에 있다(모든 차형)", () => {
    for (const v of (Object.keys(BODY_TYPES) as BodyType[]).flatMap((b) => viewDefsOf(b))) {
      const ids = v.shapes.map((s) => s.part);
      expect(new Set(ids).size, v.view).toBe(ids.length);
      for (const s of v.shapes) {
        const [x, y, w, h] = s.box;
        // 미러(실루엣 밖)는 조금 나와도 된다
        const out = s.clip === false ? 8 : 0;
        expect(x >= -out && y >= 0 && w > 0 && h > 0 && x + w <= v.w && y + h <= v.h, `${v.view} ${s.part}`).toBe(true);
        expect(isPart(s.part), `${v.view} ${s.part}`).toBe(true);
      }
    }
  });

  it("좌우 부위는 제 쪽 옆모습이 대표 면이다", () => {
    expect(viewsOf("l_f_door")[0]).toBe("left");
    expect(viewsOf("r_quarter")[0]).toBe("right");
    // 범퍼는 앞·뒷모습이 대표 면(대표 2026-12-10)
    expect(viewsOf("r_bumper")[0]).toBe("rear");
    expect(viewsOf("f_bumper")[0]).toBe("front");
    expect(sideCell("front", "r")).toBe(3);
    expect(sideCell("front", "l")).toBe(5);
    expect(sideCell("rear", "r")).toBe(5);
    expect(sideCell("top", "r")).toBe(1);
    expect(sideCell("front", null)).toBe(4);
    expect(viewsOf("r_headlamp")).toEqual(["front"]);
  });

  it("3×3 칸: 누른 자리 → 칸, 칸 이름은 면마다", () => {
    const box = shapeOf("left", "l_f_door")!.box;
    expect(cellAt(box, box[0] + 1, box[1] + box[3] - 1)).toBe(6);
    expect(cellAt(box, box[0] + box[2] - 1, box[1] + 1)).toBe(2);
    expect(cellLabel("left", 8)).toBe("아래 뒤");
    expect(cellLabel("top", 0)).toBe("조수석 쪽 앞");
    expect(cellLabel("front", 4)).toBe("정가운데");
    expect(cellLabel("rear", 3)).toBe("가운데 운전석 쪽");
    expect(cellsLabel("left", [])).toBe("전체");
    expect(cellsLabel("left", [6, 7])).toBe("아래 앞·아래 가운데");
    expect(parseCells("8, 7,x,9,7")).toEqual([7, 8]);
  });

  it("예전 도면 좌표를 새 부위·면·칸으로 옮긴다", () => {
    expect(fromLegacy(100, 20)).toEqual({ part: "f_bumper", view: "front", cell: 4 });
    expect(fromLegacy(30, 112)).toEqual({ part: "l_f_door", view: "left", cell: 3 });
    expect(fromLegacy(1, 1)).toBeNull();
    expect(cleanMarks([{ x: 160, y: 300, kind: "D" }, { part: "grille", view: "front", cell: 2, kind: "C" }, { part: "grille", view: "left", cell: 2, kind: "C" }])).toEqual([
      { part: "r_quarter", view: "right", cell: 4, kind: "D" },
      { part: "grille", view: "front", cell: 2, kind: "C" },
      { part: "grille", view: "front", cell: 4, kind: "C" },
    ]);
  });

  it("세부 부위·공임 묶음·정도", () => {
    for (const p of BODY_PARTS) expect(SUB_PARTS[p.id]?.length, p.id).toBeGreaterThan(0);
    expect(partName("l_f_door", "도어 몰딩")).toBe("운전석 앞도어(도어 몰딩)");
    expect(partName("l_f_door", "")).toBe("운전석 앞도어");
    expect(partGroup("l_sill")).toBe("sill");
    expect(partGroup("r_taillamp")).toBe("lamp");
    expect(partGroup("grille")).toBe("grille");
    expect(damageSeverity({ sizeCm: 5, paintLayer: "clear" })).toBe(1);
    expect(damageSeverity({ sizeCm: 12, paintLayer: "clear" })).toBe(2);
    expect(damageSeverity({ sizeCm: 5, paintLayer: "metal" })).toBe(3);
  });
});

describe("차형", () => {
  it("차종 이름으로 짐작하고, 고른 것이 먼저, 모르면 세단", () => {
    expect(bodyGuess("싼타페")).toBe("suv");
    expect(bodyGuess("더 뉴 포터 II")).toBe("truck");
    expect(bodyGuess("카니발")).toBe("minivan");
    expect(bodyGuess("그랜드 스타렉스")).toBe("van");
    expect(bodyGuess("i30")).toBe("hatch");
    expect(bodyGuess("아이오닉 5")).toBe("ioniq5");
    expect(bodyGuess("아반떼")).toBeNull();
    expect(bodyOf({ model: "아반떼" })).toBe("sedan");
    expect(bodyOf({ model: "싼타페", bodyType: "van" })).toBe("van");
    expect(bodyOf({ model: "싼타페", bodyType: "zzz" })).toBe("suv");
    // G70 슈팅브레이크: 차종 표 G70 줄에 이은 차도 이름에 '슈팅브레이크'가 있으면 슈팅브레이크 그림
    expect(bodyOf({ maker: "제네시스", model: "더 뉴 G70 슈팅브레이크", modelBody: "g70" })).toBe("g70_sb");
    expect(bodyOf({ maker: "제네시스", model: "G70", modelBody: "g70" })).toBe("g70");
    // 더 뉴 셀토스: 차종 표 셀토스 줄에 이은 차도 이름에 '더 뉴'가 있으면 부분변경 그림
    expect(bodyOf({ maker: "기아", model: "더 뉴 셀토스", modelBody: "seltos" })).toBe("seltos_fl");
    expect(bodyOf({ maker: "기아", model: "셀토스", modelBody: "seltos" })).toBe("seltos");
    expect(carOf({ model: "투싼", options: ["bsd", "roof_rack", "sunroof"] })).toEqual({ body: "suv", attach: ["roof_rack", "sunroof"] });
  });

  it("화물차는 적재함 부위가 있고 트렁크·뒷도어가 없다. 차형을 안 주면 어느 차형이든 받는다(저장 값 검사)", () => {
    const truck = partsOf("truck").map((p) => p.id);
    expect(truck).toEqual(expect.arrayContaining(["l_bed", "r_bed", "bed_gate", "bed_floor", "l_f_door"]));
    expect(truck).not.toContain("trunk");
    expect(truck).not.toContain("l_r_door");
    expect(partsOf("sedan").map((p) => p.id)).not.toContain("l_bed");
    // 세단·SUV 등은 적재함 말고 모든 부위
    // (세단은 D필러가 없다. 해치백(왜건)은 뒤측면 유리 뒤가 D, 대표 2026-12-04)
    for (const b of ["sedan", "hatch", "suv", "van"] as BodyType[]) expect(partsOf(b).length, b).toBe(BODY_PARTS.length - 4 - (b === "sedan" ? 2 : 1)); // 세단: D필러 2개 없음, 그 밖: 패키지 트레이(세단만) 없음
    expect(viewsOf("l_bed", "truck")[0]).toBe("left");
    expect(viewsOf("trunk", "suv")).toContain("left");
    expect(viewsOf("trunk", "sedan")).not.toContain("left");
    expect(viewsOf("trunk")).toContain("left");
    expect(shapeOf("left", "l_bed")).not.toBeNull();
    expect(shapeOf("left", "l_bed", "sedan")).toBeNull();
    expect(partGroup("l_bed")).toBe("quarter");
    expect(partGroup("bed_gate")).toBe("trunk");
  });

  it("픽업트럭: 차종 이름으로 짐작하고, 적재함·뒷도어가 있으며 트렁크·쿼터는 없다", () => {
    for (const m of ["렉스턴 스포츠", "렉스턴스포츠 칸", "KG모빌리티 렉스턴 스포츠 Q200", "코란도 스포츠", "액티언 스포츠", "무쏘", "무쏘 EV", "콜로라도", "타스만", "레인저", "픽업트럭"]) expect(bodyGuess(m), m).toBe("pickup");
    expect(bodyGuess("렉스턴")).toBe("suv");
    expect(bodyGuess("포터 II")).toBe("truck");
    expect(bodyGuess("봉고3 트럭")).toBe("truck");
    const pickup = partsOf("pickup").map((p) => p.id);
    expect(pickup).toEqual(expect.arrayContaining(["l_bed", "r_bed", "bed_gate", "bed_floor", "l_r_door", "r_r_door", "hood", "l_taillamp"]));
    expect(pickup).not.toContain("trunk");
    expect(pickup).not.toContain("l_quarter");
    expect(viewsOf("l_bed", "pickup")[0]).toBe("left");
    expect(SUB_PARTS.l_bed).toContain("주유구 도어");
  });

  it("예전에 화물차 그림으로 찍은 부위는 픽업 그림에서도 같은 면에 있다(기록 유지)", () => {
    const truck = viewDefsOf("truck");
    const pickup = viewDefsOf("pickup");
    for (const t of truck) {
      const p = pickup.find((x) => x.view === t.view)!;
      for (const s of t.shapes) expect(p.shapes.some((x) => x.part === s.part), `${t.view} ${s.part}`).toBe(true);
    }
  });

  it("필러(A·B·C·D)는 옆모습 부위이고, 겹치는 부위의 칸 상자는 그대로다(예전 기록 유지)", () => {
    expect(partsOf("sedan").map((p) => p.id)).toEqual(expect.arrayContaining(["l_a_pillar", "l_b_pillar", "l_c_pillar", "r_a_pillar", "r_b_pillar", "r_c_pillar"]));
    expect(partsOf("sedan").map((p) => p.id)).not.toContain("l_d_pillar");
    for (const b of ["hatch", "suv", "van"] as BodyType[]) expect(partsOf(b).map((p) => p.id), b).toEqual(expect.arrayContaining(["l_d_pillar", "r_d_pillar"]));
    expect(partsOf("truck").map((p) => p.id)).toEqual(expect.arrayContaining(["l_a_pillar", "l_b_pillar"]));
    expect(partsOf("pickup").map((p) => p.id)).toEqual(expect.arrayContaining(["l_a_pillar", "l_b_pillar", "l_c_pillar"]));
    expect(viewsOf("l_a_pillar")).toEqual(["left"]);
    expect(viewsOf("r_c_pillar", "sedan")).toEqual(["right"]);
    expect(partName("l_b_pillar")).toBe("운전석 B필러");
    expect(partGroup("r_d_pillar")).toBe("pillar");
    expect(SUB_PARTS.l_a_pillar).toContain("외판");
    // 번호 자리: A·B·C는 도어 선 위(대표 2026-12-03 "필러의 위치도 도어 선 위치로")
    const sideL = viewDefsOf("sedan").find((v) => v.view === "left")!;
    const at = (id: string) => sideL.shapes.find((x) => x.part === id)!;
    expect(at("l_a_pillar").pin![0]).toBeCloseTo(at("l_f_door").box[0], -1);
    expect(at("l_b_pillar").pin![0]).toBeCloseTo(at("l_r_door").box[0], -1);
    expect(viewDefsOf("van").find((v) => v.view === "left")!.shapes.find((x) => x.part === "l_d_pillar")!.pin).toBeUndefined();
    // 필러 자리는 필러가 받는다(누르기): 필러 모양이 도어 모양보다 뒤(위)에 그려진다
    const left = viewDefsOf("sedan").find((v) => v.view === "left")!;
    const ids = left.shapes.map((s) => s.part);
    expect(ids.indexOf("l_b_pillar")).toBeGreaterThan(ids.indexOf("l_f_door"));
  });
});

describe("번호 올릴 면(shownView)", () => {
  it("면이 없는 기록은 그 부위가 처음 보이는 면에 올린다(대표 2026-12-03 운전석 A필러)", async () => {
    const { shownView } = await import("@/modules/repair/body-map");
    expect(shownView("l_a_pillar", null)).toBe("left");
    expect(shownView("r_f_door", "")).toBe("right");
    expect(shownView("hood", "front")).toBe("front");
    expect(shownView("l_a_pillar", "weird")).toBe("left");
  });

  it("번호 자리는 바퀴(휠·타이어) 위에 오지 않는다(대표 2026-12-04 뒤펜더, 모든 차형)", () => {
    for (const b of Object.keys(BODY_TYPES) as BodyType[]) {
      const v = viewDefsOf(b).find((d) => d.view === "left")!;
      const wheels = v.shapes
        .filter((s) => s.part.endsWith("wheel"))
        .map((s) => {
          const m = /M([\d.]+),([\d.]+) a([\d.]+)/.exec(s.d)!;
          return { x: +m[1] + +m[3], y: +m[2], r: +m[3] };
        });
      for (const s of v.shapes) {
        if (s.part.endsWith("wheel") || s.clip === false) continue;
        for (let c = 0; c < 9; c++) {
          const [x, y] = cellPoint(s, c);
          for (const w of wheels) expect(Math.hypot(x - w.x, y - w.y), `${b} ${s.part} 칸${c}`).toBeGreaterThan(w.r);
        }
      }
    }
  });
});

describe("안쪽 골격(대표 2026-12-10, 법정 성능·상태점검기록부 부위)", () => {
  it("모든 차형에 골격 그림이 있고, 패키지 트레이는 세단(엑센트 세단·그랜저·아반떼)·쿠페만·트렁크 플로어는 화물·픽업에 없다", () => {
    for (const b of Object.keys(BODY_TYPES) as BodyType[]) {
      const frame = viewDefsOf(b).find((v) => v.view === "frame")!;
      const ids = frame.shapes.map((s) => s.part);
      for (const p of ["radiator_support", "front_panel", "cross_member", "l_inside", "r_f_member", "l_r_wheelhouse", "dash_panel", "floor_panel", "rear_panel"]) expect(ids, `${b} ${p}`).toContain(p);
      expect(ids.includes("package_tray"), b).toBe(b === "sedan" || b === "accent_sedan" || b === "grandeur" || b === "grandeur_hg" || b === "grandeur_ig" || b === "sonata_lf" || b === "k7_yg" || b === "k7_premier" || b === "k8" || b === "model3" || b === "sonata_dn8" || b === "sonata_dn8_early" || b === "g80_dh" || b === "k5_dl3" || b === "k5_jf" || b === "bmw5_g30" || b === "avante_md" || b === "sm6" || b === "g70" || b === "avante_cn7" || b === "avante_cn7fl" || b === "coupe");
      expect(ids.includes("trunk_floor"), b).toBe(b !== "truck" && b !== "pickup");
    }
    expect(viewsOf("radiator_support")).toEqual(["frame"]);
    expect(viewsOf("l_f_member")).toEqual(["frame"]);
    expect(partName("l_f_member", null)).toBe("운전석 앞 사이드 멤버");
    expect(partName("r_inside", null)).toBe("조수석 인사이드 패널");
    expect(cellLabel("frame", 6)).toBe("운전석 쪽 앞");
  });
});

describe("쿠페 차형(2026-12-10)", () => {
  it("도어가 하나(뒷도어 없음)이고 A·B·C필러, 이름으로 짐작한다", () => {
    const ids = partsOf("coupe").map((p) => p.id);
    for (const p of ["l_f_door", "r_f_door", "l_quarter", "r_quarter", "l_a_pillar", "l_b_pillar", "l_c_pillar", "trunk", "r_bumper"]) expect(ids, p).toContain(p);
    for (const p of ["l_r_door", "r_r_door", "l_d_pillar", "l_bed"]) expect(ids, p).not.toContain(p);
    const top = viewDefsOf("coupe").find((v) => v.view === "top")!;
    expect(top.shapes.filter((s) => s.part === "l_f_door")).toHaveLength(1);
    expect(bodyGuess("현대 투스카니")).toBe("coupe");
    expect(bodyGuess("제네시스 쿠페")).toBe("coupe");
    expect(bodyGuess("아반떼")).toBe(null);
  });
});

describe("3도어 해치백 차형(대표 2026-12-15)", () => {
  it("앞도어만 있고 뒷문(해치)·뒷유리·A·B·C필러가 있다", () => {
    const ids = partsOf("hatch3").map((p) => p.id);
    for (const p of ["l_f_door", "r_f_door", "l_quarter", "r_quarter", "l_a_pillar", "l_b_pillar", "l_c_pillar", "trunk", "rear_glass", "hood", "roof", "r_bumper", "l_taillamp"]) expect(ids, p).toContain(p);
    for (const p of ["l_r_door", "r_r_door", "l_d_pillar", "l_bed", "package_tray"]) expect(ids, p).not.toContain(p);
  });
  it("제조사 칸 '미니'와 모델 칸 '쿠퍼'를 함께 보고, 문이 넷인 미니는 해치백", () => {
    expect(bodyOf({ maker: "미니", model: "쿠퍼 3세대(F56)" })).toBe("hatch3");
    expect(bodyOf({ model: "쿠퍼 3세대(F56)" })).toBe("hatch3");
    expect(bodyOf({ maker: "미니", model: "쿠퍼 5도어" })).toBe("hatch");
    expect(bodyOf({ maker: "미니", model: "클럽맨" })).toBe("hatch");
    expect(bodyOf({ maker: "미니", model: "쿠퍼 3세대(F56)", bodyType: "sedan" })).toBe("sedan");
    expect(bodyOf({ maker: "현대", model: "아반떼" })).toBe("sedan");
    // 3도어 차형 전에 저장한 낱말: 해치백의 '미니'는 빠진다
    const w = normBodyWords({ hatch: ["i30", "미니"] });
    expect(w.hatch).toEqual(["i30"]);
    expect(bodyGuess("미니 쿠퍼", w)).toBe("hatch3");
  });
});

describe("지프 차형(대표 2026-12-19)", () => {
  it("SUV 와 같은 부위(앞·뒷도어·A~D필러·뒷문·뒷유리)를 가져 예전 SUV 그림 기록도 읽힌다", () => {
    const ids = partsOf("jeep").map((p) => p.id);
    expect([...ids].sort()).toEqual(partsOf("suv").map((p) => p.id).sort());
  });
  it("랭글러·브롱코·G클래스·디펜더는 지프, 체로키·글래디에이터는 그대로", () => {
    expect(bodyOf({ maker: "포드", model: "뉴 브롱코" })).toBe("jeep");
    expect(bodyOf({ maker: "지프", model: "랭글러 루비콘" })).toBe("jeep");
    expect(bodyOf({ maker: "벤츠", model: "G클래스" })).toBe("jeep");
    expect(bodyOf({ maker: "랜드로버", model: "디펜더 110" })).toBe("jeep");
    expect(bodyOf({ maker: "지프", model: "그랜드 체로키" })).toBe("suv");
    expect(bodyOf({ maker: "지프", model: "글래디에이터" })).toBe("pickup");
    // 지프 차형 전에 저장한 낱말: SUV 의 '랭글러'는 빠지고 지프 낱말로 본다
    const w = normBodyWords({ suv: ["싼타페", "랭글러"] });
    expect(w.suv).toEqual(["싼타페"]);
    expect(bodyGuess("랭글러", w)).toBe("jeep");
  });
});

describe("미니밴(카니발) 차형(대표 2026-12-24)", () => {
  it("승합과 같은 부위(앞도어·슬라이딩 도어=뒷도어·A~D필러·뒷문·뒷유리)를 가져 예전 승합 그림 기록도 읽힌다", () => {
    const ids = partsOf("minivan").map((p) => p.id);
    expect([...ids].sort()).toEqual(partsOf("van").map((p) => p.id).sort());
  });
  it("카니발·스타리아·시에나는 미니밴, 스타렉스·쏠라티는 승합", () => {
    expect(bodyOf({ maker: "기아", model: "더 뉴 카니발" })).toBe("minivan");
    expect(bodyOf({ maker: "현대", model: "스타리아" })).toBe("minivan");
    expect(bodyOf({ maker: "토요타", model: "시에나" })).toBe("minivan");
    expect(bodyOf({ maker: "현대", model: "그랜드 스타렉스" })).toBe("van");
    expect(bodyOf({ maker: "현대", model: "쏠라티" })).toBe("van");
    // 미니밴 차형 전에 저장한 낱말: 승합의 '카니발'은 빠지고 미니밴 낱말로 본다
    const w = normBodyWords({ van: ["스타렉스", "카니발"] });
    expect(w.van).toEqual(["스타렉스"]);
    expect(bodyGuess("카니발", w)).toBe("minivan");
  });
});

describe("싼타페 세대별·팰리세이드 차형(대표 2026-12-25)", () => {
  const NEW = ["santafe_cm", "santafe_tm", "santafe_mx5", "santafe_dm", "palisade"] as const;
  it("SUV 와 같은 부위(A~D필러·뒷문·뒷유리)를 가져 예전 SUV 그림 기록도 읽힌다", () => {
    const suv = partsOf("suv").map((p) => p.id).sort();
    for (const b of NEW) expect(partsOf(b).map((p) => p.id).sort()).toEqual(suv);
  });
  it("겉 면 모두 새 그림·부위가 있다", () => {
    for (const b of NEW) {
      const defs = viewDefsOf(b);
      const outer = defs.filter((x) => x.view !== "frame");
      expect(outer.length).toBeGreaterThanOrEqual(4);
      for (const d of outer) {
        expect(d.art.img).toContain(b.replace("_", "-"));
        expect(d.shapes.length).toBeGreaterThan(5);
      }
    }
  });
  it("세대 이름이 있으면 그 세대 그림, 세대 없는 '싼타페'는 SUV, 차종 표 차형이 먼저", () => {
    expect(bodyOf({ maker: "현대", model: "디 올 뉴 싼타페 하이브리드 (MX5)" })).toBe("santafe_mx5");
    expect(bodyOf({ maker: "현대", model: "더 뉴 싼타페" })).toBe("santafe_tm");
    expect(bodyOf({ maker: "현대", model: "싼타페 TM" })).toBe("santafe_tm");
    expect(bodyOf({ maker: "현대", model: "싼타페 CM" })).toBe("santafe_cm");
    expect(bodyOf({ maker: "현대", model: "싼타페" })).toBe("suv");
    expect(bodyOf({ maker: "현대", model: "싼타페 더 프라임" })).toBe("santafe_dm");
    expect(bodyOf({ maker: "현대", model: "싼타페 DM" })).toBe("santafe_dm");
    expect(bodyOf({ maker: "현대", model: "더 뉴 팰리세이드" })).toBe("palisade");
    expect(bodyOf({ maker: "현대", model: "싼타페", modelBody: "santafe_tm" })).toBe("santafe_tm");
    // 팰리세이드 차형 전에 저장한 낱말: SUV 의 '팰리세이드'는 빠지고 팰리세이드 낱말로 본다
    const w = normBodyWords({ suv: ["싼타페", "팰리세이드"] });
    expect(w.suv).toEqual(["싼타페"]);
    expect(bodyGuess("팰리세이드", w)).toBe("palisade");
  });
});

describe("엑센트 차형(대표 2026-12-24)", () => {
  it("해치백(엑센트)은 해치백, 세단(엑센트)은 세단과 같은 부위라 예전 그림 기록도 읽힌다", () => {
    expect(partsOf("accent").map((p) => p.id).sort()).toEqual(partsOf("hatch").map((p) => p.id).sort());
    expect(partsOf("accent_sedan").map((p) => p.id).sort()).toEqual(partsOf("sedan").map((p) => p.id).sort());
    // 면마다 해치백·세단 그림에 있는 부위를 모두 가진다(같은 면에 찍은 기록이 그대로 보임)
    for (const [mine, base] of [["accent", "hatch"], ["accent_sedan", "sedan"]] as [BodyType, BodyType][])
      for (const v of viewDefsOf(base)) {
        const has = new Set(viewDefsOf(mine).find((x) => x.view === v.view)!.shapes.map((s) => s.part));
        for (const sh of v.shapes) expect(has.has(sh.part), `${mine} ${v.view} ${sh.part}`).toBe(true);
      }
  });
  it("엑센트는 세단(엑센트), 위트·5도어·해치백 이름이면 해치백(엑센트)", () => {
    expect(bodyOf({ maker: "현대", model: "엑센트" })).toBe("accent_sedan");
    expect(bodyOf({ maker: "현대", model: "엑센트 위트" })).toBe("accent");
    expect(bodyOf({ maker: "현대", model: "엑센트 5도어 해치백" })).toBe("accent");
    expect(bodyOf({ maker: "현대", model: "i30" })).toBe("hatch");
    // 차종 표 줄은 세단(엑센트)이어도 이름이 해치백이면 해치백(엑센트), 직접 고른 차형은 그대로
    expect(bodyOf({ model: "엑센트 위트", modelBody: "accent_sedan" })).toBe("accent");
    expect(bodyOf({ model: "엑센트", modelBody: "accent_sedan" })).toBe("accent_sedan");
    expect(bodyOf({ model: "엑센트 위트", modelBody: "sedan" })).toBe("sedan");
    expect(bodyOf({ model: "엑센트 위트", modelBody: "accent_sedan", bodyType: "sedan" })).toBe("sedan");
  });
});

describe("그랜저 차형(대표 2026-12-25)", () => {
  it("그랜저(GN7)·그랜저 HG는 세단과 같은 부위라 예전 그림 기록도 읽힌다", () => {
    for (const mine of ["grandeur", "grandeur_hg"] as BodyType[]) {
      expect(partsOf(mine).map((p) => p.id).sort()).toEqual(partsOf("sedan").map((p) => p.id).sort());
      for (const v of viewDefsOf("sedan")) {
        const has = new Set(viewDefsOf(mine).find((x) => x.view === v.view)!.shapes.map((s) => s.part));
        for (const sh of v.shapes) expect(has.has(sh.part), `${mine} ${v.view} ${sh.part}`).toBe(true);
      }
    }
  });
  it("그랜저는 세단(그랜저), HG·아제라는 세단(그랜저 HG), IG·더 뉴 그랜저는 세단(그랜저 IG)", () => {
    expect(bodyOf({ maker: "현대", model: "그랜저" })).toBe("grandeur");
    expect(bodyOf({ maker: "현대", model: "디 올 뉴 그랜저" })).toBe("grandeur");
    expect(bodyOf({ maker: "현대", model: "그랜져 하이브리드" })).toBe("grandeur");
    expect(bodyOf({ maker: "현대", model: "그랜저 HG" })).toBe("grandeur_hg");
    expect(bodyOf({ maker: "현대", model: "그랜저IG" })).toBe("grandeur_ig");
    expect(bodyOf({ maker: "현대", model: "더 뉴 그랜저" })).toBe("grandeur_ig");
    expect(bodyOf({ maker: "현대", model: "아제라" })).toBe("grandeur_hg");
    expect(bodyOf({ maker: "현대", model: "그랜드 스타렉스" })).toBe("van");
    // 차종 표 줄은 그랜저여도 이름이 HG면 HG 그림, 직접 고른 차형은 그대로
    expect(bodyOf({ model: "그랜저 HG", modelBody: "grandeur" })).toBe("grandeur_hg");
    expect(bodyOf({ model: "그랜저", modelBody: "grandeur" })).toBe("grandeur");
    expect(bodyOf({ model: "그랜저 HG", modelBody: "grandeur", bodyType: "sedan" })).toBe("sedan");
  });
});

describe("아반떼 차형(대표 2026-12-25)", () => {
  it("아반떼 CN7·CN7 부분변경은 세단과 같은 부위라 예전 그림 기록도 읽힌다", () => {
    for (const mine of ["avante_cn7", "avante_cn7fl"] as BodyType[]) {
      expect(partsOf(mine).map((p) => p.id).sort()).toEqual(partsOf("sedan").map((p) => p.id).sort());
      for (const v of viewDefsOf("sedan")) {
        const has = new Set(viewDefsOf(mine).find((x) => x.view === v.view)!.shapes.map((s) => s.part));
        for (const sh of v.shapes) expect(has.has(sh.part), `${mine} ${v.view} ${sh.part}`).toBe(true);
      }
    }
  });
  it("세대 없는 아반떼·AD·더 뉴 아반떼(MD)는 세단, CN7은 아반떼 CN7, 더 뉴 아반떼 CN7은 부분변경", () => {
    expect(bodyOf({ maker: "현대", model: "아반떼" })).toBe("sedan");
    expect(bodyOf({ maker: "현대", model: "아반떼 AD" })).toBe("sedan");
    expect(bodyOf({ maker: "현대", model: "더 뉴 아반떼" })).toBe("sedan");
    expect(bodyOf({ maker: "현대", model: "올 뉴 아반떼 (CN7)" })).toBe("avante_cn7");
    expect(bodyOf({ maker: "현대", model: "아반떼 CN7" })).toBe("avante_cn7");
    expect(bodyOf({ maker: "현대", model: "아반떼 N" })).toBe("avante_cn7");
    expect(bodyOf({ maker: "현대", model: "더 뉴 아반떼 (CN7)" })).toBe("avante_cn7fl");
    expect(bodyOf({ maker: "현대", model: "아반떼 CN7 FL" })).toBe("avante_cn7fl");
    // 차종 표 줄은 CN7이어도 이름이 부분변경이면 부분변경 그림, 직접 고른 차형은 그대로
    expect(bodyOf({ model: "더 뉴 아반떼 CN7", modelBody: "avante_cn7" })).toBe("avante_cn7fl");
    expect(bodyOf({ model: "아반떼", modelBody: "avante_cn7" })).toBe("avante_cn7");
    expect(bodyOf({ model: "더 뉴 아반떼 CN7", modelBody: "avante_cn7", bodyType: "sedan" })).toBe("sedan");
  });
});

describe("진단 줄 자리·짐작 값(대표 2026-12-10)", () => {
  it("칸이 모두 한쪽이면 쪽 말, 가운데·섞임·전체면 없음", async () => {
    const { sideOfCells } = await import("@/modules/repair/body-map");
    expect(sideOfCells("front", [3])).toBe("조수석 쪽");
    expect(sideOfCells("rear", [3])).toBe("운전석 쪽");
    expect(sideOfCells("top", [0, 1])).toBe("조수석 쪽");
    expect(sideOfCells("front", [4])).toBeNull();
    expect(sideOfCells("front", [3, 5])).toBeNull();
    expect(sideOfCells("left", [0])).toBeNull();
    expect(sideOfCells("front", [])).toBeNull();
  });
  it("정도는 근거가 있을 때만, 저장 안 한 줄은 진단 전", async () => {
    const { hasSeverityBasis, isUnchecked } = await import("@/modules/repair/rules");
    expect(hasSeverityBasis({ sizeCm: null, paintLayer: "none" })).toBe(false);
    expect(hasSeverityBasis({ sizeCm: 8, paintLayer: "none" })).toBe(true);
    expect(hasSeverityBasis({ sizeCm: null, paintLayer: "clear" })).toBe(true);
    expect(isUnchecked({ checkedAt: null })).toBe(true);
    expect(isUnchecked({ checkedAt: new Date() })).toBe(false);
  });
});

describe("레이 차형(대표 2026-12-25)", () => {
  it("해치백(레이)은 해치백과 같은 부위라 예전 그림 기록도 읽힌다", () => {
    expect(partsOf("ray").map((p) => p.id).sort()).toEqual(partsOf("hatch").map((p) => p.id).sort());
    for (const v of viewDefsOf("hatch")) {
      const has = new Set(viewDefsOf("ray").find((x) => x.view === v.view)!.shapes.map((s) => s.part));
      for (const sh of v.shapes) expect(has.has(sh.part), `ray ${v.view} ${sh.part}`).toBe(true);
    }
  });
  it("레이 이름은 레이 그림, 다른 해치백은 그대로", () => {
    expect(bodyOf({ maker: "기아", model: "더 뉴 기아 레이" })).toBe("ray");
    expect(bodyOf({ maker: "기아", model: "레이 EV" })).toBe("ray");
    expect(bodyOf({ maker: "기아", model: "모닝" })).toBe("hatch");
    // 레이 차형 전에 저장한 낱말: 해치백의 '레이'는 빠지고 레이 낱말로 본다
    const w = normBodyWords({ hatch: ["모닝", "레이"] });
    expect(w.hatch).toEqual(["모닝"]);
    expect(bodyGuess("레이", w)).toBe("ray");
  });
});

describe("그랜저 IG·쏘나타 LF 차형(대표 2026-12-25)", () => {
  it("세단과 같은 부위라 예전 그림 기록도 읽힌다", () => {
    for (const b of ["grandeur_ig", "sonata_lf"] as BodyType[]) {
      expect(partsOf(b).map((p) => p.id).sort()).toEqual(partsOf("sedan").map((p) => p.id).sort());
      for (const v of viewDefsOf("sedan")) {
        const has = new Set(viewDefsOf(b).find((x) => x.view === v.view)!.shapes.map((s) => s.part));
        for (const sh of v.shapes) expect(has.has(sh.part), `${b} ${v.view} ${sh.part}`).toBe(true);
      }
    }
  });
  it("운영 차 이름으로 세대 그림을 고른다", () => {
    for (const m of ["그랜저 IG", "그랜저 IG 하이브리드", "더 뉴 그랜저 IG", "더 뉴 그랜저 IG 하이브리드"]) expect(bodyOf({ maker: "현대", model: m }), m).toBe("grandeur_ig");
    expect(bodyOf({ maker: "현대", model: "그랜저 HG" })).toBe("grandeur_hg");
    expect(bodyOf({ maker: "현대", model: "디 올 뉴 그랜저(GN7)" })).toBe("grandeur");
    expect(bodyOf({ maker: "현대", model: "LF 쏘나타" })).toBe("sonata_lf");
    expect(bodyOf({ maker: "현대", model: "쏘나타 뉴 라이즈" })).toBe("sonata_lf");
    expect(bodyOf({ maker: "현대", model: "쏘나타 (DN8)" })).toBe("sonata_dn8");
    // 차종 표 줄이 옮겨진 뒤(0186): IG 줄은 IG, 이름이 HG면 HG
    expect(bodyOf({ model: "그랜저 IG", modelBody: "grandeur_ig" })).toBe("grandeur_ig");
    expect(bodyOf({ model: "그랜저 HG", modelBody: "grandeur_ig" })).toBe("grandeur_hg");
    expect(bodyOf({ model: "더 뉴 그랜저 IG", modelBody: "grandeur" })).toBe("grandeur_ig");
  });
  it("그랜저 IG 차형 전에 저장한 낱말: 그랜저 HG 의 IG 낱말은 빠진다", () => {
    const w = normBodyWords({ grandeur_hg: ["아제라", "그랜저IG", "더뉴그랜저"] });
    expect(w.grandeur_hg).toEqual(["아제라"]);
    expect(bodyGuess("그랜저IG", w)).toBe("grandeur_ig");
  });
});

describe("K7 YG·K7 프리미어·캐스퍼 차형(대표 2026-12-25)", () => {
  it("세단·SUV와 같은 부위라 예전 그림 기록도 읽힌다", () => {
    for (const [b, base] of [["k7_yg", "sedan"], ["k7_premier", "sedan"], ["casper", "suv"]] as [BodyType, BodyType][]) {
      expect(partsOf(b).map((p) => p.id).sort()).toEqual(partsOf(base).map((p) => p.id).sort());
      for (const v of viewDefsOf(base)) {
        const has = new Set(viewDefsOf(b).find((x) => x.view === v.view)!.shapes.map((s) => s.part));
        for (const sh of v.shapes) expect(has.has(sh.part), `${b} ${v.view} ${sh.part}`).toBe(true);
      }
    }
  });
  it("운영 차 이름으로 그림을 고른다", () => {
    for (const m of ["올 뉴 K7", "올 뉴 K7 하이브리드"]) expect(bodyOf({ maker: "기아", model: m }), m).toBe("k7_yg");
    for (const m of ["K7 프리미어", "K7 프리미어 하이브리드"]) expect(bodyOf({ maker: "기아", model: m }), m).toBe("k7_premier");
    expect(bodyOf({ maker: "기아", model: "K7" })).toBe("sedan");
    // 차종 표 K7 YG 줄(0187)이라도 이름이 프리미어면 프리미어 그림
    expect(bodyOf({ model: "K7 프리미어", modelBody: "k7_yg" })).toBe("k7_premier");
    expect(bodyOf({ model: "올 뉴 K7", modelBody: "k7_yg" })).toBe("k7_yg");
    for (const m of ["캐스퍼", "더 뉴 캐스퍼"]) expect(bodyOf({ maker: "현대", model: m }), m).toBe("casper");
  });
  it("캐스퍼 차형 전에 저장한 낱말: SUV 의 '캐스퍼'는 빠진다", () => {
    const w = normBodyWords({ suv: ["투싼", "캐스퍼"] });
    expect(w.suv).toEqual(["투싼"]);
    expect(bodyGuess("캐스퍼", w)).toBe("casper");
  });
});

describe("티볼리 차형(대표 2026-12-25)", () => {
  it("SUV와 같은 부위, 운영 차 이름으로 그림을 고른다", () => {
    expect(partsOf("tivoli").map((p) => p.id).sort()).toEqual(partsOf("suv").map((p) => p.id).sort());
    for (const m of ["티볼리", "티볼리 아머", "베리 뉴 티볼리"]) expect(bodyOf({ maker: "쌍용", model: m }), m).toBe("tivoli");
    // 긴 티볼리 에어는 SUV 그림, 차종 표 줄이 티볼리여도
    expect(bodyOf({ model: "티볼리 에어" })).toBe("suv");
    expect(bodyOf({ model: "티볼리 에어", modelBody: "tivoli" })).toBe("suv");
    // 예전에 저장한 SUV 낱말의 '티볼리'는 '티볼리에어'로
    const w = normBodyWords({ suv: ["투싼", "티볼리"] });
    expect(w.suv).toEqual(["투싼", "티볼리에어"]);
    expect(bodyGuess("베리 뉴 티볼리", w)).toBe("tivoli");
  });
});

describe("투싼 NX4·K8·셀토스·트랙스·트랙스 크로스오버 차형(대표 2026-12-25)", () => {
  it("세단·SUV와 같은 부위", () => {
    for (const [b, base] of [["k8", "sedan"], ["tucson_nx4", "suv"], ["seltos", "suv"], ["trax", "suv"], ["trax_crossover", "suv"]] as [BodyType, BodyType][])
      expect(partsOf(b).map((p) => p.id).sort(), b).toEqual(partsOf(base).map((p) => p.id).sort());
  });
  it("운영 차 이름으로 그림을 고른다", () => {
    for (const m of ["디 올 뉴 투싼 (NX4)", "디 올 뉴 투싼 하이브리드 (NX4)"]) expect(bodyOf({ maker: "현대", model: m }), m).toBe("tucson_nx4");
    expect(bodyOf({ maker: "현대", model: "투싼" })).toBe("suv");
    expect(bodyOf({ maker: "기아", model: "K8" })).toBe("k8");
    expect(bodyOf({ maker: "기아", model: "셀토스" })).toBe("seltos");
    for (const m of ["트랙스", "더 뉴 트랙스"]) expect(bodyOf({ maker: "쉐보레", model: m }), m).toBe("trax");
    expect(bodyOf({ maker: "쉐보레", model: "트랙스 크로스오버" })).toBe("trax_crossover");
    // 차종 표 줄을 따른다
    expect(bodyOf({ model: "트랙스", modelBody: "trax_crossover" })).toBe("trax_crossover");
  });
  it("예전에 저장한 SUV 낱말의 셀토스·트랙스는 새 차형으로", () => {
    const w = normBodyWords({ suv: ["투싼", "셀토스", "트랙스"] });
    expect(w.suv).toEqual(["투싼"]);
    expect(bodyGuess("셀토스", w)).toBe("seltos");
    expect(bodyGuess("더 뉴 트랙스", w)).toBe("trax");
    expect(bodyGuess("트랙스 크로스오버", w)).toBe("trax_crossover");
  });
});

describe("쏘렌토 MQ4·모델 3·스포티지 NQ5·쏘나타 DN8·코나 SX2·코나 OS·G80 DH 차형(대표 2026-12-25)", () => {
  it("세단·SUV와 같은 부위", () => {
    for (const [b, base] of [["sorento_mq4", "suv"], ["model3", "sedan"], ["sportage_nq5", "suv"], ["sonata_dn8", "sedan"], ["kona_sx2", "suv"], ["kona_os", "suv"], ["g80_dh", "sedan"], ["k5_dl3", "sedan"], ["k5_jf", "sedan"], ["ioniq5", "suv"]] as [BodyType, BodyType][])
      expect(partsOf(b).map((p) => p.id).sort(), b).toEqual(partsOf(base).map((p) => p.id).sort());
  });
  it("운영 차 이름(세대 이름이 있을 때)으로 그림을 고른다", () => {
    expect(bodyOf({ maker: "기아", model: "쏘렌토 4세대 (MQ4)" })).toBe("sorento_mq4");
    for (const m of ["디 올 뉴 스포티지 (NQ5)", "더 뉴 스포티지 5세대(NQ5)"]) expect(bodyOf({ maker: "기아", model: m }), m).toBe("sportage_nq5");
    for (const m of ["쏘나타 (DN8)", "쏘나타 디 엣지 하이브리드(DN8)"]) expect(bodyOf({ maker: "현대", model: m }), m).toBe("sonata_dn8");
    // 연식으로 나눔(대표 2026-12-28): 2022년식까지 전기형, 2023년식부터 디 엣지
    expect(bodyOf({ maker: "현대", model: "쏘나타 (DN8)", year: 2021 })).toBe("sonata_dn8_early");
    expect(bodyOf({ maker: "현대", model: "쏘나타 (DN8)", year: 2023 })).toBe("sonata_dn8");
    expect(bodyOf({ modelBody: "sonata_dn8", model: "쏘나타", year: 2022 })).toBe("sonata_dn8_early");
    expect(bodyOf({ modelBody: "sonata_dn8", model: "쏘나타", year: 2024 })).toBe("sonata_dn8");
    expect(bodyOf({ bodyType: "sonata_dn8", year: 2020 })).toBe("sonata_dn8");
    expect(bodyByYear("sonata_dn8", null)).toBe("sonata_dn8");
    expect(bodyOf({ maker: "현대", model: "디 올 뉴 코나(SX2)" })).toBe("kona_sx2");
    expect(bodyOf({ maker: "현대", model: "더 뉴 코나" })).toBe("kona_os");
    expect(bodyOf({ maker: "테슬라", model: "모델 3" })).toBe("model3");
    for (const m of ["K5 3세대", "K5 하이브리드 3세대"]) expect(bodyOf({ maker: "기아", model: m }), m).toBe("k5_dl3");
    for (const m of ["K5 2세대", "더 뉴 K5 2세대"]) expect(bodyOf({ maker: "기아", model: m }), m).toBe("k5_jf");
    expect(bodyOf({ maker: "현대", model: "아이오닉5" }), "아이오닉5").toBe("ioniq5");
    // 더 뉴 아이오닉5(부분변경, 2025~)는 따로 그린 그림(대표 2026-12-29 카드)
    expect(bodyOf({ maker: "현대", model: "더 뉴 아이오닉5" }), "더 뉴 아이오닉5").toBe("ioniq5_fl");
    // 세대 없는 이름은 예전 그대로(차종 표 줄을 따른다)
    expect(bodyOf({ maker: "현대", model: "코나" })).toBe("suv");
    expect(bodyOf({ maker: "현대", model: "쏘나타" })).toBe("sedan");
    expect(bodyOf({ maker: "제네시스", model: "G80" })).toBe("sedan");
  });
});

describe("모닝 JA·스파크 M300·5시리즈 G30·아반떼 MD·SM6·G70·코란도 C300·GV70·베뉴·GV80 차형(대표 2026-12-26)", () => {
  it("해치백·세단·SUV와 같은 부위", () => {
    for (const [b, base] of [["morning_ja", "hatch"], ["spark_m300", "hatch"], ["bmw5_g30", "sedan"], ["avante_md", "sedan"], ["sm6", "sedan"], ["g70", "sedan"], ["korando_c300", "suv"], ["gv70", "suv"], ["venue", "suv"], ["gv80", "suv"]] as [BodyType, BodyType][])
      expect(partsOf(b).map((p) => p.id).sort(), b).toEqual(partsOf(base).map((p) => p.id).sort());
  });
  it("운영 차 이름(세대 이름이 있을 때)으로 그림을 고른다", () => {
    for (const m of ["올 뉴 모닝", "모닝 어반", "모닝(JA)"]) expect(bodyOf({ maker: "기아", model: m }), m).toBe("morning_ja");
    expect(bodyOf({ maker: "쉐보레", model: "스파크(M300)" })).toBe("spark_m300");
    expect(bodyOf({ maker: "BMW", model: "5시리즈 (G30)" })).toBe("bmw5_g30");
    expect(bodyOf({ maker: "현대", model: "아반떼 MD" })).toBe("avante_md");
    expect(bodyOf({ maker: "현대", model: "더 뉴 아반떼 CN7" })).toBe("avante_cn7fl");
    expect(bodyOf({ maker: "르노코리아", model: "SM6" })).toBe("sm6");
    expect(bodyOf({ maker: "제네시스", model: "G70" })).toBe("g70");
    expect(bodyOf({ maker: "KG모빌리티", model: "뷰티풀 코란도" })).toBe("korando_c300");
    expect(bodyOf({ maker: "제네시스", model: "GV70" })).toBe("gv70");
    expect(bodyOf({ maker: "제네시스", model: "GV80" })).toBe("gv80");
    expect(bodyOf({ maker: "현대", model: "베뉴" })).toBe("venue");
    // 세대 없는 이름은 예전 그대로(차종 표 줄을 따른다)
    expect(bodyOf({ maker: "기아", model: "모닝" })).toBe("hatch");
    expect(bodyOf({ maker: "쉐보레", model: "스파크" })).toBe("hatch");
    expect(bodyOf({ maker: "KG모빌리티", model: "코란도" })).toBe("suv");
  });
});
