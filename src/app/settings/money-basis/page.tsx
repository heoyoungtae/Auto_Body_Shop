// 설정 › 돈·구매 기준(대표 2026-12-04 "모든 규칙은 설정에서", 3묶음).
// 통장 자동 분류 낱말, 입고 검수 항목, 협력업체 평가 항목 이름·배점을 보고 고친다. 숫자 기준(정책값)은 한눈에 보고 정책값 화면에서 고친다.
// 지출 계정·재고 단위는 회계 장부·품목 기록과 묶여 있어 보기만 한다.
import Link from "@/app/_link";
import { inArray } from "drizzle-orm";
import { getDb } from "@/db/runtime";
import { appUser } from "@/db/schema";
import { can } from "@/modules/auth/permissions";
import { EXP_CATEGORIES } from "@/modules/money/rules";
import { DEFAULT_POLICY, loadPolicy, type PolicyKey } from "@/modules/platform/policy";
import { seoulDateTime } from "@/modules/platform/time";
import { AUTO_CLASSES, autoClassLabel, autoKinds, DEFAULT_MONEY_BASIS } from "@/modules/purchase/money-basis";
import { isDefaultMoney, loadMoneyBasis, moneyBasisHistory, type MoneyPart } from "@/modules/purchase/money-basis-store";
import { STOCK_UNITS, type EvalItem, type ReceiptCfg } from "@/modules/purchase/rules";
import { AssistForm } from "../../_assist";
import { NumberField, RadioRow, TextAreaField, TextField } from "../../_input";
import { SubmitButton } from "../../_submit";
import { requireUser } from "../../_lib/session";
import { Badge, buttonClass, Card, ErrorBox, Notice, PageTitle } from "../../_ui";
import { canEditLedgerBasis } from "@/modules/money/ledger-basis-store";
import { LedgerTab } from "./ledger-tab";
import { receiptRowAction, resetMoneyAction, revertMoneyAction, saveBankWordsAction, saveEvalAction, saveReceiptAction, saveSmsWordsAction, saveTradeWordsAction } from "./actions";

const TABS = [
  { k: "", label: "통장 문자·자동 분류" },
  { k: "receipt", label: "입고 검수" },
  { k: "eval", label: "업체 평가" },
  { k: "kinds", label: "품목 구분 낱말" },
  { k: "ledger", label: "거래처 청구" },
  { k: "numbers", label: "숫자 기준" },
  { k: "view", label: "보기만" },
  { k: "history", label: "바꾼 이력" },
] as const;

/** 앱 안에 박혀 있다가 정책값으로 옮긴 돈·구매 숫자와, 원래 정책값이던 협력업체 기준 */
const NUMBER_KEYS: PolicyKey[] = ["supplier.register_min", "supplier.emergency_days", "supplier.improve_below", "supplier.stop_below", "stock.restock_paint", "stock.restock_consumable", "stock.expiry_alert_days", "stock.price_rise_pct", "money.ar_dun_days", "money.recur_diff_pct"];
const KIND_LABEL: Record<string, string> = { in: "입금", out: "출금" };

export default async function MoneyBasisPage({ searchParams }: { searchParams: Promise<{ tab?: string; k?: string; error?: string; notice?: string }> }) {
  const q = await searchParams;
  const user = await requireUser();
  const canEdit = can(user, "settings.edit");
  const db = await getDb();
  const mb = await loadMoneyBasis(db);
  const tab = TABS.some((t) => t.k === q.tab) ? (q.tab as string) : "";
  return (
    <>
      <PageTitle help="settings.moneyBasis" std="STD-07·12" sub={`통장 문자 읽기·자동 분류 낱말, 입고 검수 항목, 협력업체 평가 항목, 거래처 청구 기간·거래명세서 양식, 돈·구매 숫자 기준을 보고 고칩니다.${canEdit ? "" : " 바꾸는 것은 대표가 합니다."}`}>
        돈·구매 기준
      </PageTitle>
      <nav className="no-print mb-4 flex flex-wrap gap-1.5" aria-label="돈·구매 기준 탭">
        {TABS.map((t) => (
          <Link key={t.k} href={t.k ? `/settings/money-basis?tab=${t.k}` : "/settings/money-basis"} className={buttonClass(t.k === tab ? "primary" : "secondary")} aria-current={t.k === tab ? "page" : undefined}>
            {t.label}
          </Link>
        ))}
      </nav>
      <div className="mb-3 space-y-2">
        <ErrorBox message={q.error} />
        {q.notice && <Notice>{q.notice}</Notice>}
      </div>
      {tab === "" && <SmsWordsCards words={mb.smsWords} canEdit={canEdit} changed={!isDefaultMoney(mb, "smsWords")} />}
      {tab === "" && <BankCards words={mb.bankWords} canEdit={canEdit} changed={!isDefaultMoney(mb, "bankWords")} />}
      {tab === "receipt" && <ReceiptCards items={mb.receipt} canEdit={canEdit} edit={q.k} changed={!isDefaultMoney(mb, "receipt")} />}
      {tab === "eval" && <EvalCard items={mb.evalItems} canEdit={canEdit} changed={!isDefaultMoney(mb, "evalItems")} />}
      {tab === "kinds" && <TradeWordsCards words={mb.tradeWords} canEdit={canEdit} changed={!isDefaultMoney(mb, "tradeWords")} />}
      {tab === "ledger" && <LedgerTab canEdit={canEditLedgerBasis(user)} />}
      {tab === "numbers" && <NumbersCard canEdit={canEdit} />}
      {tab === "view" && <ViewCard />}
      {tab === "history" && <HistoryCard canEdit={canEdit} />}
    </>
  );
}

function ResetForm({ which, label }: { which: MoneyPart; label: string }) {
  return (
    <form action={resetMoneyAction} className="mt-2">
      <input type="hidden" name="which" value={which} />
      <SubmitButton variant="secondary">{label}</SubmitButton>
    </form>
  );
}

/** 통장 문자를 입금·출금으로 읽는 낱말(대표 2026-12-11 "수수료 문자도 읽게") */
function SmsWordsCards({ words, canEdit, changed }: { words: { in: string[]; out: string[] }; canEdit: boolean; changed: boolean }) {
  return (
    <div id="sms-words" className="mb-5">
      <p className="mb-3 text-sm text-[var(--muted)]">
        휴대폰에서 받은 은행 문자를 입금·출금으로 읽는 낱말입니다. 문자에 이 낱말이 있어야 거래로 읽고, 둘 다 있으면 먼저 나온 쪽으로 봅니다. 금액은 그 낱말 앞뒤에서 찾습니다. 통장 연동 설정의 &apos;읽지 못한 문자&apos;에 &apos;입금·출금 낱말이 없음&apos;이 보이면 그 문자의 낱말을 더한 뒤 &apos;다시 읽기&apos;를 누르세요.
      </p>
      <div className="grid items-start gap-4 md:grid-cols-2">
        {(["in", "out"] as const).map((side) => {
          const w = words[side];
          const diff = JSON.stringify(w) !== JSON.stringify(DEFAULT_MONEY_BASIS.smsWords[side]);
          return (
            <Card key={side} title={`문자 읽기 낱말: ${side === "in" ? "입금" : "출금"}`} help={{ kind: "panel", id: "set.mbSms" }} actions={diff ? <span className="text-xs text-[var(--muted)]">처음 값에서 바꿈</span> : undefined}>
              {canEdit ? (
                <AssistForm id={`mb-sms-${side}`} action={saveSmsWordsAction} className="space-y-2">
                  <input type="hidden" name="side" value={side} />
                  <TextAreaField help="mb.words" name="words" rows={Math.max(2, Math.ceil(w.join(", ").length / 40))} defaultValue={w.join(", ")} />
                  <SubmitButton>저장</SubmitButton>
                </AssistForm>
              ) : (
                <p className="text-sm">{w.join(", ")}</p>
              )}
            </Card>
          );
        })}
      </div>
      {canEdit && changed && <ResetForm which="smsWords" label="문자 읽기 낱말을 처음 값으로" />}
    </div>
  );
}

function TradeWordsCards({ words, canEdit, changed }: { words: { consumable: string[]; paint: string[] }; canEdit: boolean; changed: boolean }) {
  const label = { consumable: "소모품", paint: "도료" } as const;
  return (
    <div className="mb-5">
      <div className="grid items-start gap-4 md:grid-cols-2">
        {(["consumable", "paint"] as const).map((side) => {
          const w = words[side];
          const diff = JSON.stringify(w) !== JSON.stringify(DEFAULT_MONEY_BASIS.tradeWords[side]);
          return (
            <Card key={side} title={`품명 낱말: ${label[side]}`} help={{ kind: "panel", id: "set.mbTrade" }} actions={diff ? <span className="text-xs text-[var(--muted)]">처음 값에서 바꿈</span> : undefined}>
              {canEdit ? (
                <AssistForm id={`mb-trade-${side}`} action={saveTradeWordsAction} className="space-y-2">
                  <input type="hidden" name="side" value={side} />
                  <TextAreaField help="mb.words" name="words" rows={Math.max(2, Math.ceil(w.join(", ").length / 40))} defaultValue={w.join(", ")} />
                  <SubmitButton>저장</SubmitButton>
                </AssistForm>
              ) : (
                <p className="text-sm">{w.join(", ")}</p>
              )}
            </Card>
          );
        })}
      </div>
      {canEdit && changed && <ResetForm which="tradeWords" label="품목 구분 낱말을 처음 값으로" />}
    </div>
  );
}

function BankCards({ words, canEdit, changed }: { words: Record<string, string[]>; canEdit: boolean; changed: boolean }) {
  return (
    <>
      <p className="mb-3 text-sm text-[var(--muted)]">
        통장·카드 거래를 불러온 뒤 전표와 짝이 맞지 않으면, 상대방 이름이나 메모에 이 낱말이 들어 있는 거래를 그 분류로 저절로 나눕니다. 틀리면 거래 화면에서 사람이 바꿉니다. 띄어쓰기는 보지 않습니다.
      </p>
      <div className="grid items-start gap-4 md:grid-cols-2 2xl:grid-cols-3">
        {AUTO_CLASSES.map((c) => {
          const w = words[c] ?? [];
          const diff = JSON.stringify(w) !== JSON.stringify(DEFAULT_MONEY_BASIS.bankWords[c]);
          const side = autoKinds(c).map((k) => KIND_LABEL[k] ?? k).join("·");
          return (
            <Card key={c} id={`bank-${c}`} title={autoClassLabel(c)} help={{ kind: "panel", id: "set.mbBank" }} actions={<span className="text-xs text-[var(--muted)]">{side}{diff ? " · 처음 값에서 바꿈" : ""}</span>}>
              {canEdit ? (
                <AssistForm id={`mb-bank-${c}`} action={saveBankWordsAction} className="space-y-2">
                  <input type="hidden" name="cls" value={c} />
                  <TextAreaField help="mb.words" name="words" rows={Math.max(2, Math.ceil(w.join(", ").length / 40))} defaultValue={w.join(", ")} />
                  <SubmitButton>저장</SubmitButton>
                </AssistForm>
              ) : (
                <p className="text-sm">{w.join(", ") || <span className="text-[var(--muted)]">낱말 없음(자동 분류 안 함)</span>}</p>
              )}
            </Card>
          );
        })}
      </div>
      {canEdit && changed && <ResetForm which="bankWords" label="통장 자동 분류 낱말을 모두 처음 값으로" />}
    </>
  );
}

function ReceiptCards({ items, canEdit, edit, changed }: { items: ReceiptCfg[]; canEdit: boolean; edit?: string; changed: boolean }) {
  const sel = items.find((i) => i.key === edit);
  const title = `입고 검수 항목 ${items.filter((i) => i.on).length}/${items.length}`;
  return (
    <div className="grid items-start gap-4 xl:grid-cols-[minmax(0,1fr)_24rem]">
      <Card title={title} help={{ kind: "panel", id: "set.mbReceipt" }}>
        <p className="mb-2 text-xs text-[var(--muted)]">발주서 입고 검수(6.1~6.2) 때 모두 체크해야 저장되는 항목입니다. 끈 항목은 묻지 않습니다. 처음부터 있던 항목은 지우지 않고 끕니다.</p>
        <table className="w-full text-sm">
          <thead>
            <tr className="border-b border-[var(--line)] text-left text-xs text-[var(--muted)]">
              <th className="py-1.5 pr-2 font-medium">항목</th>
              <th className="py-1.5 pr-2 font-medium">묻는 때</th>
              {!canEdit && <th className="py-1.5 pr-2 font-medium">지금</th>}
              {canEdit && <th className="py-1.5 font-medium">바꾸기</th>}
            </tr>
          </thead>
          <tbody className="divide-y divide-[var(--line)]">
            {items.map((i) => (
              <tr key={i.key} className={`align-top ${i.on ? "" : "opacity-60"} ${i.key === edit ? "bg-[var(--accent-soft)]" : ""}`}>
                <td className="py-1.5 pr-2">{i.label}</td>
                <td className="py-1.5 pr-2 text-xs whitespace-nowrap">{i.paint ? "도료 있을 때만" : "늘"}</td>
                {!canEdit && (
                  <td className="py-1.5 pr-2 whitespace-nowrap">
                    <Badge tone={i.on ? "ok" : "neutral"}>{i.on ? "켜짐" : "꺼짐"}</Badge>
                  </td>
                )}
                {canEdit && (
                  <td className="py-1.5 whitespace-nowrap">
                    <form action={receiptRowAction} className="flex flex-nowrap items-center gap-1">
                      <input type="hidden" name="key" value={i.key} />
                      <Link href={`/settings/money-basis?tab=receipt&k=${i.key}`} className={buttonClass("secondary")} aria-label="고치기" title="고치기">
                        ✎
                      </Link>
                      <button name="intent" value="toggle" className={`${buttonClass("secondary")} ${i.on ? "text-[var(--ok)]" : ""}`} title={i.on ? "켜짐 — 누르면 끔" : "꺼짐 — 누르면 켬"}>
                        {i.on ? "켜짐" : "꺼짐"}
                      </button>
                      {!i.builtin && (
                        <button name="intent" value="remove" className={buttonClass("secondary")} aria-label="지우기" title="지우기">
                          ✕
                        </button>
                      )}
                    </form>
                  </td>
                )}
              </tr>
            ))}
          </tbody>
        </table>
        {canEdit && changed && <ResetForm which="receipt" label="입고 검수 항목을 처음 값으로" />}
      </Card>
      {canEdit && (
        <div className="xl:sticky xl:top-20">
          <Card title={sel ? `고치기: ${sel.label}` : "검수 항목 더하기"} help={{ kind: "panel", id: "set.mbReceiptEdit" }}>
            <AssistForm key={sel?.key ?? "new"} id={`mb-rc-${sel?.key ?? "new"}`} action={saveReceiptAction} className="space-y-2">
              {sel && <input type="hidden" name="key" value={sel.key} />}
              <TextField help="mb.receiptLabel" name="label" required defaultValue={sel?.label ?? ""} />
              <RadioRow help="mb.paint" name="paint" defaultValue={sel?.paint ? "1" : "0"} options={[{ value: "0", label: "늘 묻기" }, { value: "1", label: "도료 있을 때만" }]} />
              <div className="flex flex-wrap gap-2">
                <SubmitButton>{sel ? "고친 것 저장" : "더하기"}</SubmitButton>
                {sel && (
                  <Link href="/settings/money-basis?tab=receipt" className={buttonClass("secondary")}>
                    고치지 않고 새로 더하기
                  </Link>
                )}
              </div>
            </AssistForm>
          </Card>
        </div>
      )}
    </div>
  );
}

function EvalCard({ items, canEdit, changed }: { items: EvalItem[]; canEdit: boolean; changed: boolean }) {
  return (
    <div className="max-w-2xl">
      <Card title="협력업체 평가 항목(100점)" help={{ kind: "panel", id: "set.mbEval" }}>
        {canEdit ? (
          <AssistForm id="mb-eval" action={saveEvalAction} className="space-y-2">
            {items.map((i) => (
              <div key={i.key} className="fld-pair">
                <TextField help="mb.evalLabel" name={`label_${i.key}`} required defaultValue={i.label} />
                <NumberField help="mb.evalMax" name={`max_${i.key}`} required min={0} max={100} unit="점" defaultValue={i.max} />
              </div>
            ))}
            <SubmitButton>평가 항목 저장</SubmitButton>
          </AssistForm>
        ) : (
          <ul className="divide-y divide-[var(--line)] text-sm">
            {items.map((i) => (
              <li key={i.key} className="flex justify-between py-1">
                <span>{i.label}</span>
                <span className="tabular-nums">{i.max}점</span>
              </li>
            ))}
          </ul>
        )}
        <p className="mt-2 text-xs text-[var(--muted)]">
          배점 합은 100점이어야 합니다. 앱 실적으로 제안하는 점수(납기 준수율 → 납기, 불량 입고 → 품질)도 바꾼 배점을 따릅니다. 등록 기준 점수·개선 요청·거래 중단 점수는 &lsquo;숫자 기준&rsquo; 탭에 있습니다.
        </p>
        {canEdit && changed && <ResetForm which="evalItems" label="업체 평가 항목을 처음 값으로" />}
      </Card>
    </div>
  );
}

async function NumbersCard({ canEdit }: { canEdit: boolean }) {
  const p = await loadPolicy(await getDb());
  return (
    <div className="max-w-3xl">
      <Card title="돈·구매 숫자 기준" help={{ kind: "panel", id: "set.mbNumbers" }}>
        <p className="mb-2 text-xs text-[var(--muted)]">숫자 기준은 정책값에 있습니다(바꾸면 시행일·이력이 남음). {canEdit ? "✎를 누르면 정책값 화면에서 고칩니다." : "바꾸는 것은 대표가 합니다."}</p>
        <ul className="divide-y divide-[var(--line)] text-sm">
          {NUMBER_KEYS.map((k) => {
            const d = DEFAULT_POLICY[k];
            return (
              <li key={k} className="flex items-center justify-between gap-2 py-1.5">
                <span className="min-w-0">
                  {d.label}
                  {p[k] !== d.value && <span className="ml-1 text-xs text-[var(--muted)]">(처음 {d.value})</span>}
                </span>
                <span className="flex shrink-0 items-center gap-2">
                  <b className="tabular-nums">
                    {p[k].toLocaleString("ko-KR")}
                    <span className="ml-0.5 font-normal text-[var(--muted)]">{d.unit}</span>
                  </b>
                  {canEdit && (
                    <Link href={`/settings/policies?key=${k}`} className={buttonClass("secondary")} aria-label={`${d.label} 고치기`} title="정책값에서 고치기">
                      ✎
                    </Link>
                  )}
                </span>
              </li>
            );
          })}
        </ul>
      </Card>
    </div>
  );
}

function ViewCard() {
  return (
    <div className="grid items-start gap-4 md:grid-cols-2">
      <Card title={`지출 계정 ${Object.keys(EXP_CATEGORIES).length}개`} help={{ kind: "panel", id: "set.mbView" }}>
        <p className="text-sm">{Object.values(EXP_CATEGORIES).join(" · ")}</p>
        <p className="mt-2 text-xs text-[var(--muted)]">회계 장부·세무 신고 계정과 묶여 있어 보기만 합니다. 맞는 계정이 없으면 &lsquo;기타&rsquo;로 쓰고 메모에 적습니다.</p>
      </Card>
      <Card title={`재고 단위 ${STOCK_UNITS.length}개`} help={{ kind: "panel", id: "set.mbView" }}>
        <p className="text-sm">{STOCK_UNITS.join(" · ")}</p>
        <p className="mt-2 text-xs text-[var(--muted)]">품목 기록·견적서 엑셀 양식과 묶여 있어 보기만 합니다.</p>
      </Card>
    </div>
  );
}

async function HistoryCard({ canEdit }: { canEdit: boolean }) {
  const db = await getDb();
  const hs = await moneyBasisHistory(db);
  const ids = [...new Set(hs.map((h) => h.by))];
  const names = new Map((ids.length ? await db.select({ id: appUser.id, name: appUser.name }).from(appUser).where(inArray(appUser.id, ids)) : []).map((u) => [u.id, u.name]));
  return (
    <div className="max-w-3xl">
      <Card title="돈·구매 기준 바꾼 이력" help={{ kind: "panel", id: "set.mbHistory" }}>
        {hs.length ? (
          <ul className="divide-y divide-[var(--line)] text-sm">
            {hs.map((h) => (
              <li key={h.at} className="flex flex-wrap items-center justify-between gap-2 py-1.5">
                <span>
                  <span className="text-[var(--muted)] tabular-nums">{seoulDateTime(h.at)}</span> {names.get(h.by) ?? ""} · {h.what}
                </span>
                {canEdit && (
                  <form action={revertMoneyAction}>
                    <input type="hidden" name="at" value={h.at} />
                    <SubmitButton variant="secondary">이 바꿈 되돌리기</SubmitButton>
                  </form>
                )}
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-sm text-[var(--muted)]">아직 바꾼 적이 없습니다(처음 값 그대로). 숫자 기준을 바꾼 이력은 정책값 화면에 있습니다.</p>
        )}
      </Card>
    </div>
  );
}
