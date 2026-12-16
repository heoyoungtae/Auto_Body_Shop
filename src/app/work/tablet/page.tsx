// 작업장 태블릿(대표 2026-12-10, 설정 › 작업장 태블릿에서 켬. 처음엔 꺼짐).
// 화면 전체를 덮는다(전체 화면이 기본). 맨 위 이름 줄에서 작업자를 고르고, 차마다 한 줄의 파츠×작업 칸을 누른다.
import type { Metadata } from "next";
import { cookies } from "next/headers";
import Link from "@/app/_link";
import { getDb } from "@/db/runtime";
import { can } from "@/modules/auth/permissions";
import { loadTablet, tabletAllowed } from "@/modules/repair/tablet";
import { requireUser } from "../../_lib/session";
import { PageTitle } from "../../_ui";
import { TabletScreen } from "./tablet-screen";
import { tabletData } from "./tablet-data";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "작업장 태블릿", manifest: "/work/tablet/app.webmanifest" };

export default async function TabletPage({ searchParams }: { searchParams: Promise<{ error?: string; notice?: string }> }) {
  const q = await searchParams;
  const user = await requireUser();
  const db = await getDb();
  const cfg = await loadTablet(db);
  if (!tabletAllowed(cfg, user))
    return (
      <>
        <PageTitle help="work.tablet">작업장 태블릿</PageTitle>
        <p className="rounded-md border border-[var(--warn)] px-3 py-2 text-sm">
          {cfg.on ? "이 계정은 작업장 태블릿으로 쓰지 않습니다. " : "작업장 태블릿이 꺼져 있습니다. "}
          {cfg.on && cfg.phone && can(user, "work.do") && (
            <>
              <Link href="/work/mine" className="text-[var(--accent)] hover:underline">
                내 작업
              </Link>
              에서 내 칸을 누르세요.{" "}
            </>
          )}
          {can(user, "settings.edit") ? (
            <Link href="/settings/tablet" className="text-[var(--accent)] hover:underline">
              설정 › 작업장 태블릿
            </Link>
          ) : (
            "대표에게 설정 › 작업장 태블릿을 부탁하세요"
          )}
        </p>
      </>
    );
  const b = await tabletData(db, user.viewBranchId, cfg, async (workers) => {
    // 고른 이름(이 기기 쿠키, 설정 '이름 풀림' 분이 지나면 풀림)
    const [wid, wat] = ((await cookies()).get("tablet_who")?.value ?? "").split(".");
    return wid && wat && Date.now() - Number(wat) <= cfg.idleMin * 60_000 && workers.some((w) => w.id === wid) ? wid : null;
  }, undefined, { carTasks: "row" });
  return <TabletScreen help="work.tablet" {...b} notice={q.notice ?? null} error={q.error ?? null} />;
}
