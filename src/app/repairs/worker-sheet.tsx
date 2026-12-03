// 작업자용 견적표(대표 2026-12-02): 차에 붙여 두는 한 장. 금액은 하나도 싣지 않는다.
// 차량·수리 건·출고 약속, 차 그림(번호), 번호별 부위·위치·작업(한판·부분 도장 구분), 부품, 지시 사항만 크게.
import type { getEstimate } from "@/modules/repair/estimate";
import type { roDamage } from "@/db/schema";
import { cellsLabel, type CarLook } from "@/modules/repair/body-map";
import { PAINT_GRADES } from "@/modules/repair/labor";
import { METHODS, partName } from "@/modules/repair/rules";
import { CarMap } from "./car-map";
import { damageFills, damagePins, isPartPaint, viewOf } from "./damage-map";
import { lineMismatches, mismatchMsg } from "@/modules/repair/line-damage";

type Est = Awaited<ReturnType<typeof getEstimate>>;
type Line = Est["lines"][number];
type Damage = typeof roDamage.$inferSelect;

/** 작업자가 할 일로 보이는 줄만: 고객이 승인한 줄(승인 전 견적이면 모두), 도장 재료비 줄은 일이 아니라 뺀다 */
export function workerLines(e: Pick<Est, "status" | "lines">) {
  const answered = e.status === "accepted" || e.status === "partial";
  return e.lines.filter((l) => (answered ? l.approved === true : l.approved !== false) && !(l.laborCode ?? "").startsWith("MAT-"));
}

/** 줄 이름 + 도장 범위를 눈에 띄게(부분 도장·안쪽 도장·한판) */
function lineLabel(l: Line) {
  const code = l.laborCode ?? "";
  if (l.category === "part") return { text: `${l.name}${l.partCode ? ` · ${l.partCode}` : ""}${l.partNo ? ` · ${l.partNo}` : ""}${l.qty > 1 ? ` × ${l.qty}` : ""}`, tag: "부품" };
  // 도장 줄: 도색·부분도색, 범퍼 오버홀·복원 안의 도장 줄(코드로 안다, 항목 구분 8가지 대표 2026-12-02)
  const paintLine = l.category === "paint" || l.category === "spot" || ((l.category === "bumper" || l.category === "restore") && /^(PNT-|INR-|SPOT)/.test(code));
  if (!paintLine) return { text: l.name, tag: null };
  if (code.startsWith("INR-")) return { text: l.name, tag: "안쪽" };
  if (code.startsWith("SPOT-") || /부분\s*도장/.test(l.name)) return { text: l.name, tag: "부분" };
  return { text: l.name, tag: "한판" };
}

const TAG_CLASS: Record<string, string> = {
  한판: "bg-black text-white",
  부분: "border-2 border-black",
  안쪽: "border border-black",
  부품: "border border-dashed border-black",
};

function Work({ lines }: { lines: Line[] }) {
  return (
    <ul className="space-y-0.5 text-[17px]">
      {lines.map((l) => {
        const { text, tag } = lineLabel(l);
        return (
          <li key={l.id} className="flex items-baseline gap-1.5">
            {tag && <span className={`shrink-0 rounded px-1 text-[12px] font-bold leading-tight ${TAG_CLASS[tag]}`}>{tag}</span>}
            <span>{text}</span>
            {l.note && <span className="text-[12px] text-neutral-600">({l.note})</span>}
          </li>
        );
      })}
    </ul>
  );
}

export function WorkerSheet({ e, damages, car, dueDate, orderNote, printedAt }: { e: Est; damages: Damage[]; car: CarLook; dueDate: string | null; orderNote: string | null; printedAt: string }) {
  const lines = workerLines(e);
  const v = e.vehicle;
  const byDamage = new Map<string, Line[]>();
  for (const l of lines) if (l.damageId) byDamage.set(l.damageId, [...(byDamage.get(l.damageId) ?? []), l]);
  const shown = damages.filter((d) => byDamage.has(d.id));
  const loose = lines.filter((l) => !l.damageId || !shown.some((d) => d.id === l.damageId));
  // 인쇄 전 검사(대표 2026-12-03): 번호와 작업이 어긋난 줄이 있으면 크게 알린다
  const wrong = lineMismatches(lines, damages);
  const carName = [v.maker, v.model, v.generation].filter(Boolean).join(" ");
  const grade = PAINT_GRADES[e.paintGrade as keyof typeof PAINT_GRADES];
  const answered = e.status === "accepted" || e.status === "partial";
  const cell = "border border-black px-2 py-1.5 align-top";
  const head = "border border-black bg-neutral-100 px-2 py-1 text-center text-[13px] font-semibold";
  return (
    <article className="print-light mx-auto [print-color-adjust:exact] [-webkit-print-color-adjust:exact] max-w-[190mm] bg-white p-4 text-[15px] leading-snug text-black print:max-w-none print:p-0">
      <header className="flex items-start justify-between gap-3 border-b-4 border-black pb-2">
        <div className="min-w-0">
          <p className="text-[44px] font-black leading-none tracking-tight">{v.plateNo}</p>
          <p className="mt-1 text-[20px] font-bold">{carName || "차종 —"}</p>
          <p className="mt-0.5 text-[15px]">
            색상 코드 <b>{v.colorCode ?? "—"}</b>
            {grade ? ` · ${grade}` : ""} · {e.customer.name}
          </p>
        </div>
        <div className="shrink-0 text-right">
          <p className="text-[13px]">출고 약속</p>
          <p className="text-[28px] font-black leading-none">{dueDate ?? "—"}</p>
          <p className="mt-2 text-[13px]">
            수리 건 <b>{e.ro.docNo}</b>
          </p>
          <p className="text-[13px]">
            견적 {e.docNo}
            {e.rev > 1 ? ` (${e.rev}차)` : ""}
          </p>
        </div>
      </header>
      {wrong.length > 0 && (
        <div className="mt-2 border-4 border-black px-2 py-1 text-[14px]">
          <p className="font-black">⚠ 번호와 작업이 맞지 않는 줄이 {wrong.length}개 있습니다. 견적 화면에서 번호를 옮긴 뒤 다시 뽑으세요.</p>
          <ul className="list-disc pl-5 text-[13px]">
            {wrong.map((m) => (
              <li key={m.lineId}>{mismatchMsg(m)}</li>
            ))}
          </ul>
        </div>
      )}
      {!answered && <p className="mt-2 border-2 border-black px-2 py-1 text-[14px] font-bold">⚠ 고객 승인 전 견적입니다. 작업 범위가 바뀔 수 있습니다.</p>}
      {shown.length > 0 && (
        <div className="mt-2">
          <CarMap label="작업 부위" fills={damageFills(shown)} pins={damagePins(shown)} car={car} plain />
          <p className="text-[11px]">동그라미 = 한판 도장, 마름모 = 부분 도장. 번호는 아래 표의 번호입니다.</p>
        </div>
      )}
      <table className="mt-2 w-full border-collapse">
        <thead>
          <tr>
            <td className={`${head} w-[11mm]`}>번호</td>
            <td className={`${head} w-[52mm]`}>부위·위치</td>
            <td className={head}>작업</td>
            <td className={`${head} w-[12mm]`}>확인</td>
          </tr>
        </thead>
        <tbody>
          {shown.map((d) => {
            const view = viewOf(d);
            return (
              <tr key={d.id} className="break-inside-avoid">
                <td className={`${cell} text-center text-[22px] font-black`}>
                  <span className={isPartPaint(d) ? "inline-block rotate-45 border-2 border-black px-1" : ""}>
                    <span className={isPartPaint(d) ? "inline-block -rotate-45" : ""}>{d.seq}</span>
                  </span>
                </td>
                <td className={cell}>
                  <p className="text-[17px] font-bold">{partName(d.part, d.subPart)}</p>
                  <p className="text-[12px]">{view ? cellsLabel(view, d.cells) : "부위 전체"}</p>
                  <p className="text-[12px]">{METHODS[d.method as keyof typeof METHODS] ?? d.method}</p>
                </td>
                <td className={cell}>
                  <Work lines={byDamage.get(d.id) ?? []} />
                  {d.note && <p className="mt-0.5 text-[13px]">메모: {d.note}</p>}
                </td>
                <td className={cell} />
              </tr>
            );
          })}
          {loose.length > 0 && (
            <tr className="break-inside-avoid">
              <td className={`${cell} text-center`}>—</td>
              <td className={`${cell} font-bold`}>그 밖의 작업</td>
              <td className={cell}>
                <Work lines={loose} />
              </td>
              <td className={cell} />
            </tr>
          )}
          {!lines.length && (
            <tr>
              <td className={`${cell} text-center`} colSpan={4}>
                승인된 작업 항목이 없습니다.
              </td>
            </tr>
          )}
        </tbody>
      </table>
      {orderNote && (
        <p className="mt-2 border border-black px-2 py-1.5 text-[14px]">
          <b>지시 사항</b> {orderNote}
        </p>
      )}
      <p className="mt-2 text-right text-[11px]">작업자용(금액 없음) · {printedAt} 인쇄 · 견적이 바뀌면 다시 뽑아 붙이세요</p>
    </article>
  );
}
