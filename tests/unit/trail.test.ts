import { describe, expect, it } from "vitest";
import { nextTrail, shortSteps, trailFits, trailSteps, type Snapshot, type Trail } from "@/app/_trail";

const ro: Snapshot = {
  path: "/repairs/r1",
  href: "/repairs/r1",
  menu: "/repairs",
  steps: [{ label: "홈", href: "/home" }, { label: "수리 업무" }, { label: "입고·진단", href: "/repairs" }, { label: "수리 건 RO-2612-0039" }],
};
const cs = { path: "/consults/c1", href: "/consults/c1", menu: "/consults" };

describe("경로 밖 링크로 넘어간 뒤 돌아오기", () => {
  it("수리 건 → 상담: 출발 화면 뒤에 이어 붙인다", () => {
    const t = nextTrail(null, ro, cs, "push")!;
    expect(t.origin.path).toBe("/repairs/r1");
    expect(t.links.map((l) => l.path)).toEqual(["/consults/c1"]);
    const steps = trailSteps(t, [{ label: "홈", href: "/home" }, { label: "수리 업무" }, { label: "상담", href: "/consults" }, { label: "상담 CS-1" }], "/consults/c1", "상담 CS-1");
    expect(steps.map((s) => s.label)).toEqual(["홈", "수리 업무", "입고·진단", "수리 건 RO-2612-0039", "상담 CS-1"]);
    expect(steps[3]).toMatchObject({ origin: true, href: "/repairs/r1" });
    expect(steps[4].join).toBe(true);
    // 마지막 칸 ▾: 원래 메뉴 경로 + 돌아가기
    expect(steps[4].menu!.items.map((m) => m.label)).toEqual(["홈 › 수리 업무 › 상담", "돌아가기: 수리 건 RO-2612-0039"]);
    expect(shortSteps(steps).map((s) => s.label)).toEqual(["수리 건 RO-2612-0039", "상담 CS-1"]);
  });
  it("원래 경로 안 이동(같은 화면 안쪽·같은 메뉴·홈에서)은 이어 붙이지 않는다", () => {
    expect(nextTrail(null, ro, { path: "/repairs/r1/estimate/e1", href: "/repairs/r1/estimate/e1", menu: "/repairs" }, "push")).toBeNull();
    expect(nextTrail(null, { ...ro, path: "/repairs", href: "/repairs" }, { path: "/repairs/r2", href: "/repairs/r2", menu: "/repairs" }, "push")).toBeNull();
    expect(nextTrail(null, { ...ro, path: "/home", href: "/home", menu: undefined }, cs, "push")).toBeNull();
    expect(nextTrail(null, ro, cs, "pop")).toBeNull();
    // 주소만 안쪽이고 메뉴가 다르면 경로 밖(청구·수납 → 매출처 원장의 거래명세서, 대표 2026-12-20)
    const money: Snapshot = { path: "/money", href: "/money", menu: "/money", steps: [{ label: "홈", href: "/home" }, { label: "회계" }, { label: "청구·수납" }] };
    const td = nextTrail(null, money, { path: "/money/accounts/trade-docs/t1", href: "/money/accounts/trade-docs/t1", menu: "/money/accounts" }, "push")!;
    expect(td.origin.path).toBe("/money");
    expect(nextTrail(null, money, { path: "/money/ro/r1", href: "/money/ro/r1", menu: "/money" }, "push")).toBeNull();
    expect(nextTrail(null, ro, cs, "reset")).toBeNull();
  });
  it("여러 번 넘어가면 이어 가고, 셋 이상이면 가운데를 접는다", () => {
    let t = nextTrail(null, ro, { path: "/work/w1", href: "/work/w1", menu: "/work" }, "push")!;
    t = { ...t, links: [{ ...t.links[0], label: "작업 지시서 WO-1" }] };
    t = nextTrail(t, { path: "/work/w1", href: "/work/w1", steps: [] }, { path: "/purchases/p1", href: "/purchases/p1" }, "push")!;
    t = nextTrail(t, { path: "/purchases/p1", href: "/purchases/p1", steps: [] }, { path: "/suppliers/s1", href: "/suppliers/s1" }, "push")!;
    expect(t.links.length).toBe(3);
    const steps = trailSteps(t, [], "/suppliers/s1", "대성부품");
    expect(steps.slice(-3).map((s) => s.label)).toEqual(["수리 건 RO-2612-0039", "…", "대성부품"]);
    expect(steps.at(-2)!.menu!.items.map((m) => m.label)).toEqual(["작업 지시서 WO-1", "앞 화면"]);
    // 지나온 화면으로 돌아오면 그 뒤를 자른다
    const back = nextTrail(t, null, { path: "/work/w1", href: "/work/w1?tab=2" }, "push")!;
    expect(back.links.map((l) => l.href)).toEqual(["/work/w1?tab=2"]);
    // 출발 화면으로 돌아오면 끝
    expect(nextTrail(t, null, { path: "/repairs/r1", href: "/repairs/r1" }, "push")).toBeNull();
    expect(nextTrail(t, null, { path: "/repairs/r1", href: "/repairs/r1" }, "pop")).toBeNull();
  });
  it("넘어온 화면 안쪽(고치기)은 이어 가고, 뒤로가기로 모르는 화면이면 지운다", () => {
    const t = nextTrail(null, ro, cs, "push")!;
    const edit = { path: "/consults/c1/edit", href: "/consults/c1/edit" };
    expect(nextTrail(t, { ...cs, steps: [] }, edit, "push")).toBe(t);
    expect(trailSteps(t, [], "/consults/c1/edit", "상담 고치기").slice(-2).map((s) => [s.label, !!s.join])).toEqual([["앞 화면", true], ["상담 고치기", false]]);
    expect(nextTrail(t, { ...cs, steps: [] }, { path: "/customers/x", href: "/customers/x" }, "pop")).toBeNull();
    expect(nextTrail(t, null, edit, "load")).toBe(t);
    expect(trailFits(t, "/consults/c1/edit")).toBe(true);
    expect(trailFits(t, "/customers/x")).toBe(false);
  });
  it("메뉴로 가면 지운다", () => {
    const t: Trail = nextTrail(null, ro, cs, "push")!;
    expect(nextTrail(t, { ...cs, steps: [] }, { path: "/consults", href: "/consults" }, "reset")).toBeNull();
  });
});
