// 관제 지난 기록으로 공정 ↔ 방 짝(대표 2026-12-05)
import { describe, expect, it } from "vitest";
import { learnRooms, suggestWpKinds, zoneLearn } from "@/modules/dashboard/floor-learn";
import { DEFAULT_PLAN } from "@/modules/dashboard/floor-plan";
import { DEFAULT_WP_KINDS } from "@/modules/repair/work-basis";
import { FOLLOW_MAP_DEFAULT } from "@/modules/partner/rsc-follow-state";
import type { RscDetail } from "@/modules/partner/rsc";

const T = new Date("2026-12-01T01:00:00Z");
const task = (id: number, partId: number, name: string, room: string | null, started = true) => ({ id, partId, partName: "파츠", name, status: "completed", startedAt: started ? T : null, workStartedAt: null, completedAt: null, room });
const car = (tasks: RscDetail["tasks"], moves: RscDetail["moves"] = []): RscDetail => ({ id: 1, plate: "12가3456", status: "", createdAt: null, tasks, events: [], moves });

describe("관제 기록으로 방 쓰임 세기", () => {
  it("작업에 적힌 방, 없으면 시작 전 마지막 이동, 시작 안 한 작업은 뺀다", () => {
    const l = learnRooms([
      car(
        [task(1, 1, "판금", "원진 판금 구역"), task(2, 1, "샌딩", null), task(3, 2, "조색/도장", "도장룸#1"), task(4, 2, "부착", "A구역", false)],
        [{ id: 1, partId: 1, from: "원진 판금 구역", to: "샌딩룸#12-1", by: null, at: new Date("2026-12-01T00:30:00Z") }],
      ),
    ]);
    expect(l.tasks).toBe(3);
    expect(l.byTask["샌딩"]).toEqual([{ room: "샌딩룸#12-1", n: 1 }]);
    expect(l.byTask["부착"]).toBeUndefined();
  });

  it("한 방에서 한 일이 3건 넘고 절반 넘으면 그 종류, 공정별 작업장 추천", () => {
    const tasks = [
      ...[1, 2, 3, 4].map((i) => task(i, i, "판금", "원진 판금 구역")),
      ...[5, 6, 7].map((i) => task(i, i, "샌딩", "샌딩룸#12-1")),
      ...[8, 9, 10].map((i) => task(i, i, "조색/도장", "도장룸#1")),
      task(11, 11, "판금", "A구역"),
    ];
    const l = learnRooms([car(tasks)]);
    const z = zoneLearn(DEFAULT_PLAN, l);
    expect(z.wonjin.kind).toBe("panel");
    expect(z.sand1.kind).toBe("sand");
    expect(z.a.kind).toBeNull(); // 1건뿐
    const s = suggestWpKinds(DEFAULT_WP_KINDS, FOLLOW_MAP_DEFAULT, DEFAULT_PLAN, l);
    expect(s.kinds.sheet).toEqual(["panel"]);
    expect(s.kinds.putty).toEqual(["sand", "panel", "paint"]);
    expect(s.kinds.mask[0]).toBe("paint"); // 관제는 마스킹을 조색/도장에 묶음
    expect(s.kinds.outsource).toEqual([]);
    expect(s.why.sheet).toContain("원진 판금 구역 4");
  });
});
