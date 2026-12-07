// 홈페이지 약속 문구가 운영과 맞는지(대표 2026-12-08): 블렌딩 안 함, 도막 두께는 간소화 설정대로
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { defaultPolicy } from "@/modules/platform/policy";
import { filmAll, filmPhrase } from "@/modules/site/claims";

describe("홈페이지 약속 문구", () => {
  it("블렌딩(번지게 칠하기) 문구가 홈페이지 글에 없다", () => {
    const dir = join(process.cwd(), "src/modules/site");
    for (const f of readdirSync(dir).filter((x) => x.endsWith(".ts") && x !== "starters.ts")) {
      const src = readFileSync(join(dir, f), "utf8");
      expect(src, f).not.toMatch(/번지게 칠|경계가 보이지 않/);
    }
  });
  it("도막 두께: 간소화로 자비 건 측정을 생략하면 '보험 수리는 측정'", () => {
    const p = defaultPolicy();
    p["simple.qc_quick"] = 1;
    expect(filmAll(p)).toBe(false);
    expect(filmPhrase(p)).toContain("보험 수리는 두께");
    p["simple.qc_quick"] = 0;
    expect(filmAll(p)).toBe(true);
    expect(filmPhrase(p)).toMatch(/^도막 두께\(\d+~\d+μm\)$/);
  });
});

import { backupLine } from "@/modules/platform/server-ops";
describe("서버 백업 줄", () => {
  it("ok=1/0 을 정상/실패로", () => {
    expect(backupLine("2026-12-08 03:00 ok=1 DB 2.1M, 파일 30M")).toBe("2026-12-08 03:00 정상 · DB 2.1M, 파일 30M");
    expect(backupLine("2026-12-08 04:00 ok=0 되살릴 백업 파일 없음(~/backups)")).toBe("2026-12-08 04:00 실패 · 되살릴 백업 파일 없음(~/backups)");
    expect(backupLine("")).toBe("-");
  });
});
