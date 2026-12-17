// 입고 차량 현황 '작업별' 보기(대표 2026-12-05 "업무 전 그날 작업을 묶어서 할 수 있는지 파악", 제안 카드 '작업별 보기 더하기' 고름).
// 관제 작업 기록 4일치(41대) 분석 근거: 지연 차 3대 중 2대는 부품 대기, 도장은 거의 한 사람(한 번 74분쯤, 하루 최대 10번),
// 같은 색 묶음은 이미 현장에서 하고 놓친 기회는 4일에 1번, 장착은 4건 중 1건을 안 눌러 출고 때 저절로 완료.
// 그래서 남은 작업을 차가 아니라 '다음 할 작업'별 칸으로 모으고, 칸 안의 차례는 언제나 출고 약속 순(지연 먼저)이다.
// 같은 색은 줄을 옮기지 않고 표시(①②)만 붙인다(색 코드와 코트가 모두 같을 때만). 정보만 보여 주고 배정·순서 변경·관제 쓰기는 하지 않는다.
import { partsIn, DEFAULT_TEXT_RULES, type TextRules } from "@/modules/repair/damage-text";
import type { RscCar } from "@/modules/partner/rsc";
import type { TvState } from "./tv-rules";
import { DEFAULT_ALIASES, fixWords } from "@/modules/repair/sub-alias";

export type LaneKey = "parts" | "paint" | "sand" | "sheet" | "detach" | "attach" | "other";
export const LANES: { key: LaneKey; label: string; hint: string }[] = [
  { key: "parts", label: "부품 대기", hint: "지연의 가장 큰 원인. 기다린 시간·발주 상태를 먼저 확인" },
  { key: "paint", label: "조색/도장", hint: "지금 칠할 수 있는 판(앞 작업 끝남)과 곧 준비되는 판" },
  { key: "sand", label: "샌딩·퍼티", hint: "" },
  { key: "sheet", label: "판금", hint: "" },
  { key: "detach", label: "탈거", hint: "" },
  { key: "attach", label: "장착만 남음", hint: "이미 끝났으면 완료 체크(관제·공정)를 눌러 주세요" },
  { key: "other", label: "그 밖의 작업", hint: "" },
];

/** 관제 작업 이름 → 칸 */
export function laneOfTask(name: string): LaneKey {
  const n = name.replace(/\s/g, "");
  if (n.includes("부품")) return "parts";
  if (n.includes("도장") || n.includes("조색")) return "paint";
  if (n.includes("샌딩") || n.includes("퍼티")) return "sand";
  if (n.includes("판금")) return "sheet";
  if (n.includes("탈거") || n.includes("탈착")) return "detach";
  if (n.includes("장착") || n.includes("부착") || n.includes("조립")) return "attach";
  return "other";
}
/** 우리 앱 공정 → 칸 */
export function laneOfProcess(p: string | undefined, label: string): LaneKey {
  switch (p) {
    case "detach":
      return "detach";
    case "sheet":
      return "sheet";
    case "putty":
      return "sand";
    case "color":
    case "mask":
    case "paint":
    case "dry":
      return "paint";
    case "assemble":
      return "attach";
    case undefined:
      return laneOfTask(label);
    default:
      return "other";
  }
}

export type PoState = "draft" | "review" | "approved" | "sent" | "partial" | "received";
const PO_WORD: Record<PoState, string> = { draft: "발주 작성 중", review: "발주 승인 대기", approved: "발주 승인", sent: "발주 보냄", partial: "일부 입고", received: "입고 끝" };
const PO_RANK: Record<PoState, number> = { draft: 0, review: 1, approved: 2, sent: 3, partial: 4, received: 5 };

export type BatchLine = { name: string; category: string; part: string | null; po: PoState | null };
export type BatchCar = {
  no: number;
  key: string;
  ro: string | null;
  plate: string;
  due: string | null;
  late: number;
  today: boolean;
  /** 관제 공정 진행 중이면 그 차(파츠 × 작업). 아니면 null */
  rsc: RscCar | null;
  /** 우리 앱 상태·공정(관제 차가 아닐 때 씀) */
  state: TvState | null;
  steps: { label: string; started: boolean; ended: boolean; assignee: string | null; process?: string }[];
  /** 지금 견적 줄(승인 안 된 줄 뺌) */
  lines: BatchLine[];
  color: { name: string | null; code: string | null; coat: number | null } | null;
};
export type BatchOpts = {
  /** 도장 한 번에 드는 시간(분, 처음 75 = 관제 기록 4일 중앙값 74분) */
  paintMin: number;
  /** 다른 파츠에 맞지 않는 견적 줄을 받는 관제 파츠 이름(앞이 먼저) */
  catchAll: string[];
  /** 관제 파츠 이름 → 견적 줄 이름에서 찾을 낱말(파츠 이름 자체는 늘 찾음). 예: 도어캐치 → 캐치 */
  alias?: Record<string, string[]>;
  text?: TextRules;
};

/** '도어캐치: 캐치 / 가니시: 가니시·가니쉬' → { 도어캐치: [캐치], 가니시: [가니시, 가니쉬] }. 파츠 이름은 표준 이름으로(예전 '가니쉬:' 글도 가니시) */
export function parseAlias(src: string): Record<string, string[]> {
  const out: Record<string, string[]> = {};
  for (const part of src.split(/[/\n]/)) {
    const [k, v] = part.split(/[:：=]/);
    if (!k?.trim() || !v) continue;
    out[fixWords(k.trim(), DEFAULT_ALIASES.words)] = v.split(/[·,，]/).map((x) => x.trim()).filter(Boolean);
  }
  return out;
}

export type BatchItem = {
  no: number;
  key: string;
  ro: string | null;
  plate: string;
  part: string | null;
  /** 이 칸의 작업(지금 하는 중이면 now) */
  task: string;
  now: boolean;
  who: string | null;
  /** 이 작업 뒤에 남은 작업 */
  next: string[];
  /** 그 부위의 견적 범위(한판 도장·부분 도장·판금·탈부착 …). 금액은 싣지 않음 */
  scope: string[];
  due: string | null;
  late: number;
  today: boolean;
  /** 이 작업을 할 수 있게 된 때(관제) */
  since: string | null;
  color: string | null;
  /** 같은 색 표시 번호(①…), 없으면 null */
  same: number | null;
  /** 부품 칸: 발주 상태 글 */
  po: string | null;
};
export type BatchLane = { key: LaneKey; label: string; hint: string; ready: BatchItem[]; soon: BatchItem[] };
export type ShopBatch = {
  lanes: BatchLane[];
  /** 도장할 차(지금+곧) 대수와 그 대략 시간(분) */
  paintCars: number;
  paintMinutes: number;
  paintMin: number;
  mismatch: { no: number; key: string; plate: string; text: string }[];
};

const norm = (s: string) => s.replace(/[\s·()]/g, "").toLowerCase();

const SCOPE_WORD: Record<string, string> = {
  paint: "한판 도장",
  spot: "부분 도장",
  sheet: "판금",
  bumper: "범퍼 오버홀",
  detach: "탈부착",
  restore: "복원",
  part: "부품",
};
export function scopeOf(lines: BatchLine[]) {
  const out: string[] = [];
  for (const l of lines) {
    const w = SCOPE_WORD[l.category];
    if (w && !out.includes(w)) out.push(w);
  }
  return out;
}

/**
 * 견적 줄을 관제 파츠에 나눈다: ① 줄 이름에 파츠 이름(또는 설정의 낱말)이 들어 있으면 그 파츠 ② 줄의 진단 부위가 파츠 이름이 가리키는 부위면 그 파츠
 * ③ 둘 다 아니면 '나머지 받는 파츠'(설정, 처음 차체 → 기타 부품 → 차량전체) 중 그 차에 있는 첫 파츠 ④ 그것도 없으면 맞는 곳 없음.
 */
export function splitLines(partNames: string[], lines: BatchLine[], opts: Pick<BatchOpts, "catchAll" | "text" | "alias">) {
  const text = opts.text ?? DEFAULT_TEXT_RULES;
  const catchSet = new Set(opts.catchAll.map(norm));
  const specific = partNames.filter((n) => !catchSet.has(norm(n)));
  const codes = new Map(specific.map((n) => [n, new Set(partsIn(n, text).parts)]));
  const fallback = opts.catchAll.map((c) => partNames.find((n) => norm(n) === norm(c))).find((x): x is string => !!x) ?? null;
  const by = new Map<string, BatchLine[]>(partNames.map((n) => [n, []]));
  const lost: BatchLine[] = [];
  for (const l of lines) {
    const ln = norm(l.name);
    const words = (n: string) => [n, ...(opts.alias?.[n] ?? Object.entries(opts.alias ?? {}).find(([k]) => norm(k) === norm(n))?.[1] ?? [])].map(norm).filter(Boolean);
    // 이름에 파츠 낱말이 여럿이면 뒤에 나오는 낱말이 그 줄의 대상이다(대표 2026-12-09 207소4290 '뒷범퍼(가니시) 탈부착' = 가니쉬, 뒷범퍼 아님)
    let to: string | undefined;
    let at = -1;
    for (const n of specific) {
      const pos = Math.max(...words(n).map((w) => ln.lastIndexOf(w)));
      if (pos > at) {
        at = pos;
        to = n;
      }
    }
    if (!to && l.part) to = specific.find((n) => codes.get(n)!.has(l.part!) || [...codes.get(n)!].some((c) => sameFamily(c, l.part!)));
    if (!to) to = fallback ?? undefined;
    if (to) by.get(to)!.push(l);
    else lost.push(l);
  }
  return { by, lost };
}
/** 'bumper' 처럼 앞뒤를 모르는 말은 f_bumper·r_bumper 와도 맞는다 */
function sameFamily(word: string, part: string) {
  return part === word || part.endsWith(`_${word}`) || word.endsWith(`_${part}`);
}

function poWord(lines: BatchLine[]): string | null {
  const parts = lines.filter((l) => l.category === "part");
  if (!parts.length) return null;
  const st = parts.map((l) => l.po);
  if (st.some((x) => x === null)) return st.every((x) => x === null) ? "발주 전" : "일부 발주 전";
  const low = st.reduce((a, b) => (PO_RANK[b!] < PO_RANK[a!] ? b : a));
  return PO_WORD[low!];
}

function colorText(c: BatchCar["color"]) {
  if (!c) return null;
  const bits = [c.name, c.code ?? (c.name ? "색 코드 없음" : null), c.coat ? `${c.coat}코트` : null].filter(Boolean);
  return bits.length ? bits.join(" · ") : null;
}

/** 칸 안의 차례: 지연 많은 차 먼저 → 출고 약속 이른 차 → 현황표 번호 */
const byDue = (a: BatchItem, b: BatchItem) => b.late - a.late || (a.due ?? "9999").localeCompare(b.due ?? "9999") || a.no - b.no;

export function buildBatch(cars: BatchCar[], opts: BatchOpts): ShopBatch {
  const lanes = new Map<LaneKey, BatchLane>(LANES.map((l) => [l.key, { ...l, ready: [], soon: [] }]));
  const mismatch: ShopBatch["mismatch"] = [];
  const colorKey = new Map<string, string>(); // item key → 색 묶음 키
  for (const c of cars) {
    const base = { no: c.no, key: c.key, ro: c.ro, plate: c.plate, due: c.due, late: c.late, today: c.today };
    const col = colorText(c.color);
    const ck = c.color?.code ? `${c.color.code.toUpperCase()}|${c.color.coat ?? ""}` : null;
    if (c.rsc) {
      const names = c.rsc.parts.map((p) => p.name);
      const { by, lost } = splitLines(names, c.lines, opts);
      if (c.lines.length) {
        // 청구 빠짐 알림은 관제 요청을 맡은 파츠만(대표 2026-12-09 '제안대로 고치기').
        // 요청 없는 파츠(차체 탈거·장착 묶음, 기타 부품 등 딸림)는 견적 줄이 없는 게 맞다.
        // 응답에 맡은 요청 칸이 없으면(예전 모양) '나머지 받는 파츠'만 빼고 예전처럼 본다.
        const catchSet = new Set(opts.catchAll.map(norm));
        const texts = new Set<string>();
        for (const p of c.rsc.parts) {
          if (by.get(p.name)?.length) continue;
          if (p.items ? !p.items.length : catchSet.has(norm(p.name))) continue;
          texts.add(`관제 '${p.name}' 작업에 맞는 견적 줄이 없습니다(청구 빠짐인지 확인)`);
        }
        for (const l of lost) texts.add(`견적 '${l.name}' 줄에 맞는 관제 파츠가 없습니다(작업 빠짐인지 확인)`);
        // 관제에 같은 이름 파츠가 둘 있어도 같은 글은 한 번만
        for (const text of texts) mismatch.push({ ...pick(c), text });
      }
      for (const p of c.rsc.parts) {
        const left = p.tasks.filter((t) => !t.done);
        if (!left.length) continue;
        const lines = by.get(p.name) ?? [];
        const first = left[0];
        const lane = laneOfTask(first.name);
        const it: BatchItem = {
          ...base,
          part: p.name,
          task: first.name,
          now: !!first.doing,
          who: first.doing ? first.who || null : null,
          next: left.slice(1).map((t) => t.name),
          scope: scopeOf(lines),
          since: first.since ?? null,
          color: lane === "paint" || (left[1] && laneOfTask(left[1].name) === "paint") ? col : null,
          same: null,
          po: lane === "parts" ? poWord(lines) : null,
        };
        lanes.get(lane)!.ready.push(it);
        // 도장 바로 앞 작업이 남았으면 도장 칸 '곧 준비'에도 싣는다(task 는 그 앞 작업 그대로)
        if (lane !== "paint" && lane !== "parts" && left[1] && laneOfTask(left[1].name) === "paint") lanes.get("paint")!.soon.push({ ...it, since: null });
        if (ck) colorKey.set(`${c.key}|${p.name}`, ck);
      }
      continue;
    }
    // 우리 앱 차: 부품·외주 대기면 부품 칸, 작업 중이면 끝나지 않은 첫 공정의 칸(차 한 대가 한 줄)
    const scope = scopeOf(c.lines);
    if (c.state === "hold") {
      lanes.get("parts")!.ready.push({ ...base, part: null, task: "부품·외주 대기", now: false, who: null, next: [], scope, since: null, color: null, same: null, po: poWord(c.lines) });
      continue;
    }
    if (c.state !== "work") continue;
    const left = c.steps.filter((s) => !s.ended);
    if (!left.length) continue;
    const first = left[0];
    const lane = laneOfProcess(first.process, first.label);
    const nextPaint = left.slice(1).findIndex((s) => laneOfProcess(s.process, s.label) === "paint");
    const it: BatchItem = { ...base, part: null, task: first.label, now: first.started, who: first.started ? first.assignee : null, next: left.slice(1).map((s) => s.label), scope, since: null, color: lane === "paint" || nextPaint === 0 ? col : null, same: null, po: null };
    lanes.get(lane)!.ready.push(it);
    if (lane !== "paint" && nextPaint === 0) lanes.get("paint")!.soon.push({ ...it });
    if (ck) colorKey.set(`${c.key}|`, ck);
  }
  // 장착만 남은 것: 장착 칸에서 뒤에 남은 작업이 없는 것만(뒤가 있으면 '그 밖의 작업'으로)
  const attach = lanes.get("attach")!;
  const rest = attach.ready.filter((x) => x.next.length);
  attach.ready = attach.ready.filter((x) => !x.next.length);
  lanes.get("other")!.ready.push(...rest);
  // 같은 색: 도장 칸(지금+곧)에서 색 코드·코트가 같은 차가 2대 이상이면 같은 번호
  const paint = lanes.get("paint")!;
  const items = [...paint.ready, ...paint.soon];
  const groups = new Map<string, Set<string>>();
  for (const x of items) {
    const k = colorKey.get(`${x.key}|${x.part ?? ""}`);
    if (k) groups.set(k, (groups.get(k) ?? new Set()).add(x.key));
  }
  let n = 0;
  const num = new Map<string, number>();
  for (const x of [...items].sort(byDue)) {
    const k = colorKey.get(`${x.key}|${x.part ?? ""}`);
    if (!k || (groups.get(k)?.size ?? 0) < 2 || num.has(k)) continue;
    num.set(k, ++n);
  }
  for (const x of items) {
    const k = colorKey.get(`${x.key}|${x.part ?? ""}`);
    x.same = k ? (num.get(k) ?? null) : null;
  }
  for (const l of lanes.values()) {
    l.ready.sort(byDue);
    l.soon.sort(byDue);
  }
  const paintCars = new Set(items.map((x) => x.key)).size;
  return {
    lanes: [...lanes.values()].filter((l) => l.ready.length || l.soon.length),
    paintCars,
    paintMinutes: paintCars * opts.paintMin,
    paintMin: opts.paintMin,
    mismatch,
  };
}
const pick = (c: BatchCar) => ({ no: c.no, key: c.key, plate: c.plate });
