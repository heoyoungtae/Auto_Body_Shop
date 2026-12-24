// 견적 기준 엑셀 받기·올리기(대표 2026-12-04 "엑셀 내보내기/가져오기도"). 설정 › 견적 기준.
// 받기: 한 파일에 시트별(안내·차 부위·같은 번호 안 차례·같이 넣는 작업·공임 기준표(보기만)).
// 올리기: 바로 바꾸지 않고 바뀐 것만 먼저 보여 준다(미리 보기). 고른 것만 적용하고, 적용은 각 기준의 이력에 남는다.
// 코드(부위 코드·규칙 id)는 차 그림·기록과 묶여 있어 엑셀로 바꾸지 못한다(바꾸면 '건너뜀').
import { eq } from "drizzle-orm";
import type { Db } from "@/db/client";
import { appConfig } from "@/db/schema";
import { can } from "@/modules/auth/permissions";
import type { Role } from "@/modules/auth/roles";
import { readXlsxSheets, SheetError, type Grid } from "@/modules/bank/sheet-read";
import { writeAudit } from "@/modules/platform/audit";
import { UserError } from "@/modules/platform/errors";
import { writeXlsx, type XSheet } from "@/modules/platform/xlsx-write";
import { BODY_PARTS, BODY_TYPES, type BodyType, isPart, partLabel, partsOf, SUB_PARTS, viewsOf } from "./body-map";
import { areaOf, CALC_WORDS, CAT_STEPS, type CatStep, type EstimateBasis, type EstimateCalc, isCatStep, normCalc, PART_AREAS } from "./estimate-basis";
import { loadBasis, saveCalc, saveCatOrder, savePartOrder } from "./estimate-basis-store";
import { checkRule, checkWhen, isDefaultRule, loadDetachRules, replaceDetachRules, ruleText } from "./detach-rules";
import { isRuleWhen, RULE_WHEN, whenOf, type DetachRule, type RuleWhen } from "./estimate-rules";
import { laborCatalog, loadLabor } from "./labor-store";
import { loadSubParts, parseSubParts, saveSubParts, type SubPartExtras } from "./sub-parts";
import { josa } from "@/modules/platform/josa";

type Actor = { id: string; roles: readonly Role[] };
const BODIES = Object.keys(BODY_TYPES) as BodyType[];
const VIEW_KO: Record<string, string> = { front: "앞", rear: "뒤", top: "위", left: "운전석 옆", right: "조수석 옆" };
export const SHEETS = { guide: "안내", parts: "차 부위", cats: "같은 번호 안 차례", calc: "계산 비율", detach: "같이 넣는 작업", labor: "공임 기준표(보기만)" } as const;
const OX = (b: boolean) => (b ? "O" : "X");
const isO = (v: unknown) => /^(o|ㅇ|예|켬|y|yes|true|1|v|✓)$/i.test(String(v ?? "").trim());

const CALC_ROWS: { k: keyof EstimateCalc; label: string; note: string }[] = [
  { k: "spotPct", label: "부분 도장 비율(%)", note: "부분 도장 = 판 도장 공임·재료비의 몇 %" },
  { k: "innerPct", label: "안쪽(내판) 비율(%)", note: "안쪽(내판) 도장 = 판 도장의 몇 %" },
  { k: "moldingWords", label: CALC_WORDS.moldingWords, note: "세부 부위 이름에 들어 있으면 몰딩 공임(쉼표로 나눔)" },
  { k: "spoilerWords", label: CALC_WORDS.spoilerWords, note: "세부 부위 이름에 들어 있으면 스포일러 공임(쉼표로 나눔)" },
  { k: "notSmallWords", label: CALC_WORDS.notSmallWords, note: "들어 있으면 작은 부품으로 보지 않음(쉼표로 나눔)" },
  { k: "bitWords", label: CALC_WORDS.bitWords, note: "판 번호의 부품 줄 이름에 들어 있으면 판 교환으로 보지 않음(쉼표로 나눔)" },
];
const calcText = (k: keyof EstimateCalc, c: EstimateCalc) => (k === "spotPct" || k === "innerPct" ? `${c[k]}%` : c[k].join(", ") || "(없음)");

/** 견적 기준 엑셀 만들기 */
export async function basisWorkbook(db: Db): Promise<Buffer> {
  const [basis, extras, { rules }, table, catalog] = await Promise.all([loadBasis(db), loadSubParts(db), loadDetachRules(db), loadLabor(db), laborCatalog(db)]);
  const has = Object.fromEntries(BODIES.map((b) => [b, new Set(partsOf(b).map((p) => p.id))]));
  const sheets: XSheet[] = [
    {
      name: SHEETS.guide,
      widths: [110],
      rows: [
        ["제이모터스 견적 기준(설정 › 견적 기준에서 받은 파일)"],
        [""],
        ["고칠 수 있는 칸: '차 부위'의 차례·더한 세부 부위, '같은 번호 안 차례'의 차례, '계산 비율'의 값, '같이 넣는 작업'의 켬·칠하는 부위 코드·함께 떼는 부위 코드·부분 도장도."],
        ["부위 코드·규칙 id 는 차 그림·기록과 묶여 있어 바꾸지 않습니다(바꾸면 올릴 때 건너뜁니다). 새 규칙은 id 칸을 비워 두고 줄을 더합니다."],
        ["차례는 숫자만 바꾸면 됩니다(같은 숫자가 둘이면 위에 있는 줄이 먼저). 줄 순서를 바꿔도 됩니다."],
        ["고친 파일을 설정 › 견적 기준 › 엑셀 올리기로 올리면 바뀐 것만 먼저 보여 주고, 고른 것만 적용합니다. 적용한 것은 바꾼 이력에 남습니다."],
        ["공임 기준표는 보기만 합니다(값을 바꾸면 적용일·사유가 필요해 설정 › 공임 기준표 화면에서 고칩니다). 업체 단가표는 그 화면의 엑셀을 씁니다."],
      ],
    },
    {
      name: SHEETS.parts,
      header: true,
      widths: [6, 14, 22, 11, 26, 50, 40, ...BODIES.map(() => 9)],
      rows: [
        ["차례", "부위 코드", "부위", "묶음", "그림 면", "기본 세부 부위(보기만)", "더한 세부 부위(쉼표로)", ...BODIES.map((b) => BODY_TYPES[b])],
        ...basis.partOrder.map((id, i) => [i + 1, id, partLabel(id), PART_AREAS[areaOf(id)], viewsOf(id).map((v) => VIEW_KO[v]).join(" · "), (SUB_PARTS[id] ?? []).join(", "), (extras[id] ?? []).join(", "), ...BODIES.map((b) => (has[b].has(id) ? "있음" : "없음"))]),
      ],
    },
    {
      name: SHEETS.cats,
      header: true,
      widths: [6, 10, 28],
      rows: [["차례", "키", "이름"], ...basis.catOrder.map((k, i) => [i + 1, k, CAT_STEPS[k].label])],
    },
    {
      name: SHEETS.calc,
      header: true,
      widths: [26, 44, 70],
      rows: [
        ["항목", "값", "설명"],
        ...CALC_ROWS.map((r) => [r.label, r.k === "spotPct" || r.k === "innerPct" ? basis.calc[r.k] : basis.calc[r.k].join(", "), r.note]),
      ],
    },
    {
      name: SHEETS.detach,
      header: true,
      widths: [6, 16, 22, 34, 44, 12, 12, 28],
      lists: [
        { col: 0, values: ["O", "X"] },
        { col: 5, values: ["O", "X"] },
      ],
      rows: [["켬", "칠하는 부위 코드", "칠하는 부위", "함께 떼는 부위 코드(쉼표로)", "함께 떼는 부위", "부분 도장도", "규칙 id", "작업(판금+도장, 도장만, 교환, 탈부착만 중 쉼표로)"], ...rules.filter((r) => !r.items?.length && !r.rate && !r.models?.length && !r.subs?.length).map((r) => [OX(r.on), r.paint, partLabel(r.paint), r.detach.join(", "), r.detach.map(partLabel).join(", "), OX(r.spot), r.id, whenOf(r).map((w) => RULE_WHEN[w]).join(", ")])],
    },
    {
      name: SHEETS.labor,
      header: true,
      widths: [16, 14, 40, 12, 8],
      rows: [["코드", "묶음", "항목", "값", "단위"], ...catalog.filter((d) => !d.hidden).map((d) => [d.code, d.section, d.name, table[d.code] ?? d.value, d.kind === "hours" ? "분" : d.kind === "pct" ? "%" : "원"])],
    },
  ];
  return writeXlsx(sheets);
}

// ── 올리기: 미리 보기 ──────────────────────────────────────────────
export type BasisChange = {
  id: string;
  sheet: string;
  what: string;
  before: string;
  after: string;
  /** 적용할 수 없는 줄(코드를 바꿈 등) */
  skip?: string;
  /** 적용할 값 */
  apply: { kind: "partOrder"; order: string[] } | { kind: "catOrder"; order: CatStep[] } | { kind: "subParts"; part: string; list: string[] } | { kind: "detach"; rules: DetachRule[] } | { kind: "calc"; key: keyof EstimateCalc; value: unknown };
};
const PENDING = "estimate.basis_import";
type Pending = { by: string; at: string; file: string; changes: BasisChange[] };

const str = (v: unknown) => (v == null ? "" : String(v).trim());
const find = (sheets: { name: string; grid: Grid }[], name: string) => sheets.find((s) => s.name.replace(/\s/g, "") === name.replace(/\s/g, ""))?.grid;
/** 머리줄 칸 찾기(이름 앞부분으로) */
const colOf = (head: unknown[], label: string) => head.findIndex((h) => str(h).replace(/\s/g, "").startsWith(label.replace(/\s/g, "")));

/** 차례 칸(숫자)으로 줄을 다시 놓는다. 숫자가 같거나 없으면 엑셀 줄 순서 */
function byRank<T>(rows: { rank: number | null; i: number; v: T }[]): T[] {
  return [...rows].sort((a, b) => (a.rank ?? 1e9) - (b.rank ?? 1e9) || a.i - b.i).map((r) => r.v);
}

/** 올린 엑셀과 지금 기준을 견줘 바뀐 것만 고른다(DB는 바꾸지 않음) */
export function diffBasis(sheets: { name: string; grid: Grid }[], cur: { basis: EstimateBasis; extras: SubPartExtras; rules: DetachRule[] }): BasisChange[] {
  const out: BasisChange[] = [];
  // 차 부위: 차례·더한 세부 부위
  const pg = find(sheets, SHEETS.parts);
  if (pg?.length) {
    const h = pg[0] ?? [];
    const [cR, cC, cX] = [colOf(h, "차례"), colOf(h, "부위 코드"), colOf(h, "더한 세부 부위")];
    if (cC < 0) throw new UserError("'차 부위' 시트에 '부위 코드' 칸이 없습니다. 받은 파일의 머리줄을 지우지 말고 고쳐 주세요");
    const rows: { rank: number | null; i: number; v: string }[] = [];
    pg.slice(1).forEach((r, i) => {
      const code = str(r?.[cC]);
      if (!code) return;
      if (!isPart(code)) {
        out.push({ id: `part-code-${i}`, sheet: SHEETS.parts, what: `${i + 2}번째 줄 부위 코드`, before: "", after: code, skip: "모르는 부위 코드라 건너뜁니다(부위 코드는 바꾸지 않습니다)", apply: { kind: "subParts", part: "", list: [] } });
        return;
      }
      const n = Number(r?.[cR]);
      rows.push({ rank: cR >= 0 && Number.isFinite(n) && str(r?.[cR]) !== "" ? n : null, i, v: code });
      if (cX >= 0) {
        const list = parseSubParts(code, str(r?.[cX]));
        const before = cur.extras[code] ?? [];
        if (list.join("|") !== before.join("|")) out.push({ id: `sub-${code}`, sheet: SHEETS.parts, what: `${partLabel(code)} 더한 세부 부위`, before: before.join(", ") || "(없음)", after: list.join(", ") || "(없음)", apply: { kind: "subParts", part: code, list } });
      }
    });
    const seen = new Set<string>();
    const order = byRank(rows).filter((p) => (seen.has(p) ? false : (seen.add(p), true)));
    // 엑셀에서 빠진 부위는 지금 차례에서 그 자리 근처로(normPartOrder 가 채움)
    if (order.length && order.join() !== cur.basis.partOrder.filter((p) => seen.has(p)).join()) {
      const moved = order.filter((p, i) => cur.basis.partOrder.filter((x) => seen.has(x))[i] !== p);
      out.push({ id: "partOrder", sheet: SHEETS.parts, what: `부위 차례(${moved.length}곳 자리 바뀜)`, before: cur.basis.partOrder.slice(0, 8).map(partLabel).join(" → ") + " …", after: order.slice(0, 8).map(partLabel).join(" → ") + " …", apply: { kind: "partOrder", order } });
    }
  }
  // 같은 번호 안 차례
  const cg = find(sheets, SHEETS.cats);
  if (cg?.length) {
    const h = cg[0] ?? [];
    const [cR, cK] = [colOf(h, "차례"), colOf(h, "키")];
    if (cK >= 0) {
      const rows = cg
        .slice(1)
        .map((r, i) => ({ rank: Number.isFinite(Number(r?.[cR])) && str(r?.[cR]) !== "" ? Number(r?.[cR]) : null, i, v: str(r?.[cK]) }))
        .filter((r) => isCatStep(r.v)) as { rank: number | null; i: number; v: CatStep }[];
      const order = [...new Set(byRank(rows))];
      if (order.length && order.join() !== cur.basis.catOrder.slice(0, order.length).join() && order.join() !== cur.basis.catOrder.join())
        out.push({ id: "catOrder", sheet: SHEETS.cats, what: "같은 번호 안 차례", before: cur.basis.catOrder.map((k) => CAT_STEPS[k].label).join(" → "), after: order.map((k) => CAT_STEPS[k].label).join(" → "), apply: { kind: "catOrder", order } });
    }
  }
  // 계산 비율: 항목마다 한 줄(항목 이름으로 찾음)
  const kg = find(sheets, SHEETS.calc);
  if (kg?.length) {
    const h = kg[0] ?? [];
    const [cN, cV] = [colOf(h, "항목"), colOf(h, "값")];
    if (cN >= 0 && cV >= 0)
      for (const r of kg.slice(1)) {
        // 예전에 내려받은 표의 이름('부분도색 비율', 2026-12-17 '부분 도장'으로 바꿈)도 받는다
        const name = str(r?.[cN]).replace(/\s/g, "").replace(/^부분도색/, "부분도장");
        const row = CALC_ROWS.find((x) => x.label.replace(/\s/g, "") === name);
        if (!row) continue;
        const raw = str(r?.[cV]).replace(/%$/, "");
        const next = normCalc({ ...cur.basis.calc, [row.k]: raw });
        if (JSON.stringify(next[row.k]) === JSON.stringify(cur.basis.calc[row.k])) continue;
        out.push({ id: `calc-${row.k}`, sheet: SHEETS.calc, what: row.label, before: calcText(row.k, cur.basis.calc), after: calcText(row.k, next), apply: { kind: "calc", key: row.k, value: next[row.k] } });
      }
  }
  // 같이 넣는 작업: 규칙마다 한 줄씩(더함·고침·켬/끔·엑셀에 없음=지움)
  const dg = find(sheets, SHEETS.detach);
  if (dg?.length) {
    const h = dg[0] ?? [];
    const [cOn, cP, cD, cS, cId, cW] = [colOf(h, "켬"), colOf(h, "칠하는 부위 코드"), colOf(h, "함께 떼는 부위 코드"), colOf(h, "부분 도장도"), colOf(h, "규칙 id"), colOf(h, "작업")];
    if (cP < 0 || cD < 0) throw new UserError("'같이 넣는 작업' 시트에 '칠하는 부위 코드'·'함께 떼는 부위 코드' 칸이 없습니다");
    const seen = new Set<string>();
    dg.slice(1).forEach((r, i) => {
      const paint = str(r?.[cP]);
      if (!paint) return;
      const id = cId >= 0 ? str(r?.[cId]) : "";
      const detach = str(r?.[cD])
        .split(/[,\s]+/)
        .filter(Boolean);
      const on = cOn < 0 ? true : isO(r?.[cOn]);
      const spot = cS < 0 ? true : isO(r?.[cS]);
      const old = id ? cur.rules.find((x) => x.id === id) : undefined;
      if (id && !old) {
        out.push({ id: `det-bad-${i}`, sheet: SHEETS.detach, what: `${i + 2}번째 줄`, before: "", after: id, skip: "없는 규칙 id 입니다(새 규칙은 id 칸을 비웁니다)", apply: { kind: "detach", rules: [] } });
        return;
      }
      if (old) seen.add(old.id);
      let list: string[];
      let when: RuleWhen[] | undefined = old?.when;
      try {
        if (!isPart(paint)) throw new UserError(`부위 코드 '${paint}'${josa(paint, "을")} 모릅니다`);
        if (cW >= 0 && str(r?.[cW])) {
          const names = str(r?.[cW]).split(/[,·]+/).map((t) => t.replace(/\s+/g, "")).filter(Boolean);
          const byName = Object.fromEntries(Object.entries(RULE_WHEN).map(([k, v]) => [v.replace(/\s+/g, ""), k]));
          const badW = names.filter((t) => !byName[t] && !isRuleWhen(t));
          if (badW.length) throw new UserError(`모르는 작업: ${badW.join(", ")}(판금+도장, 도장만, 교환, 탈부착만)`);
          when = checkWhen(names.map((t) => byName[t] ?? t));
        }
        const bad = detach.filter((p) => !isPart(p));
        if (bad.length) throw new UserError(`모르는 부위 코드: ${bad.join(", ")}`);
        list = checkRule(paint, detach);
      } catch (e) {
        out.push({ id: `det-err-${i}`, sheet: SHEETS.detach, what: `${i + 2}번째 줄`, before: old ? ruleText(old) : "", after: `${paint} → ${detach.join(", ")}`, skip: e instanceof Error ? e.message : "읽지 못함", apply: { kind: "detach", rules: [] } });
        return;
      }
      const next: DetachRule = { id: old?.id ?? "", paint, detach: list, spot, on, ...(when ? { when } : {}), ...(old?.items?.length ? { items: old.items } : {}), ...(old?.rate ? { rate: old.rate } : {}), ...(old?.models?.length ? { models: old.models } : {}), ...(old?.subs?.length ? { subs: old.subs } : {}) };
      const txt = (x: DetachRule) => `${x.on ? "" : "(꺼짐) "}${ruleText(x)}${x.spot ? "" : " · 부분 도장 땐 안 넣음"}`;
      if (!old) out.push({ id: `det-new-${i}`, sheet: SHEETS.detach, what: "규칙 더함", before: "(없음)", after: txt(next), apply: { kind: "detach", rules: [next] } });
      else if (old.paint !== next.paint || old.detach.join() !== next.detach.join() || old.spot !== next.spot || old.on !== next.on || whenOf(old).join() !== whenOf(next).join()) out.push({ id: `det-${old.id}`, sheet: SHEETS.detach, what: "규칙 고침", before: txt(old), after: txt(next), apply: { kind: "detach", rules: [next] } });
    });
    // 작업 항목·업체 규칙(견적에서 바로 저장, 대표 2026-12-07)은 엑셀에 싣지 않고 설정 화면에서만 고친다
    for (const r of cur.rules) if (!seen.has(r.id) && !r.items?.length && !r.rate && !r.models?.length && !r.subs?.length && !isDefaultRule(r.id)) out.push({ id: `det-del-${r.id}`, sheet: SHEETS.detach, what: "엑셀에 없는 규칙(지우기)", before: ruleText(r), after: "(지움)", apply: { kind: "detach", rules: [{ ...r, detach: [] }] } });
  }
  return out;
}

/** 올린 엑셀을 읽어 미리 보기로 둔다(아직 적용 안 함) */
export async function stageBasisImport(db: Db, actor: Actor, bytes: Uint8Array, file: string, now = new Date()) {
  if (!can(actor, "settings.edit")) throw new UserError("견적 기준은 대표가 바꿉니다(권한표 '설정 바꾸기')");
  if (!bytes.length) throw new UserError("올릴 엑셀 파일을 골라 주세요");
  if (bytes.length > 5 * 1024 * 1024) throw new UserError("파일이 너무 큽니다(5MB까지)");
  let sheets: { name: string; grid: Grid }[];
  try {
    sheets = readXlsxSheets(bytes);
  } catch (e) {
    throw new UserError(e instanceof SheetError ? e.message : "엑셀을 읽지 못했습니다. 설정 › 견적 기준에서 받은 파일을 고쳐 올려 주세요");
  }
  if (![SHEETS.parts, SHEETS.cats, SHEETS.calc, SHEETS.detach].some((n) => find(sheets, n))) throw new UserError("견적 기준 엑셀이 아닙니다('차 부위'·'같은 번호 안 차례'·'같이 넣는 작업' 시트가 없음). 설정 › 견적 기준 › 엑셀로 받기로 받은 파일을 고쳐 올려 주세요");
  const [basis, extras, { rules }] = await Promise.all([loadBasis(db), loadSubParts(db), loadDetachRules(db)]);
  const changes = diffBasis(sheets, { basis, extras, rules });
  const data: Pending = { by: actor.id, at: now.toISOString(), file: file.slice(0, 120), changes };
  await db.insert(appConfig).values({ key: PENDING, data, updatedBy: actor.id, updatedAt: now }).onConflictDoUpdate({ target: appConfig.key, set: { data, updatedBy: actor.id, updatedAt: now } });
  return changes;
}

export async function pendingBasisImport(db: Db): Promise<Pending | null> {
  const [c] = await db.select({ data: appConfig.data }).from(appConfig).where(eq(appConfig.key, PENDING));
  const d = c?.data as Pending | undefined;
  return d && Array.isArray(d.changes) ? d : null;
}

export async function dropBasisImport(db: Db, actor?: Actor) {
  if (actor && !can(actor, "settings.edit")) throw new UserError("견적 기준은 대표가 바꿉니다(권한표 '설정 바꾸기')");
  await db.delete(appConfig).where(eq(appConfig.key, PENDING));
}

/** 미리 보기에서 고른 것만 적용. 적용한 수를 돌려준다 */
export async function applyBasisImport(db: Db, actor: Actor, ids: string[], now = new Date()) {
  if (!can(actor, "settings.edit")) throw new UserError("견적 기준은 대표가 바꿉니다(권한표 '설정 바꾸기')");
  const p = await pendingBasisImport(db);
  if (!p) throw new UserError("올린 엑셀이 없습니다. 다시 올려 주세요");
  const pick = p.changes.filter((c) => !c.skip && ids.includes(c.id));
  if (!pick.length) throw new UserError("적용할 것을 하나 이상 골라 주세요");
  const what = `엑셀 올리기(${p.file})`;
  for (const c of pick) {
    if (c.apply.kind === "partOrder") await savePartOrder(db, actor, c.apply.order, `${what}: 부위 차례`, now);
    else if (c.apply.kind === "catOrder") await saveCatOrder(db, actor, c.apply.order, now);
    else if (c.apply.kind === "subParts") await saveSubParts(db, actor, c.apply.part, c.apply.list.join("\n"));
  }
  // 계산 비율은 모아 한 번에
  const calc = pick.flatMap((c) => (c.apply.kind === "calc" ? [[c.apply.key, c.apply.value] as const] : []));
  if (calc.length) await saveCalc(db, actor, Object.fromEntries(calc), now);
  // 같이 넣는 작업은 고른 것을 모아 한 번에(이력 한 줄)
  const det = pick.flatMap((c) => (c.apply.kind === "detach" ? c.apply.rules : []));
  if (det.length) {
    const { rules } = await loadDetachRules(db);
    let next = rules.map((r) => ({ ...r }));
    for (const r of det) {
      if (!r.detach.length) next = next.filter((x) => x.id !== r.id);
      else if (r.id && next.some((x) => x.id === r.id)) next = next.map((x) => (x.id === r.id ? r : x));
      else next.push({ ...r, id: `r${now.getTime().toString(36)}${next.length}` });
    }
    await replaceDetachRules(db, actor, next, `${what}: ${det.length}줄`);
  }
  await writeAudit(db, { actorId: actor.id, action: "estimate.basis_import", entityType: "app_config", entityId: PENDING, after: { file: p.file, applied: pick.map((c) => `${c.sheet} · ${c.what}`) } });
  await dropBasisImport(db);
  return pick.length;
}
