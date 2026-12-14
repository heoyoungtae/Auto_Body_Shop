// 상품화 앱·관제 주소와 요청 경로(대표 2026-12-12 "주소가 바뀌면 앱이 스스로 대처하도록 견고하게").
// 예전에는 상품화 앱 데이터 주소와 요청 경로가 코드에 박혀 있어, 테크베이가 바꾸면 새 버전을 올려야만 고칠 수 있었다.
// 이제 처음 값은 여기 두고, 실제로 쓰는 값은 설정 › 테크베이 › 연결 '주소'(app_config partner-endpoints)에서 읽는다.
// 이 파일은 데이터베이스를 쓰지 않는 계산만 둔다(경로 채우기·검사, 상품화 앱 화면 프로그램 파일 읽기).
//
// 처음 값은 2026-12-12 상품화 앱 화면 프로그램 파일(techbay-reconditioning…/assets/index-*.js)에서 실제로 확인했다:
//   X9 = `https://car-purchase-api.prnd.co.kr`, axios base = new URL(`/reconditioning/`, X9)
//   경로 `/login/` `/phone_number_verifications/request/` `/reconditioning_orders/` `/reconditioning_orders/${e}/`
//        `/reconditioning_orders/${e}/complete_reception/` `/reconditioning_orders/${e}/complete/`
//        `/car_media_files/` `/car_media_files/${e}/complete_upload/` `/car_media_files/${e}/process/${t}/`
// 관제 화면 프로그램 파일은 같은 주소 아래 "/api" + 상대 경로(`/vehicles/search` `/movements` `/parts/${t}/unclaim` …)를 쓴다.

export const TB_API_DEFAULT = "https://car-purchase-api.prnd.co.kr/reconditioning";
/** 상품화 앱 화면 주소(사람이 여는 곳). 이 페이지의 프로그램 파일에서 새 데이터 주소를 찾는다 */
export const TB_SCREEN_DEFAULT = "https://techbay-reconditioning.prnd.co.kr";
export const RSC_URL_DEFAULT = "https://reconditioning-shop-control.prnd.co.kr";
/** 자동으로 바꿔도 되는 주소의 끝(이 밖의 주소는 후보로만 보이고 대표가 확인) */
export const ALLOW_DEFAULT = "prnd.co.kr";

export const TB_PATHS = {
  verify: "/phone_number_verifications/request/",
  login: "/login/",
  list: "/reconditioning_orders/",
  order: "/reconditioning_orders/{id}/",
  reception: "/reconditioning_orders/{id}/complete_reception/",
  complete: "/reconditioning_orders/{id}/complete/",
  media: "/car_media_files/",
  mediaDone: "/car_media_files/{id}/complete_upload/",
  mediaProc: "/car_media_files/{id}/process/{task}/",
  counts: "/reconditioning_orders_counts/",
} as const;
export type TbPathKey = keyof typeof TB_PATHS;

export const RSC_PATHS = {
  login: "/api/auth/login",
  search: "/api/vehicles/search",
  vehicle: "/api/vehicles/{id}",
  locations: "/api/admin/locations",
  movements: "/api/movements",
  nextLoc: "/api/parts/{id}/next-locations",
  task: "/api/parts/{id}/tasks/{task}",
  unclaim: "/api/parts/{id}/unclaim",
  kanban: "/api/kanban",
  me: "/api/admin/auth/me",
  workers: "/api/users/workers",
} as const;
export type RscPathKey = keyof typeof RSC_PATHS;

export type Sys = "tb" | "rsc";
/** 경로마다 하는 일(화면 표)과 읽기만인지(읽기 경로는 자동으로 시험해 바꿀 수 있다) */
export const PATH_INFO: Record<Sys, Record<string, { label: string; read: boolean }>> = {
  tb: {
    verify: { label: "인증번호 요청", read: false },
    login: { label: "로그인", read: false },
    list: { label: "주문 목록", read: true },
    order: { label: "주문 상세·결과보고서 저장", read: true },
    reception: { label: "입고완료 보내기", read: false },
    complete: { label: "상품화 완료 보내기", read: false },
    media: { label: "사진 올리기(자리 만들기)", read: false },
    mediaDone: { label: "사진 올리기(올림 끝)", read: false },
    mediaProc: { label: "사진 처리 기다리기", read: false },
    counts: { label: "단계별 건수(빠른 확인)", read: true },
  },
  rsc: {
    login: { label: "로그인", read: false },
    search: { label: "차 목록", read: true },
    vehicle: { label: "차 상세", read: true },
    locations: { label: "자리 목록", read: false },
    movements: { label: "작업 시작(잡기)", read: false },
    nextLoc: { label: "작업 끝 다음 자리", read: false },
    task: { label: "작업 끝 보내기", read: false },
    unclaim: { label: "대기(잡기 풀기)", read: false },
    me: { label: "내 정보(권한표)", read: true },
    kanban: { label: "작업 보드(빠른 확인)", read: true },
    workers: { label: "작업자 목록(대신 끝냄)", read: true },
  },
};
export const PATHS: Record<Sys, Record<string, string>> = { tb: TB_PATHS, rsc: RSC_PATHS };

const holes = (t: string) => [...t.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort().join(",");

/** 경로 하나 검사: 빈 값이면 null(처음 값), 틀리면 까닭 글. 칸({id} 등)은 처음 값과 같아야 한다 */
export function pathProblem(sys: Sys, key: string, v: string): string | null {
  const def = PATHS[sys][key];
  if (!def) return "모르는 경로입니다";
  const t = v.trim();
  if (!t) return null;
  if (!t.startsWith("/") || t.startsWith("//")) return "경로는 / 로 시작합니다(주소 전체가 아니라 뒷부분만)";
  if (/\s|\.\.|[?#]/.test(t)) return "경로에 빈칸·..·?·# 는 넣지 않습니다";
  if (holes(t) !== holes(def)) return `칸 ${def.match(/\{\w+\}/g)?.join(" ") || "없음"} 은 처음 값과 같게 둡니다`;
  return null;
}

/** 설정의 바꾼 경로를 처음 값에 덮는다(틀린 값은 버림) */
export function pathsOf<K extends string>(sys: Sys, over: Partial<Record<string, string>> | undefined): Record<K, string> {
  const out = { ...PATHS[sys] } as Record<string, string>;
  for (const [k, v] of Object.entries(over ?? {})) if (typeof v === "string" && v.trim() && k in out && !pathProblem(sys, k, v)) out[k] = v.trim();
  return out as Record<K, string>;
}

/** '{id}' 칸 채우기 */
export function fillPath(tpl: string, vars: Record<string, string | number> = {}) {
  return tpl.replace(/\{(\w+)\}/g, (_, k: string) => encodeURIComponent(String(vars[k] ?? "")));
}

/** 데이터 주소 검사: https, 빈칸 없음. 끝의 / 는 뗀다 */
export function cleanBase(v: string): string | null {
  try {
    const u = new URL(v.trim());
    if (u.protocol !== "https:" || u.search || u.hash || u.username) return null;
    return (u.origin + u.pathname).replace(/\/+$/, "");
  } catch {
    return null;
  }
}

/** 이 주소가 허용 도메인(쉼표로 여럿) 안인지 */
export function allowedHost(url: string, allow: string) {
  let h = "";
  try {
    h = new URL(url).hostname.toLowerCase();
  } catch {
    return false;
  }
  return allow
    .split(/[,\s]+/)
    .map((x) => x.trim().toLowerCase().replace(/^\*?\./, ""))
    .filter(Boolean)
    .some((d) => h === d || h.endsWith(`.${d}`));
}

/** 경로 모양 맞추기: 칸(${…}·{…})은 {} 로, 물음표 뒤는 뗀다 */
export const normTpl = (p: string) => p.split("?")[0].replace(/\$\{[^}]*\}|\{[^}]*\}/g, "{}");

/** 요청 경로(채운 것) → 어느 경로인지(칸은 아무 값). 못 찾으면 null */
export function keyOfPath(paths: Record<string, string>, path: string): string | null {
  const p = path.split("?")[0];
  let best: string | null = null;
  for (const [k, t] of Object.entries(paths)) {
    const re = new RegExp(`^${t.replace(/[.*+?^$()|[\]\\]/g, "\\$&").replace(/\{\w+\}/g, "[^/]+")}$`);
    if (re.test(p) && (!best || t.length > paths[best].length)) best = k;
  }
  return best;
}

/** 화면 페이지(HTML)에서 프로그램 파일 주소(같은 도메인 안만, 최대 6개) */
export function scriptsOf(html: string, pageUrl: string, allow: string): string[] {
  const out: string[] = [];
  for (const m of html.matchAll(/<script\b[^>]*\bsrc=["']([^"']+)["'][^>]*>/gi)) {
    try {
      const u = new URL(m[1], pageUrl).href;
      if (u.startsWith("https:") && allowedHost(u, allow) && !out.includes(u)) out.push(u);
    } catch {
      /* 틀린 주소는 건너뜀 */
    }
  }
  for (const m of html.matchAll(/<link\b[^>]*\brel=["']modulepreload["'][^>]*\bhref=["']([^"']+)["'][^>]*>/gi)) {
    try {
      const u = new URL(m[1], pageUrl).href;
      if (u.startsWith("https:") && allowedHost(u, allow) && !out.includes(u)) out.push(u);
    } catch {
      /* 건너뜀 */
    }
  }
  return out.slice(0, 6);
}

export type BundleScan = {
  /** new URL(`/경로/`, 주소변수) 로 만든 데이터 주소들(끝 / 뗌) */
  bases: string[];
  /** 프로그램 안의 경로들(모양 맞춤: {} 칸) */
  paths: string[];
};

/** 프로그램 파일 글에서 데이터 주소·경로를 읽는다(짐작하지 않음: 파일에 적힌 그대로만) */
export function scanBundle(js: string): BundleScan {
  const vars = new Map<string, string>();
  for (const m of js.matchAll(/([A-Za-z_$][\w$]*)\s*=\s*[`"'](https:\/\/[a-z0-9.-]+(?:\/[^`"'\s]*)?)[`"']/gi)) vars.set(m[1], m[2]);
  const bases: string[] = [];
  for (const m of js.matchAll(/new URL\(\s*[`"'](\/[^`"'$]*)[`"']\s*,\s*([A-Za-z_$][\w$]*)\s*\)/g)) {
    const root = vars.get(m[2]);
    if (!root) continue;
    try {
      const b = cleanBase(new URL(m[1], root).href);
      if (b && !bases.includes(b)) bases.push(b);
    } catch {
      /* 건너뜀 */
    }
  }
  const paths = new Set<string>();
  for (const m of js.matchAll(/[`"'](\/(?:[A-Za-z_][\w-]*|\$\{[^}`]{1,40}\})(?:\/(?:[A-Za-z_][\w-]*|\$\{[^}`]{1,40}\}))*\/?)(?:\?[^`"']*)?[`"']/g)) paths.add(normTpl(m[1]));
  return { bases, paths: [...paths].sort() };
}

/** 우리 경로가 프로그램 파일에 있는지: 관제는 앞의 /api 를 떼고도 찾는다. 없는 경로 이름들 */
export function missingPaths(sys: Sys, paths: Record<string, string>, found: readonly string[]): string[] {
  const set = new Set(found);
  return Object.entries(paths)
    .filter(([, t]) => {
      const n = normTpl(t);
      if (set.has(n)) return false;
      if (sys === "rsc" && n.startsWith("/api/") && set.has(n.slice(4))) return false;
      return true;
    })
    .map(([k]) => k);
}

/**
 * 없어진 경로의 새 후보: 프로그램 파일에 새로 생긴 경로(지난 사본에 없던 것) 가운데 칸 수가 같고
 * 첫 마디나 끝 마디가 같은 것이 딱 하나일 때만. 여럿이거나 없으면 null(짐작하지 않음)
 */
export function pathCandidate(sys: Sys, key: string, found: readonly string[], before: readonly string[]): string | null {
  const def = normTpl(PATHS[sys][key]);
  const strip = (p: string) => (sys === "rsc" && p.startsWith("/api/") ? p.slice(4) : p);
  const mine = strip(def);
  const segs = (p: string) => p.split("/").filter(Boolean);
  const nh = (p: string) => (p.match(/\{\}/g) ?? []).length;
  const old = new Set(before);
  const fresh = found.filter((p) => !old.has(p) && nh(p) === nh(mine));
  const ms = segs(mine);
  const hits = fresh.filter((p) => {
    const s = segs(p);
    return s.length > 0 && (s[0] === ms[0] || s[s.length - 1] === ms[ms.length - 1]);
  });
  if (hits.length !== 1) return null;
  let i = 0;
  const filled = hits[0].replace(/\{\}/g, () => `{${(PATHS[sys][key].match(/\{(\w+)\}/g) ?? [])[i++]?.slice(1, -1) ?? "id"}}`);
  return sys === "rsc" && PATHS.rsc[key].startsWith("/api/") && !filled.startsWith("/api/") ? `/api${filled}` : filled;
}

// ── 실패 세기(서버 한 프로세스 안, 데이터베이스에 쓰지 않음) ──
// 상품화 앱·관제로 가는 요청마다 결과를 적어 두고, 1분 점검이 '잇달아 실패'를 보고 진단을 시작한다.
type Count = { fails: number; net: number; notFound: Record<string, number>; lastFail: number; lastOk: number };
const counts: Record<Sys, Count> = {
  tb: { fails: 0, net: 0, notFound: {}, lastFail: 0, lastOk: 0 },
  rsc: { fails: 0, net: 0, notFound: {}, lastFail: 0, lastOk: 0 },
};
/** 요청 하나의 결과: net = 연결 자체 실패, 404 는 경로 이름과 함께, 나머지 답은 성공(로그인 끊김·서버 오류는 주소 문제가 아님) */
export function noteCall(sys: Sys, r: { net?: boolean; status?: number; key?: string | null }, now = Date.now()) {
  const c = counts[sys];
  if (r.net || r.status === 404) {
    c.fails++;
    if (r.net) c.net++;
    if (r.status === 404 && r.key) c.notFound[r.key] = (c.notFound[r.key] ?? 0) + 1;
    c.lastFail = now;
  } else if (r.status !== undefined && r.status < 500) {
    c.fails = 0;
    c.net = 0;
    c.notFound = {};
    c.lastOk = now;
  }
}
export const callCounts = (sys: Sys): Readonly<Count> => counts[sys];
export function resetCounts(sys?: Sys) {
  for (const s of sys ? [sys] : (["tb", "rsc"] as Sys[])) counts[s] = { fails: 0, net: 0, notFound: {}, lastFail: 0, lastOk: 0 };
}
