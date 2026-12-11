// 작업장 태블릿 얼굴 인식 본인 확인(대표 2026-12-11 "진행하라"). 계산만 하는 부분(화면·서버가 같이 씀).
// 얼굴 사진은 서버로 보내지도, 저장하지도 않는다. 태블릿 브라우저가 공개 얼굴 인식 모델(face-api, MIT)로
// 얼굴 특징값(숫자 128개)만 뽑아 보내고, 서버가 그 사람이 등록한 특징값(암호화 저장)과 견줘 통과 여부만 정한다.
// 동의는 작업자 본인만 켜고 끈다(내 계정). 끄거나 퇴사하면 특징값은 바로 지운다.

export const FACE_LEN = 128;
/** 한 사람이 등록해 두는 특징값 수(조금씩 다른 각도로 찍은 것) */
export const FACE_SAMPLES = 3;
export const FACE_MAX_SAMPLES = 5;

/** 얼굴 맞춤 기준: 두 특징값 거리(작을수록 닮음)가 이 값보다 작아야 통과. 공개 모델 기본 기준 0.6 */
export type FaceLevel = "loose" | "normal" | "strict";
export const FACE_LEVEL_DIST: Record<FaceLevel, number> = { loose: 0.55, normal: 0.5, strict: 0.42 };
export const FACE_LEVEL_LABEL: Record<FaceLevel, string> = { loose: "느슨함", normal: "보통", strict: "엄격" };

/** 본인 확인: 안 함 · PIN · 얼굴(동의·등록한 사람만, 나머지는 PIN) */
export type VerifyMode = "none" | "pin" | "face";
export const VERIFY_LABEL: Record<VerifyMode, string> = { none: "안 함(이름만 고름)", pin: "PIN", face: "얼굴(동의한 사람만, 나머지는 PIN)" };

/** 동의 칸 옆에 보이는 네 가지(개인정보 보호법 제23조 민감정보·제15조 동의 때 알릴 것) */
export const FACE_CONSENT_TEXT = {
  purpose: "작업장 태블릿에서 이름을 고른 사람이 본인인지 확인",
  item: "얼굴 특징값(얼굴에서 뽑은 숫자 128개). 얼굴 사진·영상은 저장하지 않고 서버로 보내지도 않습니다",
  keep: "동의를 끄거나 퇴사하면 바로 지웁니다",
  refuse: "동의하지 않아도 PIN으로 똑같이 쓸 수 있고, 아무 불이익이 없습니다",
} as const;

/** 받은 특징값이 맞는 모양인가(숫자 128개, 모델이 내는 범위 안) */
export function validDesc(v: unknown): v is number[] {
  return Array.isArray(v) && v.length === FACE_LEN && v.every((x) => typeof x === "number" && Number.isFinite(x) && Math.abs(x) < 2);
}

/** 화면이 보낸 글(JSON)에서 특징값 하나 */
export function parseDesc(s: string): number[] | null {
  try {
    const v = JSON.parse(s);
    return validDesc(v) ? v.map((x) => Math.round(x * 1e5) / 1e5) : null;
  } catch {
    return null;
  }
}

/** 등록할 때 보낸 여러 개 */
export function parseDescs(s: string): number[][] {
  try {
    const v = JSON.parse(s);
    if (!Array.isArray(v)) return [];
    return v.filter(validDesc).slice(0, FACE_MAX_SAMPLES).map((d) => d.map((x) => Math.round(x * 1e5) / 1e5));
  } catch {
    return [];
  }
}

export function faceDistance(a: readonly number[], b: readonly number[]): number {
  let s = 0;
  for (let i = 0; i < FACE_LEN; i++) s += (a[i] - b[i]) ** 2;
  return Math.sqrt(s);
}

/** 등록한 것 중 가장 가까운 거리 */
export function bestDistance(saved: readonly number[][], probe: readonly number[]): number {
  return saved.length ? Math.min(...saved.map((d) => faceDistance(d, probe))) : Infinity;
}

export const faceMatch = (saved: readonly number[][], probe: readonly number[], level: FaceLevel) => bestDistance(saved, probe) < FACE_LEVEL_DIST[level];

/** 등록할 때 찍은 것끼리 너무 다르면(다른 사람이 섞임·흔들림) 받지 않는다 */
export function samplesAgree(descs: readonly number[][], max = FACE_LEVEL_DIST.loose + 0.05): boolean {
  for (let i = 0; i < descs.length; i++) for (let j = i + 1; j < descs.length; j++) if (faceDistance(descs[i], descs[j]) > max) return false;
  return true;
}

// ── 시범 기록(통과율·걸린 시간) ─────────────────────

export type FaceTry = { userId: string; ok: boolean; ms: number | null; kind: string; at: Date };
export type FaceStat = { tries: number; ok: number; rate: number | null; avgMs: number | null; slowMs: number | null; pin: number };

/** kind: face = 얼굴 한 번 견줌 · pin = 얼굴 실패 뒤 PIN 으로 들어감 */
export function faceStats(rows: readonly FaceTry[]): FaceStat {
  const face = rows.filter((r) => r.kind === "face");
  const ok = face.filter((r) => r.ok);
  const ms = ok.map((r) => r.ms).filter((x): x is number => typeof x === "number" && x >= 0).sort((a, b) => a - b);
  return {
    tries: face.length,
    ok: ok.length,
    rate: face.length ? Math.round((ok.length / face.length) * 100) : null,
    avgMs: ms.length ? Math.round(ms.reduce((a, b) => a + b, 0) / ms.length) : null,
    // 열에 하나는 이보다 오래 걸림(90번째 백분위)
    slowMs: ms.length ? ms[Math.min(ms.length - 1, Math.floor(ms.length * 0.9))] : null,
    pin: rows.filter((r) => r.kind === "pin").length,
  };
}

/** 마지막 통과(얼굴 또는 얼굴 실패 뒤 PIN) 뒤 연달아 실패한 얼굴 수(새것부터 센다) */
export function failsInRow(rows: readonly { ok: boolean; kind: string }[]): number {
  let n = 0;
  for (const r of rows) {
    if (r.ok) break;
    if (r.kind === "face") n++;
  }
  return n;
}

export const secText = (ms: number | null) => (ms == null ? "-" : `${(ms / 1000).toFixed(1)}초`);
