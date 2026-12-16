// 작업장 태블릿(대표 2026-12-10 "제안대로 만들고 우리 앱 설정에서 기본 끄기"). 계산만 하는 부분(화면·서버가 같이 씀).
// 태블릿은 작업장 계정 하나로 늘 로그인해 두고, 작업자는 이름 줄에서 자기 이름만 골라 칸을 누른다.
// 칸 = 차마다 파츠×작업. 누를 때마다 대기 → 시작(작업마다 미리 정한 기본 구역이 골라진 장소 창) → 끝. 작업 중 칸을 길게 누르면 대기로 되돌림.
// 모든 기준(켜기·이름 풀림 시간·PIN·기본 구역·관제/상품화 보내기)은 설정 › 작업장 태블릿에서 고친다(처음엔 모두 끔).
import type { JamLevel } from "./board-jam";
import type { FaceLevel, VerifyMode } from "@/modules/auth/face-rules";
import { normPlate, PLATE_DEFAULTS, type PlateCfg } from "./plate-rules";
import { DEFAULT_ACC_RULE, type AccRule } from "./accident-repairs";

export type SendMode = "off" | "pilot" | "all";
export const SEND_MODE_LABEL: Record<SendMode, string> = { off: "끔(관제는 지금처럼 읽기만)", pilot: "시범(고른 작업자만)", all: "모든 작업자" };

/** 남이 시작한 작업 중 칸을 이어 받아 끝내기(대표 2026-12-11 "설정에서 정하게"): 끔 · 공장장·대표만 · 모든 작업자 */
export type TakeoverMode = "off" | "boss" | "all";
export const TAKEOVER_LABEL: Record<TakeoverMode, string> = { off: "끔(시작한 사람만 끝냄)", boss: "공장장·대표만", all: "모든 작업자" };

export type TabletCfg = {
  /** 작업장 태블릿 화면 켜기(처음 끔) */
  on: boolean;
  /** 휴대폰 '내 작업'(/work/mine): 작업자가 자기 휴대폰 로그인으로 자기 이름으로 칸·결과보고서를 누름(대표 2026-12-10, 처음 끔). 태블릿을 켰을 때만 */
  phone: boolean;
  /** 출근해야 칸을 누름(대표 2026-12-10 "출근 상태여야 작업공정이 활성화"). 처음 켬 */
  clockFirst: boolean;
  /** 태블릿으로 쓰는 계정(이 계정으로 로그인한 기기에서 작업자 이름을 골라 대신 누름). 비우면 대표·공장장 계정만 */
  accounts: string[];
  /** 이름 고른 뒤 본인 확인(대표 2026-12-11): 안 함 · PIN(잠금 화면 PIN) · 얼굴(동의·등록한 사람만, 나머지는 PIN). 처음 안 함 */
  verify: VerifyMode;
  /** 얼굴 맞춤 기준(처음 보통) */
  faceLevel: FaceLevel;
  /** 얼굴이 몇 번 안 맞으면 PIN 으로 넘어가나(처음 2번) */
  faceFails: number;
  /** 카메라 늘 켜 두기(이름 누르기 전부터 켜 둬 0.5초쯤 빨라짐, 처음 끔). 화면은 어디에도 저장하지 않음 */
  faceCamOn: boolean;
  /** 손 안 대면 이름이 풀리는 분(처음 3분) */
  idleMin: number;
  /** 태블릿은 전체 화면이 기본(대표 2026-12-10). 끄면 주소창이 보이는 보통 화면 */
  fullscreen: boolean;
  /** 작업마다 '어디서 하나요?' 창에서 미리 골라 둘 구역(작업 → 작업장 id, 대표 2026-12-10) */
  zones: Record<string, string>;
  /** 관제로 시작·끝·대기 보내기(대표 2026-12-10 결정, 처음 끔) */
  rscSend: SendMode;
  /** 시범 작업자(rscSend=pilot 일 때) */
  pilot: string[];
  /** 상품화 앱으로 결과보고서 보내기(처음 끔) */
  spSend: boolean;
  /** 발주서를 보내면 그 부품의 부품 칸을 저절로 시작(대표 2026-12-10 "발주서 보내면 시작"). 태블릿을 켰을 때만 */
  partsOnSend: boolean;
  /** 보내기가 연달아 몇 번 실패하면 그 작업자 보내기를 멈추나(처음 2번) */
  failStop: number;
  /** 이어 받아 끝내기: 누가 남이 시작한 칸을 끝낼 수 있나(처음 공장장·대표만) */
  takeover: TakeoverMode;
  /** 길게 눌러 되돌리기(끝→작업 중, 작업 중→대기)를 관제에 어느 계정으로 보내나(대표 2026-12-14 "관리자 계정으로 관제 전송, 우리 앱엔 작업자 기록", "설정에 두라"). company = 회사 관제 계정, self = 누른 사람 관제 계정 */
  undoBy: "company" | "self";
  /** 작업자가 자기 칸을 길게 눌러 이전 단계로 되돌리기 허용(대표 2026-12-14 "허용 여부 설정에"). 공장장·대표는 늘 됨 */
  undoWorker: boolean;
  /** 결과보고서·수리 사진에서 사진을 뺄 수 있는 사람(대표 2026-12-11, 여러 개 고름). 상품화 앱에서 받은 사진도 같음 */
  mediaDrop: MediaDropWho[];
  /** 결과보고서 창(작업 보드·태블릿·휴대폰)에서 '상품화 완료'를 누를 수 있는 역할(대표 2026-12-11 처음 공장장·대표, 12-12 '+'로 역할 더하기). 비우고 직원도 없으면 단추 없음(상품화 앱에서 직접) */
  spComplete: SpCompleteWho[];
  /** 역할과 상관없이 '+'로 더한 직원(대표 2026-12-12 "상품화 완료 권한을 추가 지정") */
  spCompleteUsers: string[];
  /** 결과 고른 뒤에만 사진·동영상·특이사항(대표 2026-12-13 "결과없이 사진/동영상, 특이사항 입력 불가", 상품화 앱과 같음). 테크베이 차만, 처음 켬. 결과 바꾸기는 자유, 단 사진·동영상이 있는 항목은 결과를 비우지 못함(대표 2026-12-16) */
  needResult: boolean;
  /** 다른 차 사진 찾기(번호판 판독, 대표 2026-12-13). 처음 켬 */
  plate: PlateCfg;
  /** 결과보고서 교환/판금 자동 체크 기준(대표 2026-12-14: 교환 X·판금 W·도장만 없음) */
  acc: AccRule;
  /** 상품화 완료 조건(대표 2026-12-15 "상품화 앱과 똑같이"): 결과 안 고른 항목·사진 없는 작업완료 항목을 막을지, 거절 알림 받을 역할 */
  spGate: SpGate;
};

/** block = 단추 끔+경고, warn = 알림만, off = 안 봄 */
export type GateMode = "block" | "warn" | "off";
export const GATE_LABEL: Record<GateMode, string> = { block: "막음(단추 끔)", warn: "알림만", off: "안 봄" };
export type SpGate = { none: GateMode; noMedia: GateMode; rejectTo: SpCompleteWho[] };
export const SP_GATE_DEFAULTS: SpGate = { none: "block", noMedia: "block", rejectTo: ["plant_manager"] };
const gate = (v: unknown, def: GateMode): GateMode => (v === "block" || v === "warn" || v === "off" ? v : def);
export function normSpGate(raw: unknown): SpGate {
  const d = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  return {
    none: gate(d.none, SP_GATE_DEFAULTS.none),
    noMedia: gate(d.noMedia, SP_GATE_DEFAULTS.noMedia),
    rejectTo: Array.isArray(d.rejectTo) ? SP_COMPLETE_WHO.filter((k) => (d.rejectTo as unknown[]).includes(k)) : SP_GATE_DEFAULTS.rejectTo,
  };
}

/** 상품화 완료를 누를 수 있게 고를 수 있는 역할(사람 역할 전부). 앞 둘(공장장·대표)은 설정에 늘 보이고, 나머지는 '+'로 더한다 */
export const SP_COMPLETE_WHO = ["plant_manager", "owner", "quality", "technician", "advisor", "safety", "accounting"] as const;
export type SpCompleteWho = (typeof SP_COMPLETE_WHO)[number];
export const SP_COMPLETE_LABEL: Record<SpCompleteWho, string> = { plant_manager: "공장장", owner: "대표", quality: "품질 담당", technician: "기술자", advisor: "상담원", safety: "안전환경 담당", accounting: "회계 담당" };
/** 설정에 늘 보이는 기본 칸(나머지 역할·직원은 '+') */
export const SP_COMPLETE_BASE: readonly SpCompleteWho[] = ["plant_manager", "owner"];
/** 이 사람이 상품화 완료를 누를 수 있나(체크한 역할을 가졌거나, '+'로 더한 직원) */
export const mayCompleteSp = (cfg: { spComplete: readonly SpCompleteWho[]; spCompleteUsers?: readonly string[] }, person: { id: string; roles: readonly string[] }) =>
  cfg.spComplete.some((r) => person.roles.includes(r)) || (cfg.spCompleteUsers ?? []).includes(person.id);

/** own = 그 사진을 올린 작업자 · plant_manager = 공장장 · owner = 대표 · all = 모든 작업자 */
export const MEDIA_DROP_WHO = ["own", "plant_manager", "owner", "all"] as const;
export type MediaDropWho = (typeof MEDIA_DROP_WHO)[number];
export const MEDIA_DROP_LABEL: Record<MediaDropWho, string> = { own: "등록한 작업자", plant_manager: "공장장", owner: "대표", all: "모든 작업자" };

/** 이 사람이 이 사진을 뺄 수 있나. 상품화 앱에서 받은 사진(src sp)은 '등록한 작업자'가 없으니 공장장·대표·모든 작업자로만 */
export function mayDropMedia(who: readonly MediaDropWho[], person: { id: string; roles: readonly string[] }, m: { by?: string; src?: string }): boolean {
  if (who.includes("all")) return true;
  if (who.includes("own") && m.src !== "sp" && !!m.by && m.by === person.id) return true;
  return (who.includes("plant_manager") && person.roles.includes("plant_manager")) || (who.includes("owner") && person.roles.includes("owner"));
}

export const TABLET_DEFAULTS: TabletCfg = {
  on: false,
  phone: false,
  clockFirst: true,
  accounts: [],
  verify: "none",
  faceLevel: "normal",
  faceFails: 2,
  faceCamOn: false,
  idleMin: 3,
  fullscreen: true,
  zones: {},
  rscSend: "off",
  pilot: [],
  spSend: false,
  partsOnSend: true,
  failStop: 2,
  takeover: "boss",
  undoBy: "company",
  undoWorker: true,
  mediaDrop: ["own", "plant_manager", "owner"],
  spComplete: ["plant_manager", "owner"],
  spCompleteUsers: [],
  needResult: true,
  plate: { ...PLATE_DEFAULTS },
  acc: { ...DEFAULT_ACC_RULE },
  spGate: { ...SP_GATE_DEFAULTS },
};

const num = (v: unknown, def: number, min: number, max: number) => (typeof v === "number" && Number.isFinite(v) ? Math.max(min, Math.min(max, Math.round(v))) : def);
const ids = (v: unknown) => (Array.isArray(v) ? [...new Set(v.filter((x): x is string => typeof x === "string" && /^[0-9a-f-]{36}$/i.test(x)))] : []);

export function normTablet(raw: unknown): TabletCfg {
  const d = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const zones: Record<string, string> = {};
  for (const [k, v] of Object.entries((d.zones ?? {}) as Record<string, unknown>)) if (typeof v === "string" && /^[0-9a-f-]{36}$/i.test(v)) zones[k.slice(0, 30)] = v;
  return {
    on: d.on === true,
    phone: d.phone === true,
    clockFirst: d.clockFirst !== false,
    accounts: ids(d.accounts),
    // 예전 값 '이름 고른 뒤 PIN 묻기'(pinAsk) 켜짐 = PIN
    verify: d.verify === "none" || d.verify === "pin" || d.verify === "face" ? d.verify : d.pinAsk === true ? "pin" : "none",
    faceLevel: d.faceLevel === "loose" || d.faceLevel === "strict" ? d.faceLevel : "normal",
    faceFails: num(d.faceFails, TABLET_DEFAULTS.faceFails, 1, 5),
    faceCamOn: d.faceCamOn === true,
    idleMin: num(d.idleMin, TABLET_DEFAULTS.idleMin, 1, 60),
    fullscreen: d.fullscreen !== false,
    zones,
    rscSend: d.rscSend === "pilot" || d.rscSend === "all" ? d.rscSend : "off",
    pilot: ids(d.pilot),
    spSend: d.spSend === true,
    partsOnSend: d.partsOnSend !== false,
    failStop: num(d.failStop, TABLET_DEFAULTS.failStop, 1, 10),
    takeover: d.takeover === "off" || d.takeover === "all" ? d.takeover : "boss",
    undoBy: d.undoBy === "self" ? "self" : "company",
    undoWorker: d.undoWorker !== false,
    mediaDrop: Array.isArray(d.mediaDrop) ? MEDIA_DROP_WHO.filter((k) => (d.mediaDrop as unknown[]).includes(k)) : TABLET_DEFAULTS.mediaDrop,
    spComplete: Array.isArray(d.spComplete) ? SP_COMPLETE_WHO.filter((k) => (d.spComplete as unknown[]).includes(k)) : TABLET_DEFAULTS.spComplete,
    spCompleteUsers: ids(d.spCompleteUsers),
    needResult: d.needResult !== false,
    plate: normPlate(d.plate),
    acc: normAcc(d.acc),
    spGate: normSpGate(d.spGate),
  };
}

/** 이 작업자의 누름을 관제로 보내나 */
export const rscSendsFor = (cfg: Pick<TabletCfg, "rscSend" | "pilot">, userId: string) => cfg.rscSend === "all" || (cfg.rscSend === "pilot" && cfg.pilot.includes(userId));

// ── 칸 ─────────────────────────────────────────────

export type TabletCellState = "done" | "now" | "wait";
type CellLike = { startedAt: Date | string | null; endedAt: Date | string | null };
export const cellState = (c: CellLike): TabletCellState => (c.endedAt ? "done" : c.startedAt ? "now" : "wait");

/** 이 작업자가 남이 시작한 칸을 이어 받아 끝낼 수 있나(boss = 공장장·대표 권한) */
export const mayTakeover = (cfg: Pick<TabletCfg, "takeover">, boss: boolean) => cfg.takeover === "all" || (cfg.takeover === "boss" && boss);

/** 대신 끝냄 허락(대표 2026-12-14): 대표는 설정·역량과 상관없이 늘, 나머지는 설정 '이어 받아 끝내기'. 역량표는 보지 않는다 */
export const mayFinishFor = (cfg: Pick<TabletCfg, "takeover">, roles: readonly string[], boss: boolean) => roles.includes("owner") || mayTakeover(cfg, boss);

/** 출근 안 해도 칸을 누르는 사람: 대표(작업자가 아니라 출퇴근을 찍지 않음, 대표 2026-12-14 대신 끝냄) */
export const clockExempt = (roles: readonly string[]) => roles.includes("owner");


/** 칸을 눌렀을 때 할 일: start(장소 고르기 → 시작) · finish(끝) · takeover(남이 시작한 칸 이어 받아 끝) · none */
export function tapAction(c: CellLike & { assignee: string | null; process?: string }, worker: string, opts: { locked: boolean; boss?: boolean; takeover?: boolean }): "start" | "finish" | "takeover" | "none" {
  if (opts.locked || c.endedAt) return "none";
  // 부품 칸은 누구나 누른다(대표 2026-12-10 "부품은 모두 누를 수 있음"): 발주서를 보내면 시작, 도착하면 아무나 끝
  if (c.process === "parts") return c.startedAt ? "finish" : "start";
  if (c.startedAt) return c.assignee === worker || opts.boss ? "finish" : opts.takeover ? "takeover" : "none";
  if (c.assignee && c.assignee !== worker && !opts.boss) return "none";
  return "start";
}

/** 길게 눌러 대기로 되돌릴 수 있나(시작했고 안 끝난 내 칸) */
/** 대기로 되돌릴 수 있나: 작업 중 칸(본인·공장장, 부품 칸은 누구나). 부품 칸은 끝(도착)도 대기로 되돌려 도착을 취소한다(대표 2026-12-10) */
/** 끝난 칸(부품 아님)은 끝낸 작업자 본인·공장장이 끝 되돌리기(작업 중으로, 대표 2026-12-13 "끝낸 작업자도"). 테크베이 차도 됨: 관제에 '완료 취소'를 먼저 보냄(대표 2026-12-14) */
export const canUnstart = (c: CellLike & { assignee: string | null; process?: string; endedBy?: string | null }, worker: string, boss = false, _rsc = false) =>
  c.process === "parts"
    ? !!c.startedAt || !!c.endedAt
    : c.endedAt
      ? (c.endedBy ?? c.assignee) === worker || boss
      : !!c.startedAt && (c.assignee === worker || boss);

/** 부품 칸은 장소를 고르지 않는다(끝 = 부품 도착 기록, 대표 2026-12-10) */
export const needsPlace = (process: string) => process !== "parts";

/** 걸린 시간(분) → "1:12" */
export function clockText(min: number): string {
  const m = Math.max(0, Math.floor(min));
  return `${Math.floor(m / 60)}:${String(m % 60).padStart(2, "0")}`;
}

/** 태블릿 위 시계: '12-11(금) 오후 02:44:05'(대표 2026-12-11 "날짜(요일) 오전 00:00:00", 서울 시각) */
export function wallClock(at: Date): string {
  const k = new Date(at.getTime() + 9 * 3600_000);
  const p = (n: number) => String(n).padStart(2, "0");
  const h = k.getUTCHours();
  const h12 = h % 12 === 0 ? 12 : h % 12;
  return `${p(k.getUTCMonth() + 1)}-${p(k.getUTCDate())}(${"일월화수목금토"[k.getUTCDay()]}) ${h < 12 ? "오전" : "오후"} ${p(h12)}:${p(k.getUTCMinutes())}:${p(k.getUTCSeconds())}`;
}

// ── 정체 단계 기호(대표 2026-12-10 "원활은 스마일 입모양, 주의는 일자, 지체는 뒤집힌 모양") ──
export const MOUTH_PATH: Record<JamLevel, string> = { ok: "M2 3 Q9 12 16 3", warn: "M2 6 L16 6", jam: "M2 9 Q9 0 16 9" };

// ── 위 현황 줄(대표 2026-12-10 "범례 줄 지우고 그 줄에 현황") ──
export type TabletCount = { now: number; wait: number; canStart: number; done: number; mineNow: number; mineDone: number; mineToday: number };

export function tabletCounts(
  cells: { process: string; assignee: string | null; startedAt: Date | null; endedAt: Date | null; endedBy?: string | null; locked?: boolean }[],
  worker: string | null,
  todayStart: Date,
): TabletCount {
  const out: TabletCount = { now: 0, wait: 0, canStart: 0, done: 0, mineNow: 0, mineDone: 0, mineToday: 0 };
  for (const c of cells) {
    const st = cellState(c);
    if (st === "now") out.now++;
    else if (st === "wait") out.wait++;
    else out.done++;
    if (!worker) continue;
    if (st === "wait" && !c.locked && (c.process === "parts" || !c.assignee || c.assignee === worker)) out.canStart++;
    if (st === "now" && c.assignee === worker) out.mineNow++;
    if (st === "done" && (c.endedBy ?? c.assignee) === worker) {
      out.mineDone++;
      if (c.endedAt && new Date(c.endedAt) >= todayStart) out.mineToday++;
    }
  }
  return out;
}

// 휴대폰 차 줄 차종(대표 2026-12-10 "차종(제조사/연식 제외)"): 앞의 제조사 이름·연식(2017, 17년식, (2018))을 뗀다
const MAKERS = ["현대", "기아", "제네시스", "쉐보레", "르노삼성", "르노코리아", "르노", "쌍용", "KG모빌리티", "KGM", "한국GM", "대우", "BMW", "벤츠", "메르세데스-벤츠", "아우디", "폭스바겐", "볼보", "토요타", "도요타", "렉서스", "혼다", "닛산", "포드", "테슬라", "미니", "포르쉐", "지프", "랜드로버", "푸조", "링컨", "캐딜락"];
export function shortModel(model: string): string {
  let m = model.trim();
  for (const k of MAKERS) if (m.startsWith(k + " ") || m.startsWith(k + "_")) { m = m.slice(k.length).trim(); break; }
  m = m.replace(/\(?\s*(19|20)\d{2}\s*(년식|년)?\s*\)?/g, " ").replace(/\b\d{2}\s*년식/g, " ").replace(/\s+/g, " ").trim();
  return m || model.trim();
}

/** 교환/판금 자동 체크 기준(없거나 모르는 값은 처음 값) */
export function normAcc(raw: unknown): AccRule {
  const a = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  return { on: a.on !== false, exchange: a.exchange !== false, weld: a.weld !== false, smallParts: a.smallParts === true };
}
