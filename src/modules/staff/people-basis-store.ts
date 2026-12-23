// 인사·작업 배정 기준 저장·불러오기(app_config 'people.basis'). 바꿀 때마다 이력을 남기고, 이력 한 줄을 되돌릴 수 있다.
import { eq } from "drizzle-orm";
import type { Db } from "@/db/client";
import { appConfig } from "@/db/schema";
import { can } from "@/modules/auth/permissions";
import type { Role } from "@/modules/auth/roles";
import { writeAudit } from "@/modules/platform/audit";
import { UserError } from "@/modules/platform/errors";
import { ASSIGN_ORDERS, ASSIGN_POOLS, BOARD_FILTERS, defaultPeopleBasis, normPeopleBasis, ownerPayOf, type OwnerPay, type OwnerSetting, type PeopleBasis, type SkillDef } from "./people-basis";
import { isSkill } from "./rules";
import { josa } from "@/modules/platform/josa";

const KEY = "people.basis";
const HISTORY_MAX = 50;
type Actor = { id: string; roles: readonly Role[] };
export type PeopleBasisHistory = { at: string; by: string; what: string; before: Partial<PeopleBasis> };
/** ownerSeeded: 사업주 처음 값을 한 번 넣었음(그 뒤로는 설정 그대로) */
type Stored = PeopleBasis & { history: PeopleBasisHistory[]; ownerSeeded?: boolean };
const PARTS = ["skills", "levels", "boardFilter", "rscAlertMin", "processSkill", "assignPool", "assignOrder", "onboard", "review", "exit", "depts", "staffDept", "noOtPay", "owner"] as const;
export type PeoplePart = (typeof PARTS)[number];

async function loadStored(db: Db): Promise<Stored> {
  const [c] = await db.select({ data: appConfig.data }).from(appConfig).where(eq(appConfig.key, KEY));
  const d = (c?.data ?? {}) as Record<string, unknown>;
  const history = (Array.isArray(d.history) ? d.history : []).filter((h): h is PeopleBasisHistory => !!h && typeof h === "object" && typeof (h as PeopleBasisHistory).at === "string");
  return { ...normPeopleBasis(d), history, ...(d.ownerSeeded ? { ownerSeeded: true } : {}) };
}

const pick = (d: PeopleBasis): PeopleBasis => ({ skills: d.skills, levels: d.levels, boardFilter: d.boardFilter, rscAlertMin: d.rscAlertMin, processSkill: d.processSkill, assignPool: d.assignPool, assignOrder: d.assignOrder, onboard: d.onboard, review: d.review, exit: d.exit, depts: d.depts, staffDept: d.staffDept, noOtPay: d.noOtPay, owner: d.owner });

/** 지금 인사·작업 배정 기준(저장한 것이 없으면 처음 값) */
export async function loadPeopleBasis(db: Db): Promise<PeopleBasis> {
  return pick(await loadStored(db));
}

export async function peopleBasisHistory(db: Db) {
  return (await loadStored(db)).history.slice().reverse();
}

export const isDefaultPeople = (b: PeopleBasis, k: PeoplePart) => JSON.stringify(b[k]) === JSON.stringify(defaultPeopleBasis()[k]);

const mustEdit = (actor: Actor) => {
  if (!can(actor, "settings.edit")) throw new UserError("인사 기준은 대표가 바꿉니다(권한표 '설정 바꾸기')");
};

async function put(db: Db, actor: Actor, next: PeopleBasis, what: string, now: Date) {
  mustEdit(actor);
  const d = await loadStored(db);
  const cur = pick(d);
  const clean = normPeopleBasis(next as unknown as Record<string, unknown>);
  const before: Partial<PeopleBasis> = {};
  for (const k of PARTS) if (JSON.stringify(clean[k]) !== JSON.stringify(cur[k])) (before as Record<string, unknown>)[k] = cur[k];
  if (!Object.keys(before).length) throw new UserError("바뀐 것이 없습니다");
  const last = d.history.at(-1)?.at;
  const at = last && Date.parse(last) >= now.getTime() ? new Date(Date.parse(last) + 1).toISOString() : now.toISOString();
  const data: Stored = { ...clean, history: [...d.history, { at, by: actor.id, what, before }].slice(-HISTORY_MAX), ...(d.ownerSeeded ? { ownerSeeded: true } : {}) };
  await db.insert(appConfig).values({ key: KEY, data, updatedBy: actor.id, updatedAt: now }).onConflictDoUpdate({ target: appConfig.key, set: { data, updatedBy: actor.id, updatedAt: now } });
  await writeAudit(db, { actorId: actor.id, action: "people.basis", entityType: "app_config", entityId: KEY, before, after: { what } });
  return clean;
}

/** 작업 배정: 공정별 필요 역량, 자동 배정 대상·차례 */
export async function saveAssignBasis(db: Db, actor: Actor, input: { processSkill: Record<string, string>; assignPool: string; assignOrder: string }, now = new Date()) {
  mustEdit(actor);
  if (!(input.assignPool in ASSIGN_POOLS)) throw new UserError("자동 배정 대상을 골라 주세요");
  if (!(input.assignOrder in ASSIGN_ORDERS)) throw new UserError("배정 차례를 골라 주세요");
  const cur = await loadPeopleBasis(db);
  const next = normPeopleBasis({ ...cur, processSkill: { ...cur.processSkill, ...input.processSkill }, assignPool: input.assignPool, assignOrder: input.assignOrder });
  const changed = Object.keys(next.processSkill).filter((p) => next.processSkill[p] !== cur.processSkill[p]);
  const what = [changed.length ? `공정 역량 ${changed.length}곳` : "", next.assignPool !== cur.assignPool ? `대상 ${ASSIGN_POOLS[next.assignPool]}` : "", next.assignOrder !== cur.assignOrder ? `차례 ${ASSIGN_ORDERS[next.assignOrder]}` : ""].filter(Boolean).join(", ");
  return put(db, actor, next, `작업 배정: ${what || "바꿈"}`, now);
}

/**
 * 역량 직무·단계: 직무 이름·차례·켜기(새 직무 더하기), 단계 이름·뜻, 작업 보드 거르기, 관제 실적 알림 건수.
 * 직무 키는 평가 기록과 묶여 있어 지우지 않고 끄기만 한다(지난 평가는 이력에 남음).
 */
export async function saveSkillBook(
  db: Db,
  actor: Actor,
  input: { skills: { key: string; label: string; on: boolean; order: number }[]; added: string[]; levels: Record<string, { label: string; can: string }>; boardFilter: string; rscAlertMin: number },
  now = new Date(),
) {
  mustEdit(actor);
  if (!(input.boardFilter in BOARD_FILTERS)) throw new UserError("작업 보드 거르기를 골라 주세요");
  if (!Number.isInteger(input.rscAlertMin) || input.rscAlertMin < 0 || input.rscAlertMin > 999) throw new UserError("관제 실적 알림 건수는 0~999로 적어 주세요(0 = 끔)");
  const cur = await loadPeopleBasis(db);
  const rows = input.skills.filter((x) => isSkill(x.key) && cur.skills.some((c) => c.key === x.key));
  for (const r of rows) if (!r.label.trim()) throw new UserError("직무 이름을 비울 수 없습니다. 안 쓰면 '켜기'를 끄세요");
  const ordered = rows.map((r, i) => ({ r, i })).sort((a, b) => (Number.isFinite(a.r.order) ? a.r.order : 999) - (Number.isFinite(b.r.order) ? b.r.order : 999) || a.i - b.i).map(({ r }) => r);
  const skills: SkillDef[] = ordered.map((r) => ({ key: r.key, label: r.label.trim(), on: r.on }));
  for (const c of cur.skills) if (!skills.some((x) => x.key === c.key)) skills.push(c);
  let n = Math.max(0, ...skills.map((x) => (/^x(\d+)$/.exec(x.key) ? Number(/^x(\d+)$/.exec(x.key)![1]) : 0)));
  for (const a of input.added.map((x) => x.trim()).filter(Boolean)) {
    if (skills.some((x) => x.label === a)) throw new UserError(`'${a}'${josa(a, "은")} 이미 있는 직무입니다`);
    skills.push({ key: `x${++n}`, label: a, on: true });
  }
  const labels = skills.map((x) => x.label);
  if (new Set(labels).size !== labels.length) throw new UserError("같은 이름의 직무가 둘 있습니다");
  if (!skills.some((x) => x.on)) throw new UserError("켠 직무가 하나는 있어야 합니다");
  const next = normPeopleBasis({ ...cur, skills, levels: input.levels, boardFilter: input.boardFilter, rscAlertMin: input.rscAlertMin });
  const off = cur.skills.filter((c) => c.on && !next.skills.find((x) => x.key === c.key)?.on).map((c) => c.label);
  const on = next.skills.filter((x) => x.on && !cur.skills.find((c) => c.key === x.key)?.on).map((x) => x.label);
  const what = [on.length ? `켬 ${on.join("·")}` : "", off.length ? `끔 ${off.join("·")}` : ""].filter(Boolean).join(", ");
  return put(db, actor, next, `역량 직무·단계${what ? `: ${what}` : ""}`, now);
}

/** 신입 온보딩·인사 평가·퇴직 점검 항목 이름(과 기한·누가) */
export async function saveItemTexts(db: Db, actor: Actor, which: "onboard" | "review" | "exit", input: Record<string, Record<string, string>>, now = new Date()) {
  mustEdit(actor);
  const cur = await loadPeopleBasis(db);
  const merged = Object.fromEntries(Object.entries(cur[which]).map(([k, v]) => [k, { ...v, ...(input[k] ?? {}) }]));
  const next = normPeopleBasis({ ...cur, [which]: merged });
  const name = { onboard: "신입 온보딩 항목", review: "인사 평가 항목", exit: "퇴직 점검 항목" }[which];
  return put(db, actor, next, name, now);
}

/**
 * 부서(대표 2026-12-20): 부서 이름 고치기·더하기·빼기, 직원마다 부서 고르기. 직원 칸이 '저절로'면 종사 업무 글로 맞춘다.
 * 키는 직원 부서와 묶여 있어 이름만 바뀌고, 뺀 부서에 있던 직원은 '저절로'로 돌아간다
 */
export async function saveDepts(db: Db, actor: Actor, input: { depts: { key: string; label: string; drop: boolean }[]; added: string[]; staffDept: Record<string, string> }, now = new Date()) {
  mustEdit(actor);
  const cur = await loadPeopleBasis(db);
  const depts = cur.depts
    .map((d) => {
      const x = input.depts.find((i) => i.key === d.key);
      return x ? (x.drop ? null : { key: d.key, label: x.label.trim() }) : d;
    })
    .filter((d): d is { key: string; label: string } => !!d);
  for (const d of depts) if (!d.label) throw new UserError("부서 이름을 비울 수 없습니다. 안 쓰면 '빼기'를 고르세요");
  let n = Math.max(0, ...cur.depts.map((x) => Number(x.key.slice(1)) || 0));
  for (const a of input.added.map((x) => x.trim()).filter(Boolean)) depts.push({ key: `d${++n}`, label: a });
  const labels = depts.map((x) => x.label);
  if (new Set(labels).size !== labels.length) throw new UserError("같은 이름의 부서가 둘 있습니다");
  const staffDept: Record<string, string> = {};
  for (const [u, k] of Object.entries(input.staffDept)) if (k === "" || depts.some((d) => d.key === k)) staffDept[u] = k;
  const next = normPeopleBasis({ ...cur, depts, staffDept });
  return put(db, actor, next, `부서: ${depts.map((d) => d.label).join("·")}`, now);
}

/** 연장수당 없는 직원(임원, 대표 2026-12-21): 고른 사람은 급여에 연장근로수당(야간 가산 포함)을 넣지 않는다(기본급에 포함) */
export async function saveNoOtPay(db: Db, actor: Actor, ids: string[], names: Record<string, string>, now = new Date()) {
  mustEdit(actor);
  const cur = await loadPeopleBasis(db);
  const next = normPeopleBasis({ ...cur, noOtPay: ids });
  const who = next.noOtPay.map((u) => names[u] ?? "").filter(Boolean).join("·");
  return put(db, actor, next, `연장수당 없는 직원(임원): ${who || "없음"}`, now);
}

/** 처음 한 번(대표 2026-12-21): 아직 고른 적이 없으면 대표가 말한 임원(허준수·정민섭)을 이름으로 찾아 넣는다. 그 뒤로는 설정에서 고친다 */
export async function seedNoOtPayTick(db: Db, now = new Date()) {
  const [c] = await db.select({ data: appConfig.data }).from(appConfig).where(eq(appConfig.key, KEY));
  const d = (c?.data ?? {}) as Record<string, unknown>;
  if ("noOtPay" in d) return 0;
  const { appUser } = await import("@/db/schema");
  const { inArray } = await import("drizzle-orm");
  const rows = await db.select({ id: appUser.id }).from(appUser).where(inArray(appUser.name, ["허준수", "정민섭"]));
  const cur = await loadStored(db);
  const next = normPeopleBasis({ ...cur, noOtPay: rows.map((r) => r.id) });
  await db
    .insert(appConfig)
    .values({ key: KEY, data: { ...cur, ...next, history: cur.history }, updatedAt: now })
    .onConflictDoUpdate({ target: appConfig.key, set: { data: { ...cur, ...next, history: cur.history }, updatedAt: now } });
  return rows.length;
}

/**
 * 사업주 지정과 분석용 월 인건비(대표 2026-12-23). 사업주는 '연장수당 없는 직원' 목록에서도 뺀다(급여대장에 없으므로)
 */
export async function saveOwner(db: Db, actor: Actor, input: { userId: string; pay: OwnerPay[] }, names: Record<string, string>, now = new Date()) {
  mustEdit(actor);
  const cur = await loadPeopleBasis(db);
  if (input.userId && !names[input.userId]) throw new UserError("사업주로 고른 사람을 찾을 수 없습니다");
  for (const p of input.pay) if (!/^\d{4}-\d{2}$/.test(p.from) || !(p.amount >= 0)) throw new UserError("적용 시작 달과 금액을 확인해 주세요");
  const owner = input.userId ? { userId: input.userId, pay: input.pay } : null;
  const next = normPeopleBasis({ ...cur, owner, noOtPay: cur.noOtPay.filter((u) => u !== input.userId) });
  const now1 = owner ? ownerPayOf(next.owner, now.toISOString().slice(0, 7)) : null;
  return put(db, actor, next, owner ? `사업주: ${names[owner.userId]}${now1 != null ? ` · 분석용 월 ${now1.toLocaleString("ko-KR")}원` : ""}` : "사업주 지정 없음", now);
}

const YM_RE = /^\d{4}-\d{2}$/;
const wonS = (n: number) => `${n.toLocaleString("ko-KR")}원`;

/**
 * 사업주 마지막 적용 저장(대표 2026-12-23 "적용 시작은 마지막만 나타나게"): 적은 달이 마지막 적용 달과 같으면 그 줄 금액 변경,
 * 뒤면 새 이력(그 줄이 마지막 적용), 앞이면 막음. 사업주를 바꾸거나 '지정 안 함'도 여기서
 */
export async function saveOwnerLatest(db: Db, actor: Actor, input: { userId: string; from: string; amount: number | null }, names: Record<string, string>, now = new Date()) {
  mustEdit(actor);
  const cur = await loadPeopleBasis(db);
  if (!input.userId) return put(db, actor, normPeopleBasis({ ...cur, owner: null }), "사업주 지정 없음", now);
  if (!names[input.userId]) throw new UserError("사업주로 고른 사람을 찾을 수 없습니다");
  const pay = cur.owner?.userId === input.userId ? [...cur.owner.pay] : [];
  const last = pay.at(-1);
  let what = `사업주: ${names[input.userId]}`;
  if (input.from || input.amount != null) {
    if (!YM_RE.test(input.from) || input.amount == null || !(input.amount >= 0)) throw new UserError("적용 시작 달과 월 금액을 함께 적어 주세요");
    if (last && input.from < last.from) throw new UserError(`적용 시작 달은 마지막 적용 달(${last.from})보다 앞설 수 없습니다. 지난 이력은 이력 보기에서 고칩니다`);
    if (last && input.from === last.from) {
      if (last.amount !== input.amount) what += ` · ${last.from} 분석용 월 ${wonS(last.amount)} → ${wonS(input.amount)}(변경)`;
      pay[pay.length - 1] = { from: last.from, amount: input.amount };
    } else {
      pay.push({ from: input.from, amount: input.amount });
      what += ` · ${input.from}부터 분석용 월 ${wonS(input.amount)}(새 적용)`;
    }
  }
  const owner: OwnerSetting = { userId: input.userId, pay };
  return put(db, actor, normPeopleBasis({ ...cur, owner, noOtPay: cur.noOtPay.filter((u) => u !== input.userId) }), what, now);
}

/**
 * 사업주 지난 이력 고치기(대표 2026-12-23 "가능하도록 하되 까다로운 조건"): 대표만, 까닭 필수(5자 이상), 앱 비밀번호 다시,
 * 마지막 줄은 여기서 고치지 않음, 적용 달은 앞뒤 적용 달 사이로만. 바꾼 이력에 남아 되돌릴 수 있다
 */
export async function editOwnerPast(db: Db, actor: Actor, input: { from: string; newFrom: string; amount: number; reason: string; password: string }, now = new Date()) {
  mustEdit(actor);
  if (!actor.roles.includes("owner")) throw new UserError("지난 이력은 대표만 고칩니다");
  const reason = input.reason.trim();
  if (reason.length < 5) throw new UserError("고치는 까닭을 5자 이상 적어 주세요");
  const { checkPassword } = await import("@/modules/platform/server-vault");
  await checkPassword(db, actor, input.password, "people.owner_past", KEY);
  const cur = await loadPeopleBasis(db);
  const pay = [...(cur.owner?.pay ?? [])];
  const i = pay.findIndex((p) => p.from === input.from);
  if (i < 0) throw new UserError("고칠 이력 줄을 찾을 수 없습니다. 화면을 새로 고쳐 주세요");
  if (i === pay.length - 1) throw new UserError("마지막 적용 줄은 위 칸에서 고칩니다");
  if (!YM_RE.test(input.newFrom) || !(input.amount >= 0)) throw new UserError("적용 시작 달과 월 금액을 확인해 주세요");
  const prev = pay[i - 1];
  const next = pay[i + 1];
  if ((prev && input.newFrom <= prev.from) || input.newFrom >= next.from)
    throw new UserError(`적용 시작 달은 ${prev ? `${prev.from}보다 뒤, ` : ""}${next.from}보다 앞이어야 합니다`);
  const old = pay[i];
  if (old.from === input.newFrom && old.amount === input.amount) throw new UserError("바뀐 것이 없습니다");
  pay[i] = { from: input.newFrom, amount: input.amount };
  const owner: OwnerSetting = { userId: cur.owner!.userId, pay };
  return put(db, actor, normPeopleBasis({ ...cur, owner }), `사업주 지난 이력 고침: ${old.from} 월 ${wonS(old.amount)} → ${input.newFrom} 월 ${wonS(input.amount)} (까닭: ${reason.slice(0, 200)})`, now);
}

/**
 * 처음 한 번(대표 2026-12-23 "1~6번까지 제안대로 진행"): 대표 정민섭을 사업주로, 그 사람의 가장 늦게 서명한 근로계약서 월 임금(기본급 + 고정 수당)을
 * 계약 시작 달부터의 분석용 월 인건비 첫 값으로 넣고, '연장수당 없는 직원' 목록에서 뺀다. 그 뒤로는 설정에서 고친다.
 * 같이: 근로계약서로 관리·감독자가 된 직원도 그 목록에서 뺀다(계약서 기준으로 계산, 대표 12-23 "추천대로") — 매번 확인.
 */
export async function seedOwnerTick(db: Db, now = new Date()) {
  const [c] = await db.select({ data: appConfig.data }).from(appConfig).where(eq(appConfig.key, KEY));
  const d = (c?.data ?? {}) as Record<string, unknown>;
  const cur = await loadStored(db);
  let next: PeopleBasis = pick(cur);
  let n = 0;
  const { appUser, staffDocument } = await import("@/db/schema");
  const { and, desc } = await import("drizzle-orm");
  if (!d.ownerSeeded) {
    const [u] = await db.select({ id: appUser.id }).from(appUser).where(eq(appUser.name, "정민섭"));
    let owner: OwnerSetting | null = null;
    if (u) {
      const [doc] = await db
        .select({ terms: staffDocument.terms })
        .from(staffDocument)
        .where(and(eq(staffDocument.userId, u.id), eq(staffDocument.kind, "contract"), eq(staffDocument.status, "signed")))
        .orderBy(desc(staffDocument.signedAt))
        .limit(1);
      const t = doc?.terms as { basePay?: number; payType?: string; startOn?: string; allowances?: { amount: number }[] } | undefined;
      const amount = t && t.payType === "monthly" ? Number(t.basePay ?? 0) + (t.allowances ?? []).reduce((a, x) => a + (Number(x.amount) || 0), 0) : 0;
      owner = { userId: u.id, pay: amount ? [{ from: (t?.startOn ?? now.toISOString()).slice(0, 7), amount }] : [] };
    }
    next = normPeopleBasis({ ...next, owner, noOtPay: next.noOtPay.filter((x) => x !== owner?.userId) });
    n++;
  }
  if (next.noOtPay.length) {
    const docs = await db
      .select({ u: staffDocument.userId, terms: staffDocument.terms })
      .from(staffDocument)
      .where(and(eq(staffDocument.kind, "contract"), eq(staffDocument.status, "signed")))
      .orderBy(desc(staffDocument.signedAt));
    const latest = new Map<string, unknown>();
    for (const r of docs) if (!latest.has(r.u)) latest.set(r.u, r.terms);
    const keep = next.noOtPay.filter((u) => !(latest.get(u) as { supervisor?: unknown } | undefined)?.supervisor);
    if (keep.length !== next.noOtPay.length) {
      next = normPeopleBasis({ ...next, noOtPay: keep });
      n++;
    }
  }
  if (!n) return 0;
  const data: Stored = { ...cur, ...next, history: cur.history, ownerSeeded: true };
  await db.insert(appConfig).values({ key: KEY, data, updatedAt: now }).onConflictDoUpdate({ target: appConfig.key, set: { data, updatedAt: now } });
  return n;
}

const RESET: Record<PeoplePart | "assign" | "skillBook", string> = {
  assign: "작업 배정을 처음 값으로",
  skillBook: "역량 직무·단계를 처음 값으로",
  skills: "역량 직무를 처음 값으로",
  levels: "역량 단계 이름을 처음 값으로",
  boardFilter: "작업 보드 거르기를 처음 값으로",
  rscAlertMin: "관제 실적 알림을 처음 값으로",
  processSkill: "공정 역량을 처음 값으로",
  assignPool: "자동 배정 대상을 처음 값으로",
  assignOrder: "배정 차례를 처음 값으로",
  onboard: "신입 온보딩 항목을 처음 값으로",
  review: "인사 평가 항목을 처음 값으로",
  exit: "퇴직 점검 항목을 처음 값으로",
  depts: "부서 목록·직원 부서를 처음 값으로",
  staffDept: "직원 부서를 저절로(종사 업무)로",
  noOtPay: "연장수당 없는 직원(임원)을 비움",
  owner: "사업주 지정·분석용 인건비를 비움",
};
export type PeopleReset = keyof typeof RESET;
export const isPeopleReset = (s: string): s is PeopleReset => s in RESET;

export async function resetPeopleBasis(db: Db, actor: Actor, which: PeopleReset, now = new Date()) {
  const cur = await loadPeopleBasis(db);
  const def = defaultPeopleBasis();
  // 직무 목록을 처음 값으로 돌려도 설정에서 더한 직무는 끈 채로 남긴다(평가 기록과 묶임)
  const keepAdded = (s: PeopleBasis["skills"]) => [...s, ...cur.skills.filter((c) => !s.some((x) => x.key === c.key)).map((c) => ({ ...c, on: false }))];
  const next =
    which === "assign"
      ? { ...cur, processSkill: def.processSkill, assignPool: def.assignPool, assignOrder: def.assignOrder }
      : which === "skillBook"
        ? { ...cur, skills: keepAdded(def.skills), levels: def.levels, boardFilter: def.boardFilter, rscAlertMin: def.rscAlertMin }
        : which === "skills"
          ? { ...cur, skills: keepAdded(def.skills) }
          : which === "depts"
            ? { ...cur, depts: def.depts, staffDept: {} }
            : { ...cur, [which]: def[which] };
  return put(db, actor, next, RESET[which], now);
}

/** 이력 한 줄 되돌리기: 그 바꿈이 바꾼 칸만 바로 전 값으로 */
export async function revertPeopleBasis(db: Db, actor: Actor, at: string, now = new Date()) {
  const d = await loadStored(db);
  const h = d.history.find((x) => x.at === at);
  if (!h) throw new UserError("되돌릴 이력을 찾지 못했습니다. 화면을 새로 고쳐 주세요");
  return put(db, actor, { ...pick(d), ...h.before }, `되돌림: ${h.what}`, now);
}
