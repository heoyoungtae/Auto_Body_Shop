import { describe, expect, it } from "vitest";
import { carPatch, colorNameOf } from "@/modules/partner/techbay-car";
import { modelText, carText } from "@/modules/customer/generations";

const empty = {
  vin: null,
  year: null,
  registeredOn: null,
  fuel: null,
  colorName: null,
  colorHex: null,
  mileage: null,
};
// 상품화 앱 실제 응답(168두7113, 2026-12-15 확인)을 toOrder 로 바꾼 값
const o = {
  vin: "KMHLR41EEMU074552",
  year: 2021,
  regDate: "2020-10-20",
  fuel: "가솔린",
  color: "사이버 그레이(C5G)",
  colorHex: ["#BCBAB9"],
  mileage: 57928,
};

describe("상품화 차량 정보 → 차량 정보 빈 칸", () => {
  it("빈 차는 모두 채움", () => {
    expect(carPatch(empty, o, { mileage: "up", today: "2026-12-15" })).toEqual({
      vin: "KMHLR41EEMU074552",
      year: 2021,
      registeredOn: "2020-10-20",
      fuel: "휘발유", // 지난 주문 사본의 가솔린은 법정 표기로
      colorName: "사이버 그레이",
      colorHex: ["#BCBAB9"],
      mileage: 57928,
      mileageOn: "2026-12-15",
    });
  });
  it("이미 있는 값은 그대로, 주행거리는 더 클 때만(up)", () => {
    const v = {
      vin: "KMHLR41EEMU000000",
      year: 2020,
      registeredOn: "2020-09-01",
      fuel: "디젤",
      colorName: "회색",
      colorHex: ["#000000"],
      mileage: 60000,
    };
    expect(carPatch(v, o, { mileage: "up", today: "2026-12-15" })).toEqual({});
    expect(
      carPatch({ ...v, mileage: 50000 }, o, {
        mileage: "up",
        today: "2026-12-15",
      }),
    ).toEqual({ mileage: 57928, mileageOn: "2026-12-15" });
    expect(
      carPatch({ ...v, mileage: 50000 }, o, {
        mileage: "empty",
        today: "2026-12-15",
      }),
    ).toEqual({});
    expect(
      carPatch({ ...v, mileage: null }, o, {
        mileage: "empty",
        today: "2026-12-15",
      }),
    ).toEqual({ mileage: 57928, mileageOn: "2026-12-15" });
  });
  it("틀린 값은 넣지 않음", () => {
    expect(
      carPatch(
        empty,
        { vin: "123", regDate: "2030-01-01", year: 1900 },
        { mileage: false, today: "2026-12-15" },
      ),
    ).toEqual({});
  });
  it("색 이름", () => {
    expect(colorNameOf("판테라 그레이(PG9)")).toBe("판테라 그레이");
    expect(colorNameOf("회색")).toBeNull();
    expect(colorNameOf("")).toBeNull();
  });
});

describe("차종에 세대 겹치지 않게", () => {
  it("차종 이름에 세대가 있으면 다시 안 붙임", () => {
    expect(modelText("싼타페 TM", "TM")).toBe("싼타페 TM");
    expect(modelText("트랙스 크로스오버", "크로스오버")).toBe(
      "트랙스 크로스오버",
    );
    expect(modelText("S클래스 (W223)", "W223")).toBe("S클래스 (W223)");
    expect(modelText("아반떼", "CN7")).toBe("아반떼 CN7");
    expect(modelText("캐스퍼", "AX1")).toBe("캐스퍼 AX1");
    expect(
      carText({
        maker: "현대",
        model: "올 뉴 아반떼 (CN7)",
        generation: "CN7",
      }),
    ).toBe("현대 올 뉴 아반떼 (CN7)");
  });
});
