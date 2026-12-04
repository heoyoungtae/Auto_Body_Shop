// 긴 인쇄 서식을 쪽으로 나누기(대표 2026-12-04): 쪽마다 같은 양식 머리를 다시 찍고 '1/2쪽'을 적는다.
// 서버·브라우저 어디서나 부른다(_fit-page.tsx 는 브라우저 전용이라 따로 둔다).
/** 줄을 쪽으로 고르게 나눈다(한 쪽에 많아야 per 줄). 줄이 없어도 한 쪽 */
export function splitPages<T>(items: T[], per: number): T[][] {
  const n = Math.max(1, Math.ceil(items.length / per));
  const size = Math.ceil(items.length / n) || 1;
  return Array.from({ length: n }, (_, i) => items.slice(i * size, (i + 1) * size));
}

/** 쪽 표시: 여러 쪽일 때만 '1/2쪽' */
export function PageNo({ no, of, className = "" }: { no: number; of: number; className?: string }) {
  return of > 1 ? <span className={`font-semibold ${className}`}>{no}/{of}쪽</span> : null;
}
