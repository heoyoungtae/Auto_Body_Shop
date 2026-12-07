// 부품대기 출고·재입고 규칙(대표 2026-12-07 '같은 수리 건 이어가기')
import { describe, expect, it } from "vitest";
import { awayMs, currentOut, inShopDays, lastOutAt, newItems, visitNo, type PartsOut } from "@/modules/repair/parts-out-rules";
import { pickRscCar } from "@/modules/partner/rsc-follow-rules";

const out = (outAt: string, backAt?: string): PartsOut => ({ outAt, outBy: "u", note: "테일램프", receiver: "", steps: [], ...(backAt ? { backAt } : {}) });

describe("부품대기 출고 기록", () => {
  it("지금 밖에 있는지·몇 번째 입고인지", () => {
    expect(currentOut([])).toBeNull();
    expect(visitNo([])).toBe(1);
    const a = [out("2026-12-01T01:00:00Z")];
    expect(currentOut(a)?.note).toBe("테일램프");
    expect(visitNo(a)).toBe(1);
    const b = [out("2026-12-01T01:00:00Z", "2026-12-05T01:00:00Z")];
    expect(currentOut(b)).toBeNull();
    expect(visitNo(b)).toBe(2);
    expect(lastOutAt(b)?.toISOString()).toBe("2026-12-01T01:00:00.000Z");
  });
  it("밖에 있던 기간은 수리 기간에서 뺀다", () => {
    const b = [out("2026-12-02T00:00:00Z", "2026-12-06T00:00:00Z")];
    expect(awayMs(b, new Date("2026-12-08T00:00:00Z"))).toBe(4 * 86400_000);
    expect(inShopDays(new Date("2026-12-01T00:00:00Z"), new Date("2026-12-08T00:00:00Z"), b)).toBe(3);
    // 지금 밖이면 지금까지
    expect(awayMs([out("2026-12-02T00:00:00Z")], new Date("2026-12-03T00:00:00Z"))).toBe(86400_000);
  });
  it("재입고 주문의 새 요청 줄(띄어쓰기 무시)", () => {
    expect(newItems(["본넷 - 한판도색", "운전석 테일램프 - 교환"], ["운전석 테일램프 -교환", "뒷범퍼 - 부분도색"])).toEqual(["뒷범퍼 - 부분도색"]);
  });
});

describe("관제 차 고르기(부품대기 재입고)", () => {
  const at = (s: string) => new Date(s);
  const first = { id: 1, createdAt: at("2026-12-01T00:30:00Z") };
  const second = { id: 2, createdAt: at("2026-12-10T00:30:00Z") };
  it("먼저 출고한 뒤에 생긴 관제 차만 이번 방문 것", () => {
    const backAt = at("2026-12-10T00:00:00Z");
    const outAt = at("2026-12-04T00:00:00Z");
    expect(pickRscCar([second, first], backAt, [at("2026-12-01T00:00:00Z")], outAt)?.id).toBe(2);
    // 2차 관제 차가 아직 없으면 1차 관제 차를 따라가지 않는다
    expect(pickRscCar([first], backAt, [at("2026-12-01T00:00:00Z")], outAt)).toBeNull();
    expect(pickRscCar([{ id: 3, createdAt: null }], backAt, [], outAt)).toBeNull();
  });
});
