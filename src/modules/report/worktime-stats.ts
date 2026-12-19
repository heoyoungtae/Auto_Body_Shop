// 작업시간 분석 도구(대표 2026-12-17 "차량별·파츠별·공정별·작업자별과 그 조합으로 분석기법을 개발하라").
// DB 없음: 보고서(reports-worktime.ts)와 단위 시험이 같이 쓴다.
// 작업시간은 오래 걸린 쪽으로 꼬리가 길어 정규분포와 잘 맞지 않으므로, 기준값은 중앙값, 튐 판정은 사분위(IQR) 방식으로 하고
// 정규분포 곡선은 평균·표준편차로 그려 참고로 겹쳐 본다.

export type Stats = {
  n: number;
  sum: number;
  mean: number;
  median: number;
  /** 표본 표준편차(n-1). 1건이면 0 */
  sd: number;
  /** 변동계수 % = 표준편차 ÷ 평균. 클수록 같은 일의 시간이 들쭉날쭉 */
  cv: number | null;
  q1: number;
  q3: number;
  p90: number;
  min: number;
  max: number;
  /** 튐 기준(위): Q3 + 1.5×IQR */
  hiFence: number;
  /** 튄 건수(위쪽만, 너무 오래 걸린 건) */
  outliers: number;
};

/** 정렬한 값에서 분위수(선형 보간) */
export function quantile(sorted: number[], q: number): number {
  if (!sorted.length) return 0;
  const pos = (sorted.length - 1) * q;
  const lo = Math.floor(pos);
  const hi = Math.ceil(pos);
  return sorted[lo] + (sorted[hi] - sorted[lo]) * (pos - lo);
}

export function stats(xs: number[]): Stats | null {
  const v = xs.filter((x) => Number.isFinite(x)).sort((a, b) => a - b);
  const n = v.length;
  if (!n) return null;
  const sum = v.reduce((a, x) => a + x, 0);
  const mean = sum / n;
  const sd = n > 1 ? Math.sqrt(v.reduce((a, x) => a + (x - mean) ** 2, 0) / (n - 1)) : 0;
  const q1 = quantile(v, 0.25);
  const q3 = quantile(v, 0.75);
  const hiFence = q3 + 1.5 * (q3 - q1);
  return {
    n,
    sum,
    mean,
    median: quantile(v, 0.5),
    sd,
    cv: mean > 0 ? (sd / mean) * 100 : null,
    q1,
    q3,
    p90: quantile(v, 0.9),
    min: v[0],
    max: v[n - 1],
    hiFence,
    // 4건 미만은 사분위가 의미 없어 튐을 세지 않는다
    outliers: n >= 4 ? v.filter((x) => x > hiFence).length : 0,
  };
}

/** 정규분포 확률밀도 */
export const normalPdf = (x: number, mean: number, sd: number) => (sd > 0 ? Math.exp(-((x - mean) ** 2) / (2 * sd * sd)) / (sd * Math.sqrt(2 * Math.PI)) : 0);

/** 보기 좋은 칸 폭(1·2·5 × 10ⁿ 분) */
function niceStep(raw: number): number {
  if (raw <= 1) return 1;
  const p = 10 ** Math.floor(Math.log10(raw));
  const m = raw / p;
  return (m <= 1 ? 1 : m <= 2 ? 2 : m <= 5 ? 5 : 10) * p;
}

export type Histogram = {
  /** 칸 경계(분): edges[i] ~ edges[i+1] */
  edges: number[];
  counts: number[];
  /** 같은 평균·표준편차의 정규분포라면 칸마다 몇 건일지(곡선) */
  normal: number[];
  /** 칸 위치로 바꾼 값(0 = 첫 칸 왼쪽 끝, counts.length = 끝 칸 오른쪽 끝). 그림의 세로선 자리 */
  pos: (x: number) => number;
};

/** 막대 분포 + 정규분포 기대 건수. 칸 수는 스터지스 규칙(1+log2 n, 6~16칸), 맨 끝 칸은 P99 위를 모두 담는다 */
export function histogram(xs: number[], s: Stats | null = stats(xs)): Histogram | null {
  if (!s || s.n < 2) return null;
  const v = [...xs].sort((a, b) => a - b);
  const top = Math.max(quantile(v, 0.99), s.min + 1);
  const bins = Math.min(16, Math.max(6, Math.ceil(1 + Math.log2(s.n))));
  const step = niceStep((top - s.min) / bins);
  const start = Math.floor(s.min / step) * step;
  const k = Math.max(1, Math.ceil((top - start) / step + 1e-9));
  const edges = Array.from({ length: k + 1 }, (_, i) => start + i * step);
  const counts = Array.from({ length: k }, () => 0);
  for (const x of v) counts[Math.min(k - 1, Math.max(0, Math.floor((x - start) / step)))]++;
  const normal = counts.map((_, i) => s.n * step * normalPdf(start + (i + 0.5) * step, s.mean, s.sd));
  return { edges, counts, normal, pos: (x: number) => (x - start) / step };
}

/** 가장 작은 제곱 직선 y = a + b·x 와 상관계수 r(점 3개 미만이거나 x가 모두 같으면 null) */
export function regression(pts: { x: number; y: number }[]): { a: number; b: number; r: number } | null {
  const n = pts.length;
  if (n < 3) return null;
  const mx = pts.reduce((s, p) => s + p.x, 0) / n;
  const my = pts.reduce((s, p) => s + p.y, 0) / n;
  let sxx = 0;
  let syy = 0;
  let sxy = 0;
  for (const p of pts) {
    sxx += (p.x - mx) ** 2;
    syy += (p.y - my) ** 2;
    sxy += (p.x - mx) * (p.y - my);
  }
  if (sxx === 0) return null;
  const b = sxy / sxx;
  return { a: my - b * mx, b, r: syy === 0 ? 0 : sxy / Math.sqrt(sxx * syy) };
}

/** 견적 줄 공임을 그 줄이 든 공정 칸에 똑같이 나눔(한 줄이 탈착·판금·도장 칸에 같이 들면 3등분) */
export function splitLabor(steps: { id: string; lineIds: string[] }[], lines: Map<string, number>): Map<string, number> {
  const uses = new Map<string, number>();
  for (const s of steps) for (const l of new Set(s.lineIds)) uses.set(l, (uses.get(l) ?? 0) + 1);
  const out = new Map<string, number>();
  for (const s of steps) {
    let won = 0;
    for (const l of new Set(s.lineIds)) won += (lines.get(l) ?? 0) / (uses.get(l) ?? 1);
    out.set(s.id, won);
  }
  return out;
}

/** 묶는 기준(보고서 위 '묶는 기준'). 조합은 '·'로 잇는다 */
export const DIMS = { car: "차량", body: "차형", part: "파츠", process: "공정", worker: "작업자" } as const;
export type Dim = keyof typeof DIMS;
export const GROUPINGS: Dim[][] = [
  ["part", "process"],
  ["process"],
  ["part"],
  ["worker"],
  ["car"],
  ["body"],
  ["worker", "process"],
  ["body", "process"],
  ["body", "part", "process"],
  ["worker", "part", "process"],
];
export const groupingKey = (g: Dim[]) => g.join(".");
export const groupingLabel = (g: Dim[]) => g.map((d) => DIMS[d]).join("×");
export function groupingOf(v: string | undefined): Dim[] {
  return GROUPINGS.find((g) => groupingKey(g) === v) ?? GROUPINGS[0];
}

// ── 인력 판단·예측(대표 2026-12-17 "추가 인력투입이 필요한 상황인지 의사결정", "추가 인력 투입에 대한 예측분석") ──

/** 판정 기준. 가동률 = 실제 작업 시간 ÷ 투입(출근) 시간 */
export const STAFF_RULE = {
  /** 목표 가동률: 이만큼만 일이 차 있어야 급한 일·재작업·이동을 받아낼 수 있다 */
  target: 85,
  /** 이 위면 '인력 추가 검토'(대기·밀린 일 중 하나와 같이 넘을 때) */
  high: 85,
  /** 이 위면 '주의' */
  watch: 75,
  /** 이 아래면 '여유'(다른 공정 지원 가능) */
  low: 60,
  /** 칸이 시작되기 전 기다린 시간 중앙값(시작~끝 그대로) 기준 */
  waitHours: 4,
  /** 밀린 일(지금 남은 칸 시간 ÷ 하루 가능 시간) 기준 일수 */
  backlogDays: 2,
  /** 연장근무 비율(출근 시간 중 업무 시간 밖) 기준 % */
  overtime: 10,
  /** 예측에 쓰는 지난 주 수 */
  weeks: 12,
  /** 앞으로 몇 주 예측 */
  ahead: 4,
} as const;

export type Verdict = { tone: "danger" | "warn" | "ok" | "neutral"; text: string };

/** 공정(또는 전체) 하나의 인력 판정 */
export function staffVerdict(x: { util: number | null; waitMed: number | null; backlogDays: number | null; overtime?: number | null }, r: { high: number; watch: number; low: number; waitHours: number; backlogDays: number; overtime: number } = STAFF_RULE): Verdict {
  if (x.util == null) return { tone: "neutral", text: "자료 부족" };
  const signals = [
    x.waitMed != null && x.waitMed >= r.waitHours ? "대기 김" : null,
    x.backlogDays != null && x.backlogDays >= r.backlogDays ? "밀린 일 많음" : null,
    x.overtime != null && x.overtime >= r.overtime ? "연장 많음" : null,
  ].filter((s): s is string => !!s);
  if (x.util >= r.high && signals.length) return { tone: "danger", text: `인력 추가 검토(${signals.join("·")})` };
  if (x.util >= r.high) return { tone: "warn", text: "주의(가동률 높음)" };
  if (x.util >= r.watch || signals.length) return { tone: "warn", text: signals.length ? `주의(${signals.join("·")})` : "주의" };
  if (x.util < r.low) return { tone: "ok", text: "여유(다른 공정 지원 가능)" };
  return { tone: "ok", text: "적정" };
}

/** 주별 값 → 다음 주들 예측: 추세(가장 작은 제곱 직선)와 최근 4주 평균을 반씩 섞는다(추세만 쓰면 튀는 주에 끌려감). 음수는 0 */
export function forecastWeeks(hist: number[], ahead: number): { values: number[]; trend: number | null } {
  if (!hist.length) return { values: Array.from({ length: ahead }, () => 0), trend: null };
  const recent = hist.slice(-4);
  const ma = recent.reduce((a, x) => a + x, 0) / recent.length;
  const reg = regression(hist.map((y, i) => ({ x: i, y })));
  const values = Array.from({ length: ahead }, (_, k) => {
    const t = reg ? reg.a + reg.b * (hist.length + k) : ma;
    return Math.max(0, (t + ma) / 2);
  });
  return { values, trend: reg ? reg.b : null };
}

/** 얼랑 C(M/M/c): 일이 왔을 때 기다려야 할 확률. a = 도착률 × 평균 작업시간(필요 인원 수), c = 인원 */
export function erlangC(c: number, a: number): number | null {
  if (c <= 0 || a <= 0) return a <= 0 ? 0 : null;
  if (a >= c) return null;
  let term = 1;
  let sum = 1;
  for (let k = 1; k < c; k++) {
    term *= a / k;
    sum += term;
  }
  const last = (term * a) / c;
  const top = last * (c / (c - a));
  return top / (sum + top);
}

/** 인원 c명일 때 예상 가동률·평균 대기(시간). demandH = 주 작업 시간, perPersonH = 1인 주 투입 시간, meanJobH = 칸 하나 평균 작업 시간 */
export function whatIf(c: number, demandH: number, perPersonH: number, meanJobH: number): { util: number | null; waitH: number | null } {
  if (c <= 0 || perPersonH <= 0) return { util: null, waitH: null };
  const util = (demandH / (c * perPersonH)) * 100;
  if (demandH <= 0 || meanJobH <= 0) return { util, waitH: 0 };
  const a = demandH / perPersonH; // 일을 다 하려면 필요한 인원(전담 환산)
  const p = erlangC(c, a);
  if (p == null) return { util, waitH: null }; // 감당 못 함(일이 계속 밀림)
  return { util, waitH: (p * meanJobH) / (c - a) };
}

/** 목표 가동률로 일을 해내는 데 필요한 인원(전담 환산, 소수 한 자리) */
export const needPeople = (demandH: number, perPersonH: number, target: number = STAFF_RULE.target) => (perPersonH > 0 ? demandH / (perPersonH * (target / 100)) : null);
