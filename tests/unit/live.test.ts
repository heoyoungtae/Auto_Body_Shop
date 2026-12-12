// 화면 실시간 반영(대표 2026-12-12): 끊겼다 다시 이은 화면에 놓친 것만, 너무 오래 끊겼으면 통째로
import { describe, expect, it } from "vitest";
import { MAX_IDS, mergeLive, mergeRo, missedSince, type LiveEvent } from "@/modules/platform/live-rules";
import { DEFAULT_LIVE, normLive } from "@/modules/platform/app-look-rules";

const ev = (id: number): LiveEvent => ({ id, topic: "work", ro: [`r${id}`] });

describe("missedSince", () => {
  const buf = [ev(5), ev(6), ev(7)];
  it("놓친 것만", () => expect((missedSince(buf, 5, 7) as LiveEvent[]).map((e) => e.id)).toEqual([6, 7]));
  it("다 받았으면 없음", () => expect(missedSince(buf, 7, 7)).toEqual([]));
  it("쌓아 둔 것보다 오래 끊김 → reset", () => expect(missedSince(buf, 2, 7)).toBe("reset"));
  it("바로 앞 번호면 전부", () => expect(missedSince(buf, 4, 7).length).toBe(3));
  it("서버가 다시 켜져 번호가 줄면 reset", () => expect(missedSince(buf, 9, 7)).toBe("reset"));
  it("이상한 번호 → reset", () => expect(missedSince(buf, NaN, 7)).toBe("reset"));
});

describe("mergeRo", () => {
  it("같은 수리 건은 하나로, 깨진 알림은 건너뜀", () =>
    expect(mergeRo(['{"t":"work_step","ro":"a"}', '{"ro":"a"}', '{"ro":"b"}', "x", '{"ro":null}'])).toEqual(["a", "b"]));
});

describe("normLive", () => {
  it("처음 값은 켬·60초", () => expect(normLive(undefined)).toEqual(DEFAULT_LIVE));
  it("없는 간격은 처음 값", () => expect(normLive({ on: false, backupSec: 7 })).toEqual({ on: false, backupSec: 60 }));
  it("고른 값", () => expect(normLive({ on: "1", backupSec: "30" })).toEqual({ on: true, backupSec: 30 }));
});

describe("mergeLive", () => {
  it("작업 표는 수리 건 번호로, 다른 업무 표는 표 이름·줄 번호로", () =>
    expect(mergeLive(['{"t":"work_step","ro":"a"}', '{"t":"customer","ids":["c1"]}', '{"t":"vehicle","ids":["v1","c1"]}'])).toEqual({
      work: ["a"],
      data: { t: ["customer", "vehicle"], ids: ["c1", "v1"] },
    }));
  it("줄 번호가 너무 많으면 표 이름만(받는 화면은 '무엇이든 바뀜')", () => {
    const many = Array.from({ length: MAX_IDS + 5 }, (_, i) => JSON.stringify({ t: "bank_tx", ids: [`x${i}`] }));
    expect(mergeLive(many).data).toEqual({ t: ["bank_tx"] });
  });
  it("업무 표가 없으면 data 없음", () => expect(mergeLive(['{"ro":"a"}']).data).toBeNull());
});
