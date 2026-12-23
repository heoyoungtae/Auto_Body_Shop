// 일용근로자 근로계약서(근로기준법 제17조: 임금·근로시간·휴일·연차·근무 장소·업무를 서면으로 명시하고 준다).
// 등록 내용으로 채워 인쇄하고, 두 사람이 서명해 한 부를 근로자에게 준다. 종이 쪽 감싸개는 data-paper-page(인쇄 때 위 간격 0).
import { getDb } from "@/db/runtime";
import { loadShopInfo, shopAddressLine } from "@/modules/platform/shop";
import { loadPolicy } from "@/modules/platform/policy";
import { seoulDate } from "@/modules/platform/time";
import { canRegisterDaily, dailyWorkerDetail } from "@/modules/staff/daily";
import { DAILY_HELPS, DAILY_PAY_TYPES } from "@/modules/staff/daily-rules";
import { PrintButton } from "../../../../repairs/[id]/estimate/[eid]/print/print-button";
import { requireUser, userMessage } from "../../../../_lib/session";
import { ErrorBox, PageTitle } from "../../../../_ui";
import { DateField } from "../../../../_input";

const won = (n: number) => n.toLocaleString("ko-KR");
const ISO = /^\d{4}-\d{2}-\d{2}$/;

export default async function DailyContractPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ from?: string; to?: string }> }) {
  const { id } = await params;
  const sp = await searchParams;
  const user = await requireUser();
  const db = await getDb();
  let d;
  try {
    if (!canRegisterDaily(user)) throw new Error("근로계약서는 대표·회계 담당이 뽑습니다");
    d = await dailyWorkerDetail(db, user, id);
  } catch (e) {
    return (
      <>
        <PageTitle help="staff.dailyContract">일용근로자 근로계약서</PageTitle>
        <ErrorBox message={userMessage(e)} />
      </>
    );
  }
  const { w, stretch } = d;
  const today = seoulDate();
  const from = ISO.test(sp.from ?? "") ? sp.from! : (stretch?.from ?? today);
  const to = ISO.test(sp.to ?? "") ? sp.to! : (stretch?.to ?? from);
  const [shop, pol] = await Promise.all([loadShopInfo(db), loadPolicy(db)]);
  const otText = pol["pay.ot_hour_pay"] > 0 ? `연장근로 1시간에 ${won(pol["pay.ot_hour_pay"])}원` : "연장근로는 시간당 임금의 50%를 더해 지급(상시 5명 미만이면 가산 없음)";
  const row = (k: string, v: string) => (
    <tr>
      <th className="w-32 border border-black px-2 py-1.5 text-left align-top font-semibold">{k}</th>
      <td className="border border-black px-2 py-1.5">{v}</td>
    </tr>
  );
  return (
    <div>
      <div className="no-print mb-4">
        <PageTitle help="staff.dailyContract" crumbs={[{ label: "일용직", href: "/staff/daily" }, { label: w.name, href: `/staff/daily/${w.id}` }]} crumb="근로계약서" actions={<PrintButton />}>
          일용근로자 근로계약서
        </PageTitle>
        <form className="flex flex-wrap items-end gap-3">
          <DateField help="daily.from" name="from" defaultValue={from} quick={[]} />
          <DateField help="daily.to" name="to" defaultValue={to} quick={[]} />
          <button className="h-11 rounded-md border border-[var(--line)] px-4">기간 바꾸기</button>
        </form>
      </div>
      <div data-paper-page className="mx-auto max-w-[190mm] bg-white p-6 text-[13px] leading-relaxed text-black">
        <h1 className="mb-4 text-center text-xl font-bold tracking-widest">일용근로자 근로계약서</h1>
        <p className="mb-3">
          {shop.name || "(상호)"}(이하 &lsquo;사업주&rsquo;)와 {w.name}(이하 &lsquo;근로자&rsquo;)은 다음과 같이 근로계약을 맺는다.
        </p>
        <table className="w-full border-collapse">
          <tbody>
            {row("근로계약 기간", `${from} ~ ${to} (일 단위로 고용하며, 일한 날에 대해 임금을 지급한다)`)}
            {row("근무 장소", shop.name ? `${shop.name} 사업장(${shopAddressLine(shop)})` : "사업장")}
            {row("업무 내용", `${w.job}(${w.helps.map((h) => DAILY_HELPS[h as keyof typeof DAILY_HELPS] ?? h).join("·")} 보조)`)}
            {row("근로시간", `${w.workStart} ~ ${w.workEnd}${w.breakStart ? ` (휴게 ${w.breakStart} ~ ${w.breakEnd})` : ""}. 그날 일한 시각은 회사 기록으로 정한다`)}
            {row("근무일·휴일", "사업주가 필요한 날에 근로자와 합의해 정한다. 1주 소정근로일을 모두 나오고 주 15시간 이상이면 근로기준법에 따라 주휴일을 준다")}
            {row("임금", `${DAILY_PAY_TYPES[w.payType]} ${won(w.payAmount)}원${w.payType === "daily" ? "(정한 근로시간을 채우지 않으면 시간 비율로 지급)" : "(일한 시간 × 시급)"}. ${otText}`)}
            {row("지급 방법", w.bank ? `근로자 명의 계좌(${w.bank.bank})로 이체, 일한 날 또는 사업주가 정한 날에 지급` : "근로자에게 직접 또는 근로자 명의 계좌로 지급")}
            {row("공제", "소득세·지방소득세(일용근로소득), 고용보험료 등 법에 정한 것만 공제한다")}
            {row("연차유급휴가", "근로기준법에서 정하는 바에 따른다")}
            {row("사회보험", "고용보험·산재보험 적용. 국민연금·건강보험은 법정 요건(1개월 이상, 월 8일 이상 등)을 갖추면 가입한다")}
            {row("그 밖의 사항", "이 계약에 없는 사항은 근로기준법과 회사 취업규칙에 따른다. 사업주는 이 계약서를 근로자에게 한 부 준다(근로기준법 제17조)")}
          </tbody>
        </table>
        <p className="mt-6 text-center">{today.replace(/-/g, ". ")}.</p>
        <div className="mt-6 grid grid-cols-2 gap-6">
          <div>
            <p className="font-semibold">(사업주)</p>
            <p>상호: {shop.name}</p>
            <p>주소: {shopAddressLine(shop)}</p>
            <p>대표자: {shop.ceo} (서명)</p>
          </div>
          <div>
            <p className="font-semibold">(근로자)</p>
            <p>성명: {w.name}</p>
            <p>연락처: {w.phone}</p>
            <p>주소: {w.address}</p>
            <p>(서명)</p>
          </div>
        </div>
      </div>
    </div>
  );
}
