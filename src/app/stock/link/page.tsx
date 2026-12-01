import Link from "next/link";
import { getDb } from "@/db/runtime";
import { can } from "@/modules/auth/permissions";
import { itemPickList, unlinkedPast } from "@/modules/purchase/car-part";
import { AssistForm } from "../../_assist";
import { SelectField } from "../../_input";
import { requireUser } from "../../_lib/session";
import { SubmitButton } from "../../_submit";
import { Badge, buttonClass, Card, Empty, ErrorBox, Notice, PageTitle } from "../../_ui";
import { linkAction } from "../actions";

/** 품목 연결 정리: 새 버전 전에 품목 없이 생긴 발주 줄을 등록 품목에 잇는다(원칙: 등록되지 않은 부품은 쓰지 않는다) */
export default async function StockLinkPage({ searchParams }: { searchParams: Promise<{ error?: string; notice?: string }> }) {
  const q = await searchParams;
  const user = await requireUser();
  const db = await getDb();
  const manage = can(user, "stock.manage");
  const [groups, picks] = await Promise.all([unlinkedPast(db), manage ? itemPickList(db) : Promise.resolve([])]);
  const open = groups.reduce((n, g) => n + g.open, 0);
  const names = new Map(picks.map((p) => [p.id, p.name]));
  return (
    <>
      <PageTitle
        help="stock.link"
        sub="품목에 연결되지 않은 발주 줄을 같은 부품끼리 묶어 보여 줍니다. 금액·외상매입금·재고 수량은 바꾸지 않습니다."
        actions={
          <Link href="/stock" className={buttonClass("secondary")}>
            ← 재고
          </Link>
        }
      >
        품목 연결 정리
      </PageTitle>
      <ErrorBox message={q.error} />
      {q.notice && <Notice>{q.notice}</Notice>}
      {open > 0 && can(user, "purchase.order") && (
        <Card title={`작성 중·승인 대기 발주서 ${open}줄`} help={{ kind: "panel", id: "stock.link" }}>
          <AssistForm id="stock-link-open" action={linkAction} guard={false} className="flex flex-wrap items-center gap-3">
            <input type="hidden" name="intent" value="open" />
            <p className="text-sm text-[var(--muted)]">부품번호·이름이 같은 품목에 잇고, 수리 건 부품은 없으면 간편 등록(보완 필요)합니다.</p>
            <SubmitButton>모두 자동 연결</SubmitButton>
          </AssistForm>
        </Card>
      )}
      {!groups.length ? (
        <Empty>품목에 연결되지 않은 발주 줄이 없습니다.</Empty>
      ) : (
        <div className="space-y-3">
          {groups.map((g) => (
            <Card key={g.key} title={`${g.name}${g.partNo ? ` · ${g.partNo}` : ""} — ${g.rows.length}줄`} help={{ kind: "panel", id: "stock.link" }}>
              <ul className="mb-2 space-y-0.5 text-xs text-[var(--muted)]">
                {g.rows.map((r) => (
                  <li key={r.l.id}>
                    <Link href={`/purchases/${r.orderId}`} className="text-[var(--accent)]">
                      {r.docNo}
                    </Link>{" "}
                    {r.l.qty}개 × {r.l.unitWon.toLocaleString("ko-KR")}원{r.l.receivedQty > 0 ? ` · 입고 ${r.l.receivedQty}` : ""} {(r.status === "draft" || r.status === "review") && <Badge tone="warn">작성 중</Badge>}
                  </li>
                ))}
              </ul>
              {manage && (
                <AssistForm id={`stock-link-${g.key}`} action={linkAction} guard={false} className="grid gap-2 md:grid-cols-3">
                  <input type="hidden" name="intent" value="past" />
                  {g.rows.map((r) => (
                    <input key={r.l.id} type="hidden" name="lineId" value={r.l.id} />
                  ))}
                  <div className="md:col-span-2">
                    <SelectField help="po.stockItem" name="itemId" defaultValue={g.suggest ?? ""} placeholder="새 품목으로 등록(간편 등록)" options={picks.map((p) => ({ value: p.id, label: `${p.name}${p.partNo ? ` · ${p.partNo}` : ""}${p.needsReview ? " (보완 필요)" : ""}` }))} />
                    {g.suggest && <p className="mt-1 text-xs text-[var(--muted)]">추천: {names.get(g.suggest) ?? "같은 부품번호·이름의 품목"}</p>}
                  </div>
                  <div className="self-end">
                    <SubmitButton variant="secondary">품목에 잇기</SubmitButton>
                  </div>
                </AssistForm>
              )}
            </Card>
          ))}
        </div>
      )}
    </>
  );
}
