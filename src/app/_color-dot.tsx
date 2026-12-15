// 차 색 동그라미(대표 2026-12-15): 상품화 앱 색 값(#BCBAB9). 두 톤이면 반씩 칠한다. 값이 없으면 아무것도 그리지 않는다
export function ColorDot({
  hex,
  title,
  size = 12,
}: {
  hex?: string[] | null;
  title?: string;
  size?: number;
}) {
  const xs = (hex ?? []).filter((h) => /^#[0-9A-F]{6}$/i.test(h)).slice(0, 2);
  if (!xs.length) return null;
  const bg =
    xs.length === 1
      ? xs[0]
      : `linear-gradient(90deg, ${xs[0]} 50%, ${xs[1]} 50%)`;
  return (
    <span
      aria-hidden="true"
      title={title}
      className="inline-block shrink-0 rounded-full align-[-1px] ring-1 ring-[var(--border)]"
      style={{ width: size, height: size, background: bg }}
    />
  );
}
