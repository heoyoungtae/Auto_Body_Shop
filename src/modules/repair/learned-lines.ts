// 차종별 배운 줄(대표 2026-12-24 카드 '바로 넣고 배운 줄 딱지'): 발급한 견적에서 사람이 손으로 더한 탈부착 줄을
// 그 차종·그 부위·그 작업으로 기억해 다음 같은 차종 견적(예상 견적 포함)에 바로 넣고 '배운 줄' 딱지를 붙인다.
// 같은 차종 견적에서 직원이 두 번(수리 건 둘) 지우면 끈다. 설정 › 견적 자동 규칙 › 차종별 배운 줄에서 보고 켜고 끄고 지운다.
import { asc, eq, gte, inArray, and } from "drizzle-orm";
import type { Db } from "@/db/client";
import {
  appConfig,
  estimate,
  estimateLine,
  repairOrder,
  roDamage,
  vehicle,
} from "@/db/schema";
import { can } from "@/modules/auth/permissions";
import type { Role } from "@/modules/auth/roles";
import { writeAudit } from "@/modules/platform/audit";
import { UserError } from "@/modules/platform/errors";
import { partLabel } from "./body-map";
import {
  isLineCategory,
  isRuleWhen,
  lineKeyOf,
  LEARNED_NOTE,
  RULE_WHEN,
  smallPartOf,
  type DetachRule,
  type LineDraft,
  type RuleItem,
  type RuleWhen,
} from "./estimate-rules";
import { baseMethod } from "./method-reg";
import { wayOfWorks } from "./works";

export const LEARNED_KEY = "estimate.learned_lines";
export const LEARNED_MAX = 300;
/** 이만큼(수리 건 수) 지우면 끈다 */
export const LEARNED_DROP_OFF = 2;

export type LearnedLine = {
  id: string;
  /** 차종 이름(차량 정보 차종) */
  model: string;
  /** 그 줄이 붙은 진단 번호의 부위·작업, 작은 부품이면 그 세부 부위 */
  part: string;
  sub?: string;
  when: RuleWhen;
  item: RuleItem;
  /** 이 줄을 넣으며 사람이 지운 자동 줄 열쇠(같은 번호) — 배운 줄을 넣을 때 그 자동 줄은 빼고 넣는다 */
  replaces: string[];
  on: boolean;
  /** 배운 견적 번호·때 */
  from: string;
  at: string;
  /** 배운 줄을 지운 수리 건 번호 */
  drops: string[];
  /** 업체 단가표로 낸 견적에서 배웠으면 그 업체 고객 id(그 업체 견적에만 넣음) */
  rate?: string;
  /** 끈 까닭(지움 두 번 = auto, 대표가 끔 = hand) */
  off?: "auto" | "hand";
};
type Actor = { id: string; roles: readonly Role[] };

const str = (x: unknown, n: number) =>
  typeof x === "string" ? x.trim().slice(0, n) : "";
export function cleanLearned(raw: unknown): LearnedLine[] {
  const list =
    raw && typeof raw === "object" ? (raw as { list?: unknown }).list : null;
  if (!Array.isArray(list)) return [];
  const out: LearnedLine[] = [];
  for (const r of list) {
    if (!r || typeof r !== "object") continue;
    const x = r as Record<string, unknown>;
    const it = (x.item ?? {}) as Record<string, unknown>;
    const name = str(it.name, 80);
    const cat =
      typeof it.cat === "string" && isLineCategory(it.cat) ? it.cat : "detach";
    if (
      !str(x.id, 40) ||
      !str(x.model, 60) ||
      !str(x.part, 40) ||
      typeof x.when !== "string" ||
      !isRuleWhen(x.when) ||
      !name
    )
      continue;
    const won =
      typeof it.won === "number" && Number.isFinite(it.won)
        ? Math.max(0, Math.min(10_000_000, Math.round(it.won)))
        : 0;
    out.push({
      id: str(x.id, 40),
      model: str(x.model, 60),
      part: str(x.part, 40),
      ...(str(x.sub, 40) ? { sub: str(x.sub, 40) } : {}),
      when: x.when,
      item: { code: str(it.code, 40) || null, name, cat, won },
      replaces: Array.isArray(x.replaces)
        ? x.replaces
            .filter((k): k is string => typeof k === "string")
            .slice(0, 10)
        : [],
      on: x.on !== false,
      from: str(x.from, 40),
      at: str(x.at, 40),
      drops: Array.isArray(x.drops)
        ? [
            ...new Set(
              x.drops.filter((k): k is string => typeof k === "string"),
            ),
          ].slice(0, 20)
        : [],
      ...(str(x.rate, 60) ? { rate: str(x.rate, 60) } : {}),
      ...(x.off === "auto" || x.off === "hand" ? { off: x.off } : {}),
    });
  }
  return out.slice(-LEARNED_MAX);
}

export async function loadLearned(db: Db): Promise<LearnedLine[]> {
  const [c] = await db
    .select({ data: appConfig.data })
    .from(appConfig)
    .where(eq(appConfig.key, LEARNED_KEY));
  return cleanLearned(c?.data);
}
async function putLearned(db: Db, list: LearnedLine[], by: string | null) {
  const data = { list: list.slice(-LEARNED_MAX) };
  const now = new Date();
  await db
    .insert(appConfig)
    .values({ key: LEARNED_KEY, data, updatedBy: by, updatedAt: now })
    .onConflictDoUpdate({
      target: appConfig.key,
      set: { data, updatedBy: by, updatedAt: now },
    });
}

const squash = (s: string) => s.replace(/\s+/g, "");
/** 켜진 배운 줄 → 견적 자동 규칙(차종 이름이 같은 차에만, 저장하지 않음) */
export function learnedRules(list: LearnedLine[]): DetachRule[] {
  return list
    .filter((l) => l.on)
    .map((l) => ({
      id: `L-${l.id}`,
      paint: l.part,
      detach: [],
      spot: true,
      on: true,
      when: [l.when],
      items: [l.item],
      models: [l.model],
      ...(l.rate ? { rate: l.rate } : {}),
      ...(l.sub ? { subs: [squash(l.sub)] } : {}),
      learn: { id: l.id, replaces: l.replaces },
    }));
}
/** 한 줄 설명(예: "더 뉴 캐스퍼 · 조수석 앞도어 도장만 → '조수석 앞도어 캐치/트림/가니시 탈부착' 50,000원") */
export const learnedText = (l: LearnedLine) =>
  `${l.model} · ${partLabel(l.part)}${l.sub ? `(${l.sub})` : ""} ${RULE_WHEN[l.when]} → '${l.item.name}' ${l.item.won.toLocaleString("ko-KR")}원`;

/** 탈부착 줄인가(공임 코드 RI-·RR-·SET-, 코드 없으면 이름) */
const isDetachLine = (l: {
  category: string;
  laborCode: string | null;
  name: string;
}) =>
  l.category !== "part" &&
  (/^(RI|RR|SET)-/.test(l.laborCode ?? "") || /탈부착|탈착|탈거/.test(l.name));
const sameModel = (a: string, b: string) =>
  squash(a).toLowerCase() === squash(b).toLowerCase();

/**
 * 발급한 견적에서 배운다(issueEstimate 끝, 지난 12월 견적 채우기). want = 지금 규칙(배운 줄 포함)으로 만든 공임 줄.
 * ① 손으로 더한 탈부착 줄(같은 번호에 같은 줄이 자동으로 나오지 않음) → 배운 줄. 같은 금액의 자동 탈부착 줄을 지웠으면 이름만 바꾼 것이라 배우지 않는다
 * ② 넣은 배운 줄이 최종 견적에 없으면 그 수리 건을 '지움'에 적고, 두 번이면 끈다
 */
export function learnPlan(
  list: LearnedLine[],
  input: {
    model: string;
    rate?: string | null;
    /** 지난 견적 채우기 */ fill?: boolean;
    docNo: string;
    roDocNo: string;
    at: string;
    damages: {
      id: string;
      part: string;
      subPart?: string | null;
      method: string;
      works?: string[] | null;
    }[];
    want: LineDraft[];
    lines: {
      damageId: string | null;
      category: string;
      laborCode: string | null;
      name: string;
      laborWon: number;
    }[];
  },
): {
  list: LearnedLine[];
  added: LearnedLine[];
  dropped: LearnedLine[];
  offed: LearnedLine[];
} {
  const next = list.map((l) => ({ ...l, drops: [...l.drops] }));
  const key = (l: {
    damageId: string | null;
    laborCode: string | null;
    name: string;
  }) => `${l.damageId}|${lineKeyOf(l)}`;
  const nameKey = (l: { damageId: string | null; name: string }) =>
    `${l.damageId}|n:${squash(l.name)}`;
  const wantKeys = new Set([
    ...input.want.map(key),
    ...input.want.map(nameKey),
  ]);
  const haveKeys = new Set([
    ...input.lines.map(key),
    ...input.lines.map(nameKey),
  ]);
  const byId = new Map(input.damages.map((d) => [d.id, d]));
  const added: LearnedLine[] = [];
  const dropped: LearnedLine[] = [];
  const offed: LearnedLine[] = [];
  // ② 넣은 배운 줄을 지웠나
  for (const w of input.want) {
    if (
      w.note !== LEARNED_NOTE ||
      haveKeys.has(key(w)) ||
      haveKeys.has(nameKey(w))
    )
      continue;
    const d = byId.get(w.damageId ?? "");
    const l = next.find(
      (x) =>
        x.on &&
        d &&
        x.part === d.part &&
        sameModel(x.model, input.model) &&
        (!x.rate || x.rate === input.rate) &&
        lineKeyOf({ laborCode: x.item.code, name: x.item.name }) ===
          lineKeyOf(w),
    );
    if (!l || l.drops.includes(input.roDocNo)) continue;
    l.drops.push(input.roDocNo);
    dropped.push(l);
    if (l.drops.length >= LEARNED_DROP_OFF) {
      l.on = false;
      l.off = "auto";
      offed.push(l);
    }
  }
  // ① 손으로 더한 탈부착 줄
  for (const l of input.lines) {
    // 0원 줄(무상·포함)은 배우지 않는다
    if (
      !l.damageId ||
      l.laborWon <= 0 ||
      !isDetachLine(l) ||
      wantKeys.has(key(l)) ||
      wantKeys.has(nameKey(l))
    )
      continue;
    const d = byId.get(l.damageId);
    if (!d) continue;
    const way = wayOfWorks(d.works, true);
    const when = way ? way.method : baseMethod(d.method);
    if (!isRuleWhen(when)) continue;
    const goneAll = input.want.filter(
      (w) =>
        isDetachLine(w) &&
        w.note !== LEARNED_NOTE &&
        !haveKeys.has(key(w)) &&
        !haveKeys.has(nameKey(w)),
    );
    // 같은 금액의 자동 탈부착 줄을 지웠으면(다른 번호에 붙었던 것 포함, 예: 양쪽 헤드램프 줄을 '라이트 탈부착'으로) 이름만 바꾼 것
    if (goneAll.some((w) => w.laborWon === l.laborWon)) continue;
    const gone = goneAll.filter((w) => w.damageId === l.damageId);
    // 지난 견적 채우기: 오늘 정한 규칙(사이드미러/트림 세트, 범퍼 작은 부품 → 범퍼 탈부착, 대표 2026-12-24)이 넣는 줄을 바꾼 것은 배우지 않는다(그때는 그 규칙이 없었음)
    if (
      input.fill &&
      gone.some(
        (w) =>
          w.laborCode === "SET-mirror-trim" ||
          (!!smallPartOf(d.subPart) &&
            /^(RI|RR)-bumper/.test(w.laborCode ?? "")),
      )
    )
      continue;
    const sub = smallPartOf(d.subPart) ? (d.subPart ?? undefined) : undefined;
    const k = lineKeyOf(l);
    const same = next.find(
      (x) =>
        sameModel(x.model, input.model) &&
        (x.rate ?? null) === (input.rate ?? null) &&
        x.part === d.part &&
        (x.sub ?? "") === (sub ?? "") &&
        lineKeyOf({ laborCode: x.item.code, name: x.item.name }) === k,
    );
    if (same) continue; // 이미 배움(끈 것은 다시 켜지 않음)
    const cat = isLineCategory(l.category) ? l.category : "detach";
    const n: LearnedLine = {
      id: `${Date.now().toString(36)}${next.length.toString(36)}`,
      model: input.model,
      part: d.part,
      ...(sub ? { sub } : {}),
      when,
      item: { code: l.laborCode, name: l.name, cat, won: l.laborWon },
      replaces: [...new Set(gone.map((w) => lineKeyOf(w)))],
      ...(input.rate ? { rate: input.rate } : {}),
      on: true,
      from: input.docNo,
      at: input.at,
      drops: [],
    };
    next.push(n);
    added.push(n);
  }
  return { list: next, added, dropped, offed };
}

/** 견적 하나에서 배우기. want 는 estimate.ts 가 만든다(순환 import 막기) */
export async function learnFromEstimate(
  db: Db,
  e: {
    id: string;
    docNo: string;
    repairOrderId: string;
    rateCustomerId?: string | null;
  },
  want: LineDraft[],
  now = new Date(),
  fill = false,
) {
  const [r] = await db
    .select({ docNo: repairOrder.docNo, vehicleId: repairOrder.vehicleId })
    .from(repairOrder)
    .where(eq(repairOrder.id, e.repairOrderId));
  if (!r) return null;
  const [v] = await db
    .select({ model: vehicle.model })
    .from(vehicle)
    .where(eq(vehicle.id, r.vehicleId));
  const model = (v?.model ?? "").trim();
  if (!model) return null;
  const damages = await db
    .select()
    .from(roDamage)
    .where(eq(roDamage.repairOrderId, e.repairOrderId))
    .orderBy(asc(roDamage.seq));
  const lines = await db
    .select()
    .from(estimateLine)
    .where(eq(estimateLine.estimateId, e.id));
  const before = await loadLearned(db);
  const plan = learnPlan(before, {
    model,
    rate: e.rateCustomerId ?? null,
    fill,
    docNo: e.docNo,
    roDocNo: r.docNo,
    at: now.toISOString(),
    damages,
    want,
    lines,
  });
  if (!plan.added.length && !plan.dropped.length) return plan;
  await putLearned(db, plan.list, null);
  await writeAudit(db, {
    actorId: null,
    action: "estimate.learned_lines",
    entityType: "estimate",
    entityId: e.docNo,
    after: {
      added: plan.added.map(learnedText),
      dropped: plan.dropped.map(learnedText),
      off: plan.offed.map(learnedText),
    },
  });
  return plan;
}

const mustEdit = (actor: Actor) => {
  if (!can(actor, "settings.edit"))
    throw new UserError(
      "차종별 배운 줄은 대표가 바꿉니다(권한표 '설정 바꾸기')",
    );
};
/** 켜기·끄기(다시 켜면 지운 횟수를 비움) */
export async function toggleLearned(db: Db, actor: Actor, id: string) {
  mustEdit(actor);
  const before = await loadLearned(db);
  const l = before.find((x) => x.id === id);
  if (!l) throw new UserError("없는 배운 줄입니다");
  const on = !l.on;
  const next = before.map((x) =>
    x.id === id
      ? {
          ...x,
          on,
          drops: on ? [] : x.drops,
          ...(on ? { off: undefined } : { off: "hand" as const }),
        }
      : x,
  );
  await putLearned(db, next, actor.id);
  await writeAudit(db, {
    actorId: actor.id,
    action: "estimate.learned_lines",
    entityType: "app_config",
    entityId: LEARNED_KEY,
    after: { [on ? "on" : "off"]: learnedText(l) },
  });
  return { ...l, on };
}
export async function removeLearned(db: Db, actor: Actor, id: string) {
  mustEdit(actor);
  const before = await loadLearned(db);
  const l = before.find((x) => x.id === id);
  if (!l) throw new UserError("없는 배운 줄입니다");
  await putLearned(
    db,
    before.filter((x) => x.id !== id),
    actor.id,
  );
  await writeAudit(db, {
    actorId: actor.id,
    action: "estimate.learned_lines",
    entityType: "app_config",
    entityId: LEARNED_KEY,
    before: { removed: learnedText(l) },
  });
  return l;
}

/** 지난 견적으로 처음 채우기(대표 2026-12-24 '12월 손으로 더한 줄로'): 새 버전 뒤 한 번, 12-01부터 발급한 견적을 차례로 */
export const LEARNED_FILL_KEY = "estimate.learned_fill_v1";
export const LEARNED_FILL_FROM = new Date("2026-11-30T15:00:00Z");
export async function learnedFillTick(
  db: Db,
  wantOf: (e: {
    id: string;
    repairOrderId: string;
    paintGrade: string;
    kind: string;
    origin: string | null;
  }) => Promise<LineDraft[]>,
) {
  const [done] = await db
    .select({ key: appConfig.key })
    .from(appConfig)
    .where(eq(appConfig.key, LEARNED_FILL_KEY));
  if (done) return null;
  const now = new Date();
  // 먼저 표시해 두 번 돌지 않게(1분마다 불림)
  await db
    .insert(appConfig)
    .values({
      key: LEARNED_FILL_KEY,
      data: { at: now.toISOString(), running: true },
      updatedAt: now,
    })
    .onConflictDoNothing();
  const ests = await db
    .select({
      id: estimate.id,
      docNo: estimate.docNo,
      repairOrderId: estimate.repairOrderId,
      rateCustomerId: estimate.rateCustomerId,
      paintGrade: estimate.paintGrade,
      kind: estimate.kind,
      origin: estimate.origin,
      createdAt: estimate.createdAt,
    })
    .from(estimate)
    .where(
      and(
        gte(estimate.createdAt, LEARNED_FILL_FROM),
        inArray(estimate.status, ["sent", "accepted", "partial"]),
      ),
    )
    .orderBy(asc(estimate.createdAt));
  let added = 0;
  let dropped = 0;
  for (const e of ests) {
    try {
      const p = await learnFromEstimate(
        db,
        e,
        await wantOf(e),
        e.createdAt,
        true,
      );
      added += p?.added.length ?? 0;
      dropped += p?.dropped.length ?? 0;
    } catch {
      // 한 견적이 안 되어도 나머지는 배운다
    }
  }
  const data = {
    at: new Date().toISOString(),
    estimates: ests.length,
    added,
    dropped,
  };
  await db
    .update(appConfig)
    .set({ data, updatedAt: new Date() })
    .where(eq(appConfig.key, LEARNED_FILL_KEY));
  return data;
}
