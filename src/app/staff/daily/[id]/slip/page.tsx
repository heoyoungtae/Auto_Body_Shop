// 일용근로자 임금명세서(근로기준법 제48조 제2항, 시행령 제27조의2): 성명·생년월일, 지급일, 임금 총액,
// 항목별 금액(기본·연장), 항목별 계산 방법(일한 시간·연장 시간), 공제 항목별 금액과 총액. 일당을 줄 때마다(또는 그달 묶어) 준다.
import { getDb } from "@/db/runtime";
import { loadShopInfo } from "@/modules/platform/shop";
import { seoulDate } from "@/modules/platform/time";
import { canDailyPay, dailyWorkerDetail } from "@/modules/staff/daily";
import { DAILY_PAY_TYPES } from "@/modules/staff/daily-rules";
import { PrintButton } from "../../../../repairs/[id]/estimate/[eid]/print/print-button";
import { requireUser, userMessage } from "../../../../_lib/session";
import { ErrorBox, PageTitle } from "../../../../_ui";

const won = (n: number) => n.toLocaleString("ko-KR");
const hm = (m: number) => `${Math.floor(m / 60)}시간${m % 60 ? ` ${m % 60}분` : ""}`;
/** 가린 주민번호(900101-1******)에서 생년월일 */
const birthOf = (masked: string) => {
  const x = /^(\d{2})(\d{2})(\d{2})-(\d)/.exec(masked);
  if (!x) return "";
  const c = Number(x[4]);
  const yy = c === 1 || c === 2 || c === 5 || c === 6 ? "19" : c === 9 || c === 0 ? "18" : "20";
  return `${yy}${x[1]}-${x[2]}-${x[3]}`;
};

export default async function DailySlipPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ ym?: string; d?: string }> }) {
  const { id } = await params;
  const sp = await searchParams;
  const user = await requireUser();
  const db = await getDb();
  let d;
  try {
    if (!canDailyPay(user)) throw new Error("임금명세서는 대표·회계 담당이 뽑습니다");
    d = await dailyWorkerDetail(db, user, id);
  } catch (e) {
    return (
      <>
        <PageTitle help="staff.dailySlip">일용근로자 임금명세서</PageTitle>
        <ErrorBox message={userMessage(e)} />
      </>
    );
  }
  const { w } = d;
  const ym = /^\d{4}-\d{2}$/.test(sp.ym ?? "") ? sp.ym! : seoulDate().slice(0, 7);
  const one = /^\d{4}-\d{2}-\d{2}$/.test(sp.d ?? "") ? sp.d! : null;
  const rows = d.works.filter((r) => (one ? r.workDate === one : r.workDate.startsWith(ym))).sort((a, b) => a.workDate.localeCompare(b.workDate));
  const shop = await loadShopInfo(db);
  const sum = (f: (r: (typeof rows)[number]) => number) => rows.reduce((t, r) => t + f(r), 0);
  const base = sum((r) => r.basePay);
  const ot = sum((r) => r.otPay);
  const gross = sum((r) => r.gross);
  const ins = sum((r) => (r.insByCompany ? 0 : r.insEmployment));
  const insCo = sum((r) => (r.insByCompany ? r.insEmployment : 0));
  const tax = sum((r) => r.incomeTax);
  const local = sum((r) => r.localTax);
  const ded = ins + tax + local;
  const paidDays = [...new Set(rows.map((r) => (r.paidAt ? seoulDate(r.paidAt) : null)).filter((x): x is string => !!x))];
  const th = "border border-black px-2 py-1 text-left font-semibold";
  const td = "border border-black px-2 py-1";
  const num = "border border-black px-2 py-1 text-right tabular-nums";
  return (
    <div>
      <div className="no-print mb-4">
        <PageTitle help="staff.dailySlip" crumbs={[{ label: "일용직", href: "/staff/daily" }, { label: w.name, href: `/staff/daily/${w.id}` }]} crumb="임금명세서" actions={<PrintButton />}>
          일용근로자 임금명세서 {one ?? ym}
        </PageTitle>
        {rows.some((r) => !r.paidAt) && <p className="rounded-md border border-[var(--warn)] bg-[var(--warn-soft)] px-3 py-2 text-sm">아직 지급 기록이 없는 날이 있습니다. 일당을 준 뒤 일용직 화면에서 지급 표시를 하면 지급일이 찍힙니다.</p>}
      </div>
      <div data-paper-page className="mx-auto max-w-[190mm] bg-white p-6 text-[13px] leading-relaxed text-black">
        <h1 className="mb-4 text-center text-xl font-bold tracking-widest">임 금 명 세 서</h1>
        <table className="mb-3 w-full border-collapse">
          <tbody>
            <tr>
              <th className={th}>성명</th>
              <td className={td}>{w.name}</td>
              <th className={th}>생년월일</th>
              <td className={td}>{birthOf(w.rrnMasked)}</td>
            </tr>
            <tr>
              <th className={th}>지급일</th>
              <td className={td}>{paidDays.length ? paidDays.join(", ") : "지급 전"}</td>
              <th className={th}>임금 형태</th>
              <td className={td}>
                {DAILY_PAY_TYPES[w.payType]} {won(w.payAmount)}원
              </td>
            </tr>
          </tbody>
        </table>
        <p className="mb-1 font-semibold">일한 날과 계산 방법</p>
        <table className="mb-3 w-full border-collapse">
          <thead>
            <tr>
              <th className={th}>날짜</th>
              <th className={th}>근무</th>
              <th className={th}>일한 시간(휴게 뺌)</th>
              <th className={th}>연장 시간</th>
              <th className={th}>기본 임금</th>
              <th className={th}>연장 수당</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.id}>
                <td className={td}>{r.workDate}</td>
                <td className={td}>
                  {r.workStart}~{r.workEnd}
                </td>
                <td className={num}>{hm(r.minutes)}</td>
                <td className={num}>{r.otMinutes ? hm(r.otMinutes) : "-"}</td>
                <td className={num}>{won(r.basePay)}</td>
                <td className={num}>{r.otPay ? won(r.otPay) : "-"}</td>
              </tr>
            ))}
          </tbody>
        </table>
        <table className="mb-3 w-full border-collapse">
          <tbody>
            <tr>
              <th className={th}>지급 항목</th>
              <th className={th}>금액</th>
              <th className={th}>공제 항목</th>
              <th className={th}>금액</th>
            </tr>
            <tr>
              <td className={td}>기본 임금({rows.length}일)</td>
              <td className={num}>{won(base)}</td>
              <td className={td}>고용보험(근로자 몫)</td>
              <td className={num}>{won(ins)}</td>
            </tr>
            <tr>
              <td className={td}>연장 수당</td>
              <td className={num}>{won(ot)}</td>
              <td className={td}>소득세</td>
              <td className={num}>{won(tax)}</td>
            </tr>
            <tr>
              <td className={td} />
              <td className={td} />
              <td className={td}>지방소득세</td>
              <td className={num}>{won(local)}</td>
            </tr>
            <tr className="font-semibold">
              <td className={td}>임금 총액</td>
              <td className={num}>{won(gross)}</td>
              <td className={td}>공제 합계</td>
              <td className={num}>{won(ded)}</td>
            </tr>
            <tr className="font-bold">
              <td className={td} colSpan={2} />
              <td className={td}>실지급액</td>
              <td className={num}>{won(gross - ded)}</td>
            </tr>
          </tbody>
        </table>
        <p className="text-xs">
          계산 방법: {w.payType === "daily" ? `일당 ${won(w.payAmount)}원(정한 근로시간을 채우지 않은 날은 시간 비율)` : `시급 ${won(w.payAmount)}원 × 일한 시간`}. 연장 수당 = 정한 근로시간을 넘은 시간 × 연장 시간당 금액. 소득세 = (하루 임금 − 15만 원) × 6% × 45%(1,000원 미만이면 떼지 않음), 지방소득세 = 소득세의 10%.
          {insCo > 0 && ` 고용보험 근로자 몫 ${won(insCo)}원은 회사가 냈습니다(근로소득에 포함해 세금 계산).`}
        </p>
        <p className="mt-6 text-right">{shop.name} 대표 {shop.ceo}</p>
      </div>
    </div>
  );
}
