// 테크베이 도색/판금 관제시스템(RSC, PRND) 읽기 — 입고 차량 현황표(대표 2026-12-04):
// "테크베이 차량은 관제시스템의 차량정보 메뉴에서 공정진행중의 파츠 × 작업의 체크되지 않은 작업을 참고한다."
// 관제 화면 '차량 정보'의 파츠 × 작업 표: 칸에 체크 상자가 있으면 그 파츠에 그 작업이 맡겨진 것이고, 체크(완료)가 안 된 칸이 남은 작업이다.
// 화면이 쓰는 내부 호출을 그대로 읽기만 한다(2026-12-04 대표 PC 브라우저 창에서 확인):
//   POST /api/auth/login {username,password} → {token}(Bearer, 약 30일)
//   GET  /api/vehicles/search?cursor&limit(≤50)&vendor_id&status_group=in_progress|awaiting_completion → {items:[{vehicle}], next_cursor}
//   GET  /api/vehicles/{id}?include_inactive=true&vendor_id → parts[].assigned_tasks[](status 대기·진행중·완료)
// 쓰기(잡기·완료 등)는 하지 않는다. 한 번에 하나씩, 차 수만큼만 부른다.

import { fillPath, keyOfPath, noteCall, pathsOf, RSC_URL_DEFAULT, type RscPathKey } from "./endpoints";
import { DEFAULT_ALIASES, fixWords, type WordAlias } from "@/modules/repair/sub-alias";

/** 관제 파츠 이름 → 우리 표준 이름(대표 2026-12-17 "관제든 상품화 앱이든 가니쉬/가니시, 휀더/펜더 뭘 써도 우린 표준명으로 이해하고 표준명으로 쓴다").
 *  바꾸는 낱말 = 설정 › 차 부위 '다른 말 → 표준 말' 낱말 표 */
export const rscPartName = (name: string, words: WordAlias[] = DEFAULT_ALIASES.words) => fixWords(name.trim(), words);
/** 관제 작업 이름 → 우리 표준 이름(대표 2026-12-17 공정 '탈착' → '탈거', '부착' → '장착'). 낱말 표('탈착 = 탈부착', 견적 줄용)보다 먼저 바꾼다(공정 맞춤이 이 이름에 걸림) */
export const rscTaskName = (name: string, words: WordAlias[] = DEFAULT_ALIASES.words) => fixWords(name.trim().replace(/^탈착$/, "탈거").replace(/^부착$/, "장착"), words);

export const RSC_DEFAULT_URL = RSC_URL_DEFAULT;
export const RSC_DEFAULT_VENDOR = 228;

export class RscError extends Error {}
/** 관제 응답 모양이 바뀜(예고 없는 업데이트, 대표 2026-12-07): 이때는 우리 기록에 쓰지 않고 멈춘다 */
export class RscShapeError extends RscError {}
/** 아이디·비밀번호가 틀려 로그인을 멈춰 둠(계정 잠김 막기, 대표 2026-12-07) */
export class RscLoginBlocked extends RscError {}

export type RscTask = {
  name: string;
  order: number;
  status: string;
  done: boolean;
  doing: boolean;
  who: string | null;
  /** 이 작업을 할 수 있게 된 때(관제 started_at, UTC ISO). 부품 대기가 얼마나 됐는지 보는 데 쓴다 */
  since?: string | null;
};
export type RscPart = {
  name: string;
  location: string | null;
  status: string;
  tasks: RscTask[];
  /** 이 파츠가 맡은 관제 요청 항목 번호(parts[].order_item_ids). 칸이 없는 응답(목록 등)이면 undefined */
  items?: string[];
};
export type RscCar = {
  id: number;
  plate: string;
  model: string;
  /** 관제 차량 상태(공정 진행 중·상품화 완료 …) */
  status: string;
  group: string;
  intakeAt: string | null;
  urgent: boolean;
  parts: RscPart[];
  /** 차량 정보(색상·코트·광·색 종류·국산/수입·연식) */
  info: RscInfo;
  /** 관제 오더의 추가 요청 항목(누락 등 태그가 붙은 것) */
  extras: { content: string; reason: string }[];
  /** 관제 오더 관리자 메모(반납일 등) */
  memo: string;
};
export type RscInfo = {
  colorName: string | null;
  colorCode: string | null;
  coat: number | null;
  gloss: "glossy" | "matte" | null;
  colorKind: "solid" | "metal" | null;
  /** 색 계열(관제 color_family: white·black·graphite·silver·other …, 2026-12-18 실제 응답 확인) */
  colorFamily?: string | null;
  /** 관제가 준 도장 정보 원래 값(색상 코드 표 rsc_raw 에 그대로 둠) */
  paintRaw?: Record<string, unknown>;
  origin: "dom" | "imp" | null;
  year: number | null;
  /** 차종 이름(관제 model, 예: "포터II"·"K5" — 세대·판매 기간 없음, 2026-12-20 실제 응답 확인). 우리 차종 글이 빌 때만 채운다 */
  model?: string | null;
};

/** 관제 차량 정보 → 우리 앱 차량 칸 값(모르는 값은 null) */
export function rscInfoOf(x: Record<string, unknown>): RscInfo {
  const coat = Number(String(x.coat_type ?? "").replace(/\D/g, ""));
  const gl = String(x.gloss_type ?? "").toLowerCase();
  const ct = String(x.color_type ?? "").toLowerCase();
  const ca = String(x.car_type ?? "");
  const y = Number(x.year);
  return {
    colorName: String(x.color ?? "").trim() || null,
    colorCode:
      String(x.color_code ?? "")
        .trim()
        .toUpperCase() || null,
    coat: coat >= 1 && coat <= 3 ? coat : null,
    gloss:
      gl === "glossy"
        ? "glossy"
        : gl === "matte" || gl === "matt"
          ? "matte"
          : null,
    colorKind:
      ct === "solid"
        ? "solid"
        : ct.includes("metal") || ct.includes("pearl")
          ? "metal"
          : null,
    colorFamily: String(x.color_family ?? "").trim().toLowerCase() || null,
    paintRaw: Object.fromEntries(["color", "color_code", "coat_type", "gloss_type", "color_type", "color_family"].filter((k) => x[k] !== undefined).map((k) => [k, x[k]])),
    origin: ca === "국산" ? "dom" : ca === "수입" ? "imp" : null,
    year: y >= 1980 && y <= 2100 ? y : null,
    model: String(x.model ?? "").trim() || null,
  };
}

type Obj = Record<string, unknown>;
const o = (v: unknown): Obj => (v && typeof v === "object" ? (v as Obj) : {});
const s = (v: unknown) => (v === null || v === undefined ? "" : String(v));

/** 관제 차량 상세 → 파츠 × 작업(꺼진 파츠는 뺌, 작업은 공정 차례대로) */
export function rscCarOf(v: unknown, group = "", words: WordAlias[] = DEFAULT_ALIASES.words): RscCar {
  const x = o(v);
  const parts = (Array.isArray(x.parts) ? x.parts : [])
    .map(o)
    .filter((p) => p.is_active !== false)
    .map((p) => ({
      name: rscPartName(s(o(p.part_type).name), words) || "파츠",
      location: s(o(p.location).name) || null,
      status: s(p.status),
      items: Array.isArray(p.order_item_ids) ? p.order_item_ids.map(s) : undefined,
      tasks: (Array.isArray(p.assigned_tasks) ? p.assigned_tasks : [])
        .map(o)
        .map((t) => {
          const st = s(t.status);
          return {
            name: rscTaskName(s(o(t.task_type).name), words) || "작업",
            order: Number(o(t.task_type).order_priority ?? 99),
            status: st,
            done: st === "완료" || !!t.completed_at,
            doing: st === "진행중" || st === "진행 중",
            who: s(t.claimed_by_display_name) || null,
            since: rscTime(t.started_at)?.toISOString() ?? null,
          };
        })
        .sort((a, b) => a.order - b.order),
    }));
  return {
    id: Number(x.id),
    plate: s(x.car_number),
    model: [s(x.brand), s(x.model)].filter(Boolean).join(" "),
    status: s(x.status),
    group: group || s(x.status_group),
    intakeAt: s(x.intake_at ?? x.created_at) || null,
    urgent: !!x.is_urgent,
    parts,
    info: rscInfoOf(x),
    extras: (Array.isArray(x.order_links) ? x.order_links : []).flatMap((l) =>
      (Array.isArray(o(l).order_items) ? (o(l).order_items as unknown[]) : [])
        .map(o)
        .filter((it) => Array.isArray(it.tags) && it.tags.length > 0)
        .map((it) => ({
          content: s(it.content).trim(),
          reason: (it.tags as unknown[])
            .map((g) => s(o(g).reason))
            .filter(Boolean)
            .join(" / "),
        }))
        .filter((it) => it.content),
    ),
    memo: (Array.isArray(x.order_links) ? x.order_links : [])
      .map((l) => s(o(l).manager_memo))
      .filter(Boolean)
      .join("\n"),
  };
}

/** 관제 시각: 'Z'가 없어도 UTC다(화면 09:23 = 값 00:23) */
export function rscTime(v: unknown): Date | null {
  const t = s(v).trim();
  if (!t) return null;
  const d = new Date(/[zZ]|[+-]\d\d:?\d\d$/.test(t) ? t : `${t}Z`);
  return Number.isFinite(d.getTime()) ? d : null;
}

export type RscDetailTask = { id: number; partId: number; partName: string; name: string; status: string; /** 관제 상세에서 읽은 작업(잡은 사람을 앎) */ claimKnown?: boolean; /** 지금 누가 잡았는지(관제 화면의 '작업 중' = 작업 시작 시각 있음) */ claimed?: boolean; /** 잡은 사람 이름(작업 시작 때 그 파츠 이동 기록을 남긴 사람) */ claimedBy?: string | null; /** 관제 작업 종류 번호(task_type.id) — 끝낼 때 다음 자리 묻기에 씀 */ taskTypeId?: number | null; /** 파츠가 지금 있는 자리 번호(location.id) */ partLocationId?: number | null; startedAt: Date | null; workStartedAt: Date | null; completedAt: Date | null; room: string | null };
export type RscTaskEvent = { id: number; taskId: number; task: string; event: string; worker: string | null; auto: boolean; at: Date };
export type RscMove = { id: number; partId: number; from: string | null; to: string | null; by: string | null; at: Date };
/** 관제 요청 항목(order_links[].order_items[])과 파츠가 맡은 요청 항목(parts[].order_item_ids), 대표 2026-12-06 확인 */
export type RscOrderItem = { id: string; content: string };
export type RscDetail = { id: number; plate: string; status: string; createdAt: Date | null; tasks: RscDetailTask[]; events: RscTaskEvent[]; moves: RscMove[]; orderItems?: RscOrderItem[]; partItems?: Record<number, string[]>; shapeWarn?: string[]; /** 차량 정보(도장 정보 포함) */ info?: RscInfo };

/**
 * 관제 차 상세 모양 검사(대표 2026-12-07 "예고 없이 업데이트될 때"). 꼭 있어야 할 칸이 없으면 이름을 돌려준다.
 * stop = 없으면 공정을 맞출 수 없는 칸(차 번호·파츠·작업·작업 이름·작업 번호) → 멈춤.
 * warn = 없어도 공정은 맞추지만 작업자·생긴 때를 모르는 칸(task_events·created_at) → 알림만
 */
export function rscDetailShape(v: unknown): { stop: string[]; warn: string[] } {
  const x = o(v);
  const stop: string[] = [];
  const warn: string[] = [];
  const add = (to: string[], k: string) => {
    if (!to.includes(k)) to.push(k);
  };
  if (x.id === undefined || x.id === null) add(stop, "id");
  if (!Array.isArray(x.parts)) add(stop, "parts");
  if (!Array.isArray(x.task_events)) add(warn, "task_events");
  if (!("created_at" in x)) add(warn, "created_at");
  for (const p of (Array.isArray(x.parts) ? x.parts : []).map(o)) {
    if (!s(o(p.part_type).name)) add(stop, "parts[].part_type.name");
    if (!Array.isArray(p.assigned_tasks)) {
      add(stop, "parts[].assigned_tasks");
      continue;
    }
    for (const t of p.assigned_tasks.map(o)) {
      if (!s(o(t.task_type).name)) add(stop, "assigned_tasks[].task_type.name");
      if (t.id === undefined || t.id === null) add(stop, "assigned_tasks[].id");
    }
  }
  return { stop, warn };
}

/** 관제 차량 상세 → 작업(시각)·작업 기록(누가 시작·완료)·이동 로그. 꺼진(출고된) 파츠도 넣는다 */
export function rscDetailOf(v: unknown, words: WordAlias[] = DEFAULT_ALIASES.words): RscDetail {
  const x = o(v);
  const tasks: RscDetailTask[] = [];
  for (const p of (Array.isArray(x.parts) ? x.parts : []).map(o))
    for (const t of (Array.isArray(p.assigned_tasks) ? p.assigned_tasks : []).map(o))
      tasks.push({
        id: Number(t.id),
        partId: Number(p.id),
        partName: rscPartName(s(o(p.part_type).name), words) || "파츠",
        name: rscTaskName(s(o(t.task_type).name), words) || "작업",
        status: s(t.status),
        taskTypeId: Number.isFinite(Number(o(t.task_type).id)) && o(t.task_type).id != null ? Number(o(t.task_type).id) : null,
        partLocationId: o(p.location).id != null && Number.isFinite(Number(o(p.location).id)) ? Number(o(p.location).id) : null,
        startedAt: rscTime(t.started_at),
        workStartedAt: rscTime(t.work_started_at),
        completedAt: rscTime(t.completed_at),
        room: s(o(t.workspace_location).name) || null,
      });
  const events: RscTaskEvent[] = (Array.isArray(x.task_events) ? x.task_events : []).map(o).flatMap((e) => {
    const at = rscTime(e.recorded_at);
    if (!at) return [];
    const by = s(e.recorded_by);
    return [{ id: Number(e.id), taskId: Number(e.assigned_task_id), task: rscTaskName(s(e.task_name), words), event: s(e.event_type), worker: s(e.effective_worker_display_name) || (by.startsWith("auto:") ? null : by || null), auto: by.startsWith("auto:"), at }];
  });
  const moves: RscMove[] = (Array.isArray(x.movement_events) ? x.movement_events : []).map(o).flatMap((m) => {
    const at = rscTime(m.recorded_at);
    if (!at) return [];
    return [{ id: Number(m.id), partId: Number(m.part_id), from: s(m.from_location_name) || null, to: s(m.to_location_name) || null, by: s(m.recorded_by) || null, at }];
  });
  const orderItems: RscOrderItem[] = (Array.isArray(x.order_links) ? x.order_links : [])
    .map(o)
    .flatMap((l) => (Array.isArray(l.order_items) ? l.order_items : []).map(o))
    .filter((i) => i.id !== undefined && i.id !== null)
    .map((i) => ({ id: s(i.id), content: s(i.content).trim() }));
  const partItems: Record<number, string[]> = {};
  for (const p of (Array.isArray(x.parts) ? x.parts : []).map(o)) if (Array.isArray(p.order_item_ids) && p.order_item_ids.length) partItems[Number(p.id)] = p.order_item_ids.map(s);
  // 관제 화면의 대기/작업 중(대표 2026-12-11, 운영 관제 응답 13대로 확인):
  // - status '진행중'은 '할 수 있게 됨'일 뿐이고, 앞 작업을 끝낼 때 다음 작업에 끝낸 사람 이름으로 'started' 기록이 저절로 붙는다(실제 시작 아님)
  // - 실제로 잡아 시작하면 work_started_at 이 찍히고, 같은 때 그 파츠 이동 기록(잡기)에 잡은 사람이 남는다
  // - claimed_by_* 칸은 늘 비어 있어 쓰지 않는다
  for (const t of tasks) {
    t.claimKnown = true;
    t.claimed = !!t.workStartedAt && !t.completedAt && t.status !== "완료";
    if (!t.claimed || !t.workStartedAt) continue;
    const ws = t.workStartedAt.getTime();
    const near = moves.filter((m) => m.partId === t.partId && m.by && Math.abs(m.at.getTime() - ws) <= CLAIM_MOVE_MS).sort((a, b) => Math.abs(a.at.getTime() - ws) - Math.abs(b.at.getTime() - ws));
    t.claimedBy = near[0]?.by ?? null;
  }
  return { id: Number(x.id), plate: s(x.car_number), status: s(x.status), createdAt: rscTime(x.created_at), tasks, events, moves, orderItems, partItems, info: rscInfoOf(x) };
}

/** 잡기 이동 기록과 작업 시작 시각의 차이 허용(운영에서 0.02초 안팎) */
const CLAIM_MOVE_MS = 5_000;

/** 체크 안 된 작업(남은 작업)만 남긴 파츠. 다 끝난 파츠는 뺀다 */
export function rscRemaining(c: RscCar) {
  return c.parts
    .map((p) => ({ ...p, tasks: p.tasks.filter((t) => !t.done) }))
    .filter((p) => p.tasks.length > 0);
}

/** 한 줄 글: "앞범퍼(샌딩룸#12-1) ▶샌딩 · 조색/도장 · 장착" — ▶ 는 지금 하는 작업 */
export function rscRemainText(p: RscPart, withLocation = true) {
  const tasks = p.tasks
    .map(
      (t) =>
        `${t.doing ? "▶" : ""}${t.name}${t.doing && t.who ? `(${t.who})` : ""}`,
    )
    .join(" · ");
  return `${p.name}${withLocation && p.location ? `(${p.location})` : ""} ${tasks}`;
}

export type RscDeps = {
  fetch?: typeof fetch;
  url: string;
  /** 바꾼 요청 경로(설정 › 테크베이 › 연결 '주소', 없는 것은 처음 값, 대표 2026-12-12) */
  paths?: Partial<Record<RscPathKey, string>>;
  /** 요청마다 결과 알림(주소 바뀜 알아채기). 시험 읽기·작업자 계정은 false */
  count?: boolean;
  vendorId: number;
  username: string;
  password: string;
  getToken: () => Promise<string | null>;
  putToken: (t: string | null) => Promise<void>;
  /**
   * 로그인 멈춤(대표 2026-12-07 계정 잠김 막기): 아이디·비밀번호가 틀렸다는 답을 한 번 받으면 자동 읽기는 다시 로그인하지 않는다.
   * blocked = 멈춘 까닭(없으면 null), failed = 틀렸다는 답을 받음, ok = 로그인 성공
   */
  gate?: { blocked: () => Promise<string | null>; failed: (msg: string) => Promise<void>; ok: () => Promise<void> };
  /** 관제 파츠 이름을 표준 이름으로 바꿀 낱말 표(설정 › 차 부위). 없으면 처음 값 */
  words?: WordAlias[];
};

/** 관제 '내 정보'에서 읽은 권한(edit = 작업 보드 고치기, 기기별) */
export type RscMe = { name: string; role: string; admin: boolean; edit: { pc: boolean; tablet: boolean; mobile: boolean } };

export function createRsc(deps: RscDeps) {
  const doFetch = deps.fetch ?? globalThis.fetch;
  const P = pathsOf<RscPathKey>("rsc", deps.paths);
  const at = (k: RscPathKey, vars: Record<string, string | number> = {}) => fillPath(P[k], vars);
  const origin = (() => {
    try {
      return new URL(deps.url).origin;
    } catch {
      return RSC_DEFAULT_URL;
    }
  })();

  async function raw(
    method: string,
    path: string,
    token: string | null,
    body?: unknown,
  ) {
    const headers: Record<string, string> = { Accept: "application/json" };
    if (body) headers["Content-Type"] = "application/json";
    if (token) headers.Authorization = `Bearer ${token}`;
    let res: Response;
    try {
      res = await doFetch(origin + path, {
        method,
        headers,
        body: body ? JSON.stringify(body) : undefined,
        signal: AbortSignal.timeout(15000),
      });
    } catch {
      if (deps.count !== false) noteCall("rsc", { net: true });
      throw new RscError(
        "관제시스템에 연결하지 못했습니다(인터넷 연결 또는 관제 서버 확인)",
      );
    }
    if (deps.count !== false) noteCall("rsc", { status: res.status, key: res.status === 404 ? keyOfPath(P, path) : null });
    let data: unknown = null;
    try {
      data = await res.json();
    } catch {
      data = null;
    }
    return { res, data };
  }

  async function login() {
    if (!deps.username || !deps.password)
      throw new RscError(
        "관제 아이디·비밀번호가 설정에 없습니다(설정 › 테크베이 › 관제시스템)",
      );
    const stop = await deps.gate?.blocked();
    if (stop)
      throw new RscLoginBlocked(
        `관제 로그인을 멈춰 두었습니다(${stop}). 설정 › 테크베이 › 관제시스템에서 비밀번호를 다시 저장하거나 '연결 시험'을 누르세요`,
      );
    const { res, data } = await raw("POST", at("login"), null, {
      username: deps.username,
      password: deps.password,
    });
    const token = s(o(data).token);
    if (!res.ok || !token) {
      const d = o(data).detail;
      const msg = `관제 로그인 실패${typeof d === "string" ? `: ${d}` : ""}(아이디·비밀번호 확인)`;
      // 아이디·비밀번호가 틀렸다는 답(400·401·403)이면 자동 로그인을 멈춘다. 서버 오류(5xx)·연결 실패는 멈추지 않는다
      if ([400, 401, 403].includes(res.status)) await deps.gate?.failed(msg);
      // 답은 왔는데 토큰 칸이 없으면 로그인 방식이 바뀐 것
      else if (res.ok) throw new RscShapeError("관제 로그인 답의 모양이 바뀌었습니다(token 없음). 로그인 방식이 바뀌었을 수 있습니다");
      throw new RscError(msg);
    }
    await deps.putToken(token);
    await deps.gate?.ok();
    return token;
  }

  /** 읽기(GET). 토큰이 없거나 만료(401)면 한 번만 다시 로그인 */
  async function get(path: string) {
    let token = (await deps.getToken()) ?? (await login());
    let r = await raw("GET", path, token);
    if (r.res.status === 401 || r.res.status === 403) {
      token = await login();
      r = await raw("GET", path, token);
    }
    if (!r.res.ok)
      throw new RscError(`관제시스템이 읽기를 거절했습니다(${r.res.status})`);
    return r.data;
  }

  const q = (extra: Record<string, string | number>) =>
    new URLSearchParams({
      vendor_id: String(deps.vendorId),
      ...Object.fromEntries(
        Object.entries(extra).map(([k, v]) => [k, String(v)]),
      ),
    }).toString();

  /** 상태 묶음(in_progress 공정 진행 중, awaiting_completion 상품화 완료)의 차 목록(목록 한 줄씩) */
  async function list(group: string) {
    const out: Obj[] = [];
    let cursor = 0;
    for (let page = 0; page < 6; page++) {
      const d = o(
        await get(
          `${at("search")}?${q({ cursor, limit: 50, status_group: group })}`,
        ),
      );
      const items = Array.isArray(d.items) ? d.items : [];
      for (const it of items) {
        const v = o(o(it).vehicle);
        if (v.id !== undefined && (!v.status_group || v.status_group === group))
          out.push(v);
      }
      if (
        d.next_cursor === null ||
        d.next_cursor === undefined ||
        items.length < 50
      )
        break;
      cursor = Number(d.next_cursor);
    }
    return out;
  }

  /** 공정 진행 중(차마다 상세를 읽어 파츠 × 작업까지)과 상품화 완료(목록의 상태만) 차 */
  async function shopCars(): Promise<RscCar[]> {
    const cars: RscCar[] = [];
    for (const v of await list("in_progress"))
      cars.push(
        rscCarOf(
          await get(
            `${at("vehicle", { id: Number(v.id) })}?${q({ include_inactive: "true" })}`,
          ),
          "in_progress",
          deps.words,
        ),
      );
    for (const v of await list("awaiting_completion"))
      cars.push(rscCarOf(v, "awaiting_completion", deps.words));
    return cars;
  }

  /** 이 번호판들 중 관제에서 공정 진행 중인 차만 상세까지(입고완료 뒤 차량 정보 채우기) */
  async function findCars(plates: string[]): Promise<RscCar[]> {
    const want = new Set(plates.map((p) => p.replace(/\s/g, "")));
    const out: RscCar[] = [];
    for (const v of await list("in_progress")) {
      if (!want.has(s(v.car_number).replace(/\s/g, ""))) continue;
      out.push(
        rscCarOf(
          await get(
            `${at("vehicle", { id: Number(v.id) })}?${q({ include_inactive: "true" })}`,
          ),
          "in_progress",
          deps.words,
        ),
      );
    }
    return out;
  }

  /** 모든 상태의 차 목록(번호판·id만, 최근 것부터 최대 300대). 관제 따라 공정 진행(대표 2026-12-05) */
  async function allCars(): Promise<{ id: number; plate: string }[]> {
    const out: { id: number; plate: string }[] = [];
    let cursor = 0;
    for (let page = 0; page < 6; page++) {
      const d = o(await get(`${at("search")}?${q({ cursor, limit: 50 })}`));
      // 모양 검사(대표 2026-12-07): 목록 칸이 없거나 차 줄에 번호·번호판이 없으면 멈춘다
      if (!Array.isArray(d.items)) throw new RscShapeError("관제 차 목록 모양이 바뀌었습니다(items 없음)");
      const v0 = d.items.length ? o(o(d.items[0]).vehicle) : null;
      if (v0 && (v0.id === undefined || !("car_number" in v0))) throw new RscShapeError("관제 차 목록 모양이 바뀌었습니다(vehicle.id·car_number 없음)");
      const items = d.items;
      for (const it of items) {
        const v = o(o(it).vehicle);
        if (v.id !== undefined) out.push({ id: Number(v.id), plate: s(v.car_number) });
      }
      if (d.next_cursor === null || d.next_cursor === undefined || items.length < 50) break;
      cursor = Number(d.next_cursor);
    }
    return out;
  }

  /** 차 한 대 상세(작업 시각·작업 기록·이동 로그까지) */
  async function detail(id: number): Promise<RscDetail> {
    const v = await get(`${at("vehicle", { id })}?${q({ include_inactive: "true" })}`);
    const sh = rscDetailShape(v);
    if (sh.stop.length) throw new RscShapeError(`관제 차 상세 모양이 바뀌었습니다(${sh.stop.join(", ")} 없음)`);
    const d = rscDetailOf(v, deps.words);
    return sh.warn.length ? { ...d, shapeWarn: sh.warn } : d;
  }

  // ── 보내기(대표 2026-12-10 결정: 작업장 태블릿에서 시작(장소)·끝·대기만, 작업자 본인 관제 계정으로) ──
  // 관제 화면 코드에서 읽은 요청 그대로(2026-12-11): 몸통 칸 이름은 snake_case, 주소 뒤에 vendor_id.
  //   시작(잡기) POST /api/movements {part_ids, to_location_id, move_status:'이동완료', claim:true}
  //   끝 GET /api/parts/{파츠}/next-locations?completing_task_type_id= → default_location_id, PATCH /api/parts/{파츠}/tasks/{작업} {status:'완료', to_location_id}
  //   대기(잡기 풀기) POST /api/parts/{파츠}/unclaim {}
  async function send(method: string, path: string, body: unknown) {
    const url = `${path}${path.includes("?") ? "&" : "?"}${q({})}`;
    let token = (await deps.getToken()) ?? (await login());
    let r = await raw(method, url, token, body);
    if (r.res.status === 401) {
      token = await login();
      r = await raw(method, url, token, body);
    }
    if (!r.res.ok) {
      const d = o(r.data);
      const why = typeof d.detail === "string" ? d.detail : typeof d.message === "string" ? d.message : "";
      throw new RscError(`관제가 거절했습니다(${r.res.status}${why ? `: ${why}` : ""})`);
    }
    return r.data;
  }
  /** 관제 자리(위치) 목록 */
  async function locations(): Promise<{ id: number; name: string }[]> {
    const d = await send("GET", at("locations"), undefined);
    const rows = Array.isArray(d) ? d : Array.isArray(o(d).items) ? (o(d).items as unknown[]) : Array.isArray(o(d).results) ? (o(d).results as unknown[]) : [];
    return rows.map(o).filter((x) => x.id != null && s(x.name)).map((x) => ({ id: Number(x.id), name: s(x.name) }));
  }
  async function claim(partId: number, locationId: number) {
    await send("POST", at("movements"), { part_ids: [partId], to_location_id: locationId, move_status: "이동완료", claim: true });
  }
  /**
   * 끝. workerId = 관제 작업자 번호: 남이 잡은 파츠를 대신 끝낼 때 관제 화면의 '완료'처럼 잡지 않고 그 작업자 이름으로 끝낸다
   * (관제 화면 코드 2026-12-14: PATCH {status:'완료', to_location_id, worker_id}, 남이 잡은 파츠면 작업자 칸 처음 값 = 잡은 사람)
   */
  async function finish(partId: number, taskId: number, taskTypeId: number | null, fallbackLoc: number | null, workerId?: number | null) {
    let loc = fallbackLoc;
    if (taskTypeId != null) {
      const n = o(await send("GET", `${at("nextLoc", { id: partId })}?completing_task_type_id=${taskTypeId}`, undefined));
      const c0 = Array.isArray(n.candidates) ? o(n.candidates[0]) : {};
      const def = n.default_location_id ?? c0.id ?? c0.location_id;
      if (def != null && Number.isFinite(Number(def))) loc = Number(def);
    }
    await send("PATCH", at("task", { id: partId, task: taskId }), { status: "완료", ...(loc != null ? { to_location_id: loc } : {}), ...(workerId != null ? { worker_id: workerId } : {}) });
    return loc;
  }
  async function unclaim(partId: number) {
    await send("POST", at("unclaim", { id: partId }), {});
  }
  /**
   * 완료 취소(대표 2026-12-14 "길게 눌러 취소"): 관제 작업 보드의 '완료 취소'와 같은 요청(2026-12-14 관제 화면 코드에서 읽음).
   * PATCH /api/parts/{파츠}/tasks/{작업} {edit_action:'cancel_complete'} → 그 작업이 '진행 중'으로. 관리 권한(workBoard can_edit) 있는 계정만 받아 줌
   */
  async function cancelComplete(partId: number, taskId: number) {
    await send("PATCH", at("task", { id: partId, task: taskId }), { edit_action: "cancel_complete" });
  }

  /** 시작 취소(대표 2026-12-14 "길게 눌러 취소는 관리자 계정으로"): 같은 요청의 edit_action:'cancel_start' → 그 작업이 '대기 중'으로(관제 화면 코드에서 읽음). 관리 권한 계정만 */
  async function cancelStart(partId: number, taskId: number) {
    await send("PATCH", at("task", { id: partId, task: taskId }), { edit_action: "cancel_start" });
  }

  /** 관제 작업 보드 한 번(관제 화면이 10초마다 읽는 것과 같은 주소). 모양은 읽는 쪽(fast-sync-rules kanbanPrints)이 본다 */
  async function kanban(): Promise<unknown> {
    return get(at("kanban"));
  }

  /**
   * 이 계정의 관제 권한(대표 2026-12-14 "정확도·신뢰도 검증"): 관제 '내 정보' 응답의 role·access_matrix(2026-12-14 실제 응답으로 확인).
   * 작업 보드 can_edit = 관제 작업 보드의 '완료 취소'·'작업 시작 취소'·'시간 수정'·'작업자 변경'을 할 수 있음. 읽기만
   */
  async function me(): Promise<RscMe> {
    const d = o(await get(at("me")));
    const wb = o(o(d.access_matrix).workBoard);
    const edit = (k: string) => o(wb[k]).can_edit === true;
    if (!("access_matrix" in d)) throw new RscShapeError("관제 '내 정보' 답에 권한표(access_matrix)가 없습니다. 관제가 바뀌었을 수 있습니다");
    return { name: s(d.display_name) || s(d.username), role: s(d.role), admin: d.is_admin === true, edit: { pc: edit("pc"), tablet: edit("tablet"), mobile: edit("mobile") } };
  }

  /**
   * 작업자 변경(대표 2026-12-14 "이어서 하기는 회사 계정으로 작업자 변경"): 관제 작업 보드의 '작업자 변경'과 같은 요청(관제 화면 코드 2026-12-14).
   * PATCH /api/parts/{파츠}/tasks/{작업} {edit_action:'reassign_worker', edit_worker_id}. 시작 시각은 그대로. 관리 권한 계정만
   */
  async function reassign(partId: number, taskId: number, workerId: number) {
    await send("PATCH", at("task", { id: partId, task: taskId }), { edit_action: "reassign_worker", edit_worker_id: workerId });
  }
  /** 이 계정의 관제 작업자 번호(관제 화면 코드 2026-12-14: GET /api/users/workers → {me:{id, display_name}, departments:[{team, workers}]}). 읽기만 */
  async function myWorkerId(): Promise<number | null> {
    const id = o(o(await get(at("workers"))).me).id;
    return id != null && Number.isFinite(Number(id)) ? Number(id) : null;
  }

  return { login, shopCars, findCars, allCars, detail, locations, claim, finish, unclaim, cancelComplete, cancelStart, reassign, kanban, me, myWorkerId };
}
