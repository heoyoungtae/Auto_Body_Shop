// 법령 근거 업무 분야(대표 2026-12-24 "운영에 필요한 카테고리를 잘 구성하여 관련 법령을 빨리 찾아 볼 수 있게"):
// 법령이 아니라 조문 단위로 나눈다(근로기준법·소득세법은 여러 일에 걸침). 처음 값은 법령 종류 + 그 조를 쓰는 앱 글의 낱말로 정하고,
// 대표가 법령 한 개 화면에서 조문마다 고친다(app_config 'law.areas', 고친 값이 이긴다).
import { eq } from "drizzle-orm";
import type { Db } from "@/db/client";
import { appConfig } from "@/db/schema";
import { writeAudit } from "@/modules/platform/audit";
import { UserError } from "@/modules/platform/errors";
import { baseLawOf, citeKey, lawKeyOf } from "./cite";
import type { LawRef } from "./refs-build";

import { isLawArea, type LawArea } from "./areas-names";
export { LAW_AREAS, isLawArea, type LawArea } from "./areas-names";

/** 법령(시행령·시행규칙은 본법 이름으로) → 처음 분야 */
const BY_LAW: [RegExp, LawArea][] = [
  [/근로자퇴직급여/, "retire"],
  [/^근로기준법$|기간제|단시간|채용절차|출입국관리|외국인근로자|남녀고용평등|고용상연령차별/, "hire"],
  [/최저임금|국민연금|국민건강보험|고용보험|산업재해보상|노인장기요양|보험료징수/, "pay"],
  [/^소득세법$|법인세|부가가치세|조세특례|국세기본|지방세|국세징수|상법/, "tax"],
  [/자동차|정비|대기환경|폐기물|소방/, "repair"],
  [/산업안전|중대재해|화학물질|위험물/, "safety"],
  [/개인정보|정보통신망|전자상거래|소비자/, "privacy"],
];

/** 여러 일에 걸친 법령은 그 조를 쓰는 앱 글로 나눈다 */
const RETIRE_WORDS = /퇴직/;
const PAY_WORDS = /임금|급여|수당|평균임금|근로소득|간이세액|비과세|원천징수|연말정산|보험료/;

export function lawAreaOf(law: string): LawArea[] {
  const k = lawKeyOf(baseLawOf(law));
  for (const [re, a] of BY_LAW) if (re.test(k)) return [a];
  return [];
}

/** 조문의 처음 분야: 법령 분야 + (근로기준법·소득세법·지방세법이면) 앱 글 낱말 */
export function defaultArtAreas(law: string, places: { where: string; text: string }[]): LawArea[] {
  const base = lawAreaOf(law);
  const k = lawKeyOf(baseLawOf(law));
  if (!/^(근로기준법|소득세법|지방세법)$/.test(k)) return base;
  const text = places.map((p) => `${p.where} ${p.text}`).join("\n");
  const out = new Set<LawArea>();
  if (RETIRE_WORDS.test(text)) out.add("retire");
  if (PAY_WORDS.test(text) && !(k === "지방세법" && out.has("retire"))) out.add("pay");
  if (!out.size) base.forEach((a) => out.add(a));
  return [...out];
}

const CFG = "law.areas";
type Cfg = Record<string, LawArea[]>;

export async function loadLawAreaEdits(db: Db): Promise<Cfg> {
  const [r] = await db.select({ data: appConfig.data }).from(appConfig).where(eq(appConfig.key, CFG));
  return (r?.data as Cfg | undefined) ?? {};
}

/** 법령 근거 조문마다 분야(고친 값 우선) */
export function artAreas(refs: LawRef[], edits: Cfg) {
  const out: Record<string, Record<string, LawArea[]>> = {};
  for (const r of refs) (out[r.law] ??= {})[r.jo] = edits[citeKey(r.law, r.jo)] ?? defaultArtAreas(r.law, r.places);
  return out;
}

/** 대표가 조문 분야를 고침. 처음 값과 같으면 고친 기록을 지운다 */
export async function saveArtAreas(db: Db, actor: { id: string; roles: string[] }, ref: LawRef, areas: string[]) {
  if (!actor.roles.includes("owner")) throw new UserError("분야는 대표가 고칩니다");
  const pick = areas.filter(isLawArea);
  const cfg = await loadLawAreaEdits(db);
  const key = citeKey(ref.law, ref.jo);
  const def = defaultArtAreas(ref.law, ref.places);
  const same = pick.length === def.length && pick.every((a) => def.includes(a));
  const next = { ...cfg };
  if (same) delete next[key];
  else next[key] = pick;
  await db
    .insert(appConfig)
    .values({ key: CFG, data: next, updatedBy: actor.id, updatedAt: new Date() })
    .onConflictDoUpdate({ target: appConfig.key, set: { data: next, updatedBy: actor.id, updatedAt: new Date() } });
  await writeAudit(db, { actorId: actor.id, action: "law.areas", entityType: "config", entityId: CFG, after: { key, areas: pick } });
}
