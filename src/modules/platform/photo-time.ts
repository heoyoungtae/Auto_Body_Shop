// 사진 찍은 시각 읽기(대표 2026-12-09 "결과보고서 사진으로 공정별 분류"). 저장할 때 숨은 정보(EXIF)를 지우므로(file-safety.ts cleanJpeg)
// 지우기 전에 찍은 시각만 읽어 따로 남긴다. 위치(GPS)·기종 등 다른 정보는 읽지 않는다.
// JPEG 앞머리의 APP1 'Exif' → TIFF → IFD0 → Exif IFD 의 DateTimeOriginal(0x9003)·OffsetTimeOriginal(0x9011).
// 없으면 DateTimeDigitized(0x9004)·IFD0 DateTime(0x0132). 시간대가 없으면 한국 시각(+09:00)으로 본다.
// 앞머리만 받아도(잘린 파일) 읽을 수 있게 짧으면 null 을 돌려줄 뿐 오류를 내지 않는다.

const KST = "+09:00";

function tiffTime(t: Uint8Array): Date | null {
  if (t.length < 8) return null;
  const le = t[0] === 0x49 && t[1] === 0x49;
  if (!le && !(t[0] === 0x4d && t[1] === 0x4d)) return null;
  const u16 = (o: number) => (o + 2 > t.length ? -1 : le ? t[o] | (t[o + 1] << 8) : (t[o] << 8) | t[o + 1]);
  const u32 = (o: number) => (o + 4 > t.length ? -1 : le ? (t[o] | (t[o + 1] << 8) | (t[o + 2] << 16) | (t[o + 3] << 24)) >>> 0 : ((t[o] << 24) | (t[o + 1] << 16) | (t[o + 2] << 8) | t[o + 3]) >>> 0);
  const ascii = (o: number, n: number) => {
    if (o < 0 || o + n > t.length) return "";
    let s = "";
    for (let i = 0; i < n && t[o + i]; i++) s += String.fromCharCode(t[o + i]);
    return s.trim();
  };
  /** IFD 하나의 글자(ASCII) 칸들 → {태그: 값}. 다음 IFD 와 하위 IFD 주소도 */
  const readIfd = (at: number) => {
    const out: Record<number, string> = {};
    let exif = -1;
    const n = u16(at);
    if (n < 0 || n > 500) return { out, exif };
    for (let i = 0; i < n; i++) {
      const e = at + 2 + i * 12;
      const tag = u16(e);
      const type = u16(e + 2);
      const cnt = u32(e + 4);
      if (tag < 0 || cnt < 0) break;
      if (tag === 0x8769) exif = u32(e + 8);
      else if (type === 2 && cnt > 0 && cnt < 64) out[tag] = ascii(cnt <= 4 ? e + 8 : u32(e + 8), cnt);
    }
    return { out, exif };
  };
  const ifd0 = readIfd(u32(4));
  const ex = ifd0.exif > 0 ? readIfd(ifd0.exif).out : {};
  const pairs: [string | undefined, string | undefined][] = [
    [ex[0x9003], ex[0x9011]],
    [ex[0x9004], ex[0x9012]],
    [ifd0.out[0x0132], ex[0x9010]],
  ];
  for (const [dt, off] of pairs) {
    const m = dt && /^(\d{4}):(\d{2}):(\d{2})[ T](\d{2}):(\d{2}):(\d{2})/.exec(dt);
    if (!m || m[1] === "0000") continue;
    const zone = off && /^[+-]\d{2}:\d{2}$/.test(off) ? off : KST;
    const d = new Date(`${m[1]}-${m[2]}-${m[3]}T${m[4]}:${m[5]}:${m[6]}${zone}`);
    if (!Number.isNaN(d.getTime())) return d;
  }
  return null;
}

/** 사진(JPEG) 앞머리에서 찍은 시각. 없거나 JPEG 가 아니면 null */
export function photoTakenAt(b: Uint8Array): Date | null {
  if (b.length < 4 || b[0] !== 0xff || b[1] !== 0xd8) return null;
  let p = 2;
  while (p + 4 <= b.length) {
    if (b[p] !== 0xff) return null;
    const m = b[p + 1];
    if (m === 0xff) {
      p++;
      continue;
    }
    if (m === 0xda || m === 0xd9) return null; // 그림 데이터 시작: 머리 정보 끝
    const len = (b[p + 2] << 8) | b[p + 3];
    if (len < 2) return null;
    if (m === 0xe1 && p + 10 <= b.length && b[p + 4] === 0x45 && b[p + 5] === 0x78 && b[p + 6] === 0x69 && b[p + 7] === 0x66 && b[p + 8] === 0 && b[p + 9] === 0) {
      const t = tiffTime(b.subarray(p + 10, Math.min(b.length, p + 2 + len)));
      if (t) return t;
    }
    p += 2 + len;
  }
  return null;
}

/** 응답 앞머리(n 바이트)만 읽고 끊는다. 결과보고서 원본은 장당 3~5MB 라 시각만 볼 때는 앞 128KB 면 된다 */
export async function headOf(res: Response, n = 128 * 1024): Promise<Uint8Array> {
  if (!res.body) return new Uint8Array(await res.arrayBuffer()).subarray(0, n);
  const rd = res.body.getReader();
  const parts: Uint8Array[] = [];
  let len = 0;
  while (len < n) {
    const { done, value } = await rd.read();
    if (done) break;
    parts.push(value);
    len += value.length;
  }
  await rd.cancel().catch(() => {});
  const out = new Uint8Array(len);
  let o = 0;
  for (const x of parts) {
    out.set(x, o);
    o += x.length;
  }
  return out;
}
