// 수리 방법 = 작업 낱개 체크 조합(대표 2026-12-12 "하나씩 두고 앱이 판단하여 더하면", "나눠 칠함이 낫다. 진행하라").
// 진단 번호마다 작업(탈부착·판금·부품 교환·도장(한판)·부분 도장)을 체크하고, 견적 줄이 기준이다:
// 견적에서 줄을 더하거나 지우면 그 번호의 작업이 저절로 따라간다(syncWorks, work-sync.ts).
// 외주 진단·수리 안 함은 작업이 아니라 결정이라 따로 둔다(method 칸에 그대로).
// 그림 번호는 작업 색을 조각으로 나눠 칠하고(탈부착도 색, 교환에 딸린 탈부착은 교환에 들어 있어 따로 없음), 테두리 원은 바탕색 따라, 숫자는 가운데 원.
// 판금 단계(경·중·심)는 건드리지 않는다(대표 2026-12-12). 이 파일은 화면·서버 둘 다에서 쓴다(DB 없음).

export const WORK_KEYS = ["detach", "sheet", "replace", "paint", "spot"] as const;
export type Work = (typeof WORK_KEYS)[number];
export const isWork = (s: string): s is Work => (WORK_KEYS as readonly string[]).includes(s);

/** 처음 이름·색(설정 › 견적 기준 › 수리 방법에서 고친다). 색은 예전 수리 방법 색을 이어 쓴다 */
export const WORK_DEFAULTS: Record<Work, { name: string; color: string }> = {
  detach: { name: "탈부착", color: "#4f8a3c" },
  sheet: { name: "판금", color: "#e08a1e" },
  replace: { name: "교환", color: "#d4433b" },
  paint: { name: "도장", color: "#0b84c6" },
  spot: { name: "부분 도장", color: "#0b84c6" },
};
/** 설정 화면 '작업' 칸 이름(고칠 수 없는 뜻) */
export const WORK_MEANING: Record<Work, string> = {
  detach: "탈부착·재조립",
  sheet: "판금(단계 경·중·심은 견적 판금 줄에서)",
  replace: "부품 교환(교환 탈부착 포함)",
  paint: "도장(한판)",
  spot: "부분 도장(판 단가 절반, 그림은 마름모)",
};
/** 이 작업으로 보는 견적 줄(설정 화면 설명) */
export const WORK_LINES: Record<Work, string> = {
  detach: "탈부착 공임 줄, 손으로 넣은 구분 '탈부착' 줄",
  sheet: "판금 공임 줄, 손으로 넣은 구분 '판금'·'복원' 줄",
  replace: "구분 '부품' 줄",
  paint: "도장 공임 줄(작은 부품 한판 도장 포함), 손으로 넣은 구분 '도장' 줄",
  spot: "부분 도장 공임 줄(이름에 '부분'), 손으로 넣은 구분 '부분 도장' 줄",
};

export type WorkDef = { key: Work; name: string; color: string; on: boolean };
export const DEFAULT_WORK_DEFS: WorkDef[] = WORK_KEYS.map((k) => ({ key: k, ...WORK_DEFAULTS[k], on: true }));

const COLOR_RE = /^#[0-9a-f]{6}$/i;
export function normWorkDefs(raw: unknown): WorkDef[] {
  const list = Array.isArray(raw) ? (raw as Record<string, unknown>[]) : [];
  const by = new Map(list.filter((x) => x && typeof x.key === "string").map((x) => [String(x.key), x]));
  return DEFAULT_WORK_DEFS.map((d) => {
    const x = by.get(d.key);
    if (!x) return d;
    const name = String(x.name ?? "").trim().slice(0, 20);
    const color = String(x.color ?? "");
    return { ...d, name: name || d.name, color: COLOR_RE.test(color) ? color.toLowerCase() : d.color, on: x.on !== false };
  });
}

/** 차례대로 정리(교환이 있으면 교환 탈부착은 따로 세지 않음은 줄 읽기에서, 한판 도장이 있으면 부분 도장은 뺌) */
export function tidyWorks(ws: Iterable<string>): Work[] {
  const s = new Set([...ws].filter(isWork));
  if (s.has("paint")) s.delete("spot");
  return WORK_KEYS.filter((w) => s.has(w));
}

/** 견적 줄 하나 → 작업(항목 구분·공임 코드로). 기타 줄은 작업을 바꾸지 않는다. 교환 탈부착(RR-)은 부품 교환에 들어 있어 세지 않는다 */
export function workOfLine(l: { category: string; laborCode: string | null; name?: string | null }): Work | null {
  const c = l.laborCode ?? "";
  // 기준표 코드가 있으면 코드로 읽는다. 구분 칸은 '항목 구분 기준' 설정으로 바뀌어(작은 부품 한판 도장도 '부분 도장' 구분) 작업 판단에 못 쓴다
  if (/^(RR|MAT|INR)-/.test(c)) return null; // 재조립 포함 교환·재료비·내판은 다른 줄을 따라간다
  if (c.startsWith("SPOT-")) return "spot";
  if (c.startsWith("PNT-")) return /부분/.test(l.name ?? "") ? "spot" : "paint";
  if (c.startsWith("SHT-")) return "sheet";
  if (c.startsWith("RI-")) return "detach";
  if (l.category === "detach") return "detach";
  // 이름이 탈부착·탈착·재조립이면 구분(범퍼 오버홀·기타 등)과 상관없이 탈부착(대표 2026-12-17 ES-2612-0233 '앞범퍼 탈부착'이 범퍼 오버홀 구분이라 손상 부위도에서 빠짐).
  // 견적 줄 번호 경고(line-damage isDetachLine)와 같은 기준. 부품 줄·교환 탈부착(RR-, 위에서 걸러짐)은 아님
  if (l.category !== "part" && /탈부착|탈착|재조립/.test((l.name ?? "").replace(/\s+/g, ""))) return "detach";
  if (l.category === "sheet" || l.category === "restore") return "sheet";
  if (l.category === "part") return "replace";
  if (l.category === "paint") return "paint";
  if (l.category === "spot") return "spot";
  return null;
}
/** 교환 탈부착 줄(공임 코드 RR-) */
export const isReplaceDetach = (l: { laborCode: string | null }) => /^RR-/.test(l.laborCode ?? "");
/**
 * 부품 줄이 없는 번호의 교환 탈부착 줄 이름: '탈부착(교환)' → '탈부착·재조립'(대표 2026-12-17 "부품이 안 들어갔는데 (교환)이 왜 붙었지?").
 * 고칠 것이 없으면 null. 공임 코드·금액은 그대로 둔다(금액은 견적에서 사람이 정한다)
 */
export function unreplacedDetachName(name: string): string | null {
  if (!/\(교환\)/.test(name)) return null;
  const n = name.replace(/탈부착\s*\(교환\)/g, "탈부착·재조립").replace(/\s*\(교환\)/g, "").trim();
  return n && n !== name ? n : null;
}
/** 부품 줄 이름에 이 낱말이 있으면 판 교환이 아니다(설정 › 견적 기준 › 계산 비율·작은 부품 '판 교환 아닌 부품'). 띄어쓰기는 보지 않는다 */
export const isBitPart = (name: string | null | undefined, words: readonly string[]) => {
  const t = (name ?? "").replace(/\s+/g, "");
  return !!t && words.some((w) => w && t.includes(w.replace(/\s+/g, "")));
};
/**
 * 한 번호에 붙은 견적 줄들 → 작업. 작업이 되는 줄이 하나도 없으면 null(그 번호는 바꾸지 않음).
 * 판 번호(세부 부위 없음)에 붙은 부품 줄이 브라켓·클립처럼 판 교환이 아닌 부품이면 '교환'으로 세지 않는다
 * (대표 2026-12-15 05노5249 카니발: 앞범퍼 브라켓만 교환인데 앞범퍼 교환으로 찍힘). 그 부품을 갈려고 떼는 일은 탈부착 줄이 따로 맡는다
 */
export function worksOfLines(lines: { category: string; laborCode: string | null; name?: string | null }[], opt: { bitWords?: readonly string[]; panel?: boolean } = {}): Work[] | null {
  // 부품 줄이 없는 번호의 교환 탈부착(RR-)은 교환에 딸린 일이 아니라 그냥 탈부착이다(대표 2026-12-17 부품 줄을 지운 사이드미러)
  const noPart = !lines.some((l) => l.category === "part");
  const ws = lines
    .map((l) => {
      const w = noPart && isReplaceDetach(l) ? "detach" : workOfLine(l);
      return w === "replace" && opt.panel && opt.bitWords?.length && isBitPart(l.name, opt.bitWords) ? null : w;
    })
    .filter((w): w is Work => !!w);
  return ws.length ? tidyWorks(ws) : null;
}

/** 예전 수리 방법(method·도장 범위·함께 탈부착) → 작업. 작업 칸이 비어 있는 예전 진단 줄을 읽을 때 */
export function worksFromMethod(d: { method: string; paintScope?: string | null; withDetach?: boolean | null; subPart?: string | null }, small = false): Work[] {
  const m = d.method.split("~")[0];
  const paint: Work = d.paintScope === "part" ? "spot" : "paint";
  const out: Work[] = [];
  if (d.withDetach) out.push("detach");
  if (m === "partial") out.push("sheet", paint);
  else if (m === "paint") out.push(paint);
  else if (m === "replace") out.push(...(small ? (["detach", "replace"] as Work[]) : (["replace", paint] as Work[])));
  else if (m === "detach") out.push("detach");
  return tidyWorks(out);
}

/** 진단 줄의 작업: 저장된 작업 칸, 없으면 예전 수리 방법에서 */
export function worksOf(d: { works?: string[] | null; method: string; paintScope?: string | null; withDetach?: boolean | null; subPart?: string | null }, small = false): Work[] {
  return d.works && d.works.length ? tidyWorks(d.works) : worksFromMethod(d, small);
}
/** 결정(외주 진단·수리 안 함) 줄인가: 작업 대신 결정 이름·네모 기호 */
export const decisionOf = (d: { method: string; works?: string[] | null }) => {
  if (d.works && d.works.length) return null;
  const m = d.method.split("~")[0];
  return m === "outsource" || m === "none" ? m : null;
};

/** 작업 → 견적 줄을 만드는 예전 수리 방법(buildLines·규칙들이 아직 method 로 갈린다)·도장 범위·함께 탈부착 */
export function methodOfWorks(ws: Work[]): { method: "partial" | "paint" | "replace" | "detach"; paintScope: "full" | "part"; withDetach: boolean } {
  const s = new Set(ws);
  const paintScope = s.has("spot") && !s.has("paint") ? "part" : "full";
  const method = s.has("replace") ? "replace" : s.has("sheet") ? "partial" : s.has("paint") || s.has("spot") ? "paint" : "detach";
  return { method, paintScope, withDetach: s.has("detach") && method !== "detach" };
}
export const paintsWorks = (ws: Work[]) => ws.includes("paint") || ws.includes("spot");
/** 작업 체크가 있는 줄의 방법(보고서·규칙용). 결정(외주·안 함)이거나 작업이 없으면 null = 예전 수리 방법을 쓴다.
 *  forRule: 함께 떼기 규칙의 '경우'처럼 도장 없는 교환을 탈부착만으로 볼 때 */
export function wayOfWorks(works: string[] | null | undefined, forRule = false): ReturnType<typeof methodOfWorks> | null {
  if (!works?.length) return null;
  const ws = tidyWorks(works);
  const w = methodOfWorks(ws);
  return forRule && w.method === "replace" && !paintsWorks(ws) ? { ...w, method: "detach" } : w;
}

// ── 이름·색(설정 값). 화면·서버 모두 method-reg 의 지금 값을 읽는다
export type WorkLook = Pick<WorkDef, "key" | "name" | "color">;
/** 딱지 글: 작업 이름을 '·'로 잇는다(예: 판금·도장) */
export const worksText = (ws: Work[], defs: WorkLook[]) => (ws.length ? ws.map((w) => defs.find((d) => d.key === w)?.name ?? WORK_DEFAULTS[w].name).join("·") : "작업 없음");
/** 그림 번호 조각 색: 딱지 글과 같은 작업 모두(대표 2026-12-12 "탈부착 색을 넣는 게 맞지", "기준대로": 교환 번호는 교환에
 *  탈부착이 들어 있어 탈부착 조각이 따로 없다), 부분 도장은 도장 색 그대로(모양이 마름모) */
export function pieColors(ws: Work[], defs: WorkLook[]): string[] {
  const shown = ws;
  const col = (w: Work) => defs.find((d) => d.key === w)?.color ?? WORK_DEFAULTS[w].color;
  return [...new Set(shown.map(col))];
}
/** 넓은 칠(차 그림 칸)은 한 색: 교환 > 판금 > 도장 > 부분 도장 > 탈부착 차례로 가장 큰 일 */
export function mainWork(ws: Work[]): Work | null {
  return (["replace", "sheet", "paint", "spot", "detach"] as Work[]).find((w) => ws.includes(w)) ?? null;
}
