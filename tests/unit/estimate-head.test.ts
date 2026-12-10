import { describe, expect, it } from "vitest";
import { headInfoOf, staleText } from "@/modules/repair/estimate-head";

const made = new Date("2026-12-10T01:00:00Z");
const veh = { maker: "쉐보레", colorCode: null, colorName: null, coat: null, colorKind: null, origin: null, options: [] as string[] };
const est = { paintGrade: "metallic", origin: "dom", rateCustomerId: "c1", createdAt: made };

describe("견적 머리 출처·관제 늦게 들어옴", () => {
  it("관제 값이 없으면 국산·수입과 도장 등급은 짐작", () => {
    const h = headInfoOf(est, veh, []);
    expect(h.originSrc?.kind).toBe("guess");
    expect(h.gradeSrc.kind).toBe("guess");
    expect(h.color).toBeNull();
    expect(h.stale).toEqual({});
  });

  it("견적 뒤 관제가 수입·솔리드를 채우면 띠로 알림", () => {
    const v = { ...veh, origin: "imp", colorCode: "GAZ", colorName: "서밋 화이트", coat: 1, colorKind: "solid" };
    const fills = [{ at: new Date("2026-12-10T02:00:00Z"), keys: ["origin", "colorCode", "colorName", "coat", "colorKind"] }];
    const h = headInfoOf(est, v, fills);
    expect(h.stale).toEqual({ origin: "imp", paintGrade: "solid" });
    expect(h.originSrc?.kind).toBe("guess");
    expect(h.color).toBe("GAZ 서밋 화이트 · 1코트");
    expect(staleText(est, h.stale)).toEqual({ now: "수입·솔리드", was: "국산·메탈릭" });
  });

  it("견적 전에 관제가 채웠으면 관제 딱지, 띠 없음", () => {
    const v = { ...veh, origin: "imp", colorKind: "metal", coat: 2 };
    const fills = [{ at: new Date("2026-12-10T00:30:00Z"), keys: ["origin", "coat", "colorKind"] }];
    const h = headInfoOf({ ...est, origin: "imp" }, v, fills);
    expect(h.originSrc?.kind).toBe("rsc");
    expect(h.gradeSrc.kind).toBe("rsc");
    expect(h.stale).toEqual({});
  });

  it("색 글에 코트를 늘 붙인다", () => {
    const h = headInfoOf({ ...est, paintGrade: "solid" }, { ...veh, colorCode: "W1", coat: 2, colorKind: "solid" }, []);
    expect(h.color).toBe("W1 · 2코트");
    expect(h.gradeSrc.kind).toBe("vehicle");
  });

  it("사람이 바꾼 등급은 직접", () => {
    const h = headInfoOf({ ...est, paintGrade: "pearl" }, { ...veh, colorKind: "solid", coat: 1 }, []);
    expect(h.gradeSrc.kind).toBe("manual");
  });
});
