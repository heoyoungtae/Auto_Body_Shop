// 재직증명서 한 장(인쇄 화면과 결재 문서 미리보기가 같이 쓴다). 승인 전에는 직인 자리에 '승인 전 견본'.
import type { ShopInfo } from "@/modules/platform/shop";
import { shopAddressLine } from "@/modules/platform/shop";
import type { ProfileView } from "@/modules/staff/service";
import { SignMark } from "../repairs/sign-mark";

const cell = "border border-black px-2 py-2";
const head = `${cell} w-28 bg-neutral-100 text-center font-medium`;
export const koDate = (iso: string) => {
  const [y, m, d] = iso.split("-");
  return `${y}년 ${Number(m)}월 ${Number(d)}일`;
};

export function CertSheet({ docNo, name, p, shop, purpose, submitTo, issuedOn, draft }: { docNo: string; name: string; p: ProfileView | null; shop: ShopInfo; purpose: string; submitTo?: string; issuedOn: string; draft?: boolean }) {
  return (
    <article className="relative mx-auto max-w-[180mm] bg-white p-6 text-[13px] leading-relaxed text-black print:max-w-none print:p-0">
      <p className="text-[11px]">발급 번호 {docNo}</p>
      <h1 className="my-8 text-center text-3xl font-bold tracking-[0.6em]">재직증명서</h1>
      <table className="w-full border-collapse">
        <tbody>
          <tr>
            <td className={head} rowSpan={2}>
              인적 사항
            </td>
            <td className={head}>성명</td>
            <td className={cell}>{name}</td>
            <td className={head}>생년월일</td>
            <td className={`${cell} whitespace-nowrap`}>{p?.birth ? koDate(p.birth) : ""}</td>
          </tr>
          <tr>
            <td className={head}>주소</td>
            <td className={cell} colSpan={3}>
              {p?.address ? `${p.address}${p.addressDetail ? `, ${p.addressDetail}` : ""}` : ""}
            </td>
          </tr>
          <tr>
            <td className={head} rowSpan={3}>
              재직 사항
            </td>
            <td className={head}>회사명</td>
            <td className={cell}>{shop.name}</td>
            <td className={head}>사업자등록번호</td>
            <td className={cell}>{shop.bizNo}</td>
          </tr>
          <tr>
            <td className={head}>종사 업무</td>
            <td className={cell} colSpan={3}>
              {p?.job}
            </td>
          </tr>
          <tr>
            <td className={head}>재직 기간</td>
            <td className={cell} colSpan={3}>
              {p?.hiredOn ? `${koDate(p.hiredOn)} ~ 현재(${koDate(issuedOn)} 기준)` : ""}
            </td>
          </tr>
          <tr>
            <td className={head}>용도</td>
            <td className={cell} colSpan={4}>
              {purpose}
              {submitTo && ` (제출처: ${submitTo})`}
            </td>
          </tr>
        </tbody>
      </table>
      <p className="my-12 text-center text-base">위 사람은 현재 당사에 재직하고 있음을 증명합니다.</p>
      <p className="text-center text-base">{koDate(issuedOn)}</p>
      <div className="mt-12 space-y-1 text-right text-base">
        <p>주소: {shopAddressLine(shop)}</p>
        <p>상호: {shop.name}</p>
        <p>
          대표자: {shop.ceo}{" "}
          {draft ? <span className="ml-1 inline-block rotate-[-8deg] rounded border-2 border-red-500 px-1.5 text-sm font-bold text-red-500">승인 전 견본</span> : <SignMark path={shop.sealPath} kind="seal" />}
        </p>
      </div>
    </article>
  );
}
