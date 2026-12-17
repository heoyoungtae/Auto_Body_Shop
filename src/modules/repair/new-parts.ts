// 임시 부위(대표 2026-12-03 "견적 쓰다가 막히면 바로 처리해야"): 목록에 없는 부위를 견적 중에 바로 넣는다.
// 새 이름은 늘 가장 가까운 큰 부위(BODY_PARTS)의 세부 부위로 붙는다. 그래서 차 그림·고객 승인·작업자용 견적표·
// 테크베이 문장 읽기는 그 큰 부위 기준으로 지금처럼 움직이고, 부위 뜻(새 id)은 생기지 않는다.
// 세부 부위 목록(기본 + 설정에서 더한 것)에 없는 이름은 '새로 적은 부위'로 모아 공장장·대표가 정리한다:
// 세부 부위 목록에 올리기 · 있는 이름으로 합치기 · 적용 그만하기(대표 2026-12-08 이름, 예전 '그대로 두기').
// 정식 부위(큰 부위) 더하기·요청은 받지 않는다(대표 2026-12-10). 예전 '정식 부위 요청' 표시(requested)는 저장값에만 남고 쓰지 않는다.
// 적용 그만한 이름은 '적용 그만한 이름' 목록에서 보고 되살린다.
import { and, count, eq, isNotNull, max } from "drizzle-orm";
import type { Db } from "@/db/client";
import { appConfig, roDamage } from "@/db/schema";
import { can } from "@/modules/auth/permissions";
import type { Role } from "@/modules/auth/roles";
import { writeAudit } from "@/modules/platform/audit";
import { UserError } from "@/modules/platform/errors";
import { BODY_PARTS, isPart, partLabel, partName } from "./body-map";
import { partsIn } from "./damage-text";
import { partsInLine } from "./line-damage";
import { loadSubParts, saveSubParts, subPartsOf, SUB_PART_MAX, type SubPartExtras } from "./sub-parts";
import { josa } from "@/modules/platform/josa";
import { loadAliases, saveAliases } from "./sub-names";

const KEY = "body.new_parts";
export const NEW_PART_MAX = 40;
const squash = (s: string) => s.replace(/\s+/g, "");
/** 부위+이름 한 쌍의 열쇠(빈칸 무시) */
export const newPartKey = (part: string, name: string) => `${part}:${squash(name)}`;

/** 이름 다듬기(앞뒤 빈칸·겹친 빈칸, 40자) */
export const cleanNewName = (raw: string) => raw.trim().replace(/\s+/g, " ").slice(0, NEW_PART_MAX);

/**
 * 견적에서 새 부위를 넣을 때 걸리는 것(없으면 null).
 * - 이름이 큰 부위 그 자체면 막는다(그 부위 번호를 쓰면 된다)
 * - 이름에 다른 큰 부위 낱말이 들어 있으면(예: 앞범퍼를 골랐는데 'A필러') 같은 부위가 두 번 생기지 않게 먼저 알린다.
 *   다만 '휠 하우스 몰딩'처럼 낱말만 겹치는 다른 부품일 수 있어 soft: '그대로 넣기'를 체크하면 넣는다(견적을 멈추지 않게)
 */
export function newPartProblem(part: string, name: string): { msg: string; soft: boolean } | null {
  if (!isPart(part)) return { msg: "차 그림에서 가장 가까운 부위를 눌러 주세요", soft: false };
  if (!name) return { msg: "새 부위 이름을 적어 주세요(예: C필러, 사이드 가니시)", soft: false };
  const n = squash(name).toLowerCase();
  const same = (id: string) => [BODY_PARTS.find((b) => b.id === id)!.label, partLabel(id)].map((x) => squash(x).toLowerCase());
  const self = BODY_PARTS.find((b) => same(b.id).includes(n)) ?? (same(part).some((x) => x.includes(n)) ? { id: part } : null);
  if (self) return { msg: `'${name}'${josa(name, "은")} 이미 있는 부위입니다. 차 그림에서 ${partLabel(self.id)}${josa(partLabel(self.id), "을")} 고른 뒤 '공임·외주·기타 항목 넣기'로 줄을 넣으세요`, soft: false };
  const tail = " 다른 부품이면 '그대로 넣기'를 체크하고 다시 누르세요";
  const said = partsInLine(name);
  if (said.length && !said.includes(part)) return { msg: `'${name}'에 이미 있는 부위(${said.map(partLabel).join(", ")}) 이름이 들어 있습니다. 그 부위면 차 그림에서 그 부위를 고르세요.${tail}`, soft: true };
  // 좌우·앞뒤 없이 부위 낱말만 적은 경우(예: 'A필러'): 고른 부위 이름을 앞에 붙여 읽어 그 부위가 아니면 알린다('펜더 몰딩'은 앞펜더를 골랐으면 통과)
  if (!said.length && partsIn(name).issues.length) {
    const again = partsIn(`${partLabel(part)} ${name}`);
    if (again.issues.length || again.parts.some((x) => x !== part)) return { msg: `'${name}'에 이미 있는 부위 이름이 들어 있습니다. 그 부위면 차 그림에서 그 부위(운전석·조수석, 앞·뒤)를 고르세요.${tail}`, soft: true };
  }
  return null;
}

/** 세부 부위 목록(기본 + 설정에서 더한 것)에 있는 이름인가 */
export const isListedSub = (extras: SubPartExtras, part: string, name: string) => subPartsOf(extras, part).some((s) => squash(s) === squash(name));

type State = { requested: string[]; kept: string[] };
async function loadState(db: Db): Promise<State> {
  const [c] = await db.select().from(appConfig).where(eq(appConfig.key, KEY));
  const d = (c?.data ?? {}) as Partial<State>;
  const arr = (v: unknown) => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : []);
  return { requested: arr(d.requested), kept: arr(d.kept) };
}
async function saveState(db: Db, actorId: string, s: State) {
  await db
    .insert(appConfig)
    .values({ key: KEY, data: s, updatedBy: actorId, updatedAt: new Date() })
    .onConflictDoUpdate({ target: appConfig.key, set: { data: s, updatedBy: actorId, updatedAt: new Date() } });
}

export type NewPartRow = { part: string; name: string; label: string; uses: number; lastAt: Date | null; options: string[] };

/** 새로 적은 부위: 진단·견적에서 적었는데 세부 부위 목록에 없는 이름(적용 그만한 것 빼고) */
export async function listNewParts(db: Db): Promise<NewPartRow[]> {
  return (await collectNewParts(db)).fresh;
}

/** 적용 그만한 이름(기록에 남아 있는 것만). 되살리면 '새로 적은 부위'로 돌아간다 */
export async function listStoppedParts(db: Db): Promise<NewPartRow[]> {
  return (await collectNewParts(db)).stopped;
}

async function collectNewParts(db: Db): Promise<{ fresh: NewPartRow[]; stopped: NewPartRow[] }> {
  const [rows, extras, st] = await Promise.all([
    db
      .select({ part: roDamage.part, name: roDamage.subPart, uses: count(), lastAt: max(roDamage.createdAt) })
      .from(roDamage)
      .where(isNotNull(roDamage.subPart))
      .groupBy(roDamage.part, roDamage.subPart),
    loadSubParts(db),
    loadState(db),
  ]);
  const out = new Map<string, NewPartRow>();
  for (const r of rows) {
    const name = (r.name ?? "").trim();
    if (!name || !isPart(r.part) || isListedSub(extras, r.part, name)) continue;
    const k = newPartKey(r.part, name);
    const had = out.get(k);
    if (had) {
      // 빈칸만 다른 이름은 한 줄로. 보이는 이름은 많이 쓴 쪽(같으면 빈칸 있는 쪽)
      if (Number(r.uses) > had.uses || (Number(r.uses) === had.uses && name.length > had.name.length)) {
        had.name = name;
        had.label = partName(r.part, name);
      }
      had.uses += Number(r.uses);
      if (r.lastAt && (!had.lastAt || r.lastAt > had.lastAt)) had.lastAt = r.lastAt;
      continue;
    }
    out.set(k, { part: r.part, name, label: partName(r.part, name), uses: Number(r.uses), lastAt: r.lastAt ?? null, options: subPartsOf(extras, r.part) });
  }
  const all = [...out.entries()].sort(([, a], [, b]) => (b.lastAt?.getTime() ?? 0) - (a.lastAt?.getTime() ?? 0));
  return { fresh: all.filter(([k]) => !st.kept.includes(k)).map(([, r]) => r), stopped: all.filter(([k]) => st.kept.includes(k)).map(([, r]) => r) };
}

/** 이 이름이 이번에 처음 쓰이는가(목록에 없고, 앞서 진단 줄에 적힌 적도 없음) — 처음일 때만 알린다 */
export async function isFirstUse(db: Db, part: string, name: string): Promise<boolean> {
  if (isListedSub(await loadSubParts(db), part, name)) return false;
  const rows = await db.select({ name: roDamage.subPart }).from(roDamage).where(and(eq(roDamage.part, part), isNotNull(roDamage.subPart)));
  return !rows.some((r) => squash(r.name ?? "") === squash(name));
}

export type SettleAction = "promote" | "merge" | "keep" | "restore";
const ACTIONS: SettleAction[] = ["promote", "merge", "keep", "restore"];
export const isSettleAction = (s: string): s is SettleAction => (ACTIONS as string[]).includes(s);

/**
 * 정리(공장장·대표).
 * promote: 그 부위 세부 부위 목록에 올린다(다음부터 진단 '세부 부위' 목록에 나옴, 기록은 그대로)
 * merge: 같은 부위의 있는 이름으로 합친다(그 이름을 적은 진단 줄의 세부 부위를 바꿈. 견적 줄 이름·금액은 그대로).
 *        다른 말 표(이 부위만)에도 넣어 다음부터 같은 이름이 표준 이름으로 바뀐다(테크베이 글은 바로, 직원이 친 것은 알림)
 * keep: 적용 그만하기(정리 목록에서 뺀다. 진단·견적 기록은 그대로. 같은 이름을 또 적어도 다시 나오지 않음)
 * restore: 적용 그만한 이름 되살리기('새로 적은 부위' 목록으로 돌아감)
 */
export async function settleNewPart(db: Db, actor: { id: string; roles: readonly Role[] }, input: { part: string; name: string; action: string; target?: string }) {
  if (!can(actor, "diag.confirm")) throw new UserError("새로 적은 부위는 공장장·대표가 정리합니다");
  const name = cleanNewName(input.name);
  if (!isPart(input.part) || !name) throw new UserError("정리할 부위를 다시 골라 주세요");
  if (!isSettleAction(input.action)) throw new UserError("정리 방법을 골라 주세요");
  const part = input.part;
  const k = newPartKey(part, name);
  const label = partName(part, name);
  const st = await loadState(db);
  if (input.action === "promote") {
    const extras = await loadSubParts(db);
    const now = extras[part] ?? [];
    if (now.length >= SUB_PART_MAX) throw new UserError(`${partLabel(part)}에는 세부 부위를 ${SUB_PART_MAX}개까지 더합니다. 설정에서 안 쓰는 이름을 먼저 빼세요`);
    await saveSubParts(db, actor, part, [...now, name].join("\n"));
    await saveState(db, actor.id, { requested: st.requested.filter((x) => x !== k), kept: st.kept });
    return `${label}${josa(label, "을")} ${partLabel(part)} 세부 부위 목록에 올렸습니다. 다음부터 진단 '세부 부위' 목록에 나옵니다`;
  }
  if (input.action === "merge") {
    const target = (input.target ?? "").trim();
    const extras = await loadSubParts(db);
    if (!target || !isListedSub(extras, part, target)) throw new UserError("합칠 이름을 목록에서 골라 주세요");
    const rows = await db.select({ id: roDamage.id, name: roDamage.subPart }).from(roDamage).where(and(eq(roDamage.part, part), isNotNull(roDamage.subPart)));
    const hit = rows.filter((r) => squash(r.name ?? "") === squash(name));
    for (const r of hit) await db.update(roDamage).set({ subPart: target, updatedAt: new Date() }).where(eq(roDamage.id, r.id));
    await saveState(db, actor.id, { requested: st.requested.filter((x) => x !== k), kept: st.kept });
    // 다음부터 같은 이름을 적으면 표준 이름으로 바꾸게 '다른 말 → 표준 말' 표(이 부위만)에 넣는다(대표 2026-12-17)
    const al = await loadAliases(db);
    const names = [...al.names.filter((r) => !(r.part === part && squash(r.from) === squash(name))), { part, from: name, to: target }];
    await saveAliases(db, actor, { ...al, names });
    await writeAudit(db, { actorId: actor.id, action: "repair.new_part_merge", entityType: "app_config", entityId: KEY, before: { name, count: hit.length }, after: { name: target } });
    return `${label} ${hit.length}건을 ${partName(part, target)}${josa(partName(part, target), "으로")} 합쳤습니다. 다음부터 '${name}'${josa(name, "을")} 적으면 '${target}'${josa(target, "으로")} 바꾸라고 알립니다(다른 말 표에 넣음). 견적 줄 이름·금액은 그대로입니다`;
  }
  if (input.action === "restore") {
    if (st.kept.includes(k)) await saveState(db, actor.id, { requested: st.requested, kept: st.kept.filter((x) => x !== k) });
    await writeAudit(db, { actorId: actor.id, action: "repair.new_part_restore", entityType: "app_config", entityId: KEY, after: { part, name } });
    return `${label}${josa(label, "을")} 되살렸습니다. 다시 '새로 적은 부위' 목록에서 정리합니다`;
  }
  await saveState(db, actor.id, { requested: st.requested.filter((x) => x !== k), kept: st.kept.includes(k) ? st.kept : [...st.kept, k] });
  await writeAudit(db, { actorId: actor.id, action: "repair.new_part_keep", entityType: "app_config", entityId: KEY, after: { part, name } });
  return `${label}${josa(label, "을")} 적용 그만했습니다. 정리 목록에서만 빠지고 진단·견적 기록은 그대로입니다. 아래 '적용 그만한 이름'에서 되살릴 수 있습니다`;
}
