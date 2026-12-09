import { describe, expect, it } from "vitest";
import { backupLabel, ddnsStatusLabel, servicesLabel, upsLabel } from "@/modules/platform/server-ops";

describe("servicesLabel", () => {
  it("프로그램 이름·상태를 쉬운 말로", () => {
    expect(servicesLabel("app running, caddy running, clamav running(healthy), db running(healthy), jobs running")).toBe("앱 정상 · 접속 관문 정상 · 바이러스 검사 정상 · 데이터베이스 정상 · 예약 작업 정상");
  });
  it("멈춤·이상·모르는 이름", () => {
    expect(servicesLabel("app exited, db running(unhealthy), clamav running(starting), foo running")).toBe("앱 멈춤 · 데이터베이스 이상 있음 · 바이러스 검사 켜는 중 · foo 정상");
  });
});


describe("ddnsStatusLabel", () => {
  const now = Date.parse("2026-12-08T00:42:00+09:00");
  it("정상이면 마지막 확인 시각", () => {
    expect(ddnsStatusLabel("2026-12-08 00:40 ok 주소 그대로(1.2.3.4)", "direct", now)).toEqual({ text: "마지막 확인 12-08 00:40 정상 · 주소 그대로(1.2.3.4)", bad: false });
  });
  it("지금 실패 중", () => {
    expect(ddnsStatusLabel("2026-12-08 00:40 fail 공인 IP 확인 실패(인터넷?)", "direct", now)).toEqual({ text: "실패 중: 공인 IP 확인 실패(인터넷?)(12-08 00:40 확인)", bad: true });
  });
  it("15분 넘게 확인 없음", () => {
    expect(ddnsStatusLabel("2026-12-08 00:10 ok 주소 그대로(1.2.3.4)", "direct", now).text).toContain("32분째 확인 없음");
  });
  it("터널·기록 없음", () => {
    expect(ddnsStatusLabel("", "tunnel", now).text).toBe("-");
    expect(ddnsStatusLabel("", "direct", now).text).toContain("확인 기록 없음");
  });
});


describe("backupLabel", () => {
  it("ok=1 → 성공, DB → 데이터베이스", () => {
    expect(backupLabel("2026-12-07 03:00 ok=1 DB 784K, 파일 916M")).toBe("2026-12-07 03:00 성공 · 데이터베이스 784K, 파일 916M");
    expect(backupLabel("2026-12-07 03:00 ok=0 DB 784K, 백업 디스크 복사 실패")).toBe("2026-12-07 03:00 실패 · 데이터베이스 784K, 백업 디스크 복사 실패");
    expect(backupLabel("이상한 줄")).toBe("이상한 줄");
  });
});

describe("upsLabel", () => {
  it("UPS 원문을 쉬운 말로", () => {
    expect(upsLabel("ONLINE, 배터리 100%")).toBe("전기 정상, 배터리 100%");
    expect(upsLabel("ONBATT, 배터리 80%")).toBe("정전, 배터리로 동작, 배터리 80%");
    expect(upsLabel("ONLINE CHARGING, 배터리 90%")).toBe("전기 정상 · 충전 중, 배터리 90%");
  });
});
