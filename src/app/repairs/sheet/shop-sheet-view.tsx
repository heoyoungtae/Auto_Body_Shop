import { Plate } from "@/app/_plate";
// 입고 차량 현황표(대표 2026-12-04): 업무 시작 전 A4 한 장. 실시간 화면의 '인쇄' → print/ 화면(사이드 메뉴 그대로, A4 종이 모양)에서 보고, 인쇄는 한 장에 맞춰 줄인다(_fit-page).
// 손님 이름·연락처·금액은 싣지 않는다(공장 벽에 붙일 수 있음). 남은 작업에서 ▶ 는 지금 하는 작업.
import type { ShopSheet } from "@/modules/dashboard/shop-sheet";
import { seoulDate } from "@/modules/platform/time";
import { FitPage } from "../../_fit-page";
import { BatchView } from "./batch-view";

const DOW = ["일", "월", "화", "수", "목", "금", "토"];
const md = (d: string) => `${Number(d.slice(5, 7))}/${Number(d.slice(8, 10))}`;
const hm = (iso: string) =>
  new Intl.DateTimeFormat("ko-KR", {
    timeZone: "Asia/Seoul",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).format(new Date(iso));
const dayOf = (iso: string | null) =>
  iso ? md(seoulDate(new Date(iso))) : "—";

export function ShopSheetView({ s }: { s: ShopSheet }) {
  const dow = DOW[new Date(`${s.today}T12:00:00+09:00`).getUTCDay()];
  const th =
    "whitespace-nowrap border border-black px-1 py-0.5 text-left font-bold";
  const td = "border border-black px-1 py-0.5 align-top";
  return (
    <FitPage stretch={["tr[data-row]", 300]}>
      <article
        data-keep-table
        className="print-light mx-auto [print-color-adjust:exact] [-webkit-print-color-adjust:exact] max-w-[190mm] bg-white p-4 text-[13px] leading-snug text-black print:max-w-none print:p-0"
      >
        <header className="flex items-end justify-between gap-3 border-b-4 border-black pb-1">
          <div>
            <h2 className="text-[26px] font-black leading-none">
              입고 차량 현황
            </h2>
            <p className="mt-1 text-[12px]">{s.shop}</p>
          </div>
          <div className="text-right">
            <p className="text-[20px] font-black leading-none">
              {s.today.replaceAll("-", ".")} ({dow})
            </p>
            <p className="mt-1 text-[11px]">{hm(s.at)} 출력</p>
          </div>
        </header>
        <p className="mt-1 flex flex-wrap gap-x-3 text-[13px]">
          <span>
            입고 중 <b className="text-[16px]">{s.kpi.inShop}</b>대
            {s.kpi.techbay ? ` (테크베이 ${s.kpi.techbay})` : ""}
          </span>
          <span>
            작업 중 <b>{s.kpi.work}</b>
          </span>
          <span>
            부품·외주 대기 <b>{s.kpi.hold}</b>
          </span>
          <span>
            출고 대기 <b>{s.kpi.ready}</b>
          </span>
          <span>
            오늘 출고 약속 <b>{s.kpi.dueToday}</b>
          </span>
          {s.kpi.late > 0 && (
            <span className="font-black">⚠ 지연 {s.kpi.late}</span>
          )}
        </p>
        <table className="mt-1 w-full border-collapse text-[12px]">
          <thead>
            <tr className="bg-[#e5e5e5]">
              <th className={`${th} w-[5mm] text-center`}>#</th>
              <th className={`${th} w-[30mm]`}>차량</th>
              <th className={`${th} w-[10mm]`}>입고</th>
              <th className={`${th} w-[15mm]`}>출고 약속</th>
              <th className={`${th} w-[30mm]`}>상태</th>
              <th className={th}>남은 작업</th>
              {s.memo && <th className={`${th} w-[24mm]`}>메모</th>}
            </tr>
          </thead>
          <tbody>
            {s.rows.length === 0 && (
              <tr>
                <td
                  className={`${td} py-3 text-center`}
                  colSpan={s.memo ? 7 : 6}
                >
                  입고 중인 차가 없습니다
                </td>
              </tr>
            )}
            {s.rows.map((r, i) => (
              <tr key={r.key} data-row="" className={r.late > 0 ? "font-semibold" : ""}>
                <td className={`${td} text-center`}>{i + 1}</td>
                <td className={td}>
                  <b className="text-[14px]"><Plate v={r.plate} /></b>
                  <br />
                  <span className="text-[11px]">
                    {r.model || "—"}
                    {r.tags.length ? ` · ${r.tags.join("·")}` : ""}
                  </span>
                </td>
                <td className={td}>{dayOf(r.inAt)}</td>
                <td className={td}>
                  {r.due ? md(r.due) : "—"}
                  {r.late > 0 ? (
                    <>
                      <br />
                      <b>⚠{r.late}일 지연</b>
                    </>
                  ) : r.due ? (
                    <>
                      <br />
                      <span className="text-[11px]">{r.dueWord}</span>
                    </>
                  ) : null}
                </td>
                <td className={td}>
                  <b>{r.state}</b>
                  <br />
                  <span className="text-[11px]">{r.sub}</span>
                </td>
                <td className={td}>
                  {r.remain.length ? (
                    <ul>
                      {r.remain.map((x, j) => (
                        <li key={j}>{x}</li>
                      ))}
                    </ul>
                  ) : (
                    <span className="text-[11px]">—</span>
                  )}
                  {r.note && (
                    <p className="text-[10px] text-[#444]">{r.note}</p>
                  )}
                </td>
                {s.memo && <td className={td} />}
              </tr>
            ))}
          </tbody>
        </table>
        {s.incoming.length > 0 && (
          <p className="mt-1.5 text-[12px]">
            <b>입고 예정</b>{" "}
            {s.incoming.map((x, i) => (
              <span key={i}>
                {i > 0 ? " · " : ""}
                {x.when} <Plate v={x.plate} />
                {x.model ? ` ${x.model}` : ""}
                {x.kind === "업체 주문" ? "(업체)" : ""}
              </span>
            ))}
          </p>
        )}
        <p className="mt-1 text-[10px] text-[#444]">
          ▶ 지금 하는 작업(괄호 안은 작업자). 남은 작업: 우리 앱 작업 지시서의
          끝나지 않은 공정
          {s.rsc
            ? s.rsc.ok
              ? ` · 테크베이 차는 관제시스템 공정 진행 중의 파츠 × 작업에서 체크 안 된 작업(${hm(s.rsc.at)} 읽음, ${s.rsc.n}대)`
              : ` · ⚠ 관제시스템을 읽지 못해 테크베이 차도 우리 앱 공정으로 실었습니다(${s.rsc.error})`
            : ""}
        </p>
      </article>
    </FitPage>
  );
}

/** 인쇄 2쪽: 작업별 보기(대표 2026-12-05). 한 쪽에 맞춰 줄인다 */
export function BatchSheetView({ s }: { s: ShopSheet }) {
  const dow = DOW[new Date(`${s.today}T12:00:00+09:00`).getUTCDay()];
  if (!s.batch) return null;
  return (
    <FitPage>
      {/* data-keep-table: 화면용 표 꾸밈(제목 줄 고정 = 어두운 바탕, 휴대폰 카드)을 종이 양식에는 쓰지 않는다(대표 2026-12-05 2쪽 제목 줄이 검게 나옴) */}
      <article data-keep-table className="print-light mx-auto [print-color-adjust:exact] [-webkit-print-color-adjust:exact] max-w-[190mm] bg-white p-4 text-[13px] leading-snug text-black print:max-w-none print:p-0">
        <header className="flex items-end justify-between gap-3 border-b-4 border-black pb-1">
          <div>
            <h2 className="text-[22px] font-black leading-none">작업별 보기</h2>
            <p className="mt-1 text-[12px]">{s.shop} · 오늘 묶어 할 수 있는 일</p>
          </div>
          <div className="text-right">
            <p className="text-[16px] font-black leading-none">
              {s.today.replaceAll("-", ".")} ({dow})
            </p>
            <p className="mt-1 text-[11px]">{hm(s.at)} 출력 · 2쪽</p>
          </div>
        </header>
        <div className="mt-1">
          <BatchView b={s.batch} at={s.at} print />
        </div>
      </article>
    </FitPage>
  );
}
