// 인쇄용 '손상 부위도' 쪽: 법정 서식(견적서·정비명세서)은 그대로 두고 그 뒤에 한 쪽 덧붙인다.
// 차 그림(번호·수리 방법 색)과 번호별 부위·위치·손상·정도·수리 방법 표. 서식에 없는 참고 쪽임을 밝힌다.
// hideDetail(정책값 diagnosis.print_hide_detail, 처음 값 1 = 대표 2026-12-04 '위치와 정도는 감춰라'): 위치·정도 칸과 정도 설명·정도별 진하기를 뺀다.
import type { roDamage } from "@/db/schema";
import { cellsLabel, partLabel, type CarLook } from "@/modules/repair/body-map";
import { DAMAGE_KINDS, damageSeverity, hasSeverityBasis, isUnchecked, partName, SEVERITY_LABEL } from "@/modules/repair/rules";
import type { SubInfo } from "@/modules/repair/detach-subs";
import { CarMap } from "./car-map";
import { PaperPage } from "../_fit-paper";
import { damageFills, damagePins, damageTextSubs, MethodLegend, viewOf } from "./damage-map";

type Damage = typeof roDamage.$inferSelect;
const cell = "border border-black px-1.5 py-1";
const head = `${cell} bg-neutral-100 text-center font-medium`;

export function DamageSheet({ damages, car, docNo, plateNo, carName, kind, hideDetail = false, paper = false, detachSubs }: { damages: Damage[]; car: CarLook; docNo: string; plateNo: string; carName: string; kind: "estimate" | "statement"; hideDetail?: boolean; /** A4 종이 모양·화면 맞춤(직원 인쇄 화면) */ paper?: boolean; /** 번호별 세부 부위·세부 부위에만 하는 작업(subsByDamage) */ detachSubs?: Map<string, SubInfo> }) {
  if (!damages.length) return null;
  const sheet = (
    <article data-keep-table className={`print-light print-page mx-auto max-w-[190mm] ${paper ? "" : "mt-6"} bg-white p-4 text-[11px] leading-snug text-black print:mt-0 print:max-w-none print:p-0`}>
      <h2 className="text-center text-lg font-bold tracking-[0.2em]">손상 부위도</h2>
      <p className="mt-1 text-center text-[10px]">
        {kind === "estimate" ? "견적서" : "정비명세서"} {docNo} 붙임 · {plateNo} {carName} · 법정 서식에 덧붙이는 참고 쪽입니다
      </p>
      <div className="mt-2">
        <CarMap label="손상 부위도" fills={damageFills(damages, false, hideDetail)} pins={damagePins(damages)} car={car} plain />
        <MethodLegend noSeverity={hideDetail} />
      </div>
      <table className="mt-2 w-full border-collapse">
        <thead>
          <tr>
            <td className={head}>번호</td>
            <td className={head}>부위(세부 부위)</td>
            {!hideDetail && <td className={head}>위치</td>}
            <td className={head}>손상</td>
            {!hideDetail && <td className={head}>정도</td>}
            <td className={head}>{kind === "estimate" ? "수리 방법(견적)" : "수리 방법"}</td>
          </tr>
        </thead>
        <tbody>
          {damages.map((d) => {
            const v = viewOf(d);
            const sub = detachSubs?.get(d.id);
            return (
              <tr key={d.id}>
                <td className={`${cell} text-center`}>{d.seq}</td>
                <td className={cell}>{(() => {
                  // 부위(세부 부위): 진단 줄 세부 부위 + 견적 줄에만 나오는 세부 부위(캐치/트림/미러 등)
                  const subs = [...new Set([d.subPart, ...(sub?.subs ?? [])].filter((x): x is string => !!x))];
                  return subs.length ? `${partLabel(d.part)}(${subs.join("·")})` : partName(d.part, d.subPart);
                })()}</td>
                {!hideDetail && <td className={cell}>{v ? cellsLabel(v, d.cells) : "부위 전체"}</td>}
                {/* 사람이 아직 진단하지 않은 줄은 앱이 짐작한 손상 종류·정도를 찍지 않는다(대표 2026-12-10) */}
                <td className={cell}>
                  {isUnchecked(d) ? "" : (DAMAGE_KINDS[d.kind as keyof typeof DAMAGE_KINDS] ?? d.kind)}
                  {d.sizeCm ? ` ${d.sizeCm}cm` : ""}
                </td>
                {!hideDetail && <td className={`${cell} text-center`}>{!isUnchecked(d) && hasSeverityBasis(d) ? SEVERITY_LABEL[damageSeverity(d)] : ""}</td>}
                <td className={cell}>{damageTextSubs(d, sub?.subOnly)}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </article>
  );
  return paper ? <PaperPage>{sheet}</PaperPage> : sheet;
}
