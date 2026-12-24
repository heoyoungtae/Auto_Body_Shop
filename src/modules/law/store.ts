// 법령 원문 자동 갱신(대표 2026-12-23 "법령에 따른 근거는 법령이 업데이트 되면 자동으로 갱신되어야 한다. 법령도 또한 자동 갱신되어야 하고.
// 신구대조표가 있다면 갱신된 사실을 알림으로 알려야 한다").
// - 지켜보는 법령 = 앱 글 속 근거(refs.json) + 세법·보험 법령 + 법규 대장 법령. 매일 새벽 한 번 법제처 Open API(lawSearch)로 최근 판을 본다.
// - 새 판(법령일련번호)이 보이면 법령 본문(lawService target=law)을 한 번 받아 앱 근거 조문만 저장하고, 앞 판과 글이 다른 조를 적는다.
// - 처음 받는 판은 기준으로만 저장하고 알리지 않는다. 그 뒤 새 판이면 신구법(lawService target=oldAndNew)을 받아 두고 대표에게 알린다.
// - 응답 칸 이름은 법제처 Open API 활용가이드(lsNwInfoGuide·oldAndNewInfoGuide, 2026-12-23 확인)대로 읽고, 감싸는 모양이 조금 달라도 읽히게 안을 훑는다.
//   실제 응답은 운영 서버에서 처음 받을 때 확인한다(이 작업 환경에서는 법제처 접속이 막힘).
import { and, asc, desc, eq, inArray, isNull } from "drizzle-orm";
import type { Db } from "@/db/client";
import { lawArticle, lawVersion } from "@/db/schema";
import { notifyRole } from "@/modules/platform/notify";
import { writeAudit } from "@/modules/platform/audit";
import { UserError } from "@/modules/platform/errors";
import { josa } from "@/modules/platform/josa";
import { citeKey, innerCites, joParam, lawKeyOf, lawViewHref } from "./cite";
import refsJson from "./refs.json";

export const LAW_SERVICE_URL = "https://www.law.go.kr/DRF/lawService.do";

export type LawRef = { law: string; jo: string; places: { where: string; text: string }[] };
export const LAW_REFS = refsJson as LawRef[];

/** 앱 근거가 있는 법령 이름들 */
export const refLaws = () => [...new Set(LAW_REFS.map((r) => r.law))];
/** 한 법령에서 앱이 근거로 쓰는 조들 */
export const refJos = (law: string) => LAW_REFS.filter((r) => lawKeyOf(r.law) === lawKeyOf(law)).map((r) => r.jo);

// ── 응답 읽기(순수 함수) ──────────────────────────────────────────

/** 글자·배열·객체 안 글을 줄로 이어 붙인다 */
export function flat(v: unknown): string {
  if (v == null) return "";
  if (typeof v === "string") return v.trim();
  if (typeof v === "number") return String(v);
  if (Array.isArray(v)) return v.map(flat).filter(Boolean).join("\n");
  if (typeof v === "object") return Object.values(v as Record<string, unknown>).map(flat).filter(Boolean).join("\n");
  return "";
}
const asList = (v: unknown): unknown[] => (Array.isArray(v) ? v : v == null ? [] : [v]);

/** 객체 안 어디에 있든 이 이름의 칸 값들 */
function findKey(v: unknown, key: string, out: unknown[] = []): unknown[] {
  if (Array.isArray(v)) v.forEach((x) => findKey(x, key, out));
  else if (v && typeof v === "object") {
    for (const [k, x] of Object.entries(v as Record<string, unknown>)) {
      if (k === key) out.push(x);
      else findKey(x, key, out);
    }
  }
  return out;
}
/** 조문단위(조문번호·조문내용이 있는 객체)를 모두 */
function findArticles(v: unknown, out: Record<string, unknown>[] = []): Record<string, unknown>[] {
  if (Array.isArray(v)) v.forEach((x) => findArticles(x, out));
  else if (v && typeof v === "object") {
    const o = v as Record<string, unknown>;
    if ("조문번호" in o && ("조문내용" in o || "항" in o)) out.push(o);
    else Object.values(o).forEach((x) => findArticles(x, out));
  }
  return out;
}

export type ParsedArticle = { jo: string; title: string; body: string };

/** 조문 하나 → 글(조문내용, 항내용, 호내용, 목내용 차례로 줄마다) */
function articleText(a: Record<string, unknown>) {
  const lines: string[] = [flat(a["조문내용"])];
  for (const h of asList(a["항"])) {
    const ho = h as Record<string, unknown>;
    if (typeof h !== "object" || h == null) {
      lines.push(flat(h));
      continue;
    }
    lines.push(flat(ho["항내용"]));
    for (const x of asList(ho["호"])) {
      const xo = x as Record<string, unknown>;
      if (typeof x !== "object" || x == null) {
        lines.push(flat(x));
        continue;
      }
      lines.push(flat(xo["호내용"]));
      for (const m of asList(xo["목"])) lines.push(typeof m === "object" && m ? flat((m as Record<string, unknown>)["목내용"]) : flat(m));
    }
  }
  return lines.filter(Boolean).join("\n").replace(/[ \t]+\n/g, "\n");
}

/** lawService target=law JSON → 제개정 구분·개정 이유·조문들(조문여부가 '조문'인 것만, 장·절 제목 빼고) */
export function parseLawBody(body: unknown) {
  const articles: ParsedArticle[] = [];
  for (const a of findArticles(body)) {
    const kind = flat(a["조문여부"]);
    if (kind && kind !== "조문") continue;
    const n = flat(a["조문번호"]).replace(/\D/g, "");
    if (!n) continue;
    const g = flat(a["조문가지번호"]).replace(/\D/g, "");
    const jo = g && g !== "0" && g !== "00" ? `${Number(n)}의${Number(g)}` : String(Number(n));
    articles.push({ jo, title: flat(a["조문제목"]), body: articleText(a) });
  }
  const kind = flat(findKey(body, "제개정구분")[0] ?? findKey(body, "제개정구분명")[0]);
  const reason = flat(findKey(body, "제개정이유내용")[0] ?? findKey(body, "개정문내용")[0]).slice(0, 4000);
  // 폐지된 법령은 조문이 '…법은 이를 폐지한다' 한 줄(조문여부 '전문')뿐이다(2026-12-24 교통ㆍ에너지ㆍ환경세법 실제 응답)
  const repealed = !articles.length && findArticles(body).some((a) => /이를\s*폐지한다/.test(flat(a["조문내용"])));
  return { kind: repealed ? "폐지" : kind, reason, articles, byl: parseByl(body), repealed };
}

/** 저장할 조: 앱 근거 조 + 그 조 본문이 가리키는 같은 법령의 조(한 단계) */
function withInner(law: string, articles: ParsedArticle[], want: Set<string>) {
  const jos = new Set(want);
  for (const a of articles) if (want.has(a.jo)) for (const c of innerCites(law, a.body, a.jo)) if (lawKeyOf(c.law) === lawKeyOf(law)) jos.add(c.jo);
  return articles.filter((a) => jos.has(a.jo));
}

export type Byl = {
  /** 별표번호·가지번호(숫자) */
  no: number;
  branch: number;
  /** 별표구분: 별표·서식(별지) 등 법제처 값 그대로 */
  kind: string;
  title: string;
  /** 법제처가 준 파일 링크(HWP 등)·PDF 링크·그림 링크(받은 그대로) */
  file: string;
  pdf: string;
  img: string;
};

/** 별표단위(별표번호가 있는 객체)를 모두 */
function findByl(v: unknown, out: Record<string, unknown>[] = []): Record<string, unknown>[] {
  if (Array.isArray(v)) v.forEach((x) => findByl(x, out));
  else if (v && typeof v === "object") {
    const o = v as Record<string, unknown>;
    if ("별표번호" in o && ("별표제목" in o || "별표서식파일링크" in o)) out.push(o);
    else Object.values(o).forEach((x) => findByl(x, out));
  }
  return out;
}

/** 법제처 글 속 HTML 글자 표기(&lt; 등)를 글자로 */
export const decodeEnt = (t: string) =>
  t.replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&#39;|&apos;/g, "'").replace(/&nbsp;/g, " ").replace(/&amp;/g, "&");

/** lawService target=law JSON → 별표·서식 목록(활용가이드 lsNwInfoGuide 칸 이름) */
export function parseByl(body: unknown): Byl[] {
  return findByl(body).map((o) => ({
    no: Number(flat(o["별표번호"]).replace(/\D/g, "")) || 0,
    branch: Number(flat(o["별표가지번호"]).replace(/\D/g, "")) || 0,
    kind: flat(o["별표구분"]),
    title: decodeEnt(flat(o["별표제목"])),
    file: flat(o["별표서식파일링크"]),
    pdf: flat(o["별표서식PDF파일링크"]),
    img: flat(o["별표서식이미지파일링크"]),
  }));
}

/** 법제처 링크가 주소 앞부분 없이 오면 www.law.go.kr 를 붙인다 */
export const lawFileUrl = (u: string) => (!u ? "" : /^https?:\/\//.test(u) ? u : `https://www.law.go.kr${u.startsWith("/") ? "" : "/"}${u}`);

/** 법제처 파일 링크 속 파일 번호(flSeq) */
export const flSeqOf = (u: string) => /flSeq=(\d+)/.exec(u)?.[1] ?? "";

/** 앱 안 별표·서식 미리보기 주소(대표 2026-12-24 "미리보기가 먼저, 내려받기 버튼은 그 속에") */
export const lawFormHref = (law: string, b: Pick<Byl, "no" | "branch" | "kind">) =>
  `/settings/laws/form?law=${encodeURIComponent(law)}&no=${b.no}&branch=${b.branch}&kind=${encodeURIComponent(/서식|별지/.test(b.kind) ? "별지" : "별표")}`;

/** 본문 속 '별지 제N호의M서식'·'별표 N'에 맞는 별표·서식 */
export function matchByl(list: Byl[], kind: "별지" | "별표", no: number, branch: number) {
  const same = list.filter((b) => b.no === no && b.branch === branch);
  const isForm = (b: Byl) => /서식|별지/.test(b.kind);
  return same.find((b) => (kind === "별지" ? isForm(b) : !isForm(b))) ?? same[0] ?? null;
}

export type OldNew = { exists: boolean; rows: { old: string; new: string }[] };

/** lawService target=oldAndNew JSON → 신구조문대비표 줄들(구조문목록·신조문목록의 '조문'을 차례로 짝지음). 신구법존재여부 N 이면 없음 */
export function parseOldNew(body: unknown): OldNew {
  if (flat(findKey(body, "신구법존재여부")[0]).toUpperCase() === "N") return { exists: false, rows: [] };
  const items = (k: string) => findKey(findKey(body, k)[0], "조문").flatMap(asList).map(flat);
  const olds = items("구조문목록");
  const news = items("신조문목록");
  const rows = Array.from({ length: Math.max(olds.length, news.length) }, (_, i) => ({ old: olds[i] ?? "", new: news[i] ?? "" })).filter((r) => r.old || r.new);
  return { exists: rows.length > 0, rows };
}

/** 같은 조의 글이 바뀌었는지(띄어쓰기·줄바꿈 차이는 무시) */
export const sameText = (a: string, b: string) => a.replace(/\s+/g, "") === b.replace(/\s+/g, "");

// ── 받기·저장 ─────────────────────────────────────────────────

export type LawStampIn = { promulgated: string; effective: string; mst?: string };

async function getJson(f: typeof fetch, qs: URLSearchParams) {
  const res = await f(`${LAW_SERVICE_URL}?${qs}`, { signal: AbortSignal.timeout(60_000) });
  if (!res.ok) throw new Error(`국가법령정보 응답 ${res.status}`);
  return JSON.parse(await res.text()) as unknown;
}

/**
 * 법령 판 하나를 맞춘다. 이미 받은 판이면 아무것도 하지 않는다.
 * 새 판이면 본문을 받아 앱 근거 조문(jos)을 저장하고, 앞 판이 있으면 신구조문대비표를 받아 두고 바뀐 조를 적는다.
 * 돌려주는 값: 새로 저장했는지, 처음 판인지(알리지 않음), 바뀐 근거 조, 신구조문대비표가 있는지
 */
export async function syncLawVersion(db: Db, law: string, st: LawStampIn, oc: string, f: typeof fetch, jos: string[]) {
  if (!st.mst) return { saved: false as const };
  const [have] = await db.select({ id: lawVersion.id }).from(lawVersion).where(and(eq(lawVersion.law, law), eq(lawVersion.mst, st.mst)));
  if (have) return { saved: false as const };
  const body = await getJson(f, new URLSearchParams({ OC: oc, target: "law", type: "JSON", MST: st.mst }));
  const parsed = parseLawBody(body);
  if (!parsed.articles.length && !parsed.repealed) throw new Error(`${law} 본문에서 조문을 읽지 못함`);
  const [prev] = await db.select().from(lawVersion).where(eq(lawVersion.law, law)).orderBy(desc(lawVersion.promulgated), desc(lawVersion.fetchedAt)).limit(1);
  const want = new Set(jos);
  const keep = withInner(law, parsed.articles, want);
  let changed: string[] = [];
  let oldNew: OldNew | null = null;
  if (prev) {
    const before = await db.select({ jo: lawArticle.jo, body: lawArticle.body }).from(lawArticle).where(eq(lawArticle.versionId, prev.id));
    const old = new Map(before.map((b) => [b.jo, b.body]));
    changed = keep.filter((a) => want.has(a.jo) && (!old.has(a.jo) || !sameText(old.get(a.jo)!, a.body))).map((a) => a.jo);
    // 앞 판에 있던 근거 조가 새 판에서 없어졌으면(삭제·이동)도 바뀐 것
    for (const jo of want) if (old.has(jo) && !keep.some((a) => a.jo === jo)) changed.push(jo);
    try {
      oldNew = parseOldNew(await getJson(f, new URLSearchParams({ OC: oc, target: "oldAndNew", type: "JSON", MST: st.mst })));
    } catch {
      oldNew = null; // 대비표를 못 받아도 판은 저장한다(다음 판 비교에 필요)
    }
  }
  const [v] = await db
    .insert(lawVersion)
    .values({ law, mst: st.mst, promulgated: st.promulgated, effective: st.effective, kind: parsed.kind, reason: parsed.reason, oldNew, changedJos: changed, first: !prev, byl: parsed.byl })
    .onConflictDoNothing()
    .returning({ id: lawVersion.id });
  if (!v) return { saved: false as const };
  if (keep.length) await db.insert(lawArticle).values(keep.map((a) => ({ versionId: v.id, jo: a.jo, title: a.title, body: a.body }))).onConflictDoNothing();
  return { saved: true as const, first: !prev, changed, hasOldNew: !!oldNew?.exists, id: v.id };
}

/**
 * 지금 판에 빠진 것을 채운다: 저장 안 된 근거 조(앱에 새 근거 글을 넣었거나, 다른 법령 본문이 이 법령 조를 가리킴)와
 * 아직 안 받은 별표·서식 목록. 빠진 게 있으면 본문을 한 번만 받아 한꺼번에 넣는다. 본문을 받았으면 true
 */
export async function refreshCurrent(db: Db, law: string, oc: string, f: typeof fetch, jos: string[]) {
  const [cur] = await db.select().from(lawVersion).where(eq(lawVersion.law, law)).orderBy(desc(lawVersion.promulgated), desc(lawVersion.fetchedAt)).limit(1);
  if (!cur) return false;
  const have = new Set((await db.select({ jo: lawArticle.jo }).from(lawArticle).where(eq(lawArticle.versionId, cur.id))).map((r) => r.jo));
  const want = new Set(jos);
  const missJo = [...want].some((j) => !have.has(j));
  if (!missJo && cur.byl != null) return false;
  const parsed = parseLawBody(await getJson(f, new URLSearchParams({ OC: oc, target: "law", type: "JSON", MST: cur.mst })));
  if (!parsed.articles.length && !parsed.repealed) throw new Error(`${law} 본문에서 조문을 읽지 못함`);
  const add = withInner(law, parsed.articles, want).filter((a) => !have.has(a.jo));
  if (add.length) await db.insert(lawArticle).values(add.map((a) => ({ versionId: cur.id, jo: a.jo, title: a.title, body: a.body }))).onConflictDoNothing();
  await db.update(lawVersion).set({ byl: parsed.byl }).where(eq(lawVersion.id, cur.id));
  return true;
}

/** 저장된 지금 판 조문들이 다른 법령을 가리키는 조(법령 → 조들). 그 법령도 받아 두어 눌러 볼 수 있게 한다 */
export async function innerTargets(db: Db) {
  const rows = await db
    .select({ law: lawVersion.law, id: lawVersion.id, promulgated: lawVersion.promulgated, fetchedAt: lawVersion.fetchedAt, jo: lawArticle.jo, body: lawArticle.body })
    .from(lawArticle)
    .innerJoin(lawVersion, eq(lawVersion.id, lawArticle.versionId))
    .orderBy(desc(lawVersion.promulgated), desc(lawVersion.fetchedAt));
  const curId = new Map<string, string>();
  for (const r of rows) if (!curId.has(r.law)) curId.set(r.law, r.id);
  const out = new Map<string, Set<string>>();
  for (const r of rows) {
    if (curId.get(r.law) !== r.id) continue;
    // 앱 근거 조에서 가리키는 것만(이어 받은 조가 또 가리키는 것까지 따라가면 끝없이 늘어난다)
    if (!refJos(r.law).includes(r.jo)) continue;
    for (const c of innerCites(r.law, r.body, r.jo)) {
      if (lawKeyOf(c.law) === lawKeyOf(r.law)) continue;
      const s = out.get(c.law) ?? new Set<string>();
      s.add(c.jo);
      out.set(c.law, s);
    }
  }
  return out;
}

/** 새 판 알림: 대표(세법·보험 법령은 회계도). 신구조문대비표가 있으면 그 말을 붙인다 */
export async function notifyLawVersion(db: Db, law: string, st: LawStampIn, r: { changed: string[]; hasOldNew: boolean }, extraRoles: ("accounting" | "safety")[] = []) {
  const n = refJos(law).length;
  const places = LAW_REFS.filter((x) => lawKeyOf(x.law) === lawKeyOf(law) && r.changed.includes(x.jo)).reduce((t, x) => t + x.places.length, 0);
  const what = r.changed.length ? `앱 근거 ${r.changed.length}개 조 바뀜(앱 글 ${places}곳 확인)` : n ? "앱 근거 조는 그대로" : "앱 근거 없음";
  const title = `법령 개정: ${law}(${st.effective || st.promulgated} 시행) — ${what}${r.hasOldNew ? " · 신구조문대비표 보기" : ""}`;
  for (const role of ["owner", ...extraRoles] as const) await notifyRole(db, role, title, `law-ver-${lawKeyOf(law)}-${st.mst}-${role}`, lawViewHref(law));
}

// ── 화면용 읽기 ───────────────────────────────────────────────

export type LawSummary = {
  law: string;
  refs: number;
  places: number;
  versionId: string | null;
  promulgated: string;
  effective: string;
  /** 확인 안 한 개정(첫 판 아님) */
  open: boolean;
  changedJos: string[];
  hasOldNew: boolean;
  /** 폐지된 법령(받은 판이 '이를 폐지한다'뿐) */
  repealed: boolean;
};

/** 법령마다 최근 판과 확인 여부 */
export async function lawSummaries(db: Db, names: string[]): Promise<LawSummary[]> {
  const rows = names.length ? await db.select().from(lawVersion).where(inArray(lawVersion.law, names)).orderBy(desc(lawVersion.promulgated), desc(lawVersion.fetchedAt)) : [];
  return names.map((law) => {
    const v = rows.find((r) => r.law === law);
    const refs = LAW_REFS.filter((r) => lawKeyOf(r.law) === lawKeyOf(law));
    return {
      law,
      refs: refs.length,
      places: refs.reduce((t, r) => t + r.places.length, 0),
      versionId: v?.id ?? null,
      promulgated: v?.promulgated ?? "",
      effective: v?.effective ?? "",
      open: !!v && !v.first && !v.ackedAt,
      changedJos: (v?.changedJos as string[] | undefined) ?? [],
      hasOldNew: !!(v?.oldNew as OldNew | null)?.exists,
      repealed: v?.kind === "폐지",
    };
  });
}

/** 한 법령의 판들(최근 것 먼저)과 최근 판 근거 조문 */
export async function lawDetail(db: Db, law: string) {
  const versions = await db.select().from(lawVersion).where(eq(lawVersion.law, law)).orderBy(desc(lawVersion.promulgated), desc(lawVersion.fetchedAt)).limit(10);
  const cur = versions[0] ?? null;
  const prev = versions[1] ?? null;
  const arts = cur ? await db.select().from(lawArticle).where(eq(lawArticle.versionId, cur.id)).orderBy(asc(lawArticle.jo)) : [];
  const prevArts = prev ? await db.select().from(lawArticle).where(eq(lawArticle.versionId, prev.id)) : [];
  return { versions, cur, prev, arts, prevArts };
}

/** 확인 안 한 개정의 바뀐 근거(도움말 글 옆 '개정' 표시용): citeKey 목록 */
export async function openChangedCites(db: Db) {
  const rows = await db.select({ law: lawVersion.law, jos: lawVersion.changedJos }).from(lawVersion).where(and(eq(lawVersion.first, false), isNull(lawVersion.ackedAt)));
  return [...new Set(rows.flatMap((r) => ((r.jos as string[]) ?? []).map((j) => citeKey(r.law, j))))];
}

/** 개정 확인했음(대표): 그 법령의 확인 안 한 판을 모두 확인 */
export async function ackLaw(db: Db, actor: { id: string; roles: string[] }, law: string) {
  if (!actor.roles.includes("owner")) throw new UserError("법령 개정 확인은 대표가 합니다");
  const done = await db
    .update(lawVersion)
    .set({ ackedBy: actor.id, ackedAt: new Date() })
    .where(and(eq(lawVersion.law, law), eq(lawVersion.first, false), isNull(lawVersion.ackedAt)))
    .returning({ id: lawVersion.id });
  if (!done.length) throw new UserError(`${law}${josa(law, "은")} 확인할 개정이 없습니다`);
  await writeAudit(db, { actorId: actor.id, action: "law.version.ack", entityType: "law", entityId: law });
}

/** 대표 할 일: 확인 안 한 법령 개정 */
export async function lawVersionTodos(db: Db, actor: { roles: string[] }) {
  if (!actor.roles.includes("owner")) return [];
  const rows = await db.select({ law: lawVersion.law, effective: lawVersion.effective, jos: lawVersion.changedJos }).from(lawVersion).where(and(eq(lawVersion.first, false), isNull(lawVersion.ackedAt)));
  const laws = [...new Set(rows.map((r) => r.law))];
  if (!laws.length) return [];
  return [
    {
      key: `law-version-${laws.length}`,
      when: "today" as const,
      what: `법령 개정 ${laws.length}건 — 조문·신구조문대비표를 보고 확인하세요`,
      detail: laws.map((l) => `${l}(${rows.find((r) => r.law === l)?.effective ?? ""} 시행)`).join(", "),
      href: laws.length === 1 ? lawViewHref(laws[0]) : "/settings/laws",
      action: "확인",
    },
  ];
}

export type LawFindEntry = { law: string; arts: { jo: string; title: string; text: string }[]; forms: { label: string; title: string }[] };

/** 법령 근거 찾기 칸(대표 2026-12-24 "찾기는 모든 내용을 다 포함"): 받아 둔 지금 판 조문(제목·본문)과 그 조를 쓰는 앱 글, 별표·서식 제목 */
export async function lawFindIndex(db: Db): Promise<LawFindEntry[]> {
  const versions = await db.select({ id: lawVersion.id, law: lawVersion.law, byl: lawVersion.byl }).from(lawVersion).orderBy(desc(lawVersion.promulgated), desc(lawVersion.fetchedAt));
  const cur = new Map<string, { id: string; byl: unknown }>();
  for (const v of versions) if (!cur.has(v.law)) cur.set(v.law, v);
  const ids = [...cur.values()].map((v) => v.id);
  const arts = ids.length ? await db.select({ versionId: lawArticle.versionId, jo: lawArticle.jo, title: lawArticle.title, body: lawArticle.body }).from(lawArticle).where(inArray(lawArticle.versionId, ids)) : [];
  const out: LawFindEntry[] = [];
  for (const [law, v] of cur) {
    const places = (jo: string) =>
      LAW_REFS.filter((r) => lawKeyOf(r.law) === lawKeyOf(law) && r.jo === jo)
        .flatMap((r) => r.places.map((p) => `${p.where} ${p.text}`))
        .join("\n");
    out.push({
      law,
      arts: arts
        .filter((a) => a.versionId === v.id)
        .map((a) => ({ jo: a.jo, title: a.title ?? "", text: `${a.body}\n${places(a.jo)}` })),
      forms: ((v.byl as Byl[] | null) ?? []).map((b) => ({ label: `${/서식|별지/.test(b.kind) ? "별지" : "별표"} ${b.no}${b.branch ? `의${b.branch}` : ""}`, title: decodeEnt(b.title) })),
    });
  }
  return out;
}
