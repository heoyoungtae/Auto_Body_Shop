// 작업장 태블릿 얼굴 인식(대표 2026-12-11): 특징값 모양 검사·거리·기준·시범 숫자, 예전 'PIN 묻기' 값 이어 받기
import { describe, expect, it } from "vitest";
import { bestDistance, failsInRow, faceMatch, faceStats, parseDesc, parseDescs, samplesAgree } from "@/modules/auth/face-rules";
import { normTablet } from "@/modules/repair/tablet-rules";

const vec = (f: (i: number) => number) => Array.from({ length: 128 }, (_, i) => f(i));
const base = vec((i) => Math.sin(i) * 0.1);
const near = base.map((x, i) => x + (i % 2 ? 0.02 : -0.02)); // 거리 0.02×√128 ≈ 0.23
const far = base.map((x, i) => x + (i % 2 ? 0.08 : -0.08)); // ≈ 0.9

describe("얼굴 특징값", () => {
  it("숫자 128개만 받는다", () => {
    expect(parseDesc(JSON.stringify(base))).toHaveLength(128);
    expect(parseDesc(JSON.stringify(base.slice(1)))).toBeNull();
    expect(parseDesc(JSON.stringify([...base.slice(1), 9]))).toBeNull();
    expect(parseDesc("사진")).toBeNull();
    expect(parseDescs(JSON.stringify([base, near, "x", far]))).toHaveLength(3);
  });
  it("가장 가까운 등록 값으로 기준을 견준다", () => {
    expect(bestDistance([far, near], base)).toBeCloseTo(0.226, 2);
    expect(faceMatch([near], base, "strict")).toBe(true);
    expect(faceMatch([far], base, "loose")).toBe(false);
    expect(faceMatch([], base, "loose")).toBe(false);
  });
  it("등록 때 서로 너무 다른 얼굴은 받지 않는다", () => {
    expect(samplesAgree([base, near])).toBe(true);
    expect(samplesAgree([base, near, far])).toBe(false);
  });
});

describe("시범 숫자", () => {
  const at = new Date();
  it("통과율·평균·PIN 으로 넘어간 수", () => {
    const s = faceStats([
      { userId: "a", kind: "face", ok: true, ms: 800, at },
      { userId: "a", kind: "face", ok: true, ms: 1200, at },
      { userId: "a", kind: "face", ok: false, ms: null, at },
      { userId: "a", kind: "pin", ok: true, ms: null, at },
    ]);
    expect(s).toMatchObject({ tries: 3, ok: 2, rate: 67, avgMs: 1000, pin: 1 });
  });
  it("마지막 통과 뒤 이어진 실패만 센다", () => {
    expect(failsInRow([{ ok: false, kind: "face" }, { ok: false, kind: "face" }, { ok: true, kind: "face" }, { ok: false, kind: "face" }])).toBe(2);
    // PIN 으로 들어가면 다시 얼굴부터
    expect(failsInRow([{ ok: true, kind: "pin" }, { ok: false, kind: "face" }])).toBe(0);
  });
});

describe("설정 › 작업장 태블릿 본인 확인", () => {
  it("처음은 안 함·보통·2번·카메라 끔, 예전 'PIN 묻기' 켬은 PIN", () => {
    expect(normTablet({})).toMatchObject({ verify: "none", faceLevel: "normal", faceFails: 2, faceCamOn: false });
    expect(normTablet({ pinAsk: true }).verify).toBe("pin");
    expect(normTablet({ pinAsk: true, verify: "face", faceFails: 99 })).toMatchObject({ verify: "face", faceFails: 5 });
  });
});
