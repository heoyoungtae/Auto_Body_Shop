import Link from "@/app/_link";
import { PolicyCandBar } from "@/app/_policy-cand-bar";
import { getDb } from "@/db/runtime";
import { canDailyWork, canRegisterDaily, dailyMonth, listDailyWorkers } from "@/modules/staff/daily";
import { DAILY_HELPS, DAILY_PAY_TYPES } from "@/modules/staff/daily-rules";
import { durText } from "@/modules/staff/punch-rules";
import { TIME_OPTIONS } from "@/modules/staff/leave-rules";
import { seoulDate } from "@/modules/platform/time";
import { AssistForm } from "../../_assist";
import { CheckGroup, DateField, MiniSelect, SelectField, TextField } from "../../_input";
import { SubmitButton } from "../../_submit";
import { requireUser } from "../../_lib/session";
import { Badge, buttonClass, Card, Empty, ErrorBox, Notice, PageTitle } from "../../_ui";
import { addDailyWorkAction, dailyPaidAction, dailyUnpaidAction, removeDailyWorkAction } from "./actions";

const won = (n: number) => n.toLocaleString("ko-KR");
const DOW = ["일", "월", "화", "수", "목", "금", "토"];
const dayText = (iso: string) => `${Number(iso.slice(5, 7))}/${Number(iso.slice(8))}(${DOW[new Date(`${iso}T00:00:00Z`).getUTCDay()]})`;
const helpText = (hs: string[]) => hs.map((h) => DAILY_HELPS[h as keyof typeof DAILY_HELPS] ?? h).join("·");
const prevYm = (ym: string) => {
  const [y, m] = ym.split("-").map(Number);
  return m === 1 ? `${y - 1}-12` : `${y}-${String(m - 1).padStart(2, "0")}`;
};
const nextYm = (ym: string) => {
  const [y, m] = ym.split("-").map(Number);
  return m === 12 ? `${y + 1}-01` : `${y}-${String(m + 1).padStart(2, "0")}`;
};

/** 인사·급여 › 일용직: 근무 넣기·한 달 근무·지급 기록 */
export default async function DailyPage({ searchParams }: { searchParams: Promise<{ ym?: string; worker?: string; error?: string; notice?: string }> }) {
  const sp = await searchParams;
  const user = await requireUser();
  if (!canDailyWork(user))
    return (
      <>
        <PageTitle help="staff.daily">일용직</PageTitle>
        <ErrorBox message="대표·공장장·회계 담당이 봅니다." />
      </>
    );
  const db = await getDb();
  const today = seoulDate();
  const ym = /^\d{4}-\d{2}$/.test(sp.ym ?? "") ? sp.ym! : today.slice(0, 7);
  const [workers, month] = await Promise.all([listDailyWorkers(db, user), dailyMonth(db, user, ym)]);
  const active = workers.filter((w) => w.active);
  const pick = workers.find((w) => w.id === sp.worker) ?? (active.length === 1 ? active[0] : undefined);
  const back = `/staff/daily?ym=${ym}`;
  return (
    <>
      <PageTitle
        help="staff.daily"
        std="STD-11"
        sub="일용직은 작업 칸을 누르지 않습니다. 휴게 뺀 근무시간이 도운 공정의 보조 시간으로 작업시간 분석에 들어갑니다."
        actions={
          <div className="flex flex-wrap gap-2">
            {canRegisterDaily(user) && (
              <Link href="/staff/daily/new" className={buttonClass("secondary")}>
                일용근로자 등록
              </Link>
            )}
            {month.pay && (
              <Link href={`/staff/daily/report?ym=${ym}`} className={buttonClass("secondary")}>
                신고 자료
              </Link>
            )}
          </div>
        }
      >
        일용직
      </PageTitle>
      <ErrorBox message={sp.error} />
      {sp.notice && <Notice>{sp.notice}</Notice>}
      <PolicyCandBar groups={["payroll"]} back={back} owner={user.roles.includes("owner")} />
      <div className="mt-4 space-y-4">
        <Card title="일용직 근무 넣기" help={{ kind: "panel", id: "daily.add" }}>
          {active.length === 0 ? (
            <Empty action={canRegisterDaily(user) ? <Link href="/staff/daily/new" className={buttonClass()}>일용근로자 등록</Link> : undefined}>등록한 일용근로자가 없습니다.</Empty>
          ) : (
            <>
              <div className="flex flex-wrap items-center gap-1.5 text-sm">
                <span className="text-[var(--muted)]">① 사람 고르기</span>
                {active.map((w) => (
                  <Link key={w.id} href={`/staff/daily?ym=${ym}&worker=${w.id}`} className={`rounded-md border px-2.5 py-1.5 ${pick?.id === w.id ? "border-[var(--accent)] bg-[var(--accent-soft)] font-semibold" : "border-[var(--line)]"}`}>
                    {w.name}
                  </Link>
                ))}
              </div>
              {pick && (
                <AssistForm key={pick.id} id={`daily-add-${pick.id}`} action={addDailyWorkAction} className="mt-3 space-y-3">
                  <input type="hidden" name="workerId" value={pick.id} />
                  <input type="hidden" name="back" value={`${back}&worker=${pick.id}`} />
                  <p className="text-sm">
                    <b>{pick.name}</b> · {DAILY_PAY_TYPES[pick.payType]} {won(pick.payAmount)}원 · 기본 {pick.workStart}~{pick.workEnd}
                    {pick.breakStart && ` (휴게 ${pick.breakStart}~${pick.breakEnd})`}
                  </p>
                  <div className="flex flex-wrap items-end gap-3">
                    <DateField help="daily.from" name="from" required defaultValue={today} quick={["today", "tomorrow"]} />
                    <DateField help="daily.to" name="to" quick={[]} />
                    <SelectField help="daily.dayStart" name="workStart" required defaultValue={pick.workStart} options={TIME_OPTIONS} />
                    <SelectField help="daily.dayEnd" name="workEnd" required defaultValue={pick.workEnd} options={TIME_OPTIONS} />
                  </div>
                  <CheckGroup help="daily.dayHelps" name="helps" options={Object.entries(DAILY_HELPS).map(([value, label]) => ({ value, label }))} defaultChecked={pick.helps} />
                  <TextField help="daily.dayNote" name="note" />
                  <SubmitButton>근무 넣기</SubmitButton>
                </AssistForm>
              )}
            </>
          )}
        </Card>

        <Card
          title={`${Number(ym.slice(5))}월 근무 ${month.rows.length}일`}
          help={{ kind: "panel", id: "daily.month" }}
          actions={
            <div className="flex gap-1 text-sm">
              <Link href={`/staff/daily?ym=${prevYm(ym)}`} className={buttonClass("secondary", true)} aria-label="앞 달">
                ‹
              </Link>
              <Link href={`/staff/daily?ym=${nextYm(ym)}`} className={buttonClass("secondary", true)} aria-label="다음 달">
                ›
              </Link>
            </div>
          }
        >
          {month.rows.length === 0 ? (
            <Empty>이 달 일용직 근무가 없습니다.</Empty>
          ) : (
            <form action={dailyPaidAction}>
              <input type="hidden" name="back" value={back} />
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead className="text-left text-xs text-[var(--muted)]">
                    <tr>
                      {month.pay && <th className="py-1.5 pr-2">지급</th>}
                      <th className="py-1.5 pr-2">날짜</th>
                      <th className="py-1.5 pr-2">이름</th>
                      <th className="py-1.5 pr-2">시간</th>
                      <th className="py-1.5 pr-2 text-right">근무</th>
                      <th className="py-1.5 pr-2">도운 공정</th>
                      <th className="py-1.5 pr-2 text-right">임금</th>
                      <th className="py-1.5 pr-2 text-right">소득세·지방세</th>
                      <th className="py-1.5 pr-2 text-right">고용보험</th>
                      <th className="py-1.5 pr-2 text-right">실지급</th>
                      <th className="py-1.5" />
                    </tr>
                  </thead>
                  <tbody>
                    {month.rows.map((r) => (
                      <tr key={r.id} className="border-t border-[var(--line)]">
                        {month.pay && <td className="py-1.5 pr-2">{r.paidAt ? <Badge tone="ok">{r.payMethod === "cash" ? "현금" : "지급"}</Badge> : <input type="checkbox" name="ids" value={r.id} data-assist="grid" aria-label={`${r.name} ${r.workDate} 지급`} className="size-4" />}</td>}
                        <td className="py-1.5 pr-2 whitespace-nowrap">{dayText(r.workDate)}</td>
                        <td className="py-1.5 pr-2 whitespace-nowrap">
                          <Link href={`/staff/daily/${r.workerId}`}>{r.name}</Link>
                        </td>
                        <td className="py-1.5 pr-2 whitespace-nowrap tabular-nums">
                          {r.workStart}~{r.workEnd}
                        </td>
                        <td className="py-1.5 pr-2 text-right tabular-nums whitespace-nowrap">
                          {durText(r.minutes)}
                          {r.otMinutes > 0 && <span className="text-[var(--accent)]"> (+{durText(r.otMinutes)})</span>}
                        </td>
                        <td className="py-1.5 pr-2">{helpText(r.helps)}</td>
                        <td className="py-1.5 pr-2 text-right tabular-nums">{won(r.gross)}</td>
                        <td className="py-1.5 pr-2 text-right tabular-nums">{won(r.incomeTax + r.localTax)}</td>
                        <td className="py-1.5 pr-2 text-right tabular-nums">{r.insByCompany ? <span title="근로자 몫을 회사가 냄">회사 {won(r.insEmployment)}</span> : won(r.insEmployment)}</td>
                        <td className="py-1.5 pr-2 text-right font-semibold tabular-nums">{won(r.net)}</td>
                        <td className="py-1.5 text-right">
                          {r.paidAt && month.pay && (
                            <button formAction={dailyUnpaidAction} name="id" value={r.id} className="text-xs text-[var(--muted)] underline" data-confirm={`${r.name} ${r.workDate} 지급 표시를 취소할까요?\n장부·현금출납에서 이 날 임금이 빠지고 통장 내역 연결도 풀립니다.`}>
                              지급 취소
                            </button>
                          )}
                          {!r.paidAt && (
                            <button formAction={removeDailyWorkAction} name="id" value={r.id} className="text-xs text-[var(--danger)] underline" data-confirm={`${r.name} ${r.workDate} 근무를 지울까요?\n지운 날은 임금·작업시간 분석에서 빠집니다.`}>
                              지우기
                            </button>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              {month.pay && month.rows.some((r) => !r.paidAt) && (
                <div className="mt-3 flex flex-wrap items-center gap-2">
                  <MiniSelect help="daily.payMethod" name="method" defaultValue="transfer" options={[{ value: "transfer", label: "계좌 이체" }, { value: "cash", label: "현금" }]} />
                  <SubmitButton>고른 날 지급 기록</SubmitButton>
                </div>
              )}
            </form>
          )}
        </Card>

        {month.people.length > 0 && (
          <Card title="사람별 합계" help={{ kind: "panel", id: "daily.people" }}>
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead className="text-left text-xs text-[var(--muted)]">
                  <tr>
                    <th className="py-1.5 pr-2">이름</th>
                    <th className="py-1.5 pr-2 text-right">일한 날</th>
                    <th className="py-1.5 pr-2 text-right">근무</th>
                    <th className="py-1.5 pr-2 text-right">임금</th>
                    <th className="py-1.5 pr-2 text-right">소득세</th>
                    <th className="py-1.5 pr-2 text-right">지방소득세</th>
                    <th className="py-1.5 pr-2 text-right">고용보험</th>
                    <th className="py-1.5 pr-2 text-right">실지급</th>
                    <th className="py-1.5 text-right">안 준 돈</th>
                  </tr>
                </thead>
                <tbody>
                  {month.people.map((p) => (
                    <tr key={p.workerId} className="border-t border-[var(--line)]">
                      <td className="py-1.5 pr-2">
                        <Link href={`/staff/daily/${p.workerId}`}>{p.name}</Link>
                      </td>
                      <td className="py-1.5 pr-2 text-right tabular-nums">{p.days}일</td>
                      <td className="py-1.5 pr-2 text-right tabular-nums">{durText(p.minutes)}</td>
                      <td className="py-1.5 pr-2 text-right tabular-nums">{won(p.gross)}</td>
                      <td className="py-1.5 pr-2 text-right tabular-nums">{won(p.incomeTax)}</td>
                      <td className="py-1.5 pr-2 text-right tabular-nums">{won(p.localTax)}</td>
                      <td className="py-1.5 pr-2 text-right tabular-nums">{won(p.ins)}</td>
                      <td className="py-1.5 pr-2 text-right font-semibold tabular-nums">{won(p.net)}</td>
                      <td className={`py-1.5 text-right tabular-nums ${p.unpaid ? "text-[var(--warn)]" : ""}`}>{won(p.unpaid)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </Card>
        )}

        {month.holiday.length > 0 && (
          <Card title={`주휴수당 확인 ${month.holiday.length}건`} help={{ kind: "panel", id: "daily.holiday" }}>
            <ul className="space-y-1 text-sm">
              {month.holiday.map((h) => (
                <li key={`${h.workerId}-${h.week}`}>
                  <b>{h.name}</b> · {dayText(h.week)} 주 · 근무 {durText(h.minutes)} → 주휴 {h.hours}시간, 약 {won(h.amount)}원
                </li>
              ))}
            </ul>
          </Card>
        )}

        <Card title={`일용근로자 ${workers.length}명`} help={{ kind: "panel", id: "daily.workers" }}>
          {workers.length === 0 ? (
            <Empty>등록한 일용근로자가 없습니다.</Empty>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead className="text-left text-xs text-[var(--muted)]">
                  <tr>
                    <th className="py-1.5 pr-2">이름</th>
                    <th className="py-1.5 pr-2">임금</th>
                    <th className="py-1.5 pr-2">기본 시간</th>
                    <th className="py-1.5 pr-2">보조 공정</th>
                    <th className="py-1.5 pr-2">입사일</th>
                    <th className="py-1.5 text-right">일한 날(마지막)</th>
                  </tr>
                </thead>
                <tbody>
                  {workers.map((w) => (
                    <tr key={w.id} className={`border-t border-[var(--line)] ${w.active ? "" : "text-[var(--muted)]"}`}>
                      <td className="py-1.5 pr-2">
                        <Link href={`/staff/daily/${w.id}`}>{w.name}</Link>
                        {!w.active && <span className="ml-1 text-xs">(안 부름)</span>}
                      </td>
                      <td className="py-1.5 pr-2 whitespace-nowrap">
                        {DAILY_PAY_TYPES[w.payType]} {won(w.payAmount)}원
                      </td>
                      <td className="py-1.5 pr-2 whitespace-nowrap tabular-nums">
                        {w.workStart}~{w.workEnd}
                      </td>
                      <td className="py-1.5 pr-2">{helpText(w.helps)}</td>
                      <td className="py-1.5 pr-2 tabular-nums">{w.hiredOn || "—"}</td>
                      <td className="py-1.5 text-right tabular-nums">
                        {w.days}일{w.lastOn ? ` (${w.lastOn.slice(5)})` : ""}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Card>
      </div>
    </>
  );
}
