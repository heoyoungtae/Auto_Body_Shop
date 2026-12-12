// 앱 설정(대표 2026-12-04 "앱 설정을 만들어 스타일 선택 및 단독 사용 앱처럼 앱 관련 설정을 모아 관리", '제안대로').
// - 회사 전체(app_config 'app', 대표): 앱 이름·짧은 이름·상태줄 색·시작 화면 바탕·강조색·직원 처음 값. 바꾼 이력·되돌리기.
// - 내 설정(app_config 'ui.user:<id>', 본인): 밝기·글자 크기·촘촘함. 어느 기기로 들어와도 같다.
// - 이 기기만 다르게: 쿠키(UI_DEVICE_COOKIE)에 같은 모양을 적어 두면 그 기기에서는 그것을 먼저 쓴다.
// 이 파일은 화면(브라우저)에서도 쓰는 값·계산만 둔다. 저장·불러오기는 app-look.ts.
// 화면에는 <html data-theme data-font data-density> 와 강조색 변수(--acc-*)로 그린다(globals.css).
import { DEFAULT_MENU, halfLabel, MENU_ORDERS, normMenuRules, type MenuRules } from "./menu-fav-rules";
import { DEFAULT_PANELS, normPanels, type PanelRules } from "./panel-fold-rules";

export const THEMES = { system: "기기 따라", light: "밝게", dark: "어둡게" } as const;
export type Theme = keyof typeof THEMES;
/** 글자 크기: 화면 전체(rem)를 같은 비율로 키운다 */
export const FONTS = { sm: { label: "작게", scale: 0.9 }, md: { label: "보통", scale: 1 }, lg: { label: "크게", scale: 1.15 }, xl: { label: "아주 크게", scale: 1.3 } } as const;
export type FontSize = keyof typeof FONTS;
export const FONT_STEPS = Object.keys(FONTS) as FontSize[];
/** 촘촘함: 자동 = PC(마우스·넓은 화면)는 촘촘, 휴대폰·태블릿은 넉넉(2026-11-23 규칙 그대로) */
export const DENSITIES = { auto: "자동", roomy: "넉넉(손가락)", compact: "촘촘(마우스)" } as const;
export type Density = keyof typeof DENSITIES;

/** 강조색(단추·링크·고른 칸). 밝은·어두운 화면 둘 다 글자 대비 4.5 이상인 것만 둔다(tests/unit/app-look.test.ts) */
export const ACCENTS = {
  blue: { label: "파랑", light: "#1f6feb", lightSoft: "#e8f1fe", dark: "#6aa8ff", darkSoft: "#15233a" },
  navy: { label: "로고 남색", light: "#0a3e96", lightSoft: "#e6edf9", dark: "#86aef2", darkSoft: "#16213a" },
  teal: { label: "청록", light: "#0f766e", lightSoft: "#e3f3f1", dark: "#4fd1c5", darkSoft: "#11292a" },
  purple: { label: "보라", light: "#6d4bd1", lightSoft: "#efeafc", dark: "#b39dfa", darkSoft: "#241c3d" },
} as const;
export type Accent = keyof typeof ACCENTS;
/** 밝은 화면 글자색 바탕(흰색)·어두운 화면 바탕(--bg)과 단추 글자(흰색 / 어두운 글자) */
export const LIGHT_BG = "#ffffff";
export const DARK_BG = "#101216";

export type UiPrefs = { theme: Theme; font: FontSize; density: Density };
export const DEFAULT_UI: UiPrefs = { theme: "system", font: "md", density: "auto" };

export type AppLook = {
  /** 앱 이름(탭 제목·로그인 화면·머리줄·설치된 앱 이름) */
  name: string;
  /** 휴대폰 홈 화면 아이콘 밑 이름 */
  shortName: string;
  /** 설치된 앱 맨 위 상태줄·작업 전환 화면 색 */
  themeColor: string;
  /** 설치된 앱을 켤 때 잠깐 보이는 바탕 */
  bgColor: string;
  accent: Accent;
  /** 자기 설정을 고치지 않은 직원에게 쓰는 처음 값 */
  defaults: UiPrefs;
  /** 자리 비우기 잠금·로그인 유지(2묶음) */
  lock: LockRules;
  /** 홈 화면 앱(설치)·알림 처음 값(3묶음) */
  install: InstallRules;
  /** ☆ 자주 쓰는 메뉴 차례 처음 값·요즘 점수 줄이기(대표 2026-12-05) */
  menu: MenuRules;
  /** 처음부터 접어 둘 패널(대표 2026-12-06 "모든 패널에 접기") */
  panels: PanelRules;
  /** 화면 실시간 반영(대표 2026-12-12 "30초면 너무 긴 시간") */
  live: LiveRules;
};

/** 실시간 반영: 켜면 다른 기기에서 바꾼 것이 서버 알림으로 바로 보인다. 예비 확인 = 연결이 끊겼을 때 대신 새로 읽는 간격(초) */
export const LIVE_BACKUP_SEC = [10, 30, 60, 120, 300] as const;
export type LiveRules = { on: boolean; backupSec: number };
export const DEFAULT_LIVE: LiveRules = { on: true, backupSec: 60 };
export function normLive(v: unknown): LiveRules {
  const o = (v && typeof v === "object" ? v : {}) as Record<string, unknown>;
  return {
    on: o.on === undefined ? DEFAULT_LIVE.on : o.on === true || o.on === "1",
    backupSec: LIVE_BACKUP_SEC.includes(Number(o.backupSec) as 60) ? Number(o.backupSec) : DEFAULT_LIVE.backupSec,
  };
}
export const liveBackupLabel = (s: number) => (s < 60 ? `${s}초` : `${s / 60}분`);

/** 설치한 앱이 보이는 방식(manifest display) */
export const DISPLAYS = { standalone: "앱 창(주소줄 없음)", fullscreen: "전체 화면(상태줄도 숨김)", "minimal-ui": "브라우저처럼(작은 주소줄)" } as const;
export type Display = keyof typeof DISPLAYS;
/** 첫 화면으로 고를 수 있는 곳 */
export const START_PAGES = { "/home": "홈(대시보드)", "/todo": "내 할 일", "/repairs": "수리 건", "/tv": "TV 현황판" } as const;
export type StartPage = keyof typeof START_PAGES;
export const isStartPage = (v: unknown): v is StartPage => typeof v === "string" && v in START_PAGES;
/** 이 기기 첫 화면(쿠키) */
export const START_COOKIE = "start_page";
export const HINT_DAYS = [1, 3, 7, 14, 30] as const;

export type InstallRules = {
  display: Display;
  /** 회사 시작 화면(직원이 이 기기 '첫 화면'을 고르면 그쪽이 먼저) */
  start: StartPage;
  /** 로그인 화면 '홈 화면에 추가' 안내 */
  hint: boolean;
  /** 안내를 닫으면 며칠 뒤 다시 */
  hintDays: number;
  /** 홈 화면 앱 처음 켤 때 알림 허용 묻기 */
  askPush: boolean;
  /** 클랙슨 소리 처음 켬(직원이 고친 적 없을 때) */
  horn: boolean;
};
export const DEFAULT_INSTALL: InstallRules = { display: "standalone", start: "/home", hint: true, hintDays: 7, askPush: true, horn: true };

export function normInstall(v: unknown): InstallRules {
  const o = (v && typeof v === "object" ? v : {}) as Record<string, unknown>;
  const bool = (x: unknown, d: boolean) => (x === undefined ? d : x === true || x === "1" || x === "on");
  return {
    display: typeof o.display === "string" && o.display in DISPLAYS ? (o.display as Display) : DEFAULT_INSTALL.display,
    start: isStartPage(o.start) ? o.start : DEFAULT_INSTALL.start,
    hint: bool(o.hint, DEFAULT_INSTALL.hint),
    hintDays: HINT_DAYS.includes(Number(o.hintDays) as 7) ? Number(o.hintDays) : DEFAULT_INSTALL.hintDays,
    askPush: bool(o.askPush, DEFAULT_INSTALL.askPush),
    horn: bool(o.horn, DEFAULT_INSTALL.horn),
  };
}

/** 손을 안 대면 잠기는 시간(분). 0 = 안 잠금 */
export const LOCK_MINUTES = [0, 1, 3, 5, 10, 15, 20, 30, 60] as const;
/** 로그인 유지 시간(시간) */
export const SESSION_HOURS = [4, 8, 10, 12, 24] as const;
/** 개인 휴대폰 로그인 유지 일수(대표 2026-12-12). 0 = PC 와 같게(위 시간) */
export const PHONE_DAYS = [0, 7, 14, 30, 60, 90] as const;
export const phoneDaysLabel = (d: number) => (d ? `${d}일(쓸 때마다 다시 늘어남)` : "PC 와 같게");

/** 개인 휴대폰인가(태블릿·PC 는 아님). 브라우저가 보내는 기기 이름으로 본다 */
export function isPhoneUa(ua: string | null | undefined) {
  if (!ua || /iPad|Tablet/i.test(ua)) return false;
  return /iPhone|iPod/.test(ua) || (/Android/.test(ua) && /Mobile/.test(ua));
}
export const UNLOCK_METHODS = { pin: "PIN 또는 비밀번호", password: "비밀번호만" } as const;
export type UnlockMethod = keyof typeof UNLOCK_METHODS;
/** PIN 을 이만큼 연달아 틀리면 로그아웃 */
export const PIN_TRIES = 5;

/** 잠금 화면 날씨 받는 곳 */
export const WEATHER_SOURCES = { kma: "기상청(공공데이터)", openmeteo: "Open-Meteo(인증키 없이)" } as const;
export type WeatherSource = keyof typeof WEATHER_SOURCES;

export type LockRules = {
  /** PC(마우스·넓은 화면) */
  pcMin: number;
  /** 태블릿(손가락으로 쓰는 넓은 화면) */
  mobileMin: number;
  /** 휴대폰(손가락으로 쓰고 화면 짧은 쪽 600px 미만). 처음 = 안 잠금(대표 2026-12-12 "휴대폰은 자리비움 기능 적용안함") */
  phoneMin: number;
  /** 공용 기기 표시를 켠 기기: 잠금 대신 로그아웃 */
  sharedMin: number;
  method: UnlockMethod;
  /** 잠긴 동안 푸시 알림 내용 숨김('새 알림 1건'으로만) */
  hide: boolean;
  /** 로그인 유지 시간. 지나면 비밀번호로 다시 로그인 */
  sessionHours: number;
  /** 개인 휴대폰 로그인 유지 일수(0 = 위 시간과 같게). 공용 기기 표시를 켠 휴대폰은 위 시간 */
  phoneDays: number;
  /** 잠금 화면(화면 보호기)에 크게 띄우는 문구(대표 2026-12-05) */
  text: string;
  /** 잠금 화면에 날씨를 보일지 */
  weather: boolean;
  /** 날씨 지역 이름(예: 부천). 비우면 접속한 IP 의 위치 */
  place: string;
  /** 날씨 받는 곳. 기상청은 공공데이터포털 인증키(설정 › 영업일·휴무일과 같은 키)가 있어야 하고, 없거나 실패하면 Open-Meteo */
  source: WeatherSource;
};
export const LOCK_TEXT_MAX = 40;
export const DEFAULT_LOCK: LockRules = { pcMin: 10, mobileMin: 30, phoneMin: 0, sharedMin: 5, method: "pin", hide: true, sessionHours: 12, phoneDays: 30, text: "자리 비움", weather: true, place: "", source: "kma" };
/** 이 기기는 공용 기기(쿠키) */
export const SHARED_DEVICE_COOKIE = "lock_shared";

export function normLock(v: unknown): LockRules {
  const o = (v && typeof v === "object" ? v : {}) as Record<string, unknown>;
  const one = <T extends number>(x: unknown, list: readonly T[], d: T): T => (list.includes(Number(x) as T) ? (Number(x) as T) : d);
  return {
    pcMin: one(o.pcMin, LOCK_MINUTES, DEFAULT_LOCK.pcMin as 10),
    mobileMin: one(o.mobileMin, LOCK_MINUTES, DEFAULT_LOCK.mobileMin as 30),
    phoneMin: one(o.phoneMin, LOCK_MINUTES, DEFAULT_LOCK.phoneMin as 0),
    sharedMin: one(o.sharedMin, LOCK_MINUTES, DEFAULT_LOCK.sharedMin as 5),
    method: o.method === "password" ? "password" : "pin",
    hide: o.hide === undefined ? DEFAULT_LOCK.hide : o.hide === true || o.hide === "1" || o.hide === "on",
    sessionHours: one(o.sessionHours, SESSION_HOURS, DEFAULT_LOCK.sessionHours as 12),
    phoneDays: one(o.phoneDays, PHONE_DAYS, DEFAULT_LOCK.phoneDays as 30),
    weather: o.weather === undefined ? DEFAULT_LOCK.weather : o.weather === true || o.weather === "1" || o.weather === "on",
    source: o.source === "openmeteo" ? "openmeteo" : "kma",
    place: typeof o.place === "string" ? o.place.replace(/\s+/g, " ").trim().slice(0, 30) : "",
    text: (typeof o.text === "string" ? o.text.replace(/\s+/g, " ").trim().slice(0, LOCK_TEXT_MAX) : "") || DEFAULT_LOCK.text,
  };
}

export const lockLabel = (m: number) => (m ? `${m}분` : "안 잠금");

/** 휴대폰 = 손가락으로 쓰고 화면 짧은 쪽이 이보다 작은 기기(나머지 손가락 기기는 태블릿) */
export const PHONE_SHORT_PX = 600;
/** 이 기기에서 몇 분 뒤 잠그나(0 = 안 잠금). 공용 기기 > 휴대폰 > 태블릿 > PC */
export function lockMinutesFor(l: Pick<LockRules, "pcMin" | "mobileMin" | "phoneMin" | "sharedMin">, device: { shared: boolean; touch: boolean; phone?: boolean }) {
  return device.shared ? l.sharedMin : device.touch ? (device.phone ? l.phoneMin : l.mobileMin) : l.pcMin;
}

/** 처음 값 = 지금까지 앱 안에 박혀 있던 값 그대로 */
export const DEFAULT_LOOK: AppLook = {
  name: "제이모터스 자동차공업사",
  shortName: "제이모터스",
  themeColor: "#0a3e96",
  bgColor: "#ffffff",
  accent: "blue",
  defaults: DEFAULT_UI,
  lock: DEFAULT_LOCK,
  install: DEFAULT_INSTALL,
  menu: DEFAULT_MENU,
  panels: DEFAULT_PANELS,
  live: DEFAULT_LIVE,
};

/** 짧은 이름이 이보다 길면 휴대폰 홈 화면에서 잘린다(막지는 않고 알려만 준다) */
export const SHORT_NAME_FIT = 6;

/** 이 기기만 다르게: 서버가 처음부터 그 모양으로 그리도록 쿠키에 둔다 */
export const UI_DEVICE_COOKIE = "ui_device";

const HEX = /^#[0-9a-f]{6}$/i;
const pick = <T extends string>(v: unknown, ok: Record<T, unknown>, d: T): T => (typeof v === "string" && v in ok ? (v as T) : d);

export function normUi(v: unknown, d: UiPrefs = DEFAULT_UI): UiPrefs {
  const o = (v && typeof v === "object" ? v : {}) as Record<string, unknown>;
  return { theme: pick(o.theme, THEMES, d.theme), font: pick(o.font, FONTS, d.font), density: pick(o.density, DENSITIES, d.density) };
}

export function normLook(v: unknown): AppLook {
  const o = (v && typeof v === "object" ? v : {}) as Record<string, unknown>;
  const str = (x: unknown, d: string, max: number) => (typeof x === "string" && x.trim() ? x.trim().slice(0, max) : d);
  const hex = (x: unknown, d: string) => (typeof x === "string" && HEX.test(x.trim()) ? x.trim().toLowerCase() : d);
  return {
    name: str(o.name, DEFAULT_LOOK.name, 40),
    shortName: str(o.shortName, DEFAULT_LOOK.shortName, 12),
    themeColor: hex(o.themeColor, DEFAULT_LOOK.themeColor),
    bgColor: hex(o.bgColor, DEFAULT_LOOK.bgColor),
    accent: pick(o.accent, ACCENTS, DEFAULT_LOOK.accent),
    defaults: normUi(o.defaults),
    lock: normLock(o.lock),
    install: normInstall(o.install),
    menu: normMenuRules(o.menu),
    panels: normPanels(o.panels),
    live: normLive(o.live),
  };
}

/** 색 대비(WCAG). 강조색 고르기·시험에 쓴다 */
export function contrast(a: string, b: string) {
  const lum = (h: string) => {
    const c = [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16) / 255).map((x) => (x <= 0.03928 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4));
    return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
  };
  const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p);
  return (x + 0.05) / (y + 0.05);
}

/** <html> 에 붙일 강조색 변수 */
export function accentVars(a: Accent): Record<string, string> {
  const c = ACCENTS[a];
  return { "--acc-l": c.light, "--acc-soft-l": c.lightSoft, "--acc-d": c.dark, "--acc-soft-d": c.darkSoft };
}

/** 무엇이 바뀌었는지 한 줄로(이력·알림) */
export function lookDiff(a: AppLook, b: AppLook): string {
  const out: string[] = [];
  if (a.name !== b.name) out.push(`앱 이름 '${b.name}'`);
  if (a.shortName !== b.shortName) out.push(`짧은 이름 '${b.shortName}'`);
  if (a.themeColor !== b.themeColor) out.push(`상태줄 색 ${b.themeColor}`);
  if (a.bgColor !== b.bgColor) out.push(`시작 화면 바탕 ${b.bgColor}`);
  if (a.accent !== b.accent) out.push(`강조색 ${ACCENTS[b.accent].label}`);
  if (a.defaults.theme !== b.defaults.theme) out.push(`직원 처음 밝기 ${THEMES[b.defaults.theme]}`);
  if (a.defaults.font !== b.defaults.font) out.push(`직원 처음 글자 ${FONTS[b.defaults.font].label}`);
  if (a.defaults.density !== b.defaults.density) out.push(`직원 처음 촘촘함 ${DENSITIES[b.defaults.density]}`);
  const la = a.lock, lb = b.lock;
  if (la.pcMin !== lb.pcMin) out.push(`PC 잠금 ${lockLabel(lb.pcMin)}`);
  if (la.mobileMin !== lb.mobileMin) out.push(`태블릿 잠금 ${lockLabel(lb.mobileMin)}`);
  if (la.phoneMin !== lb.phoneMin) out.push(`휴대폰 잠금 ${lockLabel(lb.phoneMin)}`);
  if (la.sharedMin !== lb.sharedMin) out.push(`공용 기기 로그아웃 ${lockLabel(lb.sharedMin)}`);
  if (la.method !== lb.method) out.push(`푸는 방법 ${UNLOCK_METHODS[lb.method]}`);
  if (la.hide !== lb.hide) out.push(lb.hide ? "잠긴 동안 알림 내용 숨김" : "잠긴 동안 알림 내용 보임");
  if (la.sessionHours !== lb.sessionHours) out.push(`로그인 유지 ${lb.sessionHours}시간`);
  if (la.phoneDays !== lb.phoneDays) out.push(`휴대폰 로그인 유지 ${phoneDaysLabel(lb.phoneDays)}`);
  if (la.text !== lb.text) out.push(`잠금 화면 문구 '${lb.text}'`);
  if (la.weather !== lb.weather) out.push(lb.weather ? "잠금 화면 날씨 보임" : "잠금 화면 날씨 숨김");
  if (la.source !== lb.source) out.push(`날씨 받는 곳 ${WEATHER_SOURCES[lb.source]}`);
  if (la.place !== lb.place) out.push(`날씨 지역 ${lb.place || "접속 IP 위치"}`);
  const ia = a.install, ib = b.install;
  if (ia.display !== ib.display) out.push(`설치한 앱 보이는 방식 ${DISPLAYS[ib.display]}`);
  if (ia.start !== ib.start) out.push(`시작 화면 ${START_PAGES[ib.start]}`);
  if (ia.hint !== ib.hint) out.push(ib.hint ? "설치 안내 보임" : "설치 안내 숨김");
  if (ia.hintDays !== ib.hintDays) out.push(`설치 안내 닫으면 ${ib.hintDays}일 뒤 다시`);
  if (ia.askPush !== ib.askPush) out.push(ib.askPush ? "알림 허용 묻기" : "알림 허용 안 묻기");
  if (ia.horn !== ib.horn) out.push(ib.horn ? "클랙슨 처음 켬" : "클랙슨 처음 끔");
  if (a.menu.order !== b.menu.order) out.push(`☆ 메뉴 처음 차례 ${MENU_ORDERS[b.menu.order]}`);
  if (a.menu.halfDays !== b.menu.halfDays) out.push(`☆ 메뉴 요즘 점수 ${halfLabel(b.menu.halfDays)}`);
  const pa = a.panels, pb = b.panels;
  const added = pb.closed.filter((k) => !pa.closed.includes(k)), gone = pa.closed.filter((k) => !pb.closed.includes(k));
  if (added.length) out.push(`처음 접을 패널 더함 ${added.join("·")}`);
  if (gone.length) out.push(`처음 접을 패널 뺌 ${gone.join("·")}`);
  if (pa.diagAfterWork !== pb.diagAfterWork) out.push(pb.diagAfterWork ? "작업 시작 뒤 손상 진단 접음" : "작업 시작 뒤에도 손상 진단 펼침");
  if (a.live.on !== b.live.on) out.push(b.live.on ? "실시간 반영 켬" : "실시간 반영 끔");
  if (a.live.backupSec !== b.live.backupSec) out.push(`예비 확인 ${liveBackupLabel(b.live.backupSec)}마다`);
  return out.join(", ");
}

/** 이 기기 쿠키 값 읽기(없거나 깨졌으면 null) */
export function parseDeviceUi(raw: string | undefined | null): UiPrefs | null {
  if (!raw) return null;
  try {
    return normUi(JSON.parse(decodeURIComponent(raw)));
  } catch {
    return null;
  }
}

export const deviceUiCookie = (u: UiPrefs) => encodeURIComponent(JSON.stringify(u));

/** 이 화면에 쓸 모양: 이 기기만 다르게 > 내 설정 > 회사 처음 값 */
export function effectiveUi(look: AppLook, mine: UiPrefs | null, device: UiPrefs | null): UiPrefs & { from: "device" | "account" | "company" } {
  if (device) return { ...device, from: "device" };
  if (mine) return { ...mine, from: "account" };
  return { ...look.defaults, from: "company" };
}

/** <html> 에 붙이는 속성(기기 따라·보통·자동은 붙이지 않음 = 지금 모양 그대로) */
export function htmlAttrs(u: UiPrefs, accent: Accent) {
  return {
    "data-theme": u.theme === "system" ? undefined : u.theme,
    "data-font": u.font === "md" ? undefined : u.font,
    "data-density": u.density === "auto" ? undefined : u.density,
    style: accent === "blue" ? undefined : accentVars(accent),
  };
}
