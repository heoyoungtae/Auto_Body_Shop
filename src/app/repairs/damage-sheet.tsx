// 인쇄용 '손상 부위도' 쪽: 법정 서식(견적서·정비명세서)은 그대로 두고 그 뒤에 한 쪽 덧붙인다.
// 차 그림(번호·수리 방법 색)과 번호별 손상 부위(세부 부위)·위치·정도·수리 방법 표(손상 열은 대표 2026-12-17 지시로 뺌). 서식에 없는 참고 쪽임을 밝힌다.
// hideDetail(정책값 diagnosis.print_hide_detail, 처음 값 1 = 대표 2026-12-04 '위치와 정도는 감춰라'): 위치·정도 칸과 정도 설명·정도별 진하기를 뺀다.
import type { roDamage } from "@/db/schema";
import { cellsLabel, partLabel, type CarLook } from "@/modules/repair/body-map";
import { damageSeverity, hasSeverityBasis, isUnchecked, partName, SEVERITY_LABEL } from "@/modules/repair/rules";
import { perSubText, type SubInfo } from "@/modules/repair/detach-subs";
import { CarMap } from "./car-map";
import { PaperPage } from "../_fit-paper";
import { damageFills, damagePins, damageText, pinSubsOf, damageWorks, MethodLegend, viewOf } from "./damage-map";
import { decisionOf, tidyWorks, type Work, worksText } from "@/modules/repair/works";
import { workDefsNow } from "@/modules/repair/method-reg";

type Damage = typeof roDamage.$inferSelect;
const cell = "border border-black px-1.5 py-1";
const head = `${cell} bg-neutral-100 text-center font-medium`;

type Row = { key: string; ds: Damage[]; partText: string; methodText: string };
/**
 * 표 줄: 같은 부위 번호들(예: 1 앞범퍼·6 앞범퍼(가니시))은 한 줄로 합친다(대표 2026-12-17 '손상 부위도에서만 한 줄로').
 * 그림 번호·견적 번호는 그대로. 부위 칸 = 부위(세부 부위들), 수리 방법 = 부위 작업·(세부 부위 작업)
 * (세부 부위 작업은 구분자 뒤 괄호, 부위와 겹쳐도 괄호에 다시 적음). 결정 줄(외주·수리 안 함)은 합치지 않는다.
 */
export function sheetRows(damages: Damage[], subsOf?: Map<string, SubInfo>): Row[] {
  const groups: Damage[][] = [];
  for (const d of [...damages].sort((a, b) => a.seq - b.seq)) {
    const g = decisionOf(d) ? undefined : groups.find((x) => x[0].part === d.part && !decisionOf(x[0]));
    if (g) g.push(d);
    else groups.push([d]);
  }
  return groups.map((ds) => {
    const d0 = ds[0];
    const whole = ds.filter((d) => !d.subPart);
    // 세부 부위 칸과 괄호 안 작업은 같은 차례(대표 2026-12-17 "세 개면 세 개로"): 세부 부위 번호는 그 번호 작업, 견적 줄 세부 부위는 그 줄 작업
    const entries: { name: string; works: Work[] }[] = [];
    const add = (name: string, works: Work[]) => {
      const e = entries.find((x) => x.name === name);
      if (e) e.works = tidyWorks([...e.works, ...works]);
      else entries.push({ name, works: tidyWorks(works) });
    };
    const main = new Set<Work>();
    for (const d of ds) {
      const ws = damageWorks(d);
      const info = subsOf?.get(d.id);
      // 세부 부위 번호만 있는 묶음(부위 전체 번호 없음)은 그 번호가 곧 부위: 괄호 없이
      const asWhole = !d.subPart || !whole.length;
      if (d.subPart) add(d.subPart, asWhole ? [] : ws);
      if (asWhole) for (const w of ws) if (!info?.subOnly.includes(w)) main.add(w);
      info?.subs.forEach((n, i) => add(n, (info.perSub[i] ?? []).filter((w) => ws.includes(w))));
    }
    const names = entries.map((e) => e.name);
    const partText = names.length ? `${partLabel(d0.part)}(${names.join("·")})` : partName(d0.part, d0.subPart);
    if (decisionOf(d0)) return { key: d0.id, ds, partText, methodText: damageText(d0) };
    const defs = workDefsNow();
    const m = tidyWorks(main);
    const b = perSubText(entries.map((e) => e.works), (w) => worksText([w], defs));
    const methodText = !m.length && !b ? "작업 없음" : !b ? worksText(m, defs) : `${m.length ? `${worksText(m, defs)}·` : ""}(${b})`;
    return { key: ds.map((d) => d.id).join(","), ds, partText, methodText };
  });
}

export function DamageSheet({ damages, car, docNo, plateNo, carName, kind, hideDetail = false, paper = false, detachSubs }: { damages: Damage[]; car: CarLook; docNo: string; plateNo: string; carName: string; kind: "estimate" | "statement"; hideDetail?: boolean; /** A4 종이 모양·화면 맞춤(직원 인쇄 화면) */ paper?: boolean; /** 번호별 세부 부위·세부 부위에만 하는 작업(subsByDamage) */ detachSubs?: Map<string, SubInfo> }) {
  if (!damages.length) return null;
  const sheet = (
    <article data-keep-table className={`print-light print-page mx-auto max-w-[190mm] ${paper ? "" : "mt-6"} bg-white p-4 text-[11px] leading-snug text-black print:mt-0 print:max-w-none print:p-0`}>
      <h2 className="text-center text-lg font-bold tracking-[0.2em]">손상 부위도</h2>
      <p className="mt-1 text-center text-[10px]">
        {kind === "estimate" ? "견적서" : "정비명세서"} {docNo} 붙임 · {plateNo} {carName} · 법정 서식에 덧붙이는 참고 쪽입니다
      </p>
      <div className="mt-2">
        <CarMap label="손상 부위도" fills={damageFills(damages, false, hideDetail, pinSubsOf(detachSubs))} pins={damagePins(damages, pinSubsOf(detachSubs))} car={car} plain />
        <MethodLegend noSeverity={hideDetail} />
      </div>
      <table className="mt-2 w-full border-collapse">
        <thead>
          <tr>
            <td className={head}>번호</td>
            <td className={head}>손상 부위(세부 부위)</td>
            {!hideDetail && <td className={head}>위치</td>}
            {!hideDetail && <td className={head}>정도</td>}
            <td className={head}>{kind === "estimate" ? "수리 방법(견적)" : "수리 방법"}</td>
          </tr>
        </thead>
        <tbody>
          {sheetRows(damages, detachSubs).map((r) => (
            <tr key={r.key}>
              <td className={`${cell} text-center`}>{r.ds.map((d) => d.seq).join("·")}</td>
              <td className={cell}>{r.partText}</td>
              {!hideDetail && (
                <td className={cell}>
                  {r.ds
                    .map((d) => {
                      const v = viewOf(d);
                      return v ? cellsLabel(v, d.cells) : "부위 전체";
                    })
                    .join(" / ")}
                </td>
              )}
              {/* 사람이 아직 진단하지 않은 줄은 앱이 짐작한 정도를 찍지 않는다(대표 2026-12-10) */}
              {!hideDetail && <td className={`${cell} text-center`}>{r.ds.map((d) => (!isUnchecked(d) && hasSeverityBasis(d) ? SEVERITY_LABEL[damageSeverity(d)] : "")).filter(Boolean).join(" / ")}</td>}
              <td className={cell}>{r.methodText}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </article>
  );
  return paper ? <PaperPage>{sheet}</PaperPage> : sheet;
}
