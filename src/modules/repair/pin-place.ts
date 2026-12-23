// 차 그림 위 번호·딱지 자리 잡기: 크기를 재서 서로 겹치지 않는 가장 가까운 자리로 비킨다(대표 2026-12-23 "배지가 겹침").
/** 원하는 자리(가운데)와 반너비·반높이, 벗어나면 안 되는 테두리(그 면의 [x0, y0, x1, y1]: 한 면만 크게 볼 때도 잘리지 않게) */
export type PinBox = { x: number; y: number; hw: number; hh: number; area: [number, number, number, number] };

/** 배지 사이 틈 */
const GAP = 2;
/** 위아래로 비키는 것은 옆보다 이만큼 멀게 친다: '차체' 딱지가 바로 아래 빗금(뗀 자리)을 덮지 않게 옆을 먼저 */
const DOWN = 2;
const hit = (a: PinBox, b: PinBox) =>
  Math.abs(a.x - b.x) < a.hw + b.hw + GAP - 0.01 && Math.abs(a.y - b.y) < a.hh + b.hh + GAP - 0.01;

/** 앞에 있는 것부터 제자리에 두고, 겹치는 것만 옮긴다. 옮길 자리가 없으면 제자리에 둔다 */
export function placePins(boxes: PinBox[]): { x: number; y: number }[] {
  const placed: PinBox[] = [];
  for (const b of boxes) {
    const [x0, y0, x1, y1] = b.area;
    const free = (x: number, y: number) => !placed.some((q) => hit({ ...b, x, y }, q));
    let best = { x: b.x, y: b.y };
    if (!free(b.x, b.y)) {
      // 가장 가까운 빈자리는 제자리와 같은 줄·칸이거나, 놓인 배지의 옆·위아래에 딱 붙는 자리다
      const xs = [b.x, ...placed.flatMap((q) => [q.x + q.hw + b.hw + GAP, q.x - q.hw - b.hw - GAP])];
      const ys = [b.y, ...placed.flatMap((q) => [q.y + q.hh + b.hh + GAP, q.y - q.hh - b.hh - GAP])];
      let far = Infinity;
      for (const y of ys)
        for (const x of xs) {
          if (x < x0 + b.hw || x > x1 - b.hw || y < y0 + b.hh || y > y1 - b.hh) continue;
          const d = Math.hypot(x - b.x, (y - b.y) * DOWN);
          if (d < far - 0.01 && free(x, y)) {
            far = d;
            best = { x, y };
          }
        }
    }
    placed.push({ ...b, ...best });
  }
  return placed.map(({ x, y }) => ({ x, y }));
}
