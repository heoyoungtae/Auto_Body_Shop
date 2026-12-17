import { getDb } from "@/db/runtime";
import { can } from "@/modules/auth/permissions";
import { listStock } from "@/modules/purchase/stock";
import { listRepairs } from "@/modules/repair/service";
import { requireUser } from "../../_lib/session";
import { Card, ErrorBox, Notice, PageTitle } from "../../_ui";
import { stockAction } from "../actions";
import { StockUseForm } from "./use-form";

/** 자재 사용 등록(휴대폰): 자재·양·어느 차 */
export default async function StockUsePage({ searchParams }: { searchParams: Promise<{ item?: string; ro?: string; error?: string; notice?: string }> }) {
  const q = await searchParams;
  const user = await requireUser();
  const db = await getDb();
  const [items, ros] = await Promise.all([listStock(db, "all"), listRepairs(db, "open")]);
  const working = ros.filter((r) => ["working", "inspecting", "estimating", "checked"].includes(r.status));
  const back = `/stock/use${q.item ? `?item=${q.item}` : ""}`;
  return (
    <>
      <PageTitle help="stock.use">자재 사용 등록</PageTitle>
      <ErrorBox message={q.error} />
      {q.notice && <Notice>{q.notice}</Notice>}
      {!can(user, "stock.use") ? (
        <p className="text-sm text-[var(--muted)]">자재 사용은 기술자·공장장이 적습니다.</p>
      ) : (
        <Card>
          <StockUseForm
            formId={`stock-use-${q.item ?? "x"}`}
            action={stockAction}
            back={back}
            item={q.item}
            ro={q.ro}
            items={items
              .filter((i) => i.trackMode !== "none" && i.trackMode !== "restock")
              .map((i) => ({ id: i.id, qty: i.qty, unit: i.unit, label: `${i.name}${i.spec ? ` ${i.spec}` : ""} · 남은 ${i.qty}${i.unit}${i.trackMode === "count" ? " · 실사로 관리(적지 않아도 됨)" : ""}${i.location ? ` · ${i.location}` : ""}${i.windDown ? ` · 소진 후 중지${i.replacedByName ? `(다 쓰면 대신 ${i.replacedByName})` : ""}` : ""}` }))}
            ros={working.map((r) => ({ value: r.id, label: `${r.plateNo} ${r.model ?? ""} · ${r.docNo}` }))}
          />
        </Card>
      )}
    </>
  );
}
