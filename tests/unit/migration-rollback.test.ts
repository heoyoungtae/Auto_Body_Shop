// 이전 버전 되돌리기(대표 2026-12-02): 되돌려도 DB 는 그대로 두므로, 이전 버전 앱이 새 DB 에서 돌 수 있어야 한다.
// 그래서 DB 변경은 '칸·표 더하기'만 한다. 칸 지우기·이름 바꾸기·모양 바꾸기, 기본값 없는 필수 칸 더하기는 막는다
// (이전 버전이 그 칸을 찾거나, 새 필수 칸을 모른 채 저장하다 실패한다).
// 꼭 필요하면 파일에 `-- rollback-unsafe: 이유` 를 적는다. 그러면 이 검사를 넘기되, 서버가 그 버전 앞으로 되돌릴 때 '주의'를 띄운다.
// 값을 바꾸는 UPDATE·DELETE 도 서버가 '주의'를 띄운다(deploy/minipc/agent.sh).
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const DIR = "src/db/migrations";
const BAD: [RegExp, string][] = [
  [/\bDROP\s+COLUMN\b/i, "칸 지우기(DROP COLUMN)"],
  [/\bDROP\s+TABLE\b/i, "표 지우기(DROP TABLE)"],
  [/\bRENAME\b/i, "이름 바꾸기(RENAME)"],
  [/\bSET\s+DATA\s+TYPE\b|\bALTER\s+COLUMN\s+"?\w+"?\s+TYPE\b/i, "칸 모양 바꾸기(TYPE)"],
  [/\bSET\s+NOT\s+NULL\b/i, "있는 칸을 필수로(SET NOT NULL)"],
];

function rollbackProblems(sql: string): string[] {
  if (/--\s*rollback-unsafe:/i.test(sql)) return [];
  const out: string[] = [];
  for (const stmt of sql.split(/-->\s*statement-breakpoint|;\s*\n/)) {
    for (const [re, what] of BAD) if (re.test(stmt)) out.push(what);
    // 기본값 없는 필수 칸 더하기: 이전 버전이 저장할 때 그 칸을 몰라 실패한다
    for (const m of stmt.matchAll(/ADD\s+COLUMN\s+[^,;]*/gi)) if (/NOT\s+NULL/i.test(m[0]) && !/DEFAULT/i.test(m[0])) out.push("기본값 없는 필수 칸 더하기(NOT NULL, DEFAULT 없음)");
  }
  return out;
}

describe("DB 변경은 되돌려도 이전 버전이 돌 수 있게(칸·표 더하기만)", () => {
  it("모든 DB 변경 파일", () => {
    const bad = readdirSync(DIR)
      .filter((f) => f.endsWith(".sql"))
      .flatMap((f) => rollbackProblems(readFileSync(join(DIR, f), "utf8")).map((w) => `${f}: ${w}`));
    expect(bad).toEqual([]);
  });
  it("검사가 실제로 잡는다", () => {
    expect(rollbackProblems('ALTER TABLE "a" DROP COLUMN "b";')).toHaveLength(1);
    expect(rollbackProblems('ALTER TABLE "a" RENAME COLUMN "b" TO "c";')).toHaveLength(1);
    expect(rollbackProblems('ALTER TABLE "a" ADD COLUMN "b" text NOT NULL;')).toHaveLength(1);
    expect(rollbackProblems('ALTER TABLE "a" ADD COLUMN "b" text DEFAULT \'\' NOT NULL;')).toEqual([]);
    expect(rollbackProblems('ALTER TABLE "a" ADD COLUMN "b" text;')).toEqual([]);
    expect(rollbackProblems('ALTER TABLE "a" ALTER COLUMN "b" SET DATA TYPE integer;')).toHaveLength(1);
    expect(rollbackProblems('-- rollback-unsafe: 옛 칸 정리\nALTER TABLE "a" DROP COLUMN "b";')).toEqual([]);
  });
});
