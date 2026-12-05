// 추이 막대 그래프를 PNG 그림으로(한글 문서에 넣을 것). 글자는 그림에 넣지 않고 그림 아래 표로 붙인다. 외부 라이브러리 없음.
import { crc32, deflateSync } from "node:zlib";
import type { RChart } from "../kit";

const chunk = (type: string, data: Buffer) => {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const td = Buffer.concat([Buffer.from(type, "ascii"), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(td) >>> 0);
  return Buffer.concat([len, td, crc]);
};

/** 막대 그래프 PNG(가로 W×세로 H 픽셀). 마지막 막대는 진하게 */
export function barChartPng(values: number[], W = 900, H = 240): Buffer {
  const px = Buffer.alloc(W * H * 3, 255);
  const set = (x: number, y: number, c: [number, number, number]) => {
    if (x < 0 || y < 0 || x >= W || y >= H) return;
    const i = (y * W + x) * 3;
    px[i] = c[0];
    px[i + 1] = c[1];
    px[i + 2] = c[2];
  };
  const rect = (x0: number, y0: number, x1: number, y1: number, c: [number, number, number]) => {
    for (let y = Math.max(0, y0); y < Math.min(H, y1); y++) for (let x = Math.max(0, x0); x < Math.min(W, x1); x++) set(x, y, c);
  };
  const pad = 10;
  const base = H - pad;
  const top = pad;
  // 눈금선(25% 간격)
  for (let k = 0; k <= 4; k++) rect(pad, Math.round(top + ((base - top) * k) / 4), W - pad, Math.round(top + ((base - top) * k) / 4) + 1, [225, 225, 225]);
  const n = Math.max(1, values.length);
  const max = Math.max(1, ...values.map((v) => Math.abs(v)));
  const slot = (W - pad * 2) / n;
  values.forEach((v, i) => {
    const h = v ? Math.max(2, Math.round((Math.abs(v) / max) * (base - top))) : 0;
    const x0 = Math.round(pad + i * slot + slot * 0.15);
    const x1 = Math.round(pad + (i + 1) * slot - slot * 0.15);
    rect(x0, base - h, x1, base, i === n - 1 ? [37, 99, 235] : [147, 177, 245]);
  });
  rect(pad, base, W - pad, base + 1, [120, 120, 120]);
  return png(px, W, H);
}

function png(px: Buffer, W: number, H: number): Buffer {
  const raw = Buffer.alloc((W * 3 + 1) * H);
  for (let y = 0; y < H; y++) {
    raw[y * (W * 3 + 1)] = 0;
    px.copy(raw, y * (W * 3 + 1) + 1, y * W * 3, (y + 1) * W * 3);
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(W, 0);
  ihdr.writeUInt32BE(H, 4);
  ihdr[8] = 8; // 비트 깊이
  ihdr[9] = 2; // RGB
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk("IHDR", ihdr), chunk("IDAT", deflateSync(raw)), chunk("IEND", Buffer.alloc(0))]);
}

type RGB = [number, number, number];
const hex = (h: string): RGB => [parseInt(h.slice(1, 3), 16), parseInt(h.slice(3, 5), 16), parseInt(h.slice(5, 7), 16)];
/** 화면과 같은 범주 팔레트(밝은 화면 값) */
const SERIES = ["#2a78d6", "#eb6834", "#00b894", "#f2a600", "#ee7fac", "#008a17", "#6a4ce2", "#ec4647"].map(hex);
const TONES: Record<string, RGB> = { ok: hex("#15803d"), warn: hex("#b45309"), danger: hex("#b42318"), neutral: hex("#5d6570") };

/** 보고서 분석 그림(RChart)을 PNG로. 글자는 넣지 않고 아래 값 표로 붙인다(범주 차례 = 위→아래 또는 왼→오른) */
export function chartPng(c: RChart, W = 900): Buffer {
  const nv = (v: number | null | undefined) => (v == null || !Number.isFinite(v) ? 0 : v);
  const pad = 10;
  let H = 240;
  if (c.kind === "hbar" || c.kind === "stack") H = Math.max(60, pad * 2 + c.cats.length * (c.kind === "stack" ? 1 : c.series.length) * 14 + c.cats.length * 10);
  if (c.kind === "heat") H = pad * 2 + c.cats.length * 26;
  const px = Buffer.alloc(W * H * 3, 255);
  const rect = (x0: number, y0: number, x1: number, y1: number, col: RGB) => {
    for (let y = Math.max(0, Math.round(y0)); y < Math.min(H, Math.round(y1)); y++)
      for (let x = Math.max(0, Math.round(x0)); x < Math.min(W, Math.round(x1)); x++) {
        const i = (y * W + x) * 3;
        px[i] = col[0];
        px[i + 1] = col[1];
        px[i + 2] = col[2];
      }
  };
  const ns = c.series.length;
  const fill = (i: number, j: number): RGB => (ns === 1 && c.tones?.[i] ? TONES[c.tones[i]!] : SERIES[j % 8]);
  if (c.kind === "heat") {
    const cols = c.cols ?? [];
    const g = c.grid ?? [];
    const max = Math.max(1, ...g.flat());
    const cw = (W - pad * 2) / Math.max(1, cols.length);
    const base = SERIES[0];
    c.cats.forEach((_, i) =>
      cols.forEach((__, j) => {
        const v = g[i]?.[j] ?? 0;
        const k = v ? 0.18 + (v / max) * 0.82 : 0;
        const col: RGB = v ? [0, 1, 2].map((d) => Math.round(255 + (base[d] - 255) * k)) as RGB : [240, 241, 243];
        rect(pad + j * cw + 1, pad + i * 26, pad + (j + 1) * cw - 1, pad + i * 26 + 24, col);
      }),
    );
    return png(px, W, H);
  }
  if (c.kind === "bar") {
    const max = c.max ?? Math.max(1e-9, ...c.series.flatMap((s) => s.values.map(nv)));
    const slot = (W - pad * 2) / Math.max(1, c.cats.length);
    const bw = Math.min(60, (slot * 0.7) / ns);
    const base = H - pad;
    for (let k = 0; k <= 4; k++) rect(pad, pad + ((base - pad) * k) / 4, W - pad, pad + ((base - pad) * k) / 4 + 1, [225, 225, 225]);
    c.cats.forEach((_, i) =>
      c.series.forEach((s, j) => {
        const h = (nv(s.values[i]) / max) * (base - pad);
        const x = pad + slot * i + slot / 2 - (ns * bw) / 2 + j * bw;
        rect(x + 1, base - h, x + bw - 1, base, fill(i, j));
      }),
    );
    rect(pad, base, W - pad, base + 1, [120, 120, 120]);
    return png(px, W, H);
  }
  const stack = c.kind === "stack";
  const tot = (i: number) => (stack ? c.series.reduce((a, s) => a + nv(s.values[i]), 0) : Math.max(...c.series.map((s) => nv(s.values[i]))));
  const max = c.max ?? Math.max(1e-9, ...c.cats.map((_, i) => tot(i)), ...(c.marks ?? []).map((m) => m.at));
  const pw = W - pad * 2;
  let y = pad;
  c.cats.forEach((_, i) => {
    if (stack) {
      let acc = 0;
      c.series.forEach((s, j) => {
        const v = nv(s.values[i]);
        if (v > 0) rect(pad + (acc / max) * pw, y, pad + ((acc + v) / max) * pw - 2, y + 12, fill(i, j));
        acc += v;
      });
      y += 14;
    } else
      c.series.forEach((s, j) => {
        rect(pad, y, pad + (nv(s.values[i]) / max) * pw, y + 12, fill(i, j));
        y += 14;
      });
    y += 10;
  });
  for (const m of c.marks ?? []) for (let yy = 0; yy < H; yy += 6) rect(pad + (m.at / max) * pw, yy, pad + (m.at / max) * pw + 1, yy + 3, [120, 120, 120]);
  return png(px, W, H);
}
