import { Plate } from "@/app/_plate";
import { eq } from "drizzle-orm";
import { getDb } from "@/db/runtime";
import { repairOrder, vehicle } from "@/db/schema";
import { can } from "@/modules/auth/permissions";
import { SupplierPicker } from "../../stock/supplier-picker";
import { supTail } from "../../stock/supplier-match";
import { defaultDueOn, pastLines, roDueDate } from "@/modules/purchase/order";
import { buyUnitOf, packLabel, suggestBuyQty } from "@/modules/purchase/rules";
import { orderableStock } from "@/modules/purchase/stock";
import { PART_SOURCES, repairPicks } from "@/modules/purchase/car-part";
import { priceBook } from "@/modules/purchase/price";
import { PART_CODES } from "@/modules/repair/estimate-rules";
import { LineRows } from "../line-rows";
import { SUPPLIER_STATUS, type SupplierStatus } from "@/modules/purchase/rules";
import { supplierOptions } from "@/modules/purchase/supplier";
import { addDays, seoulDate } from "@/modules/platform/time";
import { AssistForm } from "../../_assist";
import { DateField, SelectField, TextAreaField } from "../../_input";
import { requireUser } from "../../_lib/session";
import { SubmitButton } from "../../_submit";
import { Card, ErrorBox, PageTitle } from "../../_ui";
import { createOrderAction } from "../actions";

/** 발주서 만들기: 수리 건에서 열면 그 차의 부품 발주(?ro=), 아니면 도료·소모품 발주 */
export default async function NewPurchasePage({ searchParams }: { searchParams: Promise<{ ro?: string; error?: string }> }) {
  const q = await searchParams;
  const user = await requireUser();
  const db = await getDb();
  const [ro] = q.ro ? await db.select({ id: repairOrder.id, docNo: repairOrder.docNo, plateNo: vehicle.plateNo }).from(repairOrder).innerJoin(vehicle, eq(vehicle.id, repairOrder.vehicleId)).where(eq(repairOrder.id, q.ro)) : [];
  const due = ro ? await roDueDate(db, ro.id) : null;
  // 요청 납기 처음 값: 기준 시각(설정, 처음 17시) 전이면 오늘, 뒤면 다음 날(대표 2026-12-10)
  const dueDefault = await defaultDueOn(db);
  const today = seoulDate();
  const kind = ro ? "repair" : "stock";
  const [sups, stock0, past, carPicks] = await Promise.all([supplierOptions(db, ro ? "parts" : undefined), orderableStock(db), pastLines(db, null, kind), ro ? repairPicks(db, ro.id) : Promise.resolve([])]);
  const book = ro ? {} : Object.fromEntries(await priceBook(db));
  // 안전 재고 미달 품목을 위로
  const stock = [...stock0].sort((a, b) => Number(b.low) - Number(a.low));
  const pick = (s: (typeof stock)[number]) => ({ id: s.id, name: s.name, spec: s.spec, unit: buyUnitOf(s), pack: packLabel(s), unitWon: s.unitWon, qty: s.qty, suggest: suggestBuyQty(s), low: s.low, mine: false, partNo: s.partNo, kind: s.kind });
  // 수리 건 발주: 그 차종 부품 먼저, 그다음 도료·소모품(대표 2026-12-08 수리 건에도 소모품·도료)
  const picks = ro ? [...carPicks, ...stock.filter((s) => s.kind === "paint" || s.kind === "consumable").map(pick)] : stock.map(pick);
  const supOpts = sups.map((s) => ({ id: s.id, name: s.name, status: s.status, tail: supTail(s, SUPPLIER_STATUS) }));
  return (
    <>
      <PageTitle
        help="purchases.new"
        sub={ro ? "견적에 없던 부품을 더 사야 할 때 씁니다(견적 승인 부품은 발주서가 저절로 만들어짐). 견적에 없는 부품은 추가 견적으로 고객 승인을 먼저 받으세요." : "도료·소모품 발주입니다. 업체·납기와 품목을 한 화면에서 함께 적습니다. 안전 재고 미달 품목은 '미달 모두 넣기'로 한 번에 넣습니다."}
      >
        발주서 만들기
      </PageTitle>
      <ErrorBox message={q.error} />
      {!can(user, "purchase.order") ? (
        <p className="text-sm text-[var(--muted)]">발주는 공장장·대표가 합니다.</p>
      ) : (
        <Card title="발주서" help={{ kind: "panel", id: "po.header" }}>
          <AssistForm id={`po-new-${q.ro ?? "stock"}`} action={createOrderAction} className="grid gap-3 md:grid-cols-2">
            <input type="hidden" name="kind" value={ro ? "repair" : "stock"} />
            <input type="hidden" name="repairOrderId" value={ro?.id ?? ""} />
            {ro && (
              <p className="text-sm md:col-span-2">
                수리 건: <b><Plate v={ro.plateNo} /> {ro.docNo}</b> <span className="text-xs text-[var(--muted)]">(앞 화면에서 불러옴{due ? ` · 출고 약속 ${due}` : ""})</span>
              </p>
            )}
            <section className="fld-row md:col-span-2">
              <SupplierPicker helpKey="po.supplierId" required suppliers={supOpts} canCreate={can(user, "supplier.manage")} />
              <DateField help="po.dueOn" name="dueOn" min={today} defaultValue={dueDefault} inlineDay />
            </section>
            <div className="md:col-span-2">
              <TextAreaField help="po.note" name="note" rows={2} />
            </div>
            <div className="md:col-span-2">
              <h3 className="mb-1 text-sm font-semibold">품목</h3>
              <LineRows
                kind={kind}
                stock={picks}
                suppliers={supOpts}
                canAddSupplier={can(user, "supplier.manage")}
                sources={PART_SOURCES}
                roId={ro?.id ?? null}
                past={past}
                partCodes={Object.entries(PART_CODES).map(([value, label]) => ({ value, label }))}
                submit={false}
                prices={book}
              />
            </div>
            <div className="md:col-span-2">
              <SubmitButton>발주서 만들기</SubmitButton>
            </div>
          </AssistForm>
        </Card>
      )}
    </>
  );
}
