// 차형별 면 그림(실루엣·부위 구역)을 JSON 으로 꺼낸다 — cuts.py 입력. 사용: npx tsx scripts/car-art/dump-views.ts > views.json
import { viewDefsOf } from "../../src/modules/repair/body-map";

const out: Record<string, unknown> = {};
for (const b of ["sedan", "hatch", "suv", "van", "truck", "pickup"] as const)
  out[b] = viewDefsOf(b)
    .filter((v) => v.view !== "right")
    .map((v) => ({ view: v.view, art: v.art, sil: v.silhouette, shapes: v.shapes.map((s) => ({ part: s.part, d: s.d, box: s.box, clip: s.clip })) }));
console.log(JSON.stringify(out));
