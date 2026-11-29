// 임금명세서 한 장(화면·인쇄·PDF 같이 씀). 근로기준법 제48조 2항·시행령 제27조의2 기재 사항을 모두 담는다
import type { ShopInfo } from "@/modules/platform/shop";
import type { SlipData } from "@/modules/staff/payroll-rules";
import { SlipLines } from "./_lines";

export type SlipPerson = { birth: string; job: string; hiredOn: string };

export function SlipSheet({
  ym,
  payDate,
  paid,
  shop,
  d,
  person,
  limits,
}: {
  ym: string;
  payDate: string;
  paid: boolean;
  shop: ShopInfo;
  d: SlipData;
  person?: SlipPerson;
  limits?: Record<string, number>;
}) {
  const [y, m] = ym.split("-");
  const cell = "border border-[var(--line)] px-2 py-1";
  const th = `${cell} w-24 bg-[var(--surface-2)] text-left text-xs font-medium text-[var(--muted)] print:bg-transparent`;
  return (
    <article className="slip-sheet grid gap-3 text-sm print:text-[11px] print:leading-snug">
      <header className="text-center">
        <h2 className="text-lg font-bold tracking-widest print:text-xl">임금명세서</h2>
        <p className="text-xs text-[var(--muted)]">
          {y}년 {Number(m)}월분
          {!paid && <b className="ml-2 text-[var(--warn)]">지급 전(확정 아님)</b>}
        </p>
      </header>
      <table className="w-full border-collapse text-sm print:text-[11px]" data-keep-table>
        <tbody>
          <tr>
            <th className={th}>사업장</th>
            <td className={cell}>{shop.name || "—"}</td>
            <th className={th}>사업자등록번호</th>
            <td className={cell}>{shop.bizNo || "—"}</td>
          </tr>
          <tr>
            <th className={th}>성명</th>
            <td className={cell}>{d.name}</td>
            <th className={th}>생년월일</th>
            <td className={cell}>{person?.birth || <span className="text-[var(--muted)]">명부에 없음</span>}</td>
          </tr>
          <tr>
            <th className={th}>직무</th>
            <td className={cell}>{person?.job || "—"}</td>
            <th className={th}>임금 지급일</th>
            <td className={cell}>{payDate}</td>
          </tr>
        </tbody>
      </table>
      <SlipLines d={d} limits={limits} />
      <p className="text-xs text-[var(--muted)]">
        통상시급 {d.hourly.toLocaleString("ko-KR")}원(월 소정근로 {d.monthHours}시간 기준) · 4대 보험은 과세 급여{" "}
        {d.insBase.toLocaleString("ko-KR")}원 기준
        {d.taxfree ? ` · 비과세 합계 ${d.taxfree.toLocaleString("ko-KR")}원` : ""}
      </p>
      <footer className="hidden text-right text-xs print:block">
        {shop.name || "사업장"} {shop.ceo ? `대표 ${shop.ceo}` : ""} · 근로기준법 제48조 제2항에 따라 교부합니다.
      </footer>
    </article>
  );
}
