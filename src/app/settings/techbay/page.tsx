// 설정 › 테크베이(대표 결정 2026-12-03 "전부 한 화면에 모으기", "업체 단가표는 그대로 두라").
// 탭: 연결 · 상품화 접수 감시 · 기억한 말 · TV 현황판 · 단가(업체 단가표로 가는 바로가기) · 단톡방 올리기(거래명세서·청구서 알림, 대표 2026-12-09)
import Link from "@/app/_link";
import { eq } from "drizzle-orm";
import { getDb } from "@/db/runtime";
import { customer } from "@/db/schema";
import { can } from "@/modules/auth/permissions";
import { tvLinkView } from "@/modules/dashboard/tv";
import { appUrl } from "@/modules/customer/service";
import { techbayMissedInfo, techbayStatus, techbayWatchInfo } from "@/modules/partner/service";
import { loadRules, loadWords, rulesHistory } from "@/modules/partner/techbay-check";
import { itemLabel, parseLine, REQ_METHOD_LABEL, type RuleOverrides } from "@/modules/partner/techbay-items";
import { ruleClashes } from "@/modules/partner/techbay-rules";
import { ruleRow } from "@/modules/partner/techbay-rule-set";
import { appUser as userTable } from "@/db/schema";
import { inArray } from "drizzle-orm";
import { loadPolicy } from "@/modules/platform/policy";
import { requireUser } from "../../_lib/session";
import { buttonClass, Card, ErrorBox, Notice, PageTitle, Panels } from "../../_ui";
import { techbayBaseRules } from "@/modules/partner/techbay-rules";
import { rscInfo } from "@/modules/partner/rsc-service";
import { RscCard, RscFillCard, RscSheetCard } from "./rsc-card";
import { RscFollowCard } from "./rsc-follow-card";
import { rscFollowInfo } from "@/modules/partner/rsc-follow";
import { linkOpts, SHAPE_TEXT_DEFAULT } from "@/modules/repair/item-link-store";
import { loadReworkConfig } from "@/modules/repair/rework-store";
import { ReworkConfigCard } from "./rework-config-card";
import { ShareConfigCard } from "./share-card";
import { loadShareConfig } from "@/modules/money/share";
import { healthInfo } from "@/modules/partner/sync-health";
import { endpointInfo } from "@/modules/partner/endpoint-guard";
import { AddrCard } from "./addr-card";
import { ExpiryCard } from "./expiry-card";
import { loginExpiryInfo } from "@/modules/partner/login-expiry";
import { SyncCard, type SyncInfo } from "./sync-card";
import { floorSyncState } from "@/modules/dashboard/floor-store";
import { loadSync, punchedNow, workNow } from "@/modules/partner/sync-timing";
import { fastSyncState } from "@/modules/partner/fast-sync";
import { techbaySyncState } from "@/modules/partner/service";
import { followOpts, followState } from "@/modules/partner/rsc-follow-state";
import { lateRequestStats } from "@/modules/repair/req-rematch";
import { BaseRulesCard, CarInfoCard, ColorCard, ConnectCard, HealthCard, LinkCard, MissedCard, TvCard, type TryResult, WatchCard, WordsCard } from "./cards";
import { carFillLeft } from "@/modules/partner/techbay-car";

const TECHBAY_TABS = [
  { v: "connect", label: "연결" },
  { v: "watch", label: "상품화 접수 감시" },
  { v: "words", label: "기억한 말" },
  { v: "rsc", label: "관제시스템" },
  { v: "sync", label: "동기화 시간" },
  { v: "link", label: "번호 잇기" },
  { v: "rework", label: "재접수·보증" },
  { v: "tv", label: "TV 현황판" },
  { v: "price", label: "단가" },
  { v: "share", label: "단톡방 올리기" },
] as const;
type Tab = (typeof TECHBAY_TABS)[number]["v"];

export default async function TechbaySettingsPage({ searchParams }: { searchParams: Promise<{ tab?: string; edit?: string; draft?: string; try?: string; error?: string; notice?: string }> }) {
  const q = await searchParams;
  const user = await requireUser();
  const tab: Tab = TECHBAY_TABS.some((t) => t.v === q.tab) ? (q.tab as Tab) : "connect";
  const back = `/settings/techbay?tab=${tab}`;
  const db = await getDb();
  const portal = can(user, "portal.order");
  const lo = tab === "link" ? await linkOpts(db) : null;
  return (
    <>
      <PageTitle help="settings.techbay" std="STD-01" sub="테크베이 상품화 앱 연결과 감시, 작업 내용에서 기억한 말, 도색/판금 관제시스템 연결, 테크베이용 TV 현황판을 한곳에서 정합니다.">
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
      {/* 화면 폭에 맞춰 패널을 벽돌처럼 놓는다(대표 2026-12-03 "화면 폭에 맞게 자동 조정") */}
      <Panels>
        {(tab === "connect" || tab === "watch") && !portal && <p data-wide="" className="text-sm text-[var(--muted)]">테크베이 연결과 감시는 대표·공장장·상담원이 정합니다.</p>}
        {tab === "connect" && portal && <ConnectCard st={await techbayStatus(db)} back={back} />}
        {tab === "connect" && (portal || can(user, "settings.edit")) && <ExpiryCard info={await loginExpiryInfo(db)} spExp={(await techbayStatus(db)).exp ?? null} canEdit={can(user, "settings.edit")} />}
        {tab === "connect" && (portal || can(user, "settings.edit")) && <AddrCard info={await endpointInfo(db)} canEdit={can(user, "settings.edit")} canRun={portal || can(user, "settings.edit")} />}
        {tab === "connect" && (portal || can(user, "settings.edit")) && <HealthCard info={await healthInfo(db)} canRun={portal || can(user, "settings.edit")} canEdit={can(user, "settings.edit")} />}
        {tab === "connect" && <ColorCard on={(await loadPolicy(db))["intake.techbay_color"] === 1} canEdit={user.roles.includes("owner")} />}
        {tab === "connect" && <CarInfoCard on={(await loadPolicy(db))["intake.techbay_carinfo"] === 1} left={(await carFillLeft(db)).left} canEdit={user.roles.includes("owner")} />}
        {tab === "watch" && portal && <WatchCard watch={await techbayWatchInfo(db)} back={back} />}
        {tab === "watch" && portal && <MissedCard missed={await techbayMissedInfo(db)} back={back} />}
        {tab === "words" && <WordsCard words={await loadWords(db)} canEdit={can(user, "diag.confirm")} back={back} />}
        {tab === "words" && (await rulesCard(db, user, q))}
        {tab === "rsc" && <RscCard info={await rscInfo(db)} canEdit={false} test={can(user, "settings.edit")} />}
        {tab === "rsc" && <RscSheetCard info={await rscInfo(db)} canEdit={can(user, "settings.edit")} />}
        {tab === "rsc" && <RscFollowCard info={await rscFollowInfo(db)} canEdit={can(user, "settings.edit")} />}
        {tab === "rsc" && <RscFillCard info={await rscInfo(db)} canEdit={can(user, "settings.edit")} />}
        {tab === "sync" && <SyncCard info={await syncInfo(db)} canEdit={user.roles.includes("owner")} />}
        {tab === "link" && lo && <LinkCard o={lo} words={{ small: lo.small?.trim() || SHAPE_TEXT_DEFAULT.small, panel: lo.panel?.trim() || SHAPE_TEXT_DEFAULT.panel }} canEdit={user.roles.includes("owner")} late={await lateRequestStats(db)} />}
        {tab === "rework" && <ReworkConfigCard cfg={await loadReworkConfig(db)} canEdit={can(user, "diag.confirm")} warrantyMonths={(await loadPolicy(db))["warranty.paint_months"]} />}
        {tab === "tv" && (await tvCard(db, user, back))}
        {tab === "price" && (await priceCard(db))}
        {tab === "share" && <ShareConfigCard cfg={await loadShareConfig(db)} canEdit={user.roles.includes("owner")} />}
      </Panels>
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

/** 기본 규칙 카드(대표 결정 2026-12-03): 고친 것·시험해 보기(저장 전 초안 포함)·이력 */
async function rulesCard(db: Awaited<ReturnType<typeof getDb>>, user: Awaited<ReturnType<typeof requireUser>>, q: { edit?: string; draft?: string; try?: string }) {
  const [saved, hist, words] = await Promise.all([loadRules(db), rulesHistory(db), loadWords(db)]);
  const edit = q.edit && ruleRow(q.edit) ? q.edit : undefined;
  let draft: { remove: string[]; add: string } | null = null;
  try {
    const d = q.draft ? (JSON.parse(q.draft) as { remove?: unknown; add?: unknown }) : null;
    if (d && edit) draft = { remove: Array.isArray(d.remove) ? d.remove.map(String) : [], add: String(d.add ?? "") };
  } catch {
    draft = null;
  }
  // 시험은 초안이 있으면 초안으로(저장하지 않음)
  const rules: RuleOverrides = draft && edit ? { ...saved, [edit]: { remove: draft.remove, add: draft.add.split(/[,，]/) } } : saved;
  const text = (q.try ?? "").trim().slice(0, 200);
  let tryResult: TryResult | null = null;
  if (text) {
    const p = parseLine(1, "", text, { words, rules });
    tryResult = { text, items: p.items.map(itemLabel), method: p.method ? REQ_METHOD_LABEL[p.method] : null, issues: p.issues };
  }
  const ids = [...new Set(hist.map((h) => h.by))];
  const names = ids.length ? new Map((await db.select({ id: userTable.id, name: userTable.name }).from(userTable).where(inArray(userTable.id, ids))).map((u) => [u.id, u.name])) : new Map<string, string>();
  return (
    <BaseRulesCard
      groups={techbayBaseRules(saved)}
      canEdit={can(user, "diag.confirm")}
      edit={edit}
      draft={draft}
      tryText={text}
      tryResult={tryResult}
      clashes={ruleClashes(saved)}
      history={hist.map((h) => ({ at: h.at, who: names.get(h.by) ?? "", what: h.what }))}
    />
  );
}

/** 동기화 시간 탭: 설정과 두 쪽의 마지막 읽기 */
async function syncInfo(db: Awaited<ReturnType<typeof getDb>>): Promise<SyncInfo> {
  const now = new Date();
  const t = await loadSync(db);
  const [sp, o, st, rsc, watch, floor] = await Promise.all([techbaySyncState(db), followOpts(db), followState(db), rscInfo(db), techbayWatchInfo(db), floorSyncState(db)]);
  const rscOk = !!rsc.username && rsc.hasPassword;
  return {
    more: {
      spNew: { on: watch.on && sp.connected, last: watch.lastTry, ok: watch.lastOk, fails: 0 },
      rscFill: { on: rsc.fill.on && rscOk, last: rsc.lastFillTry, ok: rsc.lastFillTry, fails: 0 },
      floor: { on: floor.on, last: floor.last, ok: floor.last, fails: 0 },
    },
    t,
    work: await workNow(db, t, now),
    punched: await punchedNow(db, now),
    fast: fastSyncState(),
    now: now.toISOString(),
    sp,
    rsc: { on: o.on && !!rsc.username && rsc.hasPassword, last: st.lastTry ?? null, ok: st.lastOk ?? null, fails: st.fails ?? 0 },
  };
}
