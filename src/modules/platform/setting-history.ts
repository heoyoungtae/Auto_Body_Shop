// 설정 › 바꾼 이력(대표 2026-12-09 "앱의 모든 설정을 이력관리하고 롤백"): 회사 설정을 바꾼 기록을 한 화면에서 보고,
// 한 건씩 또는 특정 시점(보관 시점)으로 되돌린다. 기록은 DB 트리거(0113)와 setting-record.ts 가 남긴다.
// 되돌리기도 기록으로 남으므로 되돌린 것을 다시 되돌릴 수 있다. 비밀 값(비밀번호·인증키)은 지문만 남아 되돌리지 않는다.
import { and, asc, desc, eq, gt, gte, inArray, isNotNull, lte, max, sql } from "drizzle-orm";
import type { Db } from "@/db/client";
import { appConfig, appUser, auditLog, customer, delegationRule, partnerRate, policySetting, settingChange, settingMark, settingTrack } from "@/db/schema";
import { ROLE_LABEL, isRole, type Role } from "@/modules/auth/roles";
import { setRoles } from "@/modules/auth/service";
import { changeBands, DEFAULT_DELEGATION, isDelegationTask, type Band } from "./delegation";
import { verifySecret } from "@/modules/auth/crypto";
import { writeAudit } from "./audit";
import { UserError } from "./errors";
import { DEFAULT_POLICY, isPolicyKey } from "./policy";
import { seoulDate } from "./time";
import { laborDef } from "@/modules/repair/labor";

type Actor = { id: string; roles: readonly Role[] };
export class SettingHistoryError extends UserError {}

// ── 이름표 ─────────────────────────────────────────────

/** app_config 키 → 화면 이름·고치는 곳. 가장 긴 앞부분이 맞는 것 */
const CFG_LABEL: [string, string, string?][] = [
  ["app", "앱 설정(이름·색·잠금)", "/settings/app-settings"],
  ["brand", "로고·앱 아이콘", "/settings/app-settings"],
  ["shop", "사업장 정보", "/settings/shop"],
  ["bizreg", "사업자등록증", "/settings/shop"],
  ["tax", "세금 형태·사업용 계좌", "/settings/shop"],
  ["calendar", "영업일·휴무일", "/settings/calendar"],
  ["holiday.sync", "공휴일 자동 받기(인증키)", "/settings/calendar"],
  ["law.watch", "법령 바뀜 확인(인증키)", "/settings/policies"],
  ["features_off", "안 쓰는 기능 끄기", "/settings/simplify"],
  ["estimate.basis", "견적 기준", "/settings/estimate-basis"],
  ["estimate.also_detach", "같이 넣는 작업(도장 때 탈부착)", "/settings/estimate-rules"],
  ["estimate.detach_pair_once", "좌우 램프 탈부착 한 줄", "/settings/estimate-rules"],
  ["estimate.builtin_rules", "같이 넣는 작업(앱 기본)", "/settings/estimate-rules"],
  ["work.basis", "작업·검사 기준", "/settings/work-basis"],
  ["work.parts_task", "파츠×작업 설정", "/settings/work-basis"],
  ["server.promise_check", "약속 점검", "/settings/server#promise"],
  ["money.basis", "돈·구매 기준", "/settings/money-basis"],
  ["ledger.basis", "거래처 원장 기준", "/settings/money-basis"],
  ["people.basis", "인사 기준", "/settings/people-basis"],
  ["work-eval", "작업 효율 평가 기준", "/settings/people-basis?tab=eval"],
  ["quality.basis", "품질·안전 기준", "/settings/quality-basis"],
  ["notify.basis", "알림 기준", "/settings/notify-basis"],
  ["report.basis", "보고서 기준", "/settings/report-basis"],
  ["floor.learn_kinds", "관제 작업 → 방 종류", "/settings/workplaces"],
  ["learn.classify", "배운 것(켬·기준·고친 답)", "/settings/learn"],
  ["labor_custom", "공임 기준표: 더한 항목", "/settings/labor"],
  ["labor_hidden", "공임 기준표: 숨긴 항목", "/settings/labor"],
  ["partner_rates", "업체 단가표: 전용 항목·부분 도장 비율", "/settings/labor/partner"],
  ["body.sub_parts", "세부 부위", "/settings/body-parts"],
  ["body.new_parts", "목록에 없는 부위", "/settings/body-parts"],
  ["body.aliases", "세부 부위 다른 말 표", "/settings/body-parts"],
  ["sheet.grade", "판금 단계표", "/settings/sheet-grade"],
  ["sheet.lab", "판금 판정 시험 설정", "/settings/sheet-grade"],
  ["aos", "보험사·AOS 사용", "/settings/insurers"],
  ["techbay", "테크베이 연결", "/settings/techbay"],
  ["techbay.words", "테크베이 기억한 말", "/settings/techbay?tab=words"],
  ["techbay.rules", "테크베이 글 읽기 규칙", "/settings/techbay?tab=words"],
  ["techbay.rework", "테크베이 재접수", "/settings/techbay"],
  ["techbay.share", "테크베이 단톡방 올리기 알림", "/settings/techbay?tab=share"],
  ["techbay.link", "테크베이 요청 번호 점검", "/settings/techbay"],
  ["techbay-rsc", "관제시스템", "/settings/techbay?tab=rsc"],
  ["techbay-health", "테크베이 연결 점검 시각", "/settings/techbay"],
  ["partner-endpoints", "상품화 앱·관제 주소", "/settings/techbay"],
  ["floor-plan", "배치도", "/settings/floor-plan"],
  ["attendance", "출퇴근 장소", "/settings/punch"],
  ["task.assign_roles", "업무지시 할 수 있는 역할", "/settings/permissions"],
  ["recurring_expenses", "정기 지출", "/money/expenses/recurring"],
  ["bankfeed", "통장·카드 연동", "/money/bank"],
  ["carbook", "내 차 수첩", "/settings/carbook"],
  ["site", "홈페이지", "/settings/site"],
  ["site_trust", "홈페이지 믿을 이유", "/settings/site"],
  ["site_legal", "홈페이지 약관", "/settings/site/legal"],
  ["site_pages", "홈페이지 화면 글", "/settings/site/home"],
  ["domain", "도메인", "/settings/domain"],
  ["security", "외국 접속 막기", "/settings/server"],
  ["server_ops", "서버 자동 올리기", "/settings/server"],
];
function cfgLabel(key: string): { label: string; href?: string } {
  const [base, sub] = key.split(":");
  const hit = CFG_LABEL.find(([k]) => k === base);
  if (!hit) return { label: `기타 설정(${key})` };
  return { label: sub ? `${hit[1]}(지점)` : hit[1], href: hit[2] };
}

export const AREA_LABEL: Record<string, string> = {
  cfg: "설정 화면",
  policy: "정책값·공임 기준표",
  partner_rate: "업체 단가표",
  delegation: "전결 규정",
  roles: "계정 역할",
  insurer: "보험사",
  branch: "본점·지점",
  workplace: "작업장",
  shop_day: "휴무일·영업일",
  messaging_config: "문자·알림톡 설정",
};
const AREA_HREF: Record<string, string> = {
  policy: "/settings/policies",
  partner_rate: "/settings/labor/partner",
  delegation: "/settings/delegation",
  roles: "/settings/users",
  insurer: "/settings/insurers",
  branch: "/settings/branches",
  workplace: "/settings/workplaces",
  shop_day: "/settings/calendar",
  messaging_config: "/settings/messaging",
};
/** 화면에서 고르는 묶음 */
export const AREA_GROUPS = { cfg: "설정 화면", policy: "정책값·공임", partner_rate: "업체 단가", other: "보험사·지점·작업장·휴무일·문자·전결·역할" } as const;
export type AreaGroup = keyof typeof AREA_GROUPS;
const groupAreas = (g: AreaGroup) => (g === "other" ? Object.keys(AREA_LABEL).filter((a) => !["cfg", "policy", "partner_rate"].includes(a)) : [g]);

/** 자주 나오는 칸 이름(영어 → 화면 말). 없으면 그대로 */
const WORD: Record<string, string> = {
  name: "이름",
  on: "켬",
  roles: "역할",
  items: "항목",
  partOrder: "부위 차례",
  catOrder: "같은 번호 안 차례",
  calc: "계산 비율",
  catWords: "항목 구분 낱말",
  catRules: "항목 구분 규칙",
  codeCats: "공임 항목별 구분",
  bodyWords: "차형 낱말",
  procs: "공정 자주 검사",
  inspect: "최종 검사",
  every: "간격",
  from: "부터",
  to: "까지",
  active: "사용",
  note: "메모",
  kind: "종류",
  rateWon: "시간당 공임",
  partsDiscountX10: "부품 할인율(0.1%)",
  contacts: "담당자",
  accent: "강조색",
  shortName: "짧은 이름",
  lock: "잠금",
  zones: "구역",
  alert: "알림",
  geoOn: "외국 접속 막기",
  auto: "자동 올리기",
  keyEnc: "인증키",
  passwordEnc: "비밀번호",
  pwEnc: "비밀번호",
  tokenEnc: "열쇠",
  secrets: "비밀 키",
  ips: "허용 주소",
};
const word = (path: string) =>
  path
    .split(".")
    .map((p) => (/^\d+$/.test(p) ? `${Number(p) + 1}번` : (WORD[p] ?? p)))
    .join(" › ");

// ── 값 보이기 ─────────────────────────────────────────

const short = (s: string, n = 60) => (s.length > n ? `${s.slice(0, n)}…` : s);
function show(v: unknown): string {
  if (v === undefined) return "(없음)";
  if (v === null) return "(비움)";
  if (typeof v === "string") return v.startsWith("secret:") ? "(비밀 값)" : short(v || "(빈 글)");
  if (typeof v === "boolean") return v ? "켬" : "끔";
  if (typeof v === "number") return v.toLocaleString("ko-KR");
  if (Array.isArray(v) && v.every((x) => x == null || typeof x !== "object")) return short(v.map((x) => show(x)).join(", ") || "(없음)");
  return short(JSON.stringify(v));
}

/** 바뀐 칸들(전 → 후). 배열은 id 가 있으면 id 로 맞춰 본다 */
export function diffLeaves(before: unknown, after: unknown, path = "", out: { path: string; before: string; after: string }[] = []) {
  if (out.length > 40) return out;
  const isObj = (x: unknown): x is Record<string, unknown> => !!x && typeof x === "object" && !Array.isArray(x);
  const prim = (x: unknown) => x == null || typeof x !== "object" || (Array.isArray(x) && x.every((y) => y == null || typeof y !== "object"));
  if (JSON.stringify(before) === JSON.stringify(after)) return out;
  if (isObj(before) || isObj(after)) {
    const b = isObj(before) ? before : {};
    const a = isObj(after) ? after : {};
    if (!isObj(before) && before != null) out.push({ path: path || "값", before: show(before), after: "(바뀜)" });
    for (const k of [...new Set([...Object.keys(b), ...Object.keys(a)])]) diffLeaves(b[k], a[k], path ? `${path}.${k}` : k, out);
    return out;
  }
  if (Array.isArray(before) && Array.isArray(after) && !prim(before) && !prim(after)) {
    const idOf = (x: unknown, i: number) => (isObj(x) && (typeof x.id === "string" || typeof x.id === "number") ? `#${x.id}` : String(i));
    const bm = new Map(before.map((x, i) => [idOf(x, i), x]));
    const am = new Map(after.map((x, i) => [idOf(x, i), x]));
    for (const k of [...new Set([...bm.keys(), ...am.keys()])]) {
      const name = isObj(am.get(k) ?? bm.get(k)) && typeof (am.get(k) ?? bm.get(k) as Record<string, unknown>).name === "string" ? `'${(am.get(k) ?? bm.get(k) as Record<string, unknown>).name}'` : k;
      if (!bm.has(k)) out.push({ path: path ? `${path}.${name}` : name, before: "(없음)", after: "더함" });
      else if (!am.has(k)) out.push({ path: path ? `${path}.${name}` : name, before: "있음", after: "(뺌)" });
      else diffLeaves(bm.get(k), am.get(k), path ? `${path}.${name}` : name, out);
    }
    return out;
  }
  out.push({ path: path || "값", before: show(before), after: show(after) });
  return out;
}

// ── 목록 ───────────────────────────────────────────────

export type ChangeView = {
  id: number;
  at: Date;
  area: string;
  key: string;
  label: string;
  href?: string;
  who: string;
  guessedWho: boolean;
  kind: "change" | "revert";
  revertOf: number | null;
  /** 바뀐 칸(전 → 후), 위에서 8개까지 */
  changes: { path: string; before: string; after: string }[];
  more: number;
  /** 되돌릴 수 있는지(아니면 까닭) */
  cannot: string | null;
  meta: Record<string, unknown> | null;
};

type Row = typeof settingChange.$inferSelect;

async function labelMaps(db: Db, rows: Row[]) {
  const ids = (area: string, pick: (r: Row) => string | undefined) => [...new Set(rows.filter((r) => r.area === area).map(pick).filter((x): x is string => !!x && /^[0-9a-f-]{36}$/i.test(x)))];
  const userIds = [...new Set([...rows.map((r) => r.actorId).filter((x): x is string => !!x), ...ids("roles", (r) => r.key)])];
  const custIds = ids("partner_rate", (r) => r.key.split("|")[0]);
  const [users, custs] = await Promise.all([
    userIds.length ? db.select({ id: appUser.id, name: appUser.name }).from(appUser).where(inArray(appUser.id, userIds)) : [],
    custIds.length ? db.select({ id: customer.id, name: customer.name }).from(customer).where(inArray(customer.id, custIds)) : [],
  ]);
  return { user: new Map(users.map((u) => [u.id, u.name])), cust: new Map(custs.map((c) => [c.id, c.name])) };
}

const nameIn = (r: Row) => {
  const o = (r.after ?? r.before) as Record<string, unknown> | null;
  return o && typeof o === "object" && typeof o.name === "string" ? o.name : null;
};

function labelOf(r: Row, m: Awaited<ReturnType<typeof labelMaps>>): { label: string; href?: string } {
  switch (r.area) {
    case "cfg":
      return cfgLabel(r.key);
    case "policy": {
      if (isPolicyKey(r.key)) return { label: `정책값: ${DEFAULT_POLICY[r.key].label}`, href: `/settings/policies?key=${encodeURIComponent(r.key)}` };
      if (r.key.startsWith("labor:")) return { label: `공임 기준표: ${laborDef(r.key.slice(6))?.name ?? r.key.slice(6)}`, href: "/settings/labor" };
      return { label: `정책값: ${r.key}`, href: "/settings/policies" };
    }
    case "partner_rate": {
      const [cid, code, origin] = r.key.split("|");
      return { label: `업체 단가: ${m.cust.get(cid) ?? "업체"} · ${laborDef(code)?.name ?? code}(${origin === "imp" ? "수입" : "국산"})`, href: `/settings/labor/partner?c=${cid}` };
    }
    case "delegation":
      return { label: `전결 규정: ${isDelegationTask(r.key) ? DEFAULT_DELEGATION[r.key].label : r.key}`, href: AREA_HREF.delegation };
    case "roles":
      return { label: `계정 역할: ${m.user.get(r.key) ?? "(지운 계정)"}`, href: AREA_HREF.roles };
    case "shop_day":
      return { label: `휴무일·영업일: ${r.key}${nameIn(r) ? ` ${nameIn(r)}` : ""}`, href: AREA_HREF.shop_day };
    default:
      return { label: `${AREA_LABEL[r.area] ?? r.area}: ${nameIn(r) ?? r.key}`, href: AREA_HREF[r.area] };
  }
}

const roleText = (v: unknown) => (Array.isArray(v) ? v.map((x) => (isRole(String(x)) ? ROLE_LABEL[x as Role] : String(x))).join(", ") : show(v));
const bandText = (v: unknown) =>
  Array.isArray(v) ? (v as Band[]).map((b) => `${b.upTo == null ? "그 위" : `${b.upTo.toLocaleString("ko-KR")}까지`} ${ROLE_LABEL[b.role] ?? b.role}`).join(" / ") : show(v);

function changesOf(r: Row) {
  if (r.area === "roles") return [{ path: "역할", before: r.before == null ? "(없음)" : roleText(r.before), after: roleText(r.after) }];
  if (r.area === "delegation") return [{ path: "구간", before: bandText(r.before), after: bandText(r.after) }];
  if (r.area === "policy" || r.area === "partner_rate") {
    const unit = r.area === "policy" && isPolicyKey(r.key) ? DEFAULT_POLICY[r.key].unit : r.area === "partner_rate" ? "원" : "";
    const v = (x: unknown) => (x === undefined || x === null ? (r.area === "partner_rate" && x === null ? "단가 없음" : "처음 값") : `${show(x)}${unit ? ` ${unit}` : ""}`);
    return [{ path: "값", before: r.before === null && r.area === "partner_rate" ? "(없던 항목)" : v(r.before), after: v(r.after) }];
  }
  if (r.before == null) return diffLeaves({}, r.after).map((c) => ({ ...c, path: word(c.path), before: "(처음 값)" }));
  if (r.after == null) return [{ path: r.area === "cfg" ? "설정" : "줄", before: "있음", after: r.area === "cfg" ? "처음 값으로(지움)" : "지움" }];
  return diffLeaves(r.before, r.after).map((c) => ({ ...c, path: word(c.path) }));
}

function cannotOf(r: Row): string | null {
  if (r.area === "cfg") return null;
  if (r.area === "roles" && (r.before == null || (Array.isArray(r.before) && !r.before.length))) return "처음 받은 역할은 되돌리지 않습니다";
  return null;
}

/** 누가: 기록에 없으면(지점·작업장처럼 바꾼 사람 칸이 없는 표) 같은 때(±5초) 감사 기록의 사람으로 짐작 */
async function guessActors(db: Db, rows: Row[]) {
  const miss = rows.filter((r) => !r.actorId);
  const out = new Map<number, string>();
  if (!miss.length) return out;
  const lo = new Date(Math.min(...miss.map((r) => r.at.getTime())) - 5000);
  const hi = new Date(Math.max(...miss.map((r) => r.at.getTime())) + 5000);
  const audits = await db
    .select({ at: auditLog.at, actorId: auditLog.actorId })
    .from(auditLog)
    .where(and(gte(auditLog.at, lo), lte(auditLog.at, hi), isNotNull(auditLog.actorId)))
    .limit(2000);
  for (const r of miss) {
    let best: { d: number; id: string } | null = null;
    for (const a of audits) {
      const d = Math.abs(a.at.getTime() - r.at.getTime());
      if (d <= 5000 && (!best || d < best.d)) best = { d, id: a.actorId! };
    }
    if (best) out.set(r.id, best.id);
  }
  return out;
}

export type HistoryFilter = { group?: AreaGroup | null; area?: string | null; key?: string | null; from?: string | null; to?: string | null; q?: string | null; limit?: number };

export async function listSettingChanges(db: Db, f: HistoryFilter = {}): Promise<ChangeView[]> {
  const conds = [];
  if (f.area) conds.push(eq(settingChange.area, f.area));
  else if (f.group) conds.push(inArray(settingChange.area, groupAreas(f.group)));
  if (f.key) conds.push(eq(settingChange.key, f.key));
  if (f.from && /^\d{4}-\d{2}-\d{2}$/.test(f.from)) conds.push(gte(settingChange.at, new Date(`${f.from}T00:00:00+09:00`)));
  if (f.to && /^\d{4}-\d{2}-\d{2}$/.test(f.to)) conds.push(lte(settingChange.at, new Date(`${f.to}T23:59:59.999+09:00`)));
  const rows = await db
    .select()
    .from(settingChange)
    .where(conds.length ? and(...conds) : undefined)
    .orderBy(desc(settingChange.at), desc(settingChange.id))
    .limit(f.q ? 2000 : (f.limit ?? 300));
  return viewsOf(db, rows, f.q ?? null, f.limit ?? 300);
}

async function viewsOf(db: Db, rows: Row[], q: string | null, limit: number): Promise<ChangeView[]> {
  const [m, guess] = await Promise.all([labelMaps(db, rows), guessActors(db, rows)]);
  const gm = guess.size ? await db.select({ id: appUser.id, name: appUser.name }).from(appUser).where(inArray(appUser.id, [...new Set(guess.values())])) : [];
  const gname = new Map(gm.map((u) => [u.id, u.name]));
  const out: ChangeView[] = [];
  for (const r of rows) {
    const { label, href } = labelOf(r, m);
    if (q && !label.includes(q.trim())) continue;
    const ch = changesOf(r);
    // 처음 저장은 화면이 가진 값 전체가 한꺼번에 들어오므로 앞 몇 칸만
    const cap = r.before == null && r.area === "cfg" ? 3 : 8;
    const g = guess.get(r.id);
    out.push({
      id: r.id,
      at: r.at,
      area: r.area,
      key: r.key,
      label,
      href,
      who: r.actorId ? (m.user.get(r.actorId) ?? "(지운 계정)") : g ? (gname.get(g) ?? "앱(자동)") : "앱(자동)",
      guessedWho: !r.actorId && !!g,
      kind: r.kind === "revert" ? "revert" : "change",
      revertOf: r.revertOf,
      changes: ch.slice(0, cap),
      more: Math.max(0, ch.length - cap),
      cannot: cannotOf(r),
      meta: (r.meta as Record<string, unknown> | null) ?? null,
    });
    if (out.length >= limit) break;
  }
  return out;
}

// ── 되돌리기 ───────────────────────────────────────────

const ROW_TABLES: Record<string, { pk: string; secret?: string[] }> = {
  insurer: { pk: "id" },
  branch: { pk: "id" },
  workplace: { pk: "id" },
  shop_day: { pk: "date" },
  messaging_config: { pk: "kind", secret: ["secrets"] },
};

type Json = unknown;
const clone = <T>(x: T): T => (x === undefined ? x : JSON.parse(JSON.stringify(x)));
const isObj = (x: unknown): x is Record<string, unknown> => !!x && typeof x === "object" && !Array.isArray(x);

/** from 의 점 경로 값을 to 에 옮긴다(from 에 없으면 to 에서도 뺀다). '*' = 모든 항목, 배열은 id 로 맞춘다 */
export function carryPath(from: Json, to: Json, p: string[]): Json {
  if (!p.length) return clone(from);
  const [head, ...rest] = p;
  if (head === "*") {
    if (Array.isArray(to)) {
      const fa = Array.isArray(from) ? from : [];
      const idOf = (x: unknown) => (isObj(x) && x.id != null ? String(x.id) : null);
      return to.map((t, i) => {
        const id = idOf(t);
        const f = id != null ? fa.find((x) => idOf(x) === id) : fa[i];
        return f === undefined ? t : carryPath(f, t, rest);
      });
    }
    if (isObj(to)) return Object.fromEntries(Object.entries(to).map(([k, v]) => [k, isObj(from) && k in from ? carryPath(from[k], v, rest) : v]));
    return to;
  }
  if (!isObj(to)) return to;
  const out = { ...to };
  const f = isObj(from) ? from[head] : undefined;
  if (!rest.length) {
    if (f === undefined) delete out[head];
    else out[head] = clone(f);
    return out;
  }
  if (out[head] === undefined && f === undefined) return out;
  out[head] = carryPath(f, out[head] ?? (Array.isArray(f) ? [] : {}), rest);
  return out;
}

async function trackRule(db: Db, key: string) {
  const [r] = await db
    .select()
    .from(settingTrack)
    .where(sql`${key} LIKE ${settingTrack.pattern}`)
    .orderBy(sql`length(${settingTrack.pattern}) DESC`)
    .limit(1);
  return r ?? { pattern: "%", mode: "track", keep: [], ignore: [], secret: [], note: "" };
}

/** 되돌릴 설정 값 + 지금 값의 상태 칸·비밀 칸 = 저장할 값. null = 지움(앱이 처음 값을 씀) */
export function mergeCfg(current: Json, target: Json, rule: { keep: string[]; ignore: string[]; secret: string[] }): Json | null {
  let out: Json;
  if (rule.keep.length) {
    const base: Record<string, unknown> = isObj(current) ? { ...current } : {};
    for (const k of rule.keep) delete base[k];
    if (isObj(target)) for (const k of rule.keep) if (k in target) base[k] = clone(target[k]);
    out = base;
  } else {
    out = target == null ? {} : clone(target);
    for (const p of rule.ignore) out = carryPath(current, out, p.split("."));
  }
  for (const p of rule.secret) out = carryPath(current, out, p.split("."));
  if (isObj(out) && !Object.keys(out).length && (target == null || (isObj(target) && !Object.keys(target).length))) return null;
  return out;
}

const maxDay = (a: string, b: string | null | undefined) => (b && b > a ? b : a);

async function restore(tx: Db, actor: Actor, area: string, key: string, target: Json, revertOf: number, today: string) {
  await tx.execute(sql`select set_config('setting.actor', ${actor.id}, true), set_config('setting.revert', ${String(revertOf)}, true)`);
  if (area === "cfg") {
    const [cur] = await tx.select().from(appConfig).where(eq(appConfig.key, key));
    const data = mergeCfg(cur?.data ?? null, target, await trackRule(tx, key));
    if (data == null) {
      if (cur) await tx.delete(appConfig).where(eq(appConfig.key, key));
    } else {
      const now = new Date();
      await tx.insert(appConfig).values({ key, data, updatedBy: actor.id, updatedAt: now }).onConflictDoUpdate({ target: appConfig.key, set: { data, updatedBy: actor.id, updatedAt: now } });
    }
    return;
  }
  if (area === "policy") {
    let value = target;
    if (value == null) {
      if (isPolicyKey(key)) value = DEFAULT_POLICY[key].value;
      else if (key.startsWith("labor:") && laborDef(key.slice(6))) value = laborDef(key.slice(6))!.value;
      else throw new SettingHistoryError("처음 값을 알 수 없어 되돌릴 수 없습니다");
    }
    const [{ last }] = await tx.select({ last: max(policySetting.effectiveFrom) }).from(policySetting).where(eq(policySetting.key, key));
    await tx.insert(policySetting).values({ key, value, effectiveFrom: maxDay(today, last), reason: `설정 › 바꾼 이력에서 되돌림(#${revertOf})`, changedBy: actor.id });
    return;
  }
  if (area === "partner_rate") {
    const [customerId, code, origin] = key.split("|");
    const [{ last }] = await tx
      .select({ last: max(partnerRate.effectiveFrom) })
      .from(partnerRate)
      .where(and(eq(partnerRate.customerId, customerId), eq(partnerRate.code, code), eq(partnerRate.origin, origin)));
    await tx.insert(partnerRate).values({ customerId, code, origin, valueWon: typeof target === "number" ? target : null, effectiveFrom: maxDay(today, last), reason: `설정 › 바꾼 이력에서 되돌림(#${revertOf})`, changedBy: actor.id });
    return;
  }
  if (area === "delegation") {
    if (!isDelegationTask(key)) throw new SettingHistoryError("없는 전결 업무입니다");
    const bands = Array.isArray(target) ? (target as Band[]) : (DEFAULT_DELEGATION[key].bands as Band[]);
    const [{ last }] = await tx.select({ last: max(delegationRule.effectiveFrom) }).from(delegationRule).where(eq(delegationRule.task, key));
    await changeBands(tx, actor.id, key, bands, maxDay(today, last), null, today, revertOf);
    return;
  }
  if (area === "roles") {
    if (!Array.isArray(target) || !target.length) throw new SettingHistoryError("처음 받은 역할은 되돌리지 않습니다");
    await setRoles(tx, actor.id, key, target.map(String), revertOf);
    return;
  }
  const t = ROW_TABLES[area];
  if (!t) throw new SettingHistoryError("되돌릴 수 없는 설정입니다");
  const tbl = sql.identifier(area);
  const pk = sql.identifier(t.pk);
  try {
    if (target == null) {
      await tx.execute(sql`DELETE FROM ${tbl} WHERE ${pk}::text = ${key}`);
      return;
    }
    if (!isObj(target)) throw new SettingHistoryError("되돌릴 값이 이상합니다");
    const cols = Object.keys(target).filter((c) => /^[a-z_][a-z0-9_]*$/.test(c) && !(t.secret ?? []).includes(c));
    const ids = sql.join(cols.map((c) => sql.identifier(c)), sql`, `);
    const sets = sql.join(cols.filter((c) => c !== t.pk).map((c) => sql`${sql.identifier(c)} = EXCLUDED.${sql.identifier(c)}`), sql`, `);
    await tx.execute(sql`INSERT INTO ${tbl} (${ids}) SELECT ${ids} FROM jsonb_populate_record(NULL::${tbl}, ${JSON.stringify(target)}::jsonb) ON CONFLICT (${pk}) DO UPDATE SET ${sets}`);
  } catch (e) {
    if (e instanceof UserError) throw e;
    const msg = String((e as { message?: string })?.message ?? e);
    if (/foreign key|violates/i.test(msg)) throw new SettingHistoryError("다른 기록이 이 항목을 쓰고 있어 되돌릴 수 없습니다. 그 화면에서 '사용 안 함'으로 바꾸세요");
    throw e;
  }
}

const mustOwner = (a: Actor) => {
  if (!a.roles.includes("owner")) throw new SettingHistoryError("되돌리기는 대표만 합니다");
};

/** 되돌리는 이유(필수, 대표 2026-12-09 "쉽게 실수로 되돌리는 것은 막아야"). 이력 줄의 meta.revertReason 에 남는다 */
function needReason(reason: string | undefined) {
  const r = String(reason ?? "").replace(/[\u0000-\u001f]/g, " ").trim().slice(0, 200);
  if (!r) throw new SettingHistoryError("되돌리는 이유를 적어 주세요");
  return r;
}

/** 되돌리기 안(transaction)에서 새로 생긴 기록 줄에 이유를 붙이고 그 번호들을 돌려준다 */
async function stampReverts(tx: Db, afterId: number, reason: string, extra: Record<string, unknown> = {}) {
  const rows = await tx
    .select({ id: settingChange.id })
    .from(settingChange)
    .where(and(gt(settingChange.id, afterId), eq(settingChange.kind, "revert")));
  const ids = rows.map((r) => r.id);
  if (ids.length) {
    const add = JSON.stringify({ revertReason: reason, ...extra });
    await tx.execute(sql`UPDATE setting_change SET meta = COALESCE(meta, '{}'::jsonb) || ${add}::jsonb WHERE id IN (${sql.join(ids.map((i) => sql`${i}`), sql`, `)})`);
  }
  return ids;
}

async function maxChangeId(db: Db) {
  const [{ m }] = await db.select({ m: max(settingChange.id) }).from(settingChange);
  return m ?? 0;
}

export type RevertPreview = {
  id: number;
  at: Date;
  label: string;
  href?: string;
  who: string;
  /** 지금 값 → 되돌린 뒤 값 */
  changes: { path: string; before: string; after: string }[];
  more: number;
  /** 이 바꿈 뒤에 같은 설정을 또 바꾼 기록(되돌리면 함께 없어짐) */
  later: { id: number; at: Date; who: string }[];
  cannot: string | null;
};

/** 한 건 되돌리기 전에 보여 줄 것: 지금 → 되돌린 뒤, 그 뒤에 또 바꾼 기록 */
export async function revertPreview(db: Db, id: number): Promise<RevertPreview | null> {
  const [r] = await db.select().from(settingChange).where(eq(settingChange.id, id));
  if (!r) return null;
  const after = await db
    .select()
    .from(settingChange)
    .where(and(eq(settingChange.area, r.area), eq(settingChange.key, r.key), gt(settingChange.id, r.id)))
    .orderBy(asc(settingChange.id));
  const cur = after.length ? after[after.length - 1].after : r.after;
  const m = await labelMaps(db, [r, ...after]);
  const { label, href } = labelOf(r, m);
  const ch = changesOf({ ...r, before: cur, after: r.before });
  const whoOf = (x: Row) => (x.actorId ? (m.user.get(x.actorId) ?? "(지운 계정)") : "앱(자동)");
  return {
    id: r.id,
    at: r.at,
    label,
    href,
    who: whoOf(r),
    changes: ch.slice(0, 12),
    more: Math.max(0, ch.length - 12),
    later: after.map((x) => ({ id: x.id, at: x.at, who: whoOf(x) })),
    cannot: cannotOf(r),
  };
}

/** 한 건 되돌리기: 그 바꿈 바로 전 값으로. 이유 필수, 그 뒤에 또 바꾼 것이 있으면 '함께 없어짐' 확인 필수 */
export async function revertChange(db: Db, actor: Actor, id: number, opt: { reason?: string; ackLater?: boolean } = {}, now = new Date()) {
  mustOwner(actor);
  const reason = needReason(opt.reason);
  const [r] = await db.select().from(settingChange).where(eq(settingChange.id, id));
  if (!r) throw new SettingHistoryError("없는 기록입니다");
  const why = cannotOf(r);
  if (why) throw new SettingHistoryError(why);
  const [later] = await db
    .select({ n: sql<number>`count(*)::int` })
    .from(settingChange)
    .where(and(eq(settingChange.area, r.area), eq(settingChange.key, r.key), gt(settingChange.id, r.id)));
  if (later.n > 0 && !opt.ackLater) throw new SettingHistoryError(`이 바꿈 뒤에 같은 설정을 ${later.n}번 더 바꿨습니다. 그것도 함께 없어진다는 확인 칸에 표시해 주세요`);
  return db.transaction(async (tx) => {
    const t = tx as unknown as Db;
    const from = await maxChangeId(t);
    await restore(t, actor, r.area, r.key, r.before, r.id, seoulDate(now));
    return stampReverts(t, from, reason);
  });
}

/** 방금 되돌린 것 취소(되돌린 뒤 30분 안, 그 사이 같은 설정을 또 바꾸지 않았을 때만) */
export const UNDO_MINUTES = 30;
export async function undoRevert(db: Db, actor: Actor, ids: number[], now = new Date()) {
  mustOwner(actor);
  const want = [...new Set(ids.filter((i) => Number.isInteger(i) && i > 0))];
  if (!want.length) throw new SettingHistoryError("취소할 되돌리기가 없습니다");
  const rows = await db.select().from(settingChange).where(inArray(settingChange.id, want)).orderBy(asc(settingChange.id));
  if (rows.length !== want.length || rows.some((r) => r.kind !== "revert")) throw new SettingHistoryError("되돌린 기록이 아닙니다");
  if (rows.some((r) => now.getTime() - r.at.getTime() > UNDO_MINUTES * 60_000)) throw new SettingHistoryError(`되돌린 지 ${UNDO_MINUTES}분이 지나 여기서는 취소할 수 없습니다. 아래 표에서 그 줄을 되돌리세요`);
  // 설정마다 처음 줄의 '전' 값으로(한 설정에 줄이 여러 개여도 한 번만)
  const firstOf = new Map<string, Row>();
  const lastId = new Map<string, number>();
  for (const r of rows) {
    const k = `${r.area}\u0001${r.key}`;
    if (!firstOf.has(k)) firstOf.set(k, r);
    lastId.set(k, r.id);
  }
  for (const [k, f] of firstOf) {
    const [{ n }] = await db
      .select({ n: sql<number>`count(*)::int` })
      .from(settingChange)
      .where(and(eq(settingChange.area, f.area), eq(settingChange.key, f.key), gt(settingChange.id, lastId.get(k)!)));
    if (n > 0) throw new SettingHistoryError("되돌린 뒤에 그 설정을 또 바꿔 취소할 수 없습니다. 아래 표에서 한 건씩 되돌리세요");
  }
  return db.transaction(async (tx) => {
    const t = tx as unknown as Db;
    const from = await maxChangeId(t);
    for (const f of firstOf.values()) await restore(t, actor, f.area, f.key, f.before, f.id, seoulDate(now));
    await stampReverts(t, from, "방금 되돌린 것 취소", { undo: true });
    return firstOf.size;
  });
}

// ── 시점으로 되돌리기 ───────────────────────────────────

export type PointItem = { area: string; key: string; label: string; href?: string; firstId: number; count: number; lastAt: Date; changes: { path: string; before: string; after: string }[]; cannot: string | null };

/** 그 시각 뒤에 바뀐 설정마다: 지금 값 → 그때 값 */
export async function pointPlan(db: Db, at: Date): Promise<PointItem[]> {
  const rows = await db.select().from(settingChange).where(gt(settingChange.at, at)).orderBy(asc(settingChange.at), asc(settingChange.id));
  const by = new Map<string, Row[]>();
  for (const r of rows) {
    const k = `${r.area}\u0001${r.key}`;
    by.set(k, [...(by.get(k) ?? []), r]);
  }
  const m = await labelMaps(db, rows);
  const out: PointItem[] = [];
  for (const list of by.values()) {
    const first = list[0];
    const last = list[list.length - 1];
    if (JSON.stringify(first.before ?? null) === JSON.stringify(last.after ?? null)) continue;
    const fake: Row = { ...last, before: last.after, after: first.before };
    const { label, href } = labelOf(last, m);
    const ch = changesOf(fake);
    out.push({ area: first.area, key: first.key, label, href, firstId: first.id, count: list.length, lastAt: last.at, changes: ch.slice(0, 8), cannot: cannotOf(first) });
  }
  return out.sort((a, b) => a.label.localeCompare(b.label, "ko"));
}

/** 고른 설정만 그 시각 값으로. 하나라도 안 되면 모두 그대로 둔다.
 *  여러 설정이 한꺼번에 바뀌므로 이유와 대표 앱 비밀번호를 다시 받는다(서버 버전 되돌리기와 같은 방식) */
export async function revertToPoint(db: Db, actor: Actor, at: Date, picks: string[], opt: { reason?: string; password?: string } = {}, now = new Date()) {
  mustOwner(actor);
  const reason = needReason(opt.reason);
  const [u] = await db.select({ hash: appUser.passwordHash }).from(appUser).where(eq(appUser.id, actor.id));
  if (!u || !verifySecret(String(opt.password ?? ""), u.hash)) {
    await writeAudit(db, { actorId: actor.id, action: "setting.revert_point_auth_failed", entityType: "setting_change", entityId: at.toISOString(), after: { picks: picks.length } });
    throw new SettingHistoryError("앱 비밀번호가 맞지 않습니다");
  }
  const plan = await pointPlan(db, at);
  const want = new Set(picks);
  const items = plan.filter((p) => want.has(`${p.area}|${p.key}`) && !p.cannot);
  if (!items.length) throw new SettingHistoryError("되돌릴 설정을 하나 이상 고르세요");
  const firsts = await db.select().from(settingChange).where(inArray(settingChange.id, items.map((i) => i.firstId)));
  const before = new Map(firsts.map((r) => [r.id, r.before]));
  const ids = await db.transaction(async (tx) => {
    const t = tx as unknown as Db;
    const from = await maxChangeId(t);
    for (const i of items) await restore(t, actor, i.area, i.key, before.get(i.firstId) ?? null, i.firstId, seoulDate(now));
    return stampReverts(t, from, reason, { point: at.toISOString() });
  });
  return { n: items.length, ids };
}

// ── 보관 시점 ───────────────────────────────────────────

export async function listMarks(db: Db) {
  return db
    .select({ id: settingMark.id, at: settingMark.at, name: settingMark.name, who: appUser.name })
    .from(settingMark)
    .leftJoin(appUser, eq(appUser.id, settingMark.actorId))
    .orderBy(desc(settingMark.at))
    .limit(50);
}

export async function addMark(db: Db, actor: Actor, name: string, now = new Date()) {
  if (!actor.roles.includes("owner") && !actor.roles.includes("plant_manager")) throw new SettingHistoryError("보관 시점은 대표·공장장이 만듭니다");
  const n = name.trim().slice(0, 60);
  if (!n) throw new SettingHistoryError("이름을 적어 주세요(예: 단가 바꾸기 전)");
  const [r] = await db.insert(settingMark).values({ name: n, actorId: actor.id, at: now }).returning({ id: settingMark.id });
  return r.id;
}

export async function markAt(db: Db, id: number) {
  const [m] = await db.select().from(settingMark).where(eq(settingMark.id, id));
  return m ?? null;
}

/** 기록하지 않는 키(화면에 '남기지 않는 것'으로 보임) */
export async function trackRules(db: Db) {
  return db.select().from(settingTrack).orderBy(asc(settingTrack.pattern));
}
