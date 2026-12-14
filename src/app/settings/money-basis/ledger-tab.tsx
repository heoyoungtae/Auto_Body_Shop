// 설정 › 돈·구매 기준 › 거래처 청구(대표 2026-12-04 "청구서는 정해진 청구 기간별로 자동", "모든 규칙은 설정에서").
// 기본값(청구 기간·거래명세서 양식·자동 발행·발행 대기 알림)과 업체별 청구 기간·양식, 바꾼 이력.
import Link from "@/app/_link";
import { inArray } from "drizzle-orm";
import { getDb } from "@/db/runtime";
import { appUser } from "@/db/schema";
import { ledgerBasisHistory, ledgerCustomers, loadLedgerBasis } from "@/modules/money/ledger-basis-store";
import { AP_CHECK_TERMS, BILL_PERIOD_OPTIONS, billPeriodLabel, CONFIRM_BY, DEFAULT_LEDGER_BASIS, INVOICE_MARKS, INVOICE_WHEN, parseBillPeriod, TRADE_FORMS, PAY_BY } from "@/modules/money/ledger-rules";
import { AR_PAY_TERMS } from "@/modules/money/credit-rules";
import { seoulDateTime } from "@/modules/platform/time";
import { AssistForm } from "../../_assist";
import { CheckGroup, MiniSelect, NumberField, RadioRow, SelectField } from "../../_input";
import { SubmitButton } from "../../_submit";
import { Badge, Card, Empty } from "../../_ui";
import { revertLedgerAction, saveLedgerBasisAction, saveLedgerCustomerAction } from "./actions";

const FORM_OPTS = Object.entries(TRADE_FORMS).map(([value, label]) => ({ value, label }));
const PAY_OPTS = Object.entries(PAY_BY).map(([value, label]) => ({ value, label }));
const CONFIRM_OPTS = Object.entries(CONFIRM_BY).map(([value, label]) => ({ value, label }));
const payText = (t: string | null, d: number | null) => (t === "next_day" ? `익월 ${d ?? 10}일` : (AR_PAY_TERMS[t as keyof typeof AR_PAY_TERMS] ?? "익월 말"));

export async function LedgerTab({ canEdit }: { canEdit: boolean }) {
  const db = await getDb();
  const [basis, cs, hs] = await Promise.all([loadLedgerBasis(db), ledgerCustomers(db), ledgerBasisHistory(db)]);
  const ids = [...new Set(hs.map((h) => h.by))];
  const names = new Map((ids.length ? await db.select({ id: appUser.id, name: appUser.name }).from(appUser).where(inArray(appUser.id, ids)) : []).map((u) => [u.id, u.name]));
  const changed = JSON.stringify(basis) !== JSON.stringify(DEFAULT_LEDGER_BASIS);
  return (
    <div className="grid items-start gap-4 xl:grid-cols-[24rem_minmax(0,1fr)]">
      <Card title="기본값" help={{ kind: "panel", id: "set.ledgerBasis" }} actions={changed ? <span className="text-xs text-[var(--muted)]">처음 값에서 바꿈</span> : undefined}>
        {/* 테크베이 단톡방 올리기 알림은 설정 › 테크베이에(대표 2026-12-09) — 여기는 링크 한 줄만 */}
        <p className="mb-3 text-xs">
          <Link href="/settings/techbay?tab=share" className="text-[var(--accent)]">
            테크베이 단톡방 올리기 알림은 설정 › 테크베이에서 →
          </Link>
        </p>
        {canEdit ? (
          <AssistForm id="ledger-basis" action={saveLedgerBasisAction} className="space-y-3">
            <SelectField help="ledger.period" name="period" required defaultValue={basis.period} options={BILL_PERIOD_OPTIONS} />
            <RadioRow help="ledger.form" name="form" required defaultValue={basis.form} options={FORM_OPTS} />
            <RadioRow help="ledger.autoIssue" name="autoIssue" required defaultValue={basis.autoIssue ? "1" : "0"} options={[{ value: "0", label: "안 함(사람이 발행)" }, { value: "1", label: "기간 끝나면 자동 발행" }]} />
            <NumberField help="ledger.remindDays" name="remindDays" required defaultValue={basis.remindDays} />
            <NumberField help="ledger.sendDay" name="sendDay" required defaultValue={basis.sendDay} />
            <RadioRow help="ledger.payBy" name="payBy" required defaultValue={basis.payBy} options={PAY_OPTS} />
            <RadioRow help="ledger.daySub" name="daySub" required defaultValue={basis.daySub ? "1" : "0"} options={[{ value: "0", label: "안 넣음" }, { value: "1", label: "출고일마다 소계" }]} />
            <RadioRow help="ledger.confirmBy" name="confirmBy" required defaultValue={basis.confirmBy} options={CONFIRM_OPTS} />
            <NumberField help="ledger.confirmDays" name="confirmDays" required defaultValue={basis.confirmDays} />
            <NumberField help="ledger.confirmLinkDays" name="confirmLinkDays" required defaultValue={basis.confirmLinkDays} />
            <RadioRow help="ledger.invoiceWhen" name="invoiceWhen" required defaultValue={basis.invoiceWhen} options={Object.entries(INVOICE_WHEN).map(([value, label]) => ({ value, label }))} />
            <NumberField help="ledger.invoiceLastDay" name="invoiceLastDay" required min={1} max={10} unit="일" defaultValue={basis.invoiceLastDay} />
            <RadioRow help="ledger.invoiceMark" name="invoiceMark" required defaultValue={basis.invoiceMark} options={Object.entries(INVOICE_MARKS).map(([value, label]) => ({ value, label }))} />
            <input type="hidden" name="apCheckSent" value="1" />
            <CheckGroup help="ledger.apCheck" name="apCheck" defaultChecked={basis.apCheck} options={Object.entries(AP_CHECK_TERMS).map(([value, label]) => ({ value, label }))} />
            <SubmitButton>저장</SubmitButton>
          </AssistForm>
        ) : (
          <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-sm">
            <dt className="text-[var(--muted)]">청구 기간</dt>
            <dd>{billPeriodLabel(parseBillPeriod(basis.period)!)}</dd>
            <dt className="text-[var(--muted)]">양식</dt>
            <dd>{TRADE_FORMS[basis.form]}</dd>
            <dt className="text-[var(--muted)]">자동 발행</dt>
            <dd>{basis.autoIssue ? "함" : "안 함"}</dd>
            <dt className="text-[var(--muted)]">발행 대기 알림</dt>
            <dd>{basis.remindDays}일 지나면 대표</dd>
            <dt className="text-[var(--muted)]">청구서 전달 기한</dt>
            <dd>다음 달 {basis.sendDay}일</dd>
            <dt className="text-[var(--muted)]">외상 수납</dt>
            <dd>{PAY_BY[basis.payBy]}</dd>
            <dt className="text-[var(--muted)]">청구서 일자별 소계</dt>
            <dd>{basis.daySub ? "넣음" : "안 넣음"}</dd>
            <dt className="text-[var(--muted)]">업체 확인</dt>
            <dd>
              {CONFIRM_BY[basis.confirmBy]}
              {basis.confirmBy !== "off" && ` · 답 없으면 ${basis.confirmDays ? `${basis.confirmDays}일 뒤 확인으로 봄` : "확인으로 보지 않음"} · 링크 ${basis.confirmLinkDays}일`}
            </dd>
            <dt className="text-[var(--muted)]">세금계산서</dt>
            <dd>
              {INVOICE_WHEN[basis.invoiceWhen]} · 늦어도 다음 달 {basis.invoiceLastDay}일(법정 10일) · {INVOICE_MARKS[basis.invoiceMark]}
            </dd>
            <dt className="text-[var(--muted)]">매입처 청구서 대조</dt>
            <dd>{basis.apCheck.length ? basis.apCheck.map((k) => AP_CHECK_TERMS[k as keyof typeof AP_CHECK_TERMS]).join("·") : "안 함"}</dd>
          </dl>
        )}
      </Card>
      <div className="space-y-4">
        <Card title={`업체별 ${cs.length}곳`} help={{ kind: "panel", id: "set.ledgerCust" }}>
          {cs.length ? (
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead className="text-left text-xs text-[var(--muted)]">
                  <tr>
                    <th className="py-1.5 pr-2 font-medium">업체</th>
                    <th className="pr-2 font-medium">결제</th>
                    <th className="pr-2 font-medium">청구 기간 · 거래명세서 양식 · 수납 · 업체 확인</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--line)]">
                  {cs.map((c) => (
                    <tr key={c.id}>
                      <td className="whitespace-nowrap py-1.5 pr-2">{c.name}</td>
                      <td className="whitespace-nowrap pr-2 text-xs">{payText(c.payTerm, c.payDay)}</td>
                      <td className="py-1">
                        {canEdit ? (
                          <form action={saveLedgerCustomerAction} className="flex flex-wrap items-center gap-1.5">
                            <input type="hidden" name="customerId" value={c.id} />
                            <MiniSelect help="ledger.period" name="billPeriod" defaultValue={c.billPeriod ?? ""} placeholder={`기본값(${billPeriodLabel(parseBillPeriod(basis.period)!)})`} options={BILL_PERIOD_OPTIONS} />
                            <MiniSelect help="ledger.form" name="tradeForm" defaultValue={c.tradeForm ?? ""} placeholder={`기본값(${TRADE_FORMS[basis.form]})`} options={FORM_OPTS} />
                            <MiniSelect help="ledger.payBy" name="payBy" defaultValue={c.payBy ?? ""} placeholder={`기본값(${PAY_BY[basis.payBy]})`} options={PAY_OPTS} />
                            <MiniSelect help="ledger.confirmBy" name="confirmBy" defaultValue={c.confirmBy ?? ""} placeholder={`기본값(업체 확인 ${CONFIRM_BY[basis.confirmBy]})`} options={CONFIRM_OPTS} />
                            <SubmitButton variant="secondary">저장</SubmitButton>
                          </form>
                        ) : (
                          <span>
                            {billPeriodLabel(c.rule.period)} {c.rule.periodOwn && <Badge>업체 값</Badge>} · {TRADE_FORMS[c.rule.form]} {c.rule.formOwn && <Badge>업체 값</Badge>} · {PAY_BY[c.rule.payBy]} {c.rule.payByOwn && <Badge>업체 값</Badge>} · 확인 {CONFIRM_BY[c.rule.confirmBy]} {c.rule.confirmByOwn && <Badge>업체 값</Badge>}
                          </span>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <Empty>업체 고객이 없습니다. 고객 화면에서 구분을 '업체'로 하면 여기 나옵니다.</Empty>
          )}
        </Card>
        <Card title="바꾼 이력" help={{ kind: "panel", id: "set.mbHistory" }}>
          {hs.length ? (
            <ul className="divide-y divide-[var(--line)] text-sm">
              {hs.map((h) => (
                <li key={h.at} className="flex flex-wrap items-center justify-between gap-2 py-1.5">
                  <span>
                    <span className="text-[var(--muted)] tabular-nums">{seoulDateTime(h.at)}</span> {names.get(h.by) ?? ""} · {h.what}
                  </span>
                  {canEdit && (
                    <form action={revertLedgerAction}>
                      <input type="hidden" name="at" value={h.at} />
                      <SubmitButton variant="secondary">되돌리기</SubmitButton>
                    </form>
                  )}
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-sm text-[var(--muted)]">아직 바꾼 적이 없습니다(처음 값 그대로).</p>
          )}
        </Card>
      </div>
    </div>
  );
}
