// 사무실 대기 서버(대표 2026-12-21): 집 미니 PC 가 고장·정전·화재로 멈춰도 사무실 PC(Hyper-V 가상 PC)가 이어받을 수 있게,
// 데이터베이스는 실시간 복제하고, 사진·첨부 파일·서버 설정은 바뀌면 몇 초 안에 보낸다(놓친 것은 5분 점검이 채움, 대표 2026-12-21 '진행'). 이 파일은 설정 › 서버 › 대기 서버 칸의 자료다.
//  - '집 서버 준비' 단추 → 미니 PC(agent.sh)가 standby-primary.sh prepare 를 돌린다(Tailscale·복제 계정·복제 슬롯·보낼 열쇠)
//  - 미니 PC 가 1분마다 알려 오는 대기 서버 상태(standby)와, 데이터베이스가 직접 아는 복제 상태(pg_stat_replication)를 함께 보인다
//  - 잘 되다가 30분 넘게 끊기면 대표에게 한 번 알린다(다시 이어지면 다음 끊김에 또 알림)
//  - 2단계(대표 2026-12-21 '2단계 진행'): '사무실로 넘기기' 단추(집이 살아 있을 때, 잃는 것 없이). 집이 죽었을 때는 사무실 대기 서버 화면(8088)에서 넘겨받는다.
//    넘겨받으면 사무실 서버가 이 표(owner)에 적는다 → 그 뒤 이 화면은 사무실 앱이 보여 주며 '지금 주인: 사무실'을 띄운다
import { eq, sql } from "drizzle-orm";
import type { Db } from "@/db/client";
import { appConfig } from "@/db/schema";
import type { Role } from "@/modules/auth/roles";
import { writeAudit } from "./audit";
import { UserError } from "./errors";
import { notifyRole } from "./notify";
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
export type StandbyTakeover = { at: string; end: string; running: boolean; ok: boolean; how: string; message: string };
export type StandbyVm = {
  db: StandbyDb;
  host: string;
  disk: string;
  memory: string;
  version: string;
  uptime: string;
  files: string;
  owner: "" | "office"; // 넘겨받았으면 office
  app: string; // 미리 만들어 둔 앱 이미지 버전(넘겨받을 때 씀). 집 버전과 같아야 넘길 수 있다
  building: boolean; // 앱 이미지를 만드는 중
  takeover: StandbyTakeover | null; // 마지막 넘겨받기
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
export type StandbyWatch = { at: string; sentAt: string; sent: number; pending: number; err: string };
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
  handover?: StandbyRequest | null;
  handoverResult?: StandbyResult | null;
  owner?: StandbyOwner | null;
  downMin?: number; // 끊김 판단(분): 집이 이만큼 응답 없으면 앱 주소를 대기 서버 안내 화면으로(사무실 서버가 읽음)
};
/** 끊김 판단 처음 값·범위(분). 처음 값 3분: 미니 PC 를 다시 켜는 2~3분은 넘기지 않게(대표가 1분까지 줄일 수 있음, 2026-12-21) */
export const DOWN_MIN_DEFAULT = 3;
export const DOWN_MIN_RANGE = [1, 60] as const;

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
            building: b(v.building),
            takeover:
              v.takeover && typeof v.takeover === "object"
                ? (({ at, end, running, ok, how, message }: Record<string, unknown>) => ({ at: iso(at), end: iso(end), running: b(running), ok: b(ok), how: how === "home" ? "home" : "console", message: s(message, 300) }))(v.takeover as Record<string, unknown>)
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

/** 넘기기를 받아 간 뒤 이만큼 소식이 없으면 '진행 중' 표시를 그만둔다(넘겼으면 이 화면은 사무실 앱이 보여 줌) */
export const HANDOVER_RUN = 30 * 60_000;

/** 넘기기 단추를 쓸 수 있는가: 실시간 복제 중이고, 사무실 앱이 집과 같은 버전으로 준비됨. 아니면 까닭 */
export function handoverBlock(d: Pick<Data, "agent" | "owner">, rep: Replication | null, homeVersion: string): string {
  if (d.owner?.who === "office") return "이미 사무실 대기 서버가 주인입니다";
  const a = d.agent;
  if (!a?.ready) return "대기 서버를 아직 준비하지 않았습니다";
  if (!(rep?.connected && rep.state === "streaming")) return "데이터베이스가 실시간으로 복제되고 있을 때만 넘길 수 있습니다";
  const vm = a.sync?.standby;
  if (!vm) return "사무실 대기 서버를 아직 찾지 못했습니다";
  if (!vm.app || (homeVersion && vm.app !== homeVersion)) return vm.building ? "사무실 앱을 만드는 중입니다(새 버전 뒤 10~20분)" : "사무실 앱이 아직 준비되지 않았습니다";
  return "";
}

export async function standbyView(db: Db, now = Date.now(), homeVersion = "") {
  const d = await load(db);
  const rep = await replicationNow(db);
  const req = d.req ?? null;
  const waiting = !!req && !req.taken && now - Date.parse(req.at) < STANDBY_WAIT;
  const running = !!req?.taken && (!d.result || Date.parse(d.result.at) < Date.parse(req.taken)) && now - Date.parse(req.taken) < STANDBY_WAIT;
  const agent = d.agent ?? null;
  const h = d.handover ?? null;
  const handoverWaiting = !!h && !h.taken && now - Date.parse(h.at) < STANDBY_WAIT;
  const handoverRunning = !!h?.taken && (!d.handoverResult || Date.parse(d.handoverResult.at) < Date.parse(h.taken)) && now - Date.parse(h.taken) < HANDOVER_RUN;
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
    handover: h,
    handoverWaiting,
    handoverRunning,
    handoverResult: d.handoverResult ?? null,
    handoverBlock: handoverBlock(d, rep, homeVersion),
    downMin: d.downMin ?? DOWN_MIN_DEFAULT,
  };
}

/** 대표만. 끊김 판단 시간(분). 사무실 서버가 1분마다 복제본에서 읽는다 */
export async function setStandbyDownMin(db: Db, actor: Actor, minutes: number) {
  if (!actor.roles.includes("owner")) throw new UserError("대표만 바꿉니다");
  const m = Math.round(Number(minutes));
  if (!Number.isFinite(m) || m < DOWN_MIN_RANGE[0] || m > DOWN_MIN_RANGE[1]) throw new UserError(`${DOWN_MIN_RANGE[0]}~${DOWN_MIN_RANGE[1]}분 사이로 넣어 주세요`);
  const d = await load(db);
  await save(db, { ...d, downMin: m }, actor.id);
  await writeAudit(db, { actorId: actor.id, action: "server.standby_downmin", entityType: "app_config", entityId: KEY, before: { downMin: d.downMin ?? DOWN_MIN_DEFAULT }, after: { downMin: m } });
  return m;
}

/** 대표만. '사무실로 넘기기'(집이 살아 있을 때): 집 앱을 멈추고 마지막 기록까지 보낸 뒤 사무실이 넘겨받는다. 앱 비밀번호를 다시 넣는다 */
export async function requestStandbyHandover(db: Db, actor: Actor, password: string, homeVersion: string, now = new Date()) {
  if (!actor.roles.includes("owner")) throw new UserError("사무실로 넘기기는 대표만 합니다");
  await checkPassword(db, actor, password, "server.standby_handover", KEY);
  const d = await load(db);
  const why = handoverBlock(d, await replicationNow(db), homeVersion);
  if (why) throw new UserError(why);
  if (d.handover && !d.handover.taken && now.getTime() - Date.parse(d.handover.at) < STANDBY_WAIT) throw new UserError("이미 요청했습니다. 서버가 받아 갈 때까지 기다려 주세요");
  const handover: StandbyRequest = { at: now.toISOString(), by: actor.id, taken: null };
  await save(db, { ...d, handover }, actor.id);
  await writeAudit(db, { actorId: actor.id, action: "server.standby_handover", entityType: "app_config", entityId: KEY, after: handover });
  return handover;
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
  return due(d.req) || due(d.handover);
}

/** agent 보고 처리: 상태·준비 결과를 받고, 준비 요청이 있으면 standbyGo 를 준다. busy = 다른 서버 작업을 넘기는 차례 */
export async function standbyAgent(db: Db, body: { standby?: unknown; standbyResult?: unknown; handoverResult?: unknown }, busy: boolean, now = new Date()) {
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
  // 넘기기가 안 됐을 때만 집 앱이 다시 열려 결과를 알려 온다(넘겼으면 이 앱은 멈춤)
  if (body.handoverResult && typeof body.handoverResult === "object") {
    const o = body.handoverResult as Record<string, unknown>;
    next.handoverResult = { at: now.toISOString(), ok: o.ok === true, login: false, message: s(o.message, 300) };
    changed = true;
    await writeAudit(db, { actorId: null, action: "server.standby_handover_failed", entityType: "app_config", entityId: KEY, after: next.handoverResult });
    await notifyRole(db, "owner", `사무실로 넘기지 못해 집 서버를 그대로 다시 열었습니다: ${next.handoverResult.message}`, `standby-handover:${next.handoverResult.at}`, "/settings/server#standby");
  }
  let standbyGo = false;
  let handoverGo = false;
  if (d.req && !d.req.taken && now.getTime() - Date.parse(d.req.at) < STANDBY_WAIT && !busy) {
    next.req = { ...d.req, taken: now.toISOString() };
    changed = standbyGo = true;
  } else if (d.handover && !d.handover.taken && now.getTime() - Date.parse(d.handover.at) < STANDBY_WAIT && !busy) {
    next.handover = { ...d.handover, taken: now.toISOString() };
    changed = handoverGo = true;
  }
  if (changed || next.downSince !== d.downSince || next.alerted !== d.alerted || next.everOk !== d.everOk) await save(db, next);
  return standbyGo ? { standbyGo } : handoverGo ? { handoverGo } : {};
}
