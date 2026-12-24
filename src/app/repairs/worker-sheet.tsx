// 작업자용 견적표(대표 2026-12-02): 차에 붙여 두는 한 장. 금액은 하나도 싣지 않는다.
// 차량·수리 건·출고 약속, 차 그림(번호), 번호별 부위·위치·작업(한판·부분 도장 구분), 부품, 지시 사항만 크게.
import { carText } from "@/modules/customer/generations";
import type { getEstimate } from "@/modules/repair/estimate";
import type { roDamage } from "@/db/schema";
import type { CarLook } from "@/modules/repair/body-map";
import type { TextRules } from "@/modules/repair/damage-text";
import { PAINT_GRADES } from "@/modules/repair/labor";
import { partName } from "@/modules/repair/rules";
import { CarMap } from "./car-map";
import { paintText } from "@/modules/customer/paint-info";
import { FitPage } from "../_fit-page";
import { PageNo } from "../_pages";
import { PaperPage } from "../_fit-paper";
import { DamageNo, damageFills, damagePins, pinSubsOf, SheetLegend } from "./damage-map";
import { subsByDamage } from "@/modules/repair/detach-subs";
import { lineMismatches, mismatchMsg } from "@/modules/repair/line-damage";
import { sideText } from "@/modules/repair/side-words";
import { lineNo } from "@/modules/repair/item-link";
import type { SheetRsc } from "@/modules/repair/sheet-rsc";
import { circled } from "@/modules/repair/damage-text";

/** 한 쪽에 넣을 작업 줄 수. 다 합쳐 ONE_PAGE_UNITS 이하면 한 장(FitPage 가 줄여 맞춤).
 * 넘으면 쪽마다 머리·차 그림을 다시 넣고(대표 2026-12-04) 쪽당 PAGE_UNITS 안팎으로 고르게 나눈다.
 * 모든 쪽은 같은 비율로 줄여 글씨 크기가 같다(FitPage group) */
const ONE_PAGE_UNITS = 34;
const PAGE_UNITS = 26;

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
  const name = sideText(l.name);
  if (l.category === "part") return { text: `${name}${l.partCode ? ` · ${l.partCode}` : ""}${l.partNo ? ` · ${l.partNo}` : ""}${l.qty > 1 ? ` × ${l.qty}` : ""}`, tag: "부품" };
  // 도장 줄: 도색·부분도색, 범퍼 오버홀·복원 안의 도장 줄(코드로 안다, 항목 구분 8가지 대표 2026-12-02)
  const paintLine = l.category === "paint" || l.category === "spot" || ((l.category === "bumper" || l.category === "restore") && /^(PNT-|INR-|SPOT)/.test(code));
  if (!paintLine) return { text: name, tag: null };
  if (code.startsWith("INR-")) return { text: name, tag: "안쪽" };
  if (code.startsWith("SPOT-") || /부분\s*도장/.test(l.name)) return { text: name, tag: "부분" };
  return { text: name, tag: "한판" };
}

const TAG_CLASS: Record<string, string> = {
  한판: "bg-black text-white",
  부분: "border-2 border-black",
  안쪽: "border border-black",
  부품: "border border-dashed border-black",
};

/** 작업자용 종이에는 돈 이야기(한 부위 탈부착 상한으로 줄인 금액) 메모를 싣지 않는다(대표 2026-12-23) */
function workerNote(note: string | null | undefined) {
  if (!note || /탈부착 상한/.test(note) || note.startsWith("배운 줄")) return null;
  return note;
}

function Work({ lines, seq }: { lines: Line[]; /** 부위 번호(없으면 '기') — 작업항목 번호 ②-1(대표 2026-12-06) */ seq: number | null }) {
  return (
    <ul className="space-y-0.5 text-[17px]">
      {lines.map((l) => {
        const { text, tag } = lineLabel(l);
        return (
          <li key={l.id} className="flex items-baseline gap-1.5">
            <span className="shrink-0 text-[13px] font-bold">{lineNo(seq, l.subNo)}</span>
            {tag && <span className={`shrink-0 rounded px-1 text-[12px] font-bold leading-tight ${TAG_CLASS[tag]}`}>{tag}</span>}
            <span>{text}</span>
            {workerNote(l.note) && <span className="text-[12px] text-neutral-600">({workerNote(l.note)})</span>}
          </li>
        );
      })}
    </ul>
  );
}

/** 관제 공정 칸(대표 2026-12-07): 파츠마다 한 줄 '앞범퍼 ○탈거 ○샌딩 ○조색/도장 ○장착', 이미 앞 번호에 적은 칸은 '① 칸과 함께' */
function RscWork({ r }: { r: SheetRsc | undefined }) {
  if (!r) return null;
  return (
    <ul className="space-y-0.5 text-[13px] leading-snug">
      {r.groups.map((g) => (
        <li key={g.part ?? "-"}>
          {g.part && <b className="mr-1">{g.part}</b>}
          {g.tasks.map((t, i) => (
            <span key={i} className="mr-1 inline-block">
              {t.done ? "✓" : "○"}
              {t.name}
              {t.tag && <span className="text-[10px] text-neutral-600">({t.tag})</span>}
            </span>
          ))}
        </li>
      ))}
      {r.sameAs.length > 0 && <li className="text-[12px] text-neutral-600">{r.sameAs.map((n) => (n ? circled(n) : "그 밖의 작업")).join("·")} 칸과 함께</li>}
    </ul>
  );
}

export function WorkerSheet({ e, damages, car, dueDate, orderNote, printedAt, words, tags = {}, rsc, paper = false }: { e: Est; damages: Damage[]; car: CarLook; dueDate: string | null; orderNote: string | null; printedAt: string; /** 부위 낱말표(설정 › 테크베이 › 부위 이름) */ words?: TextRules; /** 진단 줄 id → 꼬리표(요3·추1) */ tags?: Record<string, string>; /** 관제에서 읽은 공정(번호 → 칸). 없으면 칸을 싣지 않는다 */ rsc?: Map<string, SheetRsc> | null; /** 쪽마다 A4 종이 모양(메뉴가 보이는 인쇄 화면, 대표 2026-12-09 "화면 속에 넣어라") */ paper?: boolean }) {
  const lines = workerLines(e);
  const v = e.vehicle;
  const byDamage = new Map<string, Line[]>();
  for (const l of lines) if (l.damageId) byDamage.set(l.damageId, [...(byDamage.get(l.damageId) ?? []), l]);
  const shown = damages.filter((d) => byDamage.has(d.id));
  const loose = lines.filter((l) => !l.damageId || !shown.some((d) => d.id === l.damageId));
  // 인쇄 전 검사(대표 2026-12-03): 번호와 작업이 어긋난 줄이 있으면 크게 알린다
  const wrong = lineMismatches(lines, damages, words);
  const carName = carText(v);
  // 세부 부위에만 하는 작업(도어 캐치/트림 탈부착 등)은 번호 옆 작은 점(대표 2026-12-21)
  const subs = pinSubsOf(subsByDamage(damages, lines, [v.maker, v.model, v.trim, carName]));
  const grade = PAINT_GRADES[e.paintGrade as keyof typeof PAINT_GRADES];
  const answered = e.status === "accepted" || e.status === "partial";
  const cell = "border border-black px-2 py-1.5 align-top";
  const head = "border border-black bg-neutral-100 px-2 py-1 text-center text-[13px] font-semibold";
  // 쪽 나누기(대표 2026-12-04): 줄 수(작업 줄 수)로 재어 넘치면 같은 양식으로 다음 쪽, '1/2쪽' 표시. 차 그림은 첫 쪽에만
  type Row = { key: string; d: Damage | null; work: Line[] };
  const withRsc = !!rsc && rsc.size > 0;
  const rows: Row[] = [...shown.map((d) => ({ key: d.id, d, work: byDamage.get(d.id) ?? [] })), ...(loose.length || rsc?.has("loose") ? [{ key: "loose", d: null, work: loose }] : [])];
  // 관제 공정은 옆 칸이라 줄 높이는 작업 줄과 공정 줄 중 많은 쪽
  const rscLines = (key: string) => {
    const r = rsc?.get(key);
    return r ? r.groups.length + (r.sameAs.length ? 0.6 : 0) : 0;
  };
  const unitsOf = (r: Row) => Math.max(1, r.work.length, rscLines(r.key)) + 0.5;
  const total = rows.reduce((a, r) => a + unitsOf(r), 0);
  // 쪽마다 머리·차 그림이 같이 들어가므로 쪽당 넣을 양은 같다(PAGE_UNITS). 쪽 수를 정한 뒤 고르게 나눈다
  const n = Math.max(1, Math.ceil(total / (total <= ONE_PAGE_UNITS ? Infinity : PAGE_UNITS)));
  const target = total / n;
  const pages: Row[][] = [[]];
  let used = 0;
  for (const r of rows) {
    const units = unitsOf(r);
    if (pages.length < n && pages[pages.length - 1].length && used + units / 2 > target) {
      pages.push([]);
      used = 0;
    }
    pages[pages.length - 1].push(r);
    used += units;
  }
  const of = pages.length;
  return (
    <>
      {pages.map((page, i) => {
        const no = i + 1;
        const sheet = (
          <FitPage key={no} className={no > 1 ? (paper ? "print-page" : "print-page mt-6 print:mt-0") : ""} group={`worker-${e.id}`}>
            <article data-keep-table className="print-light mx-auto [print-color-adjust:exact] [-webkit-print-color-adjust:exact] max-w-[190mm] bg-white p-4 text-[15px] leading-snug text-black print:max-w-none print:p-0">
              <header className="flex items-start justify-between gap-3 border-b-4 border-black pb-2">
                <div className="min-w-0">
                  <p className="text-[44px] font-black leading-none tracking-tight">{v.plateNo}</p>
                  <p className="mt-1 text-[20px] font-bold">{carName || "차종 —"}</p>
                  <p className="mt-0.5 text-[15px]">
                    색상 코드 <b>{v.colorCode ?? "—"}</b>
                    {paintText(v) ? ` · ${paintText(v)}` : ""}
                    {grade ? ` · ${grade}` : ""} · {e.customer.name}
                  </p>
                </div>
                <div className="shrink-0 text-right">
                  <PageNo no={no} of={of} className="text-[18px]" />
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
              {no === 1 && wrong.length > 0 && (
                <div className="mt-2 border-4 border-black px-2 py-1 text-[14px] print:hidden">
                  <p className="font-black">⚠ 번호와 작업이 맞지 않는 줄이 {wrong.length}개 있습니다. 견적 화면에서 번호를 옮긴 뒤 다시 뽑으세요. (이 안내는 화면에만 보이고 인쇄되지 않습니다)</p>
                  <ul className="list-disc pl-5 text-[13px]">
                    {wrong.map((m) => (
                      <li key={m.lineId}>{mismatchMsg(m)}</li>
                    ))}
                  </ul>
                </div>
              )}
              {no === 1 && !answered && <p className="mt-2 border-2 border-black px-2 py-1 text-[14px] font-bold">⚠ 고객 승인 전 견적입니다. 작업 범위가 바뀔 수 있습니다.</p>}
              {shown.length > 0 && (
                <div className="mt-2">
                  <CarMap label="작업 부위" fills={damageFills(shown, false, false, subs)} pins={damagePins(shown, subs)} car={car} plain />
                  {/* 범례(대표 2026-12-15 "범례 추가하라"): 작업별 종이와 같은 모양 */}
                  <SheetLegend list={shown} />
                </div>
              )}
              <table className="mt-2 w-full border-collapse">
                <thead>
                  <tr>
                    <td className={`${head} w-[11mm]`}>번호</td>
                    <td className={`${head} ${withRsc ? "w-[30mm]" : "w-[52mm]"}`}>부위·위치</td>
                    <td className={head}>작업</td>
                    {withRsc && <td className={`${head} w-[70mm]`}>관제 공정</td>}
                    <td className={`${head} w-[12mm]`}>확인</td>
                  </tr>
                </thead>
                <tbody>
                  {page.map(({ key, d, work }) =>
                    d ? (
                      <tr key={key} className="break-inside-avoid">
                        <td className={`${cell} text-center text-[22px] font-black`}>
                          {/* 그림 번호와 같은 모양(작업 색 나눠 칠함·부분 도장 마름모, 대표 2026-12-12 "이런 식의 마름모도 바꾸지?") */}
                          <span className="inline-flex justify-center">
                            <DamageNo d={d} seq={d.seq} size={36} sub={subs[d.id]} />
                          </span>
                          {tags[d.id] && <span className="block text-[12px] font-bold leading-tight">{tags[d.id]}</span>}
                        </td>
                        <td className={cell}>
                          {/* 위치·수리 방법 작은 글씨는 싣지 않는다(대표 2026-12-03) */}
                          <p className="text-[17px] font-bold">{partName(d.part, d.subPart)}</p>
                        </td>
                        <td className={cell}>
                          {/* 진단 메모(테크베이 요청 문구 등)는 싣지 않는다(대표 2026-12-03) */}
                          <Work lines={work} seq={d.seq} />
                        </td>
                        {withRsc && (
                          <td className={cell}>
                            <RscWork r={rsc!.get(key)} />
                          </td>
                        )}
                        <td className={cell} />
                      </tr>
                    ) : (
                      <tr key={key} className="break-inside-avoid">
                        <td className={`${cell} text-center`}>—</td>
                        <td className={`${cell} font-bold`}>그 밖의 작업</td>
                        <td className={cell}>
                          <Work lines={work} seq={null} />
                        </td>
                        {withRsc && (
                          <td className={cell}>
                            <RscWork r={rsc!.get(key)} />
                          </td>
                        )}
                        <td className={cell} />
                      </tr>
                    ),
                  )}
                  {!lines.length && (
                    <tr>
                      <td className={`${cell} text-center`} colSpan={withRsc ? 5 : 4}>
                        승인된 작업 항목이 없습니다.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
              {no === of && orderNote && (
                <p className="mt-2 whitespace-pre-line border border-black px-2 py-1.5 text-[14px]">
                  <b>특이 사항</b> {orderNote}
                </p>
              )}
              <p className="mt-2 text-right text-[11px]">
                {no < of ? `다음 쪽에 이어집니다 (${no}/${of}쪽) · ` : of > 1 ? `${no}/${of}쪽 · ` : ""}작업자용 · {printedAt} 인쇄 · 견적이 바뀌면 다시 뽑아 붙이세요
              </p>
            </article>
          </FitPage>
        );
        return paper ? (
          <PaperPage key={no} first={no === 1}>
            {sheet}
          </PaperPage>
        ) : (
          sheet
        );
      })}
    </>
  );
}
