// 수리 건 '작업' 패널 차 그림·탈부착·파츠별 진행표(대표 2026-12-07 "작업에 떼어낸 부품도 그려 넣을 수 있나? 작업진행 위치 작업자 등의 정보도 한눈에").
// 대표가 정한 모양:
// - 차 그림 = 차체. 탈부착 파츠를 떼어 낸 자리는 빗금이고 그 위에는 파츠 번호가 아니라 '차체' 표시를 붙인다.
// - 탈부착이 없는 부위(예: 차에 붙은 채 판금하는 앞펜더)는 여전히 차 그림에 번호·진행 색으로.
// - 탈부착은 차 그림 밖에 따로 그린다(PC 오른쪽 세로 칸, 휴대폰 아래).
// - 견적 항목이 기준: 견적 줄에 탈부착(또는 교체)이 있어야 탈부착. 견적에 없는데 관제에만 탈거·장착이 있으면 탈부착으로 보지 않는다.
//   어떤 견적 줄 종류를 탈부착으로 볼지는 설정 › 작업·검사 기준 › 파츠×작업(detachKinds, 처음 값 탈부착·부품 교환).
// 순수 계산만 둔다(화면·DB 없음).
import { fitLineIds, lampSet, lineKey, NAMED_BY_LINE, setHalfName, PART_TASKS, BODY_PART, WHOLE_CAR, partRows, type LineKind } from "./parts-task";
import { workKind, type Process } from "./work-rules";
import { partName } from "./body-map";

export type WmCell = {
  id: string;
  part: string | null;
  process: string;
  lineIds: string[];
  startedAt: Date | null;
  endedAt: Date | null;
  /** 칸을 잡은(또는 끝낸) 사람 이름 */
  who: string | null;
  /** 칸의 작업장 이름 */
  place: string | null;
  stat: string | null;
  /** 관제 파츠 번호(같은 이름 파츠를 ①·② 줄로 나눔) */
  rscPart?: number | null;
  rscTag?: string | null;
  /** 관제에 있는 파츠의 칸(관제 작업과 이어짐). 이런 파츠 줄은 이름을 관제에서 받는다(대표 2026-12-15 우리 앱 기준, 12-25 335부1065) */
  rsc?: boolean;
};
export type WmLine = { id: string; damageId: string | null; name: string; category: string; laborCode: string | null; subNo?: number | null };
export type WmDamage = { id: string; seq: number; part: string; subPart: string | null };

/** 칸 하나의 모양: normal=보통, follow=차체 탈거·장착(진행만), extra=견적에 탈부착 없는 탈거·장착(관제만) */
export type WmTask = { state: "wait" | "doing" | "done"; who: string | null; mark: "normal" | "follow" | "extra"; since: Date | null };
export type WmRow = {
  key: string;
  /** 관제 파츠 이름(앞범퍼·차체·가니쉬·기타 부품 …) */
  rscPart: string;
  name: string;
  /** 작업항목(②-1 …) */
  sub: string;
  /** 줄 번호(진단 번호). 차체는 null */
  seq: number | null;
  damageIds: string[];
  /** 차체 줄에 제 일(판금·도장 …)이 없고 떼는 파츠 때문에 탈거·장착만 있을 때, 그 탈거·장착 줄의 진단 줄(차체 번호로 쓴다, 대표 2026-12-15 "차체 배지는 번호로") */
  viaIds?: string[];
  body: boolean;
  /** 견적 기준 탈부착 파츠 */
  detach: boolean;
  /** 지금 떼어 있음(탈거 시작 ~ 장착 끝 전) */
  off: boolean;
  /** 차 그림에서 이 파츠 자리(빗금·따로 그린 그림). 그림에 구역이 없는 작은 부품은 null */
  mapPart: string | null;
  /** 차 그림에 구역이 없는 작은 부품 종류(가니쉬·캐치·몰딩 …, parts-task SMALL) — 종류별 그림으로 그린다 */
  smallKind: string | null;
  /** 작은 부품이 붙어 있던 차 그림 부위(예: 조수석 뒷도어의 도어캐치 → r_r_door). 뗀 동안 그 부위 안 작은 자리에 빗금+차체(대표 2026-12-07) */
  spotPart: string | null;
  tasks: Partial<Record<Process, WmTask>>;
  state: "wait" | "doing" | "done";
  /** 지금 하는 작업(또는 다음 작업) */
  now: { process: Process; doing: boolean; since: Date | null } | null;
  who: string | null;
  place: string | null;
};
/** 표 아래 '최종 검사' 한 줄: 검사 전 · 검사 중(검사자) · 합격/불합격(검사자·날짜) · 건너뜀(간소화) */
export type WmInspect =
  | { kind: "before" }
  | { kind: "skipped" }
  | { kind: "doing" | "pass" | "fail"; round: number; who: string | null; at: Date | null };

/** 최종 검사 상태 고르기: 마지막 회차가 있으면 그것, 없으면 작업이 다 끝나 출고 대기 이후면 건너뜀 */
export function inspectState(
  rounds: { round: number; who: string | null; result: string | null; startedAt: Date; judgedAt: Date | null }[],
  roStatus: string,
): WmInspect {
  const last = [...rounds].sort((a, b) => b.round - a.round)[0];
  if (last) return { kind: last.result === "pass" ? "pass" : last.result === "fail" ? "fail" : "doing", round: last.round, who: last.who, at: last.judgedAt ?? last.startedAt };
  return roStatus === "ready" || roStatus === "delivered" ? { kind: "skipped" } : { kind: "before" };
}

export type WorkMapCfg = { detachKinds: LineKind[] };
export const DEFAULT_DETACH_KINDS: LineKind[] = ["detach", "part"];

const isBodyPart = (p: string) => p === BODY_PART || p === WHOLE_CAR;
const DETACH_LIKE = new Set(["detach", "assemble"]);

function cellState(c: WmCell): WmTask["state"] {
  return c.endedAt ? "done" : c.startedAt ? "doing" : "wait";
}

/** 칸마다 그 칸 작업에 맞는 견적 줄만 남긴다(fitLineIds, 대표 2026-12-12) */
export function fitCells<C extends { process: string; lineIds: string[] }>(cells: C[], lines: WmLine[]): C[] {
  const lineOf = new Map(lines.map((l) => [l.id, l]));
  const kindOf = (id: string) => {
    const l = lineOf.get(id);
    return l ? workKind(l) : null;
  };
  return cells.map((c) => ({ ...c, lineIds: fitLineIds(c.process, c.lineIds, kindOf) }));
}

/** 파츠별 줄(관제 파츠 차례: 앞범퍼·차체·뒷범퍼 …는 부른 쪽이 정함). 차 단위 칸(외주·보정·재작업)은 넣지 않는다 */
export function workMapRows(
  cells: WmCell[],
  lines: WmLine[],
  damages: WmDamage[],
  cfg: WorkMapCfg,
  opts: { rscPlace?: ReadonlyMap<string, string>; label?: (l: WmLine) => string; small?: Record<string, string[]> } = {},
): WmRow[] {
  cells = fitCells(cells, lines);
  const lineOf = new Map(lines.map((l) => [l.id, l]));
  const dmOf = new Map(damages.map((d) => [d.id, d]));
  // 같은 이름 파츠가 여럿이면(관제 '도어캐치' 2개 등) 줄을 ①·②로 나눈다(대표 2026-12-11)
  const groups = partRows(
    cells.filter((c) => c.part && (PART_TASKS as string[]).includes(c.process)),
    (p) => (p === WHOLE_CAR ? BODY_PART : (p ?? "")),
  );
  const rows: WmRow[] = [];
  for (const g of groups) {
    const part = g.part;
    const cs = g.cells;
    const nth = g.name !== g.part ? g.name.slice(g.part.length) : "";
    const body = isBodyPart(part);
    const ids = [...new Set(cs.flatMap((c) => c.lineIds))];
    // 뒷범퍼/리어램프 세트 줄은 이 파츠 쪽 이름으로(범퍼 파츠 = 뒷범퍼 탈부착, 그 밖 = 리어램프(양쪽) 탈부착)
    const setTag = (body ? null : ids.map((i) => lampSet(lineOf.get(i)?.name ?? "")).find(Boolean)) ?? null;
    const ls = ids.map((i) => lineOf.get(i)).filter((l): l is WmLine => !!l).map((l) => (lampSet(l.name) ? { ...l, name: setHalfName(l.name, part) } : l));
    const kinds = ls.map((l) => workKind(l));
    const detach = !body && kinds.some((k) => cfg.detachKinds.includes(k));
    // 이 파츠의 진단 줄: 차체는 차체 칸의 '본 일'(탈거·장착 말고) 줄만 센다(떼는 파츠 줄이 이어져 있어서)
    const ownLines = body ? ls.filter((l) => cs.some((c) => !DETACH_LIKE.has(c.process) && c.lineIds.includes(l.id))) : ls;
    const dms = [...new Set(ownLines.map((l) => l.damageId).filter((x): x is string => !!x))]
      .map((i) => dmOf.get(i))
      .filter((d): d is WmDamage => !!d)
      .sort((a, b) => a.seq - b.seq);
    const tasks: WmRow["tasks"] = {};
    for (const p of PART_TASKS) {
      const c = cs.find((x) => x.process === p);
      if (!c) continue;
      const mark: WmTask["mark"] = DETACH_LIKE.has(p) ? (body ? (c.stat === "follow" ? "follow" : "normal") : detach ? "normal" : "extra") : "normal";
      tasks[p] = { state: cellState(c), who: c.who, mark, since: c.startedAt };
    }
    // 진행은 '진행만'·'견적에 없음' 칸을 빼고 센다(차체는 탈거·장착뿐이면 그것으로)
    const own = PART_TASKS.filter((p) => tasks[p] && tasks[p]!.mark === "normal");
    const counted = own.length ? own : PART_TASKS.filter((p) => tasks[p]);
    const states = counted.map((p) => tasks[p]!.state);
    const state: WmRow["state"] = states.length && states.every((s) => s === "done") ? "done" : states.some((s) => s !== "wait") ? "doing" : "wait";
    const active = counted.find((p) => tasks[p]!.state === "doing");
    const next = counted.find((p) => tasks[p]!.state === "wait");
    const now = active ? { process: active, doing: true, since: tasks[active]!.since } : next ? { process: next, doing: false, since: null } : null;
    const lastDone = [...cs].filter((c) => c.endedAt).sort((a, b) => b.endedAt!.getTime() - a.endedAt!.getTime())[0];
    const doingCell = active ? cs.find((c) => c.process === active) : undefined;
    // 작업자: 작업 중이면 지금 하는 사람, 끝난 줄은 마지막으로 끝낸 사람(대표 2026-12-09 "끝줄은 … 검사자로?" → 검토 뒤 추천안: 끝낸 사람 + 표 아래 최종 검사 한 줄)
    const lastCounted = state === "done" ? [...cs].filter((c) => c.endedAt && counted.includes(c.process as Process)).sort((a, b) => b.endedAt!.getTime() - a.endedAt!.getTime())[0] : undefined;
    const who = doingCell?.who ?? lastCounted?.who ?? null;
    const place = opts.rscPlace?.get(part) ?? doingCell?.place ?? lastDone?.place ?? cs.find((c) => c.place)?.place ?? null;
    const dt = cs.find((c) => c.process === "detach");
    const asm = cs.find((c) => c.process === "assemble");
    const off = detach && !!dt?.startedAt && !asm?.endedAt;
    // 그림 자리: 작은 부품 낱말(가니쉬·캐치·램프 …)이 붙은 줄이면 차 그림에 따로 구역이 없다
    const d0 = dms[0];
    // 관제 파츠 이름이 작은 부품을 말하면(도어캐치·가니시·사이드미러) 그 이름으로, 아니면(기타 부품) 줄 이름으로(대표 2026-12-25 51루1411 도어캐치가 휠 그림)
    const rscRow = !body && cs.some((c) => c.rsc);
    const nameKind = rscRow ? (lineKey({ name: part }, null, opts.small).split(":")[1] ?? null) : null;
    const smallKind = nameKind ?? ls.map((l) => lineKey(l, l.damageId ? dmOf.get(l.damageId)?.part : null, opts.small).split(":")[1]).find(Boolean) ?? null;
    // 램프·그릴·미러는 손상 부위가 바로 그 부품이면 차 그림 구역을 쓴다
    // 범퍼 파츠 줄에 범퍼 진단이면 범퍼째 떼는 것: '뒷범퍼,리어램프 탈부착'처럼 램프 낱말이 같이 있어도 범퍼 구역(대표 2026-12-25 뒷범퍼가 작은 네모·램프 그림으로 나옴)
    const bumperRow =
      /범퍼/.test(part) &&
      /^[fr]_bumper$/.test(d0?.part ?? "") &&
      ls.some((l) => /^RI-bumper/.test(l.laborCode ?? "") || /^\s*(앞|뒷|뒤|프론트|리어)\s*범퍼\s*(탈부착|[,·/+])/.test(l.name));
    const ownZone = !!d0 && (bumperRow || (smallKind === "lamp" && /_(head|tail)lamp$/.test(d0.part)) || (smallKind === "grille" && d0.part === "grille") || (smallKind === "mirror" && /_mirror$/.test(d0.part)));
    // 관제 '기타 부품'은 판(펜더·도어)이 아니라 거기 붙은 작은 부품(휠하우스 커버·클래딩 등): 줄의 진단 부위로 판째 뗀 그림을 그리지 않는다(대표 2026-12-25 51루1411)
    const otherRsc = rscRow && NAMED_BY_LINE.includes(part);
    const small = !ownZone && (!!smallKind || otherRsc);
    const mapPart = detach && d0 && !small ? d0.part : null;
    // 관제에 있는 파츠는 관제 파츠 이름(표준명으로 읽은 값) 그대로(대표 2026-12-15 '우리 앱 기준': 관제 파츠·작업 이름은 받는다,
    // 12-25 335부1065 앞범퍼·가니시가 진단 이름 '앞범퍼(클래딩)'으로 똑같이 보임). 이름만으론 모르는 파츠(기타 부품)는 맡은 요청 글을 붙인다.
    // 관제에 없는 우리 파츠(앱에만)는 예전처럼 진단 이름
    const fromRsc = rscRow;
    let name = body ? "차체" : fromRsc ? part : d0 && dms.length === 1 ? partName(d0.part, d0.subPart) : part;
    if (!body && !fromRsc && d0 && small && !name.includes(part.replace(/\s/g, "")) && part !== "기타 부품") name = `${name} ${part}`;
    // 세트 줄의 램프 파츠는 차 그림 번호(뒷범퍼) 이름 대신 램프 이름으로
    if (!fromRsc && setTag && !/범퍼/.test(part)) name = setTag.tag;
    if (nth) name += nth;
    if (fromRsc) {
      // 같은 이름 관제 파츠가 여럿이거나 기타 부품이면 맡은 요청 글, 요청이 없는 기타 부품은 견적 줄 쪽 이름(대표 2026-12-14 358오7838)
      const tag = g.tag ?? (NAMED_BY_LINE.includes(part) ? (setTag?.tag ?? (d0 && dms.length === 1 ? partName(d0.part, d0.subPart) : null)) : null);
      if (tag) name = `${name} · ${tag}`;
    }
    const label = opts.label ?? ((l: WmLine) => l.name);
    const subLines = body ? ownLines : ls;
    rows.push({
      key: g.key,
      rscPart: part,
      name,
      sub: subLines.map(label).join(" · "),
      seq: body ? null : (d0?.seq ?? null),
      damageIds: dms.map((d) => d.id),
      ...(body && !dms.length ? { viaIds: [...new Set(ls.map((l) => l.damageId).filter((x): x is string => !!x && dmOf.has(x)))] } : {}),
      body,
      detach,
      off,
      mapPart,
      smallKind: detach && small ? smallKind : null,
      spotPart: detach && small && d0 ? d0.part : null,
      tasks,
      state,
      now,
      who,
      place,
    });
  }
  return rows;
}

/** 진단 줄마다 진행(차 그림 번호·색): 그 줄에 이은 칸 중 '진행만'·'견적에 없음' 칸을 뺀 것으로 */
export function damageStates(rows: WmRow[], cells: WmCell[], lines: WmLine[]): Map<string, WmRow["state"]> {
  cells = fitCells(cells, lines);
  const out = new Map<string, WmRow["state"]>();
  const extra = new Set<string>();
  for (const r of rows) for (const p of PART_TASKS) if (r.tasks[p] && r.tasks[p]!.mark !== "normal") extra.add(`${r.rscPart}|${p}`);
  for (const l of lines) {
    if (!l.damageId) continue;
    const cs = cells.filter((c) => c.part && c.lineIds.includes(l.id) && !extra.has(`${c.part === WHOLE_CAR ? BODY_PART : c.part}|${c.process}`) && (PART_TASKS as string[]).includes(c.process));
    if (!cs.length) continue;
    const prev = out.get(l.damageId);
    const st = cs.map(cellState);
    const mine: WmRow["state"] = st.every((s) => s === "done") ? "done" : st.some((s) => s !== "wait") ? "doing" : "wait";
    out.set(l.damageId, !prev ? mine : prev === mine ? prev : prev === "done" && mine === "done" ? "done" : prev === "wait" && mine === "wait" ? "wait" : "doing");
  }
  return out;
}

/** 걸린 시간 말: "1시간 20분째" */
export function sinceText(since: Date | null, now: Date): string {
  if (!since) return "";
  const m = Math.max(0, Math.round((now.getTime() - since.getTime()) / 60000));
  if (m < 60) return `${m}분째`;
  const h = Math.floor(m / 60);
  return m % 60 ? `${h}시간 ${m % 60}분째` : `${h}시간째`;
}
