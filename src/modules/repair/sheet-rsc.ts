// 작업자용 견적표에 관제 공정 함께 적기(대표 2026-12-07 "인쇄할 때 관제에서 읽어올 수 있으면 관제 공정을 표기").
// - 공정 칸이 관제와 짝지어졌을 때만(작업 지시서 파츠×작업 칸 중 관제 작업 번호가 하나라도 있음). 못 읽으면 지금처럼 인쇄.
// - 번호(부위)마다 그 번호 작업항목이 걸린 칸을 파츠별로 한 줄씩: '앞범퍼 ○탈착 ○샌딩 ○조색/도장 ○부착'.
// - 칸은 한 번만 적는다(진행표와 같음, 대표 2026-12-06 "중복해서 표시하지 않는다"): 뒤 번호에는 '①과 같은 칸 함께'.
import { partOrder } from "./parts-task";
import { PROCESSES } from "./work-rules";

/** 관제 화면 작업 이름(우리 공정 키 → 관제 이름). 없는 것은 우리 이름 */
const RSC_NAME: Record<string, string> = { detach: "탈착", parts: "부품", sheet: "판금", putty: "샌딩", paint: "조색/도장", assemble: "부착" };
export const taskName = (p: string) => RSC_NAME[p] ?? (p in PROCESSES ? PROCESSES[p as keyof typeof PROCESSES].label : p);

export type SheetStep = { id: string; seq: number; part: string | null; process: string; lineRoots: string[]; endedAt: Date | null; rscTaskId: number | null; stat?: string | null; panels?: number | null };
export type SheetTask = { name: string; done: boolean; /** 진행만·공통 N판·관제만 */ tag?: string };
export type SheetGroup = { part: string | null; tasks: SheetTask[] };
export type SheetRsc = { groups: SheetGroup[]; /** 앞 번호에 이미 적은 칸도 걸림: 그 번호(없으면 0 = 그 밖의 작업) */ sameAs: number[] };

/** 관제와 짝지은 공정인가(관제 작업 번호가 하나라도) */
export const rscReadable = (steps: readonly { rscTaskId: number | null }[]) => steps.some((s) => s.rscTaskId != null);

const tagOf = (s: SheetStep) => (s.stat === "follow" ? "진행만" : s.stat === "common" ? `공통${s.panels ? ` ${s.panels}판` : ""}` : s.stat === "rsc_only" ? "관제만" : undefined);

/**
 * 번호(진단 줄 id, 번호 없는 줄은 "loose")마다 적을 관제 공정.
 * rows: 견적표 차례대로의 번호와 그 번호 작업항목의 처음 줄 id(차수가 바뀌어도 같은 줄로 잇기 위해).
 * 어느 번호에도 안 걸린 칸은 "loose"(그 밖의 작업)에 둔다.
 */
export function sheetRsc(rows: readonly { key: string; seq: number | null; roots: string[] }[], steps: readonly SheetStep[]): Map<string, SheetRsc> {
  const out = new Map<string, SheetRsc>();
  const shownAt = new Map<string, number>();
  const live = steps.filter((s) => s.process !== "rework");
  const put = (key: string, mine: SheetStep[], same: number[]) => {
    const groups: SheetGroup[] = [];
    for (const s of [...mine].sort((a, b) => partOrder(a.part) - partOrder(b.part) || a.seq - b.seq)) {
      let g = groups.find((x) => x.part === s.part);
      if (!g) groups.push((g = { part: s.part, tasks: [] }));
      const tag = tagOf(s);
      g.tasks.push({ name: taskName(s.process), done: !!s.endedAt, ...(tag ? { tag } : {}) });
    }
    if (groups.length || same.length) out.set(key, { groups, sameAs: same });
  };
  const all = [...rows.filter((r) => r.key !== "loose"), { key: "loose", seq: null, roots: rows.find((r) => r.key === "loose")?.roots ?? [] }];
  for (const r of all) {
    const loose = r.key === "loose";
    const cs = live.filter((s) => s.lineRoots.some((x) => r.roots.includes(x)));
    // 그 밖의 작업 줄에는 어느 번호에도 안 걸린 칸까지 모두
    const mine = loose ? live.filter((s) => !shownAt.has(s.id)) : cs.filter((s) => !shownAt.has(s.id));
    const same = [...new Set(cs.filter((s) => shownAt.has(s.id)).map((s) => shownAt.get(s.id)!))].sort((a, b) => a - b);
    for (const s of mine) shownAt.set(s.id, r.seq ?? 0);
    put(r.key, mine, same);
  }
  return out;
}
