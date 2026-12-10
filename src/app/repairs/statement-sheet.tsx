// 법정 서식 [별지 제89호의2서식] 자동차점검ㆍ정비명세서 본문. 직원 인쇄 화면과 내 차 수첩(고객)이 같이 쓴다.
// 차량·사업자·정비 내역은 발급할 때 고정한 값(snapshot)을 쓴다.
import { FitPage } from "../_fit-page";
import { PaperPage } from "../_fit-paper";
import { PageNo, splitPages } from "../_pages";
import { shopAddressLine, type ShopInfo } from "@/modules/platform/shop";
import type { repairStatement } from "@/db/schema";
import { SignMark } from "./sign-mark";
import { sideText } from "@/modules/repair/side-words";

type Line = { payer: string; category: string; name: string; partCode: string | null; partNo: string | null; qty: number; unitWon: number; laborWon: number };
export type StatementSnap = { owner: string; plateNo: string; carName: string; mileage: number | null; registeredOn: string | null; requestedOn: string; completedOn: string; shop: ShopInfo; writer: string | null; writerSign?: string | null; estimateNo: string; lines: Line[]; warranty: { kind: string; until: string }[]; legalFreeDays: number; noWashDays: number; /** 일반 고객 부품대기 선납 출고(대표 2026-12-10) */ pending?: { text: string; parts: string[]; outOn: string; doneOn?: string | null } };
const won = (n: number) => (n ? n.toLocaleString("ko-KR") : "");
const cell = "border border-black px-1.5 py-1";
const head = `${cell} bg-neutral-100 text-center font-medium`;

const NOTES = [
  "1. 점검ㆍ정비 잘못으로 생긴 고장에 대하여는 점검ㆍ정비일부터 다음 기간 안에 무상으로 점검ㆍ정비합니다: 차령 1년 미만 또는 주행거리 2만킬로미터 이내 90일, 차령 3년 미만 또는 주행거리 6만킬로미터 이내 60일, 차령 3년 이상 또는 주행거리 6만킬로미터 이상 30일.",
  "2. 본 명세서는 2부를 작성하여 정비의뢰자에게 1부를 교부하고, 정비업자는 1부를 1년간 보관하여야 합니다.",
  "3. 부품란의 구분란에는 신품(A), 재제조품(B), 중고품(재생품 포함)(C), 인증대체부품(D), 수입부품(F)을 구분하여 기재합니다.",
  "4. 구동축전지를 교체한 경우에는 작업내용란에 부품명과 식별번호를 기재합니다.",
];


type Snap = StatementSnap;

function SheetPage({ st, s, fileBase, rows, no, of, paper = false }: { st: typeof repairStatement.$inferSelect; s: Snap; fileBase: string; rows: Line[]; no: number; of: number; paper?: boolean }) {
  const MIN_ROWS = 12;
  const [y, m, d] = st.issuedOn.split("-");
  return (
  <FitPage className={no > 1 ? (paper ? "print-page" : "print-page mt-6 print:mt-0") : ""} group={`st-${st.id}`}>
  <article data-keep-table className="mx-auto max-w-[190mm] bg-white p-4 text-[11px] leading-snug text-black print:max-w-none print:p-0">
    <p className="flex justify-between text-[10px]"><span>■ 자동차관리법 시행규칙 [별지 제89호의2서식] &lt;개정 2025. 2. 14.&gt;</span><PageNo no={no} of={of} /></p>
    <h1 className="my-2 text-center text-xl font-bold tracking-[0.3em]">자동차점검ㆍ정비명세서</h1>
    <table className="w-full border-collapse">
      <tbody>
        <tr>
          <td className={head} rowSpan={3}>
            차량
          </td>
          <td className={head}>소유자</td>
          <td className={cell} colSpan={2}>
            {s.owner}
          </td>
          <td className={head}>등록번호</td>
          <td className={cell}>{s.plateNo}</td>
        </tr>
        <tr>
          <td className={head}>차명(차종)</td>
          <td className={cell} colSpan={2}>
            {s.carName}
          </td>
          <td className={head}>주행거리</td>
          <td className={`${cell} text-right`}>{s.mileage != null ? `${s.mileage.toLocaleString("ko-KR")} km` : "km"}</td>
        </tr>
        <tr>
          <td className={head}>등록연월일</td>
          <td className={cell} colSpan={4}>
            {s.registeredOn}
          </td>
        </tr>
        <tr>
          <td className={head} colSpan={2}>
            점검ㆍ정비 의뢰일자
          </td>
          <td className={cell}>{s.requestedOn}</td>
          <td className={head}>완료일자 · 출고일자</td>
          <td className={cell} colSpan={2}>
            {s.completedOn} · {st.deliveredAt ? st.deliveredAt.toISOString().slice(0, 10) : ""}
          </td>
        </tr>
        <tr>
          <td className={head} rowSpan={2}>
            정비
            <br />
            사업자
          </td>
          <td className={head}>사업자등록번호</td>
          <td className={cell}>{s.shop.bizNo}</td>
          <td className={head}>정비업 등록번호</td>
          <td className={cell} colSpan={2}>
            {s.shop.repairRegNo}
          </td>
        </tr>
        <tr>
          <td className={head}>업체명 · 대표자</td>
          <td className={cell}>
            {s.shop.name} · {s.shop.ceo}
          </td>
          <td className={head}>주소 · 전화번호</td>
          <td className={cell} colSpan={2}>
            {shopAddressLine(s.shop)} · {s.shop.phone}
          </td>
        </tr>
        <tr>
          <td className={head} colSpan={2}>
            정비책임자
          </td>
          <td className={cell}>
            {s.writer ?? ""} <SignMark path={s.writerSign} base={fileBase} />
          </td>
          <td className={head}>추가정비 동의 여부</td>
          <td className={cell} colSpan={2}>
            [ ] 동의 &nbsp; [√] 부동의(추가 정비 없음 — 승인 견적 {s.estimateNo} 범위)
          </td>
        </tr>
      </tbody>
    </table>

    <p className="my-2 text-center font-medium">점검ㆍ정비 내역</p>
    <table className="w-full border-collapse">
      <thead>
        <tr>
          <th className={head} rowSpan={2}>
            작업내용
          </th>
          <th className={head} colSpan={4}>
            부품
          </th>
          <th className={head} rowSpan={2}>
            공임
          </th>
        </tr>
        <tr>
          <th className={head}>구분</th>
          <th className={head}>수량</th>
          <th className={head}>단가</th>
          <th className={head}>계</th>
        </tr>
      </thead>
      <tbody>
        {rows.map((l, i) => (
          <tr key={i}>
            <td className={cell}>
              {sideText(l.name)}
              {l.partNo ? ` (${l.partNo})` : ""}
            </td>
            <td className={`${cell} text-center`}>{l.partCode}</td>
            <td className={`${cell} text-right`}>{l.category === "part" ? l.qty : ""}</td>
            <td className={`${cell} text-right`}>{l.category === "part" ? won(l.unitWon) : ""}</td>
            <td className={`${cell} text-right`}>{l.category === "part" ? won(l.qty * l.unitWon) : ""}</td>
            <td className={`${cell} text-right`}>{l.category === "part" ? "" : won(l.laborWon)}</td>
          </tr>
        ))}
        {Array.from({ length: (of === 1 ? Math.max(0, MIN_ROWS - rows.length) : 0) }, (_, i) => (
          <tr key={`b${i}`}>
            {Array.from({ length: 6 }, (_, j) => (
              <td key={j} className={`${cell} h-5`} />
            ))}
          </tr>
        ))}
      </tbody>
    </table>
{/* 여러 쪽이어도 아래 부분(합계·발급 문구·날짜·서명·안내)은 모든 쪽에 똑같이(대표 2026-12-04) */}
    {no < of && <p className="mt-1 text-right text-[10px]">다음 쪽에 이어집니다 ({no}/{of}쪽) · 아래 합계는 전체 {of}쪽 합계입니다</p>}
    <>
    <table className="mt-2 w-full border-collapse">
      <tbody>
        <tr>
          <td className={head}>부품</td>
          <td className={head}>공임</td>
          <td className={head}>소계</td>
          <td className={head}>부가가치세</td>
          <td className={head}>총계</td>
        </tr>
        <tr>
          <td className={`${cell} text-right`}>{st.partsWon.toLocaleString("ko-KR")}</td>
          <td className={`${cell} text-right`}>{st.laborWon.toLocaleString("ko-KR")}</td>
          <td className={`${cell} text-right`}>{(st.partsWon + st.laborWon).toLocaleString("ko-KR")}</td>
          <td className={`${cell} text-right`}>{st.vatWon.toLocaleString("ko-KR")}</td>
          <td className={`${cell} text-right font-bold`}>{st.totalWon.toLocaleString("ko-KR")}</td>
        </tr>
      </tbody>
    </table>

    <p className="mt-3 text-center">「자동차관리법」 제58조제5항 및 같은 법 시행규칙 제134조제2항에 따라 위와 같이 발급합니다.</p>
    <p className="mt-2 text-right">
      {y}년 {Number(m)}월 {Number(d)}일
    </p>
    <p className="mt-2 text-right">
      작성자 {s.writer ?? ""} <SignMark path={s.writerSign} base={fileBase} />
    </p>
    <p className="mt-1 text-right">
      대표이사 {s.shop.ceo} <SignMark path={s.shop.sealPath} kind="seal" base={fileBase} />
    </p>
    {s.pending && (
      <p className="mt-2 border border-black px-2 py-1 text-[11px]">
        {s.pending.text}
        {s.pending.doneOn ? ` — 부품 작업 완료 ${s.pending.doneOn}` : ` (먼저 출고 ${s.pending.outOn})`}
      </p>
    )}
    <div className="mt-3 border-t border-black pt-2 text-[10px]">
      {NOTES.map((n) => (
        <p key={n}>{n}</p>
      ))}
    </div>
    <p className="mt-2 text-[10px] text-neutral-600">
      명세서 {st.docNo} · 사내 보증: {s.warranty.map((w) => `${w.kind} ${w.until}까지`).join(", ") || "—"} · 도장 후 {s.noWashDays}일 동안 세차·왁스 금지 · 이 차의 법정 무상 점검·정비 기간 {s.legalFreeDays}일
    </p>
    </>
  </article>
  </FitPage>
  );
}

/** 한 쪽에 넣을 정비 줄 수(넘으면 같은 양식으로 쪽을 나누고 1/2쪽 표시) */
const PER_PAGE = 40;

/** paper: 쪽마다 A4 종이 모양으로 화면 폭·한 장 맞춤(직원 인쇄 화면, 대표 2026-12-05 '거래명세서 화면처럼') */
export function StatementSheet({ st, s, fileBase = "/api/files/", paper = false }: { st: typeof repairStatement.$inferSelect; s: Snap; fileBase?: string; paper?: boolean }) {
  const pages = splitPages(s.lines, PER_PAGE);
  return (
    <>
      {pages.map((rows, i) => {
        const page = <SheetPage key={i} st={st} s={s} fileBase={fileBase} rows={rows} no={i + 1} of={pages.length} paper={paper} />;
        return paper ? (
          <PaperPage key={i} first={i === 0}>
            {page}
          </PaperPage>
        ) : (
          page
        );
      })}
    </>
  );
}
