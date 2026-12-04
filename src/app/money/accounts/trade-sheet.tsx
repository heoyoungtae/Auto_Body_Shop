// 거래명세서 인쇄 본문(테크베이 새 양식 2026-12 '헤이딜러_거래명세서'와 같은 칸·순서). 견적서·정비명세서 인쇄와 같은 모양(검은 선·회색 머리 칸·11px).
// 10대씩 한 장(A4 가로), 넘으면 다음 장(print-page)으로 잇는다.
// 칸: 순번·출고일자·차종·차량번호·공급가액·세액·합계·정비 및 수리 작업내용 + 항목별 금액(도색·판금·복원·범퍼 오버홀·탈부착·부분도색·부품(또는 기타)·합계)
import { sumAmounts, TRADE_COLS, TRADE_ROWS, tradePages, type TradeAmounts, type TradeView } from "@/modules/money/trade-statement";

const num = (n: number) => n.toLocaleString("ko-KR");
/** 항목별 금액은 0이면 비워 둔다(쓴 칸만 보이게) */
const amt = (n: number) => (n ? num(n) : "");
const cell = "border border-black px-1.5 py-1";
const head = `${cell} bg-neutral-100 text-center font-medium`;
// 금액 칸: 7자리(1,430,000)는 10px, 8자리 이상은 글자를 줄여 칸 안에 넣는다(줄바꿈 없이). 2026-12-03 합계 줄 넘침 고침.
const money = `${cell} whitespace-nowrap px-[3px] text-right tabular-nums tracking-[-0.01em]`;
const fit = (s: string) => (s.length >= 12 ? "text-[8px]" : s.length >= 10 ? "text-[9px]" : "text-[10px]");
/** 금액 칸 하나: 글자 길이에 따라 크기를 맞춘다 */
function Money({ v, className = "" }: { v: string; className?: string }) {
  return <td className={`${money} ${fit(v)} ${className}`}>{v}</td>;
}
const sumOf = (a: TradeAmounts) => Object.values(a).reduce((s, x) => s + x, 0);

function Amounts({ a, total }: { a: TradeAmounts; total?: boolean }) {
  const bg = total ? "bg-neutral-100 font-semibold" : "";
  return (
    <>
      {TRADE_COLS.map((c) => (
        <Money key={c.key} v={amt(a[c.key])} className={bg} />
      ))}
      <Money v={amt(sumOf(a))} className={`${total ? "bg-neutral-100" : ""} font-semibold`} />
    </>
  );
}

function TotalRow({ label, supply, vat, a }: { label: string; supply: number; vat: number; a: TradeAmounts }) {
  return (
    <tr>
      <td colSpan={4} className={`${head} font-semibold tracking-[0.3em]`}>
        {label}
      </td>
      <Money v={num(supply)} className="bg-neutral-100 font-semibold" />
      <Money v={num(vat)} className="bg-neutral-100 font-semibold" />
      <Money v={num(supply + vat)} className="bg-neutral-100 font-semibold" />
      <td className={`${cell} bg-neutral-100`} />
      <Amounts a={a} total />
    </tr>
  );
}

/**
 * 테크베이 요구 양식. 청구서도 같은 양식으로 제목·기간·번호만 바꿔 쓴다(대표 2026-12-04).
 * 총 청구금액은 모든 쪽에 같은 전체 금액을 싣는다(대표 2026-12-04 "페이지마다 동일").
 */
export function TradeSheet({ view, docNo, title = "거래명세서", period }: { view: TradeView; /** 번호(TS·BL). 오른쪽 위에 */ docNo?: string; title?: string; /** 청구 기간 글(청구서) */ period?: string }) {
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
            <article data-keep-table className="mx-auto min-w-[270mm] max-w-[277mm] bg-white p-4 text-[11px] leading-snug text-black print:min-w-0 print:max-w-none print:p-0">
              <h1 className="mb-1 text-center text-lg font-bold tracking-[0.6em]">{title}</h1>
              <div className="mb-1.5 flex items-end justify-between gap-6">
                <table className="w-[100mm] border-collapse text-[10px]">
                  <tbody>
                    <tr>
                      <td className={`${head} w-[22mm] py-0.5`}>업체명</td>
                      <td className={`${cell} py-0.5`}>{view.head.from}</td>
                    </tr>
                    <tr>
                      <td className={`${head} py-0.5`}>청구일자</td>
                      <td className={`${cell} py-0.5 tabular-nums`}>{view.head.date}</td>
                    </tr>
                    {period && (
                      <tr>
                        <td className={`${head} py-0.5`}>청구 기간</td>
                        <td className={`${cell} py-0.5 tabular-nums`}>{period}</td>
                      </tr>
                    )}
                    <tr>
                      <td className={`${head} py-0.5`}>수신</td>
                      <td className={`${cell} py-0.5`}>{view.head.to}</td>
                    </tr>
                  </tbody>
                </table>
                <div className="text-right">
                  {(docNo || pages.length > 1) && (
                    <p className="mb-1 text-[10px] tabular-nums">
                      {docNo ? `No. ${docNo}` : ""}
                      {docNo && pages.length > 1 ? " · " : ""}
                      {pages.length > 1 ? `${p + 1} / ${pages.length}쪽` : ""}
                    </p>
                  )}
                  <table className="border-collapse">
                    <tbody>
                      <tr>
                        <td className={`${head} px-2 py-1 text-[11px] font-semibold`}>총 청구금액(VAT 포함)</td>
                        <td className={`${cell} min-w-[40mm] px-2 py-1 text-right text-[13px] font-bold tabular-nums`}>₩ {num(view.total)}</td>
                      </tr>
                    </tbody>
                  </table>
                </div>
              </div>
              <p className="mb-1 text-[10px]">아래와 같은 내역으로 청구합니다.</p>
              <table className="w-full table-fixed border-collapse">
                <colgroup>
                  {/* 합 100%. 금액 칸은 8자리(99,999,999)까지 칸 안에 들어가는 폭 */}
                  <col className="w-[3.2%]" />
                  <col className="w-[6.4%]" />
                  <col className="w-[7.4%]" />
                  <col className="w-[6.2%]" />
                  <col className="w-[6%]" />
                  <col className="w-[5.2%]" />
                  <col className="w-[6%]" />
                  <col className="w-[19.6%]" />
                  {TRADE_COLS.map((c) => (
                    <col key={c.key} className="w-[4.8%]" />
                  ))}
                  <col className="w-[6.4%]" />
                </colgroup>
                <thead>
                  <tr>
                    {["순번", "출고일자", "차종", "차량번호", "공급가액", "세액", "합계"].map((h) => (
                      <th key={h} rowSpan={2} className={`${head} whitespace-nowrap px-0.5`}>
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
                      <tr key={i} className="h-[7mm] break-inside-avoid">
                        <td className={`${cell} whitespace-nowrap px-0.5 text-center`}>{start + i + 1}</td>
                        <td className={`${cell} whitespace-nowrap px-0.5 text-center text-[10px] tabular-nums`}>{r ? r.deliveredOn.replaceAll("-", ".") : ""}</td>
                        <td className={cell}>{r?.carName}</td>
                        <td className={`${cell} whitespace-nowrap text-center`}>{r?.plateNo}</td>
                        <Money v={r ? num(r.supplyWon) : ""} />
                        <Money v={r ? num(r.vatWon) : ""} />
                        <Money v={r ? num(r.totalWon) : ""} />
                        <td className={`${cell} py-0.5 text-[10px] leading-tight`}>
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
