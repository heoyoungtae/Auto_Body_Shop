// 테크베이(PRND 상품화, 공업사용) 연결 — 미래모터스 앱(server/techbay.js)과 같은 방식.
// 휴대폰 인증번호로 로그인해 세션(쿠키)을 보관하고, '상품화접수'·'입고완료' 탭의 접수(주문) 건을 읽어 온다.
// 바꾸는 것은 하나뿐: '상품화접수'로 불러온 건을 우리 앱에서 입고 시작하면 그쪽에도 '입고 완료'를 보낸다(대표 지시 2026-12-02).
// 그쪽 앱의 '입고 완료' 단추와 같은 요청(POST …/complete_reception/ {revision})이다. 그 밖의 진행 상태는 사람이 등록하고 '등록함'을 누른다.
import { fillPath, keyOfPath, noteCall, pathsOf, TB_API_DEFAULT, TB_SCREEN_DEFAULT, type TbPathKey } from "./endpoints";
import { listMark } from "./sync-timing-rules";
/** 데이터 주소(처음 값). 실제로는 설정 › 테크베이 › 연결 '주소' 값을 쓴다(대표 2026-12-12) */
const BASE = TB_API_DEFAULT;
export const TECHBAY_DEFAULT_URL = TB_SCREEN_DEFAULT;

// 연료는 법정 표기(휘발유·경유, 대표 2026-12-20). 상품화 앱 실제 값: gasoline·diesel·lpg·hybrid·electric(12-20 주문 193건 확인), 나머지는 짐작해 둔 이름
const FUEL: Record<string, string> = { gasoline: "휘발유", diesel: "경유", lpg: "LPG", hybrid: "하이브리드", plugin_hybrid: "플러그인 하이브리드", phev: "플러그인 하이브리드", electric: "전기", ev: "전기", hydrogen: "수소", cng: "CNG" };

/** "현대 디 올 뉴 싼타페 하이브리드 (MX5) (23년~현재)" → 제조사 "현대", 차종 "디 올 뉴 싼타페 하이브리드 (MX5)" */
export function splitCar(name: unknown) {
  const raw = String(name ?? "")
    .replace(/\s*\([^)]*\d+\s*년[^)]*\)\s*$/, "")
    .trim();
  const m = raw.match(/^(\S+)\s+(.+)$/);
  return m ? { make: m[1].replace(/\(.*\)$/, ""), model: m[2].trim() } : { make: "", model: raw };
}
export const phoneDigits = (v: unknown) => String(v ?? "").replace(/\D/g, "");
export const fmtPhone = (p: string) => p.replace(/^(01\d)(\d{3,4})(\d{4})$/, "$1-$2-$3");

/** exp: 로그인 쿠키(sessionid)가 끝나는 때(ISO). 상품화가 Set-Cookie 에 Expires·Max-Age 를 실어 보낸 경우만(대표 2026-12-15 "만료 값을 저장하라") */
export type TechbaySession = { cookies: Record<string, string>; shop: string; phone: string; at: string; exp?: string | null };

/** Set-Cookie 한 줄의 끝나는 때(ISO). Max-Age 가 Expires 보다 앞선다(쿠키 규격). 없으면 null(브라우저를 닫을 때까지인 쿠키) */
export function cookieExpiry(line: string, now = Date.now()): string | null {
  const ma = String(line).match(/;\s*max-age=(-?\d+)/i);
  if (ma) return new Date(now + Number(ma[1]) * 1000).toISOString();
  const ex = String(line).match(/;\s*expires=([^;]+)/i);
  if (ex) {
    const t = Date.parse(ex[1].trim());
    if (Number.isFinite(t)) return new Date(t).toISOString();
  }
  return null;
}
export type TechbayPending = { hashId: string; phone: string; at: number };
export type TechbayOrder = {
  hashId: string;
  requestedAt: string;
  plateNo: string;
  make: string;
  model: string;
  /** 테크베이가 보여 주는 차종 글 그대로(예: "아우디 Q5 (FY) (17년~24년)"). 거래명세서 차종 칸에 쓴다 */
  carName?: string;
  year: number | null;
  fuel: string;
  mileage: number;
  vin: string;
  color: string;
  /** 색 원 값(car.exterior_color_codes, 예: ["#BCBAB9"]). 상세에만 있음(대표 2026-12-15) */
  colorHex?: string[];
  /** 최초 등록일(car.initial_registration_date, 날짜까지 옴. 상품화 화면은 '2020.10'처럼 연월만 보임) = 법정 등록년월일 */
  regDate: string;
  /** 요청 항목. hashId = 상품화 앱의 항목 번호(결과보고서·관제 짝짓기 열쇠, 대표 2026-12-06) */
  items: { type: string; content: string; hashId?: string; /** 요청 사진·동영상(항목 files, 대표 2026-12-16 "작업 요청서에 사진도 있는데?") */ files?: ReqFile[] }[];
  memo: string;
};

/** 상품화 요청 사진 하나: id = 상품화 파일 번호(같은 파일을 두 번 받지 않는 열쇠) */
export type ReqFile = { id: string; url: string; video: boolean };
const reqFiles = (xs: unknown): ReqFile[] =>
  (Array.isArray(xs) ? xs : []).flatMap((x) => {
    const o = (x ?? {}) as Record<string, unknown>;
    const video = o.type === "video";
    const url = String((video ? o.video_url : o.image_url) ?? "");
    return o.id != null && /^https:\/\//.test(url) ? [{ id: String(o.id), url, video }] : [];
  });

export class TechbayError extends Error {}
/** 상품화 앱 응답 모양이 바뀜(예고 없는 업데이트, 대표 2026-12-07): 이때는 불러오기·입고완료 보내기를 하지 않고 멈춘다 */
export class TechbayShapeError extends TechbayError {}
/** 알려진 주문 상태값(목록 탭과 같음). 이 밖의 값(취소 등)은 갱신 때 공장장에게 알린다 */
export const TB_KNOWN_STATUS = ["requested", "reception_completed", "completed"] as const;

/** 주문 상세 모양 검사: 없으면 요청 항목·차량을 읽을 수 없는 칸 이름(빈 목록 = 그대로) */
export function techbayDetailShape(det: unknown): string[] {
  const d = det && typeof det === "object" ? (det as Record<string, unknown>) : {};
  const bad: string[] = [];
  // 단계(status)는 상태 갱신에서만 쓰고, 없으면 그 주문 단계를 바꾸지 않는다(여기서 멈추지 않음)
  if (!Array.isArray(d.groups)) bad.push("groups");
  else
    for (const g of d.groups as unknown[]) {
      const items = g && typeof g === "object" ? (g as Record<string, unknown>).items : undefined;
      if (!Array.isArray(items)) {
        if (!bad.includes("groups[].items")) bad.push("groups[].items");
        continue;
      }
      for (const it of items) if (!it || typeof it !== "object" || !("content" in it)) if (!bad.includes("groups[].items[].content")) bad.push("groups[].items[].content");
    }
  // 차량(car)은 목록 줄에도 있어 상세에 없어도 읽는다. 상세에 있는데 번호판 칸이 없으면 바뀐 것
  const car = d.car;
  if (car && typeof car === "object" && !("car_number" in car)) bad.push("car.car_number");
  return bad;
}
/** 목록 응답 모양 검사: 줄 목록(results 또는 배열)과 줄마다 hash_id. 번호판은 상세에서도 읽으므로 목록에 없어도 멈추지 않는다 */
export function techbayListShape(d: unknown): string[] {
  const rows = Array.isArray(d) ? d : d && typeof d === "object" ? (d as Record<string, unknown>).results : undefined;
  if (!Array.isArray(rows)) return ["results"];
  const r0 = rows[0] as Record<string, unknown> | undefined;
  if (!r0) return [];
  const bad: string[] = [];
  if (!r0.hash_id) bad.push("hash_id");
  return bad;
}

/** 테크베이 주문 상태값 → 화면 글(목록 탭 이름과 같게) */
const TB_STATUS: Record<string, string> = { requested: "상품화접수", reception_completed: "입고완료", completed: "상품화완료" };
/** 불러올 목록(그쪽 앱 탭): 상품화접수(입고 전) 또는 입고완료 */
export type TechbayListStatus = "requested" | "reception_completed";
const isTime = (v: unknown) => typeof v === "string" && /^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}/.test(v);
const RECEIVED_KEY = /(reception|receiv|arriv|check_?in|inbound|entered|warehous)/i;

/** 그쪽 주문 상세에서 지금 상태와 입고(입고완료) 시각을 찾는다.
 *  테크베이가 필드 이름을 공개하지 않아서, '…_at' 시각 칸 가운데 입고를 뜻하는 이름이나
 *  상태 이력(배열) 중 입고완료 줄의 시각을 쓴다. 못 찾으면 at 없음. keys는 다음에 이름을 맞추려고 남긴다 */
/** 시간대 표시가 없는 시각은 한국 시각으로 본다(국내 서비스) */
const withZone = (v: string) => (/(Z|[+-]\d{2}:?\d{2})$/.test(v) ? v : `${v.replace(" ", "T")}+09:00`);

export function pickTechbayState(det: Record<string, unknown>) {
  const status = String(det.status ?? "");
  const label = String(det.status_display ?? "") || TB_STATUS[status] || status;
  const keys: string[] = [];
  let at: string | null = null;
  for (const [k, v] of Object.entries(det)) {
    if (k.endsWith("_at") && isTime(v)) {
      keys.push(k);
      if (!at && !/request/i.test(k) && RECEIVED_KEY.test(k)) at = withZone(String(v));
    }
    if (Array.isArray(v))
      for (const h of v as unknown[]) {
        if (!h || typeof h !== "object") continue;
        const r = h as Record<string, unknown>;
        const st = String(r.status ?? r.to_status ?? r.type ?? "");
        if (!/reception|receiv|입고/i.test(st)) continue;
        const t = Object.entries(r).find(([hk, hv]) => hk.endsWith("_at") && isTime(hv));
        if (t) {
          keys.push(`${k}[].${t[0]}`);
          if (!at) at = withZone(String(t[1]));
        }
      }
  }
  // 상품화 완료 시각(대표 2026-12-21: 상품화 완료된 차의 남은 앱에만 칸을 이 시각으로 닫음). 상품화 앱 밖 완료 목록에서 쓰던 completed_at
  const doneAt = status === "completed" && isTime(det.completed_at) ? withZone(String(det.completed_at)) : null;
  return { status, label, at, keys, doneAt };
}
export type TechbayState = ReturnType<typeof pickTechbayState>;

/** 결과보고서 항목 결과 세기(대표 2026-12-04 "부품대기n/작업불가n/작업완료n 있는 것만, 모두 없으면 없음").
 *  주문 상세 groups[].items[].result: 확인된 값은 parts_pending(부품대기). 나머지 값 이름은 아직 못 봐서
 *  result_display(화면 글)와 값 이름의 뜻(불가·impossible·unable / 완료·complete·done)으로 가른다. 모르는 값은 unknown 에 남긴다 */
/** 결과보고서 요청 항목 한 줄(대표 2026-12-05 "결과보고서 클릭 시 내용을 볼 수 있을까"): 구분·요청 내용·결과·메모·사진 수 */
export type ResultItem = { type: string; content: string; result: string; memo: string; photos: number; urls?: string[]; hashId?: string; /** 사진·동영상마다 상품화 앱 파일 번호·종류·주소(번호로 새것·빠진 것을 가린다, 대표 2026-12-11 "다른 부분만 동기화") */ media?: ResultMedia[] };
/** 결과보고서 파일 하나: 상품화 앱 파일 번호(id)·사진/동영상·받을 주소 */
export type ResultMedia = { id: string; kind: "photo" | "video"; url: string };

/** result_media_files[] → 번호가 있는 파일만(번호 없는 모양이면 빈 목록: 예전처럼 차례로 받는다) */
export function mediaList(media: unknown): ResultMedia[] {
  const out: ResultMedia[] = [];
  for (const m of Array.isArray(media) ? media : []) {
    if (!m || typeof m !== "object") continue;
    const r = m as Record<string, unknown>;
    if (r.id === undefined || r.id === null || r.id === "") continue;
    const video = /video/i.test(String(r.type ?? "")) || (!r.image_url && !!r.video_url);
    const url = (video ? absUrl(r.video_url) : absUrl(r.image_url)) || mediaUrls([m], 1)[0] || "";
    if (!url) continue;
    out.push({ id: String(r.id), kind: video ? "video" : "photo", url });
  }
  return out;
}

/** 결과 사진 주소 찾기(대표 2026-12-05 "앱 링크로 보면 안 되는데"): 사진 칸 모양을 몰라 넓게 찾는다.
 *  확인된 모양(대표 2026-12-05): result_media_files[] = { id, type: image|video, image_url(S3), video_url, thumbnail_image_url }.
 *  글이면 그대로, 묶음이면 image_url·video_url·url 같은 이름 칸을 먼저, 없으면 안쪽 아무 주소. '/…'는 테크베이 API 주소로 */
const MEDIA_KEYS = ["image_url", "video_url", "url", "file_url", "file", "image_url", "image", "original", "original_url", "media_file", "src", "thumbnail_url", "thumbnail"];
const absUrl = (v: unknown) => {
  if (typeof v !== "string") return "";
  if (/^https:\/\//i.test(v)) return v;
  if (v.startsWith("/") && !v.startsWith("//")) return new URL(v, BASE).href;
  return "";
};
export function mediaUrls(media: unknown, max = 40): string[] {
  const out: string[] = [];
  const deep = (x: unknown, d: number): string => {
    const u = absUrl(x);
    if (u || !x || typeof x !== "object" || d > 3) return u;
    for (const v of Object.values(x as Record<string, unknown>)) {
      const f = deep(v, d + 1);
      if (f) return f;
    }
    return "";
  };
  for (const m of Array.isArray(media) ? media : []) {
    let u = absUrl(m);
    if (!u && m && typeof m === "object") {
      const r = m as Record<string, unknown>;
      for (const k of MEDIA_KEYS) if ((u = absUrl(r[k]) || (r[k] && typeof r[k] === "object" ? deep(r[k], 1) : ""))) break;
      if (!u) u = deep(r, 0);
    }
    if (u && !out.includes(u)) out.push(u);
    if (out.length >= max) break;
  }
  return out;
}
/** 사진 칸 모양(값은 빼고 이름·종류만): 주소를 못 찾았을 때 감사 로그로 남겨 다음에 맞춘다 */
export const mediaShape = (m: unknown): string => (m && typeof m === "object" ? Object.entries(m as Record<string, unknown>).map(([k, v]) => `${k}:${Array.isArray(v) ? "array" : typeof v}`).join(",") : typeof m);
export type ResultCounts = { pending: number; fail: number; done: number; unknown: string[]; items: ResultItem[]; mediaShapes?: string[]; memo?: string; images?: string[]; /** 결과보고서 전체 사진의 파일 번호 */ wholeMedia?: ResultMedia[]; /** 교환/판금 부위 체크(result.accident_repairs, 대표 2026-12-14) */ acc?: { part: string; repair: "exchange" | "weld" }[]; /** 판금/도색 묶음(type painting)이 있나: 상품화 앱은 이때만 교환/판금 칸을 보인다 */ painting?: boolean; /** 담당자 메모(주문 상세 memo, 대표 2026-12-15 "바뀌면 다시 읽고 공장장 알림") */ orderMemo?: string };
export function resultCounts(det: Record<string, unknown>): ResultCounts {
  const out: ResultCounts = { pending: 0, fail: 0, done: 0, unknown: [], items: [] };
  if (typeof det.memo === "string") out.orderMemo = det.memo;
  const groups = Array.isArray(det.groups) ? (det.groups as unknown[]) : [];
  if (groups.length) out.painting = groups.some((g) => !!g && typeof g === "object" && (g as Record<string, unknown>).type === "painting");
  for (const g of groups) {
    const gr = g && typeof g === "object" ? (g as Record<string, unknown>) : {};
    const items = Array.isArray(gr.items) ? (gr.items as unknown[]) : [];
    for (const it of items) {
      if (!it || typeof it !== "object") continue;
      const r = it as Record<string, unknown>;
      const v = String(r.result ?? "").trim();
      const shown = String(r.result_display ?? "").trim();
      const t = `${v} ${shown}`;
      let label = shown;
      if (!v && !shown) label = "";
      else if (/parts?_?pending|부품\s*대기/i.test(t)) {
        out.pending++;
        label ||= "부품대기";
      } else if (/impossib|unable|cannot|fail|불가/i.test(t)) {
        out.fail++;
        label ||= "작업불가";
      } else if (/complet|done|finish|완료/i.test(t)) {
        out.done++;
        label ||= "작업완료";
      } else {
        if (!out.unknown.includes(v || shown)) out.unknown.push(v || shown);
        label ||= v;
      }
      const media = r.result_media_files;
      out.items.push({
        ...(r.hash_id ? { hashId: String(r.hash_id) } : {}),
        type: String(gr.type_display ?? gr.type ?? ""),
        content: String(r.content ?? "").trim(),
        result: label,
        memo: String(r.result_memo ?? "").trim(),
        photos: Array.isArray(media) ? media.length : 0,
        urls: mediaUrls(media),
        ...(mediaList(media).length ? { media: mediaList(media) } : {}),
      });
      if (Array.isArray(media) && media.length && !mediaUrls(media, 1).length) {
        const sh = mediaShape(media[0]);
        out.mediaShapes ??= [];
        if (!out.mediaShapes.includes(sh)) out.mediaShapes.push(sh);
      }
    }
  }
  // 결과보고서 전체 메모·사진(주문 상세 result.memo·result.images): 항목 메모(result_memo)와 따로 적는다(대표 2026-12-05 "메모는 없었나?")
  const whole = det.result && typeof det.result === "object" ? (det.result as Record<string, unknown>) : null;
  if (whole) {
    const memo = typeof whole.memo === "string" ? whole.memo.trim() : "";
    const images = mediaUrls(whole.images);
    const wm = mediaList(whole.images);
    if (memo) out.memo = memo;
    if (images.length) out.images = images;
    if (wm.length) out.wholeMedia = wm;
    // 교환/판금(2026-12-14 상품화 앱 화면 코드·실제 응답에서 확인: [{part, repair: exchange|weld}])
    if (Array.isArray(whole.accident_repairs))
      out.acc = (whole.accident_repairs as Record<string, unknown>[]).flatMap((a) => (a && typeof a.part === "string" && (a.repair === "exchange" || a.repair === "weld") ? [{ part: a.part, repair: a.repair }] : []));
  }
  return out;
}

/** 목록 줄의 요청 시각(없으면 빈 글) */
export const requestedOf = (o: Record<string, unknown> | null | undefined) => String(o?.requested_at ?? "");

/** 목록 줄(o)과 상세(det)를 우리 주문 모양으로 */
export function toOrder(hashId: string, o: Record<string, unknown>, det: Record<string, unknown>): TechbayOrder {
  const car = ((det.car ?? o.car ?? {}) as Record<string, unknown>) ?? {};
  const cm = splitCar(car.model_part_name);
  const items: TechbayOrder["items"] = [];
  for (const g of (det.groups as { type_display?: string; type?: string; items?: { content?: string; hash_id?: string; files?: unknown }[] }[] | undefined) ?? [])
    for (const it of g.items ?? []) {
      if (!it?.content) continue;
      const files = reqFiles(it.files);
      items.push({ type: g.type_display ?? g.type ?? "", content: String(it.content).trim(), ...(it.hash_id ? { hashId: String(it.hash_id) } : {}), ...(files.length ? { files } : {}) });
    }
  return {
    hashId,
    requestedAt: String(o.requested_at ?? det.requested_at ?? ""),
    plateNo: String(car.car_number ?? "").replace(/\s/g, ""),
    make: cm.make,
    model: cm.model,
    carName: String(car.model_part_name ?? "").trim(),
    year: Number(car.year) || null,
    fuel: FUEL[String(car.fuel ?? "").toLowerCase()] ?? "",
    mileage: Number(car.mileage) || 0,
    vin: String(car.vin ?? "").toUpperCase(),
    color: String(car.exterior_description ?? ""),
    colorHex: Array.isArray(car.exterior_color_codes) ? car.exterior_color_codes.map((x) => String(x ?? "").trim().toUpperCase()).filter((x) => /^#[0-9A-F]{6}$/.test(x)) : [],
    regDate: String(car.initial_registration_date ?? "").slice(0, 10),
    items,
    memo: String(det.memo ?? ""),
  };
}

/** 우리 결과(pending·fail·done·"") → 상품화 앱 결과 값(대표 2026-12-10, 상품화 앱 화면 코드에서 읽음) */
/** 상품화 앱에서만 끝난 주문의 까닭 글: 작업불가·부품대기 항목과 메모(예: "상단 라디에이터그릴 깨짐 → 작업불가(부품 수급불가)") */
export function outsideReason(det: Record<string, unknown>): string {
  const words: Record<string, string> = { impossible: "작업불가", parts_pending: "부품대기", completed: "작업완료" };
  const lines: string[] = [];
  for (const g of (det.groups as { items?: { content?: unknown; result?: unknown; result_memo?: unknown }[] }[] | undefined) ?? [])
    for (const it of g.items ?? []) {
      const r = String(it?.result ?? "");
      if (!r || r === "completed") continue;
      const memo = String(it?.result_memo ?? "").replace(/\s+/g, " ").trim();
      lines.push(`${String(it?.content ?? "").replace(/\s+/g, " ").trim()} → ${words[r] ?? r}${memo ? `(${memo})` : ""}`);
    }
  return lines.join(" / ").slice(0, 300);
}

export const SP_RESULT: Record<string, "parts_pending" | "impossible" | "completed" | null> = { pending: "parts_pending", fail: "impossible", done: "completed", "": null };
export type SpItemEdit = { result: string; memo: string; /** 우리가 일부러 비운 칸(점검 ③): 그쪽 값도 비운다 */ clearResult?: boolean; clearMemo?: boolean; addIds: (string | number)[]; /** 우리 앱에서 뺀 사진 번호(우리가 보낸 것·상품화 앱에서 받은 것, 대표 2026-12-11) */ dropIds?: (string | number)[] };
/**
 * 사진 번호 목록: 그쪽 것 + 새로 올린 것 − 뺀 것. 같은 번호는 한 번만(대표 2026-12-11 "같은 사진·동영상을 여러 번 연결할 수 없습니다" 거절).
 * 상품화 앱은 번호를 숫자로, 우리는 글자로 둘 수 있어 늘 글자로 바꿔 견준다. 보낼 때는 그쪽 모양(처음 본 값) 그대로
 */
export function mediaIds(have: readonly unknown[], add: readonly (string | number)[], drop: readonly (string | number)[]): unknown[] {
  const gone = new Set(drop.map(String));
  const seen = new Set<string>();
  const out: unknown[] = [];
  for (const x of [...have, ...add]) {
    const k = String(x);
    if (gone.has(k) || seen.has(k)) continue;
    seen.add(k);
    out.push(x);
  }
  return out;
}

/**
 * 결과보고서 저장 몸통: 상품화 앱 '저장'과 같게 모든 묶음·항목을 차례대로 보낸다.
 * 우리가 고친 항목(edits, 항목 hash_id 열쇠)만 바꾸고, 나머지는 그쪽 값 그대로. 결과·특이사항은 우리 값이 비었으면 그쪽 값 유지, 사진은 그쪽 것 + 새로 올린 것
 */
/** 우리 그림에 있는 상품화 앱 교환/판금 부위 15곳(accident-repairs.ts ACC_PARTS와 같음) */
const ACC_SP_PARTS = new Set(["bumper_front", "hood", "roof_panel", "trunk_lid", "bumper_rear", ...["fender_front", "door_front", "door_rear", "fender_rear", "side_sil_panel"].flatMap((p) => [`${p}_driver`, `${p}_passenger`])]);
export function resultPatchBody(det: Record<string, unknown>, edits: Map<string, SpItemEdit>, acc?: { part: string; repair: "exchange" | "weld" }[] | null) {
  const groups = (Array.isArray(det.groups) ? det.groups : []).map((g) => {
    const items = (Array.isArray((g as Record<string, unknown>)?.items) ? ((g as Record<string, unknown>).items as Record<string, unknown>[]) : []).map((it) => {
      const old = { hash_id: it.hash_id, result: (it.result ?? null) as string | null, result_memo: (it.result_memo ?? null) as string | null, result_media_file_ids: (Array.isArray(it.result_media_files) ? it.result_media_files : []).map((m) => (m && typeof m === "object" ? (m as Record<string, unknown>).id : m)).filter((x) => x !== undefined && x !== null) };
      const e = edits.get(String(it.hash_id ?? ""));
      if (!e) return old;
      const r = SP_RESULT[e.result] ?? null;
      return { ...old, result: e.clearResult ? null : (r ?? old.result), result_memo: e.clearMemo ? null : e.memo.trim() ? e.memo.trim() : old.result_memo, result_media_file_ids: mediaIds(old.result_media_file_ids, e.addIds, e.dropIds ?? []) };
    });
    return { items };
  });
  const res = det.result && typeof det.result === "object" ? (det.result as Record<string, unknown>) : {};
  const theirs = (res.accident_repairs ?? det.result_accident_repairs ?? []) as unknown;
  // 교환/판금(대표 2026-12-14): 우리 값을 줄 때만 바꾼다. 우리가 모르는 부위(그림에 없는 필러 등)는 그쪽 값 그대로 둔다
  if (!acc) return { revision: det.revision, groups, result_accident_repairs: theirs };
  const ours = new Set(acc.map((a) => a.part));
  const keep = (Array.isArray(theirs) ? (theirs as Record<string, unknown>[]) : []).filter((a) => a && typeof a.part === "string" && !ACC_SP_PARTS.has(a.part) && !ours.has(a.part));
  return { revision: det.revision, groups, result_accident_repairs: [...acc.map((a) => ({ part: a.part, repair: a.repair })), ...keep] };
}

/** 상품화 완료 몸통(상품화 앱 '상품화 완료' 단추와 같음, 2026-12-11 상품화 앱 화면 코드에서 확인):
 *  POST /reconditioning_orders/{hash}/complete/ {revision, groups:[{items:[{hash_id, result, result_memo, result_media_file_ids}]}]}.
 *  groups 는 지금 상품화 앱에 있는 값 그대로(결과보고서 저장과 같은 모양, 우리가 바꾸는 것 없음) */
export function completeBody(det: Record<string, unknown>) {
  return { revision: det.revision, groups: resultPatchBody(det, new Map()).groups };
}

/**
 * 상품화 완료 전에 볼 것(상품화 앱 지금 값 기준). 상품화 앱 화면과 같은 기준(대표 2026-12-15, 상품화 화면 코드 pZ 로 확인):
 * none = 결과를 안 고른 항목, noMedia = '작업완료' 항목인데 사진·동영상이 없는 것(부품대기·작업불가는 사진 없어도 됨)
 */
export function completeGaps(det: Record<string, unknown>) {
  const none: string[] = [];
  const noMedia: string[] = [];
  for (const g of Array.isArray(det.groups) ? det.groups : [])
    for (const it of Array.isArray((g as Record<string, unknown>)?.items) ? ((g as Record<string, unknown>).items as Record<string, unknown>[]) : []) {
      const name = String(it.content ?? "").trim().split("\n")[0].slice(0, 40) || "이름 없는 항목";
      if (!it.result) none.push(name);
      else if (it.result === "completed" && !(Array.isArray(it.result_media_files) && it.result_media_files.length)) noMedia.push(name);
    }
  return { none, noMedia };
}

export type TechbayDeps = {
  fetch?: typeof fetch;
  url: string;
  /** 데이터 주소(설정 '주소', 없으면 처음 값) */
  api?: string;
  /** 바꾼 요청 경로(설정 '주소', 없는 것은 처음 값) */
  paths?: Partial<Record<TbPathKey, string>>;
  /** 요청마다 결과 알림(주소 바뀜 알아채기, endpoints.ts noteCall). 시험 읽기는 넣지 않는다 */
  count?: boolean;
  getSession: () => Promise<TechbaySession | null>;
  putSession: (s: TechbaySession | null) => Promise<void>;
  getPending: () => Promise<TechbayPending | null>;
  putPending: (p: TechbayPending | null) => Promise<void>;
};

export function createTechbay(deps: TechbayDeps) {
  const doFetch = deps.fetch ?? globalThis.fetch;
  const api = (deps.api || BASE).replace(/\/+$/, "");
  const P = pathsOf<TbPathKey>("tb", deps.paths);
  const at = (k: TbPathKey, vars: Record<string, string | number> = {}) => fillPath(P[k], vars);
  const origin = () => {
    try {
      return new URL(deps.url).origin;
    } catch {
      return TECHBAY_DEFAULT_URL;
    }
  };
  const cookieHeader = (s: TechbaySession) =>
    Object.entries(s.cookies)
      .map(([k, v]) => `${k}=${v}`)
      .join("; ");
  const mergeCookies = (s: TechbaySession, res: Response) => {
    const h = res.headers as Headers & { getSetCookie?: () => string[] };
    const set = typeof h.getSetCookie === "function" ? h.getSetCookie() : [];
    for (const c of set) {
      const m = String(c).match(/^([^=;\s]+)=([^;]*)/);
      if (!m) continue;
      if (/expires=Thu, 01 Jan 1970|max-age=0/i.test(c) || !m[2]) delete s.cookies[m[1]];
      else {
        s.cookies[m[1]] = m[2];
        if (m[1] === "sessionid") s.exp = cookieExpiry(c);
      }
    }
    return s;
  };
  async function call(method: string, path: string, body: unknown, session: TechbaySession | null) {
    const headers: Record<string, string> = { Origin: origin(), Accept: "application/json" };
    if (body) headers["Content-Type"] = "application/json";
    if (session) headers.Cookie = cookieHeader(session);
    if (session?.cookies.csrftoken && method !== "GET") headers["X-CSRFToken"] = session.cookies.csrftoken;
    let res: Response;
    try {
      res = await doFetch(api + path, { method, headers, body: body ? JSON.stringify(body) : undefined, signal: AbortSignal.timeout(15000) });
    } catch {
      if (deps.count !== false) noteCall("tb", { net: true });
      throw new TechbayError("테크베이에 연결하지 못했습니다. 인터넷 연결을 확인하고 잠시 뒤 다시 해 주세요");
    }
    if (deps.count !== false) noteCall("tb", { status: res.status, key: res.status === 404 ? keyOfPath(P, path) : null });
    let data: Record<string, unknown> | null = null;
    try {
      data = (await res.json()) as Record<string, unknown>;
    } catch {
      data = null;
    }
    return { res, data };
  }
  const msgOf = (d: Record<string, unknown> | null, dflt: string) => ((d?.toast as { message?: string } | undefined)?.message ?? dflt);

  async function status() {
    const s = await deps.getSession();
    const p = await deps.getPending();
    return { url: deps.url, connected: !!s?.cookies.sessionid, shop: s?.shop ?? "", phone: s?.phone ?? "", at: s?.at ?? "", exp: s?.exp ?? null, waitingCode: !!p && Date.now() - p.at < 5 * 60_000 };
  }

  async function requestCode(phone: string) {
    const p = phoneDigits(phone);
    if (!/^01\d{8,9}$/.test(p)) throw new TechbayError("휴대폰 번호를 정확히 적어 주세요(예: 010-1234-5678)");
    const { res, data } = await call("POST", at("verify"), { phone_number: p }, null);
    if (!res.ok || !data?.hash_id) throw new TechbayError(msgOf(data, "인증번호를 요청하지 못했습니다. 테크베이에 등록된 번호인지 확인해 주세요"));
    await deps.putPending({ hashId: String(data.hash_id), phone: p, at: Date.now() });
  }

  async function login(code: string, nowIso: string) {
    const p = await deps.getPending();
    if (!p || Date.now() - p.at > 5 * 60_000) throw new TechbayError("인증번호를 먼저 요청해 주세요(요청하고 5분 안에 넣습니다)");
    const c = code.trim();
    if (!/^\d{4,8}$/.test(c)) throw new TechbayError("문자로 받은 인증번호 숫자를 적어 주세요");
    const { res, data } = await call("POST", at("login"), { hash_id: p.hashId, verification_code: c }, null);
    if (!res.ok || !data) throw new TechbayError(msgOf(data, "로그인하지 못했습니다. 인증번호를 확인해 주세요"));
    const s = mergeCookies({ cookies: {}, shop: String(data.reconditioning_shop_name ?? ""), phone: fmtPhone(p.phone), at: nowIso }, res);
    if (!s.cookies.sessionid) throw new TechbayError("테크베이 로그인 정보를 받지 못했습니다. 다시 해 주세요");
    await deps.putSession(s);
    await deps.putPending(null);
  }

  async function logout() {
    await deps.putSession(null);
    await deps.putPending(null);
  }

  /** 로그인이 필요한 요청. 세션이 없거나 끝났으면(401·403) 보관한 세션을 지우고 null */
  async function authed(path: string, method = "GET", body: unknown = null) {
    const s = await deps.getSession();
    if (!s?.cookies.sessionid) return null;
    const { res, data } = await call(method, path, body, s);
    if (res.status === 401) {
      await deps.putSession(null);
      return null;
    }
    // 403 은 '이 주문만 권한 없음'일 수도 있다(대표 2026-12-07 점검 13번): 목록을 한 번 더 불러 봐서 거기서도 막히면 로그인이 끝난 것
    if (res.status === 403) {
      const probe = await call("GET", `${at("list")}?status=requested&page=1`, null, s);
      if (probe.res.status === 401 || probe.res.status === 403) {
        await deps.putSession(null);
        return null;
      }
      throw new TechbayError(msgOf(data, `테크베이가 이 요청을 거절했습니다(403). 로그인은 그대로입니다`));
    }
    if (!res.ok) throw new TechbayError(msgOf(data, method === "GET" ? `테크베이에서 주문을 가져오지 못했습니다(${res.status})` : `테크베이에 보내지 못했습니다(${res.status})`));
    const before = JSON.stringify([s.cookies, s.exp ?? null]);
    mergeCookies(s, res);
    if (JSON.stringify([s.cookies, s.exp ?? null]) !== before) await deps.putSession(s);
    return { data: data as unknown };
  }

  /** '입고완료'(또는 '상품화접수') 탭의 주문. skip(hashId) 가 true 인 것은 자세히 읽지 않는다(이미 불러온 것) */
  async function orders(skip: (hashId: string, row: Record<string, unknown>) => boolean = () => false, listStatus: TechbayListStatus = "reception_completed"): Promise<{ connected: boolean; rows: TechbayOrder[] }> {
    const list: Record<string, unknown>[] = [];
    const seen = new Set<string>();
    for (let page = 1; page <= 10; page++) {
      const r = await authed(`${at("list")}?status=${listStatus}&page=${page}`);
      if (!r) return { connected: false, rows: [] };
      const bad = techbayListShape(r.data);
      if (bad.length) throw new TechbayShapeError(`상품화 앱 주문 목록 모양이 바뀌었습니다(${bad.join(", ")} 없음)`);
      const d = r.data as { results?: Record<string, unknown>[]; next?: unknown } | Record<string, unknown>[] | null;
      const rows = Array.isArray(d) ? d : (d?.results ?? []);
      const fresh = rows.filter((x) => x?.hash_id && !seen.has(String(x.hash_id)));
      if (!fresh.length) break;
      for (const o of fresh) {
        seen.add(String(o.hash_id));
        list.push(o);
      }
      if (rows.length < 20 && !(!Array.isArray(d) && d?.next)) break;
    }
    const out: TechbayOrder[] = [];
    for (const o of list) {
      const hashId = String(o.hash_id);
      if (skip(hashId, o)) continue;
      const d = await authed(at("order", { id: hashId }));
      if (!d) return { connected: false, rows: [] };
      const bad = techbayDetailShape(d.data);
      if (bad.length) throw new TechbayShapeError(`상품화 앱 주문 상세 모양이 바뀌었습니다(${bad.join(", ")} 없음)`);
      out.push(toOrder(hashId, o, (d.data ?? {}) as Record<string, unknown>));
    }
    return { connected: true, rows: out };
  }

  /** 입고완료 건마다 부품 요청·부품대기가 있는지(읽기만). 로그인 없으면 connected false */
  /** 탭의 주문 번호만(상세는 안 읽음): 화면에 들어올 때 '읽어 올 수 있는 건수'를 보이려고 */
  async function listBrief(listStatus: TechbayListStatus): Promise<{ id: string; plate: string; at: string; mark: string }[] | null> {
    const out: { id: string; plate: string; at: string; mark: string }[] = [];
    for (let page = 1; page <= 10; page++) {
      const r = await authed(`${at("list")}?status=${listStatus}&page=${page}`);
      if (!r) return null;
      const bad = techbayListShape(r.data);
      if (bad.length) throw new TechbayShapeError(`상품화 앱 주문 목록 모양이 바뀌었습니다(${bad.join(", ")} 없음)`);
      const d = r.data as { results?: Record<string, unknown>[]; next?: unknown } | Record<string, unknown>[] | null;
      const rows = Array.isArray(d) ? d : (d?.results ?? []);
      const fresh = rows
        .map((x) => ({ id: String(x?.hash_id ?? ""), plate: String(((x?.car ?? {}) as Record<string, unknown>).car_number ?? "").replace(/\s/g, ""), at: requestedOf(x), mark: listMark(x) }))
        .filter((x) => x.id && !out.some((y) => y.id === x.id));
      if (!fresh.length) break;
      out.push(...fresh);
      if (rows.length < 20 && !(!Array.isArray(d) && d?.next)) break;
    }
    return out;
  }
  /**
   * '상품화완료' 목록에서 우리 앱에 없는 주문(상품화 앱에서만 끝난 것, 대표 2026-12-15 "제안대로 수량을 맞출 것").
   * 목록은 끝난 차례(최근 먼저)라, 한 쪽이 모두 아는 주문이면 거기서 멈춘다(바뀐 것만 읽기, full이면 끝까지). 모르는 주문만 상세를 읽는다.
   * 로그인 없으면 null
   */
  async function doneOutside(known: (hashId: string) => boolean, opt: { full?: boolean; maxPages?: number } = {}): Promise<{ order: TechbayOrder; det: Record<string, unknown>; completedAt: string }[] | null> {
    const fresh: Record<string, unknown>[] = [];
    const seen = new Set<string>();
    for (let page = 1; page <= (opt.maxPages ?? 50); page++) {
      const r = await authed(`${at("list")}?status=completed&page=${page}`);
      if (!r) return null;
      const bad = techbayListShape(r.data);
      if (bad.length) throw new TechbayShapeError(`상품화 앱 주문 목록 모양이 바뀌었습니다(${bad.join(", ")} 없음)`);
      const d = r.data as { results?: Record<string, unknown>[]; next?: unknown } | Record<string, unknown>[] | null;
      const rows = (Array.isArray(d) ? d : (d?.results ?? [])).filter((x) => x?.hash_id && !seen.has(String(x.hash_id)));
      if (!rows.length) break;
      rows.forEach((x) => seen.add(String(x.hash_id)));
      const unknown = rows.filter((x) => !known(String(x.hash_id)));
      fresh.push(...unknown);
      // 처음 한 번(full)은 끝까지, 그 뒤로는 모두 아는 쪽에서 멈춘다
      if (!opt.full && !unknown.length) break;
      if (rows.length < 20 && !(!Array.isArray(d) && d?.next)) break;
    }
    const out: { order: TechbayOrder; det: Record<string, unknown>; completedAt: string }[] = [];
    for (const o of fresh) {
      const hashId = String(o.hash_id);
      const d = await authed(at("order", { id: hashId }));
      if (!d) return null;
      const det = (d.data ?? {}) as Record<string, unknown>;
      const bad = techbayDetailShape(det);
      if (bad.length) throw new TechbayShapeError(`상품화 앱 주문 상세 모양이 바뀌었습니다(${bad.join(", ")} 없음)`);
      if (pickTechbayState(det).status !== "completed") continue;
      out.push({ order: toOrder(hashId, o, det), det, completedAt: String(o.completed_at ?? det.completed_at ?? "") });
    }
    return out;
  }
  async function listIds(listStatus: TechbayListStatus): Promise<string[] | null> {
    const r = await listBrief(listStatus);
    return r ? r.map((x) => x.id) : null;
  }

  /** 주문 하나를 다시 읽기(로그인 없으면 null) — 입고 시작 때 요청 항목이 바뀌었는지 보려고 */
  async function order(hashId: string): Promise<TechbayOrder | null> {
    const d = await authed(at("order", { id: hashId }));
    if (!d) return null;
    const bad = techbayDetailShape(d.data);
    if (bad.length) throw new TechbayShapeError(`상품화 앱 주문 상세 모양이 바뀌었습니다(${bad.join(", ")} 없음)`);
    return toOrder(hashId, {}, (d.data ?? {}) as Record<string, unknown>);
  }

  /** 주문 하나의 지금 상태(로그인 없으면 null) */
  /** 결과 사진 받아 오기: 테크베이(prnd.co.kr) 주소면 로그인 쿠키를 붙인다. 다른 곳(사진 저장소)은 그대로 */
  async function media(url: string, timeoutMs = 15000): Promise<Response> {
    const u = new URL(url);
    if (u.protocol !== "https:") throw new TechbayError("사진 주소가 아닙니다");
    const headers: Record<string, string> = { Accept: "image/*,video/*" };
    const s = await deps.getSession();
    if (s && /(^|\.)prnd\.co\.kr$/i.test(u.hostname)) headers.Cookie = cookieHeader(s);
    return doFetch(u.href, { headers, redirect: "follow", signal: AbortSignal.timeout(timeoutMs) });
  }
  /** 주문 하나의 지금 상태와 결과보고서 결과 수(로그인 없으면 null) */
  async function orderReport(hashId: string): Promise<{ state: TechbayState; report: ResultCounts } | null> {
    const d = await authed(at("order", { id: hashId }));
    if (!d) return null;
    const det = (d.data ?? {}) as Record<string, unknown>;
    return { state: pickTechbayState(det), report: resultCounts(det) };
  }
  async function orderState(hashId: string): Promise<TechbayState | null> {
    const d = await authed(at("order", { id: hashId }));
    if (!d) return null;
    return pickTechbayState((d.data ?? {}) as Record<string, unknown>);
  }

  /** 그쪽 앱의 '입고 완료'를 누른 것과 같게 한다. 이미 입고완료(또는 상품화완료)면 보내지 않는다.
   *  로그인이 없거나 끝났으면 null. 보낸 뒤 다시 읽은 상태를 돌려준다 */
  async function completeReception(hashId: string): Promise<{ sent: boolean; state: TechbayState } | null> {
    const path = at("order", { id: hashId });
    const d = await authed(path);
    if (!d) return null;
    const det = (d.data ?? {}) as Record<string, unknown>;
    const before = pickTechbayState(det);
    if (before.status === "reception_completed" || before.status === "completed") return { sent: false, state: before };
    if (before.status !== "requested") throw new TechbayError(`테크베이 주문이 '${before.label || "알 수 없는 상태"}'라 입고 완료를 보낼 수 없습니다`);
    if (det.revision === undefined || det.revision === null) throw new TechbayError("테크베이 주문의 판(revision)을 읽지 못해 입고 완료를 보내지 않았습니다");
    const r = await authed(at("reception", { id: hashId }), "POST", { revision: det.revision });
    if (!r) return null;
    // 보낸 뒤 다시 읽기만 실패하면 보낸 것으로 본다(점검 14번: '못 보냄'으로 잘못 보이지 않게)
    const after = await authed(path).catch(() => null);
    const state = after ? pickTechbayState((after.data ?? {}) as Record<string, unknown>) : { ...before, status: "reception_completed", label: TB_STATUS.reception_completed };
    if (state.status !== "reception_completed" && state.status !== "completed") throw new TechbayError(`입고 완료를 보냈지만 테크베이 상태가 '${state.label || state.status}'입니다. 테크베이에서 확인해 주세요`);
    return { sent: true, state };
  }

  /** 주문 상세 그대로(로그인 없으면 null) — 결과보고서 보내기 전에 판(revision)·항목을 읽는다 */
  async function orderRaw(hashId: string): Promise<Record<string, unknown> | null> {
    const d = await authed(at("order", { id: hashId }));
    if (!d) return null;
    const bad = techbayDetailShape(d.data);
    if (bad.length) throw new TechbayShapeError(`상품화 앱 주문 상세 모양이 바뀌었습니다(${bad.join(", ")} 없음)`);
    return (d.data ?? {}) as Record<string, unknown>;
  }

  /**
   * 결과 사진·동영상 하나 올리기(상품화 앱 화면과 같은 순서): 자리 만들기 → 저장소에 올리기 → 올림 끝 → 처리 끝날 때까지(1초마다 60초) 기다림.
   * 로그인이 없으면 null, 되면 그쪽 파일 번호
   */
  async function uploadResultMedia(orderHash: string, fileName: string, kind: "photo" | "video", bytes: Uint8Array, contentType: string, wait = (ms: number) => new Promise((r) => setTimeout(r, ms))): Promise<string | number | null> {
    const made = await authed(at("media"), "POST", { reconditioning_order_hash_id: orderHash, file_name: fileName, category: kind === "video" ? "reconditioning_order_item_result_video" : "reconditioning_order_item_result_image" });
    if (!made) return null;
    const m = (made.data ?? {}) as Record<string, unknown>;
    if (m.id === undefined || m.id === null || typeof m.upload_url !== "string") throw new TechbayShapeError("상품화 앱 사진 올리기 답의 모양이 바뀌었습니다(id·upload_url 없음)");
    const up = new URL(m.upload_url);
    if (up.protocol !== "https:") throw new TechbayError("사진 올릴 주소가 https 가 아닙니다");
    let put: Response;
    try {
      put = await doFetch(up.href, { method: "PUT", headers: { "Content-Type": contentType, "x-amz-acl": "public-read" }, body: bytes as unknown as BodyInit, signal: AbortSignal.timeout(120000) });
    } catch {
      throw new TechbayError("사진 저장소에 올리지 못했습니다(인터넷 연결 확인)");
    }
    if (!put.ok) throw new TechbayError(`사진 저장소가 올리기를 거절했습니다(${put.status})`);
    const id = m.id as string | number;
    const done = await authed(at("mediaDone", { id }), "POST", {});
    if (!done) return null;
    const task = ((done.data ?? {}) as Record<string, unknown>).process_task_id;
    if (task === undefined || task === null) return id;
    for (let i = 0; i < 60; i++) {
      const p = await authed(at("mediaProc", { id, task: String(task) }));
      if (!p) return null;
      const st = String(((p.data ?? {}) as Record<string, unknown>).status ?? ((p.data ?? {}) as Record<string, unknown>).state ?? "").toLowerCase();
      if (/fail|error/.test(st)) throw new TechbayError("상품화 앱이 사진 처리를 못 했습니다");
      if (!/pending|progress|started|queued|retry|received/.test(st)) return id;
      await wait(1000);
    }
    throw new TechbayError("상품화 앱 사진 처리가 60초 안에 끝나지 않았습니다");
  }

  /** 결과보고서 저장(상품화 앱 '저장'과 같은 PATCH). 로그인이 없으면 null */
  async function saveResult(hashId: string, body: unknown) {
    const r = await authed(at("order", { id: hashId }), "PATCH", body);
    return r ? true : null;
  }

  /** 상품화 완료(상품화 앱 '상품화 완료' 단추와 같은 POST). 로그인이 없으면 null. 보낸 뒤 다시 읽은 상태를 돌려준다 */
  async function completeOrder(hashId: string): Promise<{ sent: boolean; state: TechbayState } | null> {
    const path = at("order", { id: hashId });
    const d = await authed(path);
    if (!d) return null;
    const det = (d.data ?? {}) as Record<string, unknown>;
    const bad = techbayDetailShape(det);
    if (bad.length) throw new TechbayShapeError(`상품화 앱 주문 상세 모양이 바뀌었습니다(${bad.join(", ")} 없음)`);
    const before = pickTechbayState(det);
    if (before.status === "completed") return { sent: false, state: before };
    if (before.status !== "reception_completed") throw new TechbayError(`상품화 주문이 '${before.label || "알 수 없는 상태"}'라 상품화 완료를 보낼 수 없습니다`);
    if (det.revision === undefined || det.revision === null) throw new TechbayError("상품화 주문의 판(revision)을 읽지 못해 상품화 완료를 보내지 않았습니다");
    const r = await authed(at("complete", { id: hashId }), "POST", completeBody(det));
    if (!r) return null;
    const after = await authed(path).catch(() => null);
    const state = after ? pickTechbayState((after.data ?? {}) as Record<string, unknown>) : { ...before, status: "completed", label: TB_STATUS.completed };
    if (state.status !== "completed") throw new TechbayError(`상품화 완료를 보냈지만 상품화 앱 상태가 '${state.label || state.status}'입니다. 상품화 앱에서 확인해 주세요`);
    return { sent: true, state };
  }

  /** 단계별 건수(상품화 앱 화면이 쓰는 가벼운 주소, 인자 없음). 로그인 끊김이면 null. 응답은 뜻을 짐작하지 않고 통째로 비교만 한다 */
  async function counts(): Promise<{ data: unknown } | null> {
    return authed(at("counts"));
  }

  return { counts, status, requestCode, login, logout, orders, order, orderState, orderReport, media, completeReception, completeOrder, listIds, listBrief, doneOutside, orderRaw, uploadResultMedia, saveResult };
}
