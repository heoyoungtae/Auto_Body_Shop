// 역량 단계를 고를 때 미치는 영향(대표 2026-12-06 "역량표를 작성할 때 미치는 영향을 알려 주도록").
// 화면(칸을 누르면 뜨는 창)이 단계 단추를 누를 때마다 바로 보여 준다. DB 없이 계산만 한다.

export type ImpactInput = {
  /** 직무 이름 */
  skill: string;
  /** 이 직무를 쓰는 작업(공정 이름). 비면 작업 배정에 쓰지 않음 */
  uses: string[];
  /** 최종 검사 자격 직무인가 */
  inspect: boolean;
  from: number;
  to: number;
  minSolo: number;
  mentorLevel: number;
  inspectorLevel: number;
  /** 작업 보드 '내가 할 수 있는 작업만'이 역량을 보나 */
  boardSolo: boolean;
  /** 이 사람이 맡아 아직 안 끝난 이 직무의 작업 수 */
  openSteps: number;
  /** 공장장 평가(대표 확인 뒤 반영) */
  needsConfirm: boolean;
};
export type Impact = { tone: "up" | "down" | "same" | "info"; text: string };

const lvText = (n: number) => (n ? `${n}단계` : "없음");

export function levelImpact(i: ImpactInput): Impact[] {
  const out: Impact[] = [];
  const cross = (need: number) => (i.from < need && i.to >= need ? "up" : i.from >= need && i.to < need ? "down" : null);
  if (i.from === i.to) out.push({ tone: "same", text: `지금과 같은 ${lvText(i.to)}입니다. 근거·평가일만 새로 남습니다.` });
  if (i.uses.length) {
    const what = i.uses.join("·");
    const solo = cross(i.minSolo);
    if (solo === "up") out.push({ tone: "up", text: `${what} 작업을 혼자 맡을 수 있게 됩니다(${i.minSolo}단계 이상).` });
    else if (solo === "down") out.push({ tone: "down", text: `${what} 작업을 혼자 맡지 못합니다. 맡을 때 공장장에게 알림이 가고, 공장장이 담당을 정할 때는 지도자(${i.mentorLevel}단계 이상)를 함께 정해야 합니다.` });
    else out.push({ tone: "info", text: i.to >= i.minSolo ? `${what} 작업을 ${i.from === i.to ? "" : "그대로 "}혼자 맡습니다.` : `${what} 작업은 ${i.from === i.to ? "" : "아직 "}혼자 못 맡습니다. 지도자(${i.mentorLevel}단계 이상)와 함께 맡고, 혼자 맡으려면 ${i.minSolo}단계가 필요합니다.` });
    if (i.boardSolo && solo) out.push({ tone: solo, text: `작업 보드 '내가 할 수 있는 작업만'에 ${what} 작업이 ${solo === "up" ? "보입니다" : "보이지 않습니다"}.` });
    const mentor = cross(i.mentorLevel);
    if (mentor) out.push({ tone: mentor, text: mentor === "up" ? `${what} 작업의 지도자로 정할 수 있게 됩니다(${i.mentorLevel}단계 이상).` : `${what} 작업의 지도자로 정할 수 없게 됩니다.` });
    if (solo === "down" && i.openSteps) out.push({ tone: "down", text: `지금 맡아 안 끝난 ${what} 작업 ${i.openSteps}건이 기준에 못 미치게 됩니다. 담당은 그대로 두고 막지 않습니다.` });
  }
  if (i.inspect) {
    const ins = cross(i.inspectorLevel);
    if (ins) out.push({ tone: ins, text: ins === "up" ? `최종 검사를 시작할 수 있게 됩니다(${i.inspectorLevel}단계 이상).` : `최종 검사를 시작할 수 없게 됩니다.` });
    else out.push({ tone: "info", text: i.to >= i.inspectorLevel ? "최종 검사를 할 수 있습니다." : `최종 검사는 ${i.inspectorLevel}단계부터 합니다.` });
  }
  if (!i.uses.length && !i.inspect) out.push({ tone: "info", text: "작업 배정에는 쓰지 않는 직무입니다. 기록·교육 계획에만 씁니다." });
  if (i.needsConfirm && i.from !== i.to) out.push({ tone: "info", text: "공장장 평가라서 대표가 확인한 뒤에 반영됩니다." });
  return out;
}
