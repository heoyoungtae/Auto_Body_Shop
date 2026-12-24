// 퇴직소득 원천징수영수증(소득세법 제146조제3항, 시행규칙 별지 제24호서식(2)의 칸 차례). 퇴직금 어림으로 계산한 값이다.
// 주민등록번호·주소는 앱이 갖고 있지 않아 비워 두고 손으로 적는다.
import { getDb } from "@/db/runtime";
import { loadShopInfo, shopAddressLine } from "@/modules/platform/shop";
import { getExit, retirePaidOn } from "@/modules/staff/exit";
import { PrintButton } from "../../../../repairs/[id]/estimate/[eid]/print/print-button";
import { requireUser, userMessage } from "../../../../_lib/session";
import { ErrorBox, PageTitle } from "../../../../_ui";

const won = (n: number) => n.toLocaleString("ko-KR");
const REASON: Record<string, string> = { retire: "정년퇴직", resign: "자발적 퇴직" };
const REASONS = ["정년퇴직", "정리해고", "자발적 퇴직", "임원퇴직", "중간정산", "기타"];

export default async function ExitReceiptPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const user = await requireUser();
  const db = await getDb();
  let data: Awaited<ReturnType<typeof getExit>>;
  try {
    data = await getExit(db, user, id);
    if (!data.tax) throw new Error("퇴직금 어림이 없어 영수증을 만들 수 없습니다(근속 1년 미만이거나 임금명세서가 없음)");
  } catch (e) {
    return (
      <>
        <PageTitle help="exit.receipt">퇴직소득 원천징수영수증</PageTitle>
        <ErrorBox message={userMessage(e)} />
      </>
    );
  }
  const { x, name, hiredOn, tax: t } = data;
  const tax = t!;
  const shop = await loadShopInfo(db);
  const paidOn = x.items.settle?.done ? retirePaidOn(x) : "";
  const reason = REASON[x.reason] ?? "기타";
  const th = "border border-black px-2 py-1 text-left font-semibold";
  const td = "border border-black px-2 py-1";
  const num = "border border-black px-2 py-1 text-right tabular-nums";
  const box = (on: boolean) => (on ? "[V]" : "[ ]");
  return (
    <div>
      <div className="no-print mb-4">
        <PageTitle help="exit.receipt" crumbs={[{ label: "퇴직", href: "/staff/exit" }, { label: name, href: `/staff/exit/${x.id}` }]} crumb="원천징수영수증" actions={<PrintButton />}>
          퇴직소득 원천징수영수증 · {name}
        </PageTitle>
        {!paidOn && <p className="rounded-md border border-[var(--warn)] bg-[var(--warn-soft)] px-3 py-2 text-sm">아직 정산 확인 전이라 지급일이 비어 있습니다. 퇴직 점검표에서 &lsquo;임금·퇴직금 정산&rsquo;을 확인하면 그날이 찍힙니다.</p>}
      </div>
      <div data-paper-page className="mx-auto max-w-[190mm] bg-white p-6 text-[12px] leading-relaxed text-black">
        <p className="text-[10px]">[별지 제24호서식(2)의 내용]</p>
        <h1 className="mb-1 text-center text-lg font-bold tracking-widest">퇴직소득원천징수영수증</h1>
        <p className="mb-3 text-center">([V] 소득자 보관용 [ ] 발행자 보관용)</p>
        <table className="mb-2 w-full border-collapse">
          <tbody>
            <tr>
              <th className={th} rowSpan={3}>징수의무자</th>
              <th className={th}>사업자등록번호</th>
              <td className={td}>{shop.bizNo}</td>
              <th className={th}>상호</th>
              <td className={td}>{shop.name}</td>
            </tr>
            <tr>
              <th className={th}>대표자</th>
              <td className={td}>{shop.ceo}</td>
              <th className={th}>소재지</th>
              <td className={td}>{shopAddressLine(shop)}</td>
            </tr>
            <tr>
              <td className={td} colSpan={4}>
                거주구분 거주자 · 징수의무자 구분 사업장
              </td>
            </tr>
            <tr>
              <th className={th} rowSpan={2}>소득자</th>
              <th className={th}>성명</th>
              <td className={td}>{name}</td>
              <th className={th}>주민등록번호</th>
              <td className={`${td} h-7`}></td>
            </tr>
            <tr>
              <th className={th}>주소</th>
              <td className={`${td} h-7`} colSpan={3}></td>
            </tr>
            <tr>
              <th className={th}>퇴직사유</th>
              <td className={td} colSpan={4}>
                {REASONS.map((r) => `${box(r === reason)} ${r}`).join("  ")}
              </td>
            </tr>
          </tbody>
        </table>
        <table className="mb-2 w-full border-collapse">
          <tbody>
            <tr>
              <th className={th}>퇴직급여</th>
              <td className={num}>{won(tax.amount)}</td>
              <th className={th}>비과세 퇴직급여</th>
              <td className={num}>0</td>
              <th className={th}>과세대상 퇴직급여</th>
              <td className={num}>{won(tax.amount)}</td>
            </tr>
            <tr>
              <th className={th}>입사일</th>
              <td className={td}>{hiredOn}</td>
              <th className={th}>퇴사일</th>
              <td className={td}>{x.leftOn}</td>
              <th className={th}>지급일</th>
              <td className={td}>{paidOn}</td>
            </tr>
            <tr>
              <th className={th}>근속월수</th>
              <td className={num}>{tax.months}</td>
              <th className={th}>근속연수</th>
              <td className={num}>{tax.years}</td>
              <th className={th}>과세이연</th>
              <td className={td}>{tax.irp ? "[V] 해당" : "[V] 미해당"}</td>
            </tr>
          </tbody>
        </table>
        <table className="mb-2 w-full border-collapse">
          <thead>
            <tr>
              <th className={th}>과세표준·세액 계산</th>
              <th className={`${th} w-40 text-right`}>금액</th>
            </tr>
          </thead>
          <tbody>
            {(
              [
                ["퇴직소득", tax.amount],
                ["근속연수공제", tax.serviceDeduct],
                ["환산급여 [(퇴직소득 − 근속연수공제) × 12배 ÷ 근속연수]", tax.converted],
                ["환산급여별공제", tax.convertedDeduct],
                ["퇴직소득과세표준 (환산급여 − 환산급여별공제)", tax.base],
                ["환산산출세액 (과세표준 × 세율)", tax.convertedTax],
                ["퇴직소득 산출세액 (환산산출세액 × 근속연수 ÷ 12배)", tax.tax],
                ["신고대상세액", tax.tax],
                ...(tax.irp ? ([["이연퇴직소득세", tax.tax]] as [string, number][]) : []),
              ] as [string, number][]
            ).map(([k, v]) => (
              <tr key={k}>
                <td className={td}>{k}</td>
                <td className={num}>{won(v)}</td>
              </tr>
            ))}
          </tbody>
        </table>
        <table className="mb-3 w-full border-collapse">
          <thead>
            <tr>
              <th className={th}>납부명세</th>
              <th className={`${th} text-right`}>소득세</th>
              <th className={`${th} text-right`}>지방소득세</th>
              <th className={`${th} text-right`}>계</th>
            </tr>
          </thead>
          <tbody>
            <tr>
              <td className={td}>차감원천징수세액</td>
              <td className={num}>{won(tax.withheld)}</td>
              <td className={num}>{won(tax.withheldLocal)}</td>
              <td className={num}>{won(tax.withheld + tax.withheldLocal)}</td>
            </tr>
            <tr>
              <td className={td}>실지급액</td>
              <td className={num} colSpan={3}>
                {won(tax.net)}
              </td>
            </tr>
          </tbody>
        </table>
        {tax.irp && <p className="mb-2">연금계좌로 이체(입금)하여 원천징수하지 않음.</p>}
        <p className="mt-4 text-center">위의 원천징수세액(퇴직소득)을 정히 영수(지급)합니다.</p>
        <p className="mt-2 text-center">{paidOn ? paidOn.replace(/-/g, ". ") : "      년      월      일"}</p>
        <p className="mt-2 text-right">징수(보고)의무자 {shop.name} {shop.ceo} (서명 또는 인)</p>
      </div>
    </div>
  );
}
