// 입고완료 뒤 관제 차량 정보 채우기(대표 2026-12-04): 실제 관제 값 모양으로 빈 칸 채우기·다른 값 알림·추가 요청·반납일
import { describe, expect, it } from "vitest";
import { rscCarOf, rscInfoOf } from "@/modules/partner/rsc";
import {
  duePlan,
  FILL_DEFAULTS,
  fillPlan,
  newExtras,
} from "@/modules/partner/rsc-fill";
import { gradeOf } from "@/modules/customer/paint-info";

const CARNIVAL = {
  id: 14350,
  car_number: "33보6677",
  color: "스노우 화이트 펄",
  color_code: "SWP",
  coat_type: "coat_3",
  gloss_type: "glossy",
  color_type: "metal_or_pearl",
  car_type: "국산",
  year: 2016,
  parts: [],
  order_links: [
    {
      order_items: [
        {
          id: 1,
          type: "painting",
          content: "본네트 - 도색",
          tags: [
            {
              type: "additional_reconditioning",
              reason: "본네트 데칼 자국 및 부식으로 도색 필요",
            },
          ],
        },
        { id: 2, content: "앞범퍼 - 부분도색", tags: [] },
      ],
      manager_memo:
        "누락1 : 본네트 - 도색\n\n12/05 (토) 까지 필히 반납 부탁드립니다.",
    },
  ],
};
const empty = {
  colorCode: null,
  colorName: null,
  coat: null,
  gloss: null,
  colorKind: null,
  origin: null,
  year: null,
  options: [] as string[],
};

describe("관제 차량 정보 읽기", () => {
  it("색상·코트·광·색 종류·국산/수입·연식", () => {
    expect(rscInfoOf(CARNIVAL)).toEqual({
      colorName: "스노우 화이트 펄",
      colorCode: "SWP",
      coat: 3,
      gloss: "glossy",
      colorKind: "metal",
      colorFamily: null,
      // 관제 도장 정보 원래 값(색상 코드 표에 그대로 둠, 대표 2026-12-18)
      paintRaw: { color: "스노우 화이트 펄", color_code: "SWP", coat_type: "coat_3", gloss_type: "glossy", color_type: "metal_or_pearl" },
      origin: "dom",
      year: 2016,
      model: null,
    });
    // 관제 차종 이름(2026-12-20 실제 응답 80너0301 model "포터II")
    expect(rscInfoOf({ ...CARNIVAL, model: " 포터II " }).model).toBe("포터II");
    // 차종 글이 빈 차만 채운다
    expect(fillPlan({ ...empty, model: null }, { ...rscInfoOf(CARNIVAL), model: "포터II" }, FILL_DEFAULTS).set.model).toBe("포터II");
    expect(fillPlan({ ...empty, model: "포터2" }, { ...rscInfoOf(CARNIVAL), model: "포터II" }, FILL_DEFAULTS).set.model).toBeUndefined();
    // 색 계열(color_family, 2026-12-18 실제 응답 확인)
    expect(rscInfoOf({ ...CARNIVAL, color_family: "white" }).colorFamily).toBe("white");
    expect(
      rscInfoOf({
        color: "알파인 화이트",
        color_code: "300",
        coat_type: "coat_2",
        color_type: "solid",
        car_type: "수입",
      }),
    ).toMatchObject({ coat: 2, colorKind: "solid", origin: "imp" });
    expect(
      rscInfoOf({ color: "버건디 레드", color_code: "" }).colorCode,
    ).toBeNull();
  });
  it("추가 요청 항목·관리자 메모", () => {
    const c = rscCarOf(CARNIVAL, "in_progress");
    expect(c.extras).toEqual([
      {
        content: "본네트 - 도색",
        reason: "본네트 데칼 자국 및 부식으로 도색 필요",
      },
    ]);
    expect(c.memo).toContain("12/05");
  });
});

describe("채우기 계획", () => {
  const info = rscInfoOf(CARNIVAL);
  it("빈 칸만 채우고 3코트면 수리 사양도", () => {
    const p = fillPlan(empty, info, FILL_DEFAULTS);
    expect(p.set).toEqual({
      colorCode: "SWP",
      colorName: "스노우 화이트 펄",
      coat: 3,
      gloss: "glossy",
      colorKind: "metal",
      origin: "dom",
      year: 2016,
      options: ["paint3"],
    });
    expect(p.differ).toEqual([]);
  });
  it("이미 적힌 값은 그대로, 다르면 알림(대소문자·띄어쓰기는 같은 값)", () => {
    const p = fillPlan(
      {
        ...empty,
        colorCode: "swp",
        colorName: "스노우화이트펄",
        origin: "imp",
        options: ["paint3"],
      },
      info,
      FILL_DEFAULTS,
    );
    expect(p.set).not.toHaveProperty("colorCode");
    expect(p.set).not.toHaveProperty("origin");
    expect(p.differ).toEqual(["국산·수입: 관제 국산, 이 앱 수입"]);
  });
  it("끈 항목은 건드리지 않음", () => {
    const p = fillPlan(empty, info, {
      ...FILL_DEFAULTS,
      color: false,
      paint: false,
      origin: false,
    });
    expect(p.set).toEqual({ year: 2016 });
  });
  it("도장 등급 기본값", () => {
    expect(gradeOf({ coat: 3 })).toBe("tricoat");
    expect(gradeOf({ coat: 2, colorKind: "solid" })).toBe("solid");
    expect(
      gradeOf({ coat: 2, colorKind: "metal", colorName: "오로라 블랙 펄" }),
    ).toBe("pearl");
    expect(
      gradeOf({ coat: 2, colorKind: "metal", colorName: "판테라 그레이" }),
    ).toBe("metallic");
    expect(gradeOf({})).toBe("metallic");
  });
  it("추가 요청 항목은 우리 주문에 없을 때만", () => {
    const c = rscCarOf(CARNIVAL, "in_progress");
    expect(
      newExtras(c.extras, ["앞범퍼 - 부분도색"]).map((x) => x.content),
    ).toEqual(["본네트 - 도색"]);
    expect(newExtras(c.extras, ["본네트-도색", "앞범퍼 - 부분도색"])).toEqual(
      [],
    );
  });
  it("반납일: 비었으면 채우고 다르면 알림", () => {
    const memo = rscCarOf(CARNIVAL, "in_progress").memo;
    expect(duePlan(memo, "2026-12-04", null)).toEqual({ fill: "2026-12-05" });
    expect(duePlan(memo, "2026-12-04", "2026-12-05")).toEqual({});
    expect(duePlan(memo, "2026-12-04", "2026-12-06").differ).toContain(
      "2026-12-05",
    );
  });
});
