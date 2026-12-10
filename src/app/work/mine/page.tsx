// 휴대폰 '내 작업'(대표 2026-12-10, 시안 5번): 작업자가 자기 휴대폰에서 자기 아이디로 로그인해 쓴다(태블릿 계정 아님).
// 이름을 고르지 않고 로그인한 본인 이름으로 칸을 누르고 결과보고서를 올린다. 설정 › 작업장 태블릿 '휴대폰 내 작업 켜기'(처음 끔).
import type { Metadata } from "next";
import Link from "next/link";
import { getDb } from "@/db/runtime";
import { getEntry } from "@/modules/journal/entry";
import { loadPolicy } from "@/modules/platform/policy";
import { dayStatus } from "@/modules/staff/punch";
import { can } from "@/modules/auth/permissions";
import { seoulDate } from "@/modules/platform/time";
import { loadTablet, phoneAllowed } from "@/modules/repair/tablet";
import { requireUser } from "../../_lib/session";
import { PageTitle } from "../../_ui";
import { TabletScreen } from "../tablet/tablet-screen";
import { tabletData } from "../tablet/tablet-data";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "내 작업" };

export default async function MinePage({ searchParams }: { searchParams: Promise<{ error?: string; notice?: string }> }) {
  const q = await searchParams;
  const user = await requireUser();
  const db = await getDb();
  const cfg = await loadTablet(db);
  if (!phoneAllowed(cfg, user))
    return (
      <>
        <PageTitle help="work.mine">휴대폰 내 작업</PageTitle>
        <p className="rounded-md border border-[var(--warn)] px-3 py-2 text-sm">
          휴대폰 &apos;내 작업&apos;이 꺼져 있습니다.{" "}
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
  const now = new Date();
  const today = seoulDate(now);
  const [st, journal, pol] = await Promise.all([dayStatus(db, user.id, today, now), getEntry(db, user.id, today), loadPolicy(db, today)]);
  const b = await tabletData(db, user.viewBranchId, cfg, () => user.id, st.open);
  // 출퇴근 단추(대표 2026-12-10 "휴대폰에선 출퇴근 버튼도"): 출퇴근 화면과 같은 규칙. 퇴근은 업무일지 마감 뒤, 간소화 '퇴근 누르면 일지 마감까지'면 바로
  const closed = journal?.status === "closed" || journal?.status === "confirmed";
  const punch = { day: today, inText: st.inText, outText: st.outText, punched: st.punched, open: st.open, out: (closed ? "out" : pol["simple.punch_close"] === 1 ? "close" : "journal") as "out" | "close" | "journal" };
  // 이름 줄에 없는 사람(기술자 아님)도 본인으로 누른다
  const workers = b.workers.some((w) => w.id === user.id) ? b.workers : [...b.workers, { id: user.id, name: user.name, skills: [], inToday: st.open }];
  return <TabletScreen help="work.mine" {...b} workers={workers} worker={user.id} phone={{ punch }} notice={q.notice ?? null} error={q.error ?? null} />;
}
