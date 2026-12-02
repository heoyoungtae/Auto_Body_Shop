// 거래명세서 인쇄 본문(대표 양식 거래명세서_202612.xlsx와 같은 칸·순서). 10대씩 한 장, 넘으면 다음 장(print-page)으로 잇는다.
import { TRADE_ROWS, tradePages, type TradeView } from "@/modules/money/trade-statement";

const num = (n: number) => n.toLocaleString("ko-KR");
const cell = "border border-black px-1 py-1 align-middle";
const head = `${cell} bg-neutral-100 text-center font-semibold`;

export function TradeSheet({ view }: { view: TradeView }) {
  const pages = tradePages(view.rows);
  return (
    <>
      {pages.map((rows, p) => {
        const start = p * TRADE_ROWS;
        const supply = rows.reduce((s, r) => s + r.supplyWon, 0);
        const vat = rows.reduce((s, r) => s + r.vatWon, 0);
        const last = p === pages.length - 1;
        return (
          <article key={p} className={`mx-auto mb-6 max-w-[200mm] bg-white p-5 text-[11px] leading-snug text-black print:mb-0 print:max-w-none print:p-0 ${p ? "print-page" : ""}`}>
            <h2 className="mb-5 border-2 border-black py-1.5 text-center text-[26px] font-bold tracking-[0.5em]">거래명세서</h2>
            <dl className="grid w-[90mm] grid-cols-[22mm_1fr] gap-y-1 text-[13px]">
              <dt className="font-semibold">업체명</dt>
              <dd className="border-b border-neutral-500">{view.head.from || " "}</dd>
              <dt className="font-semibold">청구일자</dt>
              <dd className="border-b border-neutral-500 tabular-nums">{view.head.date}</dd>
              <dt className="font-semibold">수신</dt>
              <dd className="border-b border-neutral-500">{view.head.to}</dd>
            </dl>
            <p className="mb-3 mt-4 text-[13px]">
              아래와 같은 내역으로 청구합니다.{pages.length > 1 && ` (${p + 1}/${pages.length}쪽)`}
            </p>
            <div className="mb-[-1px] flex justify-between border-[1.5px] border-black px-2 py-1.5 text-[13px] font-bold">
              <span>총 청구금액(VAT 포함)</span>
              <span className="tabular-nums">₩{num(supply + vat)}</span>
            </div>
            <table className="w-full table-fixed border-collapse border-[1.5px] border-black">
              <colgroup>
                <col className="w-[4%]" />
                <col className="w-[10%]" />
                <col className="w-[16%]" />
                <col className="w-[11%]" />
                <col className="w-[10%]" />
                <col className="w-[8.5%]" />
                <col className="w-[7.5%]" />
                <col className="w-[8.5%]" />
                <col className="w-[24.5%]" />
              </colgroup>
              <thead>
                <tr>
                  {["순번", "출고일자", "차종", "구분", "차량번호", "공급가액", "세액", "합계"].map((h) => (
                    <th key={h} className={head}>
                      {h}
                    </th>
                  ))}
                  <th className={head}>
                    정비 및 수리 작업내용
                    <br />
                    (자세히 기재)
                  </th>
                </tr>
              </thead>
              <tbody>
                {Array.from({ length: TRADE_ROWS }, (_, i) => {
                  const r = rows[i];
                  return (
                    <tr key={i} className="h-[9mm]">
                      <td className={`${cell} text-center`}>{start + i + 1}</td>
                      <td className={`${cell} whitespace-nowrap text-center tabular-nums`}>{r ? r.deliveredOn.replaceAll("-", ".") : ""}</td>
                      <td className={cell}>{r?.carName}</td>
                      <td className={`${cell} text-center`}>{r?.kind}</td>
                      <td className={`${cell} whitespace-nowrap text-center`}>{r?.plateNo}</td>
                      <td className={`${cell} text-right tabular-nums`}>{r ? num(r.supplyWon) : ""}</td>
                      <td className={`${cell} text-right tabular-nums`}>{r ? num(r.vatWon) : ""}</td>
                      <td className={`${cell} text-right tabular-nums`}>{r ? num(r.totalWon) : ""}</td>
                      <td className={cell}>
                        {r?.work.map((w, j) => (
                          <div key={j}>{w}</div>
                        ))}
                      </td>
                    </tr>
                  );
                })}
                <tr className="font-bold">
                  <td colSpan={5} className={`${head}`}>
                    합계
                  </td>
                  <td className={`${cell} bg-neutral-100 text-right tabular-nums`}>{num(supply)}</td>
                  <td className={`${cell} bg-neutral-100 text-right tabular-nums`}>{num(vat)}</td>
                  <td className={`${cell} bg-neutral-100 text-right tabular-nums`}>{num(supply + vat)}</td>
                  <td className={`${cell} bg-neutral-100`} />
                </tr>
                {last && pages.length > 1 && (
                  <tr className="font-bold">
                    <td colSpan={5} className={head}>
                      전체 {pages.length}쪽 합계 ({view.rows.length}대)
                    </td>
                    <td className={`${cell} bg-neutral-100 text-right tabular-nums`}>{num(view.supply)}</td>
                    <td className={`${cell} bg-neutral-100 text-right tabular-nums`}>{num(view.vat)}</td>
                    <td className={`${cell} bg-neutral-100 text-right tabular-nums`}>{num(view.total)}</td>
                    <td className={`${cell} bg-neutral-100`} />
                  </tr>
                )}
              </tbody>
            </table>
          </article>
        );
      })}
    </>
  );
}
