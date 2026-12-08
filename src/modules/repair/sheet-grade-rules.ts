// 판금 단계표(테크베이 판금 가이드라인 ver.2, 대표 2026-12-08 "테크베이 기준이다").
// 대표 2026-12-09 "사진 판독 실익이 없다 … 테스트 메뉴는 지우고 제안대로 진행": 사람이 차를 보고 단계를 고르면 금액이 채워진다.
//  · 테크베이 차는 진단 칸을 채우지 않으므로(대표 2026-12-09) 견적의 판금 줄에서 단계를 고른다. 고른 단계는 진단 줄에 둬 다시 계산해도 남는다.
//  · 경·중·심 세 단계(경 3만·중 5만·심 5~15만, 대표 2026-12-09). 처음 값은 경. 퍼티만 작업은 하지 않는다(대표 2026-12-08).
//  · 업체 단가표 판금 칸의 범위(처음 3만~15만)도 이 표의 가장 낮은 금액~가장 높은 금액으로 읽는다.
// 단계 이름·금액·사례는 설정 › 견적 기준 › 판금 단계에서 고친다(대표 원칙 2026-12-04). 화면과 서버가 같이 쓰므로 DB 를 부르지 않는다.

/** 단계 키: 경·중·심 세 단계(대표 2026-12-09 "경 3만, 중 5만, 심 5~15만"). 이름·금액·사례는 설정에서 고친다 */
export const GRADE_KEYS = ["light", "mid", "heavy"] as const;
export type GradeKey = (typeof GRADE_KEYS)[number];
export const isGradeKey = (s: unknown): s is GradeKey => typeof s === "string" && (GRADE_KEYS as readonly string[]).includes(s);

export type GradeTier = {
  k: GradeKey;
  name: string;
  /** 금액(원). 범위 단계(심)는 가장 낮은 금액 */
  won: number;
  /** 범위 단계(심)의 가장 높은 금액(원). 나머지는 null */
  maxWon: number | null;
  /** 이 단계로 보는 손상(가이드라인 대표 사례). 단계를 고를 때 보인다 */
  signs: string;
};

export type SheetGrade = { tiers: GradeTier[] };

/** 처음 값(테크베이 가이드라인을 경·중·심으로 묶음, 퍼티만 작업은 하지 않음) */
export const DEFAULT_GRADE: SheetGrade = {
  tiers: [
    { k: "light", name: "경", won: 30_000, maxWon: null, signs: "판금이 필요한 경미한 손상(1~2시간), 플라스틱 범퍼 복원. 문콕처럼 작아도 퍼티만 작업은 하지 않으므로 이 단계부터" },
    {
      k: "mid",
      name: "중",
      won: 50_000,
      maxWon: null,
      signs: "철판이 패인 상태, 길고 깊게 패인 상태, 휀더 라인·캐릭터라인에 걸친 판금, 휀더 아치 변형, 사이드스커트 하부 박리·긁힘, 전 작업 미흡(퍼티로 대충 마감·내부 피스 고정), 사이드미러 오버홀 뒤 작업(2~3시간)",
    },
    {
      k: "heavy",
      name: "심",
      won: 50_000,
      maxWon: 150_000,
      signs: "교환 수준 이상의 중대 손상: 휀더-도어 경계부 상처·도장 손상, 도장 손상으로 생긴 표면 부식, 기존 사고수리 퍼티 제거·단차 조정, 사이드실 하부 전반 박리·부식, 철판 녹, 사이드스커트 교체 수준, 범퍼 탈거·오버홀+재생, 체결부 파손(교환·부품값 별도)(3시간 넘음). 담당자와 협의해 금액을 정함",
    },
  ],
};

export const tierOf = (g: SheetGrade, k: string) => g.tiers.find((t) => t.k === k) ?? null;

const man = (n: number) => (n % 10_000 === 0 ? `${n / 10_000}만` : n.toLocaleString("ko-KR"));
/** 금액을 단계 글로: 3만 원 / 5만~15만 원 */
export function tierWonText(t: GradeTier): string {
  if (t.maxWon != null && t.maxWon > t.won) return `${man(t.won)}~${man(t.maxWon)} 원`;
  return `${man(t.won)} 원`;
}

/** 판금 금액 범위: 표의 가장 낮은 금액 ~ 가장 높은 금액(협의 최대). 업체 단가표 판금 칸을 저장할 때 본다 */
export function sheetRange(g: SheetGrade): [number, number] {
  const lo = Math.min(...g.tiers.map((t) => t.won));
  const hi = Math.max(...g.tiers.map((t) => t.maxWon ?? t.won));
  return [lo, hi];
}

/** 처음 단계: 경 */
export const DEFAULT_GRADE_KEY: GradeKey = "light";

/**
 * 진단 줄의 단계 → 단계·금액. 단계가 없으면 경. 심(범위 단계)은 정한 금액(범위 밖이면 범위 끝으로), 없으면 가장 낮은 금액.
 */
export function sheetWonOf(g: SheetGrade, d: { sheetGrade?: string | null; sheetWon?: number | null }): { tier: GradeTier; won: number } {
  const tier = tierOf(g, isGradeKey(d.sheetGrade) ? d.sheetGrade : DEFAULT_GRADE_KEY) ?? g.tiers[0];
  if (tier.maxWon != null && d.sheetWon != null) return { tier, won: Math.min(Math.max(d.sheetWon, tier.won), tier.maxWon) };
  return { tier, won: tier.won };
}

/** 저장 전에 고친 값 다듬기. 이상하면 사람 말로 된 오류 글 */
export function cleanGrade(input: { tiers: { k: string; name: string; won: string; maxWon: string; signs: string }[] }): { ok: true; grade: SheetGrade } | { ok: false; error: string } {
  const num = (s: string) => {
    const t = s.replace(/[,\s원]/g, "");
    return t === "" ? null : Number(t);
  };
  const tiers: GradeTier[] = [];
  for (const k of GRADE_KEYS) {
    const r = input.tiers.find((t) => t.k === k);
    const base = tierOf(DEFAULT_GRADE, k)!;
    if (!r) {
      tiers.push(base);
      continue;
    }
    const name = r.name.trim() || base.name;
    const won = num(r.won);
    const maxWon = k === "heavy" ? num(r.maxWon) : null;
    if (won == null || !Number.isInteger(won) || won <= 0 || won > 5_000_000) return { ok: false, error: `${name}: 금액은 1~500만 원 사이 숫자로 적어 주세요` };
    if (maxWon != null && (!Number.isInteger(maxWon) || maxWon > 5_000_000)) return { ok: false, error: `${name}: 가장 높은 금액은 500만 원까지 숫자로 적어 주세요` };
    if (maxWon != null && maxWon < won) return { ok: false, error: `${name}: 가장 높은 금액이 금액보다 작습니다` };
    tiers.push({ k, name: name.slice(0, 30), won, maxWon: maxWon != null && maxWon > won ? maxWon : null, signs: r.signs.trim().slice(0, 600) || base.signs });
  }
  return { ok: true, grade: { tiers } };
}

/** 저장된 값(예전 모양·빠진 칸 포함)을 지금 모양으로. 예전 다섯 단계(퍼티만·한판 기본 등)·사진 판독용 칸은 버린다 */
export function normGrade(raw: unknown): SheetGrade {
  const r = (raw ?? {}) as { tiers?: Partial<GradeTier>[] };
  const tiers = GRADE_KEYS.map((k) => {
    const base = tierOf(DEFAULT_GRADE, k)!;
    const t = Array.isArray(r.tiers) ? r.tiers.find((x) => x?.k === k) : undefined;
    if (!t) return base;
    const won = typeof t.won === "number" && t.won > 0 ? t.won : base.won;
    return {
      k,
      name: typeof t.name === "string" && t.name.trim() ? t.name : base.name,
      won,
      maxWon: k === "heavy" ? (typeof t.maxWon === "number" && t.maxWon > won ? t.maxWon : null) : null,
      signs: typeof t.signs === "string" && t.signs.trim() ? t.signs : base.signs,
    };
  });
  return { tiers };
}
