// 법령 근거 모음(refs.json)이 앱 글과 맞는지. 새 근거 글을 넣었으면: LAW_REFS_WRITE=1 npx vitest run tests/unit/law-refs.test.ts
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { findCitations, joParam } from "@/modules/law/cite";
import { buildLawRefs } from "@/modules/law/refs-build";

const ROOT = join(__dirname, "../..");
const FILE = join(ROOT, "src/modules/law/refs.json");

describe("법령 근거 찾기", () => {
  const pick = (s: string) => findCitations(s).map((c) => `${c.law} ${c.jo}`);
  it("법 이름·줄임말·시행령·이어지는 조", () => {
    expect(pick("근로기준법 제36조·퇴직급여법 제9조")).toEqual(["근로기준법 36", "근로자퇴직급여 보장법 9"]);
    expect(pick("소득세법 제12조 제3호, 시행령 제17조의2")).toEqual(["소득세법 12", "소득세법 시행령 17의2"]);
    expect(pick("근로기준법 제41조, 같은 법 시행령 제21조")).toEqual(["근로기준법 41", "근로기준법 시행령 21"]);
    expect(pick("근로기준법 제53조·제56조")).toEqual(["근로기준법 53", "근로기준법 56"]);
    expect(pick("고용보험 및 산업재해보상보험의 보험료징수 등에 관한 법률 시행령 제12조")).toEqual(["고용보험 및 산업재해보상보험의 보험료징수 등에 관한 법률 시행령 12"]);
  });
  it("취업규칙·표준서의 조는 법령 근거가 아님", () => {
    expect(pick("(근로기준법 제53조, 취업규칙 제15조)")).toEqual(["근로기준법 53"]);
    expect(pick("제53조는 좋다")).toEqual([]);
  });
  it("법제처 JO 값", () => {
    expect(joParam("53")).toBe("005300");
    expect(joParam("17의2")).toBe("001702");
  });
});

describe("법령 근거 모음(refs.json)", () => {
  it("앱 글과 같다", () => {
    const now = buildLawRefs(ROOT);
    const text = `${JSON.stringify(now, null, 1)}\n`;
    if (process.env.LAW_REFS_WRITE) writeFileSync(FILE, text);
    const saved = readFileSync(FILE, "utf8");
    expect(saved, "법령 근거 글이 바뀌었습니다. LAW_REFS_WRITE=1 npx vitest run tests/unit/law-refs.test.ts 로 refs.json 을 다시 만드세요").toBe(text);
    expect(now.length).toBeGreaterThan(50);
  });
});
