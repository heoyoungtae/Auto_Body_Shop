// 차 그림에 구역이 없는 작은 탈부착 부품(가니쉬·도어캐치·몰딩 …)을 종류별로 그린 그림(대표 2026-12-07).
// 차종마다 모양이 달라 정확한 도면은 아니고, 무엇을 떼어 냈는지 알아보게 하는 그림이다.

type Art = { vb: string; body: string[]; line?: string[] };
// 몸통(칠 + 선), 안쪽 선
const ARTS: Record<string, Art> = {
  garnish: { vb: "0 0 120 48", body: ["M6,30 C30,16 86,14 114,20 L112,28 C86,24 34,26 8,38 Z"], line: ["M16,31 C38,22 84,20 106,24"] },
  molding: { vb: "0 0 120 40", body: ["M6,16 L114,16 Q118,20 114,24 L6,24 Q2,20 6,16 Z"], line: ["M10,20 L110,20"] },
  catch: { vb: "0 0 120 48", body: ["M12,16 L104,16 Q114,16 114,24 Q114,32 104,32 L12,32 Q4,32 4,24 Q4,16 12,16 Z"], line: ["M20,21 L76,21 Q80,24 76,27 L20,27 Q16,24 20,21 Z", "M98,24 m-3.5,0 a3.5,3.5 0 1,0 7,0 a3.5,3.5 0 1,0 -7,0"] },
  mirror: { vb: "0 0 120 64", body: ["M14,14 C40,6 88,8 106,18 C114,28 110,42 98,48 L26,48 C12,44 6,24 14,14 Z", "M80,48 L92,48 L98,60 L74,60 Z"], line: ["M22,22 C44,16 84,17 98,24 C102,32 98,38 92,40 L30,40 C22,38 18,28 22,22 Z"] },
  lamp: { vb: "0 0 120 56", body: ["M8,42 L22,16 C52,8 92,10 114,22 L104,46 C70,50 38,50 8,42 Z"], line: ["M40,30 m-10,0 a10,10 0 1,0 20,0 a10,10 0 1,0 -20,0", "M72,30 m-8,0 a8,8 0 1,0 16,0 a8,8 0 1,0 -16,0", "M24,40 L100,40"] },
  grille: { vb: "0 0 120 52", body: ["M10,10 L110,10 L102,44 L18,44 Z"], line: ["M14,18 L106,18", "M15,26 L104,26", "M17,34 L102,34"] },
  emblem: { vb: "0 0 120 52", body: ["M60,8 C88,8 104,16 104,26 C104,36 88,44 60,44 C32,44 16,36 16,26 C16,16 32,8 60,8 Z"], line: ["M60,14 C82,14 94,20 94,26 C94,32 82,38 60,38 C38,38 26,32 26,26 C26,20 38,14 60,14 Z"] },
  spoiler: { vb: "0 0 120 48", body: ["M6,22 C40,10 84,10 114,16 L112,24 C84,20 40,22 8,30 Z", "M34,24 L40,24 L42,40 L32,40 Z", "M84,20 L90,20 L92,38 L82,38 Z"] },
  // 기타 부품(이름만으론 어떤 부품인지 모름): 볼트 구멍 있는 판 조각
  other: { vb: "0 0 120 48", body: ["M10,12 L110,12 Q114,12 114,16 L114,32 Q114,36 110,36 L10,36 Q6,36 6,32 L6,16 Q6,12 10,12 Z"], line: ["M22,24 m-4,0 a4,4 0 1,0 8,0 a4,4 0 1,0 -8,0", "M98,24 m-4,0 a4,4 0 1,0 8,0 a4,4 0 1,0 -8,0"] },
  wheel: { vb: "0 0 64 64", body: ["M32,4 a28,28 0 1,0 0.01,0 Z"], line: ["M32,14 a18,18 0 1,0 0.01,0 Z", "M32,26 a6,6 0 1,0 0.01,0 Z", "M32,14 L32,26 M49,26 L38,30 M43,47 L36,37 M21,47 L28,37 M15,26 L26,30"] },
};
/** 관제 파츠 이름으로 짐작(견적 줄에 낱말이 없을 때) */
const BY_RSC: Record<string, string> = { 가니시: "garnish", 도어캐치: "catch", 사이드미러: "mirror", "기타 부품": "other" };
export const smallArtKind = (kind: string | null, rscPart: string) => (kind && ARTS[kind] ? kind : (BY_RSC[rscPart] ?? null));

export function SmallPartArt({ kind, color, width = 150 }: { kind: string; color: string; width?: number }) {
  const a = ARTS[kind];
  if (!a) return null;
  const [, , w, h] = a.vb.split(" ").map(Number);
  return (
    <svg viewBox={a.vb} width={width} height={Math.round((width * h) / w)} className="block max-w-full" aria-hidden>
      {a.body.map((d, i) => (
        <g key={i}>
          <path d={d} fill="var(--car-body)" />
          <path d={d} fill={color} opacity={0.38} />
          <path d={d} fill="none" stroke="var(--car-ink)" strokeWidth={1.8} strokeLinejoin="round" />
        </g>
      ))}
      {a.line?.map((d, i) => <path key={`l${i}`} d={d} fill="none" stroke="var(--car-ink)" strokeWidth={1.2} strokeLinecap="round" />)}
    </svg>
  );
}
