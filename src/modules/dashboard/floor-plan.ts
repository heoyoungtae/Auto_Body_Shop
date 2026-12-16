// 공장 배치도(대표 2026-12-05 "관제시스템의 차량 위치를 참고해 우리 앱의 공장 배치도로 그리고 입고 차량 현황에 활용"):
// 관제 '위치 현황'과 같은 배치(도장룸·조색실·샌딩룸·통행로·사무실·판금 구역·A구역)를 바둑판 칸으로 두고,
// 입고 차량 현황의 '배치도' 보기에서 방마다 차를 놓는다.
// - 테크베이 차: 관제가 파츠마다 적은 위치 그대로(관제가 원본, 우리 앱에서 옮기지 않음). 부위가 두 방에 나뉘면 두 방 모두에 보이고 "＋차체는 ○○"를 붙인다.
// - 우리 차: 손으로 옮긴 자리(작업 시작보다 나중이면) → 지금 하는 공정의 작업장과 이은 구역 → 검사·출고 대기면 '출고 대기' 구역 → '자리 안 정해짐'.
// - 구역마다 바탕색·관제 위치 이름·작업장·우리 차 놓음·오래 머묾 기준·비면 알림을 설정 › 작업장 › 배치도에서 고친다(대표 원칙 "모든 규칙은 설정에서").
// 이 파일은 계산만 한다(저장은 floor-store.ts).
import type { Role } from "@/modules/auth/roles";
import type { SheetRow } from "./shop-sheet";
import { josa } from "@/modules/platform/josa";

export const FLOOR_COLS = 64;
export const FLOOR_ROWS_MAX = 40;

/** 구역 쓰임: 방(차 놓임) · 차 안 놓음(조색실·통행로·사무실) · 출고 대기(우리 차) · 자리 안 정해짐 */
export const ZONE_ROLES = ["room", "none", "ready", "unplaced"] as const;
export type ZoneRole = (typeof ZONE_ROLES)[number];
export const ZONE_ROLE_LABEL: Record<ZoneRole, string> = {
  room: "차 놓는 구역",
  none: "차 안 놓음(사무실·통행로 등)",
  ready: "출고 대기(검사·출고 대기 차)",
  unplaced: "자리 안 정해짐",
};

/** 바탕색(옅게 칠함). 어두운 화면에서도 같은 색을 바탕과 섞어 쓴다 */
export const ZONE_COLORS = {
  paint: { label: "도장", hue: "#e5533d" },
  sand: { label: "샌딩", hue: "#e0a800" },
  panel: { label: "판금", hue: "#3b82f6" },
  wait: { label: "대기", hue: "#8a96a3" },
  ready: { label: "출고", hue: "#009E73" },
  mix: { label: "조색", hue: "#8e6bbf" },
  office: { label: "사무실", hue: "#a07850" },
  other: { label: "다른 회사", hue: "#5b6470" },
  plain: { label: "흰색", hue: "" },
  hatch: { label: "빗금(차 안 놓음)", hue: "" },
} as const;
export type ZoneColor = keyof typeof ZONE_COLORS;
export const isZoneColor = (v: string): v is ZoneColor => v in ZONE_COLORS;

export type Zone = {
  id: string;
  name: string;
  role: ZoneRole;
  /** 바둑판 칸(왼쪽 위 0,0) */
  x: number;
  y: number;
  w: number;
  h: number;
  color: ZoneColor;
  /** 관제 위치 이름(쉼표로 여럿). 띄어쓰기·대소문자는 무시하고 맞춘다 */
  rsc: string;
  /** 이은 작업장: 우리 차가 이 작업장 공정을 하고 있으면 여기 놓는다 */
  workplaceId: string | null;
  /** 우리 차를 손으로 놓을 수 있나(테크베이 차는 관제 위치대로 늘 보임) */
  ours: boolean;
  /** 오래 머묾 ⚠ 기준(분, 0 = 안 봄) */
  stayMin: number;
  /** 비어 있으면 알림 */
  alertEmpty: boolean;
  /** '우리 차 놓음'이 꺼져 있을 때, 관제에서 우리 입고 차가 이 구역에 한 번이라도 머물면 저절로 켬(대표 2026-12-05 원진 판금 구역) */
  autoOurs: boolean;
};

export type FloorAlert = {
  on: boolean;
  roles: Role[];
  from: string;
  to: string;
  /** 살펴보는 간격(분) */
  every: number;
  /** 이 시간(분) 넘게 비어 있으면 알림 */
  emptyMin: number;
};
export const FLOOR_ALERT_ROLES: Role[] = ["owner", "plant_manager", "advisor"];

/** v: 배치 판(2 = 관제에 없는 출고 대기·자리 안 정해짐을 빼고 다른 회사 구역을 '차 안 놓음'으로 둔 판, 2026-12-06) */
export type FloorPlan = { v?: number; rows: number; zones: Zone[]; alert: FloorAlert };
export const PLAN_V = 2;

const z = (id: string, name: string, role: ZoneRole, x: number, y: number, w: number, h: number, color: ZoneColor, more: Partial<Zone> = {}): Zone => ({
  id,
  name,
  role,
  x,
  y,
  w,
  h,
  color,
  rsc: role === "room" ? name : "",
  workplaceId: null,
  ours: role === "room" || role === "ready",
  stayMin: 0,
  alertEmpty: false,
  autoOurs: false,
  ...more,
});

/**
 * 처음 배치(관제 '위치 현황' 화면 모양 그대로, 대표 2026-12-05 캡처 · 2026-12-06 정리).
 * 윗줄 도장룸#1·#2·조색실·샌딩룸#12-1·#12-2(오른쪽은 관제처럼 비움), 가운데 통행로, 아랫줄 사무실·모빌리티 판금 구역·A구역·원진 판금 구역.
 * 대표 2026-12-06: 관제에는 출고 대기·자리 안 정해짐 구역이 없다 → 뺌(자리 없는 우리 차는 배치도 아래·빈 곳 '자리 없음' 줄).
 * 원진·모빌리티 판금 구역은 다른 회사 구역 → 차 안 놓는 '다른 회사' 구역. A구역이 제이모터스 판금 구역.
 */
export const DEFAULT_PLAN: FloorPlan = {
  v: PLAN_V,
  rows: 19,
  zones: [
    z("paint1", "도장룸#1", "room", 0, 0, 10, 8, "paint", { stayMin: 180, alertEmpty: true }),
    z("paint2", "도장룸#2", "room", 10, 0, 10, 8, "paint", { stayMin: 180, alertEmpty: true }),
    z("mix", "조색실", "none", 20, 0, 5, 8, "mix"),
    z("sand1", "샌딩룸#12-1", "room", 25, 0, 10, 8, "sand", { stayMin: 240 }),
    z("sand2", "샌딩룸#12-2", "room", 35, 0, 10, 8, "sand", { stayMin: 240 }),
    z("aisle", "통행로", "none", 0, 8, 64, 2, "hatch"),
    z("office", "사무실", "none", 0, 10, 20, 9, "office"),
    z("mobility", "모빌리티 판금 구역", "none", 20, 10, 12, 9, "other"),
    z("a", "A구역", "room", 32, 10, 20, 9, "panel"),
    z("wonjin", "원진 판금 구역", "none", 52, 10, 12, 9, "other"),
  ],
  alert: { on: true, roles: ["plant_manager"], from: "08:30", to: "18:30", every: 5, emptyMin: 30 },
};

/** 다른 회사 구역 이름(대표 2026-12-06). 예전 판(v 없음) 배치를 옮길 때 한 번만 쓴다 — 그 뒤는 구역 색 '다른 회사'로 고침 */
export const OTHER_CO = ["원진", "모빌리티"];
const isOtherCo = (q: { id: string; name: string }) => q.id === "wonjin" || q.id === "mobility" || OTHER_CO.some((w) => q.name.includes(w));

/**
 * 예전 판(v 없음)으로 저장한 배치를 2판으로: 출고 대기·자리 안 정해짐 구역을 빼고, 원진·모빌리티 판금 구역은 '다른 회사'(차 안 놓음),
 * A구역은 판금 색. 구역 자리·크기·다른 설정은 그대로. 바뀌었으면 changed
 */
export function upgradePlan(p: FloorPlan): { plan: FloorPlan; changed: boolean } {
  if ((p.v ?? 1) >= PLAN_V) return { plan: p, changed: false };
  const zones = p.zones
    .filter((q) => q.role !== "ready" && q.role !== "unplaced")
    .map((q) => {
      if (isOtherCo(q)) return { ...q, role: "none" as const, color: "other" as const, rsc: "", workplaceId: null, ours: false, stayMin: 0, alertEmpty: false, autoOurs: false };
      if (q.id === "a" || q.name === "A구역") return { ...q, color: "panel" as const, ours: true };
      return q;
    });
  return { plan: { ...p, v: PLAN_V, zones }, changed: true };
}

const HM = /^([01]\d|2[0-3]):[0-5]\d$/;
const int = (v: unknown, lo: number, hi: number, d: number) => {
  const n = Math.round(Number(v));
  return Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : d;
};

/** 저장된 값(또는 화면에서 보낸 값)을 고르게 다듬는다. 고칠 수 없는 값이면 Error(문장) */
export function cleanPlan(raw: unknown): FloorPlan {
  const o = (raw ?? {}) as Partial<FloorPlan>;
  const rows = int(o.rows, 4, FLOOR_ROWS_MAX, DEFAULT_PLAN.rows);
  const zs = Array.isArray(o.zones) ? o.zones : DEFAULT_PLAN.zones;
  if (zs.length > 40) throw new Error("구역은 40개까지 둘 수 있습니다");
  const seen = new Set<string>();
  const names = new Set<string>();
  const zones: Zone[] = zs.map((q, i) => {
    const x = (q ?? {}) as Partial<Zone>;
    const name = String(x.name ?? "").trim().slice(0, 30);
    if (!name) throw new Error(`${i + 1}번째 구역 이름을 적어 주세요`);
    if (names.has(name)) throw new Error(`구역 이름 '${name}'${josa(name, "이")} 두 번 있습니다`);
    names.add(name);
    let id = String(x.id ?? "").replace(/[^\w-]/g, "").slice(0, 30) || `z${i + 1}`;
    while (seen.has(id)) id = `${id}x`;
    seen.add(id);
    const role = (ZONE_ROLES as readonly string[]).includes(String(x.role)) ? (x.role as ZoneRole) : "room";
    const w = int(x.w, 1, FLOOR_COLS, 8);
    const h = int(x.h, 1, rows, 4);
    return {
      id,
      name,
      role,
      x: int(x.x, 0, FLOOR_COLS - w, 0),
      y: int(x.y, 0, rows - h, 0),
      w,
      h,
      color: isZoneColor(String(x.color)) ? (x.color as ZoneColor) : "plain",
      rsc: role === "room" ? String(x.rsc ?? "").trim().slice(0, 100) : "",
      workplaceId: role === "room" && x.workplaceId ? String(x.workplaceId) : null,
      ours: role === "none" ? false : role === "unplaced" ? true : !!x.ours,
      stayMin: role === "room" ? int(x.stayMin, 0, 7 * 24 * 60, 0) : 0,
      alertEmpty: role === "room" && !!x.alertEmpty,
      // 저장 때 이 칸이 없던 배치(2026-12-05 전)는 원진 판금 구역만 켬
      autoOurs: role === "room" && !!x.autoOurs,
    };
  });
  const a = (o.alert ?? {}) as Partial<FloorAlert>;
  const from = HM.test(String(a.from)) ? String(a.from) : DEFAULT_PLAN.alert.from;
  const to = HM.test(String(a.to)) ? String(a.to) : DEFAULT_PLAN.alert.to;
  if (from >= to) throw new Error("알림 끝 시각은 시작 시각보다 늦어야 합니다");
  const roles = FLOOR_ALERT_ROLES.filter((r) => (Array.isArray(a.roles) ? a.roles : DEFAULT_PLAN.alert.roles).includes(r));
  const on = a.on === undefined ? DEFAULT_PLAN.alert.on : !!a.on;
  if (on && !roles.length) throw new Error("알림 받을 사람을 한 명 이상 골라 주세요");
  return {
    v: int(o.v, 1, PLAN_V, 1),
    rows,
    zones,
    alert: {
      on,
      roles,
      from,
      to,
      every: int(a.every, 1, 60, DEFAULT_PLAN.alert.every),
      emptyMin: int(a.emptyMin, 5, 24 * 60, DEFAULT_PLAN.alert.emptyMin),
    },
  };
}

/** 받침 따라 은/는 */
export function topic(w: string) {
  const c = w.charCodeAt(w.length - 1);
  if (c >= 0xac00 && c <= 0xd7a3) return `${w}${(c - 0xac00) % 28 ? "은" : "는"}`;
  return `${w}${josa(w, "은")}`;
}

const norm = (s: string) => s.replace(/\s+/g, "").toLowerCase();

/** 관제 위치 이름 → 구역 */
export function zoneOfRsc(plan: FloorPlan, loc: string | null): Zone | null {
  if (!loc) return null;
  const k = norm(loc);
  return (
    plan.zones.find((q) => q.role === "room" && q.rsc.split(",").some((n) => n.trim() && norm(n) === k)) ??
    plan.zones.find((q) => q.role === "room" && norm(q.name) === k) ??
    null
  );
}

export type FloorPart = { name: string; now: boolean; task: string | null };
export type FloorTile = {
  /** 머묾 기록 키: 차 키@구역 */
  key: string;
  rowKey: string;
  plate: string;
  model: string;
  ro: string | null;
  tb: boolean;
  /** 관제 위치대로 놓은 차(옮길 수 없음) */
  fromRsc: boolean;
  /** 관제에만 있는 차 */
  ghost: boolean;
  tone: SheetRow["tone"];
  state: string;
  late: number;
  parts: FloorPart[];
  /** 지금 하는 작업(우리 차) */
  task: string | null;
  /** 다른 구역에 있는 부위: "차체는 샌딩룸#12-2" */
  also: string[];
  /** 머문 시작(ISO) — 채우는 곳은 floor-store */
  since: string | null;
  /** 머묾 기준을 넘긴 분(없으면 0) */
  over: number;
};
export type FloorZoneView = Zone & { tiles: FloorTile[]; cap: number };
export type FloorView = {
  zones: FloorZoneView[];
  /** 놓을 구역이 없는 차(자리 안 정해짐 구역이 없을 때): 배치도 빈 곳이나 아래 '자리 없음' 줄에 보인다 */
  loose: FloorTile[];
  rows: number;
  /** 배치도에 없는 관제 위치 이름 */
  unknown: string[];
  /** 관제에서 읽은 위치 이름 전부(설정 화면 짝짓기용) */
  rscLocs: string[];
};

/** 손으로 옮긴 자리(우리 차): 수리 건 id → 구역·때 */
export type Manual = Record<string, { zone: string; at: string }>;
/** 우리 차의 지금 공정 작업장·시작 때(수리 건 id → …) */
export type AppSpot = Record<string, { wp: string | null; since: string | null; task: string | null }>;

/** 차를 구역에 놓는다(머묾 시간은 비워 둠) */
export function placeCars(rows: SheetRow[], plan: FloorPlan, manual: Manual, spots: AppSpot, caps: Record<string, number> = {}): FloorView {
  const byId = new Map(plan.zones.map((q) => [q.id, q]));
  const tiles = new Map<string, FloorTile[]>(plan.zones.map((q) => [q.id, []]));
  const unplaced = plan.zones.find((q) => q.role === "unplaced") ?? null;
  const ready = plan.zones.find((q) => q.role === "ready") ?? null;
  const unknown = new Set<string>();
  const rscLocs = new Set<string>();
  const loose: FloorTile[] = [];
  // 차 안 놓는 구역(다른 회사·사무실 등) 이름: 관제가 그 이름을 적어도 '배치도에 없는 위치'로 보지 않는다
  const noneNames = plan.zones.filter((q) => q.role === "none").map((q) => q.name.replace(/\s+/g, "").toLowerCase());
  const put = (zid: string | null | undefined, t: Omit<FloorTile, "key">) => {
    const id = zid && tiles.has(zid) ? zid : unplaced?.id;
    if (!id) {
      loose.push({ ...t, key: `${t.rowKey}@-` });
      return;
    }
    tiles.get(id)!.push({ ...t, key: `${t.rowKey}@${id}` });
  };
  for (const r of rows) {
    const base = {
      rowKey: r.key,
      plate: r.plate,
      model: r.model,
      ro: r.ro,
      tb: r.tags.includes("테크베이"),
      ghost: !r.ro,
      tone: r.tone,
      state: r.state,
      late: r.late,
      since: null,
      over: 0,
    };
    // 테크베이 차: 관제 파츠 위치대로
    // 관제 작업이 다 끝난 차도 관제가 적은 파츠 위치에 놓는다(대표 2026-12-06 "08어8149는 관제에서 A구역")
    const rscWork = r.from !== "rsc" ? [] : r.work.some((w) => w.loc) ? r.work : (r.parked ?? []).filter((p) => p.loc).map((p) => ({ part: p.part, loc: p.loc, steps: [] }));
    if (rscWork.length) {
      const groups = new Map<string, FloorPart[]>();
      const names = new Map<string, string>();
      let lost: FloorPart[] = [];
      for (const w of rscWork) {
        const part: FloorPart = { name: w.part ?? "부위", now: w.steps.some((s) => s.now), task: (w.steps.find((s) => s.now) ?? w.steps[0])?.label ?? null };
        if (w.loc) rscLocs.add(w.loc);
        const zone = zoneOfRsc(plan, w.loc);
        if (!zone) {
          if (w.loc && !noneNames.includes(w.loc.replace(/\s+/g, "").toLowerCase())) unknown.add(w.loc);
          lost = [...lost, w.loc ? { ...part, name: `${part.name}(${w.loc})` } : part];
          continue;
        }
        groups.set(zone.id, [...(groups.get(zone.id) ?? []), part]);
        names.set(zone.id, zone.name);
      }
      if (!groups.size) groups.set(unplaced?.id ?? "-", []);
      const first = [...groups.keys()][0];
      if (lost.length && first) groups.set(first, [...(groups.get(first) ?? []), ...lost]);
      for (const [zid, parts] of groups) {
        const also = [...groups].filter(([o]) => o !== zid).map(([o, ps]) => `${topic(ps.map((p) => p.name).join("·"))} ${names.get(o) ?? byId.get(o)?.name ?? ""}`);
        put(zid, { ...base, fromRsc: true, parts, task: null, also });
      }
      continue;
    }
    // 우리 차(또는 관제 남은 작업이 없는 테크베이 차)
    const sp = r.ro ? spots[r.ro] : undefined;
    const m = r.ro ? manual[r.ro] : undefined;
    const auto = sp?.wp ? plan.zones.find((q) => q.workplaceId === sp.wp) : undefined;
    const manualZone = m && byId.get(m.zone)?.ours ? byId.get(m.zone) : undefined;
    let zone: Zone | null | undefined;
    if (manualZone && (!auto || !sp?.since || m!.at >= sp.since)) zone = manualZone;
    else if (auto) zone = auto;
    else if (ready && (r.tone === "ready" || r.tone === "qc")) zone = ready;
    else zone = unplaced;
    put(zone?.id, { ...base, fromRsc: false, parts: [], task: sp?.task ?? null, also: [] });
  }
  return {
    rows: plan.rows,
    zones: plan.zones.map((q) => ({ ...q, tiles: tiles.get(q.id) ?? [], cap: q.workplaceId ? (caps[q.workplaceId] ?? 0) : 0 })),
    loose,
    unknown: [...unknown],
    rscLocs: [...rscLocs].sort(),
  };
}

/** 머문 시작 때를 붙이고 기준을 넘긴 분을 셈. seen: 키 → 시작 때(이번에 없는 키는 버림) */
export function applyStay(view: FloorView, seen: Record<string, string>, spots: AppSpot, now: Date) {
  const next: Record<string, string> = {};
  for (const q of view.zones)
    for (const t of q.tiles) {
      const app = !t.fromRsc && t.ro ? spots[t.ro]?.since : null;
      const since = seen[t.key] ?? (app && q.workplaceId && spots[t.ro!]?.wp === q.workplaceId ? app : now.toISOString());
      next[t.key] = since;
      t.since = since;
      const min = Math.floor((now.getTime() - Date.parse(since)) / 60_000);
      t.over = q.stayMin > 0 && min >= q.stayMin ? min : 0;
    }
  return next;
}

/** 비면 알림 구역의 빈 시작 때(비지 않았으면 지움) */
export function applyEmpty(view: FloorView, before: Record<string, string>, now: Date) {
  const next: Record<string, string> = {};
  for (const q of view.zones) if (q.alertEmpty && q.tiles.length === 0) next[q.id] = before[q.id] ?? now.toISOString();
  return next;
}

/** "5시간", "1시간 20분", "40분" */
export function stayWord(min: number) {
  if (min < 60) return `${min}분`;
  const h = Math.floor(min / 60);
  const m = min % 60;
  if (h >= 48) return `${Math.floor(h / 24)}일`;
  return m && h < 10 ? `${h}시간 ${m}분` : `${h}시간`;
}

// ── 배치도에서 작업장 한 번에 등록(대표 2026-12-05 "작업장 목록을 공장배치도를 참고하여 등록하라") ──
// 구역마다 작업장 종류·자리 수를 짐작해 설정 › 작업장 화면에 체크 목록으로 보여 주고, 대표·공장장이 확인하고 '등록'을 누른다.

export type WpKindGuess = "panel" | "sand" | "paint" | "mix" | "wash" | "inspect" | "storage" | "waiting" | "other";
export type PlanWpRow = {
  zoneId: string;
  name: string;
  kind: WpKindGuess;
  bays: number;
  /** 처음 체크 */
  on: boolean;
  /** 같은 이름 작업장(있으면 새로 만들지 않고 구역에 잇기만) */
  existingId: string | null;
  /** 이미 이 구역에 이은 작업장 이름(있으면 할 일 없음) */
  linkedName: string | null;
  /** 구역에 작업장을 이을 수 있나(차 놓는 구역만) */
  linkable: boolean;
  why: string;
  /** 관제 지난 기록 근거(예: "관제 판금 12 · 샌딩 3") */
  evidence: string;
};

/** 구역 하나 → 작업장 종류·자리 수·처음 체크 짐작 */
export function guessZoneWp(q: Zone): { kind: WpKindGuess; bays: number; on: boolean; why: string } | null {
  if (q.role === "unplaced") return null;
  if (q.role === "ready") return { kind: "waiting", bays: 0, on: true, why: "출고 대기 구역" };
  if (q.role === "none") {
    // 다른 회사 자리는 구역 색 '다른 회사'로만 안다(이름 낱말은 예전 판 옮길 때만, 대표 2026-12-09)
    if (q.color === "other") return null;
    if (q.color === "mix") return { kind: "mix", bays: 0, on: true, why: "조색실(차는 들어가지 않음)" };
    return { kind: "other", bays: 0, on: false, why: "차 안 놓는 곳(사무실·통행로)이라 작업장으로 두지 않아도 됩니다" };
  }
  if (!q.ours) return { kind: q.color === "paint" ? "paint" : q.color === "sand" ? "sand" : "panel", bays: 1, on: false, why: "우리 자리인지 몰라 빼 둠(체크하면 우리 공정이 이곳으로 배정됨)" };
  switch (q.color) {
    case "paint":
      return { kind: "paint", bays: 1, on: true, why: "도장 구역" };
    case "sand":
      return { kind: "sand", bays: 1, on: true, why: "샌딩 구역(퍼티·마스킹)" };
    case "panel":
      return { kind: "panel", bays: 1, on: true, why: "판금 구역" };
    case "mix":
      return { kind: "mix", bays: 0, on: true, why: "조색실" };
    case "ready":
      return { kind: "waiting", bays: 0, on: true, why: "출고 대기" };
    case "wait":
      return { kind: "waiting", bays: 0, on: true, why: "차량 대기 구역" };
    default:
      return { kind: "other", bays: 0, on: false, why: "종류를 몰라 빼 둠" };
  }
}

const sameName = (a: string, b: string) => norm(a) === norm(b);

/** 배치도 구역 → 등록할 작업장 목록(이미 이은 구역·같은 이름 작업장도 보여 줌) */
export function planWpRows(
  plan: FloorPlan,
  wps: { id: string; name: string; active: boolean }[],
  learned: Record<string, { kind: WpKindGuess | null; counts: { task: string; n: number }[] }> = {},
): PlanWpRow[] {
  const out: PlanWpRow[] = [];
  for (const q of plan.zones) {
    let g = guessZoneWp(q);
    if (!g) continue;
    const L = learned[q.id];
    const evidence = L?.counts.length ? `관제 ${L.counts.map((c) => `${c.task} ${c.n}`).join(" · ")}` : "";
    // 관제에서 이 방에서 한 일이 충분하면 그 종류(바탕색 짐작보다 앞섬). 우리 자리인지 모르는 구역은 체크하지 않은 채로 둔다
    if (L?.kind && L.kind !== g.kind) g = { ...g, kind: L.kind, bays: Math.max(1, g.bays), why: `관제 기록상 ${L.kind === "panel" ? "판금" : L.kind === "sand" ? "샌딩" : L.kind === "paint" ? "도장" : "작업"} 하는 방` };
    const linked = q.workplaceId ? (wps.find((w) => w.id === q.workplaceId) ?? null) : null;
    const same = wps.find((w) => sameName(w.name, q.name)) ?? null;
    out.push({ zoneId: q.id, name: q.name, ...g, on: linked ? false : g.on, existingId: same?.id ?? null, linkedName: linked?.name ?? null, linkable: q.role === "room", evidence });
  }
  return out;
}

/**
 * '우리 차 놓음'이 꺼진 구역 가운데 저절로 켜기를 체크한 구역에, 관제 위치대로 놓인 우리 입고 차(수리 건 있음)가 있으면 그 구역과 차.
 * 한 번이라도 머물면 켜므로 floorView 가 볼 때마다 부른다.
 */
export function oursSeen(view: FloorView): { zoneId: string; name: string; plate: string }[] {
  const out: { zoneId: string; name: string; plate: string }[] = [];
  for (const q of view.zones) {
    if (q.role !== "room" || q.ours || !q.autoOurs) continue;
    const t = q.tiles.find((x) => x.fromRsc && x.ro && !x.ghost);
    if (t) out.push({ zoneId: q.id, name: q.name, plate: t.plate });
  }
  return out;
}
