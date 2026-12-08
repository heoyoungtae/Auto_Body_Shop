// 보고서 묶음 기준(대표 2026-12-09 "박힌 기준을 설정으로"): 차종·부위 분석의 처리 방법 묶음·그림 부위 수,
// 관제 분석의 리드타임 구간. app_config 'report.basis', 바꾸는 것은 대표(권한표 '설정 바꾸기').
// 바꾼 이력·되돌리기는 설정 › 바꾼 이력(설정 바꾼 기록 표)이 맡는다.
import { eq } from "drizzle-orm";
import type { Db } from "@/db/client";
import { appConfig } from "@/db/schema";
import { can } from "@/modules/auth/permissions";
import type { Role } from "@/modules/auth/roles";
import { writeAudit } from "@/modules/platform/audit";
import { UserError } from "@/modules/platform/errors";
import { METHODS } from "@/modules/repair/rules";

export const REPORT_BASIS_KEY = "report.basis";
export type MethodKey = keyof typeof METHODS;
export const METHOD_KEYS = Object.keys(METHODS) as MethodKey[];
export type ReportBasis = {
  /** 처리 방법 묶음(차례 = 표·그림 차례, 색이 늘 같게) */
  groups: { name: string; methods: MethodKey[] }[];
  /** 그림에 보이는 부위 수(손상 많은 차례) */
  topParts: number;
  /** 리드타임 구간 끝(일). 예: 1,2,3,5,7 → 1일 안·1~2일·2~3일·3~5일·5~7일·7일 넘게 */
  leadDays: number[];
};
export const DEFAULT_REPORT_BASIS: ReportBasis = {
  groups: [
    { name: "교환", methods: ["replace"] },
    { name: "판금+도장", methods: ["partial"] },
    { name: "도장만", methods: ["paint"] },
    { name: "탈부착", methods: ["detach"] },
    { name: "외주·안 함", methods: ["outsource", "none"] },
  ],
  topParts: 12,
  leadDays: [1, 2, 3, 5, 7],
};

/** 저장 값 다듬기: 이름 없는 묶음 빼기, 방법은 한 묶음에만(앞 묶음 먼저), 어디에도 없는 방법은 '기타' 묶음 */
export function normReportBasis(raw: unknown): ReportBasis {
  const d = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const seen = new Set<string>();
  const groups: ReportBasis["groups"] = [];
  const src = Array.isArray(d.groups) ? d.groups : DEFAULT_REPORT_BASIS.groups;
  for (const g of src as { name?: unknown; methods?: unknown }[]) {
    const name = String(g?.name ?? "").trim().slice(0, 12);
    if (!name || groups.some((x) => x.name === name)) continue;
    const methods = (Array.isArray(g.methods) ? g.methods : []).map(String).filter((m): m is MethodKey => (METHOD_KEYS as string[]).includes(m) && !seen.has(m));
    methods.forEach((m) => seen.add(m));
    groups.push({ name, methods });
  }
  const left = METHOD_KEYS.filter((m) => !seen.has(m));
  if (left.length) {
    const etc = groups.find((g) => g.name === "기타");
    if (etc) etc.methods.push(...left);
    else groups.push({ name: "기타", methods: left });
  }
  const top = Math.round(Number(d.topParts));
  const lead = (Array.isArray(d.leadDays) ? d.leadDays : DEFAULT_REPORT_BASIS.leadDays).map(Number).filter((n) => Number.isFinite(n) && n > 0 && n <= 365);
  return {
    groups: groups.filter((g) => g.methods.length),
    topParts: Number.isFinite(top) && top >= 3 && top <= 40 ? top : DEFAULT_REPORT_BASIS.topParts,
    leadDays: [...new Set(lead)].sort((a, b) => a - b).slice(0, 10),
  };
}

/** 리드타임 구간 [끝(일), 이름] — 마지막은 '넘게' */
export function leadBins(days: number[]): [number, string][] {
  const ds = days.length ? days : DEFAULT_REPORT_BASIS.leadDays;
  const out: [number, string][] = ds.map((n, i) => [n, i ? `${ds[i - 1]}~${n}일` : `${n}일 안`]);
  out.push([Infinity, `${ds[ds.length - 1]}일 넘게`]);
  return out;
}

export async function loadReportBasis(db: Db): Promise<ReportBasis> {
  const [c] = await db.select({ data: appConfig.data }).from(appConfig).where(eq(appConfig.key, REPORT_BASIS_KEY));
  return c ? normReportBasis(c.data) : DEFAULT_REPORT_BASIS;
}

export async function saveReportBasis(db: Db, actor: { id: string; roles: readonly Role[] }, input: unknown, now = new Date()) {
  if (!can(actor, "settings.edit")) throw new UserError("보고서 기준은 대표가 바꿉니다(권한표 '설정 바꾸기')");
  const cur = await loadReportBasis(db);
  const next = normReportBasis(input);
  if (!next.groups.length) throw new UserError("처리 방법 묶음이 하나는 있어야 합니다");
  if (JSON.stringify(next) === JSON.stringify(cur)) throw new UserError("바뀐 것이 없습니다");
  await db.insert(appConfig).values({ key: REPORT_BASIS_KEY, data: next, updatedBy: actor.id, updatedAt: now }).onConflictDoUpdate({ target: appConfig.key, set: { data: next, updatedBy: actor.id, updatedAt: now } });
  await writeAudit(db, { actorId: actor.id, action: "report.basis", entityType: "app_config", entityId: REPORT_BASIS_KEY, before: cur, after: next });
  return next;
}
