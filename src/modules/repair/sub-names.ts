// 세부 부위 표준 이름과 '다른 말 → 표준 말' 표(대표 2026-12-17 "세부 부위 표준 명칭 목록화", "직원이 손으로 치는 다른 말도 대응 표로").
// - 이름 규칙: 세부 부위는 늘 큰 부위 아래에 붙으므로('앞범퍼(가니시)') 이름에 큰 부위 낱말을 다시 넣지 않는다(body-map SUB_PARTS).
// - 다른 말 표(설정 › 차 부위·세부 부위): 두 가지
//   · 세부 부위 이름: 이름 전체가 같으면 표준 이름으로(예: 범퍼 가니시 = 가니시). '부위 › '를 앞에 붙이면 그 부위에서만
//   · 낱말: 글 안 어디에 있어도 바꿈(예: 휀더 = 펜더). 견적 줄 이름·세부 부위 이름·테크베이 요청 글에 쓴다
// - 직원이 친 글은 바로 바꾸지 않고 '표준 이름으로 바꿀까요?'를 보여 준다(입력을 막지 않음, 대표 2026-12-04).
//   테크베이 요청 글에서 읽은 세부 부위는 사람이 친 것이 아니므로 바로 표준 이름으로 넣는다.
// - 새로 적은 부위 '합치기'는 그 이름을 이 표(그 부위만)에 넣어, 다음부터 같은 이름이 저절로 표준 이름이 된다.
import { eq } from "drizzle-orm";
import type { Db } from "@/db/client";
import { appConfig } from "@/db/schema";
import { can } from "@/modules/auth/permissions";
import type { Role } from "@/modules/auth/roles";
import { writeAudit } from "@/modules/platform/audit";
import { UserError } from "@/modules/platform/errors";
import { BODY_PARTS, partLabel } from "./body-map";
import { josa } from "@/modules/platform/josa";
import { DEFAULT_ALIASES, type Aliases, type NameAlias, type WordAlias } from "./sub-alias";
export * from "./sub-alias";

export const ALIAS_KEY = "body.aliases";
export const ALIAS_MAX = 300;
const squash = (s: string) => s.replace(/\s+/g, "");

/** 부위 이름(운전석 앞펜더 등) → 부위 id */
const partByLabel = (label: string) => BODY_PARTS.find((b) => squash(partLabel(b.id)) === squash(label) || squash(b.label) === squash(label))?.id ?? null;

const clean = (s: string) => s.trim().replace(/\s+/g, " ").slice(0, 40);

/** 설정 글 → 표. 한 줄에 '다른 말 = 표준 말', 세부 부위 이름은 '부위 › 다른 말 = 표준 말'도 됨. 틀린 줄은 problems 로 */
export function parseAliases(kind: "names" | "words", raw: string): { rows: (NameAlias | WordAlias)[]; problems: string[] } {
  const rows: (NameAlias | WordAlias)[] = [];
  const problems: string[] = [];
  const seen = new Set<string>();
  raw.split(/\n+/).forEach((line, i) => {
    const t = line.trim();
    if (!t) return;
    const m = t.split(/\s*[=→]\s*/);
    if (m.length !== 2 || !m[0] || !m[1]) return void problems.push(`${i + 1}번째 줄: '다른 말 = 표준 말'로 적어 주세요`);
    let part: string | null = null;
    let from = m[0];
    const scoped = from.split(/\s*›\s*/);
    if (scoped.length === 2) {
      if (kind === "words") return void problems.push(`${i + 1}번째 줄: 낱말에는 부위를 붙이지 않습니다`);
      part = partByLabel(scoped[0]);
      if (!part) return void problems.push(`${i + 1}번째 줄: '${scoped[0]}'${josa(scoped[0], "은")} 없는 부위입니다`);
      from = scoped[1];
    }
    from = clean(from);
    const to = clean(m[1]);
    // 낱말 표는 같은 말 줄(스트립 = 스트립)이 '이 말 안은 바꾸지 않음' 뜻이라 받는다
    if (kind === "names" && squash(from) === squash(to)) return void problems.push(`${i + 1}번째 줄: 다른 말과 표준 말이 같습니다`);
    const k = `${part ?? ""}:${squash(from)}`;
    if (seen.has(k)) return;
    seen.add(k);
    rows.push(kind === "names" ? { part, from, to } : { from, to });
  });
  return { rows, problems };
}

/** 표 → 설정 글 */
export const namesText = (rows: NameAlias[]) => rows.map((r) => `${r.part ? `${partLabel(r.part)} › ` : ""}${r.from} = ${r.to}`).join("\n");
export const wordsText = (rows: WordAlias[]) => rows.map((r) => `${r.from} = ${r.to}`).join("\n");

export async function loadAliases(db: Db): Promise<Aliases> {
  const [c] = await db.select().from(appConfig).where(eq(appConfig.key, ALIAS_KEY));
  const d = (c?.data ?? null) as Partial<Aliases> | null;
  if (!d) return DEFAULT_ALIASES;
  const ok = (x: unknown): x is { from: string; to: string } => !!x && typeof (x as { from?: unknown }).from === "string" && typeof (x as { to?: unknown }).to === "string";
  return {
    names: Array.isArray(d.names) ? d.names.filter(ok).map((r) => ({ part: typeof r.part === "string" ? r.part : null, from: r.from, to: r.to })) : DEFAULT_ALIASES.names,
    words: Array.isArray(d.words) ? d.words.filter(ok).map((r) => ({ from: r.from, to: r.to })) : DEFAULT_ALIASES.words,
  };
}

export async function saveAliases(db: Db, actor: { id: string; roles: readonly Role[] }, next: Aliases, action = "repair.sub_aliases") {
  if (!can(actor, "diag.confirm")) throw new UserError("다른 말 표는 공장장·대표가 바꿉니다");
  if (next.names.length + next.words.length > ALIAS_MAX) throw new UserError(`다른 말 표는 모두 ${ALIAS_MAX}줄까지입니다`);
  const before = await loadAliases(db);
  await db
    .insert(appConfig)
    .values({ key: ALIAS_KEY, data: next, updatedBy: actor.id, updatedAt: new Date() })
    .onConflictDoUpdate({ target: appConfig.key, set: { data: next, updatedBy: actor.id, updatedAt: new Date() } });
  await writeAudit(db, { actorId: actor.id, action, entityType: "app_config", entityId: ALIAS_KEY, before: { names: before.names.length, words: before.words.length }, after: { names: next.names.length, words: next.words.length } });
}

