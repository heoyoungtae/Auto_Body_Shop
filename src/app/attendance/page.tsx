import Link from "@/app/_link";
import { getDb } from "@/db/runtime";
import { loadShopCalendar } from "@/modules/platform/calendar";
import { loadPolicy } from "@/modules/platform/policy";
import { seoulDate } from "@/modules/platform/time";
import { canSeeTeamLeave, leaveBalance, listLeaves } from "@/modules/staff/attendance";
import { addDaysIso, leaveSummary } from "@/modules/staff/leave-rules";
import { AssistForm } from "../_assist";
import { TextAreaField } from "../_input";
import { SubmitButton } from "../_submit";
import { requireUser } from "../_lib/session";
import { Card, Empty, Panels, ErrorBox, Notice, PageTitle, StatusBadge } from "../_ui";
import { requestLeaveAction } from "./actions";
import { LeaveFields } from "./leave-form";
import { FixCard, OrdersCard, TodayCard } from "./punch-panels";
import { eq } from "drizzle-orm";
import { appUser } from "@/db/schema";
import { can } from "@/modules/auth/permissions";
import { getEntry } from "@/modules/journal/entry";
import { pendingOrders } from "@/modules/staff/attendance";
import { dayStatus, missingDays, scheduleOf } from "@/modules/staff/punch";
import { fixedOtHoursOf } from "@/modules/staff/documents";
import { myNotices } from "@/modules/staff/leave-promote";
import { planDue } from "@/modules/staff/leave-rules";
import { answerNoticeAction } from "../staff/leave-promote/actions";
import { closedReason } from "@/modules/platform/business-days";

/** 근태·휴가·연장근로 신청서(F-11-04, STD-11 4절) */
export default async function AttendancePage({ searchParams }: { searchParams: Promise<{ error?: string; notice?: string; m?: string; d?: string; fix?: string }> }) {
  const { error, notice, m, d, fix } = await searchParams;
  const user = await requireUser();
  const db = await getDb();
  const today = seoulDate();
  const [bal, mine, cal, pol] = await Promise.all([leaveBalance(db, user.id, today), listLeaves(db, user), loadShopCalendar(db), loadPolicy(db, today)]);
  const day = /^\d{4}-\d{2}-\d{2}$/.test(d ?? "") && d! <= today ? d! : today;
  const [st, orders, missing, journal] = await Promise.all([dayStatus(db, user.id, day), pendingOrders(db, user.id), missingDays(db, user.id), getEntry(db, user.id, today)]);
  // 고정 연장근로수당(포괄 약정)을 받는 직원: 이달 승인된 평일 연장 vs 약정 시간
  // 고정 연장 금액을 기본급으로 보면(설정, 대표 2026-12-20) 약정 시간 대비 칸은 뜻이 없어 감춘다
  const fixH = pol["pay.fixed_ot_as_base"] === 1 ? 0 : await fixedOtHoursOf(db, user.id, today);
  const lp = await myNotices(db, user.id, today);
  const lpOpen = lp && ((lp.r1 && !lp.r1.planOn && !lp.r2) || (lp.r2 && !lp.r2.confirmedAt));
  const otMonth = mine
    .filter((r) => r.data.leaveKind === "overtime" && ["confirmed", "checked"].includes(r.doc.status) && r.data.fromDate.slice(0, 7) === today.slice(0, 7) && closedReason(cal, r.data.fromDate) == null)
    .reduce((s, r) => s + (r.data.hours ?? 0), 0);
  const journalClosed = journal?.status === "closed" || journal?.status === "confirmed";
  return (
    <>
      <PageTitle help="attendance" std="STD-11">
        내 출퇴근·근태
      </PageTitle>
      <ErrorBox message={error} />
      {notice && <Notice>{notice}</Notice>}
      {/* 패널은 한 틀(Panels)에 순서대로 놓고, 화면 폭에 맞춰 열 수·자리를 저절로 정한다(빈 공간 없애기, 대표 지시 2026-12-01) */}
      <Panels className="mt-4">
        <TodayCard st={st} isToday={day === today} journalClosed={journalClosed} punchClose={pol["simple.punch_close"] === 1} />
        <OrdersCard orders={orders} />
        <FixCard missing={missing} pick={fix} />
        <Card title="내 연차" help={{ kind: "panel", id: "leave.balance" }}>
          {bal ? (
            <>
              {/* 숫자 한 줄(대표 2026-12-18 "화면 정리정돈") */}
              <div className="flex flex-wrap items-baseline gap-x-4 gap-y-1 text-sm">
                {[
                  ["생김", bal.days],
                  ["씀", bal.used],
                  ["결재 중", bal.pending],
                  ["남음", bal.remain],
                ].map(([l, v]) => (
                  <span key={l} className="whitespace-nowrap">
                    <span className="text-[var(--muted)]">{l}</span> <b className="text-base tabular-nums">{v}일</b>
                  </span>
                ))}
              </div>
              <p className="mt-1.5 text-xs text-[var(--muted)]">
                연차 연도 {bal.from} ~ {bal.to}
              </p>
            </>
          ) : (
            <p className="text-sm text-[var(--muted)]">근로자 명부에 입사일이 없어 연차를 계산하지 못합니다. 회계 담당에게 명부 작성을 요청하세요. 연차·반차 외의 근태는 지금도 신청할 수 있습니다.</p>
          )}
        </Card>

        {lpOpen && lp && (
          <Card title="연차 사용 촉진" help={{ kind: "panel", id: "leave.promote" }}>
            {lp.r2 ? (
              <form action={answerNoticeAction} className="space-y-2 text-sm">
                <input type="hidden" name="id" value={lp.r2.id} />
                <input type="hidden" name="plan" value="" />
                <p>
                  회사가 남은 연차 <b>{lp.r2.remain}일</b>을 쓸 날을 정했습니다: <b>{lp.r2.dates}</b>
                </p>
                <p className="text-xs text-[var(--muted)]">이 날에는 연차 신청서를 올려 쉬세요. 촉진을 받고도 쓰지 않은 연차는 수당으로 받지 못할 수 있습니다.</p>
                <SubmitButton>받았음 확인</SubmitButton>
              </form>
            ) : lp.r1 ? (
              <form action={answerNoticeAction} className="space-y-2 text-sm">
                <input type="hidden" name="id" value={lp.r1.id} />
                <p>
                  연차 연도 {lp.bal.from} ~ {lp.bal.to}에 남은 연차가 <b>{lp.r1.remain}일</b>입니다. <b>{planDue(lp.r1.sentOn)}</b>까지 쓸 날을 정해 내 주세요.
                </p>
                <TextAreaField help="lp.plan" name="plan" required rows={2} />
                <p className="text-xs text-[var(--muted)]">내지 않으면 회사가 쓸 날을 정해 보냅니다. 낸 날에도 연차 신청서는 따로 올립니다.</p>
                <SubmitButton>쓸 날 내기</SubmitButton>
              </form>
            ) : null}
          </Card>
        )}

        {fixH > 0 && (
          <Card title="이달 연장(고정 연장근로수당)" help={{ kind: "panel", id: "leave.fixedOt" }}>
            <div className="h-3 w-full overflow-hidden rounded-full bg-[var(--line)]">
              <div className={`h-full ${otMonth > fixH ? "bg-[var(--warn)]" : "bg-[var(--accent)]"}`} style={{ width: `${Math.min(100, (otMonth / fixH) * 100)}%` }} />
            </div>
            <p className="mt-2 text-sm">
              승인된 평일 연장 <b>{Math.round(otMonth * 100) / 100}시간</b> / 약정 {fixH}시간
            </p>
            <p className="mt-1 text-xs text-[var(--muted)]">
              약정 시간만큼의 연장수당은 매달 고정으로 받습니다(덜 일해도 그대로). 약정을 넘긴 시간은 급여에서 차액으로 더 받습니다. 최종 인정은 승인 시간 중 실제 출퇴근과 겹친 시간입니다. 연장은 지금처럼 미리 신청합니다.
            </p>
          </Card>
        )}

        <Card title="근태 신청서 쓰기" help={{ kind: "panel", id: "leave.new" }}>
          <AssistForm id="leave-new" action={requestLeaveAction} className="space-y-3">
            <LeaveFields cal={cal} today={today} remain={bal?.remain ?? null} overtimeCap={pol["leave.weekly_ot_cap"] === 1} brks={(await scheduleOf(db, user.id, today)).brks} />
            <SubmitButton>신청(상신)</SubmitButton>
          </AssistForm>
        </Card>

        <Card title="내 신청" help={{ kind: "panel", id: "leave.mine" }}>
          {mine.length ? (
            <ul className="divide-y divide-[var(--line)] text-sm">
              {mine.slice(0, 30).map((r) => (
                <li key={r.doc.id} className="flex flex-wrap items-center gap-2 py-2">
                  <Link href={`/approvals/${r.doc.id}`} className="font-medium text-[var(--accent)]">
                    {r.doc.docNo}
                  </Link>
                  <span className="min-w-0 flex-1">{leaveSummary(r.data)}</span>
                  <StatusBadge status={r.doc.status} />
                </li>
              ))}
            </ul>
          ) : (
            <Empty>아직 신청한 근태가 없습니다.</Empty>
          )}
        </Card>

      </Panels>
    </>
  );
}
