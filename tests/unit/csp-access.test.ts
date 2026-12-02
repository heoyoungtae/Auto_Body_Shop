import { describe, expect, it } from "vitest";
import { CSP, CSP_ENFORCE_FROM, cspHeaderName, cspReportLine } from "@/modules/platform/csp";
import { closedFolder } from "@/modules/platform/file-access";

describe("화면 보호 정책(CSP)", () => {
  it("한 주는 보고만, 그 뒤 막기", () => {
    expect(cspHeaderName(new Date("2026-12-02T03:00:00Z"))).toBe("Content-Security-Policy-Report-Only");
    expect(cspHeaderName(new Date(`${CSP_ENFORCE_FROM}T00:00:00+09:00`))).toBe("Content-Security-Policy");
  });
  it("바깥 스크립트·틀 끼우기·폼 보내기를 막고 주소 찾기는 허용", () => {
    expect(CSP).toMatch(/object-src 'none'/);
    expect(CSP).toMatch(/frame-ancestors 'self'/);
    expect(CSP).toMatch(/form-action 'self'/);
    expect(CSP).toMatch(/script-src 'self' 'unsafe-inline' https:\/\/\*\.daumcdn\.net/);
  });
  it("보고 한 줄로, 확장 기능 보고는 버림", () => {
    expect(cspReportLine({ "csp-report": { "effective-directive": "script-src-elem", "blocked-uri": "https://evil.example/x.js", "document-uri": "https://jmotors.co.kr/request?x=1" } })).toEqual({ message: "화면 보호(CSP) script-src-elem 위반: evil.example", path: "/request" });
    expect(cspReportLine({ "csp-report": { "effective-directive": "script-src", "blocked-uri": "chrome-extension://abc" } })).toBeNull();
    expect(cspReportLine({})).toBeNull();
  });
});

describe("직원 파일 보기 폴더별 권한", () => {
  const tech = { id: "t", roles: ["technician" as const] };
  const owner = { id: "o", roles: ["owner" as const] };
  it("암호화 서류·격리·전용 화면 폴더는 닫힘", () => {
    expect(closedFolder("hr/u1/a.bin", owner)).toMatch(/암호화/);
    expect(closedFolder("shop/bizreg/a.bin", owner)).toMatch(/암호화/);
    expect(closedFolder("quarantine/ro/x.jpg", owner)).toMatch(/격리/);
    expect(closedFolder("legal/1/a.pdf", owner)).toMatch(/대장 화면/);
    expect(closedFolder("corr/1/a.pdf", tech)).toMatch(/대장 화면/);
  });
  it("견적서 원본은 공장장·대표만, 수리 사진은 누구나", () => {
    expect(closedFolder("quotes/QT-1/a.xlsx", tech)).toMatch(/공장장·대표/);
    expect(closedFolder("quotes/QT-1/a.xlsx", owner)).toBeNull();
    expect(closedFolder("ro/RO-1/a.jpg", tech)).toBeNull();
  });
});
