// 실제 테크베이 주문 7건 15줄(대표가 보낸 글, 2026-12-01)을 그대로 읽고 견적 줄까지 확인한다.
// 운영 서버에는 아무것도 넣지 않는다(DB 없는 계산만).
import { describe, expect, it } from "vitest";
import { defaultDecision, itemLabel, parseLine, REQ_METHOD_LABEL, requestOf, resolveCheck } from "@/modules/partner/techbay-items";
import { parseTechbayNeeds } from "@/modules/partner/techbay-needs";
import { lineMismatches } from "@/modules/repair/line-damage";
import { compileRules } from "@/modules/partner/techbay-rule-set";
import { defaultLaborTable } from "@/modules/repair/labor";
import { buildLines, smallPartOf } from "@/modules/repair/estimate-rules";
import { techbaySeed } from "@/modules/repair/partner-rate-rules";

const ORDERS: Record<string, string[]> = {
  A: ["조 앞 범퍼 측면 긁힘 - 부분도색", "조 앞 휀다 가니시 긁힘 다수 - 도색", "조 앞 휀다 긁힘 다수 - 부분도색"],
  C: ["조수석 뒤 도어 - 판금", "조수석 뒤 쿼터패널 - 판금", "운전석 뒤 범퍼 상단(도색) 유격 - 재조립"],
  D: ["트렁크 리드 내부 , 외부 판금 도색 필요", "뒤범퍼 은색 트림 교체"],
  E: ["앞 범퍼 클래딩(도색) - 한판도색", "운전석 앞 범퍼 - 부분도색"],
  F: ["뒤 스키드플레이트 - 교체", "조수석 뒤 쿼터패널 - 한판도색"],
  G: ["트렁크 스포일러 - 한판도색"],
  H: ["운전석 뒤 쿼터패널 - 한판도색", "운전석 사이드미러 상부커버 - 한판도색"],
};

const read = (t: string) => {
  const p = parseLine(1, "판금/도색", t);
  return `${p.items.map(itemLabel).join(" / ")} (${p.method ? REQ_METHOD_LABEL[p.method] : "-"})`;
};

/** 읽은 줄 → 진단 줄 모양(service.insertTechbayLine 과 같게) → 견적 줄 */
const estimate = (lines: string[]) => {
  const damages = lines.flatMap((t, i) => {
    const p = parseLine(i + 1, "판금/도색", t);
    return p.items.map((it, j) => ({ id: `${i + 1}-${j}`, part: it.part, subPart: it.sub ?? null, sizeCm: null, method: p.method ?? "partial", calibrate: false, paintScope: it.scope ?? "full", innerPanel: !!it.inner, withDetach: !!it.detach }));
  });
  return buildLines(damages, defaultLaborTable(), "solid", "general").map((l) => `${l.laborCode ?? "부품"}${l.laborCode?.startsWith("PNT-") && l.name.includes("부분") ? "(절반)" : ""}`);
};

describe("테크베이 실제 주문 15줄 읽기", () => {
  it("모든 줄을 부위·세부 부품·방법까지 바르게 읽는다", () => {
    expect(Object.values(ORDERS).flat().map(read)).toEqual([
      "앞범퍼 긁힘 · 부분 (도장만)",
      "조수석 앞펜더 가니시 긁힘 (도장만)",
      "조수석 앞펜더 긁힘 · 부분 (도장만)",
      "조수석 뒷도어 찌그러짐 (판금·도장)",
      "조수석 뒤펜더(쿼터) 찌그러짐 (판금·도장)",
      "뒷범퍼 긁힘 · 탈부착 (도장만)",
      "트렁크·테일게이트 찌그러짐 · 안쪽 포함 (판금·도장)",
      "뒷범퍼 트림 찌그러짐 (교환)",
      "앞범퍼 클래딩 긁힘 (도장만)",
      "앞범퍼 긁힘 · 부분 (도장만)",
      "뒷범퍼 스키드플레이트 찌그러짐 (교환)",
      "조수석 뒤펜더(쿼터) 긁힘 (도장만)",
      "트렁크·테일게이트 스포일러 긁힘 (도장만)",
      "운전석 뒤펜더(쿼터) 긁힘 (도장만)",
      "운전석 사이드미러 상부 커버 긁힘 (도장만)",
    ]);
  });

  it("'-' 뒤가 방법, 괄호 속 (도색)은 도장도 함께, '부분'이 없으면 한판(대표 2026-12-01)", () => {
    expect(requestOf("운전석 뒤 범퍼 상단(도색) 유격 - 재조립")).toMatchObject({ method: "paint", scope: "full", inner: false, detach: true });
    expect(requestOf("범퍼 유격 - 재조립")).toMatchObject({ method: "detach", detach: false });
    expect(requestOf("앞 범퍼 클래딩(도색) - 한판도색")).toMatchObject({ method: "paint", scope: "full" });
    expect(requestOf("운전석 앞 범퍼 - 부분도색")).toMatchObject({ method: "paint", scope: "part" });
    expect(requestOf("조 앞 휀다 가니시 긁힘 다수 - 도색")).toMatchObject({ method: "paint", scope: "full" });
  });

  it("요청 방법을 못 읽으면('- 정비') 판금·도장으로 지어내지 않고 직원이 고르게 한다(대표 2026-12-04)", () => {
    const items = [
      { type: "판금/도색", content: "하단 라디에이터그릴 유격 - 재조립" },
      { type: "판금/도색", content: "전면 범퍼 프론트립 파손 - 정비" },
    ];
    const p = parseLine(2, "판금/도색", items[1].content);
    expect(p.method).toBeNull();
    expect(p.status).toBe("check");
    expect(p.issues[0]).toMatch(/요청 방법을 알아보지 못했습니다\('정비'\)/);
    const r = resolveCheck(items, {});
    expect(r.open.map((o) => o.no)).toEqual([2]);
    expect(r.lines[0].method).toBe("detach");
    const ok = resolveCheck(items, { 2: { method: "detach" } });
    expect(ok.open).toEqual([]);
    expect(ok.lines[1].method).toBe("detach");
    // 설정 › 테크베이 '요청 방법'에 낱말을 더하면 바로 알아듣는다
    expect(parseLine(2, "판금/도색", items[1].content, { rules: { "method:4": { add: ["정비"] } } })).toMatchObject({ method: "detach", status: "ok" });
  });

  it("[기능 정비] 줄은 처음부터 기타 요구로 둔다", () => {
    expect(defaultDecision("기능 정비")).toEqual({ skip: true });
    const r = resolveCheck([{ type: "기능 정비", content: "운 1열 시트 백커버 빠짐 - 정비" }, { type: "판금/도색", content: "조수석 뒤 도어 - 판금" }], {});
    expect(r.open).toEqual([]);
    expect(r.lines.map((l) => l.skip)).toEqual([true, false]);
  });
});

describe("테크베이 실제 주문 견적 줄", () => {
  it("A: 범퍼·펜더 부분도색은 절반, 가니시는 그 부품 도장+탈부착(펜더 판 전체로 잡지 않음)", () => {
    expect(estimate(ORDERS.A)).toEqual(["PNT-bumper(절반)", "MAT-bumper", "PNT-molding", "RI-molding", "PNT-fender(절반)", "MAT-fender", "RI-headlamp"]);
  });
  it("C: 판금 두 판 + 뒤범퍼 (도색) 재조립 = 범퍼 도장+탈부착, 뒷도어 판금·도장은 캐치/트림 세트(대표 2026-12-16)", () => {
    expect(estimate(ORDERS.C)).toEqual(["SHT-door", "PNT-door", "MAT-door", "SHT-quarter", "PNT-quarter", "MAT-quarter", "PNT-bumper", "MAT-bumper", "RI-bumper", "RI-taillamp", "SET-catch-trim"]);
  });
  it("D: 트렁크 안쪽(내판) 도장을 더하고, 트림 교체는 범퍼 교환·도장이 아니라 트림 부품+탈부착", () => {
    expect(estimate(ORDERS.D)).toEqual(["SHT-trunk", "PNT-trunk", "MAT-trunk", "INR-trunk", "RI-molding", "부품"]);
  });
  it("E: 클래딩과 범퍼 부분도색이 겹치지 않는다, 클래딩을 칠하면 범퍼를 뗀다(대표 2026-12-24)", () => {
    expect(estimate(ORDERS.E)).toEqual(["PNT-molding", "RI-molding", "PNT-bumper(절반)", "MAT-bumper", "RI-bumper"]);
  });
  it("F·G·H: 스키드플레이트 교체(범퍼도 뗌, 대표 2026-12-24), 스포일러만 도장, 미러 커버 도장", () => {
    expect(estimate(ORDERS.F)).toEqual(["RI-molding", "부품", "PNT-quarter", "MAT-quarter", "RI-bumper", "RI-taillamp"]);
    expect(estimate(ORDERS.G)).toEqual(["PNT-spoiler"]);
    expect(estimate(ORDERS.H)).toEqual(["PNT-quarter", "MAT-quarter", "PNT-mirror", "MAT-mirror", "RI-taillamp", "SET-mirror-trim"]);
  });
  it("같은 판 한판 도장이 있으면 부분도색은 넣지 않고, 같은 범위 두 번은 한 번만", () => {
    expect(estimate(["조 앞 휀다 긁힘 - 한판도색", "조 앞 휀다 긁힘 - 부분도색"])).toEqual(["PNT-fender", "MAT-fender", "RI-headlamp"]);
    expect(estimate(["앞 범퍼 - 도색", "앞 범퍼 긁힘 - 도색"])).toEqual(["PNT-bumper", "MAT-bumper"]);
  });
  it("부분도색 금액은 판 도장의 절반, 내판도 절반", () => {
    const t = defaultLaborTable();
    const [p] = buildLines([{ id: "1", part: "f_bumper", sizeCm: null, method: "paint", calibrate: false, paintScope: "part" }], t, "solid", "general");
    expect(p.laborWon).toBe(t["PNT-bumper"] / 2);
    const inner = buildLines([{ id: "1", part: "trunk", sizeCm: null, method: "paint", calibrate: false, innerPanel: true }], t, "solid", "general").find((l) => l.laborCode === "INR-trunk")!;
    expect(inner.laborWon).toBe(t["PNT-trunk"] / 2);
  });
  it("작은 부품 사전", () => {
    expect(["휠 아치 몰딩", "번호판 가니시", "트림", "클래딩", "스키드플레이트", "리어 스포일러", "하단 스포일러(립)", "디퓨저(하단)", "미러 커버", "범퍼 커버", null].map((x) => smallPartOf(x))).toEqual(["molding", "molding", "molding", "molding", "molding", "spoiler", null, null, null, null, null]);
  });
});

describe("업체 단가표(테크베이)로 계산", () => {
  const seed = techbaySeed();
  const values = Object.fromEntries(Object.entries(seed).flatMap(([k, v]) => (v.dom == null ? [] : [[k, v.dom]])));
  const p = { customerId: "c", name: "테크베이", onDate: "2026-12-01", origin: "dom" as const, values, spotPct: 50 };
  const won = (lines: string[]) => {
    const damages = lines.flatMap((t, i) => parseLine(i + 1, "판금/도색", t).items.map((it, j) => ({ id: `${i}-${j}`, part: it.part, subPart: it.sub ?? null, sizeCm: null, method: parseLine(i + 1, "", t).method ?? "partial", calibrate: false, paintScope: it.scope ?? "full", innerPanel: !!it.inner, withDetach: !!it.detach })));
    return buildLines(damages, defaultLaborTable(), "solid", "general", null, p).map((l) => `${l.laborCode}:${l.laborWon}`);
  };
  it("부분도색은 SPOT-부위(판 단가의 절반), 재료비 줄 없음, 범퍼 재조립은 범퍼 탈부착", () => {
    expect(won(["조 앞 범퍼 측면 긁힘 - 부분도색"])).toEqual(["SPOT-bumper:50000"]);
    expect(won(["운전석 뒤 범퍼 상단(도색) 유격 - 재조립"])).toEqual(["PNT-bumper:100000", "RI-bumper:rear:50000", "RI-taillamp:rear:0"]);
    expect(won(["트렁크 리드 내부 , 외부 판금 도색 필요"])).toEqual(["SHT-trunk:dent:30000", "PNT-trunk:100000", "INR-trunk:50000"]);
    expect(won(["조 앞 휀다 가니시 긁힘 다수 - 도색"])[1]).toBe("RI-molding:20000");
  });
});

describe("메모의 누락N", () => {
  it("작업 항목 중 메모 '누락N'과 같은 줄에 표시한다", () => {
    const t = "테크베이 주문 (요청 2026-12-01)\n[판금/도색] 트렁크 리드 내부 , 외부 판금 도색 필요\n[판금/도색] 뒤범퍼 은색 트림 교체\n메모: 누락1 : 트렁크 리드 내부 , 외부 판금 도색 필요 사유1 : 고지없음 누락2 : 뒤범퍼 은색 트림 교체 12/02 (수) 까지 필히 반납 부탁드립니다.\n외장: 톰보이 카키(TKS)";
    expect(parseTechbayNeeds(t)!.items.map((i) => i.late)).toEqual(["누락1", "누락2"]);
  });
});

describe("전면 하단 그릴 = 앞범퍼(대표 2026-12-04)", () => {
  it("요청 줄은 앞범퍼(세부 부위 하단 그릴)로 읽는다", () => {
    const p = parseLine(1, "판금/도색", "하단 라디에이터그릴 유격 - 재조립");
    expect(p.items).toEqual([{ part: "f_bumper", kind: expect.any(String), sub: "하단 그릴" }]);
    expect(p.method).toBe("detach");
    expect(parseLine(1, "판금/도색", "라디에이터 그릴 파손 - 교환").items[0].part).toBe("grille");
  });
  it("견적 줄 이름 '전면 하단 라디에이터 그릴'이 1번 앞범퍼에 붙어도 어긋남이 아니다", () => {
    const dmg = [{ id: "a", seq: 1, part: "f_bumper" }, { id: "b", seq: 2, part: "grille" }];
    expect(lineMismatches([{ id: "x", damageId: "a", name: "전면 하단 라디에이터 그릴 유격 - 보수", category: "restore" }], dmg)).toEqual([]);
    // 설정에서 그 낱말을 빼면 다시 그릴로 읽는다
    const w = compileRules({ "part:f_bumper": { remove: ["하단라디에이터그릴"] } }).text;
    expect(lineMismatches([{ id: "x", damageId: "a", name: "전면 하단 라디에이터 그릴 유격 - 보수", category: "restore" }], dmg, w)[0]?.suggest?.part).toBe("grille");
  });
  it("테크베이 처음 단가에 그릴 탈부착 3만", () => {
    expect(techbaySeed()["RR-grille"]).toEqual({ dom: 30_000, imp: null });
  });
});

describe("'전체' + 휠하우스 가니쉬(813루3354, 대표 2026-12-16)", () => {
  it("'전체 휠 하우스 가니쉬 도색 필요'는 겉 가니쉬 네 곳(앞펜더·뒤펜더 양쪽)으로 읽는다", () => {
    const p = parseLine(1, "판금/도색", "전체 휠 하우스 가니쉬 도색 필요");
    expect(p.status).toBe("ok");
    expect(p.issues).toEqual([]);
    expect(p.method).toBe("paint");
    expect(p.items.map((i) => `${i.part}/${i.sub}`).sort()).toEqual(["l_f_fender/가니시", "l_quarter/가니시", "r_f_fender/가니시", "r_quarter/가니시"]);
    expect(estimate(["전체 휠 하우스 가니쉬 도색 필요"]).filter((x) => x.startsWith("PNT-")).length).toBe(4);
  });
  it("자리를 적었으면 그 자리만, '전체'가 부위 뒤면 한 판 전체(자리는 묻는 그대로)", () => {
    expect(parseLine(1, "판금/도색", "운 앞 휠하우스 가니쉬 - 도색").items.map((i) => i.part)).toEqual(["l_f_fender"]);
    expect(parseLine(1, "판금/도색", "본넷 전체 도색").items.map((i) => i.part)).toEqual(["hood"]);
    expect(parseLine(1, "판금/도색", "앞범퍼 전체 도색").items.map((i) => i.part)).toEqual(["f_bumper"]);
    expect(parseLine(1, "판금/도색", "범퍼 전체 도색").ask.fr).toBe(true);
  });
  it("휠하우스만 있으면 그대로 안쪽 골격", () => {
    expect(parseLine(1, "판금/도색", "운 앞 휠하우스 - 판금").items.map((i) => i.part)).toEqual(["l_f_wheelhouse"]);
  });
  it("설정 › 테크베이에서 모든 자리 낱말을 빼면 예전처럼 묻는다", () => {
    const p = parseLine(1, "판금/도색", "전체 휠 하우스 가니쉬 도색 필요", { rules: { "pos:all": { remove: ["전체"] } } });
    expect(p.status).toBe("check");
  });
});

describe("휠하우스 커버·휠가이드(대표 2026-12-24 350노2648)", () => {
  it("펜더 판이 아니라 작은 부품 '라이너(휠하우스 커버)'로 읽는다", () => {
    expect(read("운 앞 휠 하우스 커버 파손 - 교체")).toBe("운전석 앞펜더 라이너(휠하우스 커버) 깨짐·크랙 (교환)");
    expect(read("조수석 뒤 휠가이드 파손 - 교체")).toContain("조수석 뒤펜더(쿼터) 라이너(휠하우스 커버)");
    expect(smallPartOf("라이너(휠하우스 커버)")).toBe("molding");
    // 헤드램프를 떼지 않는다
    expect(estimate(["운 앞 휠 하우스 커버 파손 - 교체"])).not.toContain("RI-headlamp");
  });
});
