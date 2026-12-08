// 설정 › 견적 기준(대표 2026-12-04 "기준을 설정 한 곳에서 관리", "부위도 견적항목 번호 붙일 때 우선 순위도 설정").
// 이 화면: 차 부위 40개 표(차례·좌우·코드·그림 면·세부 부위·차형)와 부위 차례·같은 번호 안 차례 고치기, 바꾼 이력.
// 다른 견적 기준(같이 넣는 작업·공임 기준표·업체 단가표·세부 부위·테크베이 글 읽기·견적 숫자)은 맨 위 탭으로 잇는다.
import { getDb } from "@/db/runtime";
import { can } from "@/modules/auth/permissions";
import { BODY_PARTS, BODY_TYPES, BODY_WORD_ORDER, type BodyType, partLabel, partsOf, VIEW_LABEL, viewsOf } from "@/modules/repair/body-map";
import { areaOf, CAT_STEPS, CAT_WORD_ORDER, DEFAULT_BASIS, DEFAULT_CALC, type EstimateBasis, PART_AREAS } from "@/modules/repair/estimate-basis";
import { LINE_CATEGORIES } from "@/modules/repair/estimate-rules";
import { auditWhat, BASIS_AUDIT, basisAudit, basisHistory, isDefaultBasis, loadBasis } from "@/modules/repair/estimate-basis-store";
import { loadSubParts, subPartsOf } from "@/modules/repair/sub-parts";
import { seoulDateTime } from "@/modules/platform/time";
import { appUser } from "@/db/schema";
import { inArray } from "drizzle-orm";
import { SubmitButton } from "../../_submit";
import { requireUser } from "../../_lib/session";
import { buttonClass, Card, ErrorBox, Notice, PageTitle, Panels } from "../../_ui";
import { BasisTabs } from "../_basis-tabs";
import { HelpButton } from "../../_help-drawer";
import { applyBasisImportAction, resetBasisAction, revertBasisAction, saveBumperDetachAction, saveCalcAction, saveCatOrderAction, savePartOrderAction, saveWordsAction, stageBasisImportAction } from "./actions";
import { CheckGroup, NumberField, TextAreaField, TextField } from "../../_input";
import { partnerTables } from "@/modules/repair/partner-rate";
import { pendingBasisImport } from "@/modules/repair/estimate-basis-xlsx";
import { AssistForm } from "../../_assist";
import { SheetFile } from "../../money/bank/sheet-file";
import { OrderEditor, type OrderRow } from "./order-editor";

const BODIES = Object.keys(BODY_TYPES) as BodyType[];
const SHORT: Record<BodyType, string> = {
  sedan: "세단",
  hatch: "해치백",
  suv: "SUV",
  van: "승합",
  pickup: "픽업",
  truck: "1톤",
};
const VIEW_SHORT: Record<string, string> = {
  front: "앞",
  rear: "뒤",
  top: "위",
  left: "운전석 옆",
  right: "조수석 옆",
};

export default async function EstimateBasisPage({ searchParams }: { searchParams: Promise<{ tab?: string; error?: string; notice?: string }> }) {
  const q = await searchParams;
  const user = await requireUser();
  const canEdit = can(user, "settings.edit");
  const db = await getDb();
  const history = q.tab === "history";
  const xlsx = q.tab === "import";
  const calcTab = q.tab === "calc";
  const wordsTab = q.tab === "words";
  const [basis, extras] = await Promise.all([loadBasis(db), loadSubParts(db)]);
  const has = Object.fromEntries(BODIES.map((b) => [b, new Set(partsOf(b).map((p) => p.id))]));
  const partRows: OrderRow[] = BODY_PARTS.map((p) => {
    const subs = subPartsOf(extras, p.id);
    return {
      id: p.id,
      label: partLabel(p.id),
      head: PART_AREAS[areaOf(p.id)],
      cells: [
        <code key="c" className="text-xs whitespace-nowrap text-[var(--muted)]">
          {p.id}
        </code>,
        <span key="v" className="text-xs text-[var(--muted)] whitespace-nowrap">
          {viewsOf(p.id)
            .map((v) => VIEW_SHORT[v] ?? VIEW_LABEL[v])
            .join(" · ")}
        </span>,
        <span key="s" className="text-xs whitespace-nowrap" title={subs.join(", ")}>
          {subs.slice(0, 2).join(", ")}
          {subs.length > 2 && <span className="text-[var(--muted)]"> +{subs.length - 2}</span>}
        </span>,
        <span key="b" className="font-mono text-xs tracking-widest whitespace-nowrap" title={BODIES.map((b) => `${BODY_TYPES[b]} ${has[b].has(p.id) ? "있음" : "없음"}`).join(", ")}>
          {BODIES.map((b) => (has[b].has(p.id) ? "●" : "·")).join("")}
        </span>,
      ],
    };
  });
  const catRows: OrderRow[] = Object.entries(CAT_STEPS).map(([k, v]) => ({
    id: k,
    label: v.label,
  }));
  return (
    <>
      <PageTitle help="settings.estimateBasis" std="STD-03 4절" sub="견적에 쓰는 기준을 한곳에서 보고 고칩니다. 앱 전체 규칙은 설정 › 규칙 한눈에서 봅니다.">
        견적 기준
      </PageTitle>
      <BasisTabs on={history ? "history" : xlsx ? "xlsx" : calcTab ? "calc" : wordsTab ? "words" : "order"} />
      <div className="mb-3 space-y-2">
        <ErrorBox message={q.error} />
        {q.notice && <Notice>{q.notice}</Notice>}
      </div>
      {history ? (
        <HistoryCards canEdit={canEdit} />
      ) : xlsx ? (
        <XlsxCards canEdit={canEdit} />
      ) : wordsTab ? (
        <WordsCards basis={basis} canEdit={canEdit} rates={wordsTab ? (await partnerTables(db)).map((t) => ({ id: t.id, name: t.name })) : []} />
      ) : calcTab ? (
        <div className="max-w-2xl">
          <CalcCard basis={basis} canEdit={canEdit} />
        </div>
      ) : (
        // 왼쪽 넓은 부위 표, 오른쪽 좁은 칸(같은 번호 안 차례·번호가 붙는 때)이 따라온다(빈 공간 없이)
        <div className="grid items-start gap-4 xl:grid-cols-[minmax(0,1fr)_20rem]">
          <Card title={`차 부위 ${BODY_PARTS.length}개 · 차례`} help={{ kind: "panel", id: "set.partOrder" }}>
            <p className="mb-2 text-xs text-[var(--muted)]">
              진단 번호(1번, 2번…)와 견적 줄이 이 차례로 놓입니다. 코드·그림 면(운=운전석 옆, 조=조수석 옆)·차형(●있음 · 없음, 차례: {BODIES.map((b) => SHORT[b]).join("·")})은 차 그림과 묶여 있어 보기만 합니다.
              {!canEdit && " 차례는 대표가 바꿉니다."}
            </p>
            <OrderEditor rows={partRows} initial={basis.partOrder} canEdit={canEdit} action={savePartOrderAction} name="order" heads={["코드", "그림 면", "세부 부위", "차형"]} saveLabel="부위 차례 저장" />
            {canEdit && JSON.stringify(basis.partOrder) !== JSON.stringify(DEFAULT_BASIS.partOrder) && <ResetForm which="part" label="부위 차례를 처음 값으로" />}
          </Card>
          <div className="space-y-4 xl:sticky xl:top-20">
            <Card title="같은 번호 안 차례" help={{ kind: "panel", id: "set.catOrder" }}>
              <p className="mb-2 text-xs text-[var(--muted)]">한 번호(부위) 안의 견적 줄을 놓는 차례입니다. 새 견적과 &lsquo;번호순으로 정렬&rsquo;에 씁니다. 견적에서 ▲▼로 바꾼 줄은 그대로 둡니다.</p>
              <OrderEditor rows={catRows} initial={basis.catOrder} canEdit={canEdit} action={saveCatOrderAction} name="cats" saveLabel="같은 번호 안 차례 저장" />
              {canEdit && JSON.stringify(basis.catOrder) !== JSON.stringify(DEFAULT_BASIS.catOrder) && <ResetForm which="cat" label="같은 번호 안 차례를 처음 값으로" />}
            </Card>
            <Card title="번호가 붙는 때" help={{ kind: "panel", id: "set.renumber" }}>
              <ul className="list-disc space-y-1 pl-5 text-sm">
                <li>진단을 처음 채울 때(입고 도면·테크베이 요청에서 불러옴) 부위 차례로 1번부터 붙습니다.</li>
                <li>진단에서 손으로 더한 부위는 맨 뒤 번호를 받습니다.</li>
                <li>
                  견적의 <b>번호순으로 정렬</b>을 누르면, 고객에게 보내기 전(견적이 모두 작성 중·검토 요청이고 작업 지시서가 없을 때)에는 번호도 부위 차례로 다시 매깁니다.
                </li>
                <li>고객에게 보낸 뒤에는 번호는 그대로 두고 줄만 정렬합니다(고객·작업자가 본 번호가 바뀌지 않게).</li>
              </ul>
              {isDefaultBasis(basis) && <p className="mt-2 text-xs text-[var(--muted)]">지금은 처음 값(앞에서 뒤로, 같은 자리면 운전석 먼저)입니다.</p>}
            </Card>
          </div>
        </div>
      )}
    </>
  );
}

function CalcCard({ basis, canEdit }: { basis: EstimateBasis; canEdit: boolean }) {
  return (
    <Card title="계산 비율 · 작은 부품" help={{ kind: "panel", id: "set.calc" }}>
      {canEdit ? (
        <AssistForm id="basis-calc" action={saveCalcAction} className="space-y-2">
          <div className="grid grid-cols-2 gap-2">
            <NumberField help="basis.spotPct" name="spotPct" required unit="%" min={0} max={100} defaultValue={basis.calc.spotPct} current={basis.calc.spotPct} suggested={DEFAULT_CALC.spotPct} />
            <NumberField help="basis.innerPct" name="innerPct" required unit="%" min={0} max={100} defaultValue={basis.calc.innerPct} current={basis.calc.innerPct} suggested={DEFAULT_CALC.innerPct} />
          </div>
          <TextField help="basis.moldingWords" name="moldingWords" defaultValue={basis.calc.moldingWords.join(", ")} />
          <TextField help="basis.spoilerWords" name="spoilerWords" defaultValue={basis.calc.spoilerWords.join(", ")} />
          <TextField help="basis.notSmallWords" name="notSmallWords" defaultValue={basis.calc.notSmallWords.join(", ")} />
          <SubmitButton>계산 비율 저장</SubmitButton>
        </AssistForm>
      ) : (
        <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-sm">
          <dt className="text-[var(--muted)]">부분도색</dt>
          <dd>판 도장의 {basis.calc.spotPct}%</dd>
          <dt className="text-[var(--muted)]">안쪽(내판)</dt>
          <dd>판 도장의 {basis.calc.innerPct}%</dd>
          <dt className="text-[var(--muted)]">몰딩 공임</dt>
          <dd>{basis.calc.moldingWords.join(", ") || "—"}</dd>
          <dt className="text-[var(--muted)]">스포일러 공임</dt>
          <dd>{basis.calc.spoilerWords.join(", ") || "—"}</dd>
          <dt className="text-[var(--muted)]">작은 부품 아님</dt>
          <dd>{basis.calc.notSmallWords.join(", ") || "—"}</dd>
        </dl>
      )}
      <p className="mt-2 text-xs text-[var(--muted)]">업체 단가표를 쓰는 견적의 부분도색은 그 업체의 부분도색 단가(SPOT)를 씁니다. 이미 만든 견적 줄은 바뀌지 않습니다.</p>
      {canEdit && JSON.stringify(basis.calc) !== JSON.stringify(DEFAULT_BASIS.calc) && <ResetForm which="calc" label="계산 비율을 처음 값으로" />}
    </Card>
  );
}

/** 범퍼 탈부착도 범퍼 오버홀로(대표 2026-12-08 '만들고 끈 채로 두기') */
function BumperDetachForm({ basis, canEdit, rates }: { basis: EstimateBasis; canEdit: boolean; rates: { id: string; name: string }[] }) {
  const b = basis.bumperDetach;
  const names = new Map(rates.map((r) => [r.id, r.name]));
  const who = b.rates.length ? b.rates.map((id) => names.get(id) ?? "지운 업체").join("·") + " 견적만" : "모든 견적";
  return (
    <div className="mt-3 border-t border-[var(--line)] pt-3">
      <div className="mb-1 flex items-center gap-1.5">
        <h3 className="text-sm font-semibold">범퍼 탈부착도 범퍼 오버홀로</h3>
        <HelpButton topic={{ kind: "panel", id: "set.bumperDetach" }} name="범퍼 탈부착도 범퍼 오버홀로" />
        <span className={`ml-auto rounded px-1.5 py-0.5 text-xs ${b.on ? "bg-[var(--accent-soft)] text-[var(--accent)]" : "bg-[var(--line)] text-[var(--muted)]"}`}>{b.on ? `켬 · ${who}` : "꺼짐"}</span>
      </div>
      {canEdit ? (
        <form action={saveBumperDetachAction} className="flex flex-wrap items-end gap-2">
          <CheckGroup help="basis.bumperDetach" name="on" options={[{ value: "on", label: "도장·판금 때 떼는 범퍼 탈부착을 범퍼 오버홀로(교환 때는 그대로)" }]} defaultChecked={b.on ? ["on"] : []} />
          {rates.length > 0 && <CheckGroup help="basis.bumperDetachRates" name="rates" label="적용할 업체(안 고르면 모든 견적)" options={rates.map((r) => ({ value: r.id, label: r.name }))} defaultChecked={b.rates} />}
          <SubmitButton>저장</SubmitButton>
        </form>
      ) : null}
    </div>
  );
}

function WordsCards({ basis, canEdit, rates }: { basis: EstimateBasis; canEdit: boolean; rates: { id: string; name: string }[] }) {
  const catChanged = JSON.stringify(basis.catWords) !== JSON.stringify(DEFAULT_BASIS.catWords);
  const bodyChanged = JSON.stringify(basis.bodyWords) !== JSON.stringify(DEFAULT_BASIS.bodyWords);
  return (
    <div className="grid items-start gap-4 xl:grid-cols-2">
      <Card title="견적 항목 구분 낱말" help={{ kind: "panel", id: "set.catWords" }}>
        <p className="mb-2 text-xs text-[var(--muted)]">공임 코드 없이 손으로 적은 견적 줄은 이름에 든 낱말로 구분(8가지)을 정합니다. 위에서부터 보고 먼저 걸린 구분을 씁니다. 공임 코드로 정하는 것(오버홀·탈부착·판금 코드 등)과 부품 줄은 그대로입니다.</p>
        {canEdit ? (
          <AssistForm id="basis-catwords" action={saveWordsAction} className="space-y-2">
            <input type="hidden" name="set" value="catWords" />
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
        {canEdit && catChanged && <ResetForm which="words" label="구분·차형 낱말을 처음 값으로" />}
        <BumperDetachForm basis={basis} canEdit={canEdit} rates={rates} />
      </Card>
      <Card title="차형 짐작 낱말" help={{ kind: "panel", id: "set.bodyWords" }}>
        <p className="mb-2 text-xs text-[var(--muted)]">차량에 차형을 고르지 않았으면 차종 이름에 든 낱말로 차 그림(세단·SUV…)을 짐작합니다. 위에서부터 보고, 아무것도 안 걸리면 세단입니다. 띄어쓰기는 무시하고, 두 글자 이하 영문·숫자(X5·Q7)는 뒤에 글자가 더 붙으면 안 걸립니다.</p>
        {canEdit ? (
          <AssistForm id="basis-bodywords" action={saveWordsAction} className="space-y-2">
            <input type="hidden" name="set" value="bodyWords" />
            {BODY_WORD_ORDER.map((k) => (
              <TextAreaField key={k} help="basis.bodyWords" name={`w_${k}`} label={k === "sedan" ? "세단(먼저 보는 예외)" : BODY_TYPES[k]} rows={k === "suv" ? 4 : 2} defaultValue={basis.bodyWords[k].join(", ")} />
            ))}
            <SubmitButton>차형 낱말 저장</SubmitButton>
          </AssistForm>
        ) : (
          <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-sm">
            {BODY_WORD_ORDER.map((k) => (
              <div key={k} className="contents">
                <dt className="text-[var(--muted)]">{BODY_TYPES[k]}</dt>
                <dd>{basis.bodyWords[k].join(", ") || "—"}</dd>
              </div>
            ))}
          </dl>
        )}
        {canEdit && bodyChanged && !catChanged && <ResetForm which="words" label="구분·차형 낱말을 처음 값으로" />}
      </Card>
    </div>
  );
}

function ResetForm({ which, label }: { which: "part" | "cat" | "calc" | "words"; label: string }) {
  return (
    <form action={resetBasisAction} className="mt-2">
      <input type="hidden" name="which" value={which} />
      <SubmitButton variant="secondary">{label}</SubmitButton>
    </form>
  );
}

async function HistoryCards({ canEdit }: { canEdit: boolean }) {
  const db = await getDb();
  const [mine, all] = await Promise.all([basisHistory(db), basisAudit(db)]);
  const names = new Map(
    (mine.length
      ? await db
          .select({ id: appUser.id, name: appUser.name })
          .from(appUser)
          .where(inArray(appUser.id, [...new Set(mine.map((h) => h.by))]))
      : []
    ).map((u) => [u.id, u.name]),
  );
  return (
    <Panels>
      <Card title="부위 차례·같은 번호 안 차례·계산 비율 이력" help={{ kind: "panel", id: "set.basisHistory" }}>
        {mine.length ? (
          <ul className="divide-y divide-[var(--line)] text-sm">
            {mine.map((h) => (
              <li key={h.at} className="flex flex-wrap items-center justify-between gap-2 py-1.5">
                <span>
                  <span className="text-[var(--muted)] tabular-nums">{seoulDateTime(h.at)}</span> {names.get(h.by) ?? ""} · {h.what}
                </span>
                {canEdit && (
                  <form action={revertBasisAction}>
                    <input type="hidden" name="at" value={h.at} />
                    <SubmitButton variant="secondary">이 바꿈 되돌리기</SubmitButton>
                  </form>
                )}
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-sm text-[var(--muted)]">아직 바꾼 적이 없습니다(처음 값 그대로).</p>
        )}
      </Card>
      <Card wide title="견적 기준 바꾼 이력 전체" help={{ kind: "panel", id: "set.basisAudit" }}>
        {all.length ? (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-[var(--line)] text-left text-xs text-[var(--muted)]">
                  <th className="py-1.5 pr-3 font-medium">때</th>
                  <th className="py-1.5 pr-3 font-medium">누가</th>
                  <th className="py-1.5 pr-3 font-medium">무엇</th>
                  <th className="py-1.5 font-medium">내용</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--line)]">
                {all.map((a, i) => (
                  <tr key={i}>
                    <td className="py-1 pr-3 whitespace-nowrap tabular-nums text-[var(--muted)]">{seoulDateTime(a.at)}</td>
                    <td className="py-1 pr-3 whitespace-nowrap">{a.by ?? "—"}</td>
                    <td className="py-1 pr-3 whitespace-nowrap">{BASIS_AUDIT[a.action] ?? a.action}</td>
                    <td className="py-1">{auditWhat(a.after)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <p className="text-sm text-[var(--muted)]">아직 기록이 없습니다.</p>
        )}
        <p className="mt-2 text-xs text-[var(--muted)]">공임 기준표·업체 단가표·테크베이 규칙은 그 화면에서도 이력과 되돌리기를 봅니다.</p>
      </Card>
    </Panels>
  );
}

async function XlsxCards({ canEdit }: { canEdit: boolean }) {
  const p = canEdit ? await pendingBasisImport(await getDb()) : null;
  return (
    <Panels>
      <Card title="엑셀 받기·올리기" help={{ kind: "panel", id: "set.basisXlsx" }}>
        <p className="mb-3 text-sm">견적 기준 전체를 엑셀 한 파일로 받습니다. 고쳐서 아래로 올리면 바뀐 것만 먼저 보여 줍니다.</p>
        <a href="/api/estimate-basis" className={buttonClass("secondary")}>
          엑셀로 받기
        </a>
        {canEdit ? (
          <AssistForm id="basis-import" action={stageBasisImportAction} className="mt-4 space-y-3" guard={false}>
            <SheetFile help="basis.file" />
            <SubmitButton>올려서 바뀐 것 보기</SubmitButton>
          </AssistForm>
        ) : (
          <p className="mt-3 text-sm text-[var(--muted)]">올리기(바꾸기)는 대표가 합니다.</p>
        )}
      </Card>
      {p && (
        <Card wide title={`올린 엑셀 — 바뀐 것 ${p.changes.length}가지`} help={{ kind: "panel", id: "set.basisPending" }}>
          <p className="mb-2 text-xs text-[var(--muted)]">
            {p.file} · {seoulDateTime(p.at)} 올림. 아직 아무것도 바뀌지 않았습니다.
          </p>
          {p.changes.length ? (
            <form action={applyBasisImportAction}>
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead>
                    <tr className="border-b border-[var(--line)] text-left text-xs text-[var(--muted)]">
                      <th className="py-1.5 pr-2 font-medium whitespace-nowrap">적용</th>
                      <th className="py-1.5 pr-3 font-medium">시트</th>
                      <th className="py-1.5 pr-3 font-medium">무엇</th>
                      <th className="py-1.5 pr-3 font-medium">지금</th>
                      <th className="py-1.5 font-medium">엑셀</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[var(--line)]">
                    {p.changes.map((c) => (
                      <tr key={c.id} className={c.skip ? "text-[var(--muted)]" : undefined}>
                        <td className="py-1 pr-2 align-top">
                          {c.skip ? "건너뜀" : <input type="checkbox" data-assist="group" name="pick" value={c.id} defaultChecked={!c.id.startsWith("det-del-")} className="size-4" aria-label={`${c.what} 적용`} />}
                        </td>
                        <td className="py-1 pr-3 align-top whitespace-nowrap">{c.sheet}</td>
                        <td className="py-1 pr-3 align-top">
                          {c.what}
                          {c.skip && <div className="text-xs text-[var(--warn)]">{c.skip}</div>}
                        </td>
                        <td className="py-1 pr-3 align-top">{c.before}</td>
                        <td className="py-1 align-top font-medium">{c.after}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <div className="mt-3 flex flex-wrap gap-2">
                <SubmitButton>고른 것 적용</SubmitButton>
                <SubmitButton variant="secondary" name="intent" value="drop" noValidate>
                  버리기(아무것도 안 바꿈)
                </SubmitButton>
              </div>
            </form>
          ) : (
            <form action={applyBasisImportAction} className="flex flex-wrap items-center gap-2 text-sm">
              <span>지금 기준과 다른 것이 없습니다.</span>
              <input type="hidden" name="intent" value="drop" />
              <SubmitButton variant="secondary">닫기</SubmitButton>
            </form>
          )}
        </Card>
      )}
    </Panels>
  );
}
