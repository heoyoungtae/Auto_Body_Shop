// 미니 PC 다시 켜기(대표 2026-12-10): 집에 가지 않고 앱에서 미니 PC 를 다시 켠다.
// 도난 대비를 켠 뒤 보안 칩이 암호화 저장 공간을 저절로 여는지 시험하거나, 보안 업데이트 뒤 다시 켜야 할 때 쓴다.
// 대표가 비밀번호를 다시 넣고 누르면 미니 PC(minipc/agent.sh)가 5초 안에 받아 가 앱을 멈추고 다시 켠다.
// 다시 켜진 뒤 agent 가 켠 시각·저장 공간이 열렸는지를 알려 오면 결과로 남긴다.
import { eq } from "drizzle-orm";
import type { Db } from "@/db/client";
import { appConfig } from "@/db/schema";
import type { Role } from "@/modules/auth/roles";
import { writeAudit } from "./audit";
import { UserError } from "./errors";
import { notifyRole } from "./notify";
import { checkPassword } from "./server-vault";

const KEY = "server_reboot";
type Actor = { id: string; roles: readonly Role[] };
export type RebootRequest = { at: string; by: string | null; taken: string | null };
export type RebootResult = { at: string; ok: boolean; message: string };
type Data = { req?: RebootRequest | null; result?: RebootResult | null };

/** 넘겨주기를 기다리는 한도(그 안에 서버가 안 받아 가면 버림) */
export const REBOOT_WAIT = 15 * 60_000;
/** 받아 간 뒤 이만큼 소식이 없으면 '다시 켜진 소식 없음'으로 본다 */
export const REBOOT_BACK = 20 * 60_000;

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

/** 화면용: waiting = 넘겨주기 기다림, running = 다시 켜는 중, late = 받아 간 뒤 20분 넘게 소식 없음 */
export function rebootState(d: Data, now: number) {
  const req = d.req ?? null;
  const waiting = !!req && !req.taken && now - Date.parse(req.at) < REBOOT_WAIT;
  const after = !!req?.taken && (!d.result || Date.parse(d.result.at) < Date.parse(req.taken));
  const running = after && now - Date.parse(req!.taken!) < REBOOT_BACK;
  const late = after && !running;
  return { req, waiting, running, late, result: d.result ?? null };
}
export async function rebootView(db: Db, now = Date.now()) {
  return rebootState(await load(db), now);
}

/** 대표만. 앱 비밀번호를 다시 넣는다. 5초 안에 미니 PC 가 받아 가 앱이 몇 분 멈춘다 */
export async function requestReboot(db: Db, actor: Actor, password: string, now = new Date()) {
  if (!actor.roles.includes("owner")) throw new UserError("미니 PC 다시 켜기는 대표만 합니다");
  await checkPassword(db, actor, password, "server.reboot", KEY);
  const d = await load(db);
  const v = rebootState(d, now.getTime());
  if (v.waiting) throw new UserError("이미 다시 켜기를 요청했습니다. 서버가 받아 갈 때까지 기다려 주세요");
  if (v.running) throw new UserError("지금 다시 켜는 중입니다");
  const req: RebootRequest = { at: now.toISOString(), by: actor.id, taken: null };
  await save(db, { ...d, req }, actor.id);
  await writeAudit(db, { actorId: actor.id, action: "server.reboot_request", entityType: "app_config", entityId: KEY, after: req });
  return req;
}

/** 다시 켜기 요청이 넘겨주기를 기다리는가(agent 의 5초 짧은 확인에서도 씀) */
export async function rebootDue(db: Db, now = new Date()) {
  return rebootState(await load(db), now.getTime()).waiting;
}

const s = (x: unknown, n = 300) => String(x ?? "").replace(/[\u0000-\u001f]/g, " ").slice(0, n);

/** agent 보고 처리: 다시 켜진 결과를 받고, 요청이 있으면 rebootGo 를 준다.
 *  busy = 다른 서버 작업(새 버전 올리기·되돌리기·접속 방식·도난 대비)을 지금 넘기는 중 → 다음 차례에 */
export async function rebootAgent(db: Db, body: { rebootResult?: unknown }, busy: boolean, now = new Date()) {
  const d = await load(db);
  const next: Data = { ...d };
  let changed = false;
  let rebootStored = false;
  if (body.rebootResult && typeof body.rebootResult === "object") {
    const o = body.rebootResult as Record<string, unknown>;
    const result: RebootResult = { at: now.toISOString(), ok: o.ok === true, message: s(o.message) };
    next.result = result;
    changed = rebootStored = true;
    await writeAudit(db, { actorId: null, action: result.ok ? "server.reboot_ok" : "server.reboot_failed", entityType: "app_config", entityId: KEY, after: result });
    await notifyRole(db, "owner", result.ok ? `미니 PC를 다시 켰습니다. ${result.message}` : `미니 PC 다시 켜기: ${result.message}`, `reboot-result:${result.at}`, "/settings/server#reboot");
  }
  let rebootGo = false;
  if (rebootState(d, now.getTime()).waiting && !busy) {
    next.req = { ...d.req!, taken: now.toISOString() };
    changed = rebootGo = true;
  }
  if (changed) await save(db, next);
  return { ...(rebootGo ? { rebootGo } : {}), ...(rebootStored ? { rebootStored } : {}) };
}
