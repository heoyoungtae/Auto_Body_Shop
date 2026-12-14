import Link from "@/app/_link";
import { badSuppliersByBizNo, ntsLabel, ntsWarning } from "@/modules/purchase/supplier-nts";
import { inArray } from "drizzle-orm";
import { getDb } from "@/db/runtime";
import { payment } from "@/db/schema";
import { CLS_FUND } from "@/modules/acct/accounts";
import { canBooks } from "@/modules/acct/service";
import { can } from "@/modules/auth/permissions";
import { HelpButton } from "../../_help-drawer";
import { SuggestInput } from "../../_suggest";
import { FIELD_HELP } from "@/modules/help/fields";
import { TX_CLASSES, TX_KINDS, accountLabel, type TxKind } from "@/modules/bank/rules";
import { bankFlows, listTx, loadFeed, runMatching, type Cand, type TxFilter } from "@/modules/bank/service";
import { addDays, seoulDate } from "@/modules/platform/time";
import { requireUser } from "../../_lib/session";
import { SubmitButton } from "../../_submit";
import { Badge, buttonClass, Card, Empty, ErrorBox, Notice, PageTitle } from "../../_ui";
import { txAction } from "./actions";
import { CandButton, TxHidden } from "./cand-button";

const won = (n: number) => `${n.toLocaleString("ko-KR")}원`;
const CLS_OPTS = Object.entries(TX_CLASSES).map(([value, c]) => ({ value, label: c.label }));
const NOTE_EX = FIELD_HELP["bank.note"].example;
const NOTE_OPTS = (FIELD_HELP["bank.note"].templates ?? []).map((value) => ({ value, meta: [] as string[] }));
const SOURCE: Record<string, string> = { sms: "문자", file: "엑셀", api: "자동 연동", manual: "손으로" };
const KIND_TONE: Record<string, "ok" | "danger" | "warn" | "accent" | "neutral"> = { in: "ok", out: "danger", card: "warn", card_cancel: "neutral", tax_sale: "accent", tax_buy: "accent", cash_sale: "accent", cash_buy: "accent", card_buy: "accent" };

type Q = { f?: string; kind?: string; account?: string; from?: string; to?: string; q?: string; notice?: string; error?: string };

/** 통장·카드·홈택스 내역(STD-12): 문자·엑셀로 들어온 거래와 앱 전표를 맞춘다 */
export default async function BankPage({ searchParams }: { searchParams: Promise<Q> }) {
  const q = await searchParams;
  const user = await requireUser();
  const canFund = canBooks(user);
  if (!can(user, "bank.view")) return <p className="text-sm text-[var(--muted)]">통장·카드 내역은 회계 담당·대표가 봅니다.</p>;
  const db = await getDb();
  await runMatching(db); // 그사이 적은 전표(수납·지급)와 저절로 잇기
  const today = seoulDate();
  const filter: TxFilter = q.f === "done" || q.f === "all" ? q.f : "todo";
  const cfg = await loadFeed(db);
  const { list, sum, from, to } = await listTx(db, user, { filter, from: q.from, to: q.to, account: q.account, kind: q.kind, q: q.q });
  const flows = await bankFlows(db, from, to);
  // 매입 세금계산서·현금영수증 줄: 휴·폐업 협력업체가 발급한 것이면 표시(사업자등록번호로 찾음)
  const badSup = list.some(({ t }) => (t.kind === "tax_buy" || t.kind === "cash_buy") && t.partyBizNo) ? await badSuppliersByBizNo(db) : new Map();
  // 맞춘 입금 전표가 어느 수리 건인지(바로 가기)
  const payIds = list.filter((x) => x.t.matchKind === "payment" && x.t.matchId).map((x) => x.t.matchId!);
  const roOf = new Map((payIds.length ? await db.select({ id: payment.id, ro: payment.repairOrderId }).from(payment).where(inArray(payment.id, payIds)) : []).map((p) => [p.id, p.ro]));
  const keep = (over: Partial<Q>) => {
    const p = new URLSearchParams();
    const m = { f: filter, kind: q.kind, account: q.account, from: q.from, to: q.to, q: q.q, ...over };
    for (const [k, v] of Object.entries(m)) if (v) p.set(k, v);
    return `/money/bank?${p}`;
  };
  const back = keep({});
  const tab = (label: string, href: string, on: boolean) => (
    <Link href={href} className={`rounded-md border px-2.5 py-1 text-sm ${on ? "border-[var(--accent)] bg-[var(--accent-soft)] font-semibold" : "border-[var(--line)]"}`}>
      {label}
    </Link>
  );
  const ym = today.slice(0, 7);
  const prevYmFirst = addDays(`${ym}-01`, -1).slice(0, 7);
  // 숫자 띠(대표 2026-12-14 "화면 정리정돈"): 상자 대신 한 줄에 '이름 값'
  const tile = (label: string, v: string, tone = "") => (
    <span className="inline-flex items-baseline gap-1.5 whitespace-nowrap">
      <span className="text-xs text-[var(--muted)]">{label}</span>
      <b className={`tabular-nums ${tone}`}>{v}</b>
    </span>
  );
  const sep = <span className="text-[var(--line-strong)]">|</span>;
  const hidden = (txId: string, intent: string) => <TxHidden txId={txId} intent={intent} back={back} />;
  const candButton = (txId: string, c: Cand) => <CandButton txId={txId} c={c} back={back} small />;
  const matchHref = (kind: string | null, id: string | null) => {
    if (!kind || !id) return null;
    if (kind === "expense") return `/money/expenses/${id}`;
    if (kind === "payment") return roOf.get(id) ? `/money/ro/${roOf.get(id)}` : null;
    if (kind === "payable") return "/money/payables";
    if (kind === "bill" || kind === "bill_tax") return `/money/accounts/bills/${id}`;
    if (kind === "payroll") return "/payroll";
    if (kind === "fund") return "/money/books";
    if (kind === "tx") return `#tx-${id}`;
    return null;
  };
  return (
    <>
      <PageTitle
        help="bank"
        actions={
          <>
            <Link href="/money/bank/upload" className={buttonClass("primary")}>
              엑셀 올리기
            </Link>
            <Link href="/money/bank/settings" className={buttonClass("secondary")}>
              연동 설정
            </Link>
            <Link href="/money/bank/guide" className={buttonClass("secondary")}>
              설명서
            </Link>
          </>
        }
      >
        통장·카드 내역
      </PageTitle>
      <ErrorBox message={q.error} />
      {q.notice && <Notice>{q.notice}</Notice>}
      {!cfg.accounts.length && (
        <div className="mb-4 rounded-md border border-[var(--warn)] bg-[var(--warn-soft)] px-3 py-2 text-sm">
          아직 등록한 통장·카드가 없습니다.{" "}
          <Link href="/money/bank/settings" className="font-semibold text-[var(--accent)]">
            연동 설정
          </Link>
          에서 사업용 통장·카드를 먼저 등록하세요.{" "}
          <Link href="/money/bank/guide" className="text-[var(--accent)]">
            설명서 보기
          </Link>
        </div>
      )}
      <div className="mb-3 flex flex-wrap items-baseline gap-x-5 gap-y-1 rounded-md border border-[var(--line)] bg-[var(--surface)] px-3 py-2 text-sm">
        {tile("입금", won(sum.in), "text-[var(--ok)]")}
        {tile("출금", won(sum.out), "text-[var(--danger)]")}
        {tile("카드 사용", won(sum.card))}
        {tile("맞출 것", `${sum.todo}건`, sum.todo ? "text-[var(--warn)]" : "")}
        {flows.balances.map((b) => (
          <span key={b.label} title={`${b.on} 마지막 거래 뒤 잔액`}>
            {tile(`${b.label} 잔액`, won(b.bal))}
          </span>
        ))}
      </div>
      <Card title="거르기" help={{ kind: "panel", id: "bank.filter" }}>
        <div className="flex flex-wrap items-center gap-1.5 text-sm">
          {tab("맞출 것", keep({ f: "todo" }), filter === "todo")}
          {tab("맞춘 것", keep({ f: "done" }), filter === "done")}
          {tab("전체", keep({ f: "all" }), filter === "all")}
          {sep}
          {tab("모든 종류", keep({ kind: "" }), !q.kind)}
          {tab("통장", keep({ kind: "bank" }), q.kind === "bank")}
          {tab("카드", keep({ kind: "card" }), q.kind === "card")}
          {tab("홈택스", keep({ kind: "hometax" }), q.kind === "hometax")}
          {sep}
          {tab("최근 60일", keep({ from: "", to: "" }), !q.from && !q.to)}
          {tab("이번 달", keep({ from: `${ym}-01`, to: today }), q.from === `${ym}-01`)}
          {tab("지난달", keep({ from: `${prevYmFirst}-01`, to: addDays(`${ym}-01`, -1) }), q.from === `${prevYmFirst}-01`)}
          {tab("1년", keep({ from: addDays(today, -365), to: today }), !!q.from && q.from === addDays(today, -365))}
          {cfg.accounts.length > 1 && (
            <>
              {sep}
              {tab("모든 통장·카드", keep({ account: "" }), !q.account)}
              {cfg.accounts.map((a) => tab(accountLabel(a), keep({ account: a.id }), q.account === a.id))}
            </>
          )}
          <span className="text-xs tabular-nums text-[var(--muted)]">
            {from} ~ {to}
          </span>
          <form action="/money/bank" className="ml-auto flex items-center gap-1">
            {Object.entries({ f: filter, kind: q.kind, account: q.account, from: q.from, to: q.to }).map(([k, v]) => (v ? <input key={k} type="hidden" name={k} value={v} /> : null))}
            <input type="search" name="q" defaultValue={q.q} placeholder="상대방·금액·전표 번호" aria-label="찾기" className="h-9 w-40 rounded-md border border-[var(--line-strong)] bg-[var(--surface)] px-2" />
            <button aria-label="찾기" title="찾기" className="h-9 rounded-md border border-[var(--line-strong)] px-2.5">
              🔍
            </button>
          </form>
        </div>
      </Card>
      <div className="mt-3">
        <Card title={filter === "todo" ? "맞출 것" : filter === "done" ? "맞춘 것" : "모든 거래"} help={{ kind: "panel", id: "bank.list" }}>
          {list.length ? (
            <ul className="divide-y divide-[var(--line)]">
              {list.map(({ t, cands }) => {
                const href = matchHref(t.matchKind, t.matchId);
                const inflow = t.kind === "in" || t.kind === "tax_sale" || t.kind === "cash_sale";
                const canExpense = ["out", "card", "tax_buy", "cash_buy", "card_buy"].includes(t.kind);
                return (
                  <li key={t.id} id={`tx-${t.id}`} className="py-2">
                    <div className="flex flex-wrap items-center gap-2 text-sm">
                      <span className="tabular-nums text-[var(--muted)]">
                        {t.on}
                        {t.at ? ` ${t.at}` : ""}
                      </span>
                      <Badge tone={KIND_TONE[t.kind] ?? "neutral"}>{TX_KINDS[t.kind as TxKind] ?? t.kind}</Badge>
                      <b className={`tabular-nums ${inflow ? "text-[var(--ok)]" : ""}`}>
                        {inflow ? "+" : t.kind === "card_cancel" ? "−" : ""}
                        {won(t.amountWon)}
                      </b>
                      <span className="font-medium">{t.party ?? "(상대방 없음)"}</span>
                      {(t.kind === "tax_buy" || t.kind === "cash_buy") && t.partyBizNo && badSup.get(t.partyBizNo.replace(/\D/g, "")) && (() => {
                        const b = badSup.get(t.partyBizNo!.replace(/\D/g, ""))!;
                        const after = b.nts.cd === "03" && b.nts.endDt && t.on >= b.nts.endDt;
                        return (
                          <Link href={`/suppliers/${b.id}#nts`} title={ntsWarning(b.name, b.nts, t.on) ?? ""}>
                            <Badge tone="danger">{after ? "폐업 뒤 발급 — 공제 안 됨" : `발급 업체 ${ntsLabel(b.nts)}`}</Badge>
                          </Link>
                        );
                      })()}
                      {t.memo && <span className="text-xs text-[var(--muted)]">{t.memo}</span>}
                      <span className="text-xs text-[var(--muted)]">
                        {t.accountLabel ?? ""}
                        {t.balanceWon != null ? ` · ${t.kind === "card" || t.kind === "card_cancel" ? "누적" : "잔액"} ${won(t.balanceWon)}` : ""}
                        {t.approvalNo ? ` · 승인 ${t.approvalNo}` : ""}
                        {t.partyBizNo ? ` · 사업자 ${t.partyBizNo}` : ""}
                      </span>
                      {t.raw ? (
                        <details className="group/raw text-xs open:basis-full">
                          <summary className="inline-flex cursor-pointer list-none items-center gap-1 rounded border border-[var(--line)] px-1.5 py-0.5 text-[var(--muted)] [&::-webkit-details-marker]:hidden" title="받은 문자 보기">
                            {SOURCE[t.source] ?? t.source} <span aria-hidden className="transition-transform group-open/raw:rotate-180">▾</span>
                          </summary>
                          <pre className="mt-1 whitespace-pre-wrap rounded bg-[var(--surface-2)] px-2 py-1 text-[var(--muted)]">{t.raw}</pre>
                        </details>
                      ) : (
                        <Badge>{SOURCE[t.source] ?? t.source}</Badge>
                      )}
                    </div>
                    {t.matchKind ? (
                      <div className="mt-1 flex flex-wrap items-center gap-2 text-sm">
                        {t.matchKind === "class" ? (
                          <Badge tone="accent">분류: {TX_CLASSES[t.cls as keyof typeof TX_CLASSES]?.label ?? t.cls}</Badge>
                        ) : (
                          <Badge tone="ok">
                            맞춤: {t.matchNo}
                            {t.matchNote ? ` ${t.matchNote}` : ""}
                          </Badge>
                        )}
                        {t.matchKind === "class" && t.matchNote && <span className="text-xs">{t.matchNote}</span>}
                        {t.matchKind === "class" && t.cls && CLS_FUND[t.cls]?.[t.kind === "in" ? "in" : "out"] && (t.kind === "in" || t.kind === "out") && canFund && (
                          <Link href={`/money/books?tx=${t.id}#fund`} className="text-xs text-[var(--accent)]">
                            자금 전표로 적기
                          </Link>
                        )}
                        {href && (
                          <Link href={href} className="text-xs text-[var(--accent)]">
                            열기
                          </Link>
                        )}
                        <span className="text-xs text-[var(--muted)]">{t.matchedAuto ? "저절로" : "사람이"}</span>
                        <form action={txAction}>
                          {hidden(t.id, "unlink")}
                          <button className="text-xs text-[var(--danger)] underline">연결 풀기</button>
                        </form>
                      </div>
                    ) : (
                      <div className="mt-1.5 flex flex-wrap items-center gap-2 text-sm">
                        {cands.map((c) => (
                          <span key={`${c.kind}-${c.id}-${c.note ?? ""}`} className="flex flex-wrap items-center gap-2 rounded-md bg-[var(--surface-2)] py-0.5 pl-2 pr-0.5">
                            <span>{c.label}</span>
                            {c.cutWon ? <Badge tone="warn">{won(c.cutWon)} 덜 들어옴</Badge> : null}
                            {candButton(t.id, c)}
                          </span>
                        ))}
                        {cands.length === 0 && <span className="text-xs text-[var(--muted)]">짝 없음</span>}
                        <form action={txAction} className="flex flex-wrap items-center gap-1.5 max-sm:order-last max-sm:w-full">
                          {hidden(t.id, "class")}
                          <select name="cls" required defaultValue="" aria-label="분류" className="h-9 w-auto max-sm:flex-1 rounded-md border border-[var(--line-strong)] bg-[var(--surface)] px-2">
                            <option value="" disabled>
                              분류 고르기
                            </option>
                            {CLS_OPTS.map((o) => (
                              <option key={o.value} value={o.value}>
                                {o.label}
                              </option>
                            ))}
                          </select>
                          <SuggestInput name="note" aria-label="메모" placeholder={`메모(${NOTE_EX})`} options={NOTE_OPTS} className="h-9 w-56 max-sm:order-last max-sm:w-full rounded-md border border-[var(--line-strong)] bg-[var(--surface)] px-2" />
                          <SubmitButton variant="secondary" small>
                            분류
                          </SubmitButton>
                          <HelpButton topic={{ kind: "field", id: "bank.cls" }} name="분류" />
                        </form>
                        {canExpense && (
                          <Link href={`/money/expenses/new?tx=${t.id}`} className={buttonClass("secondary", true)}>
                            결의서 쓰기
                          </Link>
                        )}
                      </div>
                    )}
                  </li>
                );
              })}
            </ul>
          ) : (
            <Empty action={<Link href="/money/bank/upload" className={buttonClass("secondary")}>엑셀 올리기</Link>}>{filter === "todo" ? "맞출 거래가 없습니다." : "이 기간에 거래가 없습니다."}</Empty>
          )}
        </Card>
      </div>
      {flows.groups.length > 0 && (
        <div className="mt-4">
          <Card title="돈의 흐름(이 기간 통장)" help={{ kind: "panel", id: "bank.flows" }}>
            <table className="w-full text-sm">
              <thead className="text-left text-xs text-[var(--muted)]">
                <tr>
                  <th className="py-1.5 pr-2">무엇</th>
                  <th className="pr-2">구분</th>
                  <th className="pr-2 text-right">들어옴</th>
                  <th className="pr-2 text-right">나감</th>
                  <th className="text-right">건수</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--line)]">
                {flows.groups.map((g) => (
                  <tr key={g.key}>
                    <td className="py-1.5 pr-2">{g.label}</td>
                    <td className="pr-2 text-xs text-[var(--muted)]">{g.flow}</td>
                    <td className="pr-2 text-right tabular-nums">{g.inWon ? won(g.inWon) : "-"}</td>
                    <td className="pr-2 text-right tabular-nums">{g.outWon ? won(g.outWon) : "-"}</td>
                    <td className="text-right tabular-nums">{g.n}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </Card>
        </div>
      )}
    </>
  );
}
