// 요청 항목 번호 사슬(대표 2026-12-06)
import { describe, expect, it } from "vitest";
import { damageTags, lineNo, linkProgress, pairByText, planSubNos, reqTag, syncReqIds } from "@/modules/repair/item-link";

describe("번호·꼬리표", () => {
  it("요청 꼬리표와 우리가 더한 부위(추N)", () => {
    expect(reqTag([5, 3])).toBe("요3·5");
    const m = damageTags(
      [
        { id: "a", seq: 2, reqNos: [3] },
        { id: "b", seq: 1, reqNos: [] },
        { id: "c", seq: 3, reqNos: [] },
      ],
      true,
    );
    expect([m.get("a"), m.get("b"), m.get("c")]).toEqual(["요3", "추1", "추2"]);
    expect(damageTags([{ id: "b", seq: 1, reqNos: [] }], false).size).toBe(0);
    expect(lineNo(2, 1)).toBe("②-1");
    expect(lineNo(null, 2)).toBe("기-2");
  });

  it("작업항목 번호: 보내기 전은 차례대로, 보낸 뒤는 그대로 두고 새 줄만 뒤 번호", () => {
    const lines = [
      { id: "1", damageId: "a", subNo: null },
      { id: "2", damageId: "a", subNo: null },
      { id: "3", damageId: null, subNo: null },
      { id: "4", damageId: "b", subNo: 5 },
    ];
    expect(Object.fromEntries(planSubNos(lines, true))).toEqual({ "1": 1, "2": 2, "3": 1, "4": 1 });
    const frozen = [
      { id: "1", damageId: "a", subNo: 2 },
      { id: "2", damageId: "a", subNo: null },
      { id: "3", damageId: "a", subNo: 2 },
    ];
    // 다른 차수에서 a 는 3번까지 썼다
    expect(Object.fromEntries(planSubNos(frozen, false, new Map([["a", 3]])))).toEqual({ "2": 4, "3": 5 });
  });

  it("상품화 ↔ 관제: 같은 글끼리 짝, 이미 짝지은 것은 그대로", () => {
    const ours = [
      { key: "1", content: "운전석 앞 도어 - 한판도색" },
      { key: "2", content: "트렁크 스포일러 - 교체" },
      { key: "3", content: "없는 항목" },
    ];
    const theirs = [
      { id: "2185727", content: "트렁크 스포일러 - 교체" },
      { id: "2185710", content: "운전석 앞 도어 -  한판도색" },
    ];
    expect(pairByText(ours, theirs)).toEqual({ "1": "2185710", "2": "2185727" });
    expect(pairByText(ours, theirs, { "2": "2185710" })["2"]).toBe("2185710");
    // 같은 글이 둘이면 번호 차례대로
    const twin = pairByText(
      [
        { key: "1", content: "앞 범퍼 - 부분도색" },
        { key: "2", content: "앞 범퍼 - 부분도색" },
      ],
      [
        { id: "20", content: "앞 범퍼 - 부분도색" },
        { id: "10", content: "앞 범퍼 - 부분도색" },
      ],
    );
    expect(twin).toEqual({ "1": "10", "2": "20" });
  });

  it("다시 읽을 때 상품화 번호 채우기·입고 뒤 새 요청 찾기", () => {
    const s = syncReqIds(
      [{ type: "도색", content: "본네트 - 도색" }],
      [{ no: 1 }],
      [
        { content: "본네트 - 도색", hashId: "IsKDCmHJ" },
        { content: "앞 범퍼 - 부분도색", hashId: "NEW1" },
      ],
    );
    expect(s.items[0].hashId).toBe("IsKDCmHJ");
    expect(s.lines?.[0].ext).toBe("IsKDCmHJ");
    expect(s.added).toEqual([{ content: "앞 범퍼 - 부분도색", hashId: "NEW1" }]);
    // 입고 전(확인 줄 없음)은 새 요청으로 보지 않는다
    expect(syncReqIds([], null, [{ content: "x", hashId: "y" }]).added).toEqual([]);
  });
});

describe("요청 항목 진행표·빠짐 점검", () => {
  const base = {
    techbay: true,
    reqs: [
      { no: 1, text: "앞 범퍼 - 부분도색", skip: false, ext: "h1", rsc: "r1" },
      { no: 2, text: "본네트 - 도색", skip: false },
      { no: 3, text: "실내 클리닝", skip: true },
    ],
    damages: [
      { id: "d1", seq: 1, part: "front_bumper", subPart: null, reqNos: [1] },
      { id: "d2", seq: 2, part: "hood", subPart: null, reqNos: [] },
    ],
    sent: true,
    results: [{ hashId: "h1", content: "앞 범퍼 - 부분도색", result: "작업완료" }],
    rscItems: [
      { id: "r1", content: "앞 범퍼 - 부분도색" },
      { id: "r9", content: "본네트 - 도색" },
    ],
  };
  it("요청이 진단에 없음, 부위에 작업항목 없음, 관제 짝 없음", () => {
    const r = linkProgress({ ...base, lines: [{ id: "l1", root: "l1", damageId: "d1", subNo: 1, name: "앞범퍼 부분도장", approved: true }], steps: null });
    expect(r.rows.map((x) => [x.key, x.state])).toEqual([
      ["요1", "승인"],
      ["요2", "진단 전"],
      ["요3", "기타 요구"],
      ["추1", "견적 작업항목 없음"],
    ]);
    expect(r.rows[0].lines[0].no).toBe("①-1");
    expect(r.rows[0].result).toBe("작업완료");
    const msgs = r.issues.map((i) => i.msg).join(" | ");
    expect(msgs).toContain("요2(본네트 - 도색)이 진단에 없습니다");
    expect(msgs).toContain("작업항목이 없습니다");
    expect(msgs).toContain("관제 요청 항목 '본네트 - 도색'");
    expect(msgs).not.toContain("요3");
  });
  it("승인한 작업항목이 공정 칸에 없음·작업 안 끝남", () => {
    const t = new Date();
    const r = linkProgress({
      ...base,
      lines: [
        { id: "l1", root: "l1", damageId: "d1", subNo: 1, name: "앞범퍼 부분도장", approved: true },
        { id: "l2", root: "l2", damageId: "d2", subNo: 1, name: "본네트 도장", approved: true },
      ],
      steps: [{ id: "s1", part: "앞범퍼", process: "paint", lineRoots: ["l1"], startedAt: t, endedAt: null, rscTaskId: 5 }],
    });
    expect(r.rows[0].state).toBe("작업 중");
    expect(r.issues.some((i) => i.at === "work" && i.msg.includes("②-1"))).toBe(true);
    expect(r.issues.some((i) => i.at === "release" && i.msg.includes("요1"))).toBe(true);
  });
  it("공정 칸은 공정 순서대로(대표 2026-12-15): 탈거(차체 먼저) → 부품 → 샌딩 → 조색/도장 → 장착(차체 나중)", () => {
    const t = new Date();
    const step = (id: string, seq: number, part: string, process: string, done: boolean) => ({ id, seq, part, process, lineRoots: ["l1"], startedAt: done ? t : null, endedAt: done ? t : null, rscTaskId: null });
    const r = linkProgress({
      ...base,
      lines: [{ id: "l1", root: "l1", damageId: "d1", subNo: 1, name: "앞범퍼 도장", approved: true }],
      steps: [
        step("a", 6, "앞범퍼", "assemble", false),
        step("b", 7, "차체", "assemble", false),
        step("c", 2, "앞범퍼", "parts", true),
        step("d", 5, "앞범퍼", "paint", true),
        step("e", 1, "차체", "detach", true),
        step("f", 3, "앞범퍼", "detach", true),
        step("g", 4, "앞범퍼", "putty", true),
      ],
    });
    expect(r.rows[0].cells.map((c) => c.label)).toEqual(["차체 탈거", "앞범퍼 탈거", "앞범퍼 부품", "앞범퍼 샌딩", "앞범퍼 조색/도장", "앞범퍼 장착", "차체 장착"]);
  });
  it("관제가 한 파츠(차체)로 묶은 칸: 같은 부위 다른 작업항목은 알리지 않음", () => {
    const r = linkProgress({
      ...base,
      lines: [
        { id: "l1", root: "l1", damageId: "d1", subNo: 1, name: "앞범퍼 부분도장", approved: true },
        { id: "l3", root: "l3", damageId: "d1", subNo: 2, name: "앞범퍼 탈부착", approved: true },
        { id: "l2", root: "l2", damageId: "d2", subNo: 1, name: "본네트 도장", approved: true },
      ],
      steps: [{ id: "s1", part: "차체", process: "paint", lineRoots: ["l1"], startedAt: null, endedAt: null, rscTaskId: 5 }],
    });
    const msgs = r.issues.filter((i) => i.at === "work").map((i) => i.msg).join(" | ");
    expect(msgs).not.toContain("①-2");
    expect(msgs).toContain("②-1");
  });
  it("여러 요청에 걸린 칸(차체 탈거·장착)은 한 번만 보인다(대표 2026-12-06)", () => {
    const r = linkProgress({
      ...base,
      damages: [
        { id: "d1", seq: 1, part: "front_bumper", subPart: null, reqNos: [1] },
        { id: "d2", seq: 2, part: "hood", subPart: null, reqNos: [2] },
      ],
      lines: [
        { id: "l1", root: "l1", damageId: "d1", subNo: 1, name: "앞범퍼 탈부착", approved: true },
        { id: "l2", root: "l2", damageId: "d2", subNo: 1, name: "뒷범퍼 탈부착", approved: true },
      ],
      steps: [
        { id: "s1", part: "앞범퍼", process: "detach", lineRoots: ["l1"], startedAt: null, endedAt: null, rscTaskId: null },
        { id: "s2", part: "차체", process: "detach", lineRoots: ["l1", "l2"], startedAt: null, endedAt: null, rscTaskId: null },
        { id: "s3", part: "뒷범퍼", process: "detach", lineRoots: ["l2"], startedAt: null, endedAt: null, rscTaskId: null },
      ],
    });
    expect(r.rows[0].cells.map((c) => c.label)).toEqual(["차체 탈거", "앞범퍼 탈거"]);
    expect(r.rows[1].cells.map((c) => c.label)).toEqual(["뒷범퍼 탈거"]);
    expect(r.rows[1].sameAs).toEqual(["요1"]);
  });
});
