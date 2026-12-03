// 설정 › 테크베이(대표 결정 2026-12-03 "전부 한 화면에 모으기", "업체 단가표는 그대로 두라").
// 탭: 연결 · 상품화 접수 감시 · 기억한 말 · TV 현황판 · 단가(업체 단가표로 가는 바로가기)
import Link from "next/link";
import { eq } from "drizzle-orm";
import { getDb } from "@/db/runtime";
import { customer } from "@/db/schema";
import { can } from "@/modules/auth/permissions";
import { tvLinkView } from "@/modules/dashboard/tv";
import { appUrl } from "@/modules/customer/service";
import { techbayStatus, techbayWatchInfo } from "@/modules/partner/service";
import { loadWords } from "@/modules/partner/techbay-check";
import { requireUser } from "../../_lib/session";
import { buttonClass, Card, ErrorBox, Notice, PageTitle } from "../../_ui";
import { techbayBaseRules } from "@/modules/partner/techbay-rules";
import { BaseRulesCard, ConnectCard, TvCard, WatchCard, WordsCard } from "./cards";

const TECHBAY_TABS = [
  { v: "connect", label: "연결" },
  { v: "watch", label: "상품화 접수 감시" },
  { v: "words", label: "기억한 말" },
  { v: "tv", label: "TV 현황판" },
  { v: "price", label: "단가" },
] as const;
type Tab = (typeof TECHBAY_TABS)[number]["v"];

export default async function TechbaySettingsPage({ searchParams }: { searchParams: Promise<{ tab?: string; error?: string; notice?: string }> }) {
  const q = await searchParams;
  const user = await requireUser();
  const tab: Tab = TECHBAY_TABS.some((t) => t.v === q.tab) ? (q.tab as Tab) : "connect";
  const back = `/settings/techbay?tab=${tab}`;
  const db = await getDb();
  const portal = can(user, "portal.order");
  return (
    <>
      <PageTitle help="settings.techbay" std="STD-01" sub="테크베이 상품화 앱 연결과 감시, 작업 내용에서 기억한 말, 테크베이용 TV 현황판을 한곳에서 정합니다.">
        테크베이
      </PageTitle>
      <div className="mb-3 space-y-2">
        <ErrorBox message={q.error} />
        {q.notice && <Notice>{q.notice}</Notice>}
      </div>
      <nav className="no-print mb-4 flex flex-wrap gap-1.5" aria-label="테크베이 설정 탭">
        {TECHBAY_TABS.map((t) => (
          <Link key={t.v} href={`/settings/techbay${t.v === "connect" ? "" : `?tab=${t.v}`}`} className={buttonClass(t.v === tab ? "primary" : "secondary")} aria-current={t.v === tab ? "page" : undefined}>
            {t.label}
          </Link>
        ))}
      </nav>
      <div className="max-w-3xl space-y-4">
        {(tab === "connect" || tab === "watch") && !portal && <p className="text-sm text-[var(--muted)]">테크베이 연결과 감시는 대표·공장장·상담원이 정합니다.</p>}
        {tab === "connect" && portal && <ConnectCard st={await techbayStatus(db)} back={back} />}
        {tab === "watch" && portal && <WatchCard watch={await techbayWatchInfo(db)} back={back} />}
        {tab === "words" && <WordsCard words={await loadWords(db)} canEdit={can(user, "diag.confirm")} back={back} />}
        {tab === "words" && <BaseRulesCard groups={techbayBaseRules()} />}
        {tab === "tv" && (await tvCard(db, user, back))}
        {tab === "price" && (await priceCard(db))}
      </div>
    </>
  );
}

async function tvCard(db: Awaited<ReturnType<typeof getDb>>, user: Awaited<ReturnType<typeof requireUser>>, back: string) {
  const tb = await tvLinkView(db, user, "techbay");
  return <TvCard tb={tb} tbUrl={tb.token ? `${appUrl()}/tv/techbay?k=${tb.token}` : null} back={back} />;
}

/** 업체 단가표는 그대로 두고(대표 2026-12-03) 테크베이 표로 가는 바로가기만 */
async function priceCard(db: Awaited<ReturnType<typeof getDb>>) {
  const [tb] = await db.select({ id: customer.id }).from(customer).where(eq(customer.portal, "techbay")).limit(1);
  return (
    <Card title="테크베이 단가" help={{ kind: "panel", id: "set.tbPrice" }}>
      <p className="mb-2 text-sm text-[var(--muted)]">테크베이 단가(도장 판당·탈부착·판금 등 고정 금액)는 설정 › 업체 단가표에서 정합니다. 다른 업체 단가표와 같은 곳에 둡니다.</p>
      <Link href={`/settings/labor/partner${tb ? `?c=${tb.id}` : ""}`} className={buttonClass("secondary")}>
        업체 단가표 열기
      </Link>
    </Card>
  );
}
