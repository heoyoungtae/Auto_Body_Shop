// 상품화 앱 결과보고서 '교환/판금' 부위 체크(대표 2026-12-14, 테크베이 요청). 화면·서버 둘 다 쓴다(DB 없음).
// 상품화 앱 화면 코드에서 확인(2026-12-14): 결과보고서 저장 몸통 result_accident_repairs: [{part, repair}],
// repair = exchange(교환, X)·weld(판금, W), 부위 하나에 하나. 그림 부위는 아래 15곳. '판금/도색' 묶음이 있는 주문에만 보인다.
// 대표 기준(2026-12-14): 교환한 판 = X(범퍼 교체 포함), 판금한 판 = W, 도장만·탈부착만은 체크 안 함.
// 처음 값은 진단 줄의 작업 체크(works)에서 채우고, 작업자는 실제와 다를 때만 눌러 고친다.
import { worksOf } from "./works";

export const ACC_REPAIRS = ["exchange", "weld"] as const;
export type AccRepair = (typeof ACC_REPAIRS)[number];
export type AccMark = { part: string; repair: AccRepair };

/** 상품화 앱 부위 → 우리 차 그림 부위(운전석 = 왼쪽 l_, 조수석 = 오른쪽 r_). 화면 이름은 표준 이름(본넷·휀다 → 후드·펜더, 대표 2026-12-17) */
export const ACC_PARTS: { sp: string; ours: string; label: string }[] = [
  { sp: "bumper_front", ours: "f_bumper", label: "앞범퍼" },
  { sp: "hood", ours: "hood", label: "후드" },
  { sp: "roof_panel", ours: "roof", label: "지붕" },
  { sp: "trunk_lid", ours: "trunk", label: "트렁크·테일게이트" },
  { sp: "bumper_rear", ours: "r_bumper", label: "뒷범퍼" },
  { sp: "fender_front_driver", ours: "l_f_fender", label: "운전석 앞펜더" },
  { sp: "door_front_driver", ours: "l_f_door", label: "운전석 앞도어" },
  { sp: "door_rear_driver", ours: "l_r_door", label: "운전석 뒷도어" },
  { sp: "fender_rear_driver", ours: "l_quarter", label: "운전석 뒤펜더" },
  { sp: "side_sil_panel_driver", ours: "l_sill", label: "운전석 사이드실" },
  { sp: "fender_front_passenger", ours: "r_f_fender", label: "조수석 앞펜더" },
  { sp: "door_front_passenger", ours: "r_f_door", label: "조수석 앞도어" },
  { sp: "door_rear_passenger", ours: "r_r_door", label: "조수석 뒷도어" },
  { sp: "fender_rear_passenger", ours: "r_quarter", label: "조수석 뒤펜더" },
  { sp: "side_sil_panel_passenger", ours: "r_sill", label: "조수석 사이드실" },
];
export const ACC_LABEL: Record<AccRepair, string> = { exchange: "교환", weld: "판금" };
export const ACC_SIGN: Record<AccRepair, string> = { exchange: "X", weld: "W" };
export const ACC_COLOR: Record<AccRepair, string> = { exchange: "#e5484d", weld: "#f5a524" };
const BY_OURS = new Map(ACC_PARTS.map((p) => [p.ours, p]));
const BY_SP = new Map(ACC_PARTS.map((p) => [p.sp, p]));
export const accLabel = (sp: string) => BY_SP.get(sp)?.label ?? sp;
export const accOurs = (sp: string) => BY_SP.get(sp)?.ours ?? null;

/** 자동 체크 기준(설정 › 작업장 태블릿 '교환/판금'). 처음 값 = 대표 2026-12-14 기준 */
export type AccRule = { on: boolean; exchange: boolean; weld: boolean; smallParts: boolean };
export const DEFAULT_ACC_RULE: AccRule = { on: true, exchange: true, weld: true, smallParts: false };

type Dmg = { part: string; subPart?: string | null; method: string; works?: string[] | null; paintScope?: string | null; withDetach?: boolean | null; /** 교환 줄이 모두 작은 부품(가니쉬·캐치 등) 줄 → 판 교환 아님(대표 2026-12-14) */ replaceSmallOnly?: boolean };
/**
 * 진단 줄 → 처음 체크. 교환이 있으면 X(판금보다 먼저), 판금이 있으면 W. 도장만·탈부착만·수리 안 함·외주는 없음.
 * 세부 부위(미러 커버·그릴·몰딩 등 작은 부품)는 판 전체가 아니라 빼는 것이 처음 값(설정에서 넣을 수 있음).
 * 판 진단에 붙은 교환이 작은 부품 교환 줄뿐이면(예: 뒷도어 가니쉬 교환) X가 아니다 → 판금 있으면 W(대표 2026-12-14 180두8049).
 */
export function accSuggest(damages: readonly Dmg[], rule: AccRule = DEFAULT_ACC_RULE): AccMark[] {
  if (!rule.on) return [];
  const got = new Map<string, AccRepair>();
  for (const d of damages) {
    const p = BY_OURS.get(d.part);
    if (!p || d.method === "none" || d.method === "outsource") continue;
    if (d.subPart && !rule.smallParts) continue;
    const ws = worksOf(d);
    const r: AccRepair | null = rule.exchange && ws.includes("replace") && !(d.replaceSmallOnly && !rule.smallParts) ? "exchange" : rule.weld && ws.includes("sheet") ? "weld" : null;
    if (!r) continue;
    if (got.get(p.sp) !== "exchange") got.set(p.sp, r);
  }
  return ACC_PARTS.filter((p) => got.has(p.sp)).map((p) => ({ part: p.sp, repair: got.get(p.sp)! }));
}

/** 상품화 앱 값 → 우리 모양(모르는 부위·값은 그대로 둔다: 그쪽에서 새 부위를 더해도 지우지 않게) */
export function accFromSp(raw: unknown): AccMark[] {
  return (Array.isArray(raw) ? raw : []).flatMap((x) => {
    const o = x as Record<string, unknown>;
    return typeof o?.part === "string" && (o.repair === "exchange" || o.repair === "weld") ? [{ part: o.part, repair: o.repair }] : [];
  });
}

/** 한 부위 누름: 같은 것을 다시 고르면 뺀다(상품화 앱과 같음) */
export function accToggle(list: readonly AccMark[], part: string, repair: AccRepair | null): AccMark[] {
  const rest = list.filter((m) => m.part !== part);
  const cur = list.find((m) => m.part === part)?.repair ?? null;
  return repair && repair !== cur ? [...rest, { part, repair }] : rest;
}

export const accSame = (a: readonly AccMark[], b: readonly AccMark[]) => a.length === b.length && a.every((m) => b.some((n) => n.part === m.part && n.repair === m.repair));

/**
 * 창에 보일 값: 저장한 우리 값 → 없으면 진단에서 채운 값. 상품화 앱 값은 보이는 값으로 쓰지 않고 다른 곳만 알린다
 * (대표 2026-12-14 "우리 앱에 맞추는 게 맞다, 잘못되어 있으면 확인하고 수정할 수 있게 경고")
 */
export function accStart(saved: readonly AccMark[] | null, sp: readonly AccMark[], suggested: readonly AccMark[]): { list: AccMark[]; from: "saved" | "suggest" | "none" } {
  if (saved) return { list: [...saved], from: "saved" };
  if (suggested.length || sp.length) return { list: [...suggested], from: "suggest" };
  return { list: [], from: "none" };
}

/** 우리 값과 상품화 앱 값이 다른 부위(15곳만): ours/theirs 가 null 이면 그쪽은 체크 없음 */
export type AccDiff = { part: string; ours: AccRepair | null; theirs: AccRepair | null };
export function accDiff(ours: readonly AccMark[], theirs: readonly AccMark[]): AccDiff[] {
  const a = new Map(ours.map((m) => [m.part, m.repair]));
  const b = new Map(theirs.map((m) => [m.part, m.repair]));
  return ACC_PARTS.flatMap((p) => ((a.get(p.sp) ?? null) !== (b.get(p.sp) ?? null) ? [{ part: p.sp, ours: a.get(p.sp) ?? null, theirs: b.get(p.sp) ?? null }] : []));
}
/** 다른 곳 한 줄: '운전석 뒷도어(상품화 W · 우리 없음)' */
export const accDiffText = (d: readonly AccDiff[]) => d.map((x) => `${accLabel(x.part)}(상품화 ${x.theirs ? ACC_SIGN[x.theirs] : "없음"} · 우리 ${x.ours ? ACC_SIGN[x.ours] : "없음"})`).join(", ");
