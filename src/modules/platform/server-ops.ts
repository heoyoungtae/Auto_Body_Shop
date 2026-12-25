// 설정 › 서버(대표 요청 2026-11-19): 서버가 대표 자택 등 멀리 있어도 앱에서 서버 상태를 보고 '지금 새 버전 올리기'를 누른다.
// 미니 PC 의 minipc/agent.sh 가 1분마다 /api/server-agent 로 상태를 알리고, 올리기 요청이 있으면 받아 간다.
// 앱(도커 안)은 서버를 직접 건드리지 않는다. 요청을 기록해 두면 미니 PC 가 가져가 update.sh 를 돌린다.
import { eq } from "drizzle-orm";
import type { Db } from "@/db/client";
import { appConfig, appUser } from "@/db/schema";
import { verifySecret } from "@/modules/auth/crypto";
import type { Role } from "@/modules/auth/roles";
import { writeAudit } from "./audit";
import { UserError } from "./errors";
import { notifyRole } from "./notify";
import { recordErrorSafe } from "./error-log";
import { domainReminders, domainReport, pendingCfToken } from "./domain";
import { blockedIps, needKr, noteHotIps, refreshSecurity, saveKrRanges, setSelfIp } from "./security";
import { cleanVault, vaultAgent, vaultDue, type VaultStatus } from "./server-vault";
import { rebootAgent, rebootDue } from "./server-reboot";
import { standbyAgent, standbyDue, standbyIsOwner } from "./server-standby";
import { josa } from "@/modules/platform/josa";

const KEY = "server_ops";
type Actor = { id: string; roles: readonly Role[] };

/** 미니 PC 가 알려 오는 값. 모두 글자로 받아 짧게 자른다 */
export type ServerStatus = {
  host: string; // 컴퓨터 이름
  place: string; // home | shop | cloud
  mode: string; // direct | tunnel
  version: string; // 지금 돌고 있는 커밋(7자)
  versionLabel: string; // 날짜 버전(26.11.20-7), 모르면 ""
  latestLabel: string;
  latest: string; // GitHub 최신 커밋(7자), 모르면 ""
  behind: number; // 새 커밋 수
  lastUpdate: string; // update.log 마지막 줄
  lastBackup: string; // backups.log 마지막 줄
  disk: string; // 예: "1.6T 남음 / 1.8T (12%)"
  backupDisk: string; // 백업 디스크, 없으면 ""
  memory: string;
  uptime: string;
  lanIp: string;
  publicIp: string;
  services: string; // "app running, db running(healthy), ..."
  ups: string; // UPS 상태, 없으면 ""
  lastRestore?: string; // 복구 연습(restore-check.log) 마지막 줄, 없으면 ""(대표 2026-12-08)
  offsite?: string; // 바깥 백업 보관 곳: "oracle"(일본 오사카) 또는 ""
  ddnsLast?: string; // 주소 자동 고치기 마지막 확인 "2026-12-08 00:40 ok 주소 그대로(1.2.3.4)" / "... fail 공인 IP 확인 실패(인터넷?)"
  pending: Change[]; // 아직 안 올라간 변경(병합 제목)
  // 상태 숫자(대표 2026-11-20). -1 = 모름
  cpuPct: number;
  cpuTemp: number; // ℃
  memPct: number;
  diskPct: number;
  ssdLife: number; // 남은 수명 %
  ssdTemp: number;
  ssdOk: boolean; // SSD 자체 진단
  rebootNeeded: boolean; // 보안 업데이트 뒤 다시 켜야 함
  bootAt: string; // 마지막으로 켠 때
  // 응답 속도·접속량·데이터 양(대표 2026-11-20). -1 = 모름
  appMs: number; // 미니 PC 안에서 앱 로그인 화면을 여는 데 걸린 시간
  reqs: number; // 최근 1분 실제 접속 요청 수(국내 직접 접속일 때 Caddy 기록)
  errors: number; // 그중 서버 오류(5xx)
  avgMs: number; // 화면·API 요청 평균 처리 시간(그림·스크립트 파일 뺌)
  p95Ms: number; // 느린 쪽(상위 5%)
  rxBytes: number; // 지난 알림 뒤 받은 양
  txBytes: number; // 보낸 양
  netSec: number; // 그 사이 초
  // 도메인(대표 2026-11-21). 국내 직접 접속일 때만 채운다
  siteHost: string; // 앱 주소(app.jmotors.co.kr)
  dnsIp: string; // 앱 주소가 가리키는 IP
  certUntil: string; // 보안 접속 인증서가 끝나는 때(ISO)
  // 접속 방식 바꾸기·http 넘기기(대표 2026-11-22)
  http80: string; // ok = 공유기 80 이 열려 http:// 가 https:// 로 넘어감, closed = 안 열림, "" = 모름(터널)
  tunnelReady: boolean; // 터널 토큰이 있어 터널로 바꿀 수 있음
  cfReady: boolean; // 클라우드플레어 API 토큰이 있어 직접 접속으로 바꿀 수 있음
  // 이전 버전 되돌리기(대표 2026-12-02)
  kept: KeptVersion[]; // 서버에 보관된 버전(최근 것부터, 지금 버전 뺌)
  skip: string; // 되돌려서 예약 자동 올리기가 건너뛰는 버전(7자), 없으면 ""
  vault?: VaultStatus | null; // 도난 대비(데이터 암호화) 상태(대표 2026-12-10), 모르면 null
  buildFail?: BuildFail | null; // 새 버전 만들기 실패(대표 2026-12-23), 없으면 null
};
/** 새 버전 만들기 실패(대표 2026-12-23 "실패원인에 따라 재시도를 하든지 새버전을 받기 전까지 다시 올리지 못하게").
 *  kind: net 인터넷 · mem 메모리 · disk 저장 공간 · code 코드(그 버전 자체 문제). count = 같은 버전이 실패한 횟수 */
export type BuildFail = { ver: string; at: string; kind: "net" | "mem" | "disk" | "code" | "unknown"; count: number; tail: string[] };
export const BUILD_FAIL_KIND: Record<BuildFail["kind"], string> = { net: "인터넷 연결 문제", mem: "메모리 부족", disk: "저장 공간 부족", code: "새 버전 코드 문제", unknown: "까닭 모름" };
/** 실패 뒤 할 일. 인터넷·메모리(일시적)는 처음 한 번 10분 뒤 저절로 다시 해 본다. 그 밖이거나 두 번째 실패면
 *  GitHub 맨 끝이 아직 그 버전인 동안 올리기를 막는다(더 새 버전이 나오면 풀림) */
export function buildFailState(st: Pick<ServerStatus, "latest" | "version" | "buildFail"> | null, now: number) {
  const bf = st?.buildFail ?? null;
  if (!bf || !st?.latest || bf.ver !== st.latest || st.version === st.latest) return null;
  const retry = (bf.kind === "net" || bf.kind === "mem" || bf.kind === "unknown") && bf.count < 2;
  const retryAt = retry ? new Date(Date.parse(bf.at) + 10 * 60_000).toISOString() : null;
  return { ...bf, label: BUILD_FAIL_KIND[bf.kind], retry, retryAt, blocked: !retry, ago: Math.max(0, Math.floor((now - Date.parse(bf.at)) / 60_000)) };
}
function cleanBuildFail(x: unknown): BuildFail | null {
  if (!x || typeof x !== "object") return null;
  const o = x as Record<string, unknown>;
  const ver = String(o.ver ?? "");
  const at = String(o.at ?? "");
  if (!/^[0-9a-f]{7}$/.test(ver) || !Number.isFinite(Date.parse(at))) return null;
  const kind = (["net", "mem", "disk", "code", "unknown"] as const).find((k) => k === o.kind) ?? "code";
  const tail = (Array.isArray(o.tail) ? o.tail : []).slice(-40).map((l) => String(l ?? "").slice(0, 300));
  return { ver, at: new Date(at).toISOString(), kind, count: Math.max(1, Math.min(99, Math.floor(Number(o.count) || 1))), tail };
}
/** 서버에 보관된 버전 하나. newer = 지금보다 새 버전(되돌린 뒤 다시 앞으로 갈 때).
 *  dbChanges = 이 버전 뒤로 들어간 DB 변경 수, caution = 그중 값을 바꾼 변경(되돌리면 이전 버전이 모르는 값이 남을 수 있음) */
export type KeptVersion = { sha: string; label: string; at: string; newer: boolean; dbChanges: number; caution: string[] };
export type RollbackRequest = { to: string; toLabel: string; from: string; reason: string; at: string; by: string | null; taken: string | null };
export type RollbackResult = { at: string; ok: boolean; to: string; message: string };
export type AccessMode = "direct" | "tunnel";
export const MODE_LABEL: Record<AccessMode, string> = { direct: "국내 직접 접속", tunnel: "클라우드플레어 터널" };
export type ModeRequest = { to: AccessMode; at: string; by: string | null; taken: string | null };
export type ModeResult = { at: string; ok: boolean; to: AccessMode; message: string };
/** 인증서 남은 날(모르면 null) */
export function certDays(st: { certUntil?: string } | null, now = Date.now()) {
  const t = st?.certUntil ? Date.parse(st.certUntil) : NaN;
  return Number.isFinite(t) ? Math.floor((t - now) / 86400_000) : null;
}
/** 주소 자동 고치기 상태 줄(대표 2026-12-07 "진행하라"): 지금 상태만 보인다. 정상이면 '마지막 확인 ○ 정상', 지금 실패 중이면 '실패 중'.
 *  지난 실패는 오류 기록(설정 › 서버 › 오류 기록)과 아래 '앱 주소 자동 고치기 기록'에서 본다. 5분마다 확인하므로 15분 넘게 소식이 없으면 그것도 알린다 */
export function ddnsStatusLabel(last: string | undefined, mode: string, now = Date.now()): { text: string; bad: boolean } {
  if (mode !== "direct") return { text: "-", bad: false };
  const m = /^(\d{4}-\d{2}-\d{2}) (\d{2}:\d{2}) (ok|fail)\s*(.*)$/.exec((last ?? "").trim());
  if (!m) return { text: "확인 기록 없음(새 버전을 올린 뒤 5분 안에 보입니다)", bad: false };
  const [, day, hm, kind, msg] = m;
  const at = `${day.slice(5)} ${hm}`;
  const ageMin = (now - Date.parse(`${day}T${hm}:00+09:00`)) / 60_000;
  const stale = Number.isFinite(ageMin) && ageMin > 15 ? ` · ${Math.floor(ageMin)}분째 확인 없음` : "";
  if (kind === "fail") return { text: `실패 중: ${msg || "까닭 모름"}(${at} 확인)${stale}`, bad: true };
  return { text: `마지막 확인 ${at} 정상${msg ? ` · ${msg}` : ""}${stale}`, bad: !!stale };
}
/** 마지막 백업 줄을 쉬운 말로(대표 2026-12-07 "제안대로"): "2026-12-07 03:00 ok=1 DB 784K, 파일 916M" → "2026-12-07 03:00 성공 · 데이터베이스 784K, 파일 916M" */
export function backupLabel(line: string): string {
  const m = /^(\S+ \S+) ok=([01])\s*(.*)$/.exec(line.trim());
  if (!m) return line;
  const msg = m[3].replace(/\bDB\b/g, "데이터베이스").replace(/Object Storage/g, "오라클 보관소");
  return `${m[1]} ${m[2] === "1" ? "성공" : "실패"}${msg ? ` · ${msg}` : ""}`;
}
/** 서버 프로그램 이름·상태를 쉬운 말로(대표 2026-12-07 "프로그램은 한글로"). 미니 PC 가 보내는 원문 "app running, db running(healthy)" 을 바꾼다 */
const SERVICE_NAME: Record<string, string> = { app: "앱", db: "데이터베이스", caddy: "접속 관문", clamav: "바이러스 검사", jobs: "예약 작업", tunnel: "클라우드플레어 터널" };
const SERVICE_STATE: Record<string, string> = { exited: "멈춤", dead: "멈춤", paused: "일시 정지", restarting: "다시 켜는 중", created: "안 켜짐", removing: "지우는 중" };
const SERVICE_HEALTH: Record<string, string> = { healthy: "정상", unhealthy: "이상 있음", starting: "켜는 중" };
export function servicesLabel(services: string): string {
  return services
    .split(",")
    .map((x) => x.trim())
    .filter(Boolean)
    .map((x) => {
      const m = /^(\S+)\s+(\S+?)(?:\((\w+)\))?$/.exec(x);
      if (!m) return x;
      const [, name, state, health] = m;
      const label = SERVICE_NAME[name] ?? name;
      // 돌고 있으면 '정상'(건강 검사가 있으면 그 결과: 이상 있음·켜는 중)
      const word = state === "running" ? (health ? SERVICE_HEALTH[health] ?? health : "정상") : SERVICE_STATE[state] ?? state;
      return `${label} ${word}`;
    })
    .join(" · ");
}
/** UPS 상태를 쉬운 말로(대표 2026-12-09 '개발 용어 쉬운 말로'). 미니 PC 는 apcaccess 원문 "ONLINE, 배터리 100%" 를 보낸다 */
const UPS_STATE: Record<string, string> = { ONLINE: "전기 정상", ONBATT: "정전, 배터리로 동작", CHARGING: "충전 중", LOWBATT: "배터리 부족", COMMLOST: "UPS와 연결 끊김", SHUTTING: "끄는 중", OVERLOAD: "전기를 너무 많이 씀", REPLACEBATT: "배터리 교체 필요", CAL: "배터리 점검 중", TRIM: "전압 높음(낮춰 줌)", BOOST: "전압 낮음(높여 줌)", NOBATT: "배터리 없음" };
export function upsLabel(ups: string): string {
  const m = /^([A-Z ]+?)(,.*)?$/.exec(ups.trim());
  if (!m) return ups;
  const words = m[1].split(/\s+/).filter(Boolean).map((w) => UPS_STATE[w] ?? w);
  return words.join(" · ") + (m[2] ?? "");
}
/** 인터넷 주소 자동 고치기(DDNS, 대표 2026-11-21): ddns.log 한 줄. kind: changed 바뀜·고침 · fail 실패 */
export type DdnsEvent = { at: string; kind: "changed" | "fail"; message: string };
/** 24시간 흐름(5분 칸). 미니 PC 가 1분마다 알려 온 값을 칸마다 모은다 */
export type Sample = { t: string; reqs: number; errors: number; msSum: number; msN: number; p95: number; rx: number; tx: number; sec: number; cpu: number; mem: number; app: number };
const SLOT_MS = 5 * 60_000;
const SERIES_MAX = 288;
export function addSample(series: Sample[], st: ServerStatus, now: Date): Sample[] {
  const t = new Date(Math.floor(now.getTime() / SLOT_MS) * SLOT_MS).toISOString();
  const keep = series.filter((x) => Date.parse(x.t) > now.getTime() - 24 * 3600_000 && x.t !== t);
  const cur: Sample = series.find((x) => x.t === t) ?? { t, reqs: -1, errors: 0, msSum: 0, msN: 0, p95: -1, rx: -1, tx: -1, sec: 0, cpu: -1, mem: -1, app: -1 };
  const n = { ...cur };
  if (st.reqs >= 0) {
    n.reqs = Math.max(0, n.reqs) + st.reqs;
    n.errors += Math.max(0, st.errors);
    if (st.avgMs >= 0 && st.reqs > 0) (n.msSum += st.avgMs * st.reqs), (n.msN += st.reqs);
  }
  if (st.p95Ms >= 0) n.p95 = Math.max(n.p95, st.p95Ms);
  if (st.rxBytes >= 0 && st.txBytes >= 0 && st.netSec > 0) (n.rx = Math.max(0, n.rx) + st.rxBytes), (n.tx = Math.max(0, n.tx) + st.txBytes), (n.sec += st.netSec);
  if (st.cpuPct >= 0) n.cpu = Math.max(n.cpu, st.cpuPct);
  if (st.memPct >= 0) n.mem = Math.max(n.mem, st.memPct);
  if (st.appMs >= 0) n.app = Math.max(n.app, st.appMs);
  return [...keep, n].sort((a, b) => a.t.localeCompare(b.t)).slice(-SERIES_MAX);
}
/** 오늘(서울) 합계와 지금 속도 */
export function trafficSummary(st: ServerStatus | null, series: Sample[], now = Date.now()) {
  const day = new Date(now + 9 * 3600_000).toISOString().slice(0, 10);
  const today = series.filter((x) => new Date(Date.parse(x.t) + 9 * 3600_000).toISOString().slice(0, 10) === day);
  const sum = (k: "reqs" | "errors" | "rx" | "tx") => (today.some((x) => x[k] >= 0) ? today.reduce((a, x) => a + Math.max(0, x[k]), 0) : -1);
  const bps = (b: number | undefined) => (st && b != null && b >= 0 && st.netSec > 0 ? Math.round((b * 8) / st.netSec) : -1);
  return { todayReqs: sum("reqs"), todayErrors: sum("errors"), todayRx: sum("rx"), todayTx: sum("tx"), rxBps: bps(st?.rxBytes), txBps: bps(st?.txBytes) };
}

export type Health = { level: "ok" | "warn" | "danger"; reasons: string[] };
/** 한눈 상태: 위험(빨강)·주의(노랑)·정상(초록)과 이유. 팬 없는 미니 PC 라 온도를 특히 본다 */
export function serverHealth(st: (ServerStatus & { at?: string }) | null, silentMin: number | null, now = Date.now()): Health {
  const danger: string[] = [];
  const warn: string[] = [];
  if (!st) return { level: "danger", reasons: ["서버가 아직 상태를 알려 오지 않았습니다"] };
  if (silentMin != null && silentMin > SILENT_MIN) danger.push(`서버 소식이 ${silentMin}분째 없습니다`);
  const svc = st.services || "";
  for (const name of ["app", "db"]) if (svc && !new RegExp(`\\b${name} running(?!\\(unhealthy)`).test(svc)) danger.push(name === "app" ? "앱 프로그램이 멈췄습니다" : "DB 프로그램이 멈췄습니다");
  if (/ONBATT/i.test(st.ups)) danger.push("정전: UPS 배터리로 돌고 있습니다");
  const n = (x: unknown) => (typeof x === "number" && x >= 0 ? x : null);
  const t = n(st.cpuTemp);
  if (t != null && t >= 90) danger.push(`CPU 온도 ${t}℃(너무 뜨거움)`);
  else if (t != null && t >= 80) warn.push(`CPU 온도 ${t}℃(높음)`);
  if (st.ssdOk === false) danger.push("SSD 자체 진단 실패: 곧 고장 날 수 있습니다");
  const life = n(st.ssdLife);
  if (life != null && life <= 10) danger.push(`SSD 수명 ${life}% 남음`);
  else if (life != null && life <= 30) warn.push(`SSD 수명 ${life}% 남음`);
  const st2 = n(st.ssdTemp);
  if (st2 != null && st2 >= 70) warn.push(`SSD 온도 ${st2}℃(높음)`);
  const dp = n(st.diskPct);
  if (dp != null && dp >= 95) danger.push(`SSD 공간 ${dp}% 사용(거의 꽉 참)`);
  else if (dp != null && dp >= 85) warn.push(`SSD 공간 ${dp}% 사용`);
  const mp = n(st.memPct);
  if (mp != null && mp >= 95) warn.push(`메모리 ${mp}% 사용`);
  const cp = n(st.cpuPct);
  if (cp != null && cp >= 90) warn.push(`CPU ${cp}% 사용(바쁨)`);
  // 응답 속도(대표 2026-11-20): 실제 접속의 느린 쪽이 3초 넘거나, 서버 오류가 잦으면 주의
  const p95 = n(st.p95Ms);
  if (p95 != null && p95 >= 3000) warn.push(`화면 열기 느림(느린 쪽 ${(p95 / 1000).toFixed(1)}초)`);
  const app = n(st.appMs);
  if (app != null && app >= 3000) warn.push(`앱 응답 느림(${(app / 1000).toFixed(1)}초)`);
  const er = n(st.errors), rq = n(st.reqs);
  if (er != null && rq != null && er >= 5 && er * 20 >= rq) warn.push(`서버 오류 잦음(최근 1분 ${er}건)`);
  // 도메인: 앱 주소가 옛 인터넷 주소를 가리키거나, 인증서가 곧 끝나는데 갱신이 안 됨
  if (st.dnsIp && st.publicIp && st.dnsIp !== st.publicIp) warn.push(`앱 주소가 옛 인터넷 주소(${st.dnsIp})를 가리킴: 밖에서 안 열릴 수 있음`);
  const cd = certDays(st, now);
  if (cd != null && cd < 3) danger.push(`보안 접속 인증서 ${cd < 0 ? "만료됨" : `${cd}일 남음`}`);
  else if (cd != null && cd < 14) warn.push(`보안 접속 인증서 ${cd}일 남음(저절로 갱신되지 않음)`);
  if (st.rebootNeeded) warn.push("보안 업데이트 뒤 다시 켜야 합니다(새벽 4시에 저절로)");
  if (danger.length) return { level: "danger", reasons: [...danger, ...warn] };
  if (warn.length) return { level: "warn", reasons: warn };
  return { level: "ok", reasons: [] };
}
/** 병합된 변경 하나(PR 번호·제목) */
export type Change = { pr: number | null; title: string; label?: string };
/** 업데이트 이력 한 줄. how: nightly 예약 자동 · button 앱의 '지금 올리기' · terminal 미니 PC 터미널 */
export type UpdateEvent = { at: string; how: string; ok: boolean; from: string; to: string; fromLabel?: string; toLabel?: string; message: string; changes: Change[] };
/** 날짜 버전(대표 2026-11-20): 26.11.20-7 = 그날 7번째 병합. 미니 PC 가 git 병합 순서로 매긴다 */
const cleanLabel = (x: unknown) => (/^\d{2}\.\d{2}\.\d{2}-\d{1,4}$/.test(String(x ?? "")) ? String(x) : "");
export const HOW_LABEL: Record<string, string> = {
  nightly: "예약 자동",
  button: "앱에서 지금 올리기",
  terminal: "미니 PC 터미널",
  rollback: "앱에서 되돌림",
  "auto-rollback": "열리지 않아 저절로 되돌림",
  "rollback-terminal": "미니 PC 터미널에서 되돌림",
};
const HOWS = Object.keys(HOW_LABEL);
export const isRollback = (how: string) => how.includes("rollback");
const HISTORY_MAX = 200;
export type UpdateRequest = { at: string; by: string | null; taken: string | null; fromVersion?: string };
export type UpdateResult = { at: string; ok: boolean; message: string };
/** 자동 올리기(대표 2026-11-20): 켜면 매일 정한 시각에 새 버전을 올린다. 기본 켬·21:30 */
export type AutoUpdate = { on: boolean; time: string };
export const AUTO_DEFAULT: AutoUpdate = { on: true, time: "21:30" };
const autoText = (a: AutoUpdate) => (a.on ? `매일 ${a.time}에 저절로 올라갑니다` : "자동 올리기는 꺼져 있습니다");
/** 새 버전 올리기 진행 단계(대표 2026-11-20 '진행 바'). 미니 PC 가 지금 도는 프로그램으로 알아내 알려 준다 */
export const STAGES = ["새 버전 받기", "올리기 전 백업", "새 버전 만들기", "바꿔 끼우기", "열리는지 확인", "정리"] as const;
const STAGE_START = [0, 5, 15, 85, 93, 98];
const STAGE_WIDTH = [5, 10, 70, 8, 5, 2];
const STAGE_SEC = [20, 30, 300, 20, 30, 10];
export type Progress = { stage: number; stageAt: string };
/** 진행률(%): 단계 시작점 + 그 단계에서 지난 시간/보통 걸리는 시간(만들기는 지난번 걸린 시간). 단계 안에서는 95%에서 멈춘다 */
export function progressPct(stage: number, stageSec: number, lastBuildSec?: number | null) {
  const i = Math.max(0, Math.min(STAGES.length - 1, stage));
  const expect = i === 2 && lastBuildSec && lastBuildSec > 30 ? lastBuildSec : STAGE_SEC[i];
  return Math.round(STAGE_START[i] + STAGE_WIDTH[i] * Math.min(0.95, Math.max(0, stageSec) / expect));
}
type Data = {
  progress?: Progress | null;
  series?: Sample[];
  ddns?: DdnsEvent[];
  lastBuildSec?: number | null;
  modeReq?: ModeRequest | null;
  modeResult?: ModeResult | null;
  rollbackReq?: RollbackRequest | null;
  rollbackResult?: RollbackResult | null;
  auto?: AutoUpdate; status?: ServerStatus & { at: string }; request?: UpdateRequest | null; result?: UpdateResult | null; history?: UpdateEvent[] };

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

/** 30분 넘게 소식이 없으면 끊긴 것으로 본다(미니 PC 꺼짐·자택 인터넷 끊김·agent 미설치) */
export const SILENT_MIN = 30;
export async function serverOpsView(db: Db, now = Date.now()) {
  const d = await load(db);
  const at = d.status?.at ? Date.parse(d.status.at) : 0;
  const silentMin = at ? Math.floor((now - at) / 60_000) : null;
  const req = d.request ?? null;
  // 요청했는데 15분이 지나도 안 가져갔으면 막지 않고 다시 누를 수 있게
  const pending = !!req && !req.taken && now - Date.parse(req.at) < 15 * 60_000;
  const running = !!req?.taken && (!d.result || Date.parse(d.result.at) < Date.parse(req.taken)) && now - Date.parse(req.taken) < 30 * 60_000;
  const pg = running && d.progress ? d.progress : null;
  const progress = pg
    ? { stage: pg.stage, label: STAGES[pg.stage] ?? "", pct: progressPct(pg.stage, (now - Date.parse(pg.stageAt)) / 1000, d.lastBuildSec), sinceMin: Math.floor((now - Date.parse(req!.taken!)) / 60_000) }
    : null;
  const series = d.series ?? [];
  // 새 버전이 없으면 올릴 것이 없다(대표 2026-11-20). 미니 PC 가 1분마다 GitHub 끝 번호를 보므로 최신인지 바로 안다
  const upToDate = !!d.status?.latest && d.status.behind === 0;
  // 접속 방식 바꾸기: 요청 뒤 15분 안 가져감 = 기다림, 가져간 뒤 20분 안 결과 없음 = 바꾸는 중
  const mr = d.modeReq ?? null;
  const modePending = !!mr && !mr.taken && now - Date.parse(mr.at) < 15 * 60_000;
  const modeRunning = !!mr?.taken && (!d.modeResult || Date.parse(d.modeResult.at) < Date.parse(mr.taken)) && now - Date.parse(mr.taken) < 20 * 60_000;
  const mode = { req: mr, pending: modePending, running: modeRunning, result: d.modeResult ?? null };
  // 이전 버전 되돌리기: 요청 뒤 15분 안 가져감 = 기다림, 가져간 뒤 15분 안 결과 없음 = 되돌리는 중
  const rr = d.rollbackReq ?? null;
  const rbPending = !!rr && !rr.taken && now - Date.parse(rr.at) < 15 * 60_000;
  const rbRunning = !!rr?.taken && (!d.rollbackResult || Date.parse(d.rollbackResult.at) < Date.parse(rr.taken)) && now - Date.parse(rr.taken) < 15 * 60_000;
  const st = d.status ?? null;
  // 되돌린 버전을 건너뛰는 중: GitHub 맨 끝이 아직 그 버전일 때만(그 뒤로 새 버전이 나오면 자동 올리기가 다시 올린다)
  const skipping = !!st?.skip && !!st.latest && st.skip.startsWith(st.latest) && st.version !== st.latest;
  const rollback = { req: rr, pending: rbPending, running: rbRunning, result: d.rollbackResult ?? null, kept: st?.kept ?? [], skipping };
  const buildFail = buildFailState(st, now);
  return { buildFail, rollback, mode, ddns: d.ddns ?? [], upToDate, series, traffic: trafficSummary(d.status ?? null, series, now), progress, health: serverHealth(d.status ?? null, silentMin, now), auto: d.auto ?? AUTO_DEFAULT, history: (d.history ?? []).map((e) => ({ ...e, changes: e.changes.filter((c) => isChangeTitle(c.title)) })), status: d.status ?? null, silentMin, silent: silentMin == null || silentMin > SILENT_MIN, request: req, pending, running, result: d.result ?? null };
}

/** 대표만. 자동 올리기 켜기·끄기와 시각 */
export async function setAutoUpdate(db: Db, actor: Actor, input: { on: boolean; time: string }) {
  if (!actor.roles.includes("owner")) throw new UserError("자동 올리기 설정은 대표만 합니다");
  const time = input.time.trim();
  if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(time)) throw new UserError("시각을 00:00~23:59 사이로 넣어 주세요");
  const d = await load(db);
  const auto: AutoUpdate = { on: input.on, time };
  await save(db, { ...d, auto }, actor.id);
  await writeAudit(db, { actorId: actor.id, action: "server.auto_set", entityType: "app_config", entityId: KEY, before: d.auto ?? AUTO_DEFAULT, after: auto });
  return auto;
}

/** 대표만. '지금 새 버전 올리기' */
export async function requestUpdate(db: Db, actor: Actor, now = new Date()) {
  if (!actor.roles.includes("owner")) throw new UserError("새 버전 올리기는 대표만 합니다");
  if (await standbyIsOwner(db)) throw new UserError("지금은 대기 서버가 앱을 맡고 있어 새 버전을 올리지 않습니다. 본래 서버로 전환한 뒤 올려 주세요");
  const v = await serverOpsView(db, now.getTime());
  if (v.pending) throw new UserError("이미 요청했습니다. 서버가 몇 초 안에 가져갑니다");
  if (v.running) throw new UserError("지금 새 버전을 올리는 중입니다. 끝나면 이 화면에 저절로 뜹니다");
  if (v.upToDate) throw new UserError("이미 최신 버전이라 올릴 것이 없습니다");
  if (v.buildFail?.blocked) throw new UserError(`이 버전(${v.buildFail.ver})은 만들기에 실패해(${v.buildFail.label}) 막아 두었습니다. 더 새 버전이 나오면 올릴 수 있습니다`);
  if (v.buildFail?.retry) throw new UserError("방금 만들기에 실패해 10분 뒤 저절로 한 번 더 해 봅니다. 그 뒤에 보세요");
  if (v.rollback.pending || v.rollback.running) throw new UserError("이전 버전으로 되돌리는 중입니다. 끝난 뒤 눌러 주세요");
  const d = await load(db);
  const request: UpdateRequest = { at: now.toISOString(), by: actor.id, taken: null };
  await save(db, { ...d, request }, actor.id);
  await writeAudit(db, { actorId: actor.id, action: "server.update_request", entityType: "app_config", entityId: KEY, after: request });
  return request;
}

/** 대표만. 접속 방식 바꾸기(대표 2026-11-22). 미니 PC 가 몇 초 안에 받아 direct.sh 를 돌린다. 안 되면 원래 방식으로 저절로 돌아간다 */
export async function requestModeChange(db: Db, actor: Actor, to: string, now = new Date()) {
  if (!actor.roles.includes("owner")) throw new UserError("접속 방식 바꾸기는 대표만 합니다");
  if (await standbyIsOwner(db)) throw new UserError("지금은 대기 서버가 앱을 맡고 있어 접속 방식을 바꾸지 않습니다. 본래 서버로 전환한 뒤 해 주세요");
  if (to !== "direct" && to !== "tunnel") throw new UserError("알 수 없는 접속 방식입니다");
  const v = await serverOpsView(db, now.getTime());
  const st = v.status;
  if (!st || v.silent) throw new UserError("서버 소식이 끊겨 있어 바꿀 수 없습니다");
  if (st.mode === to) throw new UserError(`이미 ${MODE_LABEL[to]}입니다`);
  if (v.mode.pending || v.mode.running) throw new UserError("접속 방식을 바꾸는 중입니다. 끝나면 이 화면에 뜹니다");
  if (v.running || v.pending) throw new UserError("새 버전을 올리는 중입니다. 끝난 뒤 바꿔 주세요");
  if (v.rollback.pending || v.rollback.running) throw new UserError("이전 버전으로 되돌리는 중입니다. 끝난 뒤 바꿔 주세요");
  if (to === "tunnel" && !st.tunnelReady) throw new UserError("서버에 터널 토큰이 없어 터널로 바꿀 수 없습니다(서버 설명서 3단계)");
  if (!st.cfReady) throw new UserError("서버에 클라우드플레어 API 토큰이 없습니다. 설정 › 도메인에서 먼저 넣어 주세요");
  const d = await load(db);
  const modeReq: ModeRequest = { to, at: now.toISOString(), by: actor.id, taken: null };
  await save(db, { ...d, modeReq }, actor.id);
  await writeAudit(db, { actorId: actor.id, action: "server.mode_request", entityType: "app_config", entityId: KEY, before: { mode: st.mode }, after: modeReq });
  return modeReq;
}

/** 대표만. 이전 버전으로 되돌리기(대표 2026-12-02). 앱 비밀번호를 다시 넣어야 한다.
 *  미니 PC 가 몇 초 안에 받아 보관해 둔 그 버전의 앱으로 바꿔 끼운다(1분 안). DB 는 그대로 둔다 */
export async function requestRollback(db: Db, actor: Actor, input: { to: string; password: string; reason?: string; confirm?: boolean }, now = new Date()) {
  if (!actor.roles.includes("owner")) throw new UserError("이전 버전으로 되돌리기는 대표만 합니다");
  if (await standbyIsOwner(db)) throw new UserError("지금은 대기 서버가 앱을 맡고 있어 되돌리지 않습니다. 본래 서버로 전환한 뒤 해 주세요");
  const [u] = await db.select({ hash: appUser.passwordHash }).from(appUser).where(eq(appUser.id, actor.id));
  if (!u || !verifySecret(String(input.password ?? ""), u.hash)) {
    await writeAudit(db, { actorId: actor.id, action: "server.rollback_auth_failed", entityType: "app_config", entityId: KEY, after: { to: input.to } });
    throw new UserError("앱 비밀번호가 맞지 않습니다");
  }
  const v = await serverOpsView(db, now.getTime());
  const st = v.status;
  if (!st || v.silent) throw new UserError("서버 소식이 끊겨 있어 되돌릴 수 없습니다");
  if (v.rollback.pending || v.rollback.running) throw new UserError("이미 되돌리는 중입니다. 끝나면 이 화면에 뜹니다");
  if (v.pending || v.running) throw new UserError("새 버전을 올리는 중입니다. 끝난 뒤 되돌려 주세요(올린 새 버전이 열리지 않으면 저절로 되돌립니다)");
  if (v.mode.pending || v.mode.running) throw new UserError("접속 방식을 바꾸는 중입니다. 끝난 뒤 되돌려 주세요");
  const to = String(input.to ?? "").trim().slice(0, 7);
  const k = st.kept.find((x) => x.sha === to);
  if (!k) throw new UserError("서버에 보관된 버전이 아닙니다. 화면을 새로 열어 다시 골라 주세요");
  if (k.caution.length && !input.confirm) throw new UserError("이 버전 뒤로 DB 값을 바꾼 변경이 있습니다. 주의 내용을 읽고 확인 칸에 표시해 주세요");
  const d = await load(db);
  const rollbackReq: RollbackRequest = { to, toLabel: k.label, from: st.version, reason: s(input.reason, 200).trim(), at: now.toISOString(), by: actor.id, taken: null };
  await save(db, { ...d, rollbackReq }, actor.id);
  await writeAudit(db, { actorId: actor.id, action: "server.rollback_request", entityType: "app_config", entityId: KEY, before: { version: st.version, label: st.versionLabel }, after: { ...rollbackReq, dbChanges: k.dbChanges, caution: k.caution } });
  return rollbackReq;
}

const s = (x: unknown, n = 200) => String(x ?? "").replace(/[\u0000-\u001f]/g, " ").slice(0, n);
function cleanStatus(b: Record<string, unknown>): ServerStatus {
  return {
    host: s(b.host, 60),
    place: s(b.place, 10),
    mode: s(b.mode, 10),
    version: s(b.version, 12),
    versionLabel: cleanLabel(b.versionLabel),
    latestLabel: cleanLabel(b.latestLabel),
    latest: s(b.latest, 12),
    behind: Math.max(0, Math.min(9999, Number(b.behind) || 0)),
    lastUpdate: s(b.lastUpdate),
    lastBackup: s(b.lastBackup),
    disk: s(b.disk, 80),
    backupDisk: s(b.backupDisk, 80),
    memory: s(b.memory, 80),
    uptime: s(b.uptime, 80),
    lanIp: s(b.lanIp, 60),
    publicIp: s(b.publicIp, 60),
    services: s(b.services, 300),
    ups: s(b.ups, 80),
    lastRestore: s(b.lastRestore),
    offsite: s(b.offsite, 10),
    ddnsLast: s(b.ddnsLast, 300),
    pending: cleanChanges(b.pending),
    cpuPct: num(b.cpuPct, 100),
    cpuTemp: num(b.cpuTemp, 150),
    memPct: num(b.memPct, 100),
    diskPct: num(b.diskPct, 100),
    ssdLife: num(b.ssdLife, 100),
    ssdTemp: num(b.ssdTemp, 150),
    ssdOk: b.ssdOk !== false,
    rebootNeeded: b.rebootNeeded === true,
    bootAt: s(b.bootAt, 20),
    appMs: num(b.appMs, 600_000),
    reqs: num(b.reqs, 10_000_000),
    errors: num(b.errors, 10_000_000),
    avgMs: num(b.avgMs, 600_000),
    p95Ms: num(b.p95Ms, 600_000),
    rxBytes: num(b.rxBytes, 1e13),
    txBytes: num(b.txBytes, 1e13),
    netSec: num(b.netSec, 3600),
    siteHost: s(b.siteHost, 120),
    dnsIp: /^[0-9.]{7,15}$/.test(String(b.dnsIp ?? "")) ? String(b.dnsIp) : "",
    certUntil: /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}Z$/.test(String(b.certUntil ?? "")) ? String(b.certUntil) : "",
    http80: b.http80 === "ok" || b.http80 === "closed" ? b.http80 : "",
    tunnelReady: b.tunnelReady === true,
    cfReady: b.cfReady === true,
    kept: cleanKept(b.kept),
    skip: /^[0-9a-f]{7,40}$/.test(String(b.skip ?? "")) ? String(b.skip).slice(0, 7) : "",
    vault: cleanVault(b.vault),
    buildFail: cleanBuildFail(b.buildFail),
  };
}
function cleanKept(x: unknown): KeptVersion[] {
  return (Array.isArray(x) ? x : [])
    .slice(0, 5)
    .map((k) => {
      const o = (k ?? {}) as Record<string, unknown>;
      return {
        sha: /^[0-9a-f]{7}$/.test(String(o.sha ?? "")) ? String(o.sha) : "",
        label: cleanLabel(o.label),
        at: /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/.test(String(o.at ?? "")) ? String(o.at) : "",
        newer: o.newer === true,
        dbChanges: Math.max(0, Math.min(999, Math.floor(Number(o.dbChanges) || 0))),
        caution: (Array.isArray(o.caution) ? o.caution : []).slice(0, 10).map((c) => s(c, 80)).filter(Boolean),
      };
    })
    .filter((k) => k.sha);
}
function num(x: unknown, max: number) {
  const v = Number(x);
  return Number.isFinite(v) && v >= 0 && v <= max ? Math.round(v) : -1;
}
/** 커밋 꼬리말(Co-Authored-By·Claude-Session 등)·충돌 메모(#)는 변경 이름이 아니다(대표 2026-11-21 '업데이트 이력에 이게 뭐야?') */
const TRAILER = /^(#|[A-Za-z][A-Za-z-]*-By:|Claude-Session:|Signed-off-by:)/i;
export const isChangeTitle = (t: string) => !!t && !TRAILER.test(t.trim());
function cleanChanges(x: unknown): Change[] {
  return (Array.isArray(x) ? x : []).slice(0, 40).map((c) => {
    const o = (c ?? {}) as Record<string, unknown>;
    const pr = Number(o.pr);
    return { pr: Number.isInteger(pr) && pr > 0 ? pr : null, title: s(o.title, 200), label: cleanLabel(o.label) };
  }).filter((c) => isChangeTitle(c.title));
}
function cleanEvent(x: unknown): UpdateEvent | null {
  const o = (x ?? {}) as Record<string, unknown>;
  const at = s(o.at, 20);
  if (!/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/.test(at)) return null;
  return { at, how: HOWS.includes(String(o.how)) ? String(o.how) : "nightly", ok: o.ok === true, from: s(o.from, 12), to: s(o.to, 12), fromLabel: cleanLabel(o.fromLabel), toLabel: cleanLabel(o.toLabel), message: s(o.message, 300), changes: cleanChanges(o.changes) };
}

/** 미니 PC agent 가 1분마다 부른다(그 사이 5초마다 poll 로 요청만 묻는다). status 가 있으면 저장, result 가 있으면 올리기 결과 저장.
 *  돌려주는 update=true 면 agent 가 update.sh 를 돌린다(요청은 가져간 것으로 표시) */
export async function agentReport(
  db: Db,
  body: { status?: Record<string, unknown>; rollbackResult?: { ok?: unknown; to?: unknown; message?: unknown }; result?: { ok?: unknown; message?: unknown }; events?: unknown[]; progress?: { stage?: unknown }; labels?: Record<string, unknown>; poll?: unknown; serverErrors?: unknown[]; hot?: unknown; krRanges?: unknown; ddns?: unknown[]; domainInfo?: unknown; cfTokenResult?: unknown; modeResult?: { ok?: unknown; to?: unknown; message?: unknown }; vaultResult?: unknown; rebootResult?: unknown; standby?: unknown; standbyResult?: unknown; standbyTunnelResult?: unknown },
  now = new Date(),
) {
  // 짧은 확인(대표 2026-11-20 "1분 기다림이 왜 필요한가"): 미니 PC 가 1분 사이사이 5초마다 올리기 요청만 묻는다.
  // 요청이 없으면 아무것도 저장하지 않고 바로 답한다
  // 도난 대비 시작은 상태 보고·짧은 확인의 답으로만 넘긴다(도메인·이력 같은 곁가지 보고의 답은 agent 가 읽지 않으므로)
  const canGo = !!body.poll || !!body.status;
  if (body.poll) {
    const p = await load(db);
    const r = p.request;
    const m = p.modeReq;
    const modeWaiting = !!m && !m.taken && now.getTime() - Date.parse(m.at) < 15 * 60_000;
    const rb = p.rollbackReq;
    const rbWaiting = !!rb && !rb.taken && now.getTime() - Date.parse(rb.at) < 15 * 60_000;
    if ((!r || r.taken || now.getTime() - Date.parse(r.at) >= 60 * 60_000) && !modeWaiting && !rbWaiting && !(await vaultDue(db, now)) && !(await rebootDue(db, now)) && !(await standbyDue(db, now))) return { update: false, auto: p.auto ?? AUTO_DEFAULT };
    body = {};
  }
  // 서버 오류(대표 2026-11-20 '오류 기록'): 미니 PC 가 앱·DB·관문·시스템 출력에서 고른 오류 줄. 한 번에 50줄까지
  if (Array.isArray(body.serverErrors))
    for (const x of body.serverErrors.slice(0, 50)) {
      const o = (x ?? {}) as Record<string, unknown>;
      const at = Date.parse(String(o.at ?? ""));
      await recordErrorSafe(db, { kind: ["server", "db", "caddy", "system"].includes(String(o.kind)) ? String(o.kind) : "system", message: String(o.message ?? ""), detail: String(o.detail ?? "") }, Number.isFinite(at) && Math.abs(at - now.getTime()) < 86400_000 ? new Date(at) : now);
    }
  // 공격 대책(대표 2026-11-21): 주소별 폭주·취약점 찾기, 국내 주소 목록
  if (body.hot) await noteHotIps(db, body.hot, now);
  if (body.krRanges) await saveKrRanges(db, body.krRanges, now);
  // 설정 › 도메인(대표 2026-11-21): 만료일·네임서버·토큰 상태, 토큰 바꾸기 결과
  await domainReport(db, body, now);
  // 테크베이 상품화 접수 감시(대표 2026-12-03): 1분 보고마다 불러 보되, 켜져 있고 감시 시간·간격이 맞을 때만 읽는다.
  // 기다리지 않는다(보고 답이 늦어지지 않게). 모듈끼리 서로 부르는 고리를 피하려 동적으로 불러온다
  void import("@/modules/partner/service").then((m) => m.techbayWatchTick(db, now)).catch(() => {});
  // 입고완료 뒤 관제에서 차량 정보 채우기(대표 2026-12-04): 설정 간격마다, 대상 차가 있을 때만 읽는다
  void import("@/modules/partner/rsc-service").then((m) => m.rscFillTick(db, now)).catch(() => {});
  // 지난 테크베이 차 관제 도장 정보 채우기(대표 2026-12-18): 안 받은 차가 있을 때만 5분마다 몇 대씩, 다 보면 멈춤
  void import("@/modules/partner/rsc-service").then((m) => m.rscPaintBackfillTick(db, now)).catch(() => {});
  // 차종 표 짝짓기(대표 2026-12-20): 짝 없는 차를 10분마다 차종 표에 잇는다
  void import("@/modules/customer/models").then((m) => m.modelLinkTick(db, now)).catch(() => {});
  // 상품화 차량 정보로 지난 테크베이 차 빈 칸 채우기(대표 2026-12-15): 켜져 있고 남은 차가 있을 때만, 상품화 상태 읽기 간격마다 몇 대씩
  void import("@/modules/partner/techbay-car").then((m) => m.carFillTick(db, now)).catch(() => {});
  // 작업장 결과보고서 → 상품화 앱 보내기(대표 2026-12-10): 설정이 켜져 있고 보낼 차례가 있을 때만
  void import("@/modules/repair/work-report-send").then((m) => m.workReportSendTick(db, now)).catch(() => {});
  // 다른 차 사진 찾기(번호판 판독, 대표 2026-12-13): 한 번에 한 장씩, 1분에 20초 안에서만
  void import("@/modules/repair/plate-check").then((m) => m.plateTick(db, now)).catch(() => {});
  // 담당 미정 공정 자동 배정(대표 2026-12-05): 10분마다, 자동 지시서가 켜져 있을 때만
  void import("@/modules/repair/work").then((m) => m.fillUnassignedTick(db, now)).catch(() => {});
  // 진단 번호 작업 다시 맞추기(대표 2026-12-15): 판 교환 아닌 부품 낱말이 바뀌었거나 새 버전일 때 한 번
  void import("@/modules/repair/work-sync").then((m) => m.worksResyncTick(db)).catch(() => {});
  // 차종별 배운 줄 처음 채우기(대표 2026-12-24 '12월 손으로 더한 줄로'): 새 버전 뒤 한 번
  void import("@/modules/repair/estimate").then((m) => m.learnedFill(db)).catch(() => {});
  // 공정 칸 표준 시간 = 지금 공임 기준표(대표 2026-12-18): 기준표가 바뀌면 모든 칸, 아니면 진행 중 칸만
  void import("@/modules/repair/std-time").then((m) => m.stdSyncTick(db, now)).catch(() => {});
  // 끝난 공정 칸 작업 시간 다시 재기(대표 2026-12-18 동시 작업 겹침·관제 달력 시간): 새 버전 뒤 한 번
  void import("@/modules/repair/cell-recalc").then((m) => m.recalcAllTick(db)).catch(() => {});
  // 직원 동의 대기로 남은 연장근무 지시 승인(대표 2026-12-19 "지시는 직원 동의 없이 진행")
  // 공장장 이름으로 올라가 대표 승인을 기다리는 연장 취소 문서 전결로 끝내기(대표 2026-12-23)
  // 지난 토요일 연장(지시·신청) 지우기(대표 2026-12-21 "토요일 근무는 기본급 포함", 소급): 새 버전 뒤 한 번
  // 연장수당 없는 직원(임원) 처음 값(대표 2026-12-21 허준수·정민섭): 아직 고른 적이 없을 때 한 번
  // 사업주(대표 2026-12-23): 처음 한 번 정민섭·계약서 월 임금으로 채우고, 사업주·계약서 관리·감독자는 연장수당 없는 직원 목록에서 뺌
  void import("@/modules/staff/people-basis-store").then((m) => m.seedNoOtPayTick(db, now).then(() => m.seedOwnerTick(db, now))).catch(() => {});
  void import("@/modules/staff/attendance").then((m) => m.approveWaitingOrders(db, now).then(() => m.satOtRetroTick(db, now)).then(() => m.overtimeCancelDirectTick(db, now))).catch(() => {});
  // 차체 탈거·장착 자동(대표 2026-12-22): 관제 따라가기 등 다른 길로 바뀐 칸도 1분 안에 차체 칸을 다시 정함
  void import("@/modules/repair/body-auto-store").then((m) => m.bodyAutoTick(db, now)).catch(() => {});
  // 칸이 모두 끝난 열린 작업 지시서 닫기(대표 2026-12-18 "실시간 적용"): 관제 읽기와 상관없이 1분 보고마다
  void import("@/modules/repair/work").then((m) => m.closeDoneWorkTick(db, now)).catch(() => {});
  // 약속 점검(대표 2026-12-25): 설정 › 서버 '약속 점검'에서 정한 시각에 하루 한 번
  void import("./promise-check").then((m) => m.promiseCheckTick(db, now)).catch(() => {});
  // 상품화 완료된 테크베이 차 합격·출고 자동(대표 2026-12-16, 설정 › 간소화): 대상 차가 있을 때만
  void import("@/modules/repair/techbay-auto-out").then((m) => m.techbayAutoOutTick(db, now)).catch(() => {});
  // 공정 칸 스스로 점검(대표 2026-12-14): 10분마다, 어긋난 차를 공장장에게 한 번씩만 알림
  void import("@/modules/repair/parts-task-store").then((m) => m.cellCheckTick(db, now)).catch(() => {});
  // 만들기만 되고 결재에 못 올라간 문서는 쓴 사람에게 한 번 알림(대표 2026-12-13). 10분마다
  void import("@/modules/approval/stuck").then((m) => m.stuckDraftTick(db, now)).catch(() => {});
  // 퇴사·사용 중지한 사람의 태블릿 얼굴 특징값 바로 지우기(대표 2026-12-11 얼굴 인식 동의: 퇴사하면 즉시 삭제)
  void import("@/modules/auth/face").then((m) => m.purgeFaceGone(db)).catch(() => {});
  // 파츠×작업(대표 2026-12-05): 아무도 안 잡은 칸 알림(10분마다), 관제 기록 학습(매일 새벽), 새 기준 소급(켜져 있고 아직 안 했으면 30건씩)
  void import("@/modules/repair/work").then((m) => m.claimAlertTick(db, now)).catch(() => {});
  // 맡겨 둔 최종 검사가 오래 기다리면 검사자·공장장에게(대표 2026-12-11 점검 ⑮). 알림은 한 건에 한 번
  void import("@/modules/repair/quick-inspect").then((m) => m.pendingQcTick(db, now)).catch(() => {});
  void import("@/modules/repair/parts-task-store").then((m) => m.partsLearnTick(db, now)).catch(() => {});
  // 고친 기록으로 자동 분류 배우기(대표 2026-12-07): 매일 새벽 3시 15분
  void import("@/modules/learn/classify-learn-store").then((m) => m.learnTick(db, now)).catch(() => {});
  void Promise.all([import("@/modules/repair/parts-convert"), import("@/modules/repair/work")])
    .then(async ([c, w]) => c.convertTick(db, await w.partsMode(db, now), now))
    .catch(() => {});
  // 테크베이 관제 따라 공정 진행(대표 2026-12-05, 읽기만): 설정 간격마다, 공정이 남은 테크베이 차가 있을 때만
  void import("@/modules/partner/rsc-follow").then((m) => m.rscFollowTick(db, now)).catch(() => {});
  void import("@/modules/partner/sync-health").then((m) => m.healthTick(db, now)).catch(() => {});
  // 로그인 만료 대비(대표 2026-12-15): 상품화 만료 며칠 전 알림, 관제 토큰 만료 전 새벽 다시 로그인
  void import("@/modules/partner/login-expiry").then((m) => m.loginExpiryTick(db, now)).catch(() => {});
  // 상품화 앱·관제 주소 바뀜 자동 대처(대표 2026-12-12): 잇달아 실패했거나 멈춰 둔 것이 있을 때만 진단한다
  void import("@/modules/partner/endpoint-guard").then((m) => m.endpointGuardTick(db, now)).catch(() => {});
  // 공장 배치도 알림(대표 2026-12-05): 오래 머문 차·빈 도장룸. 설정한 시간·간격일 때만 현황을 읽는다
  void import("@/modules/dashboard/floor-store").then((m) => m.floorTick(db, now)).catch(() => {});
  // 거래명세서·청구서 단톡방 올리기 알림(대표 2026-12-09): 영업일, 설정 › 테크베이 › 단톡방 올리기의 시각이 지나면 하루 한 번
  void import("@/modules/money/share").then((m) => m.shareTick(db, now)).catch(() => {});
  const d = await load(db);
  const next: Data = { ...d };
  // 인터넷 주소 자동 고치기 기록: 바뀌면 알리고, 실패하면 알리고 오류 기록에도 남긴다(같은 일은 하루 한 번 알림)
  if (Array.isArray(body.ddns) && body.ddns.length) {
    const fresh: DdnsEvent[] = [];
    for (const x of body.ddns.slice(0, 50)) {
      const o = (x ?? {}) as Record<string, unknown>;
      const line = s(o.line, 300);
      const m = /^(\d{4}-\d{2}-\d{2} \d{2}:\d{2}) (.+)$/.exec(line);
      if (!m) continue;
      const kind = /바뀜/.test(m[2]) && !/실패/.test(m[2]) ? "changed" : /실패|없음/.test(m[2]) ? "fail" : null;
      if (!kind) continue;
      fresh.push({ at: m[1], kind, message: m[2] });
    }
    const seen = new Set((d.ddns ?? []).map((e) => `${e.at}|${e.message}`));
    const add = fresh.filter((e) => !seen.has(`${e.at}|${e.message}`));
    for (const e of add) {
      const day = e.at.slice(0, 10);
      if (e.kind === "changed") await notifyRole(db, "owner", `서버 인터넷 주소가 바뀌었습니다: ${e.message.replace(/^공업사 주소 바뀜:\s*/, "")}. 앱 주소는 저절로 새 주소를 가리킵니다`, `ddns-changed:${e.at}`, "/settings/server");
      else {
        await notifyRole(db, "owner", `앱 주소 자동 고치기 실패: ${e.message}. 계속되면 밖에서 앱이 안 열릴 수 있습니다`, `ddns-fail:${day}:${e.message.slice(0, 40)}`, "/settings/server");
        await recordErrorSafe(db, { kind: "system", message: `앱 주소 자동 고치기(DDNS) 실패: ${e.message}` }, now);
      }
    }
    if (add.length) next.ddns = [...add.reverse(), ...(d.ddns ?? [])].slice(0, 30);
  }
  if (Array.isArray(body.events) && body.events.length) {
    // 같은 때·같은 결과는 한 번만(미니 PC 가 처음에 기록 파일 전체를 보내거나 다시 보내도 겹치지 않게). 최근 것이 앞
    const key = (e: UpdateEvent) => `${e.at}|${e.how}|${e.ok}|${e.to}|${e.message}`;
    const all = [...(d.history ?? [])];
    const seen = new Set(all.map(key));
    const fresh: UpdateEvent[] = [];
    for (const e of body.events.slice(0, 500).map(cleanEvent)) if (e && !seen.has(key(e))) (seen.add(key(e)), all.push(e), fresh.push(e));
    // 예약 자동 올리기가 실패하면 대표에게 알린다(단추로 올린 실패는 결과에서 알림). 처음 받는 옛 기록은 하루 안 것만
    for (const e of fresh) {
      const recent = Date.parse(`${e.at.replace(" ", "T")}:00+09:00`) > now.getTime() - 24 * 3600_000;
      if (e.how === "nightly" && !e.ok && recent && !/저절로 되돌림/.test(e.message))
        await notifyRole(db, "owner", `예약 자동 새 버전 올리기 실패: ${e.message}`, `server-auto:${e.at}`, "/settings/server");
      // 새 버전이 열리지 않아 저절로 되돌렸으면(대표 2026-12-02) 대표에게 알리고 감사 기록에 남긴다
      if (e.how === "auto-rollback" && recent) {
        await writeAudit(db, { actorId: null, action: e.ok ? "server.rollback_auto" : "server.rollback_auto_failed", entityType: "app_config", entityId: KEY, after: e });
        await notifyRole(
          db,
          "owner",
          e.ok
            ? `새 버전${e.fromLabel ? ` ${e.fromLabel}` : ""}${josa(e.fromLabel || "버전", "이")} 열리지 않아 직전 버전${e.toLabel ? ` ${e.toLabel}` : ""}${josa(e.toLabel || "버전", "으로")} 저절로 되돌렸습니다. 앱은 그대로 쓰시면 되고, 자동 올리기는 고친 새 버전이 나올 때까지 그 버전을 건너뜁니다. 따로 하실 일은 없습니다`
            : `새 버전이 열리지 않아 되돌리려 했지만 실패했습니다: ${e.message}. 앱이 열리면 설정 › 서버 › '이전 버전으로 되돌리기'를 누르고, 앱이 안 열리면 미니 PC 터미널에서 서버 설명서 '버그가 있으면 이전 버전으로 되돌리기'의 rollback.sh 명령을 실행하세요`,
          `server-rollback-auto:${e.at}`,
          "/settings/server",
        );
      }
    }
    next.history = all.sort((a, b) => b.at.localeCompare(a.at)).slice(0, HISTORY_MAX);
  }
  if (body.status) {
    next.status = { ...cleanStatus(body.status), at: now.toISOString() };
    next.series = addSample(d.series ?? [], next.status, now);
    if (next.status.publicIp) await setSelfIp(db, next.status.publicIp);
    // 정전(대표 2026-12-22): UPS 배터리로 바뀌는 순간 대표 휴대폰에 한 번. 지금 대기 서버로 전환하면 잃는 것 없이 넘긴다
    if (/ONBATT/i.test(next.status.ups) && !/ONBATT/i.test(d.status?.ups ?? ""))
      await notifyRole(db, "owner", `정전: 집 미니 PC가 UPS 배터리로 버티는 중입니다(${upsLabel(next.status.ups)}). 오래가면 대기 서버 화면에서 '대기 서버로 전환'을 누르세요. 지금 넘기면 잃는 것이 없습니다`, `sec-ups-onbatt:${now.toISOString().slice(0, 16)}`, "/settings/server#standby");
    await domainReminders(db, now);
    // 인증서는 30일 남았을 때 저절로 갱신된다. 14일 안으로 들어왔으면 갱신이 안 되는 것이라 하루 한 번 알린다
    const cd = certDays(next.status, now.getTime());
    if (cd != null && cd < 14)
      await notifyRole(db, "owner", `앱 보안 접속 인증서가 ${cd < 0 ? "만료되었습니다" : `${cd}일 뒤 끝납니다`}. 저절로 갱신되지 않고 있습니다. 공유기 443번 포트 포워딩이 미니 PC로 되어 있는지 확인하고, 급하면 설정 › 서버 › 접속 방식을 클라우드플레어 터널로 바꾸세요`, `cert:${now.toISOString().slice(0, 10)}`, "/settings/server");
    // 새 버전 만들기 실패(대표 2026-12-23): 실패마다 한 번 오류 기록에 남긴다(같은 까닭은 오류 기록이 묶어 대표에게 알림)
    const bf = next.status.buildFail;
    if (bf && bf.at !== d.status?.buildFail?.at)
      await recordErrorSafe(db, { kind: "system", message: `새 버전 만들기 실패(${BUILD_FAIL_KIND[bf.kind]}): ${bf.kind === "net" || bf.kind === "mem" || bf.kind === "unknown" ? (bf.count < 2 ? "10분 뒤 저절로 한 번 더 해 봄" : "다시 해도 실패, 더 새 버전이 나올 때까지 막음") : "더 새 버전이 나올 때까지 막음"}`, detail: `버전 ${bf.ver} · ${bf.count}번째\n${bf.tail.join("\n")}` }, new Date(bf.at));
    // 위험이 되면 대표에게 알린다(같은 이유는 하루 한 번)
    const h = serverHealth(next.status, 0, now.getTime());
    if (h.level === "danger" && d.status && serverHealth(d.status, 0, now.getTime()).level !== "danger")
      await notifyRole(db, "owner", `서버 위험: ${h.reasons.join(", ")}`, `server-danger:${now.toISOString().slice(0, 10)}:${h.reasons[0]}`, "/settings/server");
    // 새 버전이 생기면 대표에게 바로 알린다(같은 버전은 한 번만). 미니 PC 가 1분마다 GitHub 끝 번호를 본다
    const st = next.status;
    if (st.behind > 0 && st.latest && st.latest !== d.status?.latest) {
      const first = st.pending[0];
      const what = first ? `${first.title}${first.pr ? ` (#${first.pr})` : ""}${st.pending.length > 1 ? ` 외 ${st.pending.length - 1}개` : ""}` : `${st.behind}개 변경`;
      await notifyRole(db, "owner", `새 버전${st.latestLabel ? ` ${st.latestLabel}` : ""} 있음: ${what} — 지금 올리거나, ${autoText(d.auto ?? AUTO_DEFAULT)}`, `server-new:${st.latest}`, "/settings/server");
    }
  }
  // 올리는 중인데 결과가 안 왔어도, 이력에 단추로 올린 줄이 오거나 돌고 있는 버전이 바뀌면 끝난 것으로 본다
  // (예전 agent.sh 는 새 버전으로 바뀌는 도중 결과를 못 보낼 수 있었다)
  const taken = d.request?.taken ? Date.parse(d.request.taken) : 0;
  // 진행 단계: 앞으로만 간다. 만들기 단계를 마치면 걸린 시간을 기억해 다음 진행 바에 쓴다
  if (body.progress && taken && !(d.result && Date.parse(d.result.at) >= taken)) {
    const st = Math.max(0, Math.min(STAGES.length - 1, Math.floor(Number(body.progress.stage) || 0)));
    const prev = d.progress ?? null;
    if (!prev || st > prev.stage) {
      if (prev?.stage === 2) next.lastBuildSec = Math.round((now.getTime() - Date.parse(prev.stageAt)) / 1000);
      next.progress = { stage: st, stageAt: now.toISOString() };
    }
  }
  const open = taken && !(d.result && Date.parse(d.result.at) >= taken);
  if (open && !body.result) {
    const takenMin = new Date(taken + 9 * 3600_000).toISOString().slice(0, 16).replace("T", " ");
    const ev = (next.history ?? []).find((e) => e.how === "button" && e.at >= takenMin);
    const from = d.request?.fromVersion ?? "";
    const ver = next.status?.version ?? "";
    if (ev) body = { ...body, result: { ok: ev.ok, message: ev.ok ? `새 버전 올림 ${ev.from} → ${ev.to}` : ev.message } };
    else if (body.status && from && ver && ver !== from) body = { ...body, result: { ok: true, message: `새 버전 올림 ${from} → ${ver}` } };
  }
  if (body.result) {
    const result: UpdateResult = { at: now.toISOString(), ok: body.result.ok === true, message: s(body.result.message, 300) };
    next.result = result;
    // 올린 버전을 서버 정보에도 바로 반영한다(다음 상태 알림을 기다리지 않게, 대표 2026-11-20)
    const to = result.ok ? /→\s*([0-9a-f]{7,40})/.exec(result.message)?.[1]?.slice(0, 7) : undefined;
    if (to && next.status) {
      const done = !!next.status.latest && next.status.latest.startsWith(to);
      next.status = { ...next.status, version: to, versionLabel: done ? next.status.latestLabel : "", ...(done ? { behind: 0, pending: [] } : {}) };
    }
    await writeAudit(db, { actorId: null, action: result.ok ? "server.update_ok" : "server.update_failed", entityType: "app_config", entityId: KEY, after: result });
    // 저절로 되돌린 실패는 위 이력 알림이 맡는다
    if (!result.ok && !/되돌림|되돌리기 실패/.test(result.message)) await notifyRole(db, "owner", `새 버전 올리기 실패: ${result.message}`, `server-update:${result.at.slice(0, 16)}`, "/settings/server");
  }
  // 접속 방식 바꾸기 결과
  if (body.modeResult && typeof body.modeResult === "object") {
    const to: AccessMode = body.modeResult.to === "tunnel" ? "tunnel" : "direct";
    const mres: ModeResult = { at: now.toISOString(), ok: body.modeResult.ok === true, to, message: s(body.modeResult.message, 300) };
    next.modeResult = mres;
    if (mres.ok && next.status) next.status = { ...next.status, mode: to };
    await writeAudit(db, { actorId: null, action: mres.ok ? "server.mode_ok" : "server.mode_failed", entityType: "app_config", entityId: KEY, after: mres });
    await notifyRole(db, "owner", mres.ok ? `접속 방식을 ${MODE_LABEL[to]}${josa(MODE_LABEL[to], "으로")} 바꿨습니다` : `접속 방식 바꾸기 실패: ${mres.message}. 원래 방식으로 되돌렸습니다`, `server-mode:${mres.at}`, "/settings/server");
  }
  // 이전 버전 되돌리기 결과(대표 2026-12-02). 결과가 안 와도 돌고 있는 버전이 고른 버전이 되면 끝난 것으로 본다
  const rbTaken = d.rollbackReq?.taken ? Date.parse(d.rollbackReq.taken) : 0;
  const rbOpen = rbTaken && !(d.rollbackResult && Date.parse(d.rollbackResult.at) >= rbTaken);
  if (rbOpen && !body.rollbackResult && body.status && next.status?.version && next.status.version === d.rollbackReq?.to)
    body = { ...body, rollbackResult: { ok: true, to: d.rollbackReq.to, message: `되돌림 ${d.rollbackReq.from} → ${d.rollbackReq.to}` } };
  if (body.rollbackResult && typeof body.rollbackResult === "object" && (rbOpen || d.rollbackReq)) {
    const r = body.rollbackResult;
    const rres: RollbackResult = { at: now.toISOString(), ok: r.ok === true, to: s(r.to, 7), message: s(r.message, 300) };
    next.rollbackResult = rres;
    const label = d.rollbackReq?.to === rres.to ? d.rollbackReq.toLabel : "";
    if (rres.ok && next.status && /^[0-9a-f]{7}$/.test(rres.to)) next.status = { ...next.status, version: rres.to, versionLabel: label, kept: next.status.kept.filter((k) => k.sha !== rres.to) };
    await writeAudit(db, { actorId: null, action: rres.ok ? "server.rollback_ok" : "server.rollback_failed", entityType: "app_config", entityId: KEY, after: { ...rres, from: d.rollbackReq?.from ?? "", reason: d.rollbackReq?.reason ?? "" } });
    await notifyRole(
      db,
      "owner",
      rres.ok
        ? `이전 버전${label ? ` ${label}` : ` ${rres.to}`}${josa(label ? ` ${label}` : ` ${rres.to}`, "으로")} 되돌렸습니다. DB는 그대로입니다. 자동 올리기는 고친 새 버전이 나올 때까지 떠나온 버전을 건너뜁니다`
        : `이전 버전으로 되돌리기 실패: ${rres.message}`,
      `server-rollback:${rres.at}`,
      "/settings/server",
    );
  }
  let modeTo: AccessMode | null = null;
  const mreq = d.modeReq;
  // 새 버전 올리기와 겹치지 않게(올리기 요청이 먼저면 그다음 차례에)
  const updWaiting = !!d.request && !d.request.taken && now.getTime() - Date.parse(d.request.at) < 60 * 60_000;
  if (mreq && !mreq.taken && now.getTime() - Date.parse(mreq.at) < 15 * 60_000 && !updWaiting) {
    next.modeReq = { ...mreq, taken: now.toISOString() };
    modeTo = mreq.to;
  }
  // 되돌리기 요청을 넘긴다(새 버전 올리기·접속 방식 바꾸기와 겹치지 않게)
  let rollbackTo: string | null = null;
  const rq = d.rollbackReq;
  if (rq && !rq.taken && now.getTime() - Date.parse(rq.at) < 15 * 60_000 && !updWaiting && !modeTo) {
    next.rollbackReq = { ...rq, taken: now.toISOString() };
    rollbackTo = rq.to;
  }
  let update = false;
  const req = d.request;
  if (req && !req.taken && now.getTime() - Date.parse(req.at) < 60 * 60_000) {
    next.request = { ...req, taken: now.toISOString(), fromVersion: next.status?.version ?? d.status?.version ?? "" };
    next.progress = { stage: 0, stageAt: now.toISOString() };
    update = true;
  }
  // 예전 이력에 날짜 버전 채우기(대표 2026-11-20): 미니 PC 가 기록 번호별 날짜 버전을 보내 오면 채운다
  if (body.labels && typeof body.labels === "object") {
    const map = new Map(Object.entries(body.labels).map(([k, v]) => [k.slice(0, 12), cleanLabel(v)]));
    // 계산 못 한 번호(오래되어 기록이 없는 등)는 번호 그대로 두어 다시 묻지 않는다
    const fill = (cur: string | undefined, sha: string) => cur || (sha && map.has(sha) ? map.get(sha) || sha : "");
    next.history = (next.history ?? []).map((e) => ({ ...e, fromLabel: fill(e.fromLabel, e.from), toLabel: fill(e.toLabel, e.to) }));
  }
  await save(db, next);
  // 아직 날짜 버전이 없는 이력의 기록 번호(미니 PC 가 계산해 보낸다)
  const labelsFor = [...new Set((next.history ?? []).flatMap((e) => [!e.fromLabel && e.from, !e.toLabel && e.to]).filter((x): x is string => !!x && /^[0-9a-f]{7,12}$/.test(x)))].slice(0, 50);
  // 막을 주소(미니 PC 방화벽용)·국내 주소 목록 필요 여부. 앱 메모리 상태도 이때 새로 채운다
  await refreshSecurity(db);
  const blocked = await blockedIps(db, now.getTime());
  // 대표가 앱에서 넣은 새 클라우드플레어 토큰(이 PC 안에서만 오가는 응답). 미니 PC 가 확인해 .env 에 저장하고 결과를 알린다
  const cfTokenNew = await pendingCfToken(db, now);
  // 도난 대비(대표 2026-12-10): 결과·복구 열쇠 받기, 예약 시각이면 넘기기(다른 서버 작업과 겹치지 않게)
  const vault = await vaultAgent(db, body, !canGo || update || !!modeTo || !!rollbackTo || updWaiting, now);
  // 미니 PC 다시 켜기(대표 2026-12-10): 다른 서버 작업을 넘기는 차례에는 다음 차례로
  const reboot = await rebootAgent(db, body, !canGo || update || !!modeTo || !!rollbackTo || updWaiting || !!vault.vaultGo, now);
  // 사무실 대기 서버(대표 2026-12-21): 상태 받기·'집 서버 준비' 넘기기
  const standby = await standbyAgent(db, body, !canGo || update || !!modeTo || !!rollbackTo || updWaiting || !!vault.vaultGo || !!reboot.rebootGo, now);
  return { ...vault, ...reboot, ...standby, update, auto: d.auto ?? AUTO_DEFAULT, ...(modeTo ? { modeTo } : {}), ...(rollbackTo ? { rollbackTo } : {}), blocked, ...(cfTokenNew ? { cfTokenNew } : {}), ...((await needKr(db, now)) ? { needKr: true } : {}), ...(labelsFor.length && !body.labels ? { labelsFor } : {}) };
}
