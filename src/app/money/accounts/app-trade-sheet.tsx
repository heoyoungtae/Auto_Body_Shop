// 우리 앱 거래명세서 양식(대표 2026-12-04 "테크베이는 거래처 요구 양식, 나머지는 우리 앱 양식").
// A4 세로, 견적서·정비명세서 인쇄와 같은 모양(검은 선·회색 머리 칸). 공급자·공급받는자, 차마다 한 줄(차량번호·차종·작업 내용·공급가액·세액·합계).
// 쪽은 A4 세로(210×297mm, 여백 12mm) 모양 그대로. 줄 높이를 어림해 한 쪽에 들어가는 만큼 싣고(대표 2026-12-08), 넘으면 다음 장으로 잇고 마지막 장에 전체 합계.
import type { ReactNode } from "react";
import type { TradeRow, TradeView } from "@/modules/money/trade-statement";
import { cellMm, fillerRows, pagesByHeight, stretchMm, textLines } from "@/modules/money/paper-fit";
import { FitPaper, FitPaperBar } from "../../_fit-paper";
import { formatBizNo, shopAddressLine, type ShopInfo } from "@/modules/platform/shop";
import { PageFoot } from "./trade-sheet";

// 쪽 치수(mm). 인쇄 자리 = A4 세로 210×297 − 여백 12mm = 186×273. 화면도 같은 크기 종이에 같은 여백.
const PAGE_H = 273;
// 그려 본 실제 높이(위 53·표 머리 6.4·합계 줄 6.4mm)에 맞춤(대표 2026-12-09, 앞 쪽 아래가 비지 않게)
const TOP = 54; // 제목·공급자/공급받는자·합계 금액
const THEAD = 7;
const FOOT = 6;
const TOTAL = 7; // 합계 줄(마지막 쪽)
const NOTE = 7; // '위와 같이 공급합니다…'(마지막 쪽)
const ROW = 7.5;
const ROOM = PAGE_H - TOP - THEAD - FOOT;
const LAST_ROOM = ROOM - TOTAL - NOTE;
const CAR_W = 186 * 0.13 - 3.2;
const WORK_W = 186 * 0.31 - 3.2;
/** 줄 하나의 높이(mm) 어림: 차종(11px)·작업 내용(10px, 쉼표로 이어 씀) 중 높은 쪽 */
function rowMm(r: TradeRow): number {
  const car = cellMm(textLines(r.carName, CAR_W, 11), 11, 1.375, 4);
  const work = cellMm(textLines(r.work.join(", "), WORK_W, 10), 10, 1.375, 4);
  return Math.max(ROW, car, work);
}
const num = (n: number) => n.toLocaleString("ko-KR");
const cell = "border border-black px-1.5 py-1";
const head = `${cell} bg-neutral-100 text-center font-medium`;
const money = `${cell} whitespace-nowrap text-right tabular-nums`;

const DIGITS = ["", "일", "이", "삼", "사", "오", "육", "칠", "팔", "구"];
const SMALL = ["", "십", "백", "천"];
const BIG = ["", "만", "억", "조"];
/** 473000 → 사십칠만삼천 (금액 한글 읽기, 거래명세서 '금 ○원정') */
export function wonWords(n: number): string {
  if (!Number.isFinite(n) || n <= 0) return "영";
  let out = "";
  let g = 0;
  let x = Math.floor(n);
  while (x > 0) {
    const part = x % 10000;
    if (part) {
      let s = "";
      const ds = String(part).padStart(4, "0").split("").map(Number);
      ds.forEach((d, i) => {
        if (!d) return;
        const pos = 3 - i;
        s += (d === 1 && pos > 0 ? "" : DIGITS[d]) + SMALL[pos];
      });
      out = s + BIG[g] + out;
    }
    x = Math.floor(x / 10000);
    g++;
  }
  return out;
}

export function AppTradeSheet({ view, barLeft, shop, buyer, docNo, date, title = "거래명세서" }: { view: TradeView; /** 청구서로 쓸 때 제목 */ title?: string; /** 맞춤 아이콘 줄 왼쪽 글 */ barLeft?: ReactNode; shop: ShopInfo; buyer: { name: string; bizNo: string | null; contactName: string | null }; docNo: string; date: string }) {
  const pages = pagesByHeight(view.rows, rowMm, ROOM, LAST_ROOM);
  const starts = pages.map((_, p) => pages.slice(0, p).reduce((s, x) => s + x.length, 0));
  return (
    <>
      <style>{"@media print { @page { size: A4 portrait; margin: 12mm; } }"}</style>
      <FitPaperBar left={barLeft} />
      {pages.map((rows, p) => {
        const start = starts[p];
        const last = p === pages.length - 1;
        const used = rows.reduce((s, r) => s + rowMm(r), 0);
        // 다음 쪽이 있으면 빈 줄 없이 줄을 조금씩 늘려 채운다(대표 2026-12-09). 빈 줄은 마지막 쪽에만
        const blanks = last ? fillerRows(used, LAST_ROOM, ROW) : 0;
        const extra = last ? 0 : stretchMm(used, ROOM, rows.length);
        return (
          <div key={p} data-paper-page className={`${p ? "print-page mt-8" : ""}`}>
            <FitPaper max={1.3}>
{/* 화면: A4 세로 종이 210×297mm(여백 12mm). 인쇄: 여백 안 186×273mm */}
<article data-keep-table className="mx-auto flex h-[297mm] w-[210mm] flex-col bg-white p-[12mm] text-[11px] leading-snug text-black print:h-[273mm] print:w-auto print:min-w-0 print:max-w-none print:p-0">
              <div className="grid grid-cols-[1fr_auto_1fr] items-end">
                <span />
                <h1 className="my-2 text-center text-2xl font-bold tracking-[0.6em]">{title}</h1>
                <span className="text-right tabular-nums">
                  No. {docNo}
                </span>
              </div>
              <div className="mb-2 grid grid-cols-2 gap-2">
                <table className="w-full border-collapse">
                  <tbody>
                    <tr>
                      <td rowSpan={4} className={`${head} w-[7mm] px-0.5 leading-tight`}>
                        공<br />급<br />자
                      </td>
                      <td className={`${head} w-[20mm]`}>등록번호</td>
                      <td className={`${cell} tabular-nums`}>{shop.bizNo ? formatBizNo(shop.bizNo) : ""}</td>
                    </tr>
                    <tr>
                      <td className={head}>상호</td>
                      <td className={cell}>
                        {shop.name}
                        {shop.ceo ? ` (대표 ${shop.ceo})` : ""}
                      </td>
                    </tr>
                    <tr>
                      <td className={head}>주소</td>
                      <td className={`${cell} text-[10px]`}>{shopAddressLine(shop)}</td>
                    </tr>
                    <tr>
                      <td className={head}>전화</td>
                      <td className={cell}>{shop.phone}</td>
                    </tr>
                  </tbody>
                </table>
                <table className="w-full border-collapse">
                  <tbody>
                    <tr>
                      <td rowSpan={4} className={`${head} w-[7mm] px-0.5 leading-tight`}>
                        공<br />급<br />받<br />는<br />자
                      </td>
                      <td className={`${head} w-[20mm]`}>등록번호</td>
                      <td className={`${cell} tabular-nums`}>{buyer.bizNo ? formatBizNo(buyer.bizNo) : ""}</td>
                    </tr>
                    <tr>
                      <td className={head}>상호</td>
                      <td className={cell}>{buyer.name}</td>
                    </tr>
                    <tr>
                      <td className={head}>담당</td>
                      <td className={cell}>{buyer.contactName ?? ""}</td>
                    </tr>
                    <tr>
                      <td className={head}>거래일자</td>
                      <td className={`${cell} tabular-nums`}>{date}</td>
                    </tr>
                  </tbody>
                </table>
              </div>
              <table className="mb-2 w-full border-collapse">
                <tbody>
                  <tr>
                    <td className={`${head} w-[32mm] py-2 text-[12px] font-semibold`}>합계 금액</td>
                    <td className={`${cell} py-2 text-[13px] font-bold`}>
                      금 {wonWords(view.total)}원정 <span className="tabular-nums">(₩ {num(view.total)})</span>
                      <span className="ml-2 text-[10px] font-normal">부가세 포함</span>
                    </td>
                  </tr>
                </tbody>
              </table>
              <table className="w-full table-fixed border-collapse">
                <colgroup>
                  <col className="w-[6%]" />
                  <col className="w-[14%]" />
                  <col className="w-[13%]" />
                  <col className="w-[31%]" />
                  <col className="w-[13%]" />
                  <col className="w-[10%]" />
                  <col className="w-[13%]" />
                </colgroup>
                <thead>
                  <tr>
                    {["순번", "차량번호", "차종", "작업 내용", "공급가액", "세액", "합계"].map((h) => (
                      <th key={h} className={head}>
                        {h}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {Array.from({ length: rows.length + blanks }, (_, i) => {
                    const r = rows[i];
                    return (
                      <tr key={i} className="h-[7.5mm] break-inside-avoid" style={r && extra ? { height: `${(rowMm(r) + extra).toFixed(2)}mm` } : undefined}>
                        <td className={`${cell} text-center`}>{r ? start + i + 1 : ""}</td>
                        <td className={`${cell} whitespace-nowrap text-center`}>{r?.plateNo}</td>
                        <td className={cell}>{r?.carName}</td>
                        <td className={`${cell} text-[10px]`}>{r?.work.join(", ")}</td>
                        <td className={money}>{r ? num(r.supplyWon) : ""}</td>
                        <td className={money}>{r ? num(r.vatWon) : ""}</td>
                        <td className={money}>{r ? num(r.totalWon) : ""}</td>
                      </tr>
                    );
                  })}
                  {last && (
                    <tr>
                      <td colSpan={4} className={`${head} font-semibold tracking-[0.3em]`}>
                        합계{pages.length > 1 ? `(${view.rows.length}대)` : ""}
                      </td>
                      <td className={`${money} bg-neutral-100 font-semibold`}>{num(view.supply)}</td>
                      <td className={`${money} bg-neutral-100 font-semibold`}>{num(view.vat)}</td>
                      <td className={`${money} bg-neutral-100 font-semibold`}>{num(view.total)}</td>
                    </tr>
                  )}
                </tbody>
              </table>
              {last && <p className="mt-2">위와 같이 공급합니다. 대금은 청구서에 적힌 받을 날까지 보내 주십시오.</p>}
              <PageFoot page={p + 1} pages={pages.length} />
            </article>
</FitPaper>
          </div>
        );
      })}
    </>
  );
}
