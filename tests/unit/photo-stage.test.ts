import { describe, expect, it } from "vitest";
import { photoTakenAt } from "@/modules/platform/photo-time";
import { placeAt, stageAt, taskWhere, trustSpans, type StepSpan, type TaskLog } from "@/modules/repair/photo-stage";

/** IFD0(Exif 포인터) → Exif IFD(DateTimeOriginal·OffsetTimeOriginal) 를 담은 작은 JPEG 앞머리 */
function jpegWithExif(dt: string, off: string | null, le = true): Uint8Array {
  const b: number[] = [];
  const u16 = (v: number) => (le ? b.push(v & 255, v >> 8) : b.push(v >> 8, v & 255));
  const u32 = (v: number) => (le ? b.push(v & 255, (v >> 8) & 255, (v >> 16) & 255, v >>> 24) : b.push(v >>> 24, (v >> 16) & 255, (v >> 8) & 255, v & 255));
  b.push(...(le ? [0x49, 0x49] : [0x4d, 0x4d]));
  u16(42);
  u32(8);
  // IFD0: 1 칸(Exif 포인터)
  u16(1);
  u16(0x8769);
  u16(4);
  u32(1);
  u32(26);
  u32(0);
  // Exif IFD at 26
  const n = off ? 2 : 1;
  u16(n);
  const dataAt = 26 + 2 + n * 12 + 4;
  u16(0x9003);
  u16(2);
  u32(20);
  u32(dataAt);
  if (off) {
    u16(0x9011);
    u16(2);
    u32(7);
    u32(dataAt + 20);
  }
  u32(0);
  for (const c of dt) b.push(c.charCodeAt(0));
  b.push(0);
  if (off) {
    for (const c of off) b.push(c.charCodeAt(0));
    b.push(0);
  }
  const tiff = Uint8Array.from(b);
  const len = tiff.length + 8;
  return Uint8Array.from([0xff, 0xd8, 0xff, 0xe0, 0, 16, 0x4a, 0x46, 0x49, 0x46, 0, 1, 1, 0, 0, 1, 0, 1, 0, 0, 0xff, 0xe1, len >> 8, len & 255, 0x45, 0x78, 0x69, 0x66, 0, 0, ...tiff, 0xff, 0xda, 0, 2]);
}

describe("사진 찍은 시각 읽기", () => {
  it("DateTimeOriginal + 시간대", () => {
    expect(photoTakenAt(jpegWithExif("2026:12:07 16:12:40", "+09:00"))?.toISOString()).toBe("2026-12-07T07:12:40.000Z");
  });
  it("시간대가 없으면 한국 시각, 빅엔디언도", () => {
    expect(photoTakenAt(jpegWithExif("2026:12:04 10:22:23", null, false))?.toISOString()).toBe("2026-12-04T01:22:23.000Z");
  });
  it("EXIF 없음·JPEG 아님·잘린 파일은 null", () => {
    expect(photoTakenAt(Uint8Array.from([0xff, 0xd8, 0xff, 0xe0, 0, 4, 0, 0, 0xff, 0xda]))).toBeNull();
    expect(photoTakenAt(Uint8Array.from([0x89, 0x50, 0x4e, 0x47]))).toBeNull();
    expect(photoTakenAt(jpegWithExif("2026:12:07 16:12:40", "+09:00").subarray(0, 40))).toBeNull();
  });
});

const T = (hm: string) => new Date(`2026-12-07T${hm}:00+09:00`);
const steps: StepSpan[] = [
  { id: "a", process: "detach", part: "앞범퍼", startedAt: T("09:00"), endedAt: T("09:30") },
  { id: "b", process: "sheet", part: "차체", startedAt: T("09:40"), endedAt: T("11:00") },
  { id: "c", process: "paint", part: "앞범퍼", startedAt: T("10:00"), endedAt: T("12:00") },
  { id: "d", process: "assemble", part: "앞범퍼", startedAt: T("13:00"), endedAt: T("13:30") },
];

describe("찍은 시각 → 공정", () => {
  it("첫 시작 전 손상 전, 끝난 뒤 여유 지나면 완성, 시각 없으면 작업 중", () => {
    expect(stageAt(T("08:50"), steps, 15).stage).toBe("close");
    expect(stageAt(T("13:40"), steps, 15).stage).toBe("assemble");
    // 다 끝난 뒤 사진: 출고 검사자가 올리면 출고 검사, 아니면 마지막에 끝난 작업(부착)
    expect(stageAt(T("13:50"), steps, 15, null, { inspector: true }).stage).toBe("inspect");
    expect(stageAt(T("13:50"), steps, 15).stage).toBe("assemble");
    expect(stageAt(null, steps, 15).stage).toBe("work");
  });
  it("겹치면 같은 파츠 먼저, 그다음 나중에 시작한 작업", () => {
    expect(stageAt(T("10:30"), steps, 15, "차체").stage).toBe("sheet");
    expect(stageAt(T("10:30"), steps, 15, "앞범퍼").stage).toBe("paint");
    expect(stageAt(T("10:30"), steps, 15).stage).toBe("paint");
  });
  it("작업 사이 빈 시간은 바로 앞에 끝난 작업", () => {
    expect(stageAt(T("12:40"), steps, 15).stage).toBe("paint");
  });
  it("조색·마스킹·건조는 도장 칸", () => {
    expect(stageAt(T("10:10"), [{ id: "x", process: "mask", part: null, startedAt: T("10:00"), endedAt: T("10:20") }], 0).stage).toBe("paint");
  });
});

describe("믿을 만한 관제 시각", () => {
  it("시작~끝 3분 안·저절로 완료는 빼고, 한꺼번에 끝으로 누른 칸은 실제 시간이 있으면 쓴다(대표 2026-12-13)", () => {
    const xs: StepSpan[] = [
      { id: "ok", process: "sheet", part: "차체", startedAt: T("09:00"), endedAt: T("10:00") },
      { id: "quick", process: "paint", part: "차체", startedAt: T("17:00"), endedAt: T("17:01") },
      { id: "b1", process: "detach", part: "앞범퍼", startedAt: T("14:09"), endedAt: T("16:12") },
      { id: "b2", process: "detach", part: "뒷범퍼", startedAt: T("14:09"), endedAt: T("16:12") },
      { id: "b3", process: "detach", part: "차체", startedAt: T("14:09"), endedAt: T("16:12") },
      { id: "auto", process: "assemble", part: "차체", startedAt: T("11:00"), endedAt: T("19:00"), auto: true },
    ];
    const t = trustSpans(xs, 3);
    expect(t.spans.map((s) => s.id)).toEqual(["ok", "b1", "b2", "b3"]);
    expect(t.doubt).toBe(true);
    expect(trustSpans(xs.slice(0, 1), 3).doubt).toBe(false);
    expect(trustSpans(xs, 0).spans.length).toBe(5);
  });
});

describe("10라0363 같은 차(대표 2026-12-13): 부품 기다림·작업 전 사진·부착까지 끝난 뒤", () => {
  const car: StepSpan[] = [
    { id: "p", process: "parts", part: "기타 부품", startedAt: T("11:17"), endedAt: null },
    { id: "d1", process: "detach", part: "기타 부품", startedAt: T("14:09"), endedAt: T("16:12") },
    { id: "d2", process: "detach", part: "앞범퍼", startedAt: T("14:09"), endedAt: T("16:12") },
    { id: "s1", process: "putty", part: "앞범퍼", startedAt: T("16:46"), endedAt: T("17:54") },
    { id: "s2", process: "putty", part: "기타 부품", startedAt: T("19:56"), endedAt: T("20:35") },
    { id: "c1", process: "paint", part: "앞범퍼", startedAt: T("19:52"), endedAt: T("20:45") },
    { id: "a1", process: "assemble", part: "앞범퍼", startedAt: T("21:00"), endedAt: null },
  ];
  it("부품 칸(부품 기다림)은 사진 칸으로 안 쓴다: 첫 작업 전 사진은 진단", () => {
    expect(stageAt(T("14:08"), car, 15).stage).toBe("close");
    expect(stageAt(T("13:00"), car, 15).stage).toBe("close");
  });
  it("첫 작업 시작 뒤 before 분 안, 판금·샌딩·도장 전이면 작업 전", () => {
    expect(stageAt(T("14:15"), car, 15, null, { before: 10 }).stage).toBe("close");
    expect(stageAt(T("14:30"), car, 15, null, { before: 10 }).stage).toBe("detach");
    expect(stageAt(T("14:15"), car, 15, null, { before: 0 }).stage).toBe("detach");
  });
  it("요N 이 맡은 파츠 작업을 먼저(여러 파츠면 목록으로)", () => {
    expect(stageAt(T("20:25"), car, 15, ["기타 부품"]).stage).toBe("putty");
    expect(stageAt(T("20:25"), car, 15, ["앞범퍼"]).stage).toBe("paint");
  });
  it("도장이 끝나도 부착이 남아 있으면 작업 사진, 부착까지 모두 끝나고 여유가 지나야 출고 검사(대표 2026-12-13)", () => {
    expect(stageAt(T("21:30"), car, 15, null, { allDone: false }).stage).toBe("assemble");
    const done = car.map((s) => (s.id === "a1" ? { ...s, endedAt: T("21:40") } : s.id === "p" ? { ...s, endedAt: T("18:00") } : s));
    expect(stageAt(T("21:50"), done, 15, null, { allDone: true }).stage).toBe("assemble");
    expect(stageAt(T("22:00"), done, 15, null, { allDone: true, inspector: true }).stage).toBe("inspect");
    // 부착을 끝낸 작업자가 올린 사진은 부착(대표 2026-12-13)
    expect(stageAt(T("22:00"), done, 15, null, { allDone: true }).stage).toBe("assemble");
    // 시작 안 한 칸이 남아 있으면(allDone false) 시작한 칸이 다 끝나도 출고 검사가 아님
    expect(stageAt(T("23:00"), done, 15, null, { allDone: false, inspector: true }).stage).toBe("assemble");
  });
});

describe("찍은 자리", () => {
  it("그 시각에 그 파츠가 있던 마지막 자리", () => {
    const mv = [
      { part: "앞범퍼", to: "샌딩룸#12-1", at: T("09:00") },
      { part: "앞범퍼", to: "도장룸#1", at: T("10:00") },
      { part: "차체", to: "A구역", at: T("09:30") },
    ];
    expect(placeAt(T("10:30"), mv, "앞범퍼")).toBe("도장룸#1");
    expect(placeAt(T("09:45"), mv, "차체")).toBe("A구역");
    expect(placeAt(T("08:00"), mv, "앞범퍼")).toBeNull();
    expect(placeAt(T("09:40"), mv, null)).toBe("A구역");
  });
});

describe("사진 장소·작업자 = 그 공정의 관제 작업 기록(대표 2026-12-13 10라0363 요4 앞범퍼 도장)", () => {
  const D = (hm: string) => new Date(`2026-12-11T${hm}:00+09:00`);
  const logs: TaskLog[] = [
    { taskId: 3, pid: 27840, event: "started", worker: "손재완", room: null, auto: false, at: D("17:54") },
    { taskId: 3, pid: 27840, event: "completed", worker: "최송필", room: "도장룸#1", auto: false, at: D("20:45") },
    { taskId: 9, pid: 27844, event: "started", worker: "김은주", room: null, auto: false, at: D("14:09") },
  ];
  it("작업 장소·끝낸 사람, 아직 안 끝났으면 시작 기록의 사람", () => {
    expect(taskWhere(logs, 3)).toEqual({ pid: 27840, room: "도장룸#1", done: "최송필", started: "손재완" });
    expect(taskWhere(logs, 9)).toEqual({ pid: 27844, room: null, done: null, started: "김은주" });
  });
  it("같은 이름 파츠는 관제 파츠 번호로: 자리·고르기", () => {
    const mv = [
      { part: "기타 부품", pid: 1, to: "샌딩룸#12-2", at: D("19:56") },
      { part: "기타 부품", pid: 3, to: "A구역", at: D("19:58") },
    ];
    expect(placeAt(D("20:05"), mv, "기타 부품", [1])).toBe("샌딩룸#12-2");
    expect(placeAt(D("20:05"), mv, "기타 부품")).toBe("A구역");
    const two: StepSpan[] = [
      { id: "x1", process: "putty", part: "기타 부품", pid: 1, startedAt: D("19:56"), endedAt: D("20:35") },
      { id: "x3", process: "paint", part: "기타 부품", pid: 3, startedAt: D("20:00"), endedAt: D("20:40") },
    ];
    expect(stageAt(D("20:05"), two, 15, ["p1"])).toEqual({ stage: "putty", stepId: "x1" });
    expect(stageAt(D("20:05"), two, 15, ["기타 부품"]).stepId).toBe("x3");
  });
});

// 46라1614(대표 2026-12-22 "탈거 두 건이 동정일 샌딩 같은데"): 샌딩부터 하고 사진을 찍은 뒤 샌딩 칸을 20분 늦게 누름
describe("stageAt 올린 사람 칸 먼저", () => {
  const T = (s: string) => new Date(`2026-12-22T${s}:00+09:00`);
  const Y = (s: string) => new Date(`2026-12-21T${s}:00+09:00`);
  const steps: StepSpan[] = [
    { id: "d1", process: "detach", part: "차체", startedAt: Y("11:48"), endedAt: Y("12:08"), who: ["kim", "김은주"] },
    { id: "d2", process: "detach", part: "기타 부품", startedAt: Y("11:48"), endedAt: Y("12:08"), who: ["kim", "김은주"] },
    { id: "s1", process: "putty", part: "차체", startedAt: T("09:30"), endedAt: T("09:44"), who: ["dong", "동정일"] },
    { id: "s2", process: "putty", part: "기타 부품", startedAt: T("09:30"), endedAt: T("09:44"), who: ["dong", "동정일"] },
    { id: "p1", process: "paint", part: "차체", startedAt: T("10:02"), endedAt: T("11:18"), who: ["choi"] },
  ];
  const at = T("09:10");
  it("올린 사람 정보가 없으면 지금처럼 앞에 끝난 작업(탈거)", () => {
    expect(stageAt(at, steps, 15, ["기타 부품"])).toEqual({ stage: "detach", stepId: "d2" });
  });
  it("찍고 after 분 안에 시작한 자기 칸(같은 파츠)", () => {
    expect(stageAt(at, steps, 15, ["기타 부품"], { by: ["dong"], after: 60 })).toEqual({ stage: "putty", stepId: "s2" });
    expect(stageAt(at, steps, 15, ["차체"], { by: ["동정일"], after: 60 })).toEqual({ stage: "putty", stepId: "s1" });
  });
  it("after 분을 넘으면 자기 칸으로 보지 않음", () => {
    expect(stageAt(at, steps, 15, ["기타 부품"], { by: ["dong"], after: 10 }).stage).toBe("detach");
    expect(stageAt(at, steps, 15, ["기타 부품"], { by: ["dong"], after: 0 }).stage).toBe("detach");
  });
  it("다른 파츠 자기 칸만 있으면 쓰지 않음", () => {
    expect(stageAt(at, steps, 15, ["앞범퍼"], { by: ["dong"], after: 60 }).stage).toBe("detach");
  });
  it("찍을 때 하던 자기 칸이 남의 칸보다 먼저", () => {
    const busy: StepSpan[] = [...steps, { id: "x", process: "sheet", part: "기타 부품", startedAt: T("09:00"), endedAt: T("09:20"), who: ["lee"] }];
    expect(stageAt(at, busy, 15, ["기타 부품"], { by: ["dong"], after: 60 }).stepId).toBe("s2");
    expect(stageAt(at, busy, 15, ["기타 부품"], { by: ["lee"], after: 60 }).stepId).toBe("x");
  });
  it("바로 앞에 끝낸 자기 칸(같은 파츠)", () => {
    expect(stageAt(T("09:50"), steps, 0, ["기타 부품"], { by: ["dong"], after: 60 })).toEqual({ stage: "putty", stepId: "s2" });
    // 어제 끝낸 자기 탈거는 '바로 앞'이 아님 → 지금처럼 앞에 끝난 작업(샌딩)
    expect(stageAt(T("09:50"), steps, 0, ["기타 부품"], { by: ["kim"], after: 60 })).toEqual({ stage: "putty", stepId: "s2" });
  });
  it("시작·끝을 같이 누른 자기 칸도 올린 사람 칸으로 씀(123나2239 장착 11:39~11:39·사진 11:39)", () => {
    const D2 = (s: string) => new Date(`2026-12-17T${s}:00+09:00`);
    const all: StepSpan[] = [
      { id: "pt", process: "paint", part: "차체", startedAt: D2("09:07"), endedAt: D2("10:19"), who: ["choi"] },
      { id: "as", process: "assemble", part: "차체", startedAt: D2("11:39"), endedAt: D2("11:39"), who: ["kim"] },
    ];
    const tr = trustSpans(all, 3).spans;
    expect(tr.map((s) => s.id)).toEqual(["pt"]);
    expect(stageAt(D2("11:39"), tr, 15, ["차체"], { allDone: true }).stage).toBe("paint");
    expect(stageAt(D2("11:39"), tr, 15, ["차체"], { allDone: true, by: ["kim"], after: 60, mine: all })).toEqual({ stage: "assemble", stepId: "as" });
  });
});
