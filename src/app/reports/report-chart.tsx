// 보고서 분석 그림(대표 2026-12-05 "두 보고서에 분석도구 챠트"). 서버에서 SVG로 그려 화면·인쇄·PDF가 같다.
// 색: 계열은 --series-1…8 고정 차례(검증한 범주 팔레트), 상태(판정)는 --ok·--warn·--danger + 글자, 칸 그림은 한 색 진하기.
// 막대마다 <title>(마우스 올리면 값). 같은 값은 그림 아래 표에도 있다.
import type { RChart } from "@/modules/report/kit";
import { fmtMetric } from "@/modules/report/service";

const W = 640;
const LABEL = 116;
const RIGHT = 56;
const series = (i: number) => `var(--series-${(i % 8) + 1})`;
const TONE = { ok: "var(--ok)", warn: "var(--warn)", danger: "var(--danger)", neutral: "var(--muted)" } as const;
const cut = (s: string, n = 9) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);
const num = (v: number | null | undefined) => (v == null || !Number.isFinite(v) ? 0 : v);

/** 가로 막대: 왼쪽(기준선)은 각지게, 오른쪽(값 끝)만 4px 둥글게 */
function hpath(x: number, y: number, w: number, h: number) {
  const r = Math.min(4, w / 2, h / 2);
  if (w <= 0) return "";
  return `M${x},${y}h${w - r}a${r},${r} 0 0 1 ${r},${r}v${h - 2 * r}a${r},${r} 0 0 1 ${-r},${r}h${-(w - r)}z`;
}
/** 세로 막대: 아래(기준선)는 각지게, 위(값 끝)만 둥글게 */
function vpath(x: number, y: number, w: number, h: number) {
  const r = Math.min(4, w / 2, h / 2);
  if (h <= 0) return "";
  return `M${x},${y + h}v${-(h - r)}a${r},${r} 0 0 1 ${r},${-r}h${w - 2 * r}a${r},${r} 0 0 1 ${r},${r}v${h - r}z`;
}

function Legend({ c }: { c: RChart }) {
  if (c.kind === "heat" || c.series.length < 2) return null;
  return (
    <div className="mb-1 flex flex-wrap gap-x-3 gap-y-1 text-xs">
      {c.series.map((s, i) => (
        <span key={s.label} className="inline-flex items-center gap-1">
          <span aria-hidden className="inline-block h-2.5 w-2.5 rounded-sm" style={{ background: series(i) }} />
          {s.label}
        </span>
      ))}
    </div>
  );
}

const isEmpty = (c: RChart) => (c.kind === "heat" ? !(c.grid ?? []).some((r) => r.some((v) => v > 0)) : !c.cats.length || !c.series.some((s) => s.values.some((v) => num(v) > 0)));

export function ReportChart({ c }: { c: RChart }) {
  if (isEmpty(c)) return <p className="text-sm text-[var(--muted)]">{c.empty ?? "그릴 자료가 없습니다."}</p>;
  return (
    <figure>
      <Legend c={c} />
      {c.kind === "heat" ? <Heat c={c} /> : c.kind === "bar" ? <VBar c={c} /> : <HBar c={c} />}
      {c.note && <figcaption className="mt-1 text-xs text-[var(--muted)]">{c.note}</figcaption>}
    </figure>
  );
}

/** 가로 막대(hbar = 계열 묶음, stack = 계열 쌓기) */
function HBar({ c }: { c: RChart }) {
  const stack = c.kind === "stack";
  const ns = stack ? 1 : c.series.length;
  const bh = ns > 2 ? 9 : 14;
  const gh = ns * bh + (ns - 1) * 2;
  const gap = 10;
  const top = c.marks?.length ? 16 : 4;
  const H = top + c.cats.length * (gh + gap) + 4;
  const tot = (i: number) => (stack ? c.series.reduce((a, s) => a + num(s.values[i]), 0) : Math.max(...c.series.map((s) => num(s.values[i]))));
  const max = c.max ?? Math.max(1e-9, ...c.cats.map((_, i) => tot(i)), ...(c.marks ?? []).map((m) => m.at));
  const pw = W - LABEL - RIGHT;
  const sx = (v: number) => (v / max) * pw;
  return (
    <svg viewBox={`0 0 ${W} ${H}`} width="100%" role="img" aria-label={c.title} className="block max-w-[52rem] overflow-visible text-[11px]">
      {[0, 0.5, 1].map((k) => (
        <line key={k} x1={LABEL + pw * k} x2={LABEL + pw * k} y1={top - 2} y2={H - 2} stroke="var(--line)" strokeWidth={1} />
      ))}
      {c.marks?.map((m) => (
        <g key={m.label}>
          <line x1={LABEL + sx(m.at)} x2={LABEL + sx(m.at)} y1={top - 4} y2={H - 2} stroke="var(--muted)" strokeDasharray="3 3" strokeWidth={1} />
          <text x={LABEL + sx(m.at)} y={10} textAnchor="middle" fill="var(--muted)">
            {m.label}
          </text>
        </g>
      ))}
      {c.cats.map((cat, i) => {
        const y = top + i * (gh + gap);
        let acc = 0;
        return (
          <g key={`${cat}-${i}`}>
            <text x={LABEL - 6} y={y + gh / 2 + 4} textAnchor="end" fill="var(--fg)">
              <title>{cat}</title>
              {cut(cat)}
            </text>
            {c.series.map((s, j) => {
              const v = num(s.values[i]);
              if (stack) {
                const x = LABEL + sx(acc);
                acc += v;
                const w = Math.max(0, sx(v) - (v > 0 ? 2 : 0));
                return v > 0 ? (
                  <rect key={s.label} x={x} y={y} width={w} height={bh} rx={j === c.series.length - 1 || acc >= tot(i) ? 3 : 0} fill={series(j)}>
                    <title>{`${cat} · ${s.label}: ${fmtMetric(v, c.unit)}`}</title>
                  </rect>
                ) : null;
              }
              const yy = y + j * (bh + 2);
              const fill = ns === 1 && c.tones?.[i] ? TONE[c.tones[i]!] : series(j);
              const tag = ns === 1 && c.tags?.[i] != null ? c.tags[i]! : fmtMetric(s.values[i] ?? null, c.unit);
              return (
                <g key={s.label}>
                  <path d={hpath(LABEL, yy, sx(v), bh)} fill={fill}>
                    <title>{`${cat}${ns > 1 ? ` · ${s.label}` : ""}: ${fmtMetric(s.values[i] ?? null, c.unit)}`}</title>
                  </path>
                  {ns <= 2 && (
                    <text x={LABEL + sx(v) + 4} y={yy + bh / 2 + 3.5} fill="var(--fg)" className="tabular-nums" fontSize={11}>
                      {tag}
                    </text>
                  )}
                </g>
              );
            })}
            {stack && (
              <text x={LABEL + sx(tot(i)) + 4} y={y + bh / 2 + 4} fill="var(--fg)" className="tabular-nums">
                {c.tags?.[i] ?? fmtMetric(tot(i), c.unit)}
              </text>
            )}
          </g>
        );
      })}
    </svg>
  );
}

/** 세로 막대(분포 등) */
function VBar({ c }: { c: RChart }) {
  const H = 190;
  const base = H - 22;
  const top = 18;
  const left = 8;
  const n = c.cats.length;
  const ns = c.series.length;
  const slot = (W - left * 2) / n;
  const max = c.max ?? Math.max(1e-9, ...c.series.flatMap((s) => s.values.map(num)));
  const bw = Math.min(48, (slot * 0.7) / ns);
  return (
    <svg viewBox={`0 0 ${W} ${H}`} width="100%" role="img" aria-label={c.title} className="block max-w-[52rem] text-[11px]">
      <line x1={left} x2={W - left} y1={base} y2={base} stroke="var(--line-strong)" />
      {c.cats.map((cat, i) => {
        const cx = left + slot * i + slot / 2;
        return (
          <g key={`${cat}-${i}`}>
            {c.series.map((s, j) => {
              const v = num(s.values[i]);
              const h = (v / max) * (base - top);
              const x = cx - (ns * bw + (ns - 1) * 2) / 2 + j * (bw + 2);
              const fill = ns === 1 && c.tones?.[i] ? TONE[c.tones[i]!] : series(j);
              return (
                <g key={s.label}>
                  <path d={vpath(x, base - h, bw, h)} fill={fill}>
                    <title>{`${cat}${ns > 1 ? ` · ${s.label}` : ""}: ${fmtMetric(s.values[i] ?? null, c.unit)}`}</title>
                  </path>
                  {ns === 1 && v > 0 && (
                    <text x={x + bw / 2} y={base - h - 4} textAnchor="middle" fill="var(--fg)" className="tabular-nums">
                      {c.tags?.[i] ?? fmtMetric(v, c.unit)}
                    </text>
                  )}
                </g>
              );
            })}
            <text x={cx} y={H - 6} textAnchor="middle" fill="var(--muted)">
              {cut(cat, 8)}
            </text>
          </g>
        );
      })}
    </svg>
  );
}

/** 칸 그림: 줄(cats) × 열(cols), 값이 클수록 진하게(한 색) */
function Heat({ c }: { c: RChart }) {
  const cols = c.cols ?? [];
  const grid = c.grid ?? [];
  const left = 28;
  const cw = (W - left - 4) / Math.max(1, cols.length);
  const ch = 20;
  const top = 16;
  const H = top + c.cats.length * (ch + 2) + 2;
  const max = Math.max(1, ...grid.flat());
  const every = Math.ceil(cols.length / 12);
  return (
    <svg viewBox={`0 0 ${W} ${H}`} width="100%" role="img" aria-label={c.title} className="block max-w-[52rem] text-[10px]">
      {cols.map((h, j) =>
        j % every === 0 ? (
          <text key={h} x={left + j * cw + cw / 2} y={11} textAnchor="middle" fill="var(--muted)">
            {h}
          </text>
        ) : null,
      )}
      {c.cats.map((r, i) => (
        <g key={r}>
          <text x={left - 6} y={top + i * (ch + 2) + ch / 2 + 4} textAnchor="end" fill="var(--fg)" fontSize={11}>
            {r}
          </text>
          {cols.map((h, j) => {
            const v = grid[i]?.[j] ?? 0;
            const k = v ? 18 + Math.round((v / max) * 82) : 0;
            return (
              <rect key={h} x={left + j * cw + 1} y={top + i * (ch + 2)} width={cw - 2} height={ch} rx={2} fill={v ? `color-mix(in oklab, var(--series-1) ${k}%, var(--surface))` : "var(--surface-2)"}>
                <title>{`${r} ${h}: ${fmtMetric(v, c.unit)}`}</title>
              </rect>
            );
          })}
        </g>
      ))}
    </svg>
  );
}
