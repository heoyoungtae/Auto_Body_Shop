// 앱 링크는 미리 불러오지 않는다(대표 2026-12-14 요청 폭주 오차단): next/link 를 바로 쓰지 말고 @/app/_link 를 쓴다
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

function files(dir: string): string[] {
  return readdirSync(dir).flatMap((n) => {
    const p = join(dir, n);
    return statSync(p).isDirectory() ? files(p) : /\.(tsx?|jsx?)$/.test(n) ? [p] : [];
  });
}

describe("링크 미리 불러오기", () => {
  it("next/link 는 _link.tsx 에서만 쓴다", () => {
    const bad = files("src").filter((f) => !f.endsWith(join("app", "_link.tsx")) && /from\s+["']next\/link["']/.test(readFileSync(f, "utf8")));
    expect(bad).toEqual([]);
  });
});
