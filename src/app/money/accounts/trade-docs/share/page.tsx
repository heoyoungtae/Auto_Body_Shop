// 올릴 거래명세서(대표 2026-12-09 단톡방 올리기): 아침 알림을 누르면 여는 화면. 확정됐고 아직 업체에 안 준 거래명세서를 날짜 차례로 모아
// 공유 아이콘 한 번에 모든 쪽을 보낸다. '보냈음'을 누르면 모두 업체에 줌.
import Link from "@/app/_link";
import { getDb } from "@/db/runtime";
import { customer } from "@/db/schema";
import { eq } from "drizzle-orm";
import { can } from "@/modules/auth/permissions";
import { customerLedgerRule } from "@/modules/money/ledger-rules";
import { loadLedgerBasis } from "@/modules/money/ledger-basis-store";
import { loadShareConfig, techbayCustomerId, unsentTradeDocs } from "@/modules/money/share";
import { dayLabel } from "@/modules/money/share-rules";
import { tradeStatement } from "@/modules/money/trade-statement";
import { loadShopInfo } from "@/modules/platform/shop";
import { requireUser } from "../../../../_lib/session";
import { Badge, Empty, PageTitle } from "../../../../_ui";
import { AppTradeSheet } from "../../app-trade-sheet";
import { ShareButton } from "../../share-paper";
import { TradeSheet } from "../../trade-sheet";

const won = (n: number) => `${n.toLocaleString("ko-KR")}원`;

export default async function TradeSharePage({ searchParams }: { searchParams: Promise<{ c?: string }> }) {
  const q = await searchParams;
  const user = await requireUser();
  if (!can(user, "money.view")) return <p className="text-sm text-[var(--muted)]">거래명세서는 상담원·공장장·회계 담당·대표가 봅니다.</p>;
  const db = await getDb();
  const cid = q.c && /^[0-9a-f-]{36}$/.test(q.c) ? q.c : await techbayCustomerId(db);
  const [c] = cid ? await db.select().from(customer).where(eq(customer.id, cid)) : [];
  if (!c)
    return (
      <>
        <PageTitle help="credit.tradeShare">올릴 거래명세서</PageTitle>
        <Empty>업체를 찾지 못했습니다. 매출처 원장에서 다시 열어 주세요.</Empty>
      </>
    );
  const cfg = await loadShareConfig(db);
  const docs = await unsentTradeDocs(db, c.id, cfg.days);
  const form = customerLedgerRule(c, await loadLedgerBasis(db)).form;
  const shop = form === "techbay" ? null : await loadShopInfo(db);
  const views = await Promise.all(docs.map((d) => tradeStatement(db, c.id, { tradeDocId: d.id })));
  const cars = docs.reduce((s, d) => s + d.count, 0);
  const names = docs.map((d) => d.noText);
  return (
    <>
      <div className="print:hidden">
        <PageTitle
          help="credit.tradeShare"
          crumbs={[{ label: c.name, href: `/money/accounts/ledger?c=${c.id}` }]}
          sub={`${c.name} · 아직 업체에 안 준 것(최근 ${cfg.days}일) · ${docs.length}장 · ${cars}대`}
          actions={docs.length > 0 && <ShareButton kind="trade" ids={docs.map((d) => d.id)} fileName={`거래명세서_${names.length > 1 ? `${names[0]}_외${names.length - 1}` : names[0]}`} title={`거래명세서 ${names.join(", ")}`} />}
        >
          올릴 거래명세서
        </PageTitle>
        {docs.length > 0 && (
          <ul className="mb-3 flex flex-wrap gap-2 text-sm">
            {docs.map((d) => (
              <li key={d.id} className="rounded-md border border-[var(--line)] px-2 py-1">
                <Link href={`/money/accounts/trade-docs/${d.id}`} className="font-semibold text-[var(--accent)]">
                  {d.noText}
                </Link>{" "}
                · {dayLabel(d.tradeOn)} · {d.count}대 · {won(d.totalWon)} {d.resend && <Badge tone="warn">고침본 다시 줌</Badge>}
              </li>
            ))}
          </ul>
        )}
      </div>
      {!docs.length ? (
        <Empty>
          올릴 거래명세서가 없습니다. 모두 업체에 줬습니다.{" "}
          <Link href={`/money/accounts/ledger?c=${c.id}&view=docs`} className="text-[var(--accent)]">
            매출처 원장으로
          </Link>
        </Empty>
      ) : (
        <div id="share-root" className="space-y-8">
          {docs.map((d, i) =>
            form === "techbay" ? (
              <TradeSheet key={d.id} view={views[i]} docNo={d.noText} />
            ) : (
              <AppTradeSheet key={d.id} view={views[i]} shop={shop!} buyer={{ name: c.name, bizNo: c.bizNo, contactName: c.contactName }} docNo={d.noText} date={d.tradeOn.replaceAll("-", ".")} />
            ),
          )}
        </div>
      )}
    </>
  );
}
