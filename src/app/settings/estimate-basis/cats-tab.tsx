// 설정 › 견적 기준 › 항목 구분 기준(대표 2026-12-08 "기존 규칙에 구분을 정하는 기준은 어디에?" → "제안대로 진행").
// ① 진단 조건별 구분 표, ② 공임 항목별 구분, ③ 손으로 적은 줄 낱말을 한 탭에서 본다(번호 = 적용 차례, 대표 2026-12-08 "1, 2, 3 순서는?"). 위에서부터 이 차례로 정한다(부품 줄은 늘 부품).
import Link from "@/app/_link";
import { LINE_CATEGORIES, type LineCategory } from "@/modules/repair/estimate-rules";
import { CAT_WORD_ORDER, DEFAULT_BASIS, type EstimateBasis } from "@/modules/repair/estimate-basis";
import { baseCodeCat, CAT_RULES_MAX, type CatRule, catRuleText, LINE_KIND_KEYS, LINE_KINDS, PART_GROUPS, RULE_METHODS, SCOPES, SMALLS } from "@/modules/repair/line-cat-rules";
import { GROUP_LABEL, LABOR_CATS, LABOR_LOCKED, type LaborCat } from "@/modules/repair/labor";
import { SubmitButton } from "../../_submit";
import { buttonClass, Card } from "../../_ui";
import { AllCheckGroup, CheckGroup, MiniSelect, SelectField, TextField } from "../../_input";
import { AssistForm } from "../../_assist";
import { catRuleOpAction, resetBasisAction, saveCatRuleAction, saveCodeCatsAction, saveWordsAction } from "./actions";

const BACK = "/settings/estimate-basis?tab=cats";
const catName = (c: string) => LINE_CATEGORIES[c as LineCategory] ?? c;
const CAT_OPTS = LABOR_CATS.map((c) => ({ value: c, label: catName(c) }));

type LaborRow = { code: string; section: string; name: string; cat?: LaborCat; kind: string; custom?: boolean };

export function CatsTab({ basis, canEdit, rates, labor, edit }: { basis: EstimateBasis; canEdit: boolean; rates: { id: string; name: string }[]; labor: LaborRow[]; edit?: string }) {
  const rateName = (id: string) => rates.find((r) => r.id === id)?.name ?? "지운 업체";
  const editing = edit === "new" ? null : basis.catRules.find((r) => r.id === edit);
  const rulesChanged = JSON.stringify(basis.catRules) !== JSON.stringify(DEFAULT_BASIS.catRules) || Object.keys(basis.codeCats).length > 0 || JSON.stringify(basis.catWords) !== JSON.stringify(DEFAULT_BASIS.catWords);
  return (
    <div className="space-y-4">
      <p className="text-xs text-[var(--muted)]">견적 줄의 항목 구분(8가지)은 이 차례로 정합니다: 부품 줄은 늘 부품 → ① 진단 조건별 규칙(위에서부터 처음 맞는 줄) → ② 공임 항목별 구분 → ③ 코드 없이 적은 줄은 이름 낱말. 새로 만드는 견적과 '항목 구분 다시 분류' 제안부터 씁니다(이미 만든 견적은 그대로).</p>
      <Card title={`① 진단 조건별 구분 · ${basis.catRules.length}줄`} help={{ kind: "panel", id: "set.catRules" }} actions={canEdit && basis.catRules.length < CAT_RULES_MAX ? <Link href={`${BACK}&edit=new#cat-rule-form`} className={buttonClass("secondary")}>＋ 규칙 더하기</Link> : undefined}>
        <ol className="divide-y divide-[var(--line)]">
          {basis.catRules.map((r, i) => (
            <li key={r.id} className={`flex flex-wrap items-center gap-2 py-2 ${r.on ? "" : "opacity-60"}`}>
              <span className="w-5 text-right text-xs text-[var(--muted)]">{i + 1}</span>
              <span className={`rounded px-1.5 py-0.5 text-xs ${r.on ? "bg-[var(--accent-soft)] text-[var(--accent)]" : "bg-[var(--line)] text-[var(--muted)]"}`}>{r.on ? "켬" : "꺼짐"}</span>
              <div className="min-w-0 flex-1">
                {r.name && <div className="text-sm font-medium">{r.name}</div>}
                <div className="text-xs text-[var(--muted)]">{catRuleText(r, rateName, catName)}</div>
              </div>
              <span className="rounded border border-[var(--line-strong)] px-1.5 py-0.5 text-xs font-semibold">{catName(r.cat)}</span>
              {canEdit && (
                <span className="flex items-center gap-1">
                  <OpButton id={r.id} op="up" label="▲" title="위로" disabled={i === 0} />
                  <OpButton id={r.id} op="down" label="▼" title="아래로" disabled={i === basis.catRules.length - 1} />
                  <OpButton id={r.id} op="toggle" label={r.on ? "●" : "○"} title={r.on ? "끄기" : "켜기"} />
                  <Link href={`${BACK}&edit=${encodeURIComponent(r.id)}#cat-rule-form`} title="고치기" aria-label="고치기" className={`${buttonClass("secondary")} !min-h-8 !px-2`}>
                    ✎
                  </Link>
                  <OpButton id={r.id} op="delete" label="✕" title="지우기" />
                </span>
              )}
            </li>
          ))}
        </ol>
        {canEdit && (edit === "new" || editing) && <RuleForm rule={editing ?? null} rates={rates} />}
      </Card>
      <div className="grid items-start gap-4 xl:grid-cols-[minmax(0,1fr)_26rem]">
        <Card title="② 공임 항목별 구분" help={{ kind: "panel", id: "set.codeCats" }}>
          <CodeCats basis={basis} canEdit={canEdit} labor={labor} />
        </Card>
        <Card title="③ 손으로 적은 줄 낱말" help={{ kind: "panel", id: "set.catWords" }}>
          <p className="mb-2 text-xs text-[var(--muted)]">공임 코드 없이 손으로 적은 줄은 이름에 든 낱말로 구분을 정합니다. 위에서부터 보고 먼저 걸린 구분을 씁니다.</p>
          {canEdit ? (
            <AssistForm id="basis-catwords" action={saveWordsAction} className="space-y-2">
              <input type="hidden" name="set" value="catWords" />
              <input type="hidden" name="back" value="cats" />
              {CAT_WORD_ORDER.map((k) => (
                <TextField key={k} help="basis.catWords" name={`w_${k}`} label={LINE_CATEGORIES[k]} defaultValue={basis.catWords[k].join(", ")} />
              ))}
              <SubmitButton>구분 낱말 저장</SubmitButton>
            </AssistForm>
          ) : (
            <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-sm">
              {CAT_WORD_ORDER.map((k) => (
                <div key={k} className="contents">
                  <dt className="text-[var(--muted)]">{LINE_CATEGORIES[k]}</dt>
                  <dd>{basis.catWords[k].join(", ") || "—"}</dd>
                </div>
              ))}
            </dl>
          )}
        </Card>
      </div>
      {canEdit && rulesChanged && (
        <form action={resetBasisAction}>
          <input type="hidden" name="which" value="cats" />
          <SubmitButton variant="secondary">항목 구분 기준(①·②·③)을 모두 처음 값으로</SubmitButton>
        </form>
      )}
    </div>
  );
}

function OpButton({ id, op, label, title, disabled }: { id: string; op: "up" | "down" | "toggle" | "delete"; label: string; title: string; disabled?: boolean }) {
  return (
    <form action={catRuleOpAction}>
      <input type="hidden" name="id" value={id} />
      <input type="hidden" name="op" value={op} />
      <button type="submit" disabled={disabled} title={title} aria-label={title} className={`${buttonClass("secondary")} !min-h-8 !px-2 disabled:opacity-30`}>
        {label}
      </button>
    </form>
  );
}

function RuleForm({ rule, rates }: { rule: CatRule | null; rates: { id: string; name: string }[] }) {
  const r = rule;
  return (
    <AssistForm id="cat-rule-form" action={saveCatRuleAction} className="mt-3 space-y-2 border-t border-[var(--line)] pt-3">
      <h3 className="text-sm font-semibold">{r ? "규칙 고치기" : "규칙 더하기"}</h3>
      {r && <input type="hidden" name="id" value={r.id} />}
      <TextField help="catRule.name" name="name" label="이름(설명)" defaultValue={r?.name ?? ""} />
      <CheckGroup help="catRule.kinds" name="kinds" label="줄 종류" options={LINE_KIND_KEYS.map((k) => ({ value: k, label: LINE_KINDS[k] }))} defaultChecked={r?.kinds ?? []} />
      <AllCheckGroup help="catRule.parts" name="parts" label="줄 부위" options={PART_GROUPS.map((g) => ({ value: g, label: GROUP_LABEL[g] }))} defaultChecked={r?.parts ?? []} />
      <AllCheckGroup help="catRule.methods" name="methods" label="수리 방법" options={Object.entries(RULE_METHODS).map(([value, label]) => ({ value, label }))} defaultChecked={r?.methods ?? []} />
      <div className="flex flex-wrap gap-2">
        <SelectField help="catRule.scope" name="scope" label="도장 범위" defaultValue={r?.scope ?? "any"} options={Object.entries(SCOPES).map(([value, label]) => ({ value, label }))} />
        <SelectField help="catRule.small" name="small" label="작은 부품" defaultValue={r?.small ?? "any"} options={Object.entries(SMALLS).map(([value, label]) => ({ value, label }))} />
        <SelectField help="catRule.cat" name="cat" label="이 구분으로" required defaultValue={r?.cat ?? ""} placeholder="고르기" options={CAT_OPTS} />
      </div>
      {rates.length > 0 && <AllCheckGroup help="catRule.rates" name="rates" label="적용 업체" allText="모든 견적" options={rates.map((x) => ({ value: x.id, label: x.name }))} defaultChecked={r?.rates ?? []} />}
      <CheckGroup help="catRule.on" name="on" options={[{ value: "on", label: "켬" }]} defaultChecked={!r || r.on ? ["on"] : []} />
      <div className="flex gap-2">
        <SubmitButton>{r ? "규칙 저장" : "규칙 더하기"}</SubmitButton>
        <Link href={BACK} className={buttonClass("secondary")}>
          닫기
        </Link>
      </div>
    </AssistForm>
  );
}

function CodeCats({ basis, canEdit, labor }: { basis: EstimateBasis; canEdit: boolean; labor: LaborRow[] }) {
  const rows = labor.filter((d) => d.kind !== "pct" && !LABOR_LOCKED.has(d.code) && (d.cat || baseCodeCat(d.code)));
  const now = (d: LaborRow) => basis.codeCats[d.code] ?? baseCodeCat(d.code) ?? d.cat ?? "etc";
  const first = (d: LaborRow) => baseCodeCat(d.code) ?? d.cat ?? "etc";
  const table = (
    <table className="w-full text-sm">
      <thead>
        <tr className="text-left text-xs text-[var(--muted)]">
          <th className="py-1 pr-2 font-normal">묶음</th>
          <th className="py-1 pr-2 font-normal">항목</th>
          <th className="py-1 pr-2 font-normal">코드</th>
          <th className="py-1 font-normal">구분</th>
        </tr>
      </thead>
      <tbody className="divide-y divide-[var(--line)]">
        {rows.map((d, i) => {
          const changed = now(d) !== first(d);
          return (
            <tr key={d.code} className={changed ? "bg-[var(--accent-soft)]" : ""}>
              <td className="py-1 pr-2 text-xs text-[var(--muted)]">{rows[i - 1]?.section === d.section ? "" : d.section}</td>
              <td className="py-1 pr-2">{d.name}</td>
              <td className="py-1 pr-2">
                <code className="text-xs text-[var(--muted)]">{d.code}</code>
              </td>
              <td className="py-1">
                {canEdit ? <MiniSelect help="codeCat.cat" name={`c_${d.code}`} defaultValue={now(d)} options={CAT_OPTS} /> : catName(now(d))}
                {changed && <span className="ml-1 text-xs text-[var(--muted)]">처음: {catName(first(d))}</span>}
              </td>
            </tr>
          );
        })}
      </tbody>
    </table>
  );
  return (
    <>
      <p className="mb-2 text-xs text-[var(--muted)]">공임 항목마다 견적 줄 구분입니다. ① 규칙에 맞지 않는 줄은 이 구분을 씁니다. 바꾼 줄은 색으로 표시합니다. 업체 단가표의 판금 항목(손상 정도별)은 같은 부위 판금 항목의 구분을 따릅니다.</p>
      {canEdit ? (
        <form action={saveCodeCatsAction} className="space-y-2">
          {table}
          <SubmitButton>공임 항목 구분 저장</SubmitButton>
        </form>
      ) : (
        {table}
      )}
    </>
  );
}
