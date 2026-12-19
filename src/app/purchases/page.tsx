import { Plate } from "@/app/_plate";
import Link from "@/app/_link";
import { getDb } from "@/db/runtime";
import { runList, type Q } from "@/modules/listq/core";
import { ordersList } from "@/modules/listq/defs/purchase";
import { can } from "@/modules/auth/permissions";
import { listOrders, type OrderFilter } from "@/modules/purchase/order";
import { listReturns } from "@/modules/purchase/return";
import { PO_KINDS, PO_STATUS, PO_TONE, RETURN_STATUS, RETURN_TONE, type PoKind, type PoStatus, type ReturnStatus } from "@/modules/purchase/rules";
import { seoulDate, seoulDateTime } from "@/modules/platform/time";
import { requireUser } from "../_lib/session";
import { ListBar, ListPager } from "../_list-bar";
import { Badge, buttonClass, Card, Empty, Notice, PageTitle } from "../_ui";

const DAYS = "일월화수목금토";
/** 2026-12-09 → 12-09(수) */
const withDay = (iso: string) => `${iso.slice(5, 10)}(${DAYS[new Date(`${iso.slice(0, 10)}T00:00:00Z`).getUTCDay()]})`;
/** 작성 시각 → 12-08(화) 10:12 (서울 시각) */
const dayTime = (d: Date | string) => {
  const t = seoulDateTime(d);
  return `${withDay(t.slice(0, 10))} ${t.slice(11, 16)}`;
};

const TABS: [OrderFilter, string][] = [
  ["open", "진행 중"],
  ["review", "작성·승인"],
  ["receiving", "입고 기다림"],
  ["done", "끝·취소"],
  ["all", "전체"],
];

/** 발주서 목록(F-07-02) */
export default async function PurchasesPage({ searchParams }: { searchParams: Promise<Q> }) {
  const q = await searchParams;
  const user = await requireUser();
  const db = await getDb();
  const f = (TABS.find(([k]) => k === q.f)?.[0] ?? "open") as OrderFilter;
  const lr = await runList(db, ordersList, user, q);
  const rows = lr.rows;
  const today = seoulDate();
  // 반품 전표(대표 2026-12-17): 끝나지 않은 것과 최근 30일 것
  const rets = (await listReturns(db, 100)).filter((x) => !["done", "cancelled"].includes(x.r.status) || seoulDate(x.r.updatedAt) >= seoulDate(new Date(Date.now() - 30 * 86400_000)));
  return (
    <>
      <PageTitle
        help="purchases"
        sub="수리 건 부품은 고객이 견적을 승인하면 발주서가 저절로 만들어지고, 도료·소모품은 재고 화면에서 안전 재고 미달 품목으로 만듭니다. 승인(전결) 전에는 발주서를 보낼 수 없습니다."
        actions={
          can(user, "purchase.order") && (
            <div className="flex flex-wrap gap-2">
              {user.roles.includes("owner") && (
                <Link href="/purchases/trade-report" className={buttonClass("secondary")}>
                  거래보고로 지난 매입 넣기
                </Link>
              )}
              <Link href="/purchases/new" className={buttonClass()}>
                발주서 만들기
              </Link>
            </div>
          )
        }
      >
        발주·입고
      </PageTitle>
      {q.notice && <Notice>{q.notice}</Notice>}
      <Card title="발주서" help={{ kind: "panel", id: "po.list" }}>
        {/* 상태 탭은 조회줄(ListBar)이 그린다. 따로 두면 같은 탭이 두 줄로 겹친다(공간 정돈 2026-12-01) */}
        <ListBar r={lr} bare />
        {rows.length ? (
          <div className="overflow-x-auto">
            <table className="w-full text-sm whitespace-nowrap">
              <thead className="text-left text-xs text-[var(--muted)]">
                <tr>
                  <th className="py-1.5 pr-2">작성일</th>
                  <th className="pr-2">번호</th>
                  <th className="pr-2">구분</th>
                  <th className="pr-2">매입처</th>
                  <th className="pr-2">수리 건</th>
                  <th className="pr-2 text-right">금액(부가세 포함)</th>
                  <th className="pr-2">납기</th>
                  <th className="pr-2">입고일</th>
                  <th>상태</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--line)]">
                {rows.map(({ o, supplierName, roDocNo, plateNo, roStatus, roOutAt }) => {
                  const due = o.replyDueOn ?? o.dueOn;
                  const late = due && due < today && (o.status === "sent" || o.status === "partial");
                  return (
                    <tr key={o.id}>
                      <td className="py-2 pr-2 text-xs whitespace-nowrap text-[var(--muted)]">{dayTime(o.createdAt)}</td>
                      <td className="pr-2 font-mono text-xs whitespace-nowrap">
                        <Link href={`/purchases/${o.id}`} className="text-[var(--accent)]">
                          {o.docNo}
                        </Link>
                      </td>
                      <td className="pr-2 text-xs">{PO_KINDS[o.kind as PoKind]}</td>
                      <td className="pr-2">{supplierName ?? <span className="text-[var(--danger)]">매입처 미정</span>}</td>
                      <td className="pr-2 text-xs whitespace-nowrap">
                        {roDocNo && o.repairOrderId ? (
                          <Link href={`/repairs/${o.repairOrderId}`} className="text-[var(--accent)]" title="수리 건 화면으로">
                            <Plate v={plateNo} /> {roDocNo}
                          </Link>
                        ) : (
                          "-"
                        )}
                      </td>
                      <td className="pr-2 text-right whitespace-nowrap">{o.totalWon.toLocaleString("ko-KR")}</td>
                      <td className={`pr-2 text-xs whitespace-nowrap ${late ? "font-bold text-[var(--danger)]" : ""}`}>{due ? withDay(due) : "-"}</td>
                      <td className="pr-2 text-xs whitespace-nowrap">{o.receivedAt ? withDay(seoulDate(new Date(o.receivedAt))) : "-"}</td>
                      <td>
                        <Badge tone={PO_TONE[o.status as PoStatus]}>{PO_STATUS[o.status as PoStatus]}</Badge>
                        {roStatus === "delivered" && ["draft", "review", "approved"].includes(o.status) && (
                          <span title={`수리 건이 ${roOutAt ? `${seoulDate(new Date(roOutAt))}에 ` : ""}출고됐습니다. 필요 없는 발주서면 취소하세요`}>
                            <Badge tone="warn">출고된 차</Badge>
                          </span>
                        )}
                        {o.invoiceNo && <Badge tone="ok">계산서</Badge>}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        ) : (
          <Empty>해당하는 발주서가 없습니다.</Empty>
        )}
        <ListPager r={lr} />
      </Card>
      {rets.length > 0 && (
        <div className="mt-4">
          <Card title={`반품 전표 ${rets.length}건`} help={{ kind: "panel", id: "pr.list" }}>
            <div className="overflow-x-auto">
              <table className="w-full text-sm whitespace-nowrap">
                <thead className="text-left text-xs text-[var(--muted)]">
                  <tr>
                    <th className="py-1.5 pr-2">작성일</th>
                    <th className="pr-2">번호</th>
                    <th className="pr-2">매입처</th>
                    <th className="pr-2">발주서</th>
                    <th className="pr-2">수리 건</th>
                    <th className="pr-2 text-right">돌려받을 돈</th>
                    <th className="w-full pr-2">이유</th>
                    <th>상태</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--line)]">
                  {rets.map(({ r, poNo, supplierName, plateNo }) => (
                    <tr key={r.id}>
                      <td className="py-2 pr-2 text-xs text-[var(--muted)]">{dayTime(r.createdAt)}</td>
                      <td className="pr-2 font-mono text-xs">
                        <Link href={`/purchases/returns/${r.id}`} className="text-[var(--accent)]">
                          {r.docNo}
                        </Link>
                      </td>
                      <td className="pr-2">{supplierName ?? "-"}</td>
                      <td className="pr-2 font-mono text-xs">
                        <Link href={`/purchases/${r.orderId}`} className="text-[var(--accent)]">
                          {poNo}
                        </Link>
                      </td>
                      <td className="pr-2 text-xs"><Plate v={plateNo ?? "-"} /></td>
                      <td className="pr-2 text-right tabular-nums">{r.totalWon.toLocaleString("ko-KR")}</td>
                      <td className="max-w-0 truncate pr-2 text-xs">{r.reason}</td>
                      <td>
                        <Badge tone={RETURN_TONE[r.status as ReturnStatus]}>{RETURN_STATUS[r.status as ReturnStatus]}</Badge>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </Card>
        </div>
      )}
    </>
  );
}
