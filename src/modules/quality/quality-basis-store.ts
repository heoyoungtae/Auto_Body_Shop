// 품질·안전·설비 기준 저장·불러오기(app_config 'quality.basis'). 바꿀 때마다 이력을 남기고, 이력 한 줄을 되돌릴 수 있다.
import { eq } from "drizzle-orm";
import type { Db } from "@/db/client";
import { appConfig, fiveSZone } from "@/db/schema";
import { can } from "@/modules/auth/permissions";
import type { Role } from "@/modules/auth/roles";
import { writeAudit } from "@/modules/platform/audit";
import { UserError } from "@/modules/platform/errors";
import { CHEM_CATEGORIES } from "@/modules/safety/rules";
import { DAILY_MAX, DEFAULT_QUALITY_BASIS, normQualityBasis, type QualityBasis } from "./quality-basis";

const KEY = "quality.basis";
const HISTORY_MAX = 50;
type Actor = { id: string; roles: readonly Role[] };
export type QualityBasisHistory = { at: string; by: string; what: string; before: Partial<QualityBasis> };
type Stored = QualityBasis & { history: QualityBasisHistory[] };
const PARTS = ["zones", "daily", "survey", "ppe"] as const;
export type QualityPart = (typeof PARTS)[number];
export const isQualityPart = (s: string): s is QualityPart => (PARTS as readonly string[]).includes(s);

async function loadStored(db: Db): Promise<Stored> {
  const [c] = await db.select({ data: appConfig.data }).from(appConfig).where(eq(appConfig.key, KEY));
  const d = (c?.data ?? {}) as Record<string, unknown>;
  const history = (Array.isArray(d.history) ? d.history : []).filter((h): h is QualityBasisHistory => !!h && typeof h === "object" && typeof (h as QualityBasisHistory).at === "string");
  return { ...normQualityBasis(d), history };
}

const pick = (d: QualityBasis): QualityBasis => ({ zones: d.zones, daily: d.daily, survey: d.survey, ppe: d.ppe });

/** 지금 품질·안전·설비 기준(저장한 것이 없으면 처음 값) */
export async function loadQualityBasis(db: Db): Promise<QualityBasis> {
  return pick(await loadStored(db));
}

export async function qualityBasisHistory(db: Db) {
  return (await loadStored(db)).history.slice().reverse();
}

export const isDefaultQuality = (b: QualityBasis, k: QualityPart) => JSON.stringify(b[k]) === JSON.stringify(DEFAULT_QUALITY_BASIS[k]);

const mustEdit = (actor: Actor) => {
  if (!can(actor, "settings.edit")) throw new UserError("품질·안전 기준은 대표가 바꿉니다(권한표 '설정 바꾸기')");
};

async function put(db: Db, actor: Actor, next: QualityBasis, what: string, now: Date) {
  mustEdit(actor);
  const d = await loadStored(db);
  const cur = pick(d);
  const clean = normQualityBasis(next as unknown as Record<string, unknown>);
  const before: Partial<QualityBasis> = {};
  for (const k of PARTS) if (JSON.stringify(clean[k]) !== JSON.stringify(cur[k])) (before as Record<string, unknown>)[k] = cur[k];
  if (!Object.keys(before).length) throw new UserError("바뀐 것이 없습니다");
  const last = d.history.at(-1)?.at;
  const at = last && Date.parse(last) >= now.getTime() ? new Date(Date.parse(last) + 1).toISOString() : now.toISOString();
  const data: Stored = { ...clean, history: [...d.history, { at, by: actor.id, what, before }].slice(-HISTORY_MAX) };
  await db.insert(appConfig).values({ key: KEY, data, updatedBy: actor.id, updatedAt: now }).onConflictDoUpdate({ target: appConfig.key, set: { data, updatedBy: actor.id, updatedAt: now } });
  // 5S 구역 표(five_s_zone)의 이름도 맞춘다(구역 화면·설비 구역이 같은 이름을 쓰게)
  if (before.zones) for (const [code, name] of Object.entries(clean.zones)) await db.update(fiveSZone).set({ name }).where(eq(fiveSZone.code, code));
  await writeAudit(db, { actorId: actor.id, action: "quality.basis", entityType: "app_config", entityId: KEY, before, after: { what } });
  return clean;
}

/** 3정5S 구역 이름(기호 A~H는 그대로) */
export async function saveZoneNames(db: Db, actor: Actor, input: Record<string, string>, now = new Date()) {
  mustEdit(actor);
  const cur = await loadQualityBasis(db);
  if (Object.values(input).some((v) => !v.trim())) throw new UserError("구역 이름을 비울 수 없습니다");
  return put(db, actor, { ...cur, zones: { ...cur.zones, ...input } }, "3정5S 구역 이름", now);
}

/** 5S 일일 점검 항목: 한 줄에 하나 */
export async function saveDailyItems(db: Db, actor: Actor, raw: string, now = new Date()) {
  mustEdit(actor);
  const lines = [...new Set(raw.split(/\r?\n/).map((s) => s.trim()).filter(Boolean))];
  if (!lines.length) throw new UserError("점검 항목을 한 개 이상 적어 주세요");
  if (lines.length > DAILY_MAX) throw new UserError(`점검 항목은 ${DAILY_MAX}개까지입니다`);
  const cur = await loadQualityBasis(db);
  return put(db, actor, { ...cur, daily: lines }, `5S 일일 점검 항목 ${lines.length}개`, now);
}

/** 만족도 설문 문항 글(문항 수·불만 분류는 그대로) */
export async function saveSurveyTexts(db: Db, actor: Actor, texts: string[], now = new Date()) {
  mustEdit(actor);
  if (texts.some((t) => !t.trim())) throw new UserError("문항을 비울 수 없습니다");
  const cur = await loadQualityBasis(db);
  return put(db, actor, { ...cur, survey: cur.survey.map((q, i) => texts[i]?.trim() || q) }, "만족도 설문 문항", now);
}

/** 화학물질 분류별 기본 보호구(넘어온 분류만 바꿈) */
export async function savePpe(db: Db, actor: Actor, input: Record<string, string[]>, now = new Date()) {
  mustEdit(actor);
  if (Object.keys(input).some((c) => !(CHEM_CATEGORIES as readonly string[]).includes(c))) throw new UserError("화학물질 분류를 찾지 못했습니다");
  const cur = await loadQualityBasis(db);
  const next = { ...cur.ppe, ...input };
  const changed = Object.keys(next).filter((c) => JSON.stringify(next[c]) !== JSON.stringify(cur.ppe[c]));
  return put(db, actor, { ...cur, ppe: next }, `기본 보호구: ${changed.join(", ") || "바꿈"}`, now);
}

const RESET: Record<QualityPart, string> = {
  zones: "3정5S 구역 이름을 처음 값으로",
  daily: "5S 일일 점검 항목을 처음 값으로",
  survey: "만족도 설문 문항을 처음 값으로",
  ppe: "기본 보호구를 처음 값으로",
};

export async function resetQualityBasis(db: Db, actor: Actor, which: QualityPart, now = new Date()) {
  const cur = await loadQualityBasis(db);
  return put(db, actor, { ...cur, [which]: DEFAULT_QUALITY_BASIS[which] }, RESET[which], now);
}

/** 이력 한 줄 되돌리기: 그 바꿈이 바꾼 칸만 바로 전 값으로 */
export async function revertQualityBasis(db: Db, actor: Actor, at: string, now = new Date()) {
  const d = await loadStored(db);
  const h = d.history.find((x) => x.at === at);
  if (!h) throw new UserError("되돌릴 이력을 찾지 못했습니다. 화면을 새로 고쳐 주세요");
  return put(db, actor, { ...pick(d), ...h.before }, `되돌림: ${h.what}`, now);
}
