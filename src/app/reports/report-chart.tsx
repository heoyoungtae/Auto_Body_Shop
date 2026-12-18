// 보고서 분석 그림(대표 2026-12-05 "두 보고서에 분석도구 챠트"). 서버에서 SVG로 그려 화면·인쇄·PDF가 같다.
// 색: 계열은 --series-1…8 고정 차례(검증한 범주 팔레트), 상태(판정)는 --ok·--warn·--danger + 글자, 칸 그림은 한 색 진하기.
// 막대마다 <title>(마우스 올리면 값). 같은 값은 그림 아래 표에도 있다.
import type { RChart } from "@/modules/report/kit";
import { fmtMetric } from "@/modules/report/service";

const W = 640;
/** 칸 그림(한 줄 전체 폭) 그리는 폭 */
const HEAT_W = 1200;
/** 글자 폭 어림(px): 한글·한자 1em, 그 밖 0.6em. 이름 칸·값 칸 폭을 글자에 맞춰 잡아 잘림·겹침을 막는다(대표 2026-12-05) */
export const textW = (t: string, size = 11) => [...t].reduce((a, ch) => a + (/[\u1100-\u11ff\u3130-\u318f\uac00-\ud7a3\u4e00-\u9fff]/.test(ch) ? 1 : 0.6), 0) * size;
const maxW = (ts: string[], size = 11) => Math.max(0, ...ts.map((t) => textW(t, size)));
const series = (i: number) => `var(--series-${(i % 8) + 1})`;
const TONE = { ok: "var(--ok)", warn: "var(--warn)", danger: "var(--danger)", neutral: "var(--muted)" } as const;
/** 폭(px)에 맞춰 자름(넘칠 때만 …) */
const fit = (s: string, px: number, size = 11) => {
  if (textW(s, size) <= px) return s;
  let out = s;
  while (out.length > 1 && textW(`${out}…`, size) > px) out = out.slice(0, -1);
  return `${out}…`;
};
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
  if (c.kind === "heat" || c.kind === "scatter" || c.series.length < 2) return null;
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

const isEmpty = (c: RChart) => (c.kind === "scatter" ? !(c.points ?? []).length : c.kind === "heat" ? !(c.grid ?? []).some((r) => r.some((v) => v > 0)) : !c.cats.length || !c.series.some((s) => s.values.some((v) => num(v) > 0)));

export function ReportChart({ c }: { c: RChart }) {
  if (isEmpty(c)) return <p className="text-sm text-[var(--muted)]">{c.empty ?? "그릴 자료가 없습니다."}</p>;
  return (
    <figure>
      <Legend c={c} />
      {c.kind === "heat" ? <Heat c={c} /> : c.kind === "bar" ? <VBar c={c} /> : c.kind === "scatter" ? <Scatter c={c} /> : <HBar c={c} />}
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
  const LABEL = Math.min(200, Math.max(48, maxW(c.cats) + 10));
  const tagOf = (i: number, j: number) => (stack ? (c.tags?.[i] ?? fmtMetric(tot(i), c.unit)) : ns === 1 && c.tags?.[i] != null ? c.tags[i]! : fmtMetric(c.series[j]?.values[i] ?? null, c.unit));
  const tagsShown = ns <= 2 || stack ? c.cats.flatMap((_, i) => (stack ? [tagOf(i, 0)] : c.series.map((__, j) => tagOf(i, j)))) : [];
  const RIGHT = Math.min(180, Math.max(16, maxW(tagsShown) + 10));
  const pw = W - LABEL - RIGHT;
  const sx = (v: number) => (v / max) * pw;
  return (
    <svg viewBox={`0 0 ${W} ${H}`} width="100%" role="img" aria-label={c.title} fontSize={11} className="block max-w-[52rem]">
      {[0, 0.5, 1].map((k) => (
        <line key={k} x1={LABEL + pw * k} x2={LABEL + pw * k} y1={top - 2} y2={H - 2} stroke="var(--line)" strokeWidth={1} />
      ))}
      {c.marks?.map((m) => (
        <g key={m.label}>
          <title>{m.label}</title>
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
              {fit(cat, LABEL - 10)}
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
              const tag = tagOf(i, j);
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
                {tagOf(i, 0)}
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
  const H = c.vmarks?.length || c.hline ? 214 : 190;
  const base = H - 22;
  const top = c.vmarks?.length || c.hline ? 42 : 18;
  const left = 8;
  const n = c.cats.length;
  const ns = c.series.length;
  const slot = (W - left * 2) / n;
  const max = c.max ?? Math.max(1e-9, ...c.series.flatMap((s) => s.values.map(num)), ...(c.curve ?? []).map(num), c.hline?.at ?? 0);
  const nsW = ns > 1 ? Math.max(1, ...c.cats.map((_, i) => c.series.filter((s) => s.values[i] != null).length)) : ns;
  const bw = Math.min(48, (slot * 0.7) / nsW);
  const y = (v: number) => base - (v / max) * (base - top);
  // 분포 위 곡선(정규분포 기대 건수 등)·세로 점선(평균·중앙값 등)·가로 점선(해낼 수 있는 시간 등), 대표 2026-12-17
  const curve = c.curve?.length ? c.curve.map((v, i) => `${i ? "L" : "M"}${(left + slot * i + slot / 2).toFixed(1)},${y(num(v)).toFixed(1)}`).join("") : null;
  return (
    <svg viewBox={`0 0 ${W} ${H}`} width="100%" role="img" aria-label={c.title} fontSize={11} className="block max-w-[52rem]">
      <line x1={left} x2={W - left} y1={base} y2={base} stroke="var(--line-strong)" />
      {c.hline && (
        <g>
          <title>{c.hline.label}</title>
          <line x1={left} x2={W - left} y1={y(c.hline.at)} y2={y(c.hline.at)} stroke="var(--danger)" strokeDasharray="5 3" strokeWidth={1.2} />
          <text x={left} y={10} textAnchor="start" fill="var(--danger)" fontSize={10}>
            {`- - ${c.hline.label}`}
          </text>
        </g>
      )}
      {c.vmarks?.map((m, k) => {
        const x = left + slot * m.at;
        return (
          <g key={`${m.label}-${k}`}>
            <title>{m.label}</title>
            <line x1={x} x2={x} y1={top - 6} y2={base} stroke="var(--muted)" strokeDasharray="3 3" strokeWidth={1} />
            <text x={x} y={c.hline ? 24 : 10 + (k % 2) * 12} textAnchor="middle" fill="var(--muted)" fontSize={10}>
              {m.label}
            </text>
          </g>
        );
      })}
      {c.cats.map((cat, i) => {
        const cx = left + slot * i + slot / 2;
        return (
          <g key={`${cat}-${i}`}>
            {c.series.map((s, j) => {
              if (s.values[i] == null && ns > 1) return null;
              // 값이 있는 계열만 가운데 모아 놓는다(실적·예측처럼 칸마다 한 계열만 있는 그림)
              const act = c.series.map((x, jj) => (x.values[i] == null ? -1 : jj)).filter((jj) => jj >= 0);
              const na = ns > 1 ? act.length : ns;
              const jx = ns > 1 ? act.indexOf(j) : j;
              const v = num(s.values[i]);
              const h = (v / max) * (base - top);
              const x = cx - (na * bw + (na - 1) * 2) / 2 + jx * (bw + 2);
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
              {fit(cat, slot - 4, 11)}
            </text>
          </g>
        );
      })}
      {curve && <path d={curve} fill="none" stroke="var(--series-2)" strokeWidth={2} pointerEvents="none" />}
    </svg>
  );
}

/** 점 그림(scatter): 가로 x·세로 y, 추세선. 점마다 <title>(무엇인지·값) */
function Scatter({ c }: { c: RChart }) {
  const pts = c.points ?? [];
  const H = 240;
  const left = 56;
  const bottom = 22;
  const top = 8;
  const right = 10;
  const xMax = Math.max(1e-9, ...pts.map((p) => p.x)) * 1.05;
  const yMax = (c.max ?? Math.max(1e-9, ...pts.map((p) => p.y))) * 1.05;
  const sx = (v: number) => left + (v / xMax) * (W - left - right);
  const sy = (v: number) => H - bottom - (v / yMax) * (H - bottom - top);
  const ticks = [0, 0.25, 0.5, 0.75, 1];
  const xu = c.xUnit ?? "시간";
  const ln = c.line;
  return (
    <svg viewBox={`0 0 ${W} ${H}`} width="100%" role="img" aria-label={c.title} fontSize={10} className="block max-w-[52rem]">
      {ticks.map((k) => (
        <g key={k}>
          <line x1={left} x2={W - right} y1={sy(yMax * k)} y2={sy(yMax * k)} stroke="var(--line)" />
          <text x={left - 4} y={sy(yMax * k) + 3} textAnchor="end" fill="var(--muted)" className="tabular-nums">
            {c.unit === "원" ? `${Math.round((yMax * k) / 10000).toLocaleString("ko-KR")}만` : fmtMetric(yMax * k, c.unit)}
          </text>
          <text x={sx(xMax * k)} y={H - 6} textAnchor={k === 1 ? "end" : k === 0 ? "start" : "middle"} fill="var(--muted)" className="tabular-nums">
            {fmtMetric(xMax * k, xu)}
          </text>
        </g>
      ))}
      {pts.map((p, i) => (
        <circle key={i} cx={sx(p.x)} cy={sy(p.y)} r={3} fill="var(--series-1)" fillOpacity={0.55}>
          <title>{`${p.tip ? `${p.tip} · ` : ""}${fmtMetric(p.x, xu)} · ${fmtMetric(p.y, c.unit)}`}</title>
        </circle>
      ))}
      {ln && (
        <line x1={sx(0)} y1={sy(Math.max(0, ln.a))} x2={sx(xMax)} y2={sy(Math.min(yMax, Math.max(0, ln.a + ln.b * xMax)))} stroke="var(--series-2)" strokeWidth={2} />
      )}
    </svg>
  );
}

/** 칸 그림: 줄(cats) × 열(cols), 값이 클수록 진하게(한 색). 줄 이름 폭은 글자에 맞추고, 열 이름이 칸보다 길면 비스듬히 눕힌다 */
function Heat({ c }: { c: RChart }) {
  // 칸 그림은 패널 2개 폭(한 줄 전체)을 쓴다(대표 2026-12-05). 넓은 틀에 맞춰 그린다
  const W = HEAT_W;
  const cols = c.cols ?? [];
  const grid = c.grid ?? [];
  const left = Math.min(200, Math.max(28, maxW(c.cats, 12) + 12));
  const longest = maxW(cols, 12);
  const slant = longest > (W - left - 4) / Math.max(1, cols.length) - 4;
  // 눕힌 이름은 오른쪽 위로 뻗으므로 마지막 열 이름이 넘치지 않게 오른쪽을 비운다
  const padR = slant ? Math.min(110, Math.round(longest * 0.72)) : 4;
  const cw = (W - left - padR) / Math.max(1, cols.length);
  const ch = 24;
  const top = slant ? Math.min(130, Math.round(longest * 0.72) + 14) : 20;
  const H = top + c.cats.length * (ch + 2) + 2;
  const max = Math.max(1, ...grid.flat());
  return (
    <svg viewBox={`0 0 ${W} ${H}`} width="100%" role="img" aria-label={c.title} fontSize={12} className="block">
      {cols.map((h, j) => {
        const x = left + j * cw + cw / 2;
        return slant ? (
          <text key={h} x={x} y={top - 6} transform={`rotate(-45 ${x} ${top - 6})`} textAnchor="start" fill="var(--muted)">
            <title>{h}</title>
            {fit(h, 160, 12)}
          </text>
        ) : (
          <text key={h} x={x} y={13} textAnchor="middle" fill="var(--muted)">
            {h}
          </text>
        );
      })}
      {c.cats.map((r, i) => (
        <g key={r}>
          <text x={left - 6} y={top + i * (ch + 2) + ch / 2 + 4} textAnchor="end" fill="var(--fg)" fontSize={12}>
            <title>{r}</title>
            {fit(r, 190, 12)}
          </text>
          {cols.map((h, j) => {
            const v = grid[i]?.[j] ?? 0;
            const k = v ? 18 + Math.round((v / max) * 82) : 0;
            return (
              <g key={h}>
                <rect x={left + j * cw + 1} y={top + i * (ch + 2)} width={cw - 2} height={ch} rx={2} fill={v ? `color-mix(in oklab, var(--series-1) ${k}%, var(--surface))` : "var(--surface-2)"}>
                  <title>{`${r} · ${h}: ${fmtMetric(v, c.unit)}`}</title>
                </rect>
                {/* 칸이 넉넉하면 값도 적는다(색만으로 읽지 않게) */}
                {v > 0 && cw >= textW(String(v), 11) + 8 && (
                  <text x={left + j * cw + cw / 2} y={top + i * (ch + 2) + ch / 2 + 4} textAnchor="middle" fill="var(--fg)" fontSize={11} pointerEvents="none" className="tabular-nums">
                    {v}
                  </text>
                )}
              </g>
            );
          })}
        </g>
      ))}
    </svg>
  );
}
