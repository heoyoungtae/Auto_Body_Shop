// 패널 접기(대표 2026-12-06 "모든 패널에 접기 토글", '진행하라').
// - 모든 패널(Card) 제목 줄 오른쪽 끝 ▾ 아이콘으로 접고 편다. 패널 이름 = 도움말 패널 id(제목 글자가 바뀌어도 같다).
// - 회사 처음 값(설정 › 앱 설정, 대표): 처음부터 접어 둘 패널 목록 + '작업이 시작되면 손상 진단 접기'.
// - 내가 접고 편 것(계정별 서버 저장, app_config 'ui.fold:<id>'): 화면 종류 + 패널 이름으로 기억하고, PC 와 휴대폰은 따로.
//   회사 처음 값과 같아지면 지워서 '처음대로'가 된다. 내 설정 › '접은 패널 처음대로'로 모두 지운다.
// - 차례: 내가 접고 편 것 > 화면이 정한 값(단계 화면은 펼침 등) > 회사 처음 값 > 펼침.
// - 경고·할 일이 있는 패널(role=alert·data-attention)은 늘 펼쳐 보이고, 인쇄할 때도 늘 펼친다(화면 _fold.tsx·globals.css).
// 이 파일은 화면(브라우저)에서도 쓰는 값·계산만 둔다. 저장은 panel-fold.ts.

export type FoldDevice = "pc" | "mobile";
export const FOLD_DEVICES: Record<FoldDevice, string> = { pc: "PC", mobile: "휴대폰·태블릿" };
/** 이 기기가 PC 인지 휴대폰인지(서버가 처음부터 맞게 그리도록 쿠키에 적어 둔다) */
export const FOLD_DEVICE_COOKIE = "fold_device";
export const isFoldDevice = (v: unknown): v is FoldDevice => v === "pc" || v === "mobile";

export type PanelRules = {
  /** 처음부터 접어 둘 패널(도움말 패널 id) */
  closed: string[];
  /** 수리 건 화면: 작업이 시작되면(작업 지시서·진행 그림이 생기면) 손상 진단 패널을 접는다 */
  diagAfterWork: boolean;
};
/** 처음 값: 오늘 대표가 정한 것(수리 건 화면의 입고 점검 결과·입고 사진·고객에게 보일 사진, 작업 시작 뒤 손상 진단) */
export const DEFAULT_PANELS: PanelRules = { closed: ["ro.done", "ro.photos", "carbook.photos"], diagAfterWork: true };
export const PANEL_CLOSED_MAX = 300;
const ID = /^[a-zA-Z][\w.-]{0,79}$/;

export function normPanels(v: unknown): PanelRules {
  const o = (v && typeof v === "object" ? v : {}) as Record<string, unknown>;
  const closed = Array.isArray(o.closed) ? [...new Set(o.closed.filter((x): x is string => typeof x === "string" && ID.test(x)))].slice(0, PANEL_CLOSED_MAX) : DEFAULT_PANELS.closed;
  return { closed, diagAfterWork: o.diagAfterWork === undefined ? DEFAULT_PANELS.diagAfterWork : o.diagAfterWork === true || o.diagAfterWork === "1" };
}

/** 1 = 접음, 0 = 폄 */
export type FoldMap = Record<string, 0 | 1>;
export type UserFolds = Record<FoldDevice, FoldMap>;
export const EMPTY_FOLDS: UserFolds = { pc: {}, mobile: {} };
/** 기기마다 기억하는 패널 수(넘으면 오래된 것부터 지움) */
export const FOLD_MAX = 400;
const PREF = /^[^\s|]{1,120}\|[^\s|]{1,90}$/;

function normMap(v: unknown): FoldMap {
  const out: FoldMap = {};
  if (!v || typeof v !== "object") return out;
  const list = Object.entries(v as Record<string, unknown>).filter(([k, x]) => PREF.test(k) && (x === 0 || x === 1));
  for (const [k, x] of list.slice(-FOLD_MAX)) out[k] = x as 0 | 1;
  return out;
}
export function normFolds(v: unknown): UserFolds {
  const o = (v && typeof v === "object" ? v : {}) as Record<string, unknown>;
  return { pc: normMap(o.pc), mobile: normMap(o.mobile) };
}

/** 화면 종류: 번호가 든 주소 조각(수리 건 id·전표 번호 등)은 *로 바꾼다. 수리 건마다 따로가 아니라 수리 건 화면 전체에 적용 */
export function routeKey(path: string): string {
  const segs = path.split("?")[0].split("/").filter(Boolean).map((s) => (/\d/.test(s) || s.length > 24 ? "*" : s));
  return "/" + segs.join("/");
}
export const foldPrefKey = (path: string, key: string) => `${routeKey(path)}|${key}`;

/** 이 패널을 접어 둘까 */
export function isFolded(o: { saved: 0 | 1 | undefined; code?: "open" | "closed"; company: PanelRules; key: string }): boolean {
  if (o.saved !== undefined) return o.saved === 1;
  return foldBase(o);
}
/** 내가 고치지 않았을 때의 값(화면이 정한 값 > 회사 처음 값) */
export function foldBase(o: { code?: "open" | "closed"; company: PanelRules; key: string }): boolean {
  if (o.code) return o.code === "closed";
  return o.company.closed.includes(o.key);
}

/** 기억한 값을 하나 고친다(null = 처음대로) */
export function setFold(cur: UserFolds, device: FoldDevice, pref: string, v: 0 | 1 | null): UserFolds {
  if (!PREF.test(pref)) return cur;
  const map = { ...cur[device] };
  delete map[pref];
  if (v !== null) map[pref] = v;
  return normFolds({ ...cur, [device]: map });
}

export const foldCount = (f: UserFolds) => Object.keys(f.pc).length + Object.keys(f.mobile).length;
