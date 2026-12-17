// 쓰는 수리 방법 저장·불러오기(app_config 'repair.methods', 대표 2026-12-10). 값·계산은 method-reg.ts
import { eq, sql } from "drizzle-orm";
import type { Db } from "@/db/client";
import { appConfig, roDamage } from "@/db/schema";
import { can } from "@/modules/auth/permissions";
import type { Role } from "@/modules/auth/roles";
import { writeAudit } from "@/modules/platform/audit";
import { UserError } from "@/modules/platform/errors";
import { DEFAULT_WORK_DEFS } from "./works";
import { DEFAULT_LOOK, DEFAULT_METHODS, isBaseMethod, normLook, methodsNow, nextMethodKey, normMethods, setMethods, type BaseMethod, type MethodsCfg } from "./method-reg";
import { josa } from "@/modules/platform/josa";

const KEY = "repair.methods";
type Actor = { id: string; roles: Role[] };

/** 불러오면 이 서버의 지금 값도 바꾼다(이름·색·켬끔을 화면 곳곳에서 바로 씀) */
export async function loadMethods(db: Db): Promise<MethodsCfg> {
  const [c] = await db.select({ data: appConfig.data }).from(appConfig).where(eq(appConfig.key, KEY));
  const cfg = c ? normMethods(c.data) : DEFAULT_METHODS;
  setMethods(cfg);
  return cfg;
}

/** 이 방법으로 넣은 진단 줄 수(새 방법 지우기 전 확인) */
export async function methodUse(db: Db, key: string) {
  const [r] = await db.select({ n: sql<number>`count(*)::int` }).from(roDamage).where(eq(roDamage.method, key));
  return Number(r?.n ?? 0);
}

/** 방법마다 쓴 진단 줄 수 */
export async function methodUses(db: Db): Promise<Record<string, number>> {
  const rows = await db.select({ m: roDamage.method, n: sql<number>`count(*)::int` }).from(roDamage).groupBy(roDamage.method);
  return Object.fromEntries(rows.map((r) => [r.m, Number(r.n)]));
}

export type MethodEdit = { key: string; name: string; color: string; on: boolean };

export async function saveMethods(db: Db, actor: Actor, input: { edits: MethodEdit[]; works?: MethodEdit[]; look?: unknown; add?: { base: string; name: string; color: string } | null; remove?: string | null }, now = new Date()) {
  if (!can(actor, "settings.edit")) throw new UserError("수리 방법은 대표가 바꿉니다(권한표 '설정 바꾸기')");
  const cur = await loadMethods(db);
  const edits = new Map(input.edits.map((e) => [e.key, e]));
  let defs = cur.defs.map((d) => {
    const e = edits.get(d.key);
    return e ? { ...d, name: e.name.trim() || d.name, color: e.color || d.color, on: e.on } : d;
  });
  if (input.remove) {
    const d = defs.find((x) => x.key === input.remove);
    if (!d) throw new UserError("지울 방법을 찾지 못했습니다");
    if (d.builtin) throw new UserError("기본 방법은 지우지 못합니다. 쓰지 않으면 끄세요");
    const n = await methodUse(db, d.key);
    if (n) throw new UserError(`'${d.name}'${josa(d.name, "으로")} 넣은 진단 줄이 ${n}개 있어 지우지 못합니다. 끄면 고르는 목록에서만 빠집니다`);
    defs = defs.filter((x) => x.key !== d.key);
  }
  if (input.add) {
    const name = input.add.name.trim();
    if (!name) throw new UserError("새 방법 이름을 적어 주세요");
    if (!isBaseMethod(input.add.base)) throw new UserError("새 방법이 하는 일을 골라 주세요");
    if (defs.some((d) => d.name === name)) throw new UserError(`'${name}'${josa(name, "은")} 이미 있는 이름입니다`);
    const key = nextMethodKey({ defs }, input.add.base as BaseMethod);
    defs = [...defs, { key, name, color: input.add.color, on: true, builtin: false }];
  }
  // 작업(탈부착·판금·교환·도장·부분 도장) 이름·색·켬(대표 2026-12-12)
  let works = cur.works ?? DEFAULT_WORK_DEFS;
  if (input.works) {
    const we = new Map(input.works.map((e) => [e.key, e]));
    works = works.map((w) => {
      const e = we.get(w.key);
      return e ? { ...w, name: e.name.trim() || w.name, color: e.color || w.color, on: e.on } : w;
    });
    if (!works.some((w) => w.on)) throw new UserError("작업을 하나는 켜 두어야 합니다");
    const wn = works.map((w) => w.name);
    if (new Set(wn).size !== wn.length) throw new UserError("같은 이름의 작업이 둘 있습니다. 이름을 다르게 해 주세요");
  }
  if (!input.works && !defs.some((d) => d.on && d.key !== "none")) throw new UserError("수리하는 방법을 하나는 켜 두어야 합니다");
  const names = defs.map((d) => d.name);
  if (new Set(names).size !== names.length) throw new UserError("같은 이름의 방법이 둘 있습니다. 이름을 다르게 해 주세요");
  // 진행 색·모양(대표 2026-12-15): 보낸 것만 바꾼다
  const look = input.look !== undefined ? normLook(input.look) : (cur.look ?? DEFAULT_LOOK);
  if (new Set(Object.values(look.progress)).size !== Object.values(look.progress).length) throw new UserError("진행 색이 둘 이상 같습니다. 서로 다른 색으로 해 주세요");
  if (look.marks.app === look.marks.rsc) throw new UserError("앱만·관제만 표시 색이 같습니다. 다르게 해 주세요");
  if (look.shapes.full === look.shapes.part) throw new UserError("한판 도장과 부분 도장 모양이 같습니다. 다르게 해 주세요");
  const next = normMethods({ defs, works, look });
  await db
    .insert(appConfig)
    .values({ key: KEY, data: next, updatedBy: actor.id, updatedAt: now })
    .onConflictDoUpdate({ target: appConfig.key, set: { data: next, updatedBy: actor.id, updatedAt: now } });
  await writeAudit(db, { actorId: actor.id, action: "repair.methods", entityType: "app_config", entityId: KEY, before: cur, after: next });
  setMethods(next);
  return next;
}

export { methodsNow };
