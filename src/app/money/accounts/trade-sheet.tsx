// 거래명세서 인쇄 본문(테크베이 새 양식 2026-12 '헤이딜러_거래명세서'와 같은 칸·순서). 견적서·정비명세서 인쇄와 같은 모양(검은 선·회색 머리 칸·11px).
// 10대씩 한 장(A4 가로), 넘으면 다음 장(print-page)으로 잇는다.
// 칸: 순번·출고일자·차종·차량번호·공급가액·세액·합계·정비 및 수리 작업내용 + 항목별 금액(도색·판금·복원·범퍼 오버홀·탈부착·부분도색·부품(또는 기타)·합계)
import { sumAmounts, TRADE_COLS, TRADE_ROWS, tradePages, type TradeAmounts, type TradeView } from "@/modules/money/trade-statement";

const num = (n: number) => n.toLocaleString("ko-KR");
/** 항목별 금액은 0이면 비워 둔다(쓴 칸만 보이게) */
const amt = (n: number) => (n ? num(n) : "");
const cell = "border border-black px-1.5 py-1";
const head = `${cell} bg-neutral-100 text-center font-medium`;
const money = `${cell} whitespace-nowrap px-1 text-right tabular-nums`;
const sumOf = (a: TradeAmounts) => Object.values(a).reduce((s, x) => s + x, 0);

function Amounts({ a, total }: { a: TradeAmounts; total?: boolean }) {
  const bg = total ? "bg-neutral-100 font-semibold" : "";
  return (
    <>
      {TRADE_COLS.map((c) => (
        <td key={c.key} className={`${money} ${bg}`}>
          {amt(a[c.key])}
        </td>
      ))}
      <td className={`${money} ${total ? "bg-neutral-100" : ""} font-semibold`}>{amt(sumOf(a))}</td>
    </>
  );
}

function TotalRow({ label, supply, vat, a }: { label: string; supply: number; vat: number; a: TradeAmounts }) {
  return (
    <tr>
      <td colSpan={4} className={`${head} font-semibold tracking-[0.3em]`}>
        {label}
      </td>
      <td className={`${money} bg-neutral-100 font-semibold`}>{num(supply)}</td>
      <td className={`${money} bg-neutral-100 font-semibold`}>{num(vat)}</td>
      <td className={`${money} bg-neutral-100 font-semibold`}>{num(supply + vat)}</td>
      <td className={`${cell} bg-neutral-100`} />
      <Amounts a={a} total />
    </tr>
  );
}

export function TradeSheet({ view }: { view: TradeView }) {
  const pages = tradePages(view.rows);
  return (
    <>
      {/* 칸이 많아 A4 가로로 뽑는다 */}
      <style>{"@media print { @page { size: A4 landscape; margin: 10mm; } }"}</style>
      {pages.map((rows, p) => {
        const start = p * TRADE_ROWS;
        const supply = rows.reduce((s, r) => s + r.supplyWon, 0);
        const vat = rows.reduce((s, r) => s + r.vatWon, 0);
        const last = p === pages.length - 1;
        return (
          <div key={p} className={`overflow-x-auto print:overflow-visible ${p ? "print-page mt-8 print:mt-0" : ""}`}>
            <article className="mx-auto min-w-[270mm] max-w-[277mm] bg-white p-4 text-[11px] leading-snug text-black print:min-w-0 print:max-w-none print:p-0">
              <h1 className="my-2 text-center text-2xl font-bold tracking-[0.6em]">거래명세서</h1>
              <div className="mb-3 flex items-end justify-between gap-6">
                <table className="w-[110mm] border-collapse">
                  <tbody>
                    <tr>
                      <td className={`${head} w-[26mm]`}>업체명</td>
                      <td className={cell}>{view.head.from}</td>
                    </tr>
                    <tr>
                      <td className={head}>청구일자</td>
                      <td className={`${cell} tabular-nums`}>{view.head.date}</td>
                    </tr>
                    <tr>
                      <td className={head}>수신</td>
                      <td className={cell}>{view.head.to}</td>
                    </tr>
                  </tbody>
                </table>
                <div className="text-right">
                  {pages.length > 1 && (
                    <p className="mb-1 text-[10px]">
                      {p + 1} / {pages.length}쪽
                    </p>
                  )}
                  <table className="border-collapse">
                    <tbody>
                      <tr>
                        <td className={`${head} px-3 py-2 text-[12px] font-semibold`}>총 청구금액(VAT 포함)</td>
                        <td className={`${cell} min-w-[45mm] px-3 py-2 text-right text-[15px] font-bold tabular-nums`}>₩ {num(supply + vat)}</td>
                      </tr>
                    </tbody>
                  </table>
                </div>
              </div>
              <p className="mb-1.5">아래와 같은 내역으로 청구합니다.</p>
              <table className="w-full table-fixed border-collapse">
                <colgroup>
                  <col className="w-[2.6%]" />
                  <col className="w-[7.2%]" />
                  <col className="w-[8.6%]" />
                  <col className="w-[6.4%]" />
                  <col className="w-[5.8%]" />
                  <col className="w-[5%]" />
                  <col className="w-[5.8%]" />
                  <col className="w-[14.6%]" />
                  {TRADE_COLS.map((c) => (
                    <col key={c.key} className="w-[5.5%]" />
                  ))}
                  <col className="w-[5.5%]" />
                </colgroup>
                <thead>
                  <tr>
                    {["순번", "출고일자", "차종", "차량번호", "공급가액", "세액", "합계"].map((h) => (
                      <th key={h} rowSpan={2} className={`${head} px-0.5`}>
                        {h}
                      </th>
                    ))}
                    <th rowSpan={2} className={head}>
                      정비 및 수리 작업내용
                      <br />
                      <span className="text-[9px] font-normal">(자세히 기재)</span>
                    </th>
                    <th colSpan={TRADE_COLS.length + 1} className={`${head} py-0.5 text-[10px]`}>
                      항목별 금액(공급가액)
                    </th>
                  </tr>
                  <tr>
                    {TRADE_COLS.map((c) => {
                      const [main, sub] = c.label.split("\n");
                      return (
                        <th key={c.key} className={`${head} px-0.5 text-[10px] leading-tight`}>
                          {main}
                          {sub && <span className="block text-[8px] font-normal">{sub}</span>}
                        </th>
                      );
                    })}
                    <th className={`${head} text-[10px]`}>합계</th>
                  </tr>
                </thead>
                <tbody>
                  {Array.from({ length: TRADE_ROWS }, (_, i) => {
                    const r = rows[i];
                    return (
                      <tr key={i} className="h-[8.5mm] break-inside-avoid">
                        <td className={`${cell} px-0.5 text-center`}>{start + i + 1}</td>
                        <td className={`${cell} whitespace-nowrap px-1 text-center tabular-nums`}>{r ? r.deliveredOn.replaceAll("-", ".") : ""}</td>
                        <td className={cell}>{r?.carName}</td>
                        <td className={`${cell} whitespace-nowrap text-center`}>{r?.plateNo}</td>
                        <td className={money}>{r ? num(r.supplyWon) : ""}</td>
                        <td className={money}>{r ? num(r.vatWon) : ""}</td>
                        <td className={money}>{r ? num(r.totalWon) : ""}</td>
                        <td className={`${cell} text-[10px]`}>
                          {r?.work.map((w, j) => (
                            <div key={j}>{w}</div>
                          ))}
                        </td>
                        {r ? <Amounts a={r.amounts} /> : Array.from({ length: TRADE_COLS.length + 1 }, (_, j) => <td key={j} className={cell} />)}
                      </tr>
                    );
                  })}
                  <TotalRow label="합계" supply={supply} vat={vat} a={sumAmounts(rows)} />
                  {last && pages.length > 1 && <TotalRow label={`전체 합계(${view.rows.length}대)`} supply={view.supply} vat={view.vat} a={view.amounts} />}
                </tbody>
              </table>
              <p className="mt-1.5 text-[9px] text-neutral-700">항목별 금액은 부가세를 뺀 공급가액이며, 항목별 합계는 공급가액과 같습니다.</p>
            </article>
          </div>
        );
      })}
    </>
  );
}
