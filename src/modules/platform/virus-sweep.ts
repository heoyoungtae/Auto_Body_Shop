// 밤 바이러스 검사(jobs 'virus_scan', 매일 03:00 — 21:30 자동 올리기와 겹치지 않게).
// 1) 지난 검사 뒤 새로 들어온 파일(백신이 멈춰 있던 동안 올라온 것 포함)을 검사한다.
// 2) 일요일 밤에는 보관 파일 전체를 새 바이러스 정의로 다시 검사한다. 한 번에 4분까지만 돌고, 남으면 다음 밤에 이어서 한다.
// 걸린 파일은 quarantine/ 로 옮기고(화면에서 열 수 없음) 대표에게 알린다. 백신이 멈춰 있으면 대표에게 하루 한 번 알린다.
import { mkdir, readdir, rename, readFile, stat } from "node:fs/promises";
import { dirname, join, relative, sep } from "node:path";
import { eq } from "drizzle-orm";
import type { Db } from "@/db/client";
import { appConfig } from "@/db/schema";
import { notifyRole } from "./notify";
import { QUARANTINE, storageRoot } from "./storage";
import { clamHost, clamVersion, reportInfected, scanBytes } from "./virus-scan";
import { seoulDate } from "./time";

const KEY = "virus_scan";
/** 한 번에 도는 시간(jobs.sh 의 curl 은 300초에 끊는다) */
export const SWEEP_BUDGET_MS = 240_000;
const FOUND_MAX = 50;

export type Found = { path: string; name: string; at: string; how: string };
export type SweepState = {
  lastAt?: string; // 마지막 '새 파일' 검사 시작 시각
  lastFullAt?: string; // 전체 검사를 끝낸 시각
  full?: { startedAt: string; after: string } | null; // 진행 중인 전체 검사(이 경로 다음부터)
  last?: { at: string; scanned: number; found: number; skipped: number; version: string | null; note?: string };
  found?: Found[];
};

export async function loadSweep(db: Db): Promise<SweepState> {
  const [r] = await db.select().from(appConfig).where(eq(appConfig.key, KEY));
  return (r?.data as SweepState) ?? {};
}

async function saveSweep(db: Db, data: SweepState, now: Date) {
  await db
    .insert(appConfig)
    .values({ key: KEY, data, updatedBy: null, updatedAt: now })
    .onConflictDoUpdate({ target: appConfig.key, set: { data, updatedAt: now } });
}

/** 보관 폴더의 파일 목록(경로 순). 암호화 서류(.bin)는 올릴 때 검사했고 지금은 암호문이라 뺀다. 격리 폴더도 뺀다 */
export async function listStored(root = storageRoot()): Promise<{ rel: string; mtime: number; size: number }[]> {
  const out: { rel: string; mtime: number; size: number }[] = [];
  const walk = async (dir: string) => {
    let names: string[];
    try {
      names = await readdir(dir);
    } catch {
      return;
    }
    for (const n of names.sort()) {
      const abs = join(dir, n);
      const st = await stat(abs).catch(() => null);
      if (!st) continue;
      const rel = relative(root, abs).split(sep).join("/");
      if (st.isDirectory()) {
        if (rel !== QUARANTINE) await walk(abs);
      } else if (st.isFile() && !rel.endsWith(".bin")) out.push({ rel, mtime: st.mtimeMs, size: st.size });
    }
  };
  await walk(root);
  return out;
}

async function quarantine(root: string, rel: string) {
  const to = join(root, QUARANTINE, rel);
  await mkdir(dirname(to), { recursive: true });
  await rename(join(root, rel), to);
}

type Deps = { scan?: typeof scanBytes; version?: typeof clamVersion; host?: string; root?: string; clock?: () => number };

export async function virusSweep(db: Db, now = new Date(), deps: Deps = {}): Promise<string> {
  const host = deps.host ?? clamHost();
  if (!host) return "백신 없음(이 서버는 검사하지 않음)";
  const scan = deps.scan ?? scanBytes;
  const root = deps.root ?? storageRoot();
  const clock = deps.clock ?? Date.now;
  const started = clock();
  const st = await loadSweep(db);
  const version = await (deps.version ?? clamVersion)(host);
  if (!version) {
    await notifyRole(db, "owner", "백신(ClamAV)이 멈춰 있습니다. 파일은 그대로 받고 있으며, 백신이 살아나면 밤에 다시 검사합니다. 설정 › 서버에서 '지금 새 버전 올리기'를 누르면 다시 띄웁니다", `virus-down-${seoulDate(now)}`, "/settings/server");
    await saveSweep(db, { ...st, last: { at: now.toISOString(), scanned: 0, found: 0, skipped: 0, version: null, note: "백신에 닿지 못함" } }, now);
    return "백신에 닿지 못함(대표 알림)";
  }
  const files = await listStored(root);
  const since = st.lastAt ? Date.parse(st.lastAt) : 0;
  // 일요일(서울)이고 이번 주 전체 검사가 없으면 새로 시작
  const sunday = new Date(now.getTime() + 9 * 3600_000).getUTCDay() === 0;
  let full = st.full ?? null;
  if (!full && (sunday || !st.lastFullAt) && (!st.lastFullAt || now.getTime() - Date.parse(st.lastFullAt) > 6 * 864e5))
    full = { startedAt: now.toISOString(), after: "" };

  const hadFull = !!full;
  const found = [...(st.found ?? [])];
  let scanned = 0;
  let skipped = 0;
  const done = new Set<string>();
  const check = async (rel: string, how: string) => {
    const bytes = await readFile(join(root, rel)).catch(() => null);
    if (!bytes) return true;
    const r = await scan(new Uint8Array(bytes), host);
    scanned++;
    if (r.status === "infected") {
      await quarantine(root, rel);
      found.unshift({ path: rel, name: r.name, at: now.toISOString(), how });
      await reportInfected(r.name, rel, how);
    } else if (r.status === "unavailable") {
      skipped++;
      return false;
    }
    return true;
  };

  // 1) 새 파일
  let newDone = true;
  for (const f of files.filter((x) => x.mtime > since)) {
    if (clock() - started > SWEEP_BUDGET_MS) {
      newDone = false;
      break;
    }
    if (!(await check(f.rel, "밤 검사"))) {
      newDone = false;
      break;
    }
    done.add(f.rel);
  }
  // 2) 전체 다시 검사(이어서)
  if (full && newDone) {
    let finished = true;
    for (const f of files.filter((x) => x.rel > full!.after)) {
      if (clock() - started > SWEEP_BUDGET_MS) {
        finished = false;
        break;
      }
      if (!done.has(f.rel) && !(await check(f.rel, "주간 전체 검사"))) {
        finished = false;
        break;
      }
      full = { ...full, after: f.rel };
    }
    if (finished) full = null;
  }
  const finishedFull = hadFull && full === null;
  const next: SweepState = {
    lastAt: newDone ? now.toISOString() : st.lastAt,
    lastFullAt: finishedFull ? now.toISOString() : st.lastFullAt,
    full,
    found: found.slice(0, FOUND_MAX),
    last: { at: now.toISOString(), scanned, found: found.length - (st.found?.length ?? 0), skipped, version },
  };
  await saveSweep(db, next, now);
  const fresh = found.length - (st.found?.length ?? 0);
  return `바이러스 검사 ${scanned}개${fresh ? ` · 발견 ${fresh}개(격리·대표 알림)` : ""}${full ? " · 전체 검사 다음 밤에 이어서" : finishedFull ? " · 전체 검사 끝" : ""}${skipped ? " · 백신 응답 없음으로 중단" : ""}`;
}
