import { describe, expect, it } from "vitest";
import { kmaBase, kmaGrid, parseKma, publicIp, weatherKind } from "@/modules/platform/lock-weather";

describe("잠금 화면 날씨", () => {
  it("위도·경도 → 기상청 격자(서울 시청 60,127 · 부산 98,76)", () => {
    expect(kmaGrid(37.5665, 126.978)).toEqual({ nx: 60, ny: 127 });
    expect(kmaGrid(35.1796, 129.0756)).toEqual({ nx: 98, ny: 76 });
  });
  it("초단기예보 발표 시각: 45분 전이면 한 시간 앞, 자정 넘김", () => {
    expect(kmaBase(new Date("2026-12-05T01:50:00Z"))).toEqual({ date: "20261205", time: "1030" });
    expect(kmaBase(new Date("2026-12-05T01:30:00Z"))).toEqual({ date: "20261205", time: "0930" });
    expect(kmaBase(new Date("2026-12-04T15:10:00Z"))).toEqual({ date: "20261204", time: "2330" });
  });
  it("초단기예보 읽기: 가장 이른 시각의 기온·하늘·강수", () => {
    const it = (category: string, fcstTime: string, fcstValue: string) => ({ category, fcstTime, fcstValue });
    const body = { response: { body: { items: { item: [it("T1H", "1200", "2.4"), it("SKY", "1200", "4"), it("PTY", "1200", "0"), it("T1H", "1100", "1.6"), it("SKY", "1100", "1"), it("PTY", "1100", "3")] } } } };
    expect(parseKma(body)).toEqual({ temp: 2, kind: "snow", label: "눈" });
    expect(parseKma({})).toBeNull();
  });
  it("WMO 번호 → 날씨", () => {
    expect(weatherKind(0).kind).toBe("clear");
    expect(weatherKind(63).kind).toBe("rain");
    expect(weatherKind(73).kind).toBe("snow");
    expect(weatherKind(95).kind).toBe("storm");
  });
  it("사설 주소는 위치를 찾지 않는다", () => {
    expect(publicIp("192.168.0.5")).toBeNull();
    expect(publicIp("::ffff:10.0.0.1")).toBeNull();
    expect(publicIp("1.214.3.4")).toBe("1.214.3.4");
  });
});
