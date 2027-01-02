import { carText } from "@/modules/customer/generations";
import Link from "@/app/_link";
import { notFound } from "next/navigation";
import { getDb } from "@/db/runtime";
import { freshFor } from "@/modules/platform/fresh";
import { can } from "@/modules/auth/permissions";
import { EXP_CATEGORIES } from "@/modules/money/rules";
import { addDays } from "@/modules/platform/time";
import { loadPolicy } from "@/modules/platform/policy";
import { DOC_RESULTS, docExpiry, ITEM_DOC_KINDS, itemExpCategory, MOVE_REASON, STOCK_KINDS, STOP_REASONS, VAT_MODES, type ItemDocKind, type StockKind, type StopReason, type VatMode } from "@/modules/purchase/rules";
import { chemicalOptions, getItem, replacementOptions, trackPolicy } from "@/modules/purchase/stock";
import { FIT_SCOPES, fitsOf, type FitScope } from "@/modules/purchase/car-part";
import { supplierOptions } from "@/modules/purchase/supplier";
import { itemPriceHistory, itemPrices, PRICE_SOURCES, type PriceSource } from "@/modules/purchase/price";
import { changePct } from "@/modules/purchase/quote-rules";
import { seoulDate } from "@/modules/platform/time";
import { AssistForm } from "../../_assist";
import { CheckGroup, DateField, NumberField, RadioRow, SelectField, TextField } from "../../_input";
import { and, asc, eq, ne } from "drizzle-orm";
import { purchaseLine, purchaseOrder, repairOrder, vehicle } from "@/db/schema";
import { requireUser } from "../../_lib/session";
import { SubmitButton } from "../../_submit";
import { Badge, buttonClass, Card, ErrorBox, fmtTime, Notice, PageTitle } from "../../_ui";
import { saveItemAction, saveSupNameAction, splitItemAction, stockAction } from "../actions";
import { ItemFields } from "../_form";
import { loadAliases } from "@/modules/repair/sub-names";
import { DocFileInput } from "../doc-file-input";
import { josa } from "@/modules/platform/josa";

/** 재고 품목 한 개: 로트(유효기간)·움직임 기록·폐기·품목 고치기 */
export default async function StockItemPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ error?: string; notice?: string }> }) {
  const { id } = await params;
  const q = await searchParams;
  const user = await requireUser();
  const db = await getDb();
  const r = await getItem(db, id).catch(() => null);
  if (!r) notFound();
  const { i, lots, moves, docs, chem, replacedBy, stoppedByName, replaces } = r;
  const manage = can(user, "stock.manage");
  const today = seoulDate();
  const pol = await loadPolicy(db, today);
  const soon = addDays(today, pol["stock.expiry_alert_days"]);
  const risePct = pol["stock.price_rise_pct"];
  const [sups, chems, reps] = manage ? await Promise.all([supplierOptions(db), chemicalOptions(db), replacementOptions(db, id)]) : [[], [], []];
  const [prices, history, tp, fits] = await Promise.all([itemPrices(db, id, today), itemPriceHistory(db, id), trackPolicy(db), fitsOf(db, id)]);
  const liveDocs = docs.filter((x) => x.d.active);
  const oldDocs = docs.filter((x) => !x.d.active);
  const stopped = !i.active || i.windDown;
  const won = (n: number) => `${n.toLocaleString("ko-KR")}원`;
  const supEdit = manage || can(user, "expense.draft");
  // 품목 나누기: 이 품목에 이어진 발주 줄(취소 뺌)
  const myLines = manage
    ? await db
        .select({ id: purchaseLine.id, docNo: purchaseOrder.docNo, name: purchaseLine.name, partNo: purchaseLine.partNo, qty: purchaseLine.qty, unitWon: purchaseLine.unitWon, plate: vehicle.plateNo })
        .from(purchaseLine)
        .innerJoin(purchaseOrder, eq(purchaseOrder.id, purchaseLine.orderId))
        .leftJoin(repairOrder, eq(repairOrder.id, purchaseOrder.repairOrderId))
        .leftJoin(vehicle, eq(vehicle.id, repairOrder.vehicleId))
        .where(and(eq(purchaseLine.stockItemId, id), ne(purchaseOrder.status, "cancelled")))
        .orderBy(asc(purchaseOrder.createdAt))
    : [];
  return (
    <>
      <PageTitle
        help="stock.detail"
        sub={`${STOCK_KINDS[i.kind as StockKind]}${i.spec ? ` · ${i.spec}` : ""}${i.packAmount ? ` · 1${i.unit}=${i.packAmount.toLocaleString("ko-KR")}${i.packUnit ?? ""}` : ""} · ${i.location ?? "위치 미정"} · 안전 재고 ${i.safetyQty}${i.unit} · 최근 매입 단가 ${won(i.unitWon)}(공급가, ${VAT_MODES[i.vatMode as VatMode] ?? "부가세 별도"}${josa(VAT_MODES[i.vatMode as VatMode] ?? "부가세 별도", "으로")} 적음) · 재고 금액 ${won(i.valueWon)}${i.qty > 0 ? `(평균 단가 ${won(Math.round(i.valueWon / i.qty))})` : ""} · 계정 ${EXP_CATEGORIES[itemExpCategory(i) as keyof typeof EXP_CATEGORIES] ?? "-"}`}
        actions={
          <div className="flex flex-wrap gap-2">
            {can(user, "stock.use") && i.active && (
              <Link href={`/stock/use?item=${id}`} className={buttonClass()}>
                사용 등록
              </Link>
            )}
          </div>
        }
      >
        {i.name}{" "}
        <Badge tone={i.safetyQty > 0 && i.qty < i.safetyQty ? "danger" : "ok"}>
          {i.qty}
          {i.unit}
        </Badge>{" "}
        {!i.active && <Badge>사용 중지</Badge>}
        {i.windDown && <Badge tone="warn">소진 후 중지</Badge>}
        {i.needsReview && <Badge tone="warn">보완 필요</Badge>}
        {i.fitScope && <Badge>{FIT_SCOPES[i.fitScope as FitScope] ?? i.fitScope}</Badge>}
      </PageTitle>
      <ErrorBox message={q.error} />
      {q.notice && <Notice>{q.notice}</Notice>}
      {i.needsReview && (
        <div className="mb-4 rounded-md border border-[var(--warn)]/40 bg-[var(--warn-soft)] px-3 py-2.5 text-sm">
          <b>보완 필요</b>: 견적·자동 발주에서 간편 등록한 품목입니다. 아래 &lsquo;품목 고치기&rsquo;에서 거래처·매입가·부품번호·부품 코드를 확인하고 저장하면 표시가 풀립니다. 보완 전에도 견적·발주에 쓸 수 있습니다.
        </div>
      )}
      {stopped && (
        <div className="mb-4 rounded-md border border-[var(--warn)]/40 bg-[var(--warn-soft)] px-3 py-2.5 text-sm">
          <b>{i.active ? "소진 후 중지" : "사용 중지"}</b>: {STOP_REASONS[i.stopReason as StopReason] ?? "-"}
          {i.stopNote && ` · ${i.stopNote}`}
          {replacedBy && (
            <>
              {" "}· 대신{" "}
              <Link href={`/stock/${replacedBy.id}`} className="font-semibold text-[var(--accent)]">
                {replacedBy.name}
              </Link>
            </>
          )}
          <span className="ml-1 text-xs text-[var(--muted)]">
            ({stoppedByName ?? ""} {i.stoppedAt ? fmtTime(i.stoppedAt) : ""}){i.active ? " — 새 발주는 막혔고 남은 것을 다 쓰면 저절로 사용 중지됩니다" : ""}
          </span>
        </div>
      )}
      {replaces.length > 0 && (
        <p className="mb-4 text-xs text-[var(--muted)]">
          이 품목은 {replaces.map((x) => x.name).join(", ")}의 대체품입니다.
        </p>
      )}
      <div className="grid gap-4 xl:grid-cols-2">
        {i.expiryTracked && (
          <Card title="로트·유효기간(빠른 것부터 씀)" help={{ kind: "panel", id: "stock.lots" }}>
            {lots.length ? (
              <ul className="divide-y divide-[var(--line)] text-sm">
                {lots.map((l) => (
                  <li key={l.id} className="flex flex-wrap items-center gap-2 py-2">
                    <span className={l.expiresOn < today ? "font-bold text-[var(--danger)]" : ""}>
                      {l.expiresOn}까지 · {l.qty}
                      {i.unit}
                      {l.lot ? ` · 로트 ${l.lot}` : ""}
                    </span>
                    {l.expiresOn < today && <Badge tone="danger">사용 금지</Badge>}
                    {l.expiresOn < today && manage && (
                      <AssistForm id={`stock-discard-${l.id}`} action={stockAction} className="flex flex-wrap items-end gap-2">
                        <input type="hidden" name="id" value={id} />
                        <input type="hidden" name="intent" value="discard" />
                        <input type="hidden" name="lotId" value={l.id} />
                        <TextField help="st.discardNote" name="discardNote" />
                        <SubmitButton variant="danger">폐기 처리</SubmitButton>
                      </AssistForm>
                    )}
                  </li>
                ))}
              </ul>
            ) : (
              <p className="text-sm text-[var(--muted)]">남은 로트가 없습니다.</p>
            )}
          </Card>
        )}
        <Card title="업체별 단가" help={{ kind: "panel", id: "stock.prices" }}>
          {prices.length ? (
            <ul className="divide-y divide-[var(--line)] text-sm">
              {prices.map((p) => (
                <li key={p.id} className={`flex flex-wrap items-center gap-2 py-1.5 ${p.expired ? "opacity-60" : ""}`}>
                  <b className="tabular-nums">{won(p.unitWon)}</b>
                  <span>{p.supplierName}</span>
                  {p.main && <Badge tone="accent">주 거래 업체</Badge>}
                  {p.cheapest && <Badge tone="ok">가장 쌈</Badge>}
                  {p.expired && <Badge tone="warn">견적 유효기간 지남</Badge>}
                  <span className="text-xs text-[var(--muted)]">
                    {PRICE_SOURCES[p.source as PriceSource] ?? p.source}
                    {p.ref ? ` ${p.ref}` : ""}
                    {p.quotedOn ? ` · 견적일 ${p.quotedOn}` : ""}
                    {p.validUntil ? ` · ${p.validUntil}까지` : ""}
                    {p.supName ? ` · 업체 품명 '${p.supName}'${p.supUnit ? `(${p.supUnit})` : ""}` : " · 업체 품명 없음"}
                  </span>
                  {supEdit && (
                    <details className="w-full text-xs">
                      <summary className="cursor-pointer text-[var(--accent)]">업체 품명 ✎</summary>
                      <form action={saveSupNameAction} className="mt-1 flex flex-wrap items-end gap-2">
                        <input type="hidden" name="priceId" value={p.id} />
                        <input type="hidden" name="itemId" value={id} />
                        <TextField help="st.supName" name="supName" defaultValue={p.supName ?? ""} />
                        <SubmitButton variant="secondary">저장</SubmitButton>
                      </form>
                    </details>
                  )}
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-sm text-[var(--muted)]">
              업체 단가가 없습니다. 품목 고치기에서 주 거래 업체와 단가를 넣거나{" "}
              <Link href="/stock/import" className="text-[var(--accent)]">
                견적서로 등록
              </Link>
              합니다.
            </p>
          )}
        </Card>
        <Card title="단가 이력" help={{ kind: "panel", id: "stock.priceHistory" }}>
          {history.length ? (
            <ul className="divide-y divide-[var(--line)] text-sm">
              {history.map(({ h, supplierName, byName }) => {
                const pct = changePct(h.beforeWon, h.afterWon);
                return (
                  <li key={h.id} className="flex flex-wrap items-center gap-2 py-1.5">
                    <span className="text-xs text-[var(--muted)]">{fmtTime(h.at)}</span>
                    <span>{supplierName ?? "업체 미정"}</span>
                    <span className="tabular-nums">
                      {h.beforeWon != null ? `${won(h.beforeWon)} → ` : "처음 "}
                      <b>{won(h.afterWon)}</b>
                    </span>
                    {pct != null && <b className={`text-xs ${pct >= risePct ? "text-[var(--danger)]" : pct > 0 ? "text-[var(--warn)]" : "text-[var(--ok)]"}`}>{pct > 0 ? `+${pct}` : pct}%</b>}
                    <Badge>{PRICE_SOURCES[h.source as PriceSource] ?? h.source}</Badge>
                    {h.ref && (h.quoteId ? <Link href={`/stock/import/${h.quoteId}`} className="text-xs text-[var(--accent)]">{h.ref}</Link> : <span className="text-xs">{h.ref}</span>)}
                    <span className="text-xs text-[var(--muted)]">{byName ?? ""}</span>
                  </li>
                );
              })}
            </ul>
          ) : (
            <p className="text-sm text-[var(--muted)]">단가가 바뀐 기록이 없습니다.</p>
          )}
        </Card>
        <Card title="움직임(최근 50건)" help={{ kind: "panel", id: "stock.moves" }}>
          {moves.length ? (
            <ul className="divide-y divide-[var(--line)] text-sm">
              {moves.map(({ m, by }) => (
                <li key={m.id} className="flex flex-wrap gap-2 py-1.5">
                  <span className="text-xs text-[var(--muted)]">{fmtTime(m.at)}</span>
                  <Badge tone={m.qty > 0 ? "ok" : m.reason === "discard" ? "danger" : "neutral"}>{MOVE_REASON[m.reason as keyof typeof MOVE_REASON]}</Badge>
                  <b>
                    {m.qty > 0 ? "+" : ""}
                    {m.qty}
                    {i.unit}
                  </b>
                  {m.amountWon != null && (
                    <span className="text-xs tabular-nums" title={`단가 ${won(m.unitWon ?? 0)} (입고는 매입 공급가, 나머지는 그때 평균 단가)`}>
                      {m.amountWon > 0 ? "+" : ""}
                      {won(m.amountWon)}
                    </span>
                  )}
                  {m.ref && <span className="text-xs">{m.ref}</span>}
                  {m.lot && <span className="text-xs">로트 {m.lot}</span>}
                  {m.note && <span className="text-xs text-[var(--muted)]">{m.note}</span>}
                  <span className="text-xs text-[var(--muted)]">{by ?? ""}</span>
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-sm text-[var(--muted)]">기록이 없습니다.</p>
          )}
        </Card>
        <Card title="화학물질·MSDS" help={{ kind: "panel", id: "stock.msds" }}>
          {chem ? (
            <div className="space-y-1 text-sm">
              <p>
                <Link href={`/chemicals/${chem.id}`} className="font-semibold text-[var(--accent)]">
                  {chem.name}
                </Link>
                {chem.maker && <span className="ml-1 text-xs text-[var(--muted)]">{chem.maker}</span>}
                {!chem.active && <Badge>사용 중지</Badge>}
              </p>
              {chem.msdsPath ? (
                <p>
                  <a href={`/api/files/${chem.msdsPath}`} target="_blank" rel="noreferrer" className="text-[var(--accent)]">
                    {chem.msdsName ?? "MSDS"} 열기
                  </a>
                  {chem.msdsRevisedOn && <span className="ml-1 text-xs text-[var(--muted)]">개정 {chem.msdsRevisedOn}</span>}
                </p>
              ) : (
                <p className="text-[var(--danger)]">MSDS가 아직 없습니다. 안전환경 담당이 화학물질 화면에서 올립니다.</p>
              )}
              {chem.ppe.length > 0 && <p className="text-xs">보호구: {chem.ppe.join(", ")}</p>}
            </div>
          ) : (
            <p className="text-sm text-[var(--muted)]">
              연결된 화학물질이 없습니다.{i.kind === "paint" ? " 도료·퍼티·경화제는 '품목 고치기'에서 화학물질(MSDS)을 연결하세요." : ""}
            </p>
          )}
        </Card>
        <Card title="성적서·인증서" help={{ kind: "panel", id: "stock.docs" }}>
          {liveDocs.length ? (
            <ul className="divide-y divide-[var(--line)] text-sm">
              {liveDocs.map(({ d, by }) => {
                const st = docExpiry(d.expiresOn, today, soon);
                return (
                  <li key={d.id} className="flex flex-wrap items-center gap-2 py-2">
                    <Badge tone="accent">{d.kind === "other" && d.title ? d.title : ITEM_DOC_KINDS[d.kind as ItemDocKind]}</Badge>
                    {d.path && (
                      <a href={`/api/files/${d.path}`} target="_blank" rel="noreferrer" className="text-[var(--accent)]">
                        {d.fileName ?? "열기"}
                      </a>
                    )}
                    {d.result && <Badge tone={d.result === "pass" ? "ok" : "danger"}>{DOC_RESULTS[d.result as keyof typeof DOC_RESULTS]}</Badge>}
                    <span className="text-xs text-[var(--muted)]">
                      {[d.issuer, d.issuedOn && `발행 ${d.issuedOn}`, d.lot && `로트 ${d.lot}`].filter(Boolean).join(" · ")}
                    </span>
                    {d.expiresOn && (
                      <span className={`text-xs ${st === "expired" ? "font-bold text-[var(--danger)]" : st === "soon" ? "text-[var(--warn)]" : ""}`}>
                        {d.expiresOn}까지{st === "expired" ? " (지남)" : st === "soon" ? " (곧 끝남)" : ""}
                      </span>
                    )}
                    {d.note && <span className="text-xs">{d.note}</span>}
                    <span className="text-xs text-[var(--muted)]">{by ?? ""}</span>
                    {manage && (
                      <AssistForm id={`stock-doc-off-${d.id}`} action={stockAction} guard={false} className="ml-auto">
                        <input type="hidden" name="id" value={id} />
                        <input type="hidden" name="intent" value="docRetire" />
                        <input type="hidden" name="docId" value={d.id} />
                        <SubmitButton variant="secondary">빼기</SubmitButton>
                      </AssistForm>
                    )}
                  </li>
                );
              })}
            </ul>
          ) : (
            <p className="text-sm text-[var(--muted)]">올린 문서가 없습니다. 필요한 것만 올리면 됩니다(ICP 성적서는 납품처가 요구할 때).</p>
          )}
          {oldDocs.length > 0 && (
            <details className="mt-2 text-xs text-[var(--muted)]">
              <summary className="cursor-pointer">지난 판 {oldDocs.length}건</summary>
              <ul className="mt-1 space-y-1">
                {oldDocs.map(({ d }) => (
                  <li key={d.id}>
                    {ITEM_DOC_KINDS[d.kind as ItemDocKind]} · {d.path ? (
                      <a href={`/api/files/${d.path}`} target="_blank" rel="noreferrer" className="text-[var(--accent)]">
                        {d.fileName}
                      </a>
                    ) : d.fileName}{" "}
                    {d.issuedOn && `· 발행 ${d.issuedOn}`} {d.expiresOn && `· ${d.expiresOn}까지`}
                  </li>
                ))}
              </ul>
            </details>
          )}
          {manage && (
            <AssistForm id={`stock-doc-${id}`} action={stockAction} guard={false} className="mt-3 grid gap-3 border-t border-[var(--line)] pt-3 md:grid-cols-2">
              <input type="hidden" name="id" value={id} />
              <input type="hidden" name="intent" value="doc" />
              <div className="md:col-span-2">
                <RadioRow help="sd.kind" name="docKind" required options={Object.entries(ITEM_DOC_KINDS).map(([value, label]) => ({ value, label }))} />
              </div>
              <div className="md:col-span-2">
                <DocFileInput />
              </div>
              <TextField help="sd.title" name="docTitle" />
              <TextField help="sd.issuer" name="issuer" />
              <DateField help="sd.issuedOn" name="issuedOn" quick={["today"]} />
              <DateField help="sd.expiresOn" name="docExpiresOn" quick={[]} />
              <RadioRow help="sd.result" name="result" options={Object.entries(DOC_RESULTS).map(([value, label]) => ({ value, label, tone: value === "pass" ? ("ok" as const) : ("danger" as const) }))} />
              <TextField help="sd.lot" name="docLot" suggestions={lots.filter((l) => l.lot).map((l) => ({ value: l.lot!, label: `${l.expiresOn}까지 ${l.qty}${i.unit}` }))} />
              {liveDocs.length > 0 && (
                <SelectField help="sd.replaceId" name="replaceId" placeholder="새 문서(바꾸지 않음)" options={liveDocs.map(({ d }) => ({ value: d.id, label: `${ITEM_DOC_KINDS[d.kind as ItemDocKind]} ${d.issuedOn ?? ""} ${d.fileName ?? ""}` }))} />
              )}
              <TextField help="sd.note" name="docNote" />
              <div className="md:col-span-2">
                <SubmitButton>문서 올리기</SubmitButton>
              </div>
            </AssistForm>
          )}
        </Card>
        {(i.kind === "car_part" || fits.length > 0) && (
          <Card title="맞는 차종" help={{ kind: "panel", id: "stock.fit" }}>
            {fits.length ? (
              <ul className="space-y-1 text-sm">
                {fits.map((f) => (
                  <li key={f.id} className="flex flex-wrap items-center gap-2">
                    <span>
                      {carText(f) || "-"}
                      {(f.yearFrom || f.yearTo) && ` · ${f.yearFrom ?? ""}~${f.yearTo ?? ""}년`}
                      {f.position && ` · ${f.position}`}
                    </span>
                    {manage && (
                      <form action={stockAction}>
                        <input type="hidden" name="id" value={id} />
                        <input type="hidden" name="intent" value="fit-remove" />
                        <input type="hidden" name="fitId" value={f.id} />
                        <button className="text-xs text-[var(--danger)]">빼기</button>
                      </form>
                    )}
                  </li>
                ))}
              </ul>
            ) : (
              <p className="text-sm text-[var(--muted)]">{i.fitScope === "universal" ? "범용 부품이라 차종을 적지 않습니다." : "아직 맞는 차종이 없습니다. 견적·발주에서 쓰면 그 차종이 저절로 더해집니다."}</p>
            )}
            <p className="mt-2 text-xs text-[var(--muted)]">적용 범위는 줄 수로 저절로 정합니다. 한 차종·세대만이면 전용, 둘 이상이면 공용입니다(품목 고치기에서 범용으로 바꿀 수 있음).</p>
            {manage && (
              <AssistForm id={`stock-fit-${id}`} action={stockAction} guard={false} className="mt-3 grid gap-3 md:grid-cols-3">
                <input type="hidden" name="id" value={id} />
                <input type="hidden" name="intent" value="fit-add" />
                <TextField help="sf.maker" name="fitMaker" />
                <TextField help="sf.model" name="fitModel" />
                <TextField help="sf.generation" name="fitGeneration" />
                <NumberField help="sf.yearFrom" name="fitYearFrom" min={1990} max={2100} />
                <NumberField help="sf.yearTo" name="fitYearTo" min={1990} max={2100} />
                <TextField help="sf.position" name="fitPosition" />
                <div className="md:col-span-3">
                  <SubmitButton variant="secondary">맞는 차종 더하기</SubmitButton>
                </div>
              </AssistForm>
            )}
          </Card>
        )}
        {manage && (
          <Card title="품목 고치기" help={{ kind: "panel", id: "stock.item" }}>
            <AssistForm id={`stock-edit-${id}`} action={saveItemAction} fresh={await freshFor(db, "stock.item", id)} className="grid gap-3 md:grid-cols-2">
              <input type="hidden" name="id" value={id} />
              <ItemFields aliases={await loadAliases(db)} track={tp} i={i} suppliers={sups} chemicals={chems} canAddSupplier={can(user, "supplier.manage")} canAddChemical={can(user, "safety.manage")} />
              <div className="md:col-span-2">
                <SubmitButton>저장</SubmitButton>
              </div>
            </AssistForm>
          </Card>
        )}
        {manage && myLines.length > 1 && (
          <Card title="품목 나누기" help={{ kind: "panel", id: "stock.split" }}>
            <form action={splitItemAction} className="grid gap-3 md:grid-cols-2">
              <input type="hidden" name="itemId" value={id} />
              <div className="md:col-span-2">
                <CheckGroup help="st.splitLines" name="lineIds" options={myLines.map((l) => ({ value: l.id, label: `${l.docNo}${l.plate ? ` ${l.plate}` : ""} · ${l.name}${l.partNo ? ` · ${l.partNo}` : ""} · ${l.qty}개 ${won(l.unitWon)}` }))} />
              </div>
              <TextField help="st.splitName" name="name" required />
              <TextField help="st.splitPartNo" name="partNo" />
              <div className="md:col-span-2">
                <SubmitButton variant="secondary">새 품목으로 나누기</SubmitButton>
              </div>
            </form>
          </Card>
        )}
        {manage && (
          <Card title={stopped ? "다시 쓰기" : "사용 중지"} help={{ kind: "panel", id: "stock.stop" }}>
            {stopped ? (
              <AssistForm id={`stock-resume-${id}`} action={stockAction} guard={false} className="space-y-2">
                <input type="hidden" name="id" value={id} />
                <input type="hidden" name="intent" value="resume" />
                <p className="text-sm text-[var(--muted)]">다시 쓰면 발주·사용 목록에 돌아오고 안전 재고 알림도 다시 갑니다.</p>
                <SubmitButton variant="secondary">다시 쓰는 품목으로</SubmitButton>
              </AssistForm>
            ) : (
              <AssistForm id={`stock-stop-${id}`} action={stockAction} className="grid gap-3 md:grid-cols-2">
                <input type="hidden" name="id" value={id} />
                <input type="hidden" name="intent" value="stop" />
                <div className="md:col-span-2">
                  <RadioRow help="st.stopReason" name="stopReason" required options={Object.entries(STOP_REASONS).map(([value, label]) => ({ value, label }))} />
                </div>
                <SelectField help="st.replacedById" name="replacedById" placeholder="없음" options={reps.map((x) => ({ value: x.id, label: `${x.name}${x.spec ? ` ${x.spec}` : ""}` }))} />
                <TextField help="st.stopNote" name="stopNote" />
                <p className="text-xs text-[var(--muted)] md:col-span-2">
                  {i.qty > 0 ? `남은 ${i.qty}${i.unit}${josa(i.unit, "이")} 있어 '소진 후 중지'가 됩니다. 새 발주는 막고 남은 것은 씁니다.` : "남은 수량이 없어 바로 사용 중지됩니다."}
                </p>
                <div className="md:col-span-2">
                  <SubmitButton variant="danger">{i.qty > 0 ? "소진 후 중지" : "사용 중지"}</SubmitButton>
                </div>
              </AssistForm>
            )}
          </Card>
        )}
      </div>
    </>
  );
}
