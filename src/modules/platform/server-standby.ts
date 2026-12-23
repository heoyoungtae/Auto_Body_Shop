// 사무실 대기 서버(대표 2026-12-21): 집 미니 PC 가 고장·정전·화재로 멈춰도 사무실 PC(Hyper-V 가상 PC)가 이어받을 수 있게,
// 데이터베이스는 실시간 복제하고, 사진·첨부 파일·서버 설정은 바뀌면 몇 초 안에 보낸다(놓친 것은 5분 점검이 채움, 대표 2026-12-21 '진행'). 이 파일은 설정 › 서버 › 대기 서버 칸의 자료다.
//  - '집 서버 준비' 단추 → 미니 PC(agent.sh)가 standby-primary.sh prepare 를 돌린다(Tailscale·복제 계정·복제 슬롯·보낼 열쇠)
//  - 미니 PC 가 1분마다 알려 오는 대기 서버 상태(standby)와, 데이터베이스가 직접 아는 복제 상태(pg_stat_replication)를 함께 보인다
//  - 잘 되다가 30분 넘게 끊기면 대표에게 한 번 알린다(다시 이어지면 다음 끊김에 또 알림)
//  - 2단계(대표 2026-12-22): 전환은 사무실 대기 서버 화면(standby 주소) 한 곳에서만 한다. 이 화면에는 그 링크·끊김 판단 설정·standby 주소 터널 토큰.
//    사무실이 앱을 맡으면 사무실 서버가 이 표(owner)에 적는다 → 그동안 새 버전 올리기·되돌리기·접속 방식 바꾸기를 막는다
import { eq, sql } from "drizzle-orm";
import type { Db } from "@/db/client";
import { appConfig } from "@/db/schema";
import type { Role } from "@/modules/auth/roles";
import { writeAudit } from "./audit";
import { UserError } from "./errors";
import { notifyRole } from "./notify";
import { decrypt, encrypt } from "@/modules/auth/crypto";
import { checkPassword } from "./server-vault";

const KEY = "server_standby";
type Actor = { id: string; roles: readonly Role[] };
export const STANDBY_SLOT = "abs_standby";
/** 넘겨주기를 기다리는 한도 */
export const STANDBY_WAIT = 15 * 60_000;
/** 이만큼 끊겨 있으면 대표에게 알림 */
export const STANDBY_ALERT_AFTER = 30 * 60_000;
/** 사진·첨부 파일 5분 점검이 이만큼 끝나지 않으면 '밀림'(노랑) */
export const FILES_LATE = 10 * 60_000;

export type StandbyDb = "none" | "starting" | "connecting" | "streaming" | "stopped" | "primary" | "";
/** 전환 진행(대기 서버 화면의 단추). dir: office = 대기 서버로, home = 본래 서버로 */
export type StandbySwitch = { dir: "office" | "home"; at: string; end: string; running: boolean; ok: boolean; message: string };
/** 대기 서버가 본 본래 서버 상태(5초마다). state: ok 정상 · down 끊김 · broken 고장 · checking 확인 중 · unknown 모름 */
export type StandbyLive = { state: "ok" | "down" | "broken" | "checking" | "unknown"; since: string };
export type StandbyVm = {
  db: StandbyDb;
  host: string;
  disk: string;
  memory: string;
  version: string;
  uptime: string;
  files: string;
  owner: "" | "office"; // 사무실이 앱을 맡았으면 office
  app: string; // 미리 만들어 둔 앱 이미지 버전
  appReady: boolean; // 집과 같은 버전이 준비됨
  appPrev: boolean; // 새 버전을 만드는 중이지만 바로 앞 버전으로 열 수 있음
  building: boolean; // 앱 이미지를 만드는 중
  otunnel: "none" | "off" | "on"; // standby 주소 터널: 토큰 없음 · 안 붙음 · 붙음
  blips7: number; // 지난 7일 짧은 끊김(5분 안에 저절로 돌아온 끊김·고장)
  switch: StandbySwitch | null; // 마지막 전환
  live: StandbyLive | null;
};
export type StandbySync = { at: string; ok: boolean; message: string; ip: string; filesAt: string; standby: StandbyVm | null };
export type StandbyAgent = {
  ready: boolean; // 집 서버 준비 끝(복제 계정·슬롯·열쇠)
  ts: { installed: boolean; state: string; loginUrl: string; ip: string }; // 집 미니 PC 의 Tailscale
  pubKey: string; // 대기 서버에 넣을 집 서버 열쇠(공개 열쇠)
  sync: StandbySync | null; // 마지막 보내기 결과(5분 점검)
  watch: StandbyWatch | null; // 바로 보내기(새 파일·서버 설정이 바뀌면 몇 초 안에). 안 돌면 null
  progress: StandbyProgress | null; // 사진·첨부 파일 통째 복사 중이면 진행률
};
export type StandbyWatch = { at: string; sentAt: string; sent: number; lastN?: number; pending: number; err: string };
export type StandbyProgress = { pct: number; total: number };
export type StandbyRequest = { at: string; by: string | null; taken: string | null };
export type StandbyResult = { at: string; ok: boolean; login: boolean; message: string };
/** 넘겨받은 뒤 사무실 서버가 적는다(standby.sh takeover). how: home = 앱 단추로 넘김, console = 집이 죽어 대기 서버 화면에서 */
export type StandbyOwner = { who: "office" | "home"; at: string; how?: string };
type Data = {
  req?: StandbyRequest | null;
  result?: StandbyResult | null;
  agent?: (StandbyAgent & { at: string }) | null;
  downSince?: string | null;
  alerted?: boolean;
  everOk?: boolean;
  owner?: StandbyOwner | null;
  probeSec?: number; // 확인 간격(초): 대기 서버가 본래 서버에 이만큼마다 묻는다(복제본에서 읽음)
  downSec?: number; // 끊김 판단(초): 이만큼 넘게 안 되면 끊김·고장으로 보고 확인 창·휴대폰 알림
  managerSwitch?: boolean; // 공장장 전환: 대표가 30분 안에 전환하지 않으면 공장장도 전환할 수 있음(처음 끔)
  tunnelPending?: { enc: string; at: string; by: string; last4: string } | null; // 대표가 넣은 standby 주소 터널 토큰(서버가 가져갈 때까지, 30분)
  tunnelResult?: { at: string; ok: boolean; message: string; last4: string } | null;
};
/** 끊김 알아채기 처음 값·범위(초, 대표 2026-12-22): 5초마다 묻고 10초 넘게 안 되면 끊김. 잠깐 끊김이 잦으면 끊김 판단을 늘린다 */
export const PROBE_SEC_DEFAULT = 5;
export const DOWN_SEC_DEFAULT = 10;
export const PROBE_SEC_RANGE = [2, 60] as const;
export const DOWN_SEC_RANGE = [5, 600] as const;
/** 공장장 전환: 끊긴 뒤 이만큼 대표가 전환하지 않았을 때(대기 서버 화면이 따름) */
export const MANAGER_AFTER_MIN = 30;

/** 데이터베이스가 아는 복제 상태. 모르면(시험 DB 등) null */
export type Replication = { connected: boolean; state: string; lagSec: number; behindBytes: number; slot: { active: boolean; walStatus: string; keptBytes: number } | null };

async function load(db: Db): Promise<Data> {
  const [c] = await db.select().from(appConfig).where(eq(appConfig.key, KEY));
  return (c?.data ?? {}) as Data;
}
async function save(db: Db, data: Data, by: string | null = null) {
  await db
    .insert(appConfig)
    .values({ key: KEY, data, updatedBy: by, updatedAt: new Date() })
    .onConflictDoUpdate({ target: appConfig.key, set: { data, updatedBy: by, updatedAt: new Date() } });
}

const s = (x: unknown, n = 200) => String(x ?? "").replace(/[\u0000-\u001f]/g, " ").slice(0, n);
const b = (x: unknown) => x === true;
const iso = (x: unknown) => (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/.test(String(x ?? "")) ? String(x) : "");
const n = (x: unknown, max: number) => (Number.isFinite(Number(x)) ? Math.min(max, Math.max(0, Math.round(Number(x)))) : 0);
const DB_STATES: StandbyDb[] = ["none", "starting", "connecting", "streaming", "stopped", "primary"];

/** 미니 PC 가 알려 온 대기 서버 상태를 모양대로만 읽는다(주소·열쇠는 정해진 꼴만) */
export function cleanStandby(x: unknown): StandbyAgent | null {
  if (!x || typeof x !== "object" || Array.isArray(x)) return null;
  const o = x as Record<string, unknown>;
  if (typeof o.ready !== "boolean") return null;
  const t = (o.ts ?? {}) as Record<string, unknown>;
  const url = s(t.loginUrl, 200);
  const ip = s(t.ip, 40);
  const pub = s(o.pubKey, 200).trim();
  let sync: StandbySync | null = null;
  if (o.sync && typeof o.sync === "object") {
    const y = o.sync as Record<string, unknown>;
    const v = y.standby && typeof y.standby === "object" ? (y.standby as Record<string, unknown>) : null;
    sync = {
      at: iso(y.at),
      ok: b(y.ok),
      message: s(y.message, 400),
      ip: /^100\.[0-9.]{3,11}$/.test(String(y.ip ?? "")) ? String(y.ip) : "",
      filesAt: iso(y.filesAt),
      standby: v
        ? {
            db: DB_STATES.includes(v.db as StandbyDb) ? (v.db as StandbyDb) : "",
            host: s(v.host, 60),
            disk: s(v.disk, 60),
            memory: s(v.memory, 60),
            version: /^[0-9a-f]{7}$/.test(String(v.version ?? "")) ? String(v.version) : "",
            uptime: s(v.uptime, 60),
            files: s(v.files, 20),
            owner: v.owner === "office" ? "office" : "",
            app: /^[0-9a-f]{7}$/.test(String(v.app ?? "")) ? String(v.app) : "",
            appReady: b(v.appReady),
            appPrev: b(v.appPrev),
            building: b(v.building),
            otunnel: v.otunnel === "on" || v.otunnel === "off" ? v.otunnel : "none",
            blips7: n(v.blips7, 10000),
            switch:
              v.switch && typeof v.switch === "object"
                ? (({ dir, at, end, running, ok, message }: Record<string, unknown>) => ({ dir: dir === "home" ? ("home" as const) : ("office" as const), at: iso(at), end: iso(end), running: b(running), ok: b(ok), message: s(message, 400) }))(v.switch as Record<string, unknown>)
                : null,
            live:
              v.live && typeof v.live === "object"
                ? (({ state, since }: Record<string, unknown>) => ({ state: (["ok", "down", "broken", "checking"].includes(String(state)) ? state : "unknown") as StandbyLive["state"], since: iso(since) }))(v.live as Record<string, unknown>)
                : null,
          }
        : null,
    };
  }
  return {
    ready: o.ready,
    ts: {
      installed: b(t.installed),
      state: /^[A-Za-z]{0,20}$/.test(String(t.state ?? "")) ? String(t.state ?? "") : "",
      loginUrl: /^https:\/\/login\.tailscale\.com\/[A-Za-z0-9/._-]+$/.test(url) ? url : "",
      ip: /^100\.[0-9.]{3,11}$/.test(ip) ? ip : "",
    },
    pubKey: /^ssh-ed25519 [A-Za-z0-9+/=]{60,100} abs-server-to-standby$/.test(pub) ? pub : "",
    sync,
    watch:
      o.watch && typeof o.watch === "object"
        ? (({ at, sentAt, sent, lastN, pending, err }: Record<string, unknown>) => ({ at: iso(at), sentAt: iso(sentAt), sent: n(sent, 1e9), ...(typeof lastN === "number" ? { lastN: n(lastN, 1e9) } : {}), pending: n(pending, 1e9), err: s(err, 120) }))(o.watch as Record<string, unknown>)
        : null,
    progress:
      o.progress && typeof o.progress === "object"
        ? (({ pct, total }: Record<string, unknown>) => ({ pct: n(pct, 100), total: n(total, 1e15) }))(o.progress as Record<string, unknown>)
        : null,
  };
}

/** 대기 서버 설치 명령(가상 PC 에 그대로 붙여 넣음) */
export function installCommand(pubKey: string) {
  return `bash <(wget -qO- https://raw.githubusercontent.com/heoyoungtae/Auto_Body_Shop/claude/project-thread-asspnw/deploy/standby/standby.sh) '${pubKey}'`;
}

/** 데이터베이스가 직접 아는 복제 상태(집 데이터베이스 = 이 앱의 데이터베이스) */
export async function replicationNow(db: Db): Promise<Replication | null> {
  const rows = (r: unknown): Record<string, unknown>[] => (Array.isArray(r) ? r : ((r as { rows?: Record<string, unknown>[] })?.rows ?? []));
  try {
    const rep = rows(
      await db.execute(sql`select state, coalesce(extract(epoch from replay_lag), 0)::float8 as lag, coalesce(pg_wal_lsn_diff(pg_current_wal_lsn(), replay_lsn), 0)::float8 as behind
        from pg_stat_replication where application_name = ${STANDBY_SLOT} limit 1`),
    )[0];
    const sl = rows(
      await db.execute(sql`select active, coalesce(wal_status, '') as wal_status, coalesce(pg_wal_lsn_diff(pg_current_wal_lsn(), restart_lsn), 0)::float8 as kept
        from pg_replication_slots where slot_name = ${STANDBY_SLOT} limit 1`),
    )[0];
    return {
      connected: !!rep,
      state: rep ? String(rep.state ?? "") : "",
      lagSec: rep ? Math.max(0, Number(rep.lag) || 0) : -1,
      behindBytes: rep ? Math.max(0, Number(rep.behind) || 0) : -1,
      slot: sl ? { active: sl.active === true || sl.active === "t", walStatus: String(sl.wal_status ?? ""), keptBytes: Math.max(0, Number(sl.kept) || 0) } : null,
    };
  } catch {
    return null; // 시험용 DB(PGlite) 등 복제를 모르는 곳
  }
}

export type StandbyHealth = "off" | "setup" | "ok" | "warn" | "down";
/** 한눈 상태: off = 아직 준비 안 함, setup = 설치·첫 복사 중, ok = 정상, warn = 사진 늦음 등, down = 끊김 */
export function standbyHealth(d: Pick<Data, "agent" | "everOk">, rep: Replication | null, now: number): { health: StandbyHealth; text: string } {
  const a = d.agent;
  if (!a || !a.ready) return { health: "off", text: "아직 준비하지 않았습니다" };
  const streaming = rep?.connected && rep.state === "streaming";
  const filesAge = a.sync?.filesAt ? now - Date.parse(a.sync.filesAt) : Infinity;
  if (streaming && filesAge <= FILES_LATE) return { health: "ok", text: rep!.lagSec > 60 ? `정상 · 데이터베이스 ${Math.round(rep!.lagSec)}초 늦음` : "정상 · 데이터베이스 실시간" };
  if (streaming && a.sync?.filesAt) return { health: "warn", text: "데이터베이스는 실시간, 사진·첨부 파일이 10분 넘게 밀림" };
  if (streaming) return { health: "warn", text: `데이터베이스는 실시간, 사진·첨부 파일 첫 복사 중${a.progress ? ` ${a.progress.pct}%` : ""}` };
  if (!d.everOk) return { health: "setup", text: a.sync?.message ? `설치 중 · ${a.sync.message}` : "사무실 가상 PC 설치를 기다리는 중" };
  return { health: "down", text: a.sync && !a.sync.ok ? `끊김 · ${a.sync.message}` : "끊김 · 데이터베이스 복제가 멈춤" };
}

/** standby 주소(대기 서버 화면, 사무실 전용 터널): 앱 주소의 첫 마디를 standby 로. app.jmotors.co.kr → standby.jmotors.co.kr */
export function standbyHost(siteHost: string) {
  const h = siteHost.trim().toLowerCase();
  if (!/^[a-z0-9-]+(\.[a-z0-9-]+){2,}$/.test(h)) return "";
  return `standby.${h.slice(h.indexOf(".") + 1)}`;
}

/** 지금 사무실 대기 서버가 앱을 맡고 있는가(사무실 서버가 적음) */
export async function standbyIsOwner(db: Db) {
  return (await load(db)).owner?.who === "office";
}

export async function standbyView(db: Db, now = Date.now()) {
  const d = await load(db);
  const rep = await replicationNow(db);
  const req = d.req ?? null;
  const waiting = !!req && !req.taken && now - Date.parse(req.at) < STANDBY_WAIT;
  const running = !!req?.taken && (!d.result || Date.parse(d.result.at) < Date.parse(req.taken)) && now - Date.parse(req.taken) < STANDBY_WAIT;
  const agent = d.agent ?? null;
  return {
    agent,
    rep,
    req,
    waiting,
    running,
    result: d.result ?? null,
    ...standbyHealth(d, rep, now),
    command: agent?.pubKey ? installCommand(agent.pubKey) : "",
    owner: d.owner?.who === "office" ? d.owner : null,
    probeSec: d.probeSec ?? PROBE_SEC_DEFAULT,
    downSec: d.downSec ?? DOWN_SEC_DEFAULT,
    managerSwitch: d.managerSwitch === true,
    tunnelPending: d.tunnelPending ? { at: d.tunnelPending.at, last4: d.tunnelPending.last4 } : null,
    tunnelResult: d.tunnelResult ?? null,
  };
}

const ownerOnly = (actor: Actor, what: string) => {
  if (!actor.roles.includes("owner")) throw new UserError(`${what}는 대표만 바꿉니다`);
};

/** 대표만. 끊김 알아채기: 확인 간격·끊김 판단(초). 대기 서버가 1분 안에 복제본에서 읽는다 */
export async function setStandbyDetect(db: Db, actor: Actor, input: { probeSec: number; downSec: number }) {
  ownerOnly(actor, "끊김 판단");
  const p = Math.round(Number(input.probeSec));
  const w = Math.round(Number(input.downSec));
  if (!Number.isFinite(p) || p < PROBE_SEC_RANGE[0] || p > PROBE_SEC_RANGE[1]) throw new UserError(`확인 간격은 ${PROBE_SEC_RANGE[0]}~${PROBE_SEC_RANGE[1]}초 사이로 넣어 주세요`);
  if (!Number.isFinite(w) || w < DOWN_SEC_RANGE[0] || w > DOWN_SEC_RANGE[1]) throw new UserError(`끊김 판단은 ${DOWN_SEC_RANGE[0]}~${DOWN_SEC_RANGE[1]}초 사이로 넣어 주세요`);
  if (w < p * 2) throw new UserError("끊김 판단은 확인 간격의 두 배 이상이어야 합니다(한 번 놓친 것으로 끊김이라 하지 않게)");
  const d = await load(db);
  await save(db, { ...d, probeSec: p, downSec: w }, actor.id);
  await writeAudit(db, { actorId: actor.id, action: "server.standby_detect", entityType: "app_config", entityId: KEY, before: { probeSec: d.probeSec ?? PROBE_SEC_DEFAULT, downSec: d.downSec ?? DOWN_SEC_DEFAULT }, after: { probeSec: p, downSec: w } });
  return { probeSec: p, downSec: w };
}

/** 대표만. 공장장 전환(처음 끔): 켜면 본래 서버가 30분 넘게 끊기고 대표가 전환하지 않았을 때 공장장도 대기 서버 화면에서 전환할 수 있다 */
export async function setStandbyManagerSwitch(db: Db, actor: Actor, on: boolean) {
  ownerOnly(actor, "공장장 전환");
  const d = await load(db);
  await save(db, { ...d, managerSwitch: on }, actor.id);
  await writeAudit(db, { actorId: actor.id, action: "server.standby_manager", entityType: "app_config", entityId: KEY, before: { managerSwitch: d.managerSwitch === true }, after: { managerSwitch: on } });
  return on;
}

/** 대표만. standby 주소 터널 토큰(클라우드플레어 화면에서 만든 사무실 전용 터널). 미니 PC 가 1분 안에 가져가 서버 설정에 적고 대기 서버로 보낸다 */
export async function submitStandbyTunnelToken(db: Db, actor: Actor, token: string, password: string, now = new Date()) {
  ownerOnly(actor, "standby 주소 터널 토큰");
  await checkPassword(db, actor, password, "server.standby_tunnel", KEY);
  // 클라우드플레어 화면은 'cloudflared service install eyJ…' 처럼 명령째 보여 준다: 토큰 부분만 고른다
  const t = (/eyJ[A-Za-z0-9+/=_-]{60,}/.exec(token.replace(/\s+/g, " "))?.[0] ?? "").trim();
  if (!t || t.length > 400) throw new UserError("토큰 모양이 아닙니다. 클라우드플레어 터널 화면의 설치 명령(eyJ… 로 시작하는 긴 글이 든 것)을 통째로 붙여 넣으세요");
  const d = await load(db);
  await save(db, { ...d, tunnelPending: { enc: encrypt(t, "sensitive"), at: now.toISOString(), by: actor.id, last4: t.slice(-4) }, tunnelResult: null }, actor.id);
  await writeAudit(db, { actorId: actor.id, action: "server.standby_tunnel", entityType: "app_config", entityId: KEY, after: { last4: t.slice(-4) } });
}

/** 대표만. '집 서버 준비': 데이터베이스를 멈추지 않으므로 영업 중에 눌러도 된다 */
export async function requestStandbyPrepare(db: Db, actor: Actor, now = new Date()) {
  if (!actor.roles.includes("owner")) throw new UserError("대기 서버 준비는 대표만 합니다");
  const d = await load(db);
  if (d.req && !d.req.taken && now.getTime() - Date.parse(d.req.at) < STANDBY_WAIT) throw new UserError("이미 요청했습니다. 서버가 받아 갈 때까지 기다려 주세요");
  const req: StandbyRequest = { at: now.toISOString(), by: actor.id, taken: null };
  await save(db, { ...d, req }, actor.id);
  await writeAudit(db, { actorId: actor.id, action: "server.standby_prepare", entityType: "app_config", entityId: KEY, after: req });
  return req;
}

/** 준비 요청이 넘겨주기를 기다리는가(agent 의 5초 짧은 확인에서도 씀) */
export async function standbyDue(db: Db, now = new Date()) {
  const d = await load(db);
  const due = (r: StandbyRequest | null | undefined) => !!r && !r.taken && now.getTime() - Date.parse(r.at) < STANDBY_WAIT;
  return due(d.req);
}

/** agent 보고 처리: 상태·준비 결과를 받고, 준비 요청이 있으면 standbyGo 를 준다. busy = 다른 서버 작업을 넘기는 차례 */
export async function standbyAgent(db: Db, body: { standby?: unknown; standbyResult?: unknown; standbyTunnelResult?: unknown }, busy: boolean, now = new Date()) {
  const d = await load(db);
  const next: Data = { ...d };
  let changed = false;
  const a = cleanStandby(body.standby);
  if (a) {
    next.agent = { ...a, at: now.toISOString() };
    changed = true;
  }
  if (body.standbyResult && typeof body.standbyResult === "object") {
    const o = body.standbyResult as Record<string, unknown>;
    const result: StandbyResult = { at: now.toISOString(), ok: o.ok === true, login: o.login === true, message: s(o.message, 300) };
    next.result = result;
    changed = true;
    await writeAudit(db, { actorId: null, action: result.ok ? "server.standby_ready" : "server.standby_failed", entityType: "app_config", entityId: KEY, after: result });
  }
  if (body.standbyTunnelResult && typeof body.standbyTunnelResult === "object") {
    const o = body.standbyTunnelResult as Record<string, unknown>;
    next.tunnelResult = { at: now.toISOString(), ok: o.ok === true, message: s(o.message, 200), last4: s(o.last4, 4) };
    next.tunnelPending = null;
    changed = true;
  }
  // 끊김 알림: 한 번이라도 정상이었던 뒤 30분 넘게 끊기면 한 번
  if (a && a.ready) {
    const rep = await replicationNow(db);
    const h = standbyHealth({ agent: next.agent, everOk: d.everOk }, rep, now.getTime()).health;
    if (h === "ok" || h === "warn") {
      if (!d.everOk || d.downSince || d.alerted) Object.assign(next, { everOk: true, downSince: null, alerted: false });
    } else if (h === "down") {
      const since = d.downSince ?? now.toISOString();
      if (!d.downSince) next.downSince = since;
      if (!d.alerted && now.getTime() - Date.parse(since) >= STANDBY_ALERT_AFTER) {
        next.alerted = true;
        await notifyRole(db, "owner", `사무실 대기 서버와 30분 넘게 이어지지 않습니다. ${standbyHealth({ agent: next.agent, everOk: true }, rep, now.getTime()).text}. 사무실 PC가 켜져 있는지 확인하세요`, `standby-down:${since}`, "/settings/server#standby");
      }
    }
  }
  let standbyGo = false;
  if (d.req && !d.req.taken && now.getTime() - Date.parse(d.req.at) < STANDBY_WAIT && !busy) {
    next.req = { ...d.req, taken: now.toISOString() };
    changed = standbyGo = true;
  }
  // 대표가 넣은 standby 주소 터널 토큰(이 PC 안에서만 오가는 응답). 30분 안에 가져가지 않으면 버린다
  let standbyTunnelNew: string | null = null;
  const tp = next.tunnelPending;
  if (tp && !body.standbyTunnelResult) {
    if (now.getTime() - Date.parse(tp.at) > 30 * 60_000) {
      next.tunnelPending = null;
      next.tunnelResult = { at: now.toISOString(), ok: false, message: "서버가 30분 안에 가져가지 않아 버렸습니다. 다시 넣어 주세요", last4: tp.last4 };
      changed = true;
    } else {
      try {
        standbyTunnelNew = decrypt(tp.enc);
      } catch {
        next.tunnelPending = null;
        changed = true;
      }
    }
  }
  if (changed || next.downSince !== d.downSince || next.alerted !== d.alerted || next.everOk !== d.everOk) await save(db, next);
  return { ...(standbyGo ? { standbyGo } : {}), ...(standbyTunnelNew ? { standbyTunnelNew } : {}) };
}
