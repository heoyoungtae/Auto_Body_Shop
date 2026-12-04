"use client";
// 알림 클랙슨 소리(대표 지시 2026-11-21). 음원 파일 없이 브라우저가 소리를 만든다(저작권 걱정 없음).
// 자동차 경적처럼 두 음(약 415·500Hz)을 겹쳐 '빵-빵' 두 번 울린다.
// 브라우저는 사람이 화면을 한 번 누르기 전에는 소리를 막으므로, 첫 누름 때 소리 장치를 깨워 둔다(unlockHorn).
// 켜고 끄기는 이 기기에만 기억한다(localStorage 'alert:horn'). 고친 적 없으면 회사 처음 값(설정 › 앱 설정, 처음 켬).
// 앱 설정 3묶음(2026-12-04): 소리 종류(빵빵·띵동·짧게)·크기, 조용한 시간(이 시간엔 소리 안 냄)도 이 기기에.

const KEY = "alert:horn";
const KIND = "alert:horn-kind";
const VOL = "alert:horn-vol";
const QUIET = "alert:quiet";
export const HORN_KINDS = { horn: "빵빵(클랙슨)", chime: "띵동", short: "짧게 빵" } as const;
export type HornKind = keyof typeof HORN_KINDS;
let companyDefault = true;
/** 회사 처음 값(레이아웃이 알려 줌) */
export function setHornDefault(on: boolean) {
  companyDefault = on;
}
const get = (k: string) => {
  try {
    return localStorage.getItem(k);
  } catch {
    return null;
  }
};
const put = (k: string, v: string | null) => {
  try {
    if (v == null) localStorage.removeItem(k);
    else localStorage.setItem(k, v);
  } catch {
    /* 기억 못 해도 지금 화면에서는 동작 */
  }
};
export const hornKind = (): HornKind => {
  const v = get(KIND);
  return v && v in HORN_KINDS ? (v as HornKind) : "horn";
};
export const setHornKind = (k: HornKind) => put(KIND, k);
/** 소리 크기 0~100(처음 70) */
export const hornVolume = () => {
  const n = Number(get(VOL) ?? 70);
  return Number.isFinite(n) ? Math.min(100, Math.max(0, n)) : 70;
};
export const setHornVolume = (n: number) => put(VOL, String(Math.round(n)));
/** 조용한 시간 'HH:MM-HH:MM'(밤을 넘어가도 됨). 없으면 null */
export const quietHours = (): [string, string] | null => {
  const v = get(QUIET);
  const m = v?.match(/^(\d\d:\d\d)-(\d\d:\d\d)$/);
  return m ? [m[1], m[2]] : null;
};
export const setQuietHours = (q: [string, string] | null) => put(QUIET, q ? `${q[0]}-${q[1]}` : null);
/** 지금이 조용한 시간인지 */
export function inQuiet(q = quietHours(), now = new Date()) {
  if (!q) return false;
  const hm = `${String(now.getHours()).padStart(2, "0")}:${String(now.getMinutes()).padStart(2, "0")}`;
  const [a, b] = q;
  return a <= b ? hm >= a && hm < b : hm >= a || hm < b;
}
let ctx: AudioContext | null = null;

const audio = () => {
  if (typeof window === "undefined") return null;
  const AC = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!AC) return null;
  ctx ??= new AC();
  return ctx;
};

export function hornOn(): boolean {
  const v = get(KEY);
  return v == null ? companyDefault : v !== "off";
}

export function setHornOn(on: boolean) {
  try {
    localStorage.setItem(KEY, on ? "on" : "off");
  } catch {
    /* 기억 못 해도 지금 화면에서는 동작 */
  }
}

/** 첫 누름 때 한 번 부른다. 소리 장치를 깨워야 나중에 알림이 올 때 소리가 난다 */
export function unlockHorn() {
  const a = audio();
  if (a && a.state === "suspended") void a.resume();
}

function honk(a: AudioContext, at: number, len: number, peak: number) {
  const out = a.createGain();
  out.gain.setValueAtTime(0, at);
  out.gain.linearRampToValueAtTime(peak, at + 0.015);
  out.gain.setValueAtTime(peak, at + len - 0.04);
  out.gain.linearRampToValueAtTime(0, at + len);
  const lp = a.createBiquadFilter();
  lp.type = "lowpass";
  lp.frequency.value = 1800;
  lp.Q.value = 1.2;
  lp.connect(out);
  out.connect(a.destination);
  for (const hz of [415, 500]) {
    const o = a.createOscillator();
    o.type = "sawtooth";
    o.frequency.setValueAtTime(hz, at);
    o.connect(lp);
    o.start(at);
    o.stop(at + len + 0.02);
  }
}

/** '띵-동': 맑은 두 음(사인파), 천천히 사라짐 */
function chime(a: AudioContext, at: number, hz: number, peak: number) {
  const g = a.createGain();
  g.gain.setValueAtTime(0, at);
  g.gain.linearRampToValueAtTime(peak, at + 0.01);
  g.gain.exponentialRampToValueAtTime(0.001, at + 0.9);
  g.connect(a.destination);
  const o = a.createOscillator();
  o.type = "sine";
  o.frequency.setValueAtTime(hz, at);
  o.connect(g);
  o.start(at);
  o.stop(at + 0.95);
}

/** 알림 소리. force 면 꺼 둔 설정·조용한 시간과 상관없이 울린다(설정 화면의 '들어보기'). kind·vol 을 주면 그것으로(고르는 중 들어보기) */
export function playHorn(force = false, kind: HornKind = hornKind(), vol = hornVolume()) {
  if (!force && (!hornOn() || inQuiet())) return;
  const a = audio();
  if (!a || vol <= 0) return;
  if (a.state === "suspended") void a.resume();
  const t = a.currentTime + 0.02;
  const peak = 0.4 * (vol / 100);
  if (kind === "chime") {
    chime(a, t, 880, peak * 1.4);
    chime(a, t + 0.35, 660, peak * 1.4);
  } else if (kind === "short") honk(a, t, 0.2, peak);
  else {
    honk(a, t, 0.16, peak);
    honk(a, t + 0.24, 0.34, peak);
  }
}
