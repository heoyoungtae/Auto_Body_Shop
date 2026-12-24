// 조문 본문 속 조항·별지 찾기와 글 다듬기(대표 2026-12-24 "본문에 언급된 조항이나 별지는?")
import { describe, expect, it } from "vitest";
import { formCites, innerCites, tidyArticle } from "@/modules/law/cite";
import { lawFileUrl, matchByl, parseByl } from "@/modules/law/store";

const B = "제134조(자동차정비업자의 사후관리등)\n①정비업자가 법 제58조제5항제7호에 따라, 법 제71조제2항 단서\n②별지 제89호의3서식의 견적서와 별지 제89호의2서식의 명세서를 발급하고, 제1항제2호의 내용을 고지. 다만, <개정 2019.12.9>가. 무상수리를 하는 경우나. 제132조 각 호의 정비를 하는 경우";

describe("본문 속 조항", () => {
  it("법·영·규칙·「」·같은 법령·이어지는 조, 자기 조·항만 있는 말은 뺌", () => {
    expect(innerCites("자동차관리법 시행규칙", B, "134").map((c) => `${c.law}#${c.jo}`)).toEqual(["자동차관리법#58", "자동차관리법#71", "자동차관리법 시행규칙#132"]);
    expect(innerCites("소득세법", "「근로기준법」 제56조, 영 제17조의2, 같은 법 시행규칙 제3조 및 제20조, 규칙 제5조").map((c) => `${c.law}#${c.jo}`)).toEqual([
      "근로기준법#56",
      "소득세법 시행령#17의2",
      "소득세법 시행규칙#3",
      "소득세법 시행규칙#20",
      "소득세법 시행규칙#5",
    ]);
  });
  it("별지·별표", () => {
    expect(formCites(B).map((c) => `${c.kind}${c.no}-${c.branch}`)).toEqual(["별지89-3", "별지89-2"]);
    expect(formCites("별표 21의6에 따른다").map((c) => `${c.kind}${c.no}-${c.branch}`)).toEqual(["별표21-6"]);
  });
});

describe("조문 글 다듬기", () => {
  it("머리 줄(제목과 겹침) 빼고, 한 줄에 붙은 가·나 목을 나눈다", () => {
    const t = tidyArticle(B, "134");
    expect(t.startsWith("①정비업자가")).toBe(true);
    expect(t).toContain("<개정 2019.12.9>\n가. 무상수리를 하는 경우\n나. 제132조");
    // 이미 나뉜 목·목이 하나뿐인 줄은 그대로
    expect(tidyArticle("제5조(x)\n① 다음과 같다.\n가. 하나\n나. 둘", "5")).toBe("① 다음과 같다.\n가. 하나\n나. 둘");
    expect(tidyArticle("제5조의2(x)\n① 가. 하나", "5의2")).toBe("① 가. 하나");
  });
});

describe("별표·서식 목록", () => {
  it("별표단위 읽기·짝 찾기·주소", () => {
    const list = parseByl({ 법령: { 별표: { 별표단위: [{ 별표번호: "0089", 별표가지번호: "03", 별표구분: "서식", 별표제목: "견적서", 별표서식PDF파일링크: "/LSW/a.do" }, { 별표번호: "0021", 별표가지번호: "06", 별표구분: "별표", 별표제목: "작업내용" }] } } });
    expect(list.map((b) => `${b.no}-${b.branch}-${b.kind}`)).toEqual(["89-3-서식", "21-6-별표"]);
    expect(matchByl(list, "별지", 89, 3)?.title).toBe("견적서");
    expect(matchByl(list, "별표", 21, 6)?.title).toBe("작업내용");
    expect(matchByl(list, "별지", 90, 0)).toBeNull();
    expect(lawFileUrl("/LSW/a.do")).toBe("https://www.law.go.kr/LSW/a.do");
    expect(lawFileUrl("https://x.kr/b")).toBe("https://x.kr/b");
  });
});

describe("법제처 글 표기", () => {
  it("&lt; 등을 글자로, 조문 속 줄임 이름", async () => {
    const { decodeEnt } = await import("@/modules/law/store");
    expect(decodeEnt("삭제 &lt;2020. 6. 9.&gt;")).toBe("삭제 <2020. 6. 9.>");
    expect(innerCites("기간제 및 단시간근로자 보호 등에 관한 법률", "「고령자고용촉진법」 제2조")[0].law).toBe("고용상 연령차별금지 및 고령자고용촉진에 관한 법률");
  });
});

describe("폐지된 법령", () => {
  it("'이를 폐지한다' 한 줄뿐이면 폐지로 읽는다(2026-12-24 실제 응답 모양)", async () => {
    const { parseLawBody } = await import("@/modules/law/store");
    const p = parseLawBody({ 법령: { 기본정보: { 제개정구분: "타법개정" }, 조문: { 조문단위: { 조문번호: "0", 조문내용: "        교통ㆍ에너지ㆍ환경세법은 이를 폐지한다.", 조문여부: "전문" } } } });
    expect(p.repealed).toBe(true);
    expect(p.kind).toBe("폐지");
    expect(p.articles).toEqual([]);
  });
});
