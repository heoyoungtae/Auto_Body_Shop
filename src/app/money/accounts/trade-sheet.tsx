// 거래명세서 인쇄 본문(테크베이 새 양식 2026-12 '헤이딜러_거래명세서'와 같은 칸·순서). 10대씩 한 장(A4 가로), 넘으면 다음 장(print-page)으로 잇는다.
// 칸: 순번·출고일자·차종·차량번호·공급가액·세액·합계·정비 및 수리 작업내용 + 항목별 금액(도색·판금·복원·범퍼 오버홀·탈부착·부분도색·부품(또는 기타)·합계)
import { sumAmounts, TRADE_COLS, TRADE_ROWS, tradePages, type TradeAmounts, type TradeView } from "@/modules/money/trade-statement";

const num = (n: number) => n.toLocaleString("ko-KR");
/** 항목별 금액은 0이면 비워 둔다(양식처럼 쓴 칸만 보이게) */
const amt = (n: number) => (n ? num(n) : "");
const cell = "border border-black px-1 py-1 align-middle";
const head = `${cell} bg-neutral-100 text-center font-semibold`;
const sumOf = (a: TradeAmounts) => Object.values(a).reduce((s, x) => s + x, 0);

function Amounts({ a, bold }: { a: TradeAmounts; bold?: boolean }) {
  const bg = bold ? "bg-neutral-100" : "";
  return (
    <>
      {TRADE_COLS.map((c) => (
        <td key={c.key} className={`${cell} ${bg} text-right tabular-nums`}>
          {amt(a[c.key])}
        </td>
      ))}
      <td className={`${cell} ${bg} text-right tabular-nums`}>{amt(sumOf(a))}</td>
    </>
  );
}

export function TradeSheet({ view }: { view: TradeView }) {
  const pages = tradePages(view.rows);
  return (
    <>
      {/* 칸이 많아 A4 가로로 뽑는다 */}
      <style>{"@media print { @page { size: A4 landscape; margin: 8mm; } }"}</style>
      {pages.map((rows, p) => {
        const start = p * TRADE_ROWS;
        const supply = rows.reduce((s, r) => s + r.supplyWon, 0);
        const vat = rows.reduce((s, r) => s + r.vatWon, 0);
        const last = p === pages.length - 1;
        return (
          <article key={p} className={`mx-auto mb-6 max-w-[287mm] overflow-x-auto bg-white p-5 text-[10px] leading-snug text-black print:mb-0 print:max-w-none print:overflow-visible print:p-0 ${p ? "print-page" : ""}`}>
            <div className="min-w-[250mm]">
              <h2 className="mb-4 border-2 border-black py-1.5 text-center text-[24px] font-bold tracking-[0.5em]">거래명세서</h2>
              <dl className="grid w-[90mm] grid-cols-[22mm_1fr] gap-y-1 text-[12px]">
                <dt className="font-semibold">업체명</dt>
                <dd className="border-b border-neutral-500">{view.head.from || " "}</dd>
                <dt className="font-semibold">청구일자</dt>
                <dd className="border-b border-neutral-500 tabular-nums">{view.head.date}</dd>
                <dt className="font-semibold">수신</dt>
                <dd className="border-b border-neutral-500">{view.head.to}</dd>
              </dl>
              <p className="mb-2 mt-3 text-[12px]">
                아래와 같은 내역으로 청구합니다.{pages.length > 1 && ` (${p + 1}/${pages.length}쪽)`}
              </p>
              <div className="mb-[-1px] flex w-[45%] justify-between border-[1.5px] border-black px-2 py-1.5 text-[12px] font-bold">
                <span>총 청구금액(VAT 포함)</span>
                <span className="tabular-nums">₩{num(supply + vat)}</span>
              </div>
              <table className="w-full table-fixed border-collapse border-[1.5px] border-black">
                <colgroup>
                  <col className="w-[3%]" />
                  <col className="w-[6.5%]" />
                  <col className="w-[8.5%]" />
                  <col className="w-[6.5%]" />
                  <col className="w-[6.5%]" />
                  <col className="w-[5.5%]" />
                  <col className="w-[6.5%]" />
                  <col className="w-[18%]" />
                  {TRADE_COLS.map((c) => (
                    <col key={c.key} className="w-[4.9%]" />
                  ))}
                  <col className="w-[4.7%]" />
                </colgroup>
                <thead>
                  <tr>
                    {["순번", "출고일자", "차종", "차량번호", "공급가액", "세액", "합계"].map((h) => (
                      <th key={h} className={head}>
                        {h}
                      </th>
                    ))}
                    <th className={head}>
                      정비 및 수리 작업내용
                      <br />
                      (자세히 기재)
                    </th>
                    {TRADE_COLS.map((c) => (
                      <th key={c.key} className={`${head} whitespace-pre-line text-[9px] leading-tight`}>
                        {c.label}
                      </th>
                    ))}
                    <th className={head}>합계</th>
                  </tr>
                </thead>
                <tbody>
                  {Array.from({ length: TRADE_ROWS }, (_, i) => {
                    const r = rows[i];
                    return (
                      <tr key={i} className="h-[8mm]">
                        <td className={`${cell} text-center`}>{start + i + 1}</td>
                        <td className={`${cell} whitespace-nowrap text-center tabular-nums`}>{r ? r.deliveredOn.replaceAll("-", ".") : ""}</td>
                        <td className={cell}>{r?.carName}</td>
                        <td className={`${cell} whitespace-nowrap text-center`}>{r?.plateNo}</td>
                        <td className={`${cell} text-right tabular-nums`}>{r ? num(r.supplyWon) : ""}</td>
                        <td className={`${cell} text-right tabular-nums`}>{r ? num(r.vatWon) : ""}</td>
                        <td className={`${cell} text-right tabular-nums`}>{r ? num(r.totalWon) : ""}</td>
                        <td className={cell}>
                          {r?.work.map((w, j) => (
                            <div key={j}>{w}</div>
                          ))}
                        </td>
                        {r ? (
                          <Amounts a={r.amounts} />
                        ) : (
                          Array.from({ length: TRADE_COLS.length + 1 }, (_, j) => <td key={j} className={cell} />)
                        )}
                      </tr>
                    );
                  })}
                  <tr className="font-bold">
                    <td colSpan={4} className={head}>
                      합계
                    </td>
                    <td className={`${cell} bg-neutral-100 text-right tabular-nums`}>{num(supply)}</td>
                    <td className={`${cell} bg-neutral-100 text-right tabular-nums`}>{num(vat)}</td>
                    <td className={`${cell} bg-neutral-100 text-right tabular-nums`}>{num(supply + vat)}</td>
                    <td className={`${cell} bg-neutral-100`} />
                    <Amounts a={sumAmounts(rows)} bold />
                  </tr>
                  {last && pages.length > 1 && (
                    <tr className="font-bold">
                      <td colSpan={4} className={head}>
                        전체 {pages.length}쪽 합계 ({view.rows.length}대)
                      </td>
                      <td className={`${cell} bg-neutral-100 text-right tabular-nums`}>{num(view.supply)}</td>
                      <td className={`${cell} bg-neutral-100 text-right tabular-nums`}>{num(view.vat)}</td>
                      <td className={`${cell} bg-neutral-100 text-right tabular-nums`}>{num(view.total)}</td>
                      <td className={`${cell} bg-neutral-100`} />
                      <Amounts a={view.amounts} bold />
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </article>
        );
      })}
    </>
  );
}
