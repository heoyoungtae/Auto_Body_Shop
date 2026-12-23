import Link from "@/app/_link";
import { getDb } from "@/db/runtime";
import { canDailyPay, canRegisterDaily, dailyWorkerDetail } from "@/modules/staff/daily";
import { DAILY_HELPS } from "@/modules/staff/daily-rules";
import { durText } from "@/modules/staff/punch-rules";
import { seoulDate } from "@/modules/platform/time";
import { AssistForm } from "../../../_assist";
import { SubmitButton } from "../../../_submit";
import { requireUser, userMessage } from "../../../_lib/session";
import { Badge, buttonClass, Card, Empty, ErrorBox, Notice, PageTitle } from "../../../_ui";
import { dailyActiveAction, dailyMustAction, saveDailyAction } from "../actions";
import { MustList } from "../daily-musts";
import { DailyFields } from "../daily-fields";

const won = (n: number) => n.toLocaleString("ko-KR");

/** 일용근로자 한 사람: 등록 내용 고치기·일한 기록·계속 고용 확인 */
export default async function DailyWorkerPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ error?: string; notice?: string }> }) {
  const { id } = await params;
  const sp = await searchParams;
  const user = await requireUser();
  const db = await getDb();
  let d;
  try {
    d = await dailyWorkerDetail(db, user, id);
  } catch (e) {
    return (
      <>
        <PageTitle help="staff.dailyWorker">일용근로자</PageTitle>
        <ErrorBox message={userMessage(e)} />
      </>
    );
  }
  const { w, works, musts, stretch, limit, months } = d;
  const today = seoulDate();
  const edit = canRegisterDaily(user);
  const slipMonths = canDailyPay(user) ? [...new Set(works.map((r) => r.workDate.slice(0, 7)))].slice(0, 3) : [];
  const left = limit ? Math.ceil((Date.parse(`${limit}T00:00:00Z`) - Date.parse(`${today}T00:00:00Z`)) / 864e5) : null;
  return (
    <>
      <PageTitle
        help="staff.dailyWorker"
        crumbs={[{ label: "일용직", href: "/staff/daily" }]}
        crumb={w.name}
        actions={
          <div className="flex flex-wrap gap-2">
            <Link href={`/staff/daily?worker=${w.id}`} className={buttonClass()}>
              근무 넣기
            </Link>
            {edit && (
              <Link href={`/staff/daily/${w.id}/contract`} className={buttonClass("secondary")}>
                근로계약서 인쇄
              </Link>
            )}
          </div>
        }
      >
        {w.name} {!w.active && <Badge>안 부름</Badge>}
      </PageTitle>
      <ErrorBox message={sp.error} />
      {sp.notice && <Notice>{sp.notice}</Notice>}
      <div className="mt-4 space-y-4">
        <Card title="꼭 할 일" help={{ kind: "panel", id: "daily.musts" }}>
          <MustList
            items={musts}
            actions={{
              ...(edit && !w.contractSignedOn
                ? {
                    contract: (
                      <form action={dailyMustAction} className="shrink-0">
                        <input type="hidden" name="id" value={w.id} />
                        <input type="hidden" name="what" value="contract" />
                        <input type="hidden" name="on" value={today} />
                        <button className={buttonClass("secondary", true)}>오늘 서명 받음</button>
                      </form>
                    ),
                  }
                : {}),
              ...(edit && w.foreigner && !w.stayCheckedOn
                ? {
                    stay: (
                      <form action={dailyMustAction} className="shrink-0">
                        <input type="hidden" name="id" value={w.id} />
                        <input type="hidden" name="what" value="stay" />
                        <input type="hidden" name="on" value={today} />
                        <button className={buttonClass("secondary", true)}>오늘 확인함</button>
                      </form>
                    ),
                  }
                : {}),
              ...(slipMonths.length
                ? {
                    slip: (
                      <div className="flex shrink-0 flex-wrap gap-1">
                        {slipMonths.map((ym) => (
                          <Link key={ym} href={`/staff/daily/${w.id}/slip?ym=${ym}`} className={buttonClass("secondary", true)}>
                            {ym.slice(2).replace("-", ".")} 명세서
                          </Link>
                        ))}
                      </div>
                    ),
                  }
                : {}),
            }}
          />
        </Card>
        <Card title="계속 고용 확인" help={{ kind: "panel", id: "daily.stretch" }}>
          {stretch ? (
            <p className="text-sm">
              {stretch.from}부터 {stretch.to}까지 이어서 {stretch.days}일 일함. {months}개월 한도 {limit}
              {left != null && (left > 0 ? ` (${left}일 남음)` : <b className="text-[var(--danger)]"> (넘음: 일반 근로자로 바꿀지 정합니다)</b>)}
            </p>
          ) : (
            <Empty>아직 일한 기록이 없습니다.</Empty>
          )}
        </Card>
        {edit && (
          <AssistForm id={`daily-edit-${w.id}`} action={saveDailyAction} className="space-y-4">
            <input type="hidden" name="id" value={w.id} />
            <Card title="일용근로자 등록 내용" help={{ kind: "panel", id: "daily.form" }}>
              <DailyFields w={w} today={today} />
            </Card>
            <SubmitButton>저장</SubmitButton>
          </AssistForm>
        )}
        <Card title={`일한 기록 ${works.length}일`} help={{ kind: "panel", id: "daily.history" }}>
          {works.length === 0 ? (
            <Empty>아직 일한 기록이 없습니다.</Empty>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead className="text-left text-xs text-[var(--muted)]">
                  <tr>
                    <th className="py-1.5 pr-2">날짜</th>
                    <th className="py-1.5 pr-2">시간</th>
                    <th className="py-1.5 pr-2 text-right">근무</th>
                    <th className="py-1.5 pr-2">도운 공정</th>
                    <th className="py-1.5 pr-2 text-right">실지급</th>
                    <th className="py-1.5">지급</th>
                  </tr>
                </thead>
                <tbody>
                  {works.map((r) => (
                    <tr key={r.id} className="border-t border-[var(--line)]">
                      <td className="py-1.5 pr-2 tabular-nums">{r.workDate}</td>
                      <td className="py-1.5 pr-2 tabular-nums">
                        {r.workStart}~{r.workEnd}
                      </td>
                      <td className="py-1.5 pr-2 text-right tabular-nums">{durText(r.minutes)}</td>
                      <td className="py-1.5 pr-2">{r.helps.map((h) => DAILY_HELPS[h as keyof typeof DAILY_HELPS] ?? h).join("·")}</td>
                      <td className="py-1.5 pr-2 text-right tabular-nums">{won(r.net)}</td>
                      <td className="py-1.5">{r.paidAt ? <Badge tone="ok">지급</Badge> : <Badge tone="warn">안 줌</Badge>}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Card>
        {edit && (
          <form action={dailyActiveAction}>
            <input type="hidden" name="id" value={w.id} />
            <input type="hidden" name="active" value={w.active ? "0" : "1"} />
            <button className={buttonClass("secondary")}>{w.active ? "더 부르지 않음" : "다시 부름"}</button>
          </form>
        )}
      </div>
    </>
  );
}
