// 다른 차 사진 찾기 판정(대표 2026-12-13). 계산만 하는 부분(서버·시험이 같이 씀).
// 기준은 모두 설정 › 작업장 태블릿 '다른 차 사진 찾기'에서 고친다. 애매하면 알리지 않는다(헛알림으로 작업이 끊기지 않게).
// 1) 번호판: 찾기 확신 det% 이상, 사진 폭의 minW% 이상(가장 크게 찍힌 것 하나만), 글자 확신 평균 ocr% 이상, 숫자 6자리 이상
// 2) 판정: 이 차 숫자와 같거나 한 글자 차이 → 이 차. 공장 안 다른 차 한 대와만 같거나 한 글자 차이, 이 차와는 두 글자 넘게 다름 → 그 차. 나머지 → 판단 안 함
// 3) 묶음: 같은 사람이 같은 차에 올린 사진 중 찍은 시각이 gap분 안으로 이어진 것. 의심 한 장이면 묶음 전체, 단 이 차 번호도 읽힌 묶음이면 그 사진만

export type PlateCfg = {
  /** 켜기(처음 켬) */
  on: boolean;
  /** 번호판 찾기 확신 하한 %(처음 60) */
  det: number;
  /** 번호판 폭 하한(사진 폭의 %, 처음 5) */
  minW: number;
  /** 글자 읽기 확신 하한 %(처음 70) */
  ocr: number;
  /** 묶음 끊는 시간(분, 처음 3) */
  gap: number;
  /** 확인 안 된 의심 사진을 공장장에게 알리기까지(분, 처음 5) */
  bossMin: number;
};

export const PLATE_DEFAULTS: PlateCfg = { on: true, det: 60, minW: 5, ocr: 70, gap: 3, bossMin: 5 };

const num = (v: unknown, def: number, min: number, max: number) => (typeof v === "number" && Number.isFinite(v) ? Math.max(min, Math.min(max, Math.round(v))) : def);
export function normPlate(raw: unknown): PlateCfg {
  const d = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  return {
    on: d.on !== false,
    det: num(d.det, PLATE_DEFAULTS.det, 10, 99),
    minW: num(d.minW, PLATE_DEFAULTS.minW, 1, 50),
    ocr: num(d.ocr, PLATE_DEFAULTS.ocr, 10, 99),
    gap: num(d.gap, PLATE_DEFAULTS.gap, 1, 60),
    bossMin: num(d.bossMin, PLATE_DEFAULTS.bossMin, 1, 240),
  };
}

/** 차량번호 → 숫자만(180두8049 → 1808049) */
export const plateDigits = (s: string | null | undefined) => (s ?? "").replace(/\D/g, "");

/** 두 숫자열의 글자 차이(넣기·빼기·바꾸기 한 번을 1로) */
export function digitGap(a: string, b: string): number {
  const m = a.length;
  const n = b.length;
  if (Math.abs(m - n) > 2) return 3;
  let prev = Array.from({ length: n + 1 }, (_, j) => j);
  for (let i = 1; i <= m; i++) {
    const cur = [i];
    for (let j = 1; j <= n; j++) cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    prev = cur;
  }
  return prev[n];
}

export type ReadLike = { plate: string | null; det: number | null; ocr: number | null; w: number | null };

/** 읽은 번호판을 믿을 만한가(기준 1). 믿을 만하면 숫자, 아니면 null */
export function trustedDigits(r: ReadLike, cfg: Pick<PlateCfg, "det" | "minW" | "ocr">): string | null {
  if (!r.plate || r.plate.length < 6) return null;
  if ((r.det ?? 0) * 100 < cfg.det || (r.w ?? 0) * 100 < cfg.minW || (r.ocr ?? 0) * 100 < cfg.ocr) return null;
  return r.plate;
}

export type Car = { roId: string; digits: string };
export type Verdict = { kind: "mine" } | { kind: "other"; roId: string } | null;

/** 기준 2: 이 차 숫자(mine)·공장 안 다른 차들(others)과 견준다 */
export function judgePlate(read: string | null, mine: string, others: readonly Car[]): Verdict {
  if (!read) return null;
  if (mine && digitGap(read, mine) <= 1) return { kind: "mine" };
  const near = others.filter((c) => c.digits && digitGap(read, c.digits) <= 1);
  const ids = [...new Set(near.map((c) => c.roId))];
  if (ids.length !== 1) return null;
  if (mine && digitGap(read, mine) <= 2) return null;
  return { kind: "other", roId: ids[0] };
}

export type ShotIn = { path: string; who: string; at: number; verdict: Verdict; ok?: boolean };
export type Suspect = { path: string; roId: string; why: "plate" | "burst" };

/** 기준 3: 같은 사람 사진을 찍은 시각으로 묶어 의심 사진을 고른다('맞음'을 누른 사진은 뺌) */
export function suspectsOf(shots: readonly ShotIn[], gapMin: number): Suspect[] {
  const out: Suspect[] = [];
  const byWho = new Map<string, ShotIn[]>();
  for (const s of shots) byWho.set(s.who, [...(byWho.get(s.who) ?? []), s]);
  for (const list of byWho.values()) {
    const sorted = [...list].sort((a, b) => a.at - b.at);
    const groups: ShotIn[][] = [];
    for (const s of sorted) {
      const g = groups.at(-1);
      if (g && s.at - g.at(-1)!.at <= gapMin * 60_000) g.push(s);
      else groups.push([s]);
    }
    for (const g of groups) {
      const others = g.filter((s) => s.verdict?.kind === "other");
      if (!others.length) continue;
      const mixed = g.some((s) => s.verdict?.kind === "mine");
      // 여러 차가 나오면 가장 많이 나온 차
      const count = new Map<string, number>();
      for (const s of others) if (s.verdict?.kind === "other") count.set(s.verdict.roId, (count.get(s.verdict.roId) ?? 0) + 1);
      const top = [...count.entries()].sort((a, b) => b[1] - a[1])[0][0];
      for (const s of g) {
        if (s.ok) continue;
        if (s.verdict?.kind === "other") out.push({ path: s.path, roId: s.verdict.roId, why: "plate" });
        else if (!mixed && s.verdict?.kind !== "mine") out.push({ path: s.path, roId: top, why: "burst" });
      }
    }
  }
  return out;
}

/** 두 사진 지문의 다른 칸 수(0~64) */
export function hashGap(a: string, b: string): number {
  let x = BigInt(`0x${a}`) ^ BigInt(`0x${b}`);
  let n = 0;
  while (x) {
    n += Number(x & 1n);
    x >>= 1n;
  }
  return n;
}
/** 같은 사진으로 볼 지문 차이 */
export const SAME_PHOTO_GAP = 2;
