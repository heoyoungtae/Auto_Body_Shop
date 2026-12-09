// 도난 대비(대표 2026-12-10 '도난방지 진행하라'): 미니 PC 의 데이터(데이터베이스·사진·설정 파일)를 암호화된 저장 공간으로 옮긴다.
// 대표가 설정 › 서버에서 시각을 정해 예약하면, 그 시각에 미니 PC(minipc/agent.sh → vault.sh on)가 받아 간다.
// 켜질 때는 미니 PC 의 보안 칩(TPM)이 저절로 열고, 보안 칩이 못 열 때 쓸 복구 열쇠는 앱에 한 번 넘어온다.
// 복구 열쇠는 대표가 비밀번호를 다시 넣어야 보이고, '적어 두었습니다'를 누르면 앱에서도 지운다(서버는 넘겨준 뒤 바로 지움).
import { eq } from "drizzle-orm";
import type { Db } from "@/db/client";
import { appConfig, appUser } from "@/db/schema";
import { decrypt, encrypt, verifySecret } from "@/modules/auth/crypto";
import type { Role } from "@/modules/auth/roles";
import { writeAudit } from "./audit";
import { UserError } from "./errors";
import { notifyRole } from "./notify";

const KEY = "server_vault";
type Actor = { id: string; roles: readonly Role[] };

/** 미니 PC 가 10분마다 알려 오는 상태(vault.sh status) */
export type VaultStatus = { on: boolean; mounted: boolean; tpm: boolean; plainLeft: boolean; disk: "" | "none" | "plain" | "on" };
export type VaultRequest = { at: string; runAt: string; by: string | null; taken: string | null };
export type VaultResult = { at: string; ok: boolean; message: string };
type Data = { req?: VaultRequest | null; result?: VaultResult | null; recovery?: { enc: string; at: string } | null; confirmedAt?: string | null; remindDay?: string };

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

export function cleanVault(x: unknown): VaultStatus | null {
  if (!x || typeof x !== "object") return null;
  const o = x as Record<string, unknown>;
  if (typeof o.on !== "boolean") return null;
  const disk = ["none", "plain", "on"].includes(String(o.disk)) ? (String(o.disk) as VaultStatus["disk"]) : "";
  return { on: o.on === true, mounted: o.mounted === true, tpm: o.tpm === true, plainLeft: o.plainLeft === true, disk };
}

/** 예약 시각: 'HH:MM' 이 서울 기준 지금보다 뒤면 오늘, 아니면 내일 */
export function nextRunAt(time: string, now: Date): Date {
  const m = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(time.trim());
  if (!m) throw new UserError("시각을 00:00~23:59 사이로 넣어 주세요");
  const seoul = new Date(now.getTime() + 9 * 3600_000);
  const day = seoul.toISOString().slice(0, 10);
  let at = new Date(`${day}T${m[1]}:${m[2]}:00+09:00`);
  if (at.getTime() <= now.getTime()) at = new Date(at.getTime() + 24 * 3600_000);
  return at;
}

const RUN_MAX = 5 * 3600_000; // 받아 간 뒤 결과가 이만큼 없으면 멈춘 것으로 본다(서버 쪽 한도 4시간)
export async function vaultView(db: Db, status: VaultStatus | null, now = Date.now()) {
  const d = await load(db);
  const req = d.req ?? null;
  const waiting = !!req && !req.taken;
  const running = !!req?.taken && (!d.result || Date.parse(d.result.at) < Date.parse(req.taken)) && now - Date.parse(req.taken) < RUN_MAX;
  return { status, req, waiting, running, result: d.result ?? null, recoveryAt: d.recovery?.at ?? null, confirmedAt: d.confirmedAt ?? null };
}

function ownerOnly(actor: Actor) {
  if (!actor.roles.includes("owner")) throw new UserError("도난 대비는 대표만 합니다");
}
export async function checkPassword(db: Db, actor: Actor, password: string, action: string, key = KEY) {
  const [u] = await db.select({ hash: appUser.passwordHash, name: appUser.name }).from(appUser).where(eq(appUser.id, actor.id));
  if (!u || !verifySecret(String(password ?? ""), u.hash)) {
    await writeAudit(db, { actorId: actor.id, action: `${action}_auth_failed`, entityType: "app_config", entityId: key });
    throw new UserError("앱 비밀번호가 맞지 않습니다");
  }
  return u;
}

/** 대표만. 도난 대비 켜기 예약. 앱 비밀번호를 다시 넣는다. 그 시각에 서버가 받아 가 앱이 몇 분~1시간 멈춘다 */
export async function requestVault(db: Db, actor: Actor, status: VaultStatus | null, input: { time: string; password: string }, now = new Date()) {
  ownerOnly(actor);
  await checkPassword(db, actor, input.password, "server.vault");
  if (!status) throw new UserError("서버가 아직 도난 대비 상태를 알려 오지 않았습니다. 새 버전을 올린 뒤 10분쯤 지나 다시 해 주세요");
  if (status.on) throw new UserError("이미 도난 대비가 켜져 있습니다");
  if (!status.tpm) throw new UserError("서버에서 보안 칩(TPM 2.0)을 찾지 못했습니다. 미니 PC BIOS 에서 PTT 를 켠 뒤 다시 해 주세요(서버 설명서 '도난 대비')");
  const d = await load(db);
  const v = await vaultView(db, status, now.getTime());
  if (v.running) throw new UserError("지금 도난 대비를 켜는 중입니다");
  const runAt = nextRunAt(input.time, now);
  const req: VaultRequest = { at: now.toISOString(), runAt: runAt.toISOString(), by: actor.id, taken: null };
  await save(db, { ...d, req }, actor.id);
  await writeAudit(db, { actorId: actor.id, action: "server.vault_request", entityType: "app_config", entityId: KEY, after: req });
  return req;
}

/** 대표만. 서버가 받아 가기 전 예약 취소 */
export async function cancelVault(db: Db, actor: Actor) {
  ownerOnly(actor);
  const d = await load(db);
  if (!d.req || d.req.taken) throw new UserError("취소할 예약이 없습니다(이미 시작했으면 끝날 때까지 기다려 주세요)");
  await save(db, { ...d, req: null }, actor.id);
  await writeAudit(db, { actorId: actor.id, action: "server.vault_cancel", entityType: "app_config", entityId: KEY, before: d.req });
}

/** 대표만. 복구 열쇠 보기(앱 비밀번호 다시 넣기, 볼 때마다 기록·알림) */
export async function revealRecovery(db: Db, actor: Actor, password: string, now = new Date()) {
  ownerOnly(actor);
  const u = await checkPassword(db, actor, password, "server.vault_reveal");
  const d = await load(db);
  if (!d.recovery?.enc) throw new UserError("앱에 남아 있는 복구 열쇠가 없습니다(이미 '적어 두었습니다'를 눌러 지웠습니다)");
  await writeAudit(db, { actorId: actor.id, action: "server.vault_reveal", entityType: "app_config", entityId: KEY });
  await notifyRole(db, "owner", `도난 대비 복구 열쇠를 열어 보았습니다(${u.name}, ${now.toLocaleString("ko-KR", { timeZone: "Asia/Seoul" })}). 본인이 아니면 서버 설명서 '도난 대비'대로 복구 열쇠를 새로 만드세요`, `vault-reveal:${now.toISOString()}`, "/settings/server#vault");
  return decrypt(d.recovery.enc);
}

/** 대표만. 복구 열쇠를 종이에 적어 두었으면 앱에서도 지운다 */
export async function confirmRecovery(db: Db, actor: Actor, now = new Date()) {
  ownerOnly(actor);
  const d = await load(db);
  if (!d.recovery) throw new UserError("앱에 남아 있는 복구 열쇠가 없습니다");
  await save(db, { ...d, recovery: null, confirmedAt: now.toISOString() }, actor.id);
  await writeAudit(db, { actorId: actor.id, action: "server.vault_recovery_confirmed", entityType: "app_config", entityId: KEY });
}

const s = (x: unknown, n = 300) => String(x ?? "").replace(/[\u0000-\u001f]/g, " ").slice(0, n);
const RECOVERY_RE = /^([cbdefghijklnrtuv]{8}-){7}[cbdefghijklnrtuv]{8}$/;

/** 예약 시각이 되었고 아직 안 가져갔는가(agent 의 5초 짧은 확인에서도 씀) */
export async function vaultDue(db: Db, now = new Date()) {
  const r = (await load(db)).req;
  return !!r && !r.taken && Date.parse(r.runAt) <= now.getTime();
}

/** agent 보고 처리: 결과(복구 열쇠 포함)를 받고, 예약 시각이 되었으면 vaultGo 를 준다.
 *  busy = 새 버전 올리기·되돌리기·접속 방식 바꾸기를 지금 넘기는 중(겹치지 않게 다음 차례로) */
export async function vaultAgent(db: Db, body: { vaultResult?: unknown }, busy: boolean, now = new Date()) {
  const d = await load(db);
  const next: Data = { ...d };
  let changed = false;
  let vaultStored = false;
  if (body.vaultResult && typeof body.vaultResult === "object") {
    const o = body.vaultResult as Record<string, unknown>;
    const result: VaultResult = { at: now.toISOString(), ok: o.ok === true, message: s(o.message) };
    const key = String(o.recoveryKey ?? "").trim();
    next.result = result;
    if (RECOVERY_RE.test(key)) {
      next.recovery = { enc: encrypt(key, "sensitive"), at: now.toISOString() };
      next.confirmedAt = null;
    }
    changed = vaultStored = true;
    await writeAudit(db, { actorId: null, action: result.ok ? "server.vault_ok" : "server.vault_failed", entityType: "app_config", entityId: KEY, after: result });
    await notifyRole(
      db,
      "owner",
      result.ok
        ? "도난 대비를 켰습니다. 이제 미니 PC나 디스크를 훔쳐 가도 고객정보를 읽을 수 없습니다. 설정 › 서버 › 도난 대비에서 복구 열쇠를 종이에 적어 두세요"
        : `도난 대비 켜기 실패: ${result.message}`,
      `vault-result:${result.at}`,
      "/settings/server#vault",
    );
  }
  // 복구 열쇠를 아직 안 적었으면 하루 한 번 알린다
  const day = new Date(now.getTime() + 9 * 3600_000).toISOString().slice(0, 10);
  if (next.recovery && now.getTime() - Date.parse(next.recovery.at) > 20 * 3600_000 && next.remindDay !== day) {
    next.remindDay = day;
    changed = true;
    await notifyRole(db, "owner", "도난 대비 복구 열쇠를 아직 적어 두지 않으셨습니다. 보안 칩이 열지 못하는 날(BIOS 업데이트 등)에는 이 열쇠가 있어야 데이터를 열 수 있습니다. 설정 › 서버 › 도난 대비에서 보고 종이에 적어 두세요", `vault-remind:${day}`, "/settings/server#vault");
  }
  let vaultGo = false;
  const r = d.req;
  if (r && !r.taken && Date.parse(r.runAt) <= now.getTime() && !busy) {
    next.req = { ...r, taken: now.toISOString() };
    changed = true;
    vaultGo = true;
  }
  if (changed) await save(db, next);
  return { ...(vaultGo ? { vaultGo } : {}), ...(vaultStored ? { vaultStored } : {}) };
}
