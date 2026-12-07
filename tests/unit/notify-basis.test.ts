// 알림 분류·중요도(대표 2026-12-07): 화면 주소 → 글 낱말 → 기타, 급함 낱말 → 참고 낱말 → 분류 기본
import { describe, expect, it } from "vitest";
import { classifyNotice, DEFAULT_NOTIFY_BASIS as B, latestPattern, levelAtLeast, normNotifyBasis, wordHit } from "@/modules/platform/notify-basis";

describe("알림 분류·중요도", () => {
  it("화면 주소로 먼저, 없으면 글 낱말로, 아니면 기타", () => {
    expect(classifyNotice({ title: "견적 승인: ES-1", link: "/repairs/abc" }, B).kind).toBe("repair");
    expect(classifyNotice({ title: "테크베이 로그인이 끊겨", link: "/settings/techbay" }, B).kind).toBe("techbay");
    expect(classifyNotice({ title: "새 버전 올리기 실패", link: "/settings/server" }, B).kind).toBe("server");
    expect(classifyNotice({ title: "테크베이 상품화 접수 1건", link: null }, B).kind).toBe("techbay");
    expect(classifyNotice({ title: "아무 글", link: null }, B)).toMatchObject({ kind: "etc", kindLabel: "기타", level: "normal" });
    // /repairs-x 같은 다른 주소는 /repairs 로 보지 않는다
    expect(classifyNotice({ title: "x", link: "/repairsx" }, B).kind).toBe("etc");
  });

  it("급함 낱말이 참고 낱말보다 먼저, * 는 아무 글자", () => {
    expect(classifyNotice({ title: "최종 검사 불합격(2차): RO-1", link: "/repairs/1" }, B).level).toBe("urgent");
    expect(classifyNotice({ title: "새 버전 26.12.07-7 있음: 무엇", link: "/settings/server" }, B).level).toBe("info");
    expect(classifyNotice({ title: "새 버전 올리기 실패: x", link: "/settings/server" }, B).level).toBe("urgent");
    expect(wordHit("새 버전 26.1 있음", "새 버전*있음")).toBe(true);
    expect(wordHit("(a.b)", "a.b")).toBe(true);
    expect(wordHit("axb", "a.b")).toBe(false);
  });

  it("마지막 것만 남김 모양과 중요도 비교", () => {
    expect(latestPattern("새 버전 1 있음: x", B)).toBe("새 버전*있음");
    expect(latestPattern("견적 승인", B)).toBeUndefined();
    expect(levelAtLeast("urgent", "normal")).toBe(true);
    expect(levelAtLeast("info", "normal")).toBe(false);
  });

  it("저장값 다듬기: 빈 값은 처음 값, 잘못된 중요도·주소는 고침", () => {
    expect(normNotifyBasis(null)).toEqual(B);
    const b = normNotifyBasis({ kinds: [{ key: "a", label: "가", paths: ["/x", "y"], words: ["w", "w"], level: "big" }, { key: "a", label: "중복" }], urgentWords: [], push: "zz" });
    expect(b.kinds).toEqual([{ key: "a", label: "가", paths: ["/x"], words: ["w"], level: "normal" }]);
    expect(b.urgentWords).toEqual([]);
    expect(b.push).toBe("normal");
  });
});
