// 거래명세서 인쇄 본문(테크베이 새 양식 2026-12 '헤이딜러_거래명세서'와 같은 칸·순서). 견적서·정비명세서 인쇄와 같은 모양(검은 선·회색 머리 칸·11px).
// 쪽은 A4 가로(297×210mm, 여백 10mm) 모양 그대로. 줄 높이를 어림해 한 쪽에 들어가는 만큼만 싣고, 넘으면 다음 장(print-page)으로 잇는다(대표 2026-12-08).
// 칸: 순번·출고일자·차종·차량번호·공급가액·세액·합계·정비 및 수리 작업내용 + 항목별 금액(도색·판금·복원·범퍼 오버홀·탈부착·부분도색·부품(또는 기타)·합계)
import type { ReactNode } from "react";
import { sumAmounts, TRADE_COLS, type TradeAmounts, type TradeView } from "@/modules/money/trade-statement";
import { cellMm, fillerRows, pagesByHeight, stretchMm, textLines } from "@/modules/money/paper-fit";
import { FitPaper, FitPaperBar } from "../../_fit-paper";

const num = (n: number) => n.toLocaleString("ko-KR");
/** 항목별 금액은 0이면 비워 둔다(쓴 칸만 보이게) */
const amt = (n: number) => (n ? num(n) : "");
const cell = "border border-black px-1.5 py-1";
const head = `${cell} bg-neutral-100 text-center font-medium`;
// 금액 칸: 7자리(1,430,000)는 10px, 8자리 이상은 글자를 줄여 칸 안에 넣는다(줄바꿈 없이). 2026-12-03 합계 줄 넘침 고침.
const money = `${cell} whitespace-nowrap px-[3px] text-right tabular-nums tracking-[-0.01em]`;
// 대표 2026-12-09 "칸에 안 맞게 너무 줄인 거 아닌가?": 예전엔 글자 수(10자 이상 9px, 12자 이상 8px)로만 줄여
// 넓은 칸의 '20,699,346'도 작아졌다 → 칸 폭(표 277mm × 칸 비율)에 실제로 들어가는 가장 큰 크기(10px까지)로.
// 숫자 글꼴(Helvetica·Arial 계열) 폭: 숫자 0.556em, 쉼표 0.278em(굵은 글씨도 같음).
const MM_PX = 96 / 25.4;
const em = (s: string) => [...s].reduce((w, ch) => w + (ch === "," || ch === "." ? 0.278 : /\d/.test(ch) ? 0.556 : 0.6), 0);
export function moneyPx(v: string, colPct: number): number {
  const room = ((277 * colPct) / 100) * MM_PX - 6; // 좌우 안쪽 여백 3px씩
  const need = em(v) - 0.01 * v.length; // tracking-[-0.01em]. 굵은 숫자도 폭이 같다
  if (!need) return 10;
  return Math.max(7, Math.min(10, Math.floor((room / need) * 2) / 2));
}
// 칸 비율(%): 금액 칸
const W = { supply: 6, vat: 5.2, total: 6, item: 4.8, itemSum: 6.4 } as const;
/** 금액 칸 하나: 칸 폭에 들어가는 가장 큰 크기 */
function Money({ v, w, bold = false, className = "" }: { v: string; w: number; bold?: boolean; className?: string }) {
  return (
    <td className={`${money} ${bold ? "font-semibold" : ""} ${className}`} style={{ fontSize: `${moneyPx(v, w)}px` }}>
      {v}
    </td>
  );
}
/** 출고일자는 월.일만(2026-12-07 → 12.07, 대표 2026-12-09). 연도는 청구일자·청구 기간에 있다 */
export const monthDay = (d: string) => d.slice(5, 10).replace("-", ".");
/** 차량번호 두 줄(대표 2026-12-09): '123가4567' → ['123가', '4567']. 모양이 다르면 한 줄 그대로 */
export const plateLines = (p: string | null | undefined): string[] => {
  const t = (p ?? "").replace(/\s+/g, "");
  const m = /^(.*[가-힣])(\d{4})$/.exec(t);
  return m ? [m[1], m[2]] : t ? [t] : [];
};
/** 차종 글을 이름과 연식 괄호로 나눈다: '기아 올 뉴 K7 (16년~19년)' → ['기아 올 뉴 K7', '(16년~19년)'] */
export const carParts = (name: string | null | undefined): [string, string] => {
  const m = /^(.*\S)\s*(\([^()]*\d[^()]*\))\s*$/.exec(name ?? "");
  return m ? [m[1], m[2]] : [name ?? "", ""];
};
/**
 * 차종 글(대표 2026-12-09): 연식 괄호는 늘 따로 한 줄, 그 줄은 끊기지 않게.
 * 연식 줄이 칸보다 길면 글자를 줄여 한 줄에 넣는다.
 */
function CarName({ name }: { name: string }) {
  const [car, year] = carParts(name);
  if (!year) return <>{car}</>;
  const size = textLines(year, CAR_W, 11) <= 1 ? "" : textLines(year, CAR_W, 10) <= 1 ? "text-[10px]" : "text-[9px]";
  return (
    <>
      <span className="block">{car}</span>
      <span className={`block whitespace-nowrap ${size}`}>{year}</span>
    </>
  );
}
const sumOf = (a: TradeAmounts) => Object.values(a).reduce((s, x) => s + x, 0);

function Amounts({ a, total }: { a: TradeAmounts; total?: boolean }) {
  return (
    <>
      {TRADE_COLS.map((c) => (
        <Money key={c.key} v={amt(a[c.key])} w={W.item} bold={!!total} className={total ? "bg-neutral-100" : ""} />
      ))}
      <Money v={amt(sumOf(a))} w={W.itemSum} bold className={total ? "bg-neutral-100" : ""} />
    </>
  );
}

function TotalRow({ label, supply, vat, a }: { label: string; supply: number; vat: number; a: TradeAmounts }) {
  return (
    <tr>
      <td colSpan={4} className={`${head} font-semibold tracking-[0.3em]`}>
        {label}
      </td>
      <Money v={num(supply)} w={W.supply} bold className="bg-neutral-100" />
      <Money v={num(vat)} w={W.vat} bold className="bg-neutral-100" />
      <Money v={num(supply + vat)} w={W.total} bold className="bg-neutral-100" />
      <td className={`${cell} bg-neutral-100`} />
      <Amounts a={a} total />
    </tr>
  );
}

// 쪽 치수(mm). 인쇄 자리 = A4 가로 297×210 − 여백 10mm = 277×190. 화면도 같은 크기 종이에 같은 여백.
const PAGE_H = 190;
// 대표 2026-12-09 "첫장에 빈칸을 남겨놓고 둘째장을 만든 이유는?": 머리 자리를 넉넉히 잡아 1cm쯤 남았다 → 그려 본 실제 높이(위 33.6·표 머리 17.1·합계 줄 6.4mm)에 맞춤
const TOP = 34; // 제목·업체명 표·총 청구금액·'아래와 같은…' 줄
const THEAD = 18; // 표 머리 두 줄('부분도색(소형 부품 도색 포함)'이 여러 줄로 접힘)
const FOOT = 6; // 쪽 번호 줄
const TOTAL = 7; // 합계 줄(마지막 쪽)
const NOTE = 5; // 표 아래 '항목별 금액은…' 글(마지막 쪽)
const ROW = 7; // 줄 하나 가장 낮은 높이(빈 줄도)
const ROOM = PAGE_H - TOP - THEAD - FOOT;
const LAST_ROOM = ROOM - TOTAL - NOTE;
// 글이 접히는 칸의 글 자리 폭(mm): 표 폭 277mm × 칸 비율 − 좌우 안쪽 여백 6px×2
// 대표 2026-12-09: 출고일자는 월.일만, 차량번호는 '123가/4567' 두 줄로 칸을 줄이고(6.4→4.2%, 6.2→4.2%) 줄어든 만큼 차종 칸을 넓힘(7.4→11.6%)
const CAR_W = 277 * 0.116 - 3.2;
const WORK_W = 277 * 0.196 - 3.2;

/** 줄 하나의 높이(mm) 어림: 차종(11px, 접힘)·작업내용(10px, 줄마다 + 접힘)·차량번호(두 줄) 중 높은 쪽 */
function itemMm(it: Item): number {
  if (it.kind === "sub") return ROW;
  const [carText, year] = carParts(it.r.carName);
  const car = cellMm(textLines(carText, CAR_W, 11) + (year ? 1 : 0), 11, 1.375, 4);
  const work = cellMm(it.r.work.reduce((s, w) => s + textLines(w, WORK_W, 10), 0), 10, 1.25, 2);
  const plate = cellMm(plateLines(it.r.plateNo).length, 11, 1.25, 4);
  return Math.max(ROW, car, work, plate);
}

/** 쪽 아래: 가운데 쪽 번호, 오른쪽 전체 쪽 수(대표 2026-12-04) */
export function PageFoot({ page, pages }: { page: number; pages: number }) {
  return (
    <div className="mt-auto grid grid-cols-3 pt-2 text-[10px] tabular-nums">
      <span />
      <span className="text-center">{page}</span>
      <span className="text-right">총 {pages}쪽</span>
    </div>
  );
}

type Item = { kind: "row"; r: TradeView["rows"][number]; n: number } | { kind: "sub"; on: string; supply: number; vat: number; a: TradeAmounts };

/** 차 줄(+ 출고일별 소계 줄). 소계는 출고일이 둘 이상일 때만 */
function tradeItems(rows: TradeView["rows"], daySub: boolean): Item[] {
  const out: Item[] = [];
  const days = new Set(rows.map((r) => r.deliveredOn));
  rows.forEach((r, i) => {
    out.push({ kind: "row", r, n: i + 1 });
    const next = rows[i + 1];
    if (daySub && days.size > 1 && (!next || next.deliveredOn !== r.deliveredOn)) {
      const same = rows.filter((x) => x.deliveredOn === r.deliveredOn);
      out.push({ kind: "sub", on: r.deliveredOn, supply: same.reduce((s, x) => s + x.supplyWon, 0), vat: same.reduce((s, x) => s + x.vatWon, 0), a: sumAmounts(same) });
    }
  });
  return out;
}

/**
 * 테크베이 요구 양식. 청구서도 같은 양식으로 제목(옆 괄호에 청구 기간)·번호만 바꿔 쓴다(대표 2026-12-04).
 * 총 청구금액은 모든 쪽에 같은 전체 금액, 합계 줄은 마지막 쪽에만. 쪽 아래 가운데 쪽 번호·오른쪽 전체 쪽 수.
 * 청구서는 설정에 따라 출고일별 소계 줄을 넣는다.
 */
export function TradeSheet({ view, barLeft, docNo, title = "거래명세서", period, daySub = false }: { view: TradeView; /** 맞춤 아이콘 줄 왼쪽 글 */ barLeft?: ReactNode; /** 번호(TS·BL). 오른쪽 위에 */ docNo?: string; title?: string; /** 청구 기간 글(청구서 제목 옆 괄호) */ period?: string; daySub?: boolean }) {
  const pages = pagesByHeight(tradeItems(view.rows, daySub), itemMm, ROOM, LAST_ROOM);
  return (
    <>
      {/* 칸이 많아 A4 가로로 뽑는다 */}
      <style>{"@media print { @page { size: A4 landscape; margin: 10mm; } }"}</style>
      <FitPaperBar left={barLeft} />
      {pages.map((items, p) => {
        const last = p === pages.length - 1;
        const used = items.reduce((s, it) => s + itemMm(it), 0);
        // 다음 쪽이 있으면 빈 줄 없이 줄을 조금씩 늘려 채운다(대표 2026-12-09). 빈 줄은 마지막 쪽에만
        const blanks = last ? fillerRows(used, LAST_ROOM, ROW) : 0;
        const extra = last ? 0 : stretchMm(used, ROOM, items.length);
        const tall = (it: Item) => (extra ? { height: `${(itemMm(it) + extra).toFixed(2)}mm` } : undefined);
        return (
          <div key={p} data-paper-page className={`${p ? "print-page mt-8" : ""}`}>
            <FitPaper>
{/* 화면: A4 가로 종이 297×210mm(여백 10mm). 인쇄: 여백 안 277×190mm */}
<article data-keep-table className="mx-auto flex h-[210mm] w-[297mm] flex-col bg-white p-[10mm] text-[11px] leading-snug text-black print:h-[190mm] print:w-auto print:min-w-0 print:max-w-none print:p-0">
              <h1 className="mb-1 text-center text-lg font-bold">
                <span className="tracking-[0.6em]">{title}</span>
              </h1>
              <div className="relative mb-1.5 flex items-end justify-between gap-6">
                {/* 청구 기간은 제목 바로 밑 가운데(대표 2026-12-09). 업체명 표와 총 청구금액 사이 빈 자리에 얹어 아래 칸이 밀리지 않게 */}
                {period && <p className="absolute left-1/2 top-0 -translate-x-1/2 whitespace-nowrap text-[13px] font-semibold tabular-nums">({period})</p>}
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
                    <tr>
                      <td className={`${head} py-0.5`}>수신</td>
                      <td className={`${cell} py-0.5`}>{view.head.to}</td>
                    </tr>
                  </tbody>
                </table>
                <div className="text-right">
                  {docNo && <p className="mb-1 text-[10px] tabular-nums">No. {docNo}</p>}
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
                  <col className="w-[4.2%]" />
                  <col className="w-[11.6%]" />
                  <col className="w-[4.2%]" />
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
                    {["순번", "출고\n일자", "차종", "차량\n번호", "공급가액", "세액", "합계"].map((h) => (
                      <th key={h} rowSpan={2} className={`${head} whitespace-nowrap px-0.5`}>
                        {/* 좁아진 출고일자·차량번호 칸은 '출고/일자'·'차량/번호' 두 줄 */}
                        {h.split("\n").map((w) => (
                          <span key={w} className="block">
                            {w}
                          </span>
                        ))}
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
                          {/* 대표 2026-12-08: '범퍼 / 오버홀'은 두 줄로, '부분도색'·'(또는 기타)'는 한 줄로(글자 중간에서 접히지 않게) */}
                          {main.split(" ").map((w, j) => (
                            <span key={j} className="block whitespace-nowrap">
                              {w}
                            </span>
                          ))}
                          {sub && <span className={`block text-[8px] font-normal ${sub.length <= 8 ? "whitespace-nowrap tracking-[-0.03em]" : ""}`}>{sub}</span>}
                        </th>
                      );
                    })}
                    <th className={`${head} text-[10px]`}>합계</th>
                  </tr>
                </thead>
                <tbody>
                  {Array.from({ length: items.length + blanks }, (_, i) => {
                    const it = items[i];
                    if (it?.kind === "sub")
                      return (
                        <tr key={i} className="h-[7mm] break-inside-avoid" style={tall(it)}>
                          <td colSpan={4} className={`${head} text-[10px]`}>
                            {it.on.replaceAll("-", ".")} 소계
                          </td>
                          <Money v={num(it.supply)} w={W.supply} className="bg-neutral-100" />
                          <Money v={num(it.vat)} w={W.vat} className="bg-neutral-100" />
                          <Money v={num(it.supply + it.vat)} w={W.total} className="bg-neutral-100" />
                          <td className={`${cell} bg-neutral-100`} />
                          <Amounts a={it.a} total />
                        </tr>
                      );
                    const r = it?.r;
                    return (
                      <tr key={i} className="h-[7mm] break-inside-avoid" style={it ? tall(it) : undefined}>
                        <td className={`${cell} whitespace-nowrap px-0.5 text-center`}>{it ? it.n : ""}</td>
                        <td className={`${cell} whitespace-nowrap px-0.5 text-center text-[10px] tabular-nums`}>{r ? monthDay(r.deliveredOn) : ""}</td>
                        <td className={`${cell} break-keep [overflow-wrap:anywhere]`}>{r && <CarName name={r.carName} />}</td>
                        <td className={`${cell} whitespace-nowrap px-0.5 text-center leading-tight`}>
                          {r &&
                            plateLines(r.plateNo).map((w, j) => (
                              <span key={j} className="block">
                                {w}
                              </span>
                            ))}
                        </td>
                        <Money v={r ? num(r.supplyWon) : ""} w={W.supply} />
                        <Money v={r ? num(r.vatWon) : ""} w={W.vat} />
                        <Money v={r ? num(r.totalWon) : ""} w={W.total} />
                        <td className={`${cell} py-0.5 text-[10px] leading-tight`}>
                          {r?.work.map((w, j) => (
                            <div key={j}>{w}</div>
                          ))}
                        </td>
                        {r ? <Amounts a={r.amounts} /> : Array.from({ length: TRADE_COLS.length + 1 }, (_, j) => <td key={j} className={cell} />)}
                      </tr>
                    );
                  })}
                  {last && <TotalRow label={pages.length > 1 ? `합계(${view.rows.length}대)` : "합계"} supply={view.supply} vat={view.vat} a={view.amounts} />}
                </tbody>
              </table>
              {last && <p className="mt-1.5 text-[9px] text-neutral-700">항목별 금액은 부가세를 뺀 공급가액이며, 항목별 합계는 공급가액과 같습니다.</p>}
              <PageFoot page={p + 1} pages={pages.length} />
            </article>
</FitPaper>
          </div>
        );
      })}
    </>
  );
}
