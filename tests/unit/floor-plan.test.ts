// 공장 배치도(대표 2026-12-05): 관제 위치대로 테크베이 차 놓기·우리 차 자리·머묾·빈 방
import { describe, expect, it } from "vitest";
import { applyEmpty, applyStay, cleanPlan, DEFAULT_PLAN, placeCars, stayWord, topic, zoneOfRsc } from "@/modules/dashboard/floor-plan";
import { floorNotices } from "@/modules/dashboard/floor-store";
import type { SheetRow } from "@/modules/dashboard/shop-sheet";

const row = (p: Partial<SheetRow>): SheetRow => ({
  key: "k",
  plate: "12가3456",
  model: "쏘나타",
  tags: [],
  inAt: null,
  due: null,
  dueWord: "",
  late: 0,
  state: "작업 중",
  tone: "work",
  ro: "ro1",
  done: 0,
  total: 0,
  sub: "",
  remain: [],
  work: [],
  from: "app",
  note: null,
  ...p,
});
const tb = (key: string, parts: [string, string | null, boolean][]) =>
  row({ key, ro: key, tags: ["테크베이"], from: "rsc", work: parts.map(([part, loc, now]) => ({ part, loc, steps: [{ label: "샌딩", now, who: null }] })) });
const find = (v: ReturnType<typeof placeCars>, id: string) => v.zones.find((q) => q.id === id)!;

describe("처음 배치(관제 위치 현황 모양)", () => {
  it("9곳 + 우리 앱 구역 2곳, 조색실·사무실은 다른 바탕색, 통행로는 빗금", () => {
    const names = DEFAULT_PLAN.zones.map((q) => q.name);
    expect(names).toEqual(["도장룸#1", "도장룸#2", "조색실", "샌딩룸#12-1", "샌딩룸#12-2", "출고 대기", "자리 안 정해짐", "통행로", "사무실", "모빌리티 판금 구역", "A구역", "원진 판금 구역"]);
    const color = (n: string) => DEFAULT_PLAN.zones.find((q) => q.name === n)!.color;
    expect(new Set([color("조색실"), color("사무실"), color("통행로"), color("도장룸#1"), color("샌딩룸#12-1")]).size).toBe(5);
    expect(color("통행로")).toBe("hatch");
    expect(DEFAULT_PLAN.zones.find((q) => q.name === "원진 판금 구역")!.ours).toBe(false);
    expect(cleanPlan(DEFAULT_PLAN)).toEqual(DEFAULT_PLAN);
  });
  it("관제 위치 이름은 띄어쓰기·대소문자 무시", () => {
    expect(zoneOfRsc(DEFAULT_PLAN, "샌딩룸 #12-1")?.id).toBe("sand1");
    expect(zoneOfRsc(DEFAULT_PLAN, "a구역")?.id).toBe("a");
    expect(zoneOfRsc(DEFAULT_PLAN, "B구역")).toBeNull();
    expect(zoneOfRsc(DEFAULT_PLAN, "조색실")).toBeNull(); // 차 안 놓는 곳
  });
  it("값 다듬기: 이름 없음·겹친 이름·시각 거꾸로는 거절, 칸은 안으로", () => {
    expect(() => cleanPlan({ ...DEFAULT_PLAN, zones: [{ ...DEFAULT_PLAN.zones[0], name: " " }] })).toThrow("이름");
    expect(() => cleanPlan({ ...DEFAULT_PLAN, zones: [DEFAULT_PLAN.zones[0], { ...DEFAULT_PLAN.zones[1], name: "도장룸#1" }] })).toThrow("두 번");
    expect(() => cleanPlan({ ...DEFAULT_PLAN, alert: { ...DEFAULT_PLAN.alert, from: "18:00", to: "09:00" } })).toThrow("끝 시각");
    const p = cleanPlan({ ...DEFAULT_PLAN, zones: [{ ...DEFAULT_PLAN.zones[0], x: 99, w: 10, role: "none", alertEmpty: true, ours: true }] });
    expect(p.zones[0]).toMatchObject({ x: 54, alertEmpty: false, ours: false, rsc: "" });
  });
});

describe("차 놓기", () => {
  it("테크베이 차: 부위가 두 방에 나뉘면 두 방 모두, '＋차체는 …'", () => {
    const v = placeCars([tb("t1", [["앞범퍼", "샌딩룸#12-1", true], ["뒷범퍼", "샌딩룸#12-1", false], ["차체", "샌딩룸#12-2", true]])], DEFAULT_PLAN, {}, {});
    const s1 = find(v, "sand1").tiles[0];
    expect(s1.parts.map((p) => [p.name, p.now])).toEqual([["앞범퍼", true], ["뒷범퍼", false]]);
    expect(s1.also).toEqual(["차체는 샌딩룸#12-2"]);
    expect(find(v, "sand2").tiles[0].also).toEqual(["앞범퍼·뒷범퍼는 샌딩룸#12-1"]);
    expect(s1.fromRsc).toBe(true);
    expect(v.rscLocs).toEqual(["샌딩룸#12-1", "샌딩룸#12-2"]);
  });
  it("배치도에 없는 관제 위치는 같은 차의 다른 구역(없으면 자리 안 정해짐)에, 이름은 알림용으로 모음", () => {
    const v = placeCars([tb("t1", [["앞범퍼", "B구역", false], ["차체", "A구역", false]]), tb("t2", [["차체", "C구역", false]])], DEFAULT_PLAN, {}, {});
    expect(find(v, "a").tiles[0].parts.map((p) => p.name)).toEqual(["차체", "앞범퍼"]);
    expect(find(v, "unplaced").tiles.map((t) => t.rowKey)).toEqual(["t2"]);
    expect(v.unknown.sort()).toEqual(["B구역", "C구역"]);
  });
  it("우리 차: 지금 공정 작업장 → 출고 대기 → 자리 안 정해짐, 손으로 옮긴 자리는 공정 시작보다 나중이면 먼저", () => {
    const plan = cleanPlan({ ...DEFAULT_PLAN, zones: DEFAULT_PLAN.zones.map((q) => (q.id === "a" ? { ...q, workplaceId: "wp-a" } : q)) });
    const rows = [row({ key: "r1", ro: "r1" }), row({ key: "r2", ro: "r2", tone: "ready", state: "출고 대기" }), row({ key: "r3", ro: "r3", tone: "est" }), row({ key: "r4", ro: "r4" })];
    const spots = { r1: { wp: "wp-a", since: "2026-12-05T00:00:00Z", task: "판금" }, r4: { wp: "wp-a", since: "2026-12-05T00:00:00Z", task: "판금" } };
    const manual = { r3: { zone: "paint1", at: "2026-12-05T01:00:00Z" }, r4: { zone: "paint2", at: "2026-12-04T23:00:00Z" }, r2: { zone: "wonjin", at: "2026-12-05T02:00:00Z" } };
    const v = placeCars(rows, plan, manual, spots);
    expect(find(v, "a").tiles.map((t) => t.rowKey)).toEqual(["r1", "r4"]); // r4: 손 자리가 공정 시작보다 앞
    expect(find(v, "a").tiles[0].task).toBe("판금");
    expect(find(v, "paint1").tiles.map((t) => t.rowKey)).toEqual(["r3"]);
    expect(find(v, "ready").tiles.map((t) => t.rowKey)).toEqual(["r2"]); // 원진은 우리 차 안 놓음 → 손 자리 무시
  });
});

describe("머묾·빈 방", () => {
  const now = new Date("2026-12-05T06:00:00Z");
  it("처음 본 때부터 셈, 기준 넘으면 over, 나간 차는 기록에서 빠짐", () => {
    const v = placeCars([tb("t1", [["차체", "샌딩룸#12-1", true]])], DEFAULT_PLAN, {}, {});
    const seen = applyStay(v, { "t1@sand1": "2026-12-05T01:00:00Z", "old@a": "2026-12-01T00:00:00Z" }, {}, now);
    expect(seen).toEqual({ "t1@sand1": "2026-12-05T01:00:00Z" });
    expect(find(v, "sand1").tiles[0].over).toBe(300);
    const empty = applyEmpty(v, { paint1: "2026-12-05T05:00:00Z" }, now);
    expect(empty).toEqual({ paint1: "2026-12-05T05:00:00Z", paint2: now.toISOString() });
    const ns = floorNotices(v, empty, 30, now);
    expect(ns.map((n) => n.title)).toEqual(["도장룸#1: 1시간째 비어 있음", "샌딩룸#12-1: 12가3456 5시간째 머묾(기준 4시간)"]);
  });
  it("우리 차는 공정 시작 때부터", () => {
    const plan = cleanPlan({ ...DEFAULT_PLAN, zones: DEFAULT_PLAN.zones.map((q) => (q.id === "paint1" ? { ...q, workplaceId: "wp-p" } : q)) });
    const spots = { r1: { wp: "wp-p", since: "2026-12-05T02:00:00Z", task: "도장" } };
    const v = placeCars([row({ key: "r1", ro: "r1" })], plan, {}, spots);
    applyStay(v, {}, spots, now);
    expect(find(v, "paint1").tiles[0]).toMatchObject({ since: "2026-12-05T02:00:00Z", over: 240 });
  });
  it("말 다듬기", () => {
    expect([stayWord(40), stayWord(80), stayWord(300), stayWord(60 * 50)]).toEqual(["40분", "1시간 20분", "5시간", "2일"]);
    expect([topic("차체"), topic("앞범퍼"), topic("기타 부품")]).toEqual(["차체는", "앞범퍼는", "기타 부품은"]);
  });
});

describe("배치도에서 작업장 등록·원진 판금 구역 자동 체크(2026-12-05)", () => {
  it("구역마다 종류·자리·처음 체크를 짐작하고, 같은 이름·이미 이은 구역은 표시", async () => {
    const { DEFAULT_PLAN, planWpRows } = await import("@/modules/dashboard/floor-plan");
    const plan = { ...DEFAULT_PLAN, zones: DEFAULT_PLAN.zones.map((q) => (q.id === "paint2" ? { ...q, workplaceId: "w2" } : q)) };
    const rows = planWpRows(plan, [
      { id: "w1", name: "도장룸 #1", active: true },
      { id: "w2", name: "도장 부스", active: true },
    ]);
    const by = Object.fromEntries(rows.map((r) => [r.name, r]));
    expect(by["자리 안 정해짐"]).toBeUndefined();
    expect(by["도장룸#1"]).toMatchObject({ kind: "paint", on: true, existingId: "w1" });
    expect(by["도장룸#2"]).toMatchObject({ linkedName: "도장 부스", on: false });
    expect(by["샌딩룸#12-1"]).toMatchObject({ kind: "sand", bays: 1, on: true });
    expect(by["조색실"]).toMatchObject({ kind: "mix", on: true, linkable: false });
    expect(by["A구역"]).toMatchObject({ kind: "waiting", on: true });
    expect(by["출고 대기"]).toMatchObject({ kind: "waiting", on: true });
    expect(by["원진 판금 구역"]).toMatchObject({ kind: "panel", on: false });
    expect(by["모빌리티 판금 구역"]).toMatchObject({ on: false });
    expect(by["통행로"]).toMatchObject({ on: false });
  });

  it("원진 판금 구역은 처음부터 '관제에 우리 차가 머물면 켜기', 예전에 저장한 배치도 원진만", async () => {
    const { DEFAULT_PLAN, cleanPlan } = await import("@/modules/dashboard/floor-plan");
    expect(DEFAULT_PLAN.zones.filter((q) => q.autoOurs).map((q) => q.id)).toEqual(["wonjin"]);
    const old = cleanPlan({ ...DEFAULT_PLAN, zones: DEFAULT_PLAN.zones.map(({ autoOurs: _a, ...q }) => q) });
    expect(old.zones.filter((q) => q.autoOurs).map((q) => q.id)).toEqual(["wonjin"]);
  });

  it("관제에서 우리 입고 차가 원진 판금 구역에 있으면 켤 구역으로 잡고, 관제에만 있는 차는 안 셈", async () => {
    const { DEFAULT_PLAN, oursSeen } = await import("@/modules/dashboard/floor-plan");
    const tile = (ro: string | null) => ({ key: "k", rowKey: "r", plate: "12가3456", model: "", ro, tb: true, fromRsc: true, ghost: !ro, tone: "plain" as never, state: "", late: 0, parts: [], task: null, also: [], since: null, over: 0 });
    const view = (ro: string | null) => ({ rows: 19, unknown: [], rscLocs: [], zones: DEFAULT_PLAN.zones.map((q) => ({ ...q, cap: 0, tiles: q.id === "wonjin" ? [tile(ro)] : [] })) });
    expect(oursSeen(view("ro1"))).toEqual([{ zoneId: "wonjin", name: "원진 판금 구역", plate: "12가3456" }]);
    expect(oursSeen(view(null))).toEqual([]);
  });
});
