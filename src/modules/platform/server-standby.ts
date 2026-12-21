// 사무실 대기 서버(대표 2026-12-21): 집 미니 PC 가 고장·정전·화재로 멈춰도 사무실 PC(Hyper-V 가상 PC)가 이어받을 수 있게,
// 데이터베이스는 실시간 복제하고, 사진·첨부 파일·서버 설정은 바뀌면 몇 초 안에 보낸다(놓친 것은 5분 점검이 채움, 대표 2026-12-21 '진행'). 이 파일은 설정 › 서버 › 대기 서버 칸의 자료다.
//  - '집 서버 준비' 단추 → 미니 PC(agent.sh)가 standby-primary.sh prepare 를 돌린다(Tailscale·복제 계정·복제 슬롯·보낼 열쇠)
//  - 미니 PC 가 1분마다 알려 오는 대기 서버 상태(standby)와, 데이터베이스가 직접 아는 복제 상태(pg_stat_replication)를 함께 보인다
//  - 잘 되다가 30분 넘게 끊기면 대표에게 한 번 알린다(다시 이어지면 다음 끊김에 또 알림)
import { eq, sql } from "drizzle-orm";
import type { Db } from "@/db/client";
import { appConfig } from "@/db/schema";
import type { Role } from "@/modules/auth/roles";
import { writeAudit } from "./audit";
import { UserError } from "./errors";
import { notifyRole } from "./notify";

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
export type StandbyVm = { db: StandbyDb; host: string; disk: string; memory: string; version: string; uptime: string; files: string };
export type StandbySync = { at: string; ok: boolean; message: string; ip: string; filesAt: string; standby: StandbyVm | null };
export type StandbyAgent = {
  ready: boolean; // 집 서버 준비 끝(복제 계정·슬롯·열쇠)
  ts: { installed: boolean; state: string; loginUrl: string; ip: string }; // 집 미니 PC 의 Tailscale
  pubKey: string; // 대기 서버에 넣을 집 서버 열쇠(공개 열쇠)
  sync: StandbySync | null; // 마지막 보내기 결과(5분 점검)
  watch: StandbyWatch | null; // 바로 보내기(새 파일·서버 설정이 바뀌면 몇 초 안에). 안 돌면 null
  progress: StandbyProgress | null; // 사진·첨부 파일 통째 복사 중이면 진행률
};
export type StandbyWatch = { at: string; sentAt: string; sent: number; pending: number; err: string };
export type StandbyProgress = { pct: number; total: number };
export type StandbyRequest = { at: string; by: string | null; taken: string | null };
export type StandbyResult = { at: string; ok: boolean; login: boolean; message: string };
type Data = { req?: StandbyRequest | null; result?: StandbyResult | null; agent?: (StandbyAgent & { at: string }) | null; downSince?: string | null; alerted?: boolean; everOk?: boolean };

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
        ? (({ at, sentAt, sent, pending, err }: Record<string, unknown>) => ({ at: iso(at), sentAt: iso(sentAt), sent: n(sent, 1e9), pending: n(pending, 1e9), err: s(err, 120) }))(o.watch as Record<string, unknown>)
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

export async function standbyView(db: Db, now = Date.now()) {
  const d = await load(db);
  const rep = await replicationNow(db);
  const req = d.req ?? null;
  const waiting = !!req && !req.taken && now - Date.parse(req.at) < STANDBY_WAIT;
  const running = !!req?.taken && (!d.result || Date.parse(d.result.at) < Date.parse(req.taken)) && now - Date.parse(req.taken) < STANDBY_WAIT;
  const agent = d.agent ?? null;
  return { agent, rep, req, waiting, running, result: d.result ?? null, ...standbyHealth(d, rep, now), command: agent?.pubKey ? installCommand(agent.pubKey) : "" };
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
  const r = (await load(db)).req;
  return !!r && !r.taken && now.getTime() - Date.parse(r.at) < STANDBY_WAIT;
}

/** agent 보고 처리: 상태·준비 결과를 받고, 준비 요청이 있으면 standbyGo 를 준다. busy = 다른 서버 작업을 넘기는 차례 */
export async function standbyAgent(db: Db, body: { standby?: unknown; standbyResult?: unknown }, busy: boolean, now = new Date()) {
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
  if (changed || next.downSince !== d.downSince || next.alerted !== d.alerted || next.everOk !== d.everOk) await save(db, next);
  return standbyGo ? { standbyGo } : {};
}
