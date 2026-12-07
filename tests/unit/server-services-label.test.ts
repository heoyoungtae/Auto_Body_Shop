import { describe, expect, it } from "vitest";
import { servicesLabel } from "@/modules/platform/server-ops";

describe("servicesLabel", () => {
  it("프로그램 이름·상태를 쉬운 말로", () => {
    expect(servicesLabel("app running, caddy running, clamav running(healthy), db running(healthy), jobs running")).toBe("앱 정상 · 접속 관문 정상 · 바이러스 검사 정상 · 데이터베이스 정상 · 예약 작업 정상");
  });
  it("멈춤·이상·모르는 이름", () => {
    expect(servicesLabel("app exited, db running(unhealthy), clamav running(starting), foo running")).toBe("앱 멈춤 · 데이터베이스 이상 있음 · 바이러스 검사 켜는 중 · foo 정상");
  });
});
