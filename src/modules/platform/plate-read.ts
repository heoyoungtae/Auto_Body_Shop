// 사진 속 번호판 읽기(대표 2026-12-13 "다른 차 사진이 섞이면 알아서 알려라"). 미니PC 안에서만 읽는다(사진이 밖으로 나가지 않음, 요금 없음).
// 모델 두 개(models/plate, MIT 사용권): 번호판 찾기(open-image-models YOLOv9-t 384) → 글자 읽기(fast-plate-ocr cct-s-v2 global).
// 글자 읽기 모델은 한글을 모르므로 숫자만 쓴다(예: 180두8049 → 1808049). 공장 안 열 대 안팎 중 고르는 데는 숫자로 충분하다.
// 작업에 지장이 없게(대표 2026-12-13): 한 번에 한 장만 읽고(줄 세움), 계산 줄기는 하나만 쓴다. 못 읽으면 null(사진 저장·보내기와 상관없음).
import path from "node:path";

export type PlateRead = {
  /** 읽은 글자 그대로(한글 자리는 아무 글자나 나올 수 있음) */
  raw: string;
  /** 숫자만 */
  digits: string;
  /** 번호판 찾기 확신(0~1) */
  det: number;
  /** 글자 읽기 확신 평균(0~1) */
  ocr: number;
  /** 번호판 폭 ÷ 사진 폭(0~1). 작으면 멀리 서 있는 차 */
  width: number;
};

const ALPHABET = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ_";
const SLOTS = 10;
const DET = 384;
const OCR_W = 128;
const OCR_H = 64;

type Ort = typeof import("onnxruntime-node");
type Session = import("onnxruntime-node").InferenceSession;
let loaded: Promise<{ ort: Ort; det: Session; ocr: Session }> | null = null;

/** 모델 폴더: 앱 폴더 아래 models/plate(도커는 /app/models/plate) */
export const plateModelDir = () => path.join(process.cwd(), "models", "plate");

function load() {
  loaded ??= (async () => {
    const ort = await import("onnxruntime-node");
    // 계산 줄기 하나: 다른 화면·작업이 느려지지 않게(대표 2026-12-13 "작업에 지장을 주지 않게")
    const opts = { intraOpNumThreads: 1, interOpNumThreads: 1, executionProviders: ["cpu"] };
    const [det, ocr] = await Promise.all([ort.InferenceSession.create(path.join(plateModelDir(), "plate-detect.onnx"), opts), ort.InferenceSession.create(path.join(plateModelDir(), "plate-ocr.onnx"), opts)]);
    return { ort, det, ocr };
  })().catch((e) => {
    loaded = null;
    throw e;
  });
  return loaded;
}

// 한 번에 한 장(줄 세움)
let chain: Promise<unknown> = Promise.resolve();
function queued<T>(fn: () => Promise<T>): Promise<T> {
  const run = chain.then(fn, fn);
  chain = run.catch(() => undefined);
  return run;
}

/**
 * 사진 한 장에서 가장 크게 찍힌 번호판 하나를 읽는다. 번호판이 없으면 null. 모델을 못 불러오면 throw.
 * minDet = 번호판 찾기 확신 하한(0~1)
 */
export function readPlate(bytes: Uint8Array, minDet = 0.4): Promise<PlateRead | null> {
  return queued(() => readNow(bytes, minDet));
}

async function readNow(bytes: Uint8Array, minDet: number): Promise<PlateRead | null> {
  const { ort, det, ocr } = await load();
  const { default: sharp } = await import("sharp");
  // 휴대폰 돌림 방향을 화소에 반영한 원본(자를 때도 같은 것)
  const { data: rgb, info } = await sharp(bytes, { failOn: "none" }).rotate().removeAlpha().raw().toBuffer({ resolveWithObject: true });
  const W = info.width;
  const H = info.height;
  if (!W || !H) return null;
  // 1) 번호판 찾기: 긴 쪽을 384에 맞추고 남는 곳은 회색(114)으로 채움
  const r = Math.min(DET / H, DET / W);
  const nw = Math.round(W * r);
  const nh = Math.round(H * r);
  const dw = (DET - nw) / 2;
  const dh = (DET - nh) / 2;
  const top = Math.round(dh - 0.1);
  const left = Math.round(dw - 0.1);
  const boxed = await sharp(rgb, { raw: { width: W, height: H, channels: 3 } })
    .resize(nw, nh, { fit: "fill" })
    .extend({ top, bottom: DET - nh - top, left, right: DET - nw - left, background: { r: 114, g: 114, b: 114 } })
    .raw()
    .toBuffer();
  const chw = new Float32Array(3 * DET * DET);
  for (let i = 0; i < DET * DET; i++) {
    chw[i] = boxed[i * 3] / 255;
    chw[DET * DET + i] = boxed[i * 3 + 1] / 255;
    chw[2 * DET * DET + i] = boxed[i * 3 + 2] / 255;
  }
  const out = (await det.run({ [det.inputNames[0]]: new ort.Tensor("float32", chw, [1, 3, DET, DET]) }))[det.outputNames[0]];
  const v = out.data as Float32Array;
  const rows = out.dims.length === 2 ? Number(out.dims[0]) : 0;
  let best: { x1: number; y1: number; x2: number; y2: number; s: number } | null = null;
  for (let k = 0; k < rows; k++) {
    const s = v[k * 7 + 6];
    if (s < minDet) continue;
    const x1 = Math.max(0, Math.floor((v[k * 7 + 1] - dw) / r));
    const y1 = Math.max(0, Math.floor((v[k * 7 + 2] - dh) / r));
    const x2 = Math.min(W, Math.floor((v[k * 7 + 3] - dw) / r));
    const y2 = Math.min(H, Math.floor((v[k * 7 + 4] - dh) / r));
    if (x2 - x1 < 4 || y2 - y1 < 2) continue;
    // 가장 큰 번호판(뒤에 서 있는 다른 차 번호판은 작다)
    if (!best || (x2 - x1) * (y2 - y1) > (best.x2 - best.x1) * (best.y2 - best.y1)) best = { x1, y1, x2, y2, s };
  }
  if (!best) return null;
  // 2) 글자 읽기: 번호판만 잘라 128×64로
  const crop = await sharp(rgb, { raw: { width: W, height: H, channels: 3 } })
    .extract({ left: best.x1, top: best.y1, width: best.x2 - best.x1, height: best.y2 - best.y1 })
    .resize(OCR_W, OCR_H, { fit: "fill" })
    .raw()
    .toBuffer();
  const res = await ocr.run({ [ocr.inputNames[0]]: new ort.Tensor("uint8", new Uint8Array(crop), [1, OCR_H, OCR_W, 3]) });
  const p = res[ocr.outputNames.includes("plate") ? "plate" : ocr.outputNames[0]].data as Float32Array;
  const n = ALPHABET.length;
  let raw = "";
  const probs: number[] = [];
  for (let s = 0; s < SLOTS; s++) {
    let bi = 0;
    for (let j = 1; j < n; j++) if (p[s * n + j] > p[s * n + bi]) bi = j;
    const ch = ALPHABET[bi];
    if (ch === "_") continue;
    raw += ch;
    probs.push(p[s * n + bi]);
  }
  return { raw, digits: raw.replace(/\D/g, ""), det: best.s, ocr: probs.length ? probs.reduce((a, b) => a + b, 0) / probs.length : 0, width: (best.x2 - best.x1) / W };
}

/** 사진 지문(같은 사진을 두 차에 올렸는지 보기): 9×8 흑백 차이값 64칸 → 16자리 16진수 */
export async function photoHash(bytes: Uint8Array): Promise<string | null> {
  try {
    const { default: sharp } = await import("sharp");
    const px = await sharp(bytes, { failOn: "none" }).rotate().greyscale().resize(9, 8, { fit: "fill" }).raw().toBuffer();
    let h = 0n;
    for (let y = 0; y < 8; y++) for (let x = 0; x < 8; x++) h = (h << 1n) | (px[y * 9 + x] < px[y * 9 + x + 1] ? 1n : 0n);
    return h.toString(16).padStart(16, "0");
  } catch {
    return null;
  }
}
