import { describe, expect, it } from "vitest";
import { canUnstart, cellState, clockText, mayTakeover, needsPlace, normTablet, rscSendsFor, tabletCounts, tapAction, TABLET_DEFAULTS, wallClock, mayDropMedia, mayCompleteSp } from "@/modules/repair/tablet-rules";

const A = "11111111-1111-1111-1111-111111111111";
const B = "22222222-2222-2222-2222-222222222222";
const t0 = new Date("2026-12-10T00:00:00Z");

describe("작업장 태블릿 규칙", () => {
  it("처음엔 모두 끔, 전체 화면은 켬", () => {
    const c = normTablet(undefined);
    expect(c.on).toBe(false);
    expect(c.rscSend).toBe("off");
    expect(c.spSend).toBe(false);
    expect(c.fullscreen).toBe(true);
    expect(c).toEqual(TABLET_DEFAULTS);
    expect(normTablet({ idleMin: 999, rscSend: "x", accounts: [A, A, "bad"] })).toMatchObject({ idleMin: 60, rscSend: "off", accounts: [A] });
  });
  it("관제 보내기는 시범 작업자만", () => {
    expect(rscSendsFor({ rscSend: "pilot", pilot: [A] }, A)).toBe(true);
    expect(rscSendsFor({ rscSend: "pilot", pilot: [A] }, B)).toBe(false);
    expect(rscSendsFor({ rscSend: "off", pilot: [A] }, A)).toBe(false);
  });
  it("누르면 대기 → 시작 → 끝", () => {
    const wait = { startedAt: null, endedAt: null, assignee: null };
    const now = { startedAt: t0, endedAt: null, assignee: A };
    expect(cellState(wait)).toBe("wait");
    expect(tapAction(wait, A, { locked: false })).toBe("start");
    expect(tapAction(wait, A, { locked: true })).toBe("none");
    expect(tapAction(now, A, { locked: false })).toBe("finish");
    expect(tapAction(now, B, { locked: false })).toBe("none");
    // 이어 받아 끝내기(설정): 남이 시작한 작업 중 칸만
    expect(tapAction(now, B, { locked: false, takeover: true })).toBe("takeover");
    expect(tapAction(now, A, { locked: false, takeover: true })).toBe("finish");
    expect(tapAction(wait, B, { locked: false, takeover: true })).toBe("start");
    expect(tapAction(now, B, { locked: true, takeover: true })).toBe("none");
    expect(mayTakeover({ takeover: "boss" }, true)).toBe(true);
    expect(mayTakeover({ takeover: "boss" }, false)).toBe(false);
    expect(mayTakeover({ takeover: "all" }, false)).toBe(true);
    expect(mayTakeover({ takeover: "off" }, true)).toBe(false);
    expect(normTablet({}).takeover).toBe("boss");
    expect(canUnstart(now, A)).toBe(true);
    expect(canUnstart(now, B)).toBe(false);
    // 부품 칸: 끝(도착)도 누구나 대기로 되돌림(도착 취소)
    const arrived = { startedAt: t0, endedAt: t0, assignee: A, process: "parts" };
    expect(canUnstart(arrived, B)).toBe(true);
    expect(canUnstart({ ...arrived, startedAt: null, endedAt: null }, B)).toBe(false);
    // 끝난 칸: 끝낸 작업자 본인·공장장은 끝 되돌리기(대표 2026-12-13), 다른 사람은 안 됨
    expect(canUnstart({ ...now, endedAt: t0 }, A)).toBe(true);
    expect(canUnstart({ ...now, endedAt: t0 }, B)).toBe(false);
    expect(canUnstart({ ...now, endedAt: t0 }, B, true)).toBe(true);
    // 테크베이 차 끝난 칸도 끝낸 사람은 되돌림(관제 '완료 취소'를 먼저 보냄, 대표 2026-12-14)
    expect(canUnstart({ ...now, endedAt: t0 }, A, false, true)).toBe(true);
    expect(needsPlace("parts")).toBe(false);
    expect(clockText(72)).toBe("1:12");
  });
  it("사진 빼기: 설정에서 고른 사람만, 받은 사진엔 '등록한 작업자' 없음", () => {
    const tech = { id: "t1", roles: ["technician"] };
    const boss = { id: "m1", roles: ["plant_manager"] };
    expect(normTablet({}).mediaDrop).toEqual(["own", "plant_manager", "owner"]);
    expect(normTablet({ mediaDrop: ["all", "x"] }).mediaDrop).toEqual(["all"]);
    // 결과 고른 뒤에만 사진·동영상·특이사항(대표 2026-12-13): 처음 켬, false 로만 끔
    expect(normTablet({}).needResult).toBe(true);
    expect(normTablet({ needResult: false }).needResult).toBe(false);
    expect(mayDropMedia(["own"], tech, { by: "t1" })).toBe(true);
    expect(mayDropMedia(["own"], tech, { by: "t2" })).toBe(false);
    expect(mayDropMedia(["own"], tech, { by: "t1", src: "sp" })).toBe(false);
    expect(mayDropMedia(["plant_manager"], boss, { src: "sp" })).toBe(true);
    expect(mayDropMedia(["owner"], boss, { by: "t1" })).toBe(false);
    expect(mayDropMedia(["all"], tech, { src: "sp" })).toBe(true);
    expect(mayDropMedia([], boss, { by: "m1" })).toBe(false);
  });
  it("상품화 완료 누르기: 체크한 역할 또는 '+'로 더한 직원", () => {
    const u = "11111111-1111-1111-1111-111111111111";
    const d = normTablet({});
    expect(d.spComplete).toEqual(["plant_manager", "owner"]);
    expect(d.spCompleteUsers).toEqual([]);
    const c = normTablet({ spComplete: ["quality", "owner", "x"], spCompleteUsers: [u, "bad", u] });
    expect(c.spComplete).toEqual(["owner", "quality"]);
    expect(c.spCompleteUsers).toEqual([u]);
    expect(mayCompleteSp(c, { id: "z", roles: ["quality"] })).toBe(true);
    expect(mayCompleteSp(c, { id: "z", roles: ["technician"] })).toBe(false);
    expect(mayCompleteSp(c, { id: u, roles: ["technician"] })).toBe(true);
    expect(mayCompleteSp(normTablet({ spComplete: [] }), { id: "z", roles: ["owner"] })).toBe(false);
  });
  it("위 시계 = 날짜(요일) 오전/오후 시:분:초, 서울 시각", () => {
    expect(wallClock(new Date("2026-12-11T05:44:05Z"))).toBe("12-11(금) 오후 02:44:05");
    expect(wallClock(new Date("2026-12-10T15:03:09Z"))).toBe("12-11(금) 오전 12:03:09");
    expect(wallClock(new Date("2026-12-11T03:00:00Z"))).toBe("12-11(금) 오후 12:00:00");
  });
  it("현황 세기", () => {
    const n = tabletCounts(
      [
        { process: "paint", assignee: null, startedAt: null, endedAt: null },
        { process: "paint", assignee: A, startedAt: t0, endedAt: null },
        { process: "sheet", assignee: A, startedAt: t0, endedAt: new Date(t0.getTime() + 1000) },
      ],
      A,
      t0,
    );
    expect(n).toEqual({ now: 1, wait: 1, canStart: 1, done: 1, mineNow: 1, mineDone: 1, mineToday: 1 });
  });
});

describe("휴대폰 내 작업(대표 2026-12-10)", () => {
  it("처음엔 꺼져 있고, 켜면 켜짐", () => {
    expect(TABLET_DEFAULTS.phone).toBe(false);
    expect(normTablet({}).phone).toBe(false);
    expect(normTablet({ phone: true }).phone).toBe(true);
  });
});

describe("휴대폰 차 줄 차종(대표 2026-12-10, 제조사·연식 뺌)", () => {
  it("앞 제조사와 연식을 뗀다", async () => {
    const { shortModel } = await import("@/modules/repair/tablet-rules");
    expect(shortModel("현대 더 뉴 아반떼 2017")).toBe("더 뉴 아반떼");
    expect(shortModel("기아 K5 (2019)")).toBe("K5");
    expect(shortModel("더 뉴 레이")).toBe("더 뉴 레이");
    expect(normTablet({}).clockFirst).toBe(true);
  });
});
