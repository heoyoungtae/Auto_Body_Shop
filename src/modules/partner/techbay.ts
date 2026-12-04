// 테크베이(PRND 상품화, 공업사용) 연결 — 미래모터스 앱(server/techbay.js)과 같은 방식.
// 휴대폰 인증번호로 로그인해 세션(쿠키)을 보관하고, '상품화접수'·'입고완료' 탭의 접수(주문) 건을 읽어 온다.
// 바꾸는 것은 하나뿐: '상품화접수'로 불러온 건을 우리 앱에서 입고 시작하면 그쪽에도 '입고 완료'를 보낸다(대표 지시 2026-12-02).
// 그쪽 앱의 '입고 완료' 단추와 같은 요청(POST …/complete_reception/ {revision})이다. 그 밖의 진행 상태는 사람이 등록하고 '등록함'을 누른다.
const BASE = "https://car-purchase-api.prnd.co.kr/reconditioning";
export const TECHBAY_DEFAULT_URL = "https://techbay-reconditioning.prnd.co.kr";

const FUEL: Record<string, string> = { gasoline: "가솔린", diesel: "디젤", lpg: "LPG", hybrid: "하이브리드", plugin_hybrid: "플러그인 하이브리드", phev: "플러그인 하이브리드", electric: "전기", ev: "전기", hydrogen: "수소", cng: "CNG" };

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

export type TechbaySession = { cookies: Record<string, string>; shop: string; phone: string; at: string };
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
  regDate: string;
  items: { type: string; content: string }[];
  memo: string;
};

export class TechbayError extends Error {}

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
  return { status, label, at, keys };
}
export type TechbayState = ReturnType<typeof pickTechbayState>;

/** 결과보고서 항목 결과 세기(대표 2026-12-04 "부품대기n/작업불가n/작업완료n 있는 것만, 모두 없으면 없음").
 *  주문 상세 groups[].items[].result: 확인된 값은 parts_pending(부품대기). 나머지 값 이름은 아직 못 봐서
 *  result_display(화면 글)와 값 이름의 뜻(불가·impossible·unable / 완료·complete·done)으로 가른다. 모르는 값은 unknown 에 남긴다 */
/** 결과보고서 요청 항목 한 줄(대표 2026-12-05 "결과보고서 클릭 시 내용을 볼 수 있을까"): 구분·요청 내용·결과·메모·사진 수 */
export type ResultItem = { type: string; content: string; result: string; memo: string; photos: number; urls?: string[] };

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
export type ResultCounts = { pending: number; fail: number; done: number; unknown: string[]; items: ResultItem[]; mediaShapes?: string[] };
export function resultCounts(det: Record<string, unknown>): ResultCounts {
  const out: ResultCounts = { pending: 0, fail: 0, done: 0, unknown: [], items: [] };
  const groups = Array.isArray(det.groups) ? (det.groups as unknown[]) : [];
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
        type: String(gr.type_display ?? gr.type ?? ""),
        content: String(r.content ?? "").trim(),
        result: label,
        memo: String(r.result_memo ?? "").trim(),
        photos: Array.isArray(media) ? media.length : 0,
        urls: mediaUrls(media),
      });
      if (Array.isArray(media) && media.length && !mediaUrls(media, 1).length) {
        const sh = mediaShape(media[0]);
        out.mediaShapes ??= [];
        if (!out.mediaShapes.includes(sh)) out.mediaShapes.push(sh);
      }
    }
  }
  return out;
}

/** 목록 줄의 요청 시각(없으면 빈 글) */
export const requestedOf = (o: Record<string, unknown> | null | undefined) => String(o?.requested_at ?? "");

/** 목록 줄(o)과 상세(det)를 우리 주문 모양으로 */
export function toOrder(hashId: string, o: Record<string, unknown>, det: Record<string, unknown>): TechbayOrder {
  const car = ((det.car ?? o.car ?? {}) as Record<string, unknown>) ?? {};
  const cm = splitCar(car.model_part_name);
  const items: { type: string; content: string }[] = [];
  for (const g of (det.groups as { type_display?: string; type?: string; items?: { content?: string }[] }[] | undefined) ?? [])
    for (const it of g.items ?? []) if (it?.content) items.push({ type: g.type_display ?? g.type ?? "", content: String(it.content).trim() });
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
    regDate: String(car.initial_registration_date ?? "").slice(0, 10),
    items,
    memo: String(det.memo ?? ""),
  };
}

/** 주문 상세·결과보고서에서 부품 요청 흔적 찾기(필드 이름을 몰라 넓게 찾는다).
 *  - 이름에 part_request 가 든 칸(배열이면 개수)
 *  - 결과 값이 부품대기(part_waiting 등·'부품대기')인 요청 항목 */
export function findPartRequests(det: unknown, stmt: unknown) {
  const keys: string[] = [];
  let requests = 0;
  const waiting: string[] = [];
  /** 반납 위치(결과보고서 > 반납 위치 변경 > 구역 선택) 흔적: 이름에 return·location·zone·area·parking 이 든 칸 */
  const spots: string[] = [];
  const walk = (v: unknown, path: string, depth: number) => {
    if (depth > 6 || !v || typeof v !== "object") return;
    if (Array.isArray(v)) {
      v.forEach((x, i) => walk(x, `${path}[${i}]`, depth + 1));
      return;
    }
    const r = v as Record<string, unknown>;
    const content = typeof r.content === "string" ? r.content : "";
    for (const [k, x] of Object.entries(r)) {
      const p = path ? `${path}.${k}` : k;
      if (/part_?request/i.test(k)) {
        if (Array.isArray(x)) {
          if (x.length) {
            requests += x.length;
            keys.push(`${p}(${x.length})`);
          }
        } else if (x !== null && x !== undefined && x !== "" && x !== false) {
          requests += 1;
          keys.push(p);
        }
      }
      if (/return|location|zone|area|parking|spot/i.test(k) && !/_at$/.test(k) && x !== null && x !== "" && x !== undefined) {
        const val = typeof x === "object" ? (Array.isArray(x) ? `[${x.length}]` : String((x as Record<string, unknown>).name ?? (x as Record<string, unknown>).label ?? (x as Record<string, unknown>).display_name ?? JSON.stringify(x).slice(0, 60))) : String(x);
        spots.push(`${p}=${val}`);
      }
      if (typeof x === "string" && /part_?wait|parts_?pending|부품\s*대기/i.test(x)) waiting.push(content || p);
      walk(x, p, depth + 1);
    }
  };
  walk(det, "", 0);
  walk(stmt, "statement", 0);
  return { requests, keys: [...new Set(keys)], waiting: [...new Set(waiting)], spots: [...new Set(spots)].slice(0, 8) };
}

/** 임시 확인용: 긴 글(사진 주소 등)은 자르고, 긴 배열은 앞 10개만 남긴 JSON */
export function compactJson(v: unknown, max: number) {
  const cut = (x: unknown, depth: number): unknown => {
    if (typeof x === "string") return x.length > 60 ? `${x.slice(0, 57)}…` : x;
    if (!x || typeof x !== "object" || depth > 6) return x;
    if (Array.isArray(x)) return [...x.slice(0, 10).map((y) => cut(y, depth + 1)), ...(x.length > 10 ? [`…외 ${x.length - 10}개`] : [])];
    return Object.fromEntries(Object.entries(x as Record<string, unknown>).map(([k, y]) => [k, cut(y, depth + 1)]));
  };
  if (v === undefined || v === null) return "";
  const s = JSON.stringify(cut(v, 0), null, 1);
  return s.length > max ? `${s.slice(0, max)}…(잘림)` : s;
}

export type TechbayDeps = {
  fetch?: typeof fetch;
  url: string;
  getSession: () => Promise<TechbaySession | null>;
  putSession: (s: TechbaySession | null) => Promise<void>;
  getPending: () => Promise<TechbayPending | null>;
  putPending: (p: TechbayPending | null) => Promise<void>;
};

export function createTechbay(deps: TechbayDeps) {
  const doFetch = deps.fetch ?? globalThis.fetch;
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
      else s.cookies[m[1]] = m[2];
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
      res = await doFetch(BASE + path, { method, headers, body: body ? JSON.stringify(body) : undefined, signal: AbortSignal.timeout(15000) });
    } catch {
      throw new TechbayError("테크베이에 연결하지 못했습니다. 인터넷 연결을 확인하고 잠시 뒤 다시 해 주세요");
    }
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
    return { url: deps.url, connected: !!s?.cookies.sessionid, shop: s?.shop ?? "", phone: s?.phone ?? "", at: s?.at ?? "", waitingCode: !!p && Date.now() - p.at < 5 * 60_000 };
  }

  async function requestCode(phone: string) {
    const p = phoneDigits(phone);
    if (!/^01\d{8,9}$/.test(p)) throw new TechbayError("휴대폰 번호를 정확히 적어 주세요(예: 010-1234-5678)");
    const { res, data } = await call("POST", "/phone_number_verifications/request/", { phone_number: p }, null);
    if (!res.ok || !data?.hash_id) throw new TechbayError(msgOf(data, "인증번호를 요청하지 못했습니다. 테크베이에 등록된 번호인지 확인해 주세요"));
    await deps.putPending({ hashId: String(data.hash_id), phone: p, at: Date.now() });
  }

  async function login(code: string, nowIso: string) {
    const p = await deps.getPending();
    if (!p || Date.now() - p.at > 5 * 60_000) throw new TechbayError("인증번호를 먼저 요청해 주세요(요청하고 5분 안에 넣습니다)");
    const c = code.trim();
    if (!/^\d{4,8}$/.test(c)) throw new TechbayError("문자로 받은 인증번호 숫자를 적어 주세요");
    const { res, data } = await call("POST", "/login/", { hash_id: p.hashId, verification_code: c }, null);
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
    if (res.status === 401 || res.status === 403) {
      await deps.putSession(null);
      return null;
    }
    if (!res.ok) throw new TechbayError(msgOf(data, method === "GET" ? `테크베이에서 주문을 가져오지 못했습니다(${res.status})` : `테크베이에 보내지 못했습니다(${res.status})`));
    const before = JSON.stringify(s.cookies);
    mergeCookies(s, res);
    if (JSON.stringify(s.cookies) !== before) await deps.putSession(s);
    return { data: data as unknown };
  }

  /** '입고완료'(또는 '상품화접수') 탭의 주문. skip(hashId) 가 true 인 것은 자세히 읽지 않는다(이미 불러온 것) */
  async function orders(skip: (hashId: string, row: Record<string, unknown>) => boolean = () => false, listStatus: TechbayListStatus = "reception_completed"): Promise<{ connected: boolean; rows: TechbayOrder[] }> {
    const list: Record<string, unknown>[] = [];
    const seen = new Set<string>();
    for (let page = 1; page <= 10; page++) {
      const r = await authed(`/reconditioning_orders/?status=${listStatus}&page=${page}`);
      if (!r) return { connected: false, rows: [] };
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
      const d = await authed(`/reconditioning_orders/${hashId}/`);
      if (!d) return { connected: false, rows: [] };
      out.push(toOrder(hashId, o, (d.data ?? {}) as Record<string, unknown>));
    }
    return { connected: true, rows: out };
  }

  /** 입고완료 건마다 부품 요청·부품대기가 있는지(읽기만). 로그인 없으면 connected false */
  async function partScan(tab: "reception_completed" | "completed" = "reception_completed", limit = 50) {
    const list: Record<string, unknown>[] = [];
    for (let page = 1; page <= 10 && list.length < limit; page++) {
      const r = await authed(`/reconditioning_orders/?status=${tab}&page=${page}`);
      if (!r) return { connected: false, rows: [] };
      const d = r.data as { results?: Record<string, unknown>[]; next?: unknown } | Record<string, unknown>[] | null;
      const rows = Array.isArray(d) ? d : (d?.results ?? []);
      const fresh = rows.filter((x) => x?.hash_id && !list.some((y) => y.hash_id === x.hash_id));
      if (!fresh.length) break;
      list.push(...fresh);
      if (rows.length < 20 && !(!Array.isArray(d) && d?.next)) break;
    }
    const out: { hashId: string; plateNo: string; carName: string; requests: number; keys: string[]; waiting: string[]; spots: string[]; statementRead: boolean; statementError: string; options: string; result: string; groups: string; status: string }[] = [];
    for (const o of list.slice(0, limit)) {
      const hashId = String(o.hash_id);
      const d = await authed(`/reconditioning_orders/${encodeURIComponent(hashId)}/`);
      if (!d) return { connected: false, rows: [] };
      // 결과보고서(요청 항목별 결과·사진)는 주문 상세 groups[].items[] 안에 있다. maintenance_statement 는 정비명세서라 읽지 않는다
      const stmt: unknown = null;
      const statementRead = true;
      const statementError = "";
      const det = (d.data ?? {}) as Record<string, unknown>;
      const ord = toOrder(hashId, o, det);
      out.push({ hashId, plateNo: ord.plateNo, carName: ord.carName ?? "", statementRead, statementError, options: compactJson(det.return_location_options, 1500), result: compactJson(det.result, 4000), groups: compactJson(det.groups, 5000), status: pickTechbayState(det).label, ...findPartRequests({ list: o, detail: d.data }, stmt) });
    }
    return { connected: true, rows: out };
  }

  /** 탭의 주문 번호만(상세는 안 읽음): 화면에 들어올 때 '읽어 올 수 있는 건수'를 보이려고 */
  async function listBrief(listStatus: TechbayListStatus): Promise<{ id: string; plate: string; at: string }[] | null> {
    const out: { id: string; plate: string; at: string }[] = [];
    for (let page = 1; page <= 10; page++) {
      const r = await authed(`/reconditioning_orders/?status=${listStatus}&page=${page}`);
      if (!r) return null;
      const d = r.data as { results?: Record<string, unknown>[]; next?: unknown } | Record<string, unknown>[] | null;
      const rows = Array.isArray(d) ? d : (d?.results ?? []);
      const fresh = rows
        .map((x) => ({ id: String(x?.hash_id ?? ""), plate: String(((x?.car ?? {}) as Record<string, unknown>).car_number ?? "").replace(/\s/g, ""), at: requestedOf(x) }))
        .filter((x) => x.id && !out.some((y) => y.id === x.id));
      if (!fresh.length) break;
      out.push(...fresh);
      if (rows.length < 20 && !(!Array.isArray(d) && d?.next)) break;
    }
    return out;
  }
  async function listIds(listStatus: TechbayListStatus): Promise<string[] | null> {
    const r = await listBrief(listStatus);
    return r ? r.map((x) => x.id) : null;
  }

  /** 주문 하나를 다시 읽기(로그인 없으면 null) — 입고 시작 때 요청 항목이 바뀌었는지 보려고 */
  async function order(hashId: string): Promise<TechbayOrder | null> {
    const d = await authed(`/reconditioning_orders/${encodeURIComponent(hashId)}/`);
    if (!d) return null;
    return toOrder(hashId, {}, (d.data ?? {}) as Record<string, unknown>);
  }

  /** 주문 하나의 지금 상태(로그인 없으면 null) */
  /** 결과 사진 받아 오기: 테크베이(prnd.co.kr) 주소면 로그인 쿠키를 붙인다. 다른 곳(사진 저장소)은 그대로 */
  async function media(url: string): Promise<Response> {
    const u = new URL(url);
    if (u.protocol !== "https:") throw new TechbayError("사진 주소가 아닙니다");
    const headers: Record<string, string> = { Accept: "image/*,video/*" };
    const s = await deps.getSession();
    if (s && /(^|\.)prnd\.co\.kr$/i.test(u.hostname)) headers.Cookie = cookieHeader(s);
    return doFetch(u.href, { headers, redirect: "follow", signal: AbortSignal.timeout(15000) });
  }
  /** 주문 하나의 지금 상태와 결과보고서 결과 수(로그인 없으면 null) */
  async function orderReport(hashId: string): Promise<{ state: TechbayState; report: ResultCounts } | null> {
    const d = await authed(`/reconditioning_orders/${encodeURIComponent(hashId)}/`);
    if (!d) return null;
    const det = (d.data ?? {}) as Record<string, unknown>;
    return { state: pickTechbayState(det), report: resultCounts(det) };
  }
  async function orderState(hashId: string): Promise<TechbayState | null> {
    const d = await authed(`/reconditioning_orders/${encodeURIComponent(hashId)}/`);
    if (!d) return null;
    return pickTechbayState((d.data ?? {}) as Record<string, unknown>);
  }

  /** 그쪽 앱의 '입고 완료'를 누른 것과 같게 한다. 이미 입고완료(또는 상품화완료)면 보내지 않는다.
   *  로그인이 없거나 끝났으면 null. 보낸 뒤 다시 읽은 상태를 돌려준다 */
  async function completeReception(hashId: string): Promise<{ sent: boolean; state: TechbayState } | null> {
    const path = `/reconditioning_orders/${encodeURIComponent(hashId)}/`;
    const d = await authed(path);
    if (!d) return null;
    const det = (d.data ?? {}) as Record<string, unknown>;
    const before = pickTechbayState(det);
    if (before.status === "reception_completed" || before.status === "completed") return { sent: false, state: before };
    if (before.status !== "requested") throw new TechbayError(`테크베이 주문이 '${before.label || "알 수 없는 상태"}'라 입고 완료를 보낼 수 없습니다`);
    if (det.revision === undefined || det.revision === null) throw new TechbayError("테크베이 주문의 판(revision)을 읽지 못해 입고 완료를 보내지 않았습니다");
    const r = await authed(`${path}complete_reception/`, "POST", { revision: det.revision });
    if (!r) return null;
    const after = await authed(path);
    const state = after ? pickTechbayState((after.data ?? {}) as Record<string, unknown>) : { ...before, status: "reception_completed", label: TB_STATUS.reception_completed };
    if (state.status !== "reception_completed" && state.status !== "completed") throw new TechbayError(`입고 완료를 보냈지만 테크베이 상태가 '${state.label || state.status}'입니다. 테크베이에서 확인해 주세요`);
    return { sent: true, state };
  }

  return { status, requestCode, login, logout, orders, order, orderState, orderReport, media, completeReception, partScan, listIds, listBrief };
}
