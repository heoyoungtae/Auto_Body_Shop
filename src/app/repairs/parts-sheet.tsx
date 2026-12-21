// 작업자용 작업별 인쇄(파츠×작업, 대표 2026-12-05 "파츠 x 작업 바탕으로 한 작업자용 인쇄를 추가하라").
// 견적서 바탕 작업자용 견적표(worker-sheet.tsx)는 그대로 두고 따로 둔다. 금액 없음.
// 줄 = 관제 파츠(앞범퍼·차체·뒷범퍼…), 칸 = 작업(탈거·부품·판금·샌딩·조색/도장·장착). 할 칸은 □, 끝난 칸은 ✓와 끝낸 사람, 없는 칸은 회색.
// 차 단위 작업(외주·보정·재작업)은 아래 한 줄씩.
import { carText } from "@/modules/customer/generations";
import { lineLabeler } from "@/modules/repair/item-link";
import { Fragment } from "react";
import type { getEstimate } from "@/modules/repair/estimate";
import type { roDamage } from "@/db/schema";
import type { CarLook } from "@/modules/repair/body-map";
import { PAINT_GRADES } from "@/modules/repair/labor";
import { BODY_PART, CAR_TASKS, PART_TASKS, RSC_TASK_KEY, WHOLE_CAR, fitLineIds, partRows } from "@/modules/repair/parts-task";
import { processLabel, WORD_NOTE, workKind } from "@/modules/repair/work-rules";
import type { WmRow } from "@/modules/repair/work-map";
import type { BodyMark } from "@/modules/repair/rules";
import { paintText } from "@/modules/customer/paint-info";
import { sideText } from "@/modules/repair/side-words";
import { WorkMapPanel, SheetNum } from "./work-map-panel";
import { pinSubsOf } from "./damage-map";
import { subsByDamage } from "@/modules/repair/detach-subs";
import { FitPage } from "../_fit-page";
import { PaperPage } from "../_fit-paper";
import { workerLines } from "./worker-sheet";

/** 칸 머리 = 관제 작업 이름(탈거·부품·판금·샌딩·도장·장착). 조색/도장은 '도장'으로(대표 2026-12-12) */
const TASK_NAME: Record<string, string> = Object.fromEntries(
  Object.entries(RSC_TASK_KEY).map(([k, v]) => [v, v === "paint" ? "도장" : k]),
);

type Est = Awaited<ReturnType<typeof getEstimate>>;
type Damage = typeof roDamage.$inferSelect;
export type SheetCell = {
  part: string | null;
  process: string;
  lineIds: string[];
  done: boolean;
  who: string | null;
  auto?: boolean;
  /** 관제 파츠 번호·맡은 요청 글(같은 이름 파츠 '기타 부품 #1·#2' 줄 나누기) */
  rscPart?: number | null;
  rscTag?: string | null;
};

export function PartsSheet({
  e,
  damages,
  car,
  cells: rawCells,
  dueDate,
  orderNote,
  printedAt,
  fromOrder,
  wmap,
  marks = [],
  paper = false,
}: {
  /** 그림·파츠 번호(수리 건 작업 패널과 같은 계산, 대표 2026-12-12 "그림이미지 스타일을 작업 스타일로") */
  wmap: { rows: WmRow[]; damageState: Map<string, WmRow["state"]> } | null;
  marks?: BodyMark[];
  e: Est;
  damages: Damage[];
  car: CarLook;
  cells: SheetCell[];
  dueDate: string | null;
  orderNote: string | null;
  printedAt: string;
  /** 작업 지시서 칸(끝난 칸 표시)인지, 견적만으로 만든 칸인지 */ fromOrder: boolean;
  /** A4 종이 모양(메뉴가 보이는 인쇄 화면, 대표 2026-12-09 "화면 속에 넣어라") */ paper?: boolean;
}) {
  const v = e.vehicle;
  const lines = workerLines(e);
  // 작업항목 번호(②-1)를 앞에(대표 2026-12-06 번호 사슬)
  const noOf = lineLabeler(damages);
  const nameOf = new Map(
    lines.map((l) => [l.id, `${noOf(l)} ${sideText(l.name)}`]),
  );
  const numOf = new Map(lines.map((l) => [l.id, noOf(l)]));
  const lineOf = new Map(lines.map((l) => [l.id, l]));
  // 칸마다 그 작업에 맞는 견적 줄만(도어캐치 탈거·장착 칸에 도장 줄이 붙지 않게, 대표 2026-12-12)
  const kindOf = (id: string) => {
    const l = lineOf.get(id);
    return l ? workKind(l) : null;
  };
  const cells = rawCells.map((c) => ({ ...c, lineIds: fitLineIds(c.process, c.lineIds, kindOf) }));
  const shown = damages.filter((d) => lines.some((l) => l.damageId === d.id));
  // 세부 부위에만 하는 작업(도어 캐치/트림 탈부착 등)은 번호 옆 작은 점(대표 2026-12-21)
  const subs = pinSubsOf(subsByDamage(damages, lines, [v.maker, v.model, v.trim]));
  const carName = carText(v);
  const grade = PAINT_GRADES[e.paintGrade as keyof typeof PAINT_GRADES];
  const answered = e.status === "accepted" || e.status === "partial";
  // 작업 칸은 늘 여섯 가지 모두(대표 2026-12-12 "판금 칸이 없음"): 없는 작업은 회색
  const tasks = PART_TASKS;
  // 같은 이름 파츠가 여럿이면 관제처럼 '기타 부품 #1·#2·#3' 줄로 나누고, 줄마다 그 파츠 칸의 견적 줄만(대표 2026-12-12)
  // 줄 나누기·이름은 작업 패널 계산(workMapRows)과 같게 해서 그림 번호를 줄에 붙인다
  const parts = partRows(
    cells.filter((c) => c.part),
    (p) => (p === WHOLE_CAR ? BODY_PART : (p ?? "")),
  );
  const rowOf = new Map((wmap?.rows ?? []).map((r) => [r.key, r]));
  // 견적 항목 번호(①-1 …): 작은 글씨로 칸 아래에(대표 2026-12-12 "공정칸 하단에 해당 견적항목 번호")
  const nums = (ids: string[]) =>
    [...new Set(ids.map((id) => numOf.get(id)).filter((x): x is string => !!x))]
      .sort((a, b) => a.localeCompare(b, "ko", { numeric: true }));
  // 견적에 판금 줄이 있는데 그 파츠에 판금 칸이 없으면(관제에 판금 작업이 없을 때 등) 점선 □로 알린다
  const sheetLines = (rowCells: SheetCell[]) =>
    [...new Set(rowCells.flatMap((c) => c.lineIds))].filter((id) => {
      const l = lineOf.get(id);
      return !!l && workKind(l) === "sheet";
    });
  const carCells = cells.filter(
    (c) => !c.part && (CAR_TASKS as string[]).includes(c.process),
  );
  const cell = "border border-black px-1.5 py-1 align-top";
  const head =
    "border border-black bg-neutral-100 px-1 py-1 text-center text-[13px] font-semibold";
  const numLine = (ids: string[]) => {
    const n = nums(ids);
    return n.length ? (
      <p className="mt-0.5 text-[10px] leading-tight tracking-tighter">{n.join(" ")}</p>
    ) : null;
  };
  const box = (c: SheetCell | undefined, expect: string[] = []) =>
    !c ? (
      expect.length ? (
        <td className={`${cell} text-center`}>
          <span
            className="inline-block h-6 w-6 border-2 border-dashed border-black"
            title="견적에는 있지만 작업 칸이 없습니다"
          />
          {numLine(expect)}
        </td>
      ) : (
        <td className={`${cell} bg-neutral-200`} />
      )
    ) : (
      <td className={`${cell} text-center`}>
        {c.done ? (
          <>
            <span className="text-[22px] font-black leading-none">✓</span>
            <p className="text-[10px] leading-tight">
              {c.auto ? "관제 완료" : (c.who ?? "")}
            </p>
          </>
        ) : (
          <span className="inline-block h-6 w-6 border-2 border-black" />
        )}
        {numLine(c.lineIds)}
      </td>
    );
  const linesOf = (rowCells: SheetCell[]) =>
    [...new Set(rowCells.flatMap((c) => c.lineIds))]
      .map((id) => nameOf.get(id))
      .filter(Boolean) as string[];
  const sheet = (
    <FitPage group={`parts-${e.id}`}>
      <article
        data-keep-table
        className="print-light mx-auto [print-color-adjust:exact] [-webkit-print-color-adjust:exact] max-w-[190mm] bg-white p-4 text-[15px] leading-snug text-black print:max-w-none print:p-0"
      >
        <header className="flex items-start justify-between gap-3 border-b-4 border-black pb-2">
          <div className="min-w-0">
            <p className="text-[44px] font-black leading-none tracking-tight">
              {v.plateNo}
            </p>
            <p className="mt-1 text-[20px] font-bold">{carName || "차종 —"}</p>
            <p className="mt-0.5 text-[15px]">
              색상 코드 <b>{v.colorCode ?? "—"}</b>
              {paintText(v) ? ` · ${paintText(v)}` : ""}
              {grade ? ` · ${grade}` : ""} · {e.customer.name}
            </p>
          </div>
          <div className="shrink-0 text-right">
            <p className="text-[13px]">출고 약속</p>
            <p className="text-[28px] font-black leading-none">
              {dueDate ?? "—"}
            </p>
            <p className="mt-2 text-[13px]">
              수리 건 <b>{e.ro.docNo}</b>
            </p>
            <p className="text-[13px]">
              견적 {e.docNo}
              {e.rev > 1 ? ` (${e.rev}차)` : ""}
            </p>
          </div>
        </header>
        {!answered && (
          <p className="mt-2 border-2 border-black px-2 py-1 text-[14px] font-bold">
            ⚠ 고객 승인 전 견적입니다. 작업 범위가 바뀔 수 있습니다.
          </p>
        )}
        {shown.length > 0 && wmap && (
          <div className="mt-2">
            <WorkMapPanel
              sheet
              rows={wmap.rows}
              damageState={wmap.damageState}
              damages={shown}
              marks={marks}
              car={car}
              subs={subs}
            />
          </div>
        )}
        <table className="mt-2 w-full table-fixed border-collapse">
          <thead>
            <tr>
              <td className={`${head} w-[26mm]`}>파츠</td>
              <td className={head}>견적 내용</td>
              {tasks.map((t) => (
                <td key={t} className={`${head} w-[15mm] px-0 tracking-tighter`}>
                  {TASK_NAME[t] ?? processLabel(t)}
                </td>
              ))}
            </tr>
          </thead>
          <tbody>
            {parts.map((p) => (
              <tr key={p.key} className="break-inside-avoid">
                <td className={`${cell} text-center text-[18px] font-black`}>
                  {/* 늘 첫째 줄 번호(차체는 차체 딱지)·둘째 줄 이름, 가운데 정렬. 짧은 이름만 한 줄로 붙으면 줄마다 모양이 달라 보여서(대표 2026-12-12 "?") */}
                  <span className="flex flex-col items-center gap-0.5 leading-tight">
                    {/* 그림 번호 원과 같은 모양(작업 색 나눠 칠함, 대표 2026-12-15 "스타일을 동일하게") */}
                    {rowOf.get(p.key) && (rowOf.get(p.key)!.body || rowOf.get(p.key)!.seq != null) && (
                      <SheetNum r={rowOf.get(p.key)!} damages={damages} size={34} subs={subs} />
                    )}
                    <span className="break-keep">{p.name}</span>
                  </span>
                  {p.tag && (
                    <p className="mt-0.5 text-[12px] font-semibold leading-tight">
                      {p.tag}
                    </p>
                  )}
                </td>
                <td className={`${cell} text-[13px]`}>
                  {linesOf(p.cells).join(" · ")}
                </td>
                {tasks.map((t) => (
                  <Fragment key={t}>
                    {box(
                      p.cells.find((c) => c.process === t),
                      t === "sheet" ? sheetLines(p.cells) : [],
                    )}
                  </Fragment>
                ))}
              </tr>
            ))}
            {carCells.map((c, i) => (
              <tr key={`car-${i}`} className="break-inside-avoid">
                <td className={`${cell} font-bold`}>차 전체</td>
                <td className={`${cell} text-[13px]`}>
                  <b>{processLabel(c.process)}</b>{" "}
                  {c.lineIds
                    .map((id) => nameOf.get(id))
                    .filter(Boolean)
                    .join(" · ")}
                </td>
                {box(c)}
                {tasks.length > 1 && (
                  <td
                    className={`${cell} bg-neutral-200`}
                    colSpan={tasks.length - 1}
                  />
                )}
              </tr>
            ))}
            {!parts.length && !carCells.length && (
              <tr>
                <td
                  className={`${cell} text-center`}
                  colSpan={2 + Math.max(1, tasks.length)}
                >
                  작업 칸이 없습니다.
                </td>
              </tr>
            )}
          </tbody>
        </table>
        <p className="mt-1 text-[11px]">
          □ = 할 작업(끝나면 체크), ✓ = 앱에서 끝낸 작업, 회색 = 이 파츠에 없는
          작업, 점선 □ = 견적에는 있지만 작업 칸이 없는 작업. 칸 아래 번호 = 그
          작업의 견적 항목. 차례는 정해져 있지 않습니다.
        </p>
        <p className="text-[11px]">{WORD_NOTE}</p>
        {orderNote && (
          <p className="mt-2 whitespace-pre-line border border-black px-2 py-1.5 text-[14px]">
            <b>특이 사항</b> {orderNote}
          </p>
        )}
        <p className="mt-2 text-right text-[11px]">
          작업자용 작업별 ·{" "}
          {fromOrder
            ? "작업 지시서 칸 기준"
            : "견적으로 나눈 칸(작업 지시서 전)"}{" "}
          · {printedAt} 인쇄
        </p>
      </article>
    </FitPage>
  );
  return paper ? <PaperPage first>{sheet}</PaperPage> : sheet;
}
