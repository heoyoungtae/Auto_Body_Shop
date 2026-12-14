// 주소 바뀜 자동 대처(대표 2026-12-12 "동기화 실패 때 주소를 확인해 즉시 바꾸고, 앱이 스스로 대처하도록 견고하게").
// 흐름: 알아채기(요청이 잇달아 2번 연결 실패·404) → 원인 가리기 → 새 주소 찾기(옮김 안내·화면 프로그램 파일) →
//       실제로 읽어 확인(짐작 금지) → 자동으로 바꿈+알림 1건 → 보내기는 한 건 먼저 → 새 주소도 막히면 예전 주소로 되돌림.
// 지키는 것: 허용 도메인 밖 주소는 자동으로 바꾸지 않음, 하루 바꾸는 횟수 한도, 응답 모양이 바뀐 것은 고치지 않고 지금처럼 멈춤,
//            보내는 경로(입고완료·결과보고서·사진·상품화 완료)는 읽어서 시험할 수 없어 후보만 보이고 대표가 '이 경로로 바꾸기'.
// 상품화 앱·관제에는 아무것도 보내지 않는다(시험은 읽기만). 알림은 대표·공장장에게만, 같은 까닭은 한 번.
import { createHash } from "node:crypto";
import { lookup } from "node:dns/promises";
import { and, eq, like, or } from "drizzle-orm";
import type { Db } from "@/db/client";
import { portalOrder, workReport } from "@/db/schema";
import { can } from "@/modules/auth/permissions";
import type { Role } from "@/modules/auth/roles";
import { writeAudit } from "@/modules/platform/audit";
import { UserError } from "@/modules/platform/errors";
import { notifyRole } from "@/modules/platform/notify";
import { seoulDate } from "@/modules/platform/time";
import { type DiagRow, type EpConf, type EpState, loadEp, loadEpState, patchEpState, saveEp, type SysState } from "./endpoint-conf";
import { allowedHost, callCounts, cleanBase, fillPath, missingPaths, PATH_INFO, pathCandidate, pathProblem, pathsOf, resetCounts, RSC_URL_DEFAULT, scanBundle, scriptsOf, type Sys, TB_API_DEFAULT, TB_SCREEN_DEFAULT } from "./endpoints";

type Actor = { id: string; roles: Role[] };
type F = typeof fetch;
const NAME: Record<Sys, string> = { tb: "상품화 앱", rsc: "관제" };
const MIN = 60_000;

/** 인터넷 자체가 되는지(두 곳 중 하나라도 답하면 됨) */
async function internetOk(f: F) {
  for (const u of ["https://www.google.com/generate_204", "https://www.naver.com/"]) {
    try {
      const r = await f(u, { method: "HEAD", redirect: "manual", signal: AbortSignal.timeout(6000) });
      if (r.status > 0) return true;
    } catch {
      /* 다음 곳 */
    }
  }
  return false;
}
async function dnsOk(url: string, look: (h: string) => Promise<unknown>) {
  try {
    await look(new URL(url).hostname);
    return true;
  } catch {
    return false;
  }
}
/** 주소 하나 두드려 보기(따라가지 않음): 답 번호와 옮김 안내 주소 */
async function knock(f: F, url: string, method = "GET"): Promise<{ status: number; location: string | null } | null> {
  try {
    const r = await f(url, { method, redirect: "manual", headers: { Accept: "application/json" }, signal: AbortSignal.timeout(10000) });
    const loc = r.headers.get("location");
    return { status: r.status, location: loc ? new URL(loc, url).href : null };
  } catch {
    return null;
  }
}

/** 화면 페이지와 프로그램 파일 읽기(같은 도메인 안만, 파일 하나 10MB까지) */
export async function readBundle(f: F, page: string, allow: string) {
  const res = await f(page, { redirect: "follow", headers: { Accept: "text/html" }, signal: AbortSignal.timeout(15000) });
  const finalUrl = res.url || page;
  if (!allowedHost(finalUrl, allow)) throw new Error(`화면 주소가 허용 도메인 밖으로 옮겨졌습니다(${new URL(finalUrl).hostname})`);
  const html = await res.text();
  const src = scriptsOf(html, finalUrl, allow);
  if (!src.length) throw new Error("화면 페이지에서 프로그램 파일을 찾지 못했습니다");
  const h = createHash("sha256");
  const bases: string[] = [];
  const paths = new Set<string>();
  for (const s of src) {
    const r = await f(s, { signal: AbortSignal.timeout(30000) });
    const js = await r.text();
    if (js.length > 10_000_000) continue;
    h.update(js);
    const sc = scanBundle(js);
    for (const b of sc.bases) if (!bases.includes(b)) bases.push(b);
    for (const p of sc.paths) paths.add(p);
  }
  return { page: finalUrl, src: src.map((x) => new URL(x).pathname), hash: h.digest("hex").slice(0, 16), bases, paths: [...paths].sort() };
}

type Ctx = { f: F; look: (h: string) => Promise<unknown>; now: Date };
type Verify = { ok: true; msg: string; login?: boolean } | { ok: false; msg: string };

/** 상품화 앱: 이 주소·경로로 목록 두 개를 읽어 본다. 우리 앱이 아는 주문 번호가 하나라도 있으면 그것이 나와야 '확인' */
async function verifyTb(db: Db, ctx: Ctx, api: string, paths: Record<string, string>): Promise<Verify> {
  const { techbayClient } = await import("./service");
  try {
    const c = await techbayClient(db, null, ctx.f, { api, paths, count: false });
    const a = await c.listBrief("requested");
    if (a === null) return { ok: true, login: true, msg: "서버는 답하지만 로그인이 필요합니다" };
    const b = (await c.listBrief("reception_completed")) ?? [];
    const got = [...a, ...b].map((x) => x.id);
    const known = (await db.select({ id: portalOrder.extId }).from(portalOrder).where(eq(portalOrder.platform, "techbay"))).map((r) => r.id).filter(Boolean) as string[];
    if (got.length && known.length && !got.some((x) => known.includes(x))) return { ok: false, msg: `목록 ${got.length}건을 읽었지만 우리 앱이 아는 주문이 하나도 없습니다(다른 곳일 수 있음)` };
    return { ok: true, msg: `목록 ${got.length}건 읽음${got.length && known.length ? "(아는 주문 번호 확인)" : ""}` };
  } catch (e) {
    return { ok: false, msg: e instanceof Error ? e.message.slice(0, 140) : "읽지 못함" };
  }
}
async function verifyRsc(db: Db, ctx: Ctx, url: string, paths: Record<string, string>): Promise<Verify> {
  const { rscTryRead } = await import("./rsc-service");
  try {
    const r = await rscTryRead(db, { url, paths }, ctx.f);
    return { ok: true, msg: `차 ${r.cars}대 읽음` };
  } catch (e) {
    return { ok: false, msg: e instanceof Error ? e.message.slice(0, 140) : "읽지 못함" };
  }
}

/** 지금 쓰는 주소·경로 */
async function current(db: Db, sys: Sys, ep: EpConf) {
  if (sys === "tb") {
    const { techbayStatus } = await import("./service");
    const st = await techbayStatus(db);
    return { base: ep.tb.api || TB_API_DEFAULT, screen: st.url || TB_SCREEN_DEFAULT, over: ep.tb.paths ?? {}, paths: pathsOf<string>("tb", ep.tb.paths) as Record<string, string> };
  }
  const { rscUrlNow } = await import("./rsc-service");
  const url = await rscUrlNow(db);
  return { base: url, screen: url || RSC_URL_DEFAULT, over: ep.rsc.paths ?? {}, paths: pathsOf<string>("rsc", ep.rsc.paths) as Record<string, string> };
}

export type DiagResult = { rows: DiagRow[]; verdict: string; switched?: string; candidate?: SysState["candidate"]; held?: string | null };

/** 바꾸기(자동·대표 둘 다): 설정을 고치고 되돌릴 값·한 건 먼저 표시를 남긴다 */
async function applySwitch(db: Db, sys: Sys, to: { base?: string; paths?: Record<string, string> }, by: string | null, why: string, now: Date) {
  const ep = await loadEp(db);
  const cur = await current(db, sys, ep);
  const st = (await loadEpState(db))[sys] ?? {};
  if (sys === "tb") await saveEp(db, { tb: { ...ep.tb, ...(to.base ? { api: to.base } : {}), paths: { ...(ep.tb.paths ?? {}), ...(to.paths ?? {}) } } }, by);
  else {
    if (to.base) await (await import("./rsc-service")).rscSetUrl(db, to.base, by);
    if (to.paths) await saveEp(db, { rsc: { paths: { ...(ep.rsc.paths ?? {}), ...to.paths } } }, by);
  }
  const day = seoulDate(now);
  const sw = st.switches?.day === day ? st.switches.n + 1 : 1;
  const what = [to.base ? `주소 ${cur.base} → ${to.base}` : "", ...Object.entries(to.paths ?? {}).map(([k, v]) => `${PATH_INFO[sys][k]?.label ?? k} 경로 ${cur.paths[k]} → ${v}`)].filter(Boolean).join(", ");
  await patchEpState(db, sys, {
    prev: { ...(to.base ? { base: cur.base } : {}), ...(to.paths ? { paths: Object.fromEntries(Object.keys(to.paths).map((k) => [k, cur.over[k] ?? ""])) } : {}), at: now.toISOString(), to: what },
    switches: { day, n: by ? (st.switches?.day === day ? st.switches.n : 0) : sw },
    held: null,
    candidate: null,
    probation: sys === "tb" ? now.toISOString() : null,
  });
  resetCounts(sys);
  if (sys === "tb") {
    // 주소 문제로 멈춘 결과보고서 보내기는 다시 보낼 차례로(로그인·모양 등 다른 까닭은 그대로)
    await db
      .update(workReport)
      .set({ spState: "queued", spNote: null })
      .where(and(eq(workReport.spState, "failed"), or(like(workReport.spNote, "%연결하지 못했습니다%"), like(workReport.spNote, "%(404)%"))));
  }
  await writeAudit(db, { actorId: by, action: by ? "partner.endpoint_use" : "partner.endpoint_auto", entityType: "app_config", entityId: "partner-endpoints", after: { sys, what, why } });
  return what;
}

async function tell(db: Db, sys: Sys, key: string, text: string, both = true) {
  const st = (await loadEpState(db))[sys] ?? {};
  if (st.told === key) return;
  await patchEpState(db, sys, { told: key });
  await notifyRole(db, "owner", text, `ep-${sys}-${key}`.slice(0, 120), "/settings/techbay");
  if (both) await notifyRole(db, "plant_manager", text, `ep-${sys}-${key}`.slice(0, 120), "/settings/techbay");
}

/**
 * 진단 한 번(읽기만) + 자동 대처. auto=false 면 바꾸지 않고 결과와 후보만 남긴다(대표 '지금 진단' 중 자동 끔).
 */
export async function diagnose(db: Db, sys: Sys, opt: { f?: F; look?: (h: string) => Promise<unknown>; now?: Date; auto?: boolean; reason?: string } = {}): Promise<DiagResult> {
  const ctx: Ctx = { f: opt.f ?? globalThis.fetch, look: opt.look ?? ((h) => lookup(h)), now: opt.now ?? new Date() };
  const ep = await loadEp(db);
  const auto = (opt.auto ?? true) && ep.auto.on;
  const st = (await loadEpState(db))[sys] ?? {};
  const cur = await current(db, sys, ep);
  const rows: DiagRow[] = [];
  const nf = Object.keys(callCounts(sys).notFound);

  // ① 인터넷
  if (!(await internetOk(ctx.f))) {
    rows.push({ step: "인터넷", ok: false, msg: "다른 사이트에도 연결되지 않습니다(우리 쪽 인터넷 문제, 주소는 그대로)" });
    return save(db, sys, ctx, { rows, verdict: "인터넷 문제", held: null });
  }
  rows.push({ step: "인터넷", ok: true, msg: "다른 사이트는 연결됨" });

  // ② 이름 찾기 ③ 두드려 보기(옮김 안내)
  const dns = await dnsOk(cur.base, ctx.look);
  rows.push({ step: "주소 이름", ok: dns, msg: dns ? `${new URL(cur.base).hostname} 있음` : `${new URL(cur.base).hostname} 을(를) 찾을 수 없습니다(주소가 없어짐)` });
  // 두드려 보는 경로는 GET 으로 읽는 곳이어야 한다. 관제 로그인(/api/auth/login)은 POST 만 받아 GET 에는 늘 404 로 답하므로
  // 그것으로 보면 멀쩡한데도 '경로가 바뀜'으로 잘못 멈춘다(2026-12-14 실제 확인: GET 로그인 404, GET 차 목록 401). 관제는 차 목록으로 본다.
  const probeKey = sys === "tb" ? "list" : "search";
  const probeSuffix = fillPath(cur.paths[probeKey]);
  const k = dns ? await knock(ctx.f, cur.base + probeSuffix) : null;
  let redirectBase: string | null = null;
  if (k?.location && k.status >= 300 && k.status < 400) {
    const loc = new URL(k.location);
    redirectBase = sys === "tb" ? (loc.pathname.endsWith(probeSuffix) ? cleanBase(loc.origin + loc.pathname.slice(0, -probeSuffix.length)) : null) : loc.pathname === probeSuffix ? loc.origin : null;
    rows.push({ step: "응답", ok: false, msg: `다른 곳으로 옮겼다는 안내(${k.status}): ${loc.origin}` });
  } else if (!dns) {
    /* 위에서 적음 */
  } else if (!k) rows.push({ step: "응답", ok: false, msg: "서버가 답하지 않습니다(서버 멈춤이거나 주소가 바뀜)" });
  else if (k.status === 404) rows.push({ step: "응답", ok: false, msg: `${PATH_INFO[sys][probeKey]?.label ?? probeKey} 경로가 없습니다(404, 주소나 경로가 바뀜)` });
  else if (k.status >= 500) rows.push({ step: "응답", ok: null, msg: `서버 오류(${k.status}). 주소 문제는 아닙니다(잠시 뒤 다시)` });
  else rows.push({ step: "응답", ok: true, msg: `서버가 답함(${k.status})` });
  let baseDead = !dns || !k || !!redirectBase;
  const listGone = !!k && k.status === 404;

  // ④ 화면 프로그램 파일
  let bundle: Awaited<ReturnType<typeof readBundle>> | null = null;
  try {
    bundle = await readBundle(ctx.f, sys === "tb" ? cur.screen : cur.base, ep.auto.allow);
    rows.push({ step: "화면 프로그램", ok: true, msg: `${bundle.src.join(", ")}${st.finger?.hash && st.finger.hash !== bundle.hash ? " (지난번과 다름: 업데이트됨)" : ""}` });
  } catch (e) {
    rows.push({ step: "화면 프로그램", ok: false, msg: e instanceof Error ? e.message.slice(0, 120) : "읽지 못함" });
  }
  const missing = bundle ? missingPaths(sys, cur.paths, bundle.paths) : [];
  // 목록(관제는 차 목록) 경로가 404: 프로그램이 다른 데이터 주소를 쓰면 주소가 바뀐 것, 같은 주소면 경로가 바뀐 것
  if (listGone && sys === "tb" && bundle && bundle.bases.length && !bundle.bases.includes(cur.base)) baseDead = true;
  if (listGone && !baseDead) nf.push(probeKey);
  if (bundle) rows.push({ step: "경로", ok: !missing.length, msg: missing.length ? `프로그램에 없는 경로: ${missing.map((m) => PATH_INFO[sys][m]?.label ?? m).join(", ")}` : `우리가 쓰는 경로 ${Object.keys(cur.paths).length}개 모두 있음` });

  // 새 주소 후보: 옮김 안내 먼저, 없으면 프로그램 파일에 적힌 데이터 주소(지금과 다른 것이 딱 하나일 때)
  let baseCand: string | null = redirectBase;
  if (!baseCand && sys === "tb" && bundle && baseDead) {
    const other = bundle.bases.filter((b) => b !== cur.base);
    if (!bundle.bases.includes(cur.base) && other.length === 1) baseCand = other[0];
  }
  // 경로 후보(지난 사본과 비교해 새로 생긴 것이 딱 하나인 것만)
  const pathCands: Record<string, string> = {};
  if (bundle && st.finger?.paths?.length) for (const m of missing) {
    const c = pathCandidate(sys, m, bundle.paths, st.finger.paths);
    if (c && !pathProblem(sys, m, c)) pathCands[m] = c;
  }
  const finger = bundle ? { at: ctx.now.toISOString(), src: bundle.src, hash: bundle.hash, bases: bundle.bases, paths: bundle.paths } : st.finger ?? null;

  const day = seoulDate(ctx.now);
  const left = ep.auto.perDay - (st.switches?.day === day ? st.switches.n : 0);
  const res: DiagResult = { rows, verdict: "" };

  if (baseCand) {
    if (!allowedHost(baseCand, ep.auto.allow)) {
      res.verdict = `새 주소 후보가 허용 도메인 밖입니다(${new URL(baseCand).hostname})`;
      res.candidate = { base: baseCand, why: res.verdict, at: ctx.now.toISOString() };
      res.held = res.verdict;
      await tell(db, sys, `out-${baseCand}`, `${NAME[sys]} 주소가 바뀐 것 같습니다. 새 주소 후보 ${baseCand} 가 허용 도메인 밖이라 자동으로 바꾸지 않았습니다. 설정 › 테크베이 › 연결 '주소'에서 확인해 주세요`);
      return save(db, sys, ctx, res, finger);
    }
    const v = sys === "tb" ? await verifyTb(db, ctx, baseCand, cur.paths) : await verifyRsc(db, ctx, baseCand, cur.paths);
    rows.push({ step: "새 주소 시험", ok: v.ok, msg: `${baseCand}: ${v.msg}` });
    if (v.ok && auto && left > 0) {
      res.switched = await applySwitch(db, sys, { base: baseCand }, null, redirectBase ? "옮김 안내" : "화면 프로그램 파일", ctx.now);
      res.verdict = `주소가 바뀌어 자동으로 바꿨습니다`;
      await tell(db, sys, `sw-${baseCand}`, `${NAME[sys]} 주소가 바뀌어 자동으로 바꿨습니다: ${res.switched}. ${v.ok && "login" in v && v.login ? "새 주소에서 로그인이 필요합니다. 설정 › 테크베이에서 인증번호로 다시 로그인해 주세요" : "읽기 확인 끝. 모아 둔 보내기는 한 건씩 확인하며 보냅니다"}`);
      return save(db, sys, ctx, res, finger);
    }
    res.verdict = v.ok ? (auto ? `하루 자동 바꿈 한도(${ep.auto.perDay}번)를 넘어 바꾸지 않았습니다` : "새 주소 후보를 찾았습니다(자동 대처 꺼짐)") : `새 주소 후보를 시험했지만 읽지 못했습니다`;
    res.candidate = { base: baseCand, why: `${res.verdict}: ${v.msg}`, at: ctx.now.toISOString() };
    res.held = "주소 문제";
    await tell(db, sys, `cand-${baseCand}`, `${NAME[sys]} 주소가 바뀐 것 같습니다(${res.verdict}). 후보 ${baseCand}. 설정 › 테크베이 › 연결 '주소'에서 확인해 주세요`);
    return save(db, sys, ctx, res, finger);
  }

  // 주소는 살아 있음: 없어진 경로
  const broken = [...new Set([...missing, ...nf])];
  if (!baseDead && broken.length) {
    const reads = Object.fromEntries(Object.entries(pathCands).filter(([kk]) => PATH_INFO[sys][kk]?.read));
    const writes = Object.fromEntries(Object.entries(pathCands).filter(([kk]) => !PATH_INFO[sys][kk]?.read));
    if (Object.keys(reads).length && auto && left > 0) {
      const v = sys === "tb" ? await verifyTb(db, ctx, cur.base, { ...cur.paths, ...reads }) : await verifyRsc(db, ctx, cur.base, { ...cur.paths, ...reads });
      rows.push({ step: "새 경로 시험", ok: v.ok, msg: v.msg });
      if (v.ok && !("login" in v && v.login)) {
        res.switched = await applySwitch(db, sys, { paths: reads }, null, "화면 프로그램 파일", ctx.now);
        await tell(db, sys, `swp-${Object.values(reads).join(",")}`, `${NAME[sys]} 읽기 경로가 바뀌어 자동으로 바꿨습니다: ${res.switched}`);
      }
    }
    if (Object.keys(writes).length) {
      res.candidate = { paths: writes, why: "보내는 경로라 읽어서 시험할 수 없습니다. 확인 뒤 '이 경로로 바꾸기'", at: ctx.now.toISOString() };
      await tell(db, sys, `wp-${Object.values(writes).join(",")}`, `${NAME[sys]} 보내는 경로가 바뀐 것 같습니다: ${Object.entries(writes).map(([kk, vv]) => `${PATH_INFO[sys][kk]?.label ?? kk} → ${vv}`).join(", ")}. 설정 › 테크베이 › 연결 '주소'에서 '이 경로로 바꾸기'를 눌러 주세요`);
    }
    const still = broken.filter((b) => !(res.switched && b in reads));
    if (still.length && !Object.keys(writes).length && !res.switched) await tell(db, sys, `nop-${still.join(",")}`, `${NAME[sys]} 경로가 바뀐 것 같은데 새 경로를 찾지 못했습니다(${still.map((m) => PATH_INFO[sys][m]?.label ?? m).join(", ")}). 개발 담당에게 알려 주세요. 그동안 ${NAME[sys]}에서 직접 처리합니다`);
    res.verdict = res.switched ? "경로가 바뀌어 자동으로 바꿨습니다" : `경로가 바뀐 것 같습니다(${still.map((m) => PATH_INFO[sys][m]?.label ?? m).join(", ")})`;
    res.held = res.switched && !Object.keys(writes).length ? null : still.some((m) => !PATH_INFO[sys][m]?.read) ? "보내는 경로 바뀜" : null;
    return save(db, sys, ctx, res, finger);
  }

  if (baseDead) {
    res.verdict = bundle?.bases.includes(cur.base) ? `${NAME[sys]} 서버가 답하지 않습니다(화면 프로그램은 같은 주소를 씀: 서버 멈춤으로 봄)` : `${NAME[sys]} 주소가 바뀐 것 같은데 새 주소를 찾지 못했습니다`;
    res.held = res.verdict;
    await tell(db, sys, `dead-${day}`, `${res.verdict}. 보낼 것은 모아 두었다가 다시 보냅니다. 그동안 ${NAME[sys]}에서 직접 처리하고, 새 주소를 아시면 설정 › 테크베이 › 연결 '주소'에 넣어 주세요`);
    return save(db, sys, ctx, res, finger);
  }
  res.verdict = opt.reason === "scan" ? "주소·경로 그대로" : "주소·경로 문제 아님(로그인·서버 오류 등은 연결 점검에서 봅니다)";
  res.held = null;
  return save(db, sys, ctx, res, finger);
}

async function save(db: Db, sys: Sys, ctx: Ctx, r: DiagResult, finger?: SysState["finger"]) {
  const st = (await loadEpState(db))[sys] ?? {};
  await patchEpState(db, sys, {
    diag: { at: ctx.now.toISOString(), rows: r.rows, verdict: r.verdict },
    ...(r.held !== undefined && !r.switched ? { held: r.held ? { at: st.held?.at ?? ctx.now.toISOString(), why: r.held } : null } : {}),
    ...(r.candidate !== undefined ? { candidate: r.candidate } : {}),
    ...(finger ? { finger, lastScan: ctx.now.toISOString() } : {}),
    ...(!r.held && !r.switched && !r.candidate ? { told: null } : {}),
  });
  return r;
}

let busy = false;
/**
 * 1분마다(서버 보고 때): 잇달아 실패하면 진단, 멈춰 둔 동안 10분마다 다시 진단, 바꾼 뒤 정한 시간 안에 또 막히면 예전 주소 시험,
 * 화면 프로그램 비교 간격(설정)이 되면 미리 비교. 읽기만 하고, 할 일이 없으면 아무것도 읽지 않는다
 */
export async function endpointGuardTick(db: Db, now = new Date(), f?: F, look?: (h: string) => Promise<unknown>) {
  if (busy) return;
  busy = true;
  try {
    const ep = await loadEp(db);
    const all = await loadEpState(db);
    for (const sys of ["tb", "rsc"] as Sys[]) {
      const st = all[sys] ?? {};
      const c = callCounts(sys);
      const t = now.getTime();
      const lastDiag = st.diag ? Date.parse(st.diag.at) : 0;
      // 멈춰 둔 뒤 다시 잘 되면(사람이 고쳤거나 서버가 돌아옴) 풀기
      if (st.held && c.lastOk > Date.parse(st.held.at)) {
        await patchEpState(db, sys, { held: null, told: null });
        continue;
      }
      // 바꾼 뒤 정한 시간 안에 또 막히면 예전 값으로 시험해 되돌림
      if (st.prev && t - Date.parse(st.prev.at) < ep.auto.rollbackMin * MIN && c.fails >= 2 && ep.auto.on) {
        const cur = await current(db, sys, ep);
        const back = { base: st.prev.base, paths: st.prev.paths };
        const paths = { ...cur.paths, ...Object.fromEntries(Object.entries(back.paths ?? {}).filter(([, v]) => v)) };
        const v = sys === "tb" ? await verifyTb(db, { f: f ?? globalThis.fetch, look: look ?? ((h) => lookup(h)), now }, back.base ?? cur.base, paths) : await verifyRsc(db, { f: f ?? globalThis.fetch, look: look ?? ((h) => lookup(h)), now }, back.base ?? cur.base, paths);
        if (v.ok) {
          const what = await applySwitch(db, sys, { ...(back.base ? { base: back.base } : {}), ...(back.paths ? { paths: back.paths } : {}) }, null, "되돌림", now);
          await patchEpState(db, sys, { prev: null });
          await tell(db, sys, `back-${st.prev.at}`, `${NAME[sys]}: 바꾼 주소도 막혀 예전 값으로 되돌렸습니다(${what})`);
          continue;
        }
      }
      const due = (c.fails >= 2 && t - lastDiag > 10 * MIN) || (!!st.held && t - lastDiag > 10 * MIN);
      const scan = ep.auto.scanHours > 0 && t - Date.parse(st.lastScan ?? "1970-01-01") > ep.auto.scanHours * 60 * MIN;
      if (due || scan) await diagnose(db, sys, { f, look, now, reason: due ? "fail" : "scan" });
    }
  } catch {
    /* 다음 차례에 */
  } finally {
    busy = false;
  }
}

/** 매일 점검(06:00)에서: 두 곳 화면 프로그램을 비교하고 주소 줄을 돌려준다 */
export async function endpointHealthRows(db: Db, now = new Date(), f?: F, look?: (h: string) => Promise<unknown>) {
  const rows: { name: string; level: "ok" | "warn" | "stop"; msg: string }[] = [];
  for (const sys of ["tb", "rsc"] as Sys[]) {
    const before = (await loadEpState(db))[sys]?.finger?.hash;
    const r = await diagnose(db, sys, { f, look, now, reason: "scan" });
    const st = (await loadEpState(db))[sys] ?? {};
    const after = st.finger?.hash;
    const upd = before && after && before !== after ? "화면 프로그램 업데이트됨 · " : "";
    rows.push({
      name: `주소(${NAME[sys]})`,
      level: st.held || st.candidate ? "stop" : r.switched ? "warn" : r.rows.some((x) => x.ok === false) ? "warn" : "ok",
      msg: `${upd}${r.verdict}${st.candidate ? ` · 확인 기다리는 후보 있음` : ""}`,
    });
  }
  return rows;
}

// ── 설정 화면 ──
export async function endpointInfo(db: Db) {
  const ep = await loadEp(db);
  const state: EpState = await loadEpState(db);
  const tb = await current(db, "tb", ep);
  const rsc = await current(db, "rsc", ep);
  return { ep, state, now: { tb: { base: tb.base, paths: tb.paths }, rsc: { base: rsc.base, paths: rsc.paths } } };
}

const mustOwner = (a: Actor) => {
  if (!can(a, "settings.edit")) throw new UserError("주소 설정은 대표가 고칩니다");
};

/** 대표가 고친 주소·경로·자동 대처 기준 저장. 주소나 읽기 경로가 바뀌면 먼저 읽어 보고 될 때만 저장 */
export async function endpointSave(db: Db, actor: Actor, input: { tbApi: string; tbPaths: Record<string, string>; rscPaths: Record<string, string>; on: boolean; allow: string; perDay: number; rollbackMin: number; scanHours: number }, f?: F) {
  mustOwner(actor);
  const ep = await loadEp(db);
  const api = input.tbApi.trim() ? cleanBase(input.tbApi) : null;
  if (input.tbApi.trim() && !api) throw new UserError("상품화 데이터 주소는 https:// 로 시작하는 주소로 적어 주세요(예: https://car-purchase-api.prnd.co.kr/reconditioning)");
  for (const [sys, ps] of [["tb", input.tbPaths], ["rsc", input.rscPaths]] as const)
    for (const [k, v] of Object.entries(ps)) {
      const p = pathProblem(sys, k, v);
      if (p) throw new UserError(`${NAME[sys]} '${PATH_INFO[sys][k]?.label ?? k}' 경로: ${p}`);
    }
  if (!Number.isInteger(input.perDay) || input.perDay < 0 || input.perDay > 20) throw new UserError("하루 자동 바꿈 한도는 0~20번입니다");
  if (!Number.isInteger(input.rollbackMin) || input.rollbackMin < 5 || input.rollbackMin > 240) throw new UserError("되돌려 보는 시간은 5~240분입니다");
  if (!Number.isInteger(input.scanHours) || input.scanHours < 0 || input.scanHours > 24) throw new UserError("프로그램 비교 간격은 0~24시간입니다(0 = 매일 점검 때만)");
  if (!input.allow.split(/[,\s]+/).some((x) => x.trim())) throw new UserError("허용 도메인을 하나 이상 적어 주세요(예: prnd.co.kr)");
  const clean = (o: Record<string, string>) => Object.fromEntries(Object.entries(o).filter(([, v]) => v.trim()).map(([k, v]) => [k, v.trim()]));
  const tbPaths = clean(input.tbPaths);
  const rscPaths = clean(input.rscPaths);
  const ctx: Ctx = { f: f ?? globalThis.fetch, look: (h) => lookup(h), now: new Date() };
  // 주소·읽기 경로가 바뀌면 먼저 읽어 본다(로그인이 끊겨 있어도 서버가 답하면 저장)
  const tbChanged = (api ?? "") !== (ep.tb.api ?? "") || ["list", "order"].some((k) => (tbPaths[k] ?? "") !== (ep.tb.paths?.[k] ?? ""));
  if (tbChanged) {
    const v = await verifyTb(db, ctx, api ?? TB_API_DEFAULT, pathsOf<string>("tb", tbPaths) as Record<string, string>);
    if (!v.ok) throw new UserError(`새 상품화 주소·경로로 읽어 보았지만 안 됩니다(${v.msg}). 저장하지 않았습니다`);
  }
  const rscChanged = ["search", "vehicle", "login"].some((k) => (rscPaths[k] ?? "") !== (ep.rsc.paths?.[k] ?? ""));
  if (rscChanged) {
    const { rscUrlNow } = await import("./rsc-service");
    const v = await verifyRsc(db, ctx, await rscUrlNow(db), pathsOf<string>("rsc", rscPaths) as Record<string, string>);
    if (!v.ok) throw new UserError(`새 관제 경로로 읽어 보았지만 안 됩니다(${v.msg}). 저장하지 않았습니다`);
  }
  const next: EpConf = { tb: { ...(api ? { api } : {}), paths: tbPaths }, rsc: { paths: rscPaths }, auto: { on: input.on, allow: input.allow.trim(), perDay: input.perDay, rollbackMin: input.rollbackMin, scanHours: input.scanHours } };
  await saveEp(db, next, actor.id);
  if (tbChanged || rscChanged) {
    for (const s of ["tb", "rsc"] as Sys[]) if ((s === "tb" && tbChanged) || (s === "rsc" && rscChanged)) await patchEpState(db, s, { held: null, candidate: null, told: null, prev: null });
    resetCounts();
  }
  await writeAudit(db, { actorId: actor.id, action: "partner.endpoint_settings", entityType: "app_config", entityId: "partner-endpoints", before: ep, after: next });
}

/** 확인 기다리는 후보로 바꾸기(대표): 주소·읽기 경로는 먼저 읽어 보고, 보내는 경로는 대표 확인으로 바꾼다 */
export async function endpointUseCandidate(db: Db, actor: Actor, sys: Sys, f?: F) {
  mustOwner(actor);
  const st = (await loadEpState(db))[sys] ?? {};
  const c = st.candidate;
  if (!c) throw new UserError("바꿀 후보가 없습니다");
  const ep = await loadEp(db);
  const cur = await current(db, sys, ep);
  const ctx: Ctx = { f: f ?? globalThis.fetch, look: (h) => lookup(h), now: new Date() };
  if (c.base || Object.keys(c.paths ?? {}).some((k) => PATH_INFO[sys][k]?.read)) {
    const v = sys === "tb" ? await verifyTb(db, ctx, c.base ?? cur.base, { ...cur.paths, ...(c.paths ?? {}) }) : await verifyRsc(db, ctx, c.base ?? cur.base, { ...cur.paths, ...(c.paths ?? {}) });
    if (!v.ok) throw new UserError(`후보로 읽어 보았지만 안 됩니다(${v.msg}). 바꾸지 않았습니다`);
  }
  return applySwitch(db, sys, { ...(c.base ? { base: c.base } : {}), ...(c.paths ? { paths: c.paths } : {}) }, actor.id, "대표 확인", ctx.now);
}

/** '지금 진단'(대표·공장장·상담원): 두 곳 모두 */
export async function endpointDiagnoseNow(db: Db, actor: Actor, f?: F) {
  if (!can(actor, "portal.order") && !can(actor, "settings.edit")) throw new UserError("주소 진단은 대표·공장장·상담원이 합니다");
  const out: Record<Sys, DiagResult> = { tb: await diagnose(db, "tb", { f, reason: "manual" }), rsc: await diagnose(db, "rsc", { f, reason: "manual" }) };
  await writeAudit(db, { actorId: actor.id, action: "partner.endpoint_check", entityType: "app_config", entityId: "partner-endpoints", after: { tb: out.tb.verdict, rsc: out.rsc.verdict } });
  return out;
}

/** 결과보고서 보내기: 주소 문제로 멈춰 두었으면 건너뛰고(차례가 닳지 않게), 바꾼 직후면 한 건만 */
export async function sendGate(db: Db): Promise<{ held: boolean; one: boolean }> {
  const st = (await loadEpState(db)).tb ?? {};
  return { held: !!st.held, one: !!st.probation };
}
/** 바꾼 뒤 첫 보내기가 들어간 것을 확인하면 '한 건 먼저'를 푼다 */
export async function sendConfirmed(db: Db) {
  const st = (await loadEpState(db)).tb ?? {};
  if (st.probation) await patchEpState(db, "tb", { probation: null });
}
