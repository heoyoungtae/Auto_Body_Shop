import Link from "@/app/_link";
import { getDb } from "@/db/runtime";
import { seoulDate } from "@/modules/platform/time";
import { canDailyPay, dailyReport } from "@/modules/staff/daily";
import { requireUser, userMessage } from "../../../_lib/session";
import { buttonClass, Card, Empty, ErrorBox, PageTitle } from "../../../_ui";

const won = (n: number) => n.toLocaleString("ko-KR");
const prevYm = (ym: string) => {
  const [y, m] = ym.split("-").map(Number);
  return m === 1 ? `${y - 1}-12` : `${y}-${String(m - 1).padStart(2, "0")}`;
};
const nextYm = (ym: string) => {
  const [y, m] = ym.split("-").map(Number);
  return m === 12 ? `${y + 1}-01` : `${y}-${String(m + 1).padStart(2, "0")}`;
};

/** 일용직 신고 자료: 근로내용확인신고(고용·산재)·일용근로소득 지급명세서에 옮겨 적을 값 */
export default async function DailyReportPage({ searchParams }: { searchParams: Promise<{ ym?: string }> }) {
  const sp = await searchParams;
  const user = await requireUser();
  const ym = /^\d{4}-\d{2}$/.test(sp.ym ?? "") ? sp.ym! : prevYm(seoulDate().slice(0, 7));
  let rows: Awaited<ReturnType<typeof dailyReport>>;
  try {
    if (!canDailyPay(user)) throw new Error("신고 자료는 대표·회계 담당이 봅니다");
    rows = await dailyReport(await getDb(), user, ym);
  } catch (e) {
    return (
      <>
        <PageTitle help="staff.dailyReport">일용직 신고 자료</PageTitle>
        <ErrorBox message={userMessage(e)} />
      </>
    );
  }
  const nextM = nextYm(ym);
  const sum = (f: (r: (typeof rows)[number]) => number) => rows.reduce((t, r) => t + f(r), 0);
  return (
    <>
      <PageTitle
        help="staff.dailyReport"
        crumbs={[{ label: "일용직", href: `/staff/daily?ym=${ym}` }]}
        crumb={`${ym} 신고 자료`}
        sub={`${ym} 근무분: 원천세 ${nextM}-10까지, 근로내용확인신고 ${nextM}-15까지(국세청 칸까지 채우면 지급명세서 따로 안 냄)`}
        actions={
          <div className="flex gap-2">
            <Link href={`/staff/daily/report?ym=${prevYm(ym)}`} className={buttonClass("secondary")} aria-label="앞 달">
              ‹
            </Link>
            <Link href={`/staff/daily/report?ym=${nextYm(ym)}`} className={buttonClass("secondary")} aria-label="다음 달">
              ›
            </Link>
            {rows.length > 0 && (
              <a href={`/staff/daily/report/csv?ym=${ym}`} className={buttonClass()}>
                CSV 내려받기
              </a>
            )}
          </div>
        }
      >
        일용직 신고 자료 {ym}
      </PageTitle>
      <div className="mt-4">
        <Card title={`근로자 ${rows.length}명`} help={{ kind: "panel", id: "daily.report" }}>
          {rows.length === 0 ? (
            <Empty>이 달 일용직 근무가 없습니다.</Empty>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead className="text-left text-xs text-[var(--muted)]">
                  <tr>
                    <th className="py-1.5 pr-2">성명</th>
                    <th className="py-1.5 pr-2">주민등록번호</th>
                    <th className="py-1.5 pr-2">직종 부호</th>
                    <th className="py-1.5 pr-2">근로일(일)</th>
                    <th className="py-1.5 pr-2 text-right">근로일수</th>
                    <th className="py-1.5 pr-2 text-right">일평균 근로시간</th>
                    <th className="py-1.5 pr-2 text-right">보수총액</th>
                    <th className="py-1.5 pr-2 text-right">임금총액</th>
                    <th className="py-1.5 pr-2 text-right">국세청 지급액(과세)</th>
                    <th className="py-1.5 pr-2 text-right">비과세</th>
                    <th className="py-1.5 pr-2 text-right">소득세</th>
                    <th className="py-1.5 text-right">지방소득세</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((r) => (
                    <tr key={r.name + r.rrn} className="border-t border-[var(--line)]">
                      <td className="py-1.5 pr-2">{r.name}</td>
                      <td className="py-1.5 pr-2 tabular-nums">{r.rrn}</td>
                      <td className="py-1.5 pr-2">{r.jobCode || "—"}</td>
                      <td className="py-1.5 pr-2">{r.dates.join(", ")}</td>
                      <td className="py-1.5 pr-2 text-right tabular-nums">{r.days}</td>
                      <td className="py-1.5 pr-2 text-right tabular-nums">{r.avgHours}</td>
                      <td className="py-1.5 pr-2 text-right tabular-nums">{won(r.insPay)}</td>
                      <td className="py-1.5 pr-2 text-right tabular-nums">{won(r.wage)}</td>
                      <td className="py-1.5 pr-2 text-right tabular-nums">{won(r.taxable)}</td>
                      <td className="py-1.5 pr-2 text-right tabular-nums">{won(r.taxfree)}</td>
                      <td className="py-1.5 pr-2 text-right tabular-nums">{won(r.incomeTax)}</td>
                      <td className="py-1.5 text-right tabular-nums">{won(r.localTax)}</td>
                    </tr>
                  ))}
                  <tr className="border-t-2 border-[var(--line)] font-semibold">
                    <td className="py-1.5 pr-2" colSpan={4}>
                      합계(원천세 신고: 일용근로 A03)
                    </td>
                    <td className="py-1.5 pr-2 text-right tabular-nums">{sum((r) => r.days)}</td>
                    <td />
                    <td className="py-1.5 pr-2 text-right tabular-nums">{won(sum((r) => r.insPay))}</td>
                    <td className="py-1.5 pr-2 text-right tabular-nums">{won(sum((r) => r.wage))}</td>
                    <td className="py-1.5 pr-2 text-right tabular-nums">{won(sum((r) => r.taxable))}</td>
                    <td className="py-1.5 pr-2 text-right tabular-nums">0</td>
                    <td className="py-1.5 pr-2 text-right tabular-nums">{won(sum((r) => r.incomeTax))}</td>
                    <td className="py-1.5 text-right tabular-nums">{won(sum((r) => r.localTax))}</td>
                  </tr>
                </tbody>
              </table>
            </div>
          )}
        </Card>
      </div>
    </>
  );
}
