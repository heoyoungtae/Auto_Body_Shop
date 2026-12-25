import Link from "@/app/_link";
import { getDb } from "@/db/runtime";
import { HOW_LABEL, isRollback, serverOpsView, SILENT_MIN, STAGES, type Change } from "@/modules/platform/server-ops";
import { requireUser } from "../../_lib/session";
import { CheckGroup, NumberField, PasswordField, RadioRow, TextField } from "../../_input";
import { SubmitButton } from "../../_submit";
import { Badge, buttonClass, Card, ErrorBox, Notice, PageTitle, Panels, fmtTime } from "../../_ui";
import { blockIpAction, cancelVaultAction, revokeDevKeyAction, runPromiseAction, savePromiseAction, confirmRecoveryAction, requestModeAction, requestRebootAction, requestRollbackAction, requestStandbyAction, setStandbyDetectAction, setStandbyManagerAction, submitStandbyTunnelAction, requestUpdateAction, requestVaultAction, setAutoUpdateAction, setGeoBlockAction, unblockIpAction, allowIpAction, disallowIpAction } from "./actions";
import { loadPolicy } from "@/modules/platform/policy";
import { vaultView } from "@/modules/platform/server-vault";
import { VaultReveal } from "./_vault-reveal";
import { DevKeyIssue } from "./_dev-key";
import { DEV_MAX_DAYS, devKeysView } from "@/modules/platform/dev-access";
import { rebootView } from "@/modules/platform/server-reboot";
import { DOWN_SEC_RANGE, MANAGER_AFTER_MIN, PROBE_SEC_RANGE, standbyHost, standbyView } from "@/modules/platform/server-standby";
import { CopyButton } from "@/app/money/bank/copy-button";
import { RULES, securityView } from "@/modules/platform/security";
import { loadSweep } from "@/modules/platform/virus-sweep";
import { clamHost, clamVersion, lastDown } from "@/modules/platform/virus-scan";
import { backupLabel, certDays, ddnsStatusLabel, servicesLabel, upsLabel } from "@/modules/platform/server-ops";
import { UpdateWatch } from "./_watch";
import { MoreRows } from "../../_more";
import { AutoRefresh } from "./_refresh";
import { Spark, type SparkPoint } from "./_spark";
import { fmtBps, fmtBytes, fmtValue } from "./_fmt";
import type { Sample } from "@/modules/platform/server-ops";
import { errorCountToday } from "@/modules/platform/error-log";
import { josa } from "@/modules/platform/josa";
import { promiseView, promiseLabel } from "@/modules/platform/promise-check";

/** 약속 점검 어긋남 처음 보이는 줄 수(남은 줄은 더보기) */
const PROMISE_FIRST = 8;

const PLACE: Record<string, string> = { home: "대표 자택", shop: "공업사", cloud: "클라우드" };
/** 업데이트 이력 처음 보이는 줄 수(휴대폰 1열). PC 에서는 옆 패널 바닥까지 늘어난 만큼 더 보인다 */
const HISTORY_FIRST = 6;
/** 복구 연습 다음 날짜(대표 2026-12-09): 마지막 줄 날짜 + 30일. agent.sh 가 30일 지난 뒤 새벽 4시에 돌린다 */
function nextRestore(line: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(line.trim());
  if (!m) return "";
  return new Date(Date.UTC(+m[1], +m[2] - 1, +m[3] + 30)).toISOString().slice(0, 10);
}
const MODE: Record<string, string> = { direct: "국내 직접 접속", tunnel: "클라우드플레어 터널" };

function Changes({ list }: { list: Change[] }) {
  if (!list.length) return <p className="text-xs text-[var(--muted)]">바뀐 내용 기록이 없습니다.</p>;
  return (
    <ul className="list-disc space-y-0.5 pl-5 text-sm">
      {list.map((c, i) => (
        <li key={i}>
          {c.label && <span className="mr-1.5 font-mono text-xs text-[var(--muted)]">{c.label}</span>}
          {c.title}
        </li>
      ))}
    </ul>
  );
}

const hm = (ms: number) => new Date(ms + 9 * 3600_000).toISOString().slice(11, 16);
/** 24시간을 5분 칸 288개로 펼친다(기록 없는 칸은 비움) */
function grid(series: Sample[], now: number, pick: (x: Sample) => number | null): SparkPoint[] {
  const slot = 5 * 60_000;
  const end = Math.floor(now / slot) * slot;
  const by = new Map(series.map((x) => [Date.parse(x.t), x]));
  return Array.from({ length: 288 }, (_, i) => {
    const t = end - (287 - i) * slot;
    const x = by.get(t);
    return { t: new Date(t).toISOString(), label: hm(t), v: x ? pick(x) : null };
  });
}
const pos = (v: number) => (v >= 0 ? v : null);

/** 설정 › 서버(대표 요청 2026-11-19): 서버 정보와 '지금 새 버전 올리기'. 서버가 멀리(대표 자택) 있어도 앱에서 한다 */
export default async function ServerSettingsPage({ searchParams }: { searchParams: Promise<{ error?: string; notice?: string }> }) {
  const { error, notice } = await searchParams;
  const user = await requireUser();
  const owner = user.roles.includes("owner");
  const db = await getDb();
  const v = await serverOpsView(db);
  const errToday = owner ? await errorCountToday(db) : 0;
  const sec = await securityView(db);
  const pol = await loadPolicy(db);
  const vs = owner ? await loadSweep(db) : null;
  const av = owner && clamHost() ? await clamVersion() : null;
  const cd = certDays(v.status);
  const st = v.status;
  const vault = owner ? await vaultView(db, st?.vault ?? null) : null;
  const reboot = owner ? await rebootView(db) : null;
  const standby = owner ? await standbyView(db, Date.now()) : null;
  const devKeys = owner ? await devKeysView(db) : null;
  const promise = owner ? await promiseView(db) : null;
  const sbHost = standbyHost(st?.siteHost ?? "");
  const tr = v.traffic;
  const now = Date.now();
  const direct = st?.mode === "direct";
  const charts: { title: string; kind: "ms" | "count" | "bytes" | "pct"; pick: (x: Sample) => number | null }[] = [
    ...(direct
      ? [
          { title: "화면 열기 시간(느린 쪽)", kind: "ms" as const, pick: (x: Sample) => pos(x.p95) },
          { title: "접속 요청 수(5분)", kind: "count" as const, pick: (x: Sample) => pos(x.reqs) },
        ]
      : [{ title: "앱 응답 시간", kind: "ms" as const, pick: (x: Sample) => pos(x.app) }]),
    { title: "보낸 데이터(5분)", kind: "bytes", pick: (x) => pos(x.tx) },
    { title: "받은 데이터(5분)", kind: "bytes", pick: (x) => pos(x.rx) },
    { title: "CPU 사용률(가장 높을 때)", kind: "pct", pick: (x) => pos(x.cpu) },
    { title: "메모리 사용률", kind: "pct", pick: (x) => pos(x.mem) },
  ];
  // 표로 보기: 1시간 단위
  const hours = Array.from({ length: 24 }, (_, i) => {
    const end = Math.floor(now / 3600_000) * 3600_000 - (23 - i) * 3600_000;
    const xs = v.series.filter((x) => Date.parse(x.t) >= end && Date.parse(x.t) < end + 3600_000);
    const sum = (k: "reqs" | "errors" | "rx" | "tx") => (xs.some((x) => x[k] >= 0) ? xs.reduce((a, x) => a + Math.max(0, x[k]), 0) : -1);
    const mx = (k: "p95" | "app" | "cpu") => xs.reduce((a, x) => Math.max(a, x[k]), -1);
    return { at: hm(end), reqs: sum("reqs"), errors: sum("errors"), rx: sum("rx"), tx: sum("tx"), p95: mx("p95"), app: mx("app"), cpu: mx("cpu"), any: xs.length > 0 };
  }).filter((h) => h.any);
  const rows: [string, string][] = st
    ? [
        ["위치", `${PLACE[st.place] ?? (st.place || "-")} · ${st.host || "-"}`],
        ["접속 방식", MODE[st.mode] ?? (st.mode || "-")],
        ["앱 버전", st.versionLabel ? `${st.versionLabel} · ${st.version}` : st.version || "-"],
        ["가동 시간", `${st.uptime || "-"}${st.bootAt ? ` · ${st.bootAt.slice(5, 16).replace("T", " ")} 켬` : ""}`],
        ["CPU", [st.cpuPct >= 0 ? `${st.cpuPct}% 사용` : "", st.cpuTemp >= 0 ? `${st.cpuTemp}℃` : ""].filter(Boolean).join(" · ") || "-"],
        ["SSD 건강", st.ssdOk === false ? "자체 진단 실패(교체 준비)" : [st.ssdLife >= 0 ? `수명 ${st.ssdLife}%` : "", st.ssdTemp >= 0 ? `${st.ssdTemp}℃` : ""].filter(Boolean).join(" · ") || "-"],
        ["다시 켜기", st.rebootNeeded ? "필요 · 새벽 4시에 저절로" : "필요 없음"],
        ["디스크(SSD)", (st.disk || "-").replace(/\s*\((\d+%)\)$/, " · $1 사용")],
        ["백업 디스크", st.backupDisk || "연결 안 됨"],
        ["메모리", st.memory || "-"],
        [
          "응답 속도",
          [st.appMs >= 0 ? `앱 ${fmtValue("ms", st.appMs)}` : "", st.p95Ms >= 0 ? `평균 ${fmtValue("ms", st.avgMs)} · 느린 쪽 ${fmtValue("ms", st.p95Ms)}` : ""].filter(Boolean).join(" · ") || "-",
        ],
        [
          "접속량",
          st.reqs >= 0
            ? `1분 ${st.reqs.toLocaleString("ko-KR")}건${st.errors > 0 ? `(서버 오류 ${st.errors}건)` : ""}${tr.todayReqs >= 0 ? ` · 오늘 ${tr.todayReqs.toLocaleString("ko-KR")}건${tr.todayErrors > 0 ? `(오류 ${tr.todayErrors}건)` : ""}` : ""}`
            : direct
              ? "새 버전이 올라가면 셉니다"
              : "국내 직접 접속일 때만 셉니다",
        ],
        [
          "데이터 양",
          tr.txBps >= 0 || tr.todayTx >= 0
            ? `보내기 ${fmtBps(tr.txBps)} · 받기 ${fmtBps(tr.rxBps)}${tr.todayTx >= 0 ? ` · 오늘 보냄 ${fmtBytes(tr.todayTx)} · 받음 ${fmtBytes(tr.todayRx)}` : ""}`
            : "-",
        ],
        ["UPS", st.ups ? upsLabel(st.ups) : "연결 안 됨"],
        ["내부 주소", st.lanIp || "-"],
        ["인터넷 주소", st.publicIp || "-"],
        [
          "도메인",
          st.mode !== "direct"
            ? "클라우드플레어 터널로 들어옵니다(주소·인증서는 클라우드플레어가 관리)"
            : [
                st.siteHost || "-",
                st.dnsIp ? (st.dnsIp === st.publicIp ? "주소 맞음" : `→ ${st.dnsIp}(서버 주소 ${st.publicIp || "?"}${josa(st.publicIp || "?", "과")} 다름)`) : "",
                cd != null ? (cd < 0 ? "인증서 만료됨" : `인증서 ${cd}일 남음(${st.certUntil.slice(5, 10)}까지)`) : "",
              ]
                .filter(Boolean)
                .join(" · "),
        ],
        ["주소 고치기", ddnsStatusLabel(st.ddnsLast, st.mode).text.replace(/^마지막 확인 /, "").replace(/주소 그대로\([^)]*\)/, "주소 그대로")],
        ["프로그램", st.services ? servicesLabel(st.services) : "-"],
      ]
    : [];
  return (
    <>
      <PageTitle
        help="settings.server"
        sub="서버(미니 PC)의 상태를 보고, 새 버전을 기다리지 않고 바로 올립니다. 서버가 멀리 있어도 여기서 합니다."
        actions={
          owner ? (
            <div className="flex flex-wrap gap-2">
              <Link href="/settings/server/errors" className={buttonClass("secondary")}>
                오류 기록{errToday > 0 ? ` (오늘 ${errToday.toLocaleString("ko-KR")})` : ""}
              </Link>
              <Link href="/settings/domain" className={buttonClass("secondary")}>
                도메인
              </Link>
              <Link href="/help/server-guide" className={buttonClass("secondary")}>
                서버 설명서
              </Link>
            </div>
          ) : undefined
        }
      >
        서버
      </PageTitle>
      <div className="space-y-2 empty:hidden">
        <ErrorBox message={error} />
        {notice && <Notice>{notice}</Notice>}
      </div>
      <Panels min="30rem">
        <Card title="새 버전" help={{ kind: "panel", id: "server.update" }}>
          <div className="space-y-3 text-sm">
            {st ? (
              <p>
                지금 <b className="font-mono">{st.versionLabel || st.version || "-"}</b>
                {st.versionLabel && <span className="ml-1 font-mono text-xs text-[var(--muted)]">{st.version}</span>}
                {st.behind > 0 ? (
                  <>
                    {" "}
                    · <Badge tone="accent">새 버전 있음: 변경 {st.pending?.length || st.behind}개</Badge> <span className="font-mono text-xs text-[var(--muted)]">{st.latestLabel || st.latest}</span>
                  </>
                ) : st.latest ? (
                  <>
                    {" "}
                    · <Badge tone="ok">최신</Badge>
                  </>
                ) : null}
              </p>
            ) : null}
            {st && st.behind > 0 && st.pending?.length > 0 && (
              <details className="rounded-md border border-[var(--line)] px-3 py-2">
                <summary className="cursor-pointer">올라갈 변경 {st.pending.length}개 보기</summary>
                <div className="mt-2">
                  <Changes list={st.pending} />
                </div>
              </details>
            )}
            <p className="text-[var(--muted)]">
              {v.auto.on ? `새 버전은 매일 ${v.auto.time}에 저절로 올라갑니다.` : "자동 올리기가 꺼져 있어 새 버전은 저절로 올라가지 않습니다."} 지금 바로 올리려면 아래 단추를 누르세요.
            </p>
            {v.rollback.skipping && (
              <p className="rounded-md border border-[var(--warn)] bg-[var(--warn-soft)] px-3 py-2">
                이전 버전으로 되돌려 둔 상태입니다. 예약 자동 올리기는 되돌린 버전(<span className="font-mono">{st?.latestLabel || st?.latest}</span>)을 건너뛰고, 고친 새 버전이 나오면 다시 올립니다. &lsquo;지금 새 버전 올리기&rsquo;를 누르면 되돌린 버전을 다시 올립니다.
              </p>
            )}
            {v.buildFail && !v.pending && !v.running && (
              <div className="space-y-1 rounded-md border border-[var(--danger)] bg-[var(--danger-soft)] px-3 py-2">
                <p>
                  새 버전(<span className="font-mono">{v.buildFail.ver}</span>) 만들기 실패 {fmtTime(v.buildFail.at)}
                  {v.buildFail.count > 1 ? ` · ${v.buildFail.count}번째` : ""}: <b>{v.buildFail.label}</b>. 지금 버전이 그대로 돌고 있습니다.
                </p>
                <p className="text-xs">
                  {v.buildFail.retry
                    ? `일시적인 문제라 ${fmtTime(v.buildFail.retryAt)} 즈음 저절로 한 번 더 해 봅니다.`
                    : "이 버전은 다시 올리지 않습니다. 더 새 버전이 나오면 그 버전으로 올립니다."}
                </p>
                {v.buildFail.tail.length > 0 && (
                  <details className="text-xs">
                    <summary className="cursor-pointer">실패 기록 보기</summary>
                    <pre className="mt-1 max-h-60 overflow-auto whitespace-pre-wrap break-all font-mono text-[11px]">{v.buildFail.tail.join("\n")}</pre>
                  </details>
                )}
              </div>
            )}
            {(v.pending || v.running) && (
              <div className="space-y-2 rounded-md bg-[var(--surface-2)] px-3 py-2">
                <div className="flex flex-wrap items-baseline justify-between gap-2">
                  <span>
                    {v.pending ? (
                      <>
                        요청함: <b>서버가 받아 가기를 기다리는 중(보통 5초 안)</b>
                      </>
                    ) : (
                      <>
                        올리는 중: <b>{v.progress?.label ?? STAGES[0]}</b>
                      </>
                    )}
                  </span>
                  <span className="text-xs text-[var(--muted)]">
                    {v.progress?.pct ?? 0}% · {v.pending ? `요청 ${fmtTime(v.request?.at)}` : `시작 ${fmtTime(v.request?.taken)}`}
                    {v.progress && v.progress.sinceMin > 0 ? ` · ${v.progress.sinceMin}분 지남` : ""}
                  </span>
                </div>
                <div
                  role="progressbar"
                  aria-valuemin={0}
                  aria-valuemax={100}
                  aria-valuenow={v.progress?.pct ?? 0}
                  aria-label="새 버전 올리기 진행"
                  className="h-3 overflow-hidden rounded-full bg-[var(--line)]"
                >
                  <div className="h-full rounded-full bg-[var(--accent)] transition-[width] duration-1000" style={{ width: `${Math.max(2, v.progress?.pct ?? 0)}%` }} />
                </div>
                <ol className="flex flex-wrap gap-x-3 gap-y-1 text-xs">
                  {STAGES.map((label, i) => {
                    const at = v.pending ? -1 : (v.progress?.stage ?? 0);
                    return (
                      <li key={label} className={i < at ? "text-[var(--ok)]" : i === at ? "font-semibold" : "text-[var(--muted)]"}>
                        {i < at ? "✓" : i === at ? "●" : "○"} {label}
                      </li>
                    );
                  })}
                </ol>
                <p className="text-xs text-[var(--muted)]">보통 5~10분 걸립니다. &lsquo;바꿔 끼우기&rsquo; 동안 몇 초 앱이 끊기는데, 화면은 그대로 두시면 이어서 보여 줍니다.</p>
              </div>
            )}
            <UpdateWatch active={v.pending || v.running} resultAt={v.result?.at ?? null} ok={!!v.result?.ok} message={v.result?.message ?? ""} />
            {v.result && (
              <p>
                마지막 요청 결과 {fmtTime(v.result.at)}: {v.result.ok ? <Badge tone="ok">성공</Badge> : <Badge tone="danger">실패</Badge>} {v.result.message}
              </p>
            )}
            {st?.lastUpdate && <p className="text-xs text-[var(--muted)]">업데이트 기록 마지막 줄: {st.lastUpdate}</p>}
            {owner ? (
              <form action={requestUpdateAction}>
                <SubmitButton disabled={v.pending || v.running || v.silent || v.upToDate || !!v.buildFail}>지금 새 버전 올리기</SubmitButton>
              </form>
            ) : (
              <p className="text-xs text-[var(--muted)]">새 버전 올리기는 대표가 합니다.</p>
            )}
            {owner && v.upToDate && !v.silent && !v.running && <p className="text-xs text-[var(--muted)]">이미 최신 버전이라 올릴 것이 없습니다. 새 버전이 생기면 단추가 켜지고 대표에게 알림이 갑니다.</p>}
            {owner && v.silent && <p className="text-xs text-[var(--danger)]">서버 소식이 끊겨 지금은 누를 수 없습니다(아래 &lsquo;서버 정보&rsquo; 참고).</p>}
            {owner && (
              <details className="border-t border-[var(--line)] pt-3">
                <summary className="cursor-pointer">
                  <span className="font-medium">자동 올리기</span>{" "}
                  <span className="text-[var(--muted)]">{v.auto.on ? `켜짐 · 매일 ${v.auto.time}` : "꺼짐"} · 바꾸려면 누르세요</span>
                </summary>
                <form action={setAutoUpdateAction} className="mt-2 space-y-2">
                  <RadioRow help="server.autoOn" name="on" required defaultValue={v.auto.on ? "on" : "off"} options={[{ value: "on", label: "켜기", tone: "ok" }, { value: "off", label: "끄기" }]} />
                  <TextField help="server.autoTime" name="time" type="time" required defaultValue={v.auto.time} />
                  <SubmitButton>저장</SubmitButton>
                </form>
              </details>
            )}
          </div>
        </Card>
        {owner && (
          <Card id="rollback" title="이전 버전으로 되돌리기" help={{ kind: "panel", id: "server.rollback" }}>
            <div className="space-y-3 text-sm">
              <p className="text-[var(--muted)]">
                새 버전에 버그가 있으면 고칠 때까지 이전 버전으로 1분 안에 되돌립니다. 그날 입력한 내용(DB)은 그대로 남습니다. 새 버전이 아예 열리지 않으면 서버가 저절로 되돌리고 알려 드립니다.
              </p>
              <AutoRefresh active={v.rollback.pending || v.rollback.running} every={5_000} />
              {(v.rollback.pending || v.rollback.running) && (
                <p className="rounded-md bg-[var(--surface-2)] px-3 py-2" aria-live="polite">
                  {v.rollback.pending ? "요청함: 서버가 받아 가기를 기다리는 중(보통 5초 안)" : "되돌리는 중: 보관된 버전으로 바꿔 끼우고 열리는지 확인합니다(보통 1분)"} ·{" "}
                  <span className="font-mono">{v.rollback.req?.toLabel || v.rollback.req?.to}</span>
                  <span className="block text-xs text-[var(--muted)]">바꿔 끼우는 몇 초 동안 앱이 끊깁니다. 이 화면은 5초마다 저절로 확인합니다.</span>
                </p>
              )}
              {v.rollback.result && !v.rollback.pending && !v.rollback.running && (
                <p>
                  마지막 되돌리기 {fmtTime(v.rollback.result.at)}: {v.rollback.result.ok ? <Badge tone="ok">성공</Badge> : <Badge tone="danger">실패</Badge>} {v.rollback.result.message}
                  {v.rollback.req?.reason && <span className="block text-xs text-[var(--muted)]">이유: {v.rollback.req.reason}</span>}
                </p>
              )}
              {v.rollback.kept.length ? (
                <ul className="divide-y divide-[var(--line)] rounded-md border border-[var(--line)]">
                  {v.rollback.kept.map((k) => (
                    <li key={k.sha} className="px-3 py-2">
                      <details>
                        <summary className="flex cursor-pointer flex-wrap items-center gap-2">
                          <b className="font-mono">{k.label || k.sha}</b>
                          {k.label && <span className="font-mono text-xs text-[var(--muted)]">{k.sha}</span>}
                          {k.at && <span className="text-xs text-[var(--muted)]">{k.at.slice(5)} 병합</span>}
                          {k.newer ? <Badge tone="accent">지금보다 새 버전</Badge> : <Badge>이전 버전</Badge>}
                          {!k.newer && k.dbChanges > 0 && <span className="text-xs text-[var(--muted)]">그 뒤 DB 변경 {k.dbChanges}개</span>}
                          {k.caution.length > 0 && <Badge tone="warn">주의</Badge>}
                        </summary>
                        <form action={requestRollbackAction} className="mt-2 space-y-2">
                          <input type="hidden" name="to" value={k.sha} />
                          {k.caution.length > 0 ? (
                            <p className="rounded-md border border-[var(--warn)] bg-[var(--warn-soft)] px-3 py-2 text-xs">
                              이 버전 뒤로 DB 값을 바꾼 변경이 있습니다({k.caution.join(", ")}). 되돌려도 데이터는 그대로지만, 새 버전이 바꾼 값(예: 새 구분 이름)이 이전 버전 화면에서 어색하게 보이거나 고를 수 없을 수 있습니다. 급한 버그가 아니면 고친 새 버전을 기다리는 편이 낫습니다.
                            </p>
                          ) : !k.newer ? (
                            <p className="text-xs text-[var(--muted)]">{k.dbChanges > 0 ? `그 뒤에 더한 DB 칸·표 ${k.dbChanges}개는 그대로 두고, 이전 버전은 그 칸을 쓰지 않습니다. 데이터는 잃지 않습니다.` : "그 뒤 DB 변경이 없어 그대로 되돌립니다."}</p>
                          ) : (
                            <p className="text-xs text-[var(--muted)]">되돌렸던 새 버전으로 다시 갑니다. 고친 새 버전이 나왔다면 &lsquo;지금 새 버전 올리기&rsquo;가 낫습니다.</p>
                          )}
                          <TextField help="server.rollbackReason" name="reason" />
                          <PasswordField help="server.rollbackPassword" name="appPassword" required autoComplete="current-password" />
                          {k.caution.length > 0 && <CheckGroup help="server.rollbackConfirm" name="confirm" options={[{ value: "yes", label: "주의 내용을 읽었고 그래도 되돌립니다" }]} />}
                          <SubmitButton disabled={v.silent || v.pending || v.running || v.rollback.pending || v.rollback.running}>{k.newer ? "이 버전으로 바꾸기" : "이 버전으로 되돌리기"}</SubmitButton>
                        </form>
                      </details>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="text-xs text-[var(--muted)]">
                  {st ? "아직 보관된 이전 버전이 없습니다. 이 기능이 들어간 뒤 새 버전을 한 번 올리면 그때부터 직전 3개 버전을 서버에 남겨 둡니다." : "서버가 상태를 알려 오면 보관된 버전이 여기에 나옵니다."}
                </p>
              )}
              {v.silent && <p className="text-xs text-[var(--danger)]">서버 소식이 끊겨 지금은 되돌릴 수 없습니다.</p>}
            </div>
          </Card>
        )}
        {owner && vault && (
          <Card id="vault" title="도난 대비" help={{ kind: "panel", id: "server.vault" }}>
            <div className="space-y-3 text-sm">
              <AutoRefresh active={vault.running} every={30_000} />
              <p className="flex flex-wrap items-center gap-2">
                {vault.status?.on ? <Badge tone="ok">켜짐 · 데이터 암호화</Badge> : vault.status ? <Badge tone="warn">꺼짐 · 데이터 암호화 안 됨</Badge> : <Badge>서버 소식 기다리는 중</Badge>}
                {vault.status && !vault.status.on && <Badge tone={vault.status.tpm ? "ok" : "danger"}>{vault.status.tpm ? "보안 칩 있음" : "보안 칩 못 찾음"}</Badge>}
                {vault.status?.on && vault.status.disk === "plain" && <Badge tone="warn">백업 디스크 사진: 오늘 밤 백업 때 암호화</Badge>}
                {vault.status?.on && vault.status.disk === "on" && <Badge tone="ok">백업 디스크 사진도 암호화</Badge>}
                {vault.status?.on && vault.status.plainLeft && <Badge>옛 사본은 하루 뒤 저절로 지움</Badge>}
              </p>
              {vault.running && (
                <p className="rounded-md bg-[var(--surface-2)] px-3 py-2" aria-live="polite">
                  켜는 중: 데이터를 암호화 저장 공간으로 옮기고 있습니다. 그동안 앱이 멈추고, 끝나면 알림이 옵니다.
                </p>
              )}
              {vault.waiting && vault.req && (
                <form action={cancelVaultAction} className="flex flex-wrap items-center gap-2 rounded-md bg-[var(--surface-2)] px-3 py-2">
                  <span>
                    예약함: <b>{fmtTime(vault.req.runAt)}</b>에 시작
                  </span>
                  <SubmitButton variant="secondary">예약 취소</SubmitButton>
                </form>
              )}
              {vault.result && !vault.running && (
                <p>
                  마지막 결과 {fmtTime(vault.result.at)}: {vault.result.ok ? <Badge tone="ok">성공</Badge> : <Badge tone="danger">실패</Badge>} {vault.result.message}
                </p>
              )}
              {vault.recoveryAt && (
                <div className="space-y-2 rounded-md border border-[var(--warn)] px-3 py-2">
                  <p className="font-medium">복구 열쇠를 종이에 적어 두세요</p>
                  <VaultReveal />
                  <form action={confirmRecoveryAction}>
                    <SubmitButton variant="secondary">적어 두었습니다(앱에서 지우기)</SubmitButton>
                  </form>
                </div>
              )}
              {vault.status && !vault.status.on && !vault.waiting && !vault.running && (
                <form action={requestVaultAction} className="space-y-2">
                  <TextField help="server.vaultTime" name="time" type="time" required defaultValue="22:00" />
                  <PasswordField help="server.vaultPassword" name="appPassword" required autoComplete="current-password" />
                  <SubmitButton disabled={v.silent || !vault.status.tpm}>도난 대비 켜기 예약</SubmitButton>
                </form>
              )}
            </div>
          </Card>
        )}
        {owner && devKeys && (
          <Card id="dev" title="개발자 창구(읽기·개발자 Q&A)" help={{ kind: "panel", id: "server.dev" }}>
            <div className="space-y-3 text-sm">
              {devKeys.length > 0 ? (
                <ul className="divide-y divide-[var(--line)]">
                  {devKeys.map((k) => (
                    <li key={k.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 py-1.5">
                      <b>{k.label}</b>
                      <span className="font-mono text-xs text-[var(--muted)]">{k.hint}…</span>
                      {k.state === "active" ? <Badge tone="ok">쓰는 중</Badge> : k.state === "expired" ? <Badge tone="neutral">기간 끝</Badge> : <Badge tone="neutral">회수함</Badge>}
                      <span className="text-xs text-[var(--muted)]">
                        {fmtTime(k.at)} 발급 · {fmtTime(k.until)}까지 · {k.uses}번 씀{k.lastAt ? ` · 마지막 ${fmtTime(k.lastAt)}` : ""}
                      </span>
                      {k.state === "active" && (
                        <form action={revokeDevKeyAction} className="ml-auto">
                          <input type="hidden" name="id" value={k.id} />
                          <button type="submit" data-confirm={`'${k.label}' 열쇠를 회수할까요?\n바로 못 쓰게 되고, 되돌릴 수 없습니다(필요하면 새로 발급).`} className={buttonClass("secondary")}>
                            회수
                          </button>
                        </form>
                      )}
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="text-[var(--muted)]">발급한 열쇠가 없습니다.</p>
              )}
              <DevKeyIssue maxDays={DEV_MAX_DAYS} />
            </div>
          </Card>
        )}
        {owner && reboot && (
          <Card id="reboot" title="미니 PC 다시 켜기" help={{ kind: "panel", id: "server.reboot" }}>
            <div className="space-y-3 text-sm">
              <AutoRefresh active={reboot.waiting || reboot.running} every={15_000} />
              {reboot.waiting && (
                <p className="rounded-md bg-[var(--surface-2)] px-3 py-2" aria-live="polite">
                  요청함: 서버가 받아 가는 대로 다시 켭니다.
                </p>
              )}
              {reboot.running && (
                <p className="rounded-md bg-[var(--surface-2)] px-3 py-2" aria-live="polite">
                  다시 켜는 중({fmtTime(reboot.req!.taken!)}부터): 몇 분 동안 앱이 열리지 않다가 저절로 다시 열립니다.
                </p>
              )}
              {reboot.late && (
                <p className="rounded-md border border-[var(--danger)] bg-[var(--danger-soft)] px-3 py-2">
                  {fmtTime(reboot.req!.taken!)}에 다시 켜기를 시작했는데 아직 다시 켜졌다는 소식이 없습니다. ? 도움말의 &apos;다시 켜지지 않을 때&apos;를 보세요.
                </p>
              )}
              {reboot.result && !reboot.running && (
                <p>
                  마지막 결과 {fmtTime(reboot.result.at)}: {reboot.result.ok ? <Badge tone="ok">정상</Badge> : <Badge tone="danger">확인 필요</Badge>} {reboot.result.message}
                </p>
              )}
              {st?.rebootNeeded && <p className="text-[var(--warn)]">보안 업데이트를 마치려면 다시 켜야 합니다. 누르지 않으면 새벽 4시에 저절로 다시 켭니다.</p>}
              {!reboot.waiting && !reboot.running && (
                <form action={requestRebootAction} className="space-y-2">
                  <PasswordField help="server.rebootPassword" name="appPassword" required autoComplete="current-password" />
                  <SubmitButton variant="secondary" disabled={v.silent}>
                    지금 다시 켜기
                  </SubmitButton>
                </form>
              )}
            </div>
          </Card>
        )}
        {owner && standby && (
          <Card id="standby" title="사무실 대기 서버" help={{ kind: "panel", id: "server.standby" }}>
            <div className="space-y-3 text-sm">
              <AutoRefresh active={standby.waiting || standby.running || !!standby.tunnelPending || !!standby.agent?.ready} every={standby.waiting || standby.running || !!standby.tunnelPending || standby.health === "setup" ? 15_000 : 60_000} />
              {standby.owner && (
                <p className="rounded-md border border-[var(--warn)] bg-[var(--warn-soft)] px-3 py-2">
                  지금은 대기 서버가 앱을 맡고 있습니다({fmtTime(standby.owner.at)}부터). 본래 서버(집 미니 PC)는 다시 켜져도 앱을 열지 않고 기록을 따라 받습니다. 새 버전 올리기·되돌리기·접속 방식 바꾸기는 본래 서버로 전환한 뒤에 합니다. 위 &apos;서버 소식&apos;은 본래 서버 이야기라 멈춰 보입니다.
                </p>
              )}
              <p className="flex flex-wrap items-center gap-2">
                <Badge tone={standby.health === "ok" ? "ok" : standby.health === "warn" || standby.health === "setup" ? "warn" : standby.health === "down" ? "danger" : "neutral"}>{standby.text}</Badge>
                {standby.agent?.ts.ip && <span className="text-xs text-[var(--muted)]">집 서버 Tailscale {standby.agent.ts.ip}</span>}
              </p>
              {!standby.agent && <p className="text-[var(--muted)]">서버 소식을 기다리는 중입니다. 새 버전이 올라간 뒤 몇 분 안에 보입니다.</p>}
              {(standby.waiting || standby.running) && (
                <p className="rounded-md bg-[var(--surface-2)] px-3 py-2" aria-live="polite">
                  {standby.waiting ? "요청함: 서버가 받아 가는 대로 준비합니다." : "집 서버를 준비하는 중입니다(1~2분)."}
                </p>
              )}
              {standby.result && !standby.running && !(standby.agent?.ready && standby.result.ok) && (
                <p>
                  마지막 준비 {fmtTime(standby.result.at)}: {standby.result.ok ? <Badge tone="ok">끝남</Badge> : standby.result.login ? <Badge tone="warn">로그인 필요</Badge> : <Badge tone="danger">실패</Badge>} {standby.result.message}
                </p>
              )}
              {standby.agent?.ts.loginUrl && (
                <p className="rounded-md border border-[var(--warn)] bg-[var(--warn-soft)] px-3 py-2">
                  집 서버 Tailscale 로그인:{" "}
                  <a href={standby.agent.ts.loginUrl} target="_blank" rel="noreferrer" className="underline">
                    여기를 눌러 로그인
                  </a>
                  한 뒤 &apos;집 서버 준비&apos;를 한 번 더 누르세요.
                </p>
              )}
              {standby.agent && !standby.agent.ready && !standby.waiting && !standby.running && (
                <form action={requestStandbyAction}>
                  <SubmitButton disabled={v.silent}>집 서버 준비</SubmitButton>
                </form>
              )}
              {standby.agent?.ready && standby.command && standby.health === "setup" && (
                <div className="space-y-2">
                  <p>사무실 가상 PC 터미널에 아래 명령을 붙여 넣으세요.</p>
                  <code className="block break-all rounded-md bg-[var(--surface-2)] px-3 py-2 font-mono text-xs">{standby.command}</code>
                  <CopyButton text={standby.command} label="명령 복사" />
                </div>
              )}
              {standby.agent?.ready && (
                <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1">
                  <dt className="text-[var(--muted)]">데이터베이스</dt>
                  <dd>
                    {standby.rep?.connected
                      ? `${standby.rep.state === "streaming" ? "실시간 복제 중" : standby.rep.state === "catchup" ? "따라잡는 중" : standby.rep.state} · ${standby.rep.lagSec > 1 ? `${Math.round(standby.rep.lagSec)}초 늦음` : "1초 안에 따라옴"}`
                      : standby.rep?.slot
                        ? `이어지지 않음${standby.rep.slot.keptBytes > 0 ? ` · 집에 모아 둔 변경 ${fmtBytes(standby.rep.slot.keptBytes)}(10GB 넘으면 통째 다시 복사)` : ""}`
                        : "아직 시작 안 함"}
                  </dd>
                  <dt className="text-[var(--muted)]">사진·첨부 파일</dt>
                  <dd>{standbyFilesText(standby.agent)}</dd>
                  <dt className="text-[var(--muted)]">대기 서버</dt>
                  <dd>
                    {standby.agent.sync?.standby
                      ? [standby.agent.sync.standby.host, standby.agent.sync.ip, standby.agent.sync.standby.disk && `디스크 ${standby.agent.sync.standby.disk}`, standby.agent.sync.standby.memory && `메모리 ${standby.agent.sync.standby.memory}`].filter(Boolean).join(" · ")
                      : "아직 못 찾음"}
                  </dd>
                  <dt className="text-[var(--muted)]">사무실 앱</dt>
                  <dd>{standbyAppText(standby.agent)}</dd>
                  <dt className="text-[var(--muted)]">마지막 확인</dt>
                  <dd>{standby.agent.sync?.at ? `${fmtTime(standby.agent.sync.at)} · ${standby.agent.sync.ok ? "정상" : standby.agent.sync.message}` : "-"}</dd>
                </dl>
              )}
              {standby.agent?.ready && (
                <>
                  {/* 전환·토큰은 처음 접어 둔다(대표 2026-12-22). 접힌 줄에 지금 값만 */}
                  <details className="border-t border-[var(--line)] pt-3">
                    <summary className="cursor-pointer">
                      <span className="font-medium">전환</span>{" "}
                      <span className="text-[var(--muted)]">
                        {sbHost || "192.168.77.10:8088"} · 확인 {standby.probeSec}초·끊김 {standby.downSec}초 · 공장장 전환 {standby.managerSwitch ? "켜짐" : "꺼짐"} · 바꾸려면 누르세요
                      </span>
                    </summary>
                    <div className="mt-2 space-y-3">
                  <div className="space-y-1">
                    {sbHost ? (
                      <p>
                        전환은 대기 서버 화면에서만 합니다:{" "}
                        <a className="underline" href={`https://${sbHost}`} target="_blank" rel="noreferrer">
                          {sbHost}
                        </a>{" "}
                        (사무실 PC 는 http://192.168.77.10:8088)
                        {standby.agent.sync?.standby?.otunnel === "on" ? "" : standby.agent.sync?.standby?.otunnel === "off" ? " · standby 주소 터널이 아직 붙지 않음" : " · standby 주소 터널 토큰을 아래에 넣어야 밖에서 열림"}
                      </p>
                    ) : (
                      <p className="text-[var(--muted)]">앱 주소가 정해지지 않아 standby 주소를 만들 수 없습니다. 사무실 PC 에서 http://192.168.77.10:8088 로 엽니다.</p>
                    )}
                  </div>
                  <form action={setStandbyDetectAction} className="flex flex-wrap items-end gap-2">
                    <NumberField help="server.standbyProbeSec" name="probeSec" required defaultValue={standby.probeSec} unit="초" min={PROBE_SEC_RANGE[0]} max={PROBE_SEC_RANGE[1]} />
                    <NumberField help="server.standbyDownSec" name="downSec" required defaultValue={standby.downSec} unit="초" min={DOWN_SEC_RANGE[0]} max={DOWN_SEC_RANGE[1]} />
                    <SubmitButton variant="secondary">바꾸기</SubmitButton>
                    <span className="text-[var(--muted)]">지난 7일 짧은 끊김 {standby.agent.sync?.standby?.blips7 ?? 0}번</span>
                  </form>
                  <form action={setStandbyManagerAction} className="flex flex-wrap items-center gap-2">
                    <input type="hidden" name="on" value={standby.managerSwitch ? "0" : "1"} />
                    <span>
                      공장장 전환: <b>{standby.managerSwitch ? "켜짐" : "꺼짐"}</b>
                      <span className="text-[var(--muted)]"> · 켜면 본래 서버가 {MANAGER_AFTER_MIN}분 넘게 끊기고 대표가 전환하지 않았을 때 공장장도 전환할 수 있고 휴대폰 알림을 받습니다</span>
                    </span>
                    <SubmitButton variant="secondary">{standby.managerSwitch ? "끄기" : "켜기"}</SubmitButton>
                  </form>
                    </div>
                  </details>
                  <details className="border-t border-[var(--line)] pt-3">
                    <summary className="cursor-pointer">
                      <span className="font-medium">standby 주소 터널 토큰</span>{" "}
                      <span className="text-[var(--muted)]">
                        {standby.agent.sync?.standby?.otunnel === "on" ? "붙음" : standby.agent.sync?.standby?.otunnel === "off" ? "아직 붙지 않음" : "넣지 않음"}
                        {standby.tunnelResult?.ok ? ` · …${standby.tunnelResult.last4}` : ""} · 바꾸려면 누르세요
                      </span>
                    </summary>
                  <form action={submitStandbyTunnelAction} className="mt-2 space-y-2">
                    {standby.tunnelPending && <p className="rounded-md bg-[var(--surface-2)] px-3 py-2" aria-live="polite">넣음(…{standby.tunnelPending.last4}): 서버가 1분 안에 가져갑니다.</p>}
                    {standby.tunnelResult && !standby.tunnelPending && (
                      <p>
                        {fmtTime(standby.tunnelResult.at)} …{standby.tunnelResult.last4}: <Badge tone={standby.tunnelResult.ok ? "ok" : "danger"}>{standby.tunnelResult.ok ? "저장함" : "저장 못 함"}</Badge> {standby.tunnelResult.message}
                      </p>
                    )}
                    {/* 비밀번호 칸 앞에 글 칸이 있으면 브라우저가 로그인 아이디를 저절로 채운다(대표 2026-12-22) → 비밀번호를 먼저 */}
                    <PasswordField help="server.handoverPassword" name="appPassword" required autoComplete="current-password" />
                    <TextField help="server.standbyTunnelToken" name="token" required autoComplete="off" />
                    <SubmitButton variant="secondary">토큰 넣기</SubmitButton>
                  </form>
                  </details>
                </>
              )}
            </div>
          </Card>
        )}
        <Card title="서버 정보" help={{ kind: "panel", id: "server.info" }}>
          <div
            className={`mb-3 rounded-md border px-3 py-2 text-sm ${v.health.level === "ok" ? "border-[var(--ok)] bg-[var(--ok-soft)]" : v.health.level === "warn" ? "border-[var(--warn)] bg-[var(--warn-soft)]" : "border-[var(--danger)] bg-[var(--danger-soft)]"}`}
          >
            <span className="font-semibold">{v.health.level === "ok" ? "● 정상" : v.health.level === "warn" ? "▲ 주의" : "■ 위험"}</span>
            {v.health.reasons.length > 0 ? <span className="ml-2">{v.health.reasons.join(" · ")}</span> : <span className="ml-2 text-[var(--muted)]">모두 괜찮음</span>}
          </div>
          {v.silent && (
            <p className="mb-3 rounded-md border border-[var(--warn)] bg-[var(--warn-soft)] px-3 py-2 text-sm">
              {v.silentMin == null
                ? "서버가 아직 상태를 알려 오지 않았습니다. 미니 PC에서 설명서의 '원격 관리 켜기' 명령을 한 번 실행하세요."
                : `서버 소식이 ${v.silentMin}분째 없습니다(${SILENT_MIN}분 넘으면 표시). 미니 PC 전원·자택 인터넷을 확인하세요. 앱이 열린다면 상태 알림만 멈춘 것입니다.`}
            </p>
          )}
          {st ? (
            <>
              <dl className="grid grid-cols-[max-content_minmax(0,1fr)] gap-x-3 gap-y-0.5 text-sm">
                {[
                  ...rows,
                  ["마지막 백업", st.lastBackup ? backupLabel(st.lastBackup).replace(/^20\d\d-/, "") : "-"] as [string, string],
                  [
                    "복구 연습",
                    st.lastRestore
                      ? `${backupLabel(st.lastRestore).replace(/^20\d\d-/, "")}${nextRestore(st.lastRestore) ? ` · 다음 ${nextRestore(st.lastRestore).slice(5)}` : ""}`
                      : "아직 없음 · 30일마다 새벽 4시",
                  ] as [string, string],
                ].map(([k, val]) => (
                  <div key={k} className="contents">
                    <dt className="text-[var(--muted)]">{k}</dt>
                    <dd className="break-words">
                      {/* 대표 2026-12-15 '화면 정리정돈': ' · ' 마디 안에서는 꺾지 않고 마디 사이에서만 줄을 바꾼다 */}
                      {val.split(" · ").map((part, i) => (
                        <span key={i}>
                          {i > 0 && " · "}
                          <span className="inline-block max-w-full">{part}</span>
                        </span>
                      ))}
                    </dd>
                  </div>
                ))}
              </dl>
              {st.offsite === "oracle" && (
                <p className="mt-2 rounded-md border border-[var(--warn)] bg-[var(--warn-soft)] px-3 py-2 text-sm">
                  바깥 백업이 오라클 일본 오사카 저장소로도 올라갑니다(암호화됨). 개인정보 처리방침에는 &lsquo;국외로 옮기지 않습니다&rsquo;라고 되어 있으니, 바깥 보관을 끄거나(서버 .env 의 BACKUP_PAR_URL 비우기) 처리방침에 국외 보관을 적어 주세요.
                </p>
              )}
              <p className="mt-2 text-xs text-[var(--muted)]">알려 온 때 {fmtTime(st.at)} · 1분마다 새로 받음</p>
            </>
          ) : null}
        </Card>
      {owner && (
          <Card id="security" title="보안(공격 막기)" help={{ kind: "panel", id: "server.security" }}>
            <div className="space-y-3 text-sm">
              <p>
                지금 막고 있는 주소 <b>{sec.blocks.length}</b>개 · 오늘 새로 막음 <b>{sec.todayBlocks}</b>번 · 외국 접속 막기{" "}
                {sec.geoOn ? <Badge tone="ok">켜짐</Badge> : <Badge>꺼짐</Badge>}
              </p>
              <p className="text-xs text-[var(--muted)]">
                자동으로 막는 기준: 한 주소에서 {RULES.loginWindowMin}분 안에 로그인 실패 {pol["auth.ip_login_fails"]}번(1시간), 1분에 요청 {pol["auth.flood_per_min"]}번({pol["auth.flood_block_minutes"]}분, 그림·스크립트 파일과 화면 미리 불러오기는 세지 않음. 공업사 인터넷·로그인한 직원 주소는 {pol["auth.flood_trusted_per_min"]}번까지 막지 않고 알리기만), 1분에 취약점 찾기 {pol["auth.scan_per_min"]}번(하루). 막으면 대표에게 알림이 갑니다. 공유기 안 주소, 서버 자신의 주소, 아래 &lsquo;막지 않을 주소&rsquo;는 막지 않습니다.{" "}
                <Link href="/settings/policies?g=security" className="text-[var(--accent)]">
                  기준 고치기
                </Link>
              </p>
              {sec.blocks.length > 0 && (
                <ul className="divide-y divide-[var(--line)] rounded-md border border-[var(--line)]">
                  {sec.blocks.map((b) => (
                    <li key={b.ip} className="flex flex-wrap items-center justify-between gap-2 px-3 py-2">
                      <span>
                        <b className="font-mono">{b.ip}</b> <span className="text-[var(--muted)]">{b.reason} · {fmtTime(b.until)}까지</span>
                      </span>
                      <span className="flex flex-wrap gap-2">
                        <form action={unblockIpAction}>
                          <input type="hidden" name="ip" value={b.ip} />
                          <SubmitButton variant="secondary">풀기</SubmitButton>
                        </form>
                        <form action={allowIpAction}>
                          <input type="hidden" name="ip" value={b.ip} />
                          <SubmitButton variant="secondary">풀고 앞으로 막지 않기</SubmitButton>
                        </form>
                      </span>
                    </li>
                  ))}
                </ul>
              )}
              <details className="border-t border-[var(--line)] pt-3">
                <summary className="cursor-pointer">
                  <span className="font-medium">외국 접속 막기</span> <span className="text-[var(--muted)]">{sec.geoOn ? "켜짐" : "꺼짐"} · 바꾸려면 누르세요</span>
                </summary>
                <form action={setGeoBlockAction} className="mt-2 space-y-2">
                  <RadioRow help="server.geoBlock" name="geo" required defaultValue={sec.geoOn ? "on" : "off"} options={[{ value: "on", label: "켜기(국내만)", tone: "ok" }, { value: "off", label: "끄기" }]} />
                  <p className="text-xs text-[var(--muted)]">
                    {sec.kr ? `국내 주소 목록 ${sec.kr.n.toLocaleString("ko-KR")}묶음 · ${fmtTime(sec.kr.at)} 받음(한 주마다 새로 받음)` : "국내 주소 목록을 아직 받지 못했습니다. 서버가 받아 오면 켤 수 있습니다."}
                  </p>
                  <SubmitButton>저장</SubmitButton>
                </form>
              </details>
              <details className="border-t border-[var(--line)] pt-3">
                <summary className="cursor-pointer">
                  <span className="font-medium">막지 않을 주소</span> <span className="text-[var(--muted)]">{sec.allow.length ? `${sec.allow.length}개` : "없음"} · 대표 자택·사무실처럼 믿는 주소</span>
                </summary>
                {sec.allow.length > 0 && (
                  <ul className="mt-2 divide-y divide-[var(--line)] rounded-md border border-[var(--line)]">
                    {sec.allow.map((a) => (
                      <li key={a} className="flex items-center justify-between gap-2 px-3 py-1.5">
                        <b className="font-mono">{a}</b>
                        <form action={disallowIpAction}>
                          <input type="hidden" name="ip" value={a} />
                          <SubmitButton variant="secondary" confirm={`${a} 를 막지 않을 주소에서 뺄까요?`}>
                            빼기
                          </SubmitButton>
                        </form>
                      </li>
                    ))}
                  </ul>
                )}
                <form action={allowIpAction} className="mt-2 space-y-2">
                  <TextField help="server.allowIp" name="ip" required />
                  <SubmitButton>더하기</SubmitButton>
                </form>
              </details>
              <details className="border-t border-[var(--line)] pt-3">
                <summary className="cursor-pointer">
                  <span className="font-medium">주소 직접 막기</span> <span className="text-[var(--muted)]">오류 기록·접속에서 수상한 주소를 막습니다</span>
                </summary>
                <form action={blockIpAction} className="mt-2 space-y-2">
                  <TextField help="server.blockIp" name="ip" required />
                  <NumberField help="server.blockHours" name="hours" required defaultValue={24} unit="시간" min={1} max={8760} />
                  <SubmitButton>막기</SubmitButton>
                </form>
              </details>
              {sec.log.length > 0 && (
                <details className="border-t border-[var(--line)] pt-3">
                  <summary className="cursor-pointer">최근 차단 기록 {sec.log.length}건</summary>
                  <ul className="mt-2 space-y-1 text-xs">
                    {sec.log.slice(0, 30).map((b, i) => (
                      <li key={`${b.ip}-${b.at}-${i}`}>
                        <span className="text-[var(--muted)]">{fmtTime(b.at)}</span> <span className="font-mono">{b.ip}</span> {b.reason}
                      </li>
                    ))}
                  </ul>
                </details>
              )}
              {v.ddns.length > 0 && (
                <details className="border-t border-[var(--line)] pt-3">
                  <summary className="cursor-pointer">앱 주소 자동 고치기 기록 {v.ddns.length}건</summary>
                  <ul className="mt-2 space-y-1 text-xs">
                    {v.ddns.map((e, i) => (
                      <li key={`${e.at}-${i}`}>
                        <span className="text-[var(--muted)]">{e.at}</span> {e.kind === "changed" ? <Badge tone="accent">바뀜</Badge> : <Badge tone="danger">실패</Badge>} {e.message}
                      </li>
                    ))}
                  </ul>
                </details>
              )}
            </div>
          </Card>
      )}
      {owner && vs && (
          <Card id="virus" title="바이러스 검사" help={{ kind: "panel", id: "server.virus" }}>
            <div className="space-y-2 text-sm">
              <p>
                백신{" "}
                {!clamHost() ? <Badge>이 서버는 안 씀</Badge> : av ? <Badge tone="ok">정상</Badge> : <Badge tone="warn">멈춤 — 파일은 받고 밤에 다시 검사</Badge>}
                {av && <span className="ml-2 text-xs text-[var(--muted)]">정의 {av.split("/").slice(1).join(" · ")}</span>}
              </p>
              <p className="text-xs text-[var(--muted)]">
                올릴 때 검사하고, 매일 새벽 3시에 그날 들어온 파일을, 일요일 밤에는 보관 파일 전체를 새 정의로 다시 검사합니다.
                {vs.last && ` 마지막 밤 검사 ${fmtTime(vs.last.at)} · ${vs.last.scanned}개`}
                {vs.lastFullAt && ` · 마지막 전체 검사 ${fmtTime(vs.lastFullAt)}`}
                {vs.full && " · 전체 검사 이어서 하는 중"}
                {lastDown && ` · 최근 백신 응답 없음 ${fmtTime(lastDown.toISOString())}`}
              </p>
              {(vs.found ?? []).length > 0 && (
                <ul className="divide-y divide-[var(--line)] rounded-md border border-[var(--line)]">
                  {(vs.found ?? []).slice(0, 10).map((f) => (
                    <li key={f.path + f.at} className="px-3 py-2">
                      <b>{f.name}</b> <span className="text-[var(--muted)]">{f.how} · {fmtTime(f.at)} · {f.path}(격리함)</span>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </Card>
      )}
      {owner && promise && (
          <Card id="promise" title="약속 점검" help={{ kind: "panel", id: "server.promise" }}>
            <div className="space-y-3 text-sm">
              <p className="text-xs text-[var(--muted)]">
                매일 {promise.cfg.at}에 작업 중인 차와 최근 {promise.cfg.days}일 안에 끝난 차를 점검합니다.
                {promise.last && ` 마지막 ${fmtTime(promise.last.at)}${promise.last.ok === false ? " · 실패" : ""}`}
                {` · 지금 어긋남 ${promise.open.length}건 · 바로잡혀 닫힌 것 ${promise.closed}건`}
              </p>
              <form action={savePromiseAction} className="space-y-2">
                <CheckGroup
                  help="server.promiseOn"
                  name="on"
                  options={promise.promises.map((p) => ({ value: p.key, label: p.open ? `${p.label} — 지금 ${p.open}건` : p.label }))}
                  defaultChecked={promise.promises.filter((p) => p.on).map((p) => p.key)}
                />
                <div className="flex flex-wrap items-start gap-3">
                  <TextField help="server.promiseAt" name="at" type="time" required defaultValue={promise.cfg.at} />
                  <NumberField help="server.promiseDays" name="days" required unit="일" min={1} defaultValue={promise.cfg.days} />
                  <NumberField help="server.promiseOpenMin" name="openMin" required unit="분" min={1} defaultValue={promise.cfg.openMin} />
                </div>
                <CheckGroup help="server.promiseAsk" name="ask" options={[{ value: "1", label: "새로 어긋난 것은 개발자 Q&A 로 자동으로 묻기" }]} defaultChecked={promise.cfg.ask ? ["1"] : []} />
                <div className="flex flex-wrap gap-2">
                  <SubmitButton>저장</SubmitButton>
                </div>
              </form>
              <form action={runPromiseAction}>
                <SubmitButton variant="secondary">지금 점검</SubmitButton>
              </form>
              {promise.open.length > 0 && (
                <>
                  <ul className="divide-y divide-[var(--line)] rounded-md border border-[var(--line)]">
                    {promise.open.map((f, i) => (
                      <li key={f.id} data-more={i >= PROMISE_FIRST ? "" : undefined} hidden={i >= PROMISE_FIRST} className="px-3 py-2">
                        <div className="flex flex-wrap items-center gap-x-2">
                          {f.href ? <Link href={f.href} className="font-semibold underline">{f.label}</Link> : <b>{f.label}</b>}
                          <span className="text-xs text-[var(--muted)]">{promiseLabel(f.check)} · {fmtTime(f.firstSeen)}부터{f.asked ? " · 개발자에게 물음" : ""}</span>
                        </div>
                        <div className="text-xs">{f.detail}</div>
                      </li>
                    ))}
                  </ul>
                  {promise.open.length > PROMISE_FIRST && <MoreRows hidden={promise.open.length - PROMISE_FIRST} />}
                </>
              )}
            </div>
          </Card>
      )}
      {owner && st && (
          <Card id="mode" title="접속 방식" help={{ kind: "panel", id: "server.mode" }}>
            <AutoRefresh active={v.mode.pending || v.mode.running} />
            {(() => {
              const other = direct ? "tunnel" : "direct";
              const busy = v.mode.pending || v.mode.running;
              const why = v.silent
                ? "서버 소식이 끊겨 있어 바꿀 수 없습니다"
                : v.pending || v.running
                  ? "새 버전을 올리는 중이라 끝난 뒤 바꿀 수 있습니다"
                  : other === "tunnel" && !st.tunnelReady
                    ? "서버에 터널 토큰이 없어 터널로 바꿀 수 없습니다(서버 설명서 3단계)"
                    : !st.cfReady
                      ? "서버에 클라우드플레어 API 토큰이 없습니다. 설정 › 도메인에서 먼저 넣어 주세요"
                      : "";
              const r = v.mode.result;
              return (
                <div className="space-y-3 text-sm">
                  <p>
                    지금: <Badge tone="ok">{MODE[st.mode] ?? (st.mode || "-")}</Badge>{" "}
                    <span className="text-[var(--muted)]">
                      {direct ? "공유기 443번으로 미니 PC에 바로 들어옵니다(빠름)." : "클라우드플레어를 거쳐 들어옵니다(공유기 포트를 열지 않음, 조금 느림)."}
                    </span>
                  </p>
                  {busy ? (
                    <Notice>
                      {MODE[v.mode.req?.to ?? ""] ?? ""}{josa(MODE[v.mode.req?.to ?? ""] ?? "", "으로")} {v.mode.running ? "바꾸는 중입니다(1~5분)" : "바꾸기를 요청했습니다. 서버가 몇 초 안에 받아 갑니다"}. 그동안 앱이 잠시 안 열릴 수 있습니다. 안 되면 원래 방식으로 저절로 되돌아갑니다.
                    </Notice>
                  ) : (
                    <form action={requestModeAction} className="space-y-1">
                      <input type="hidden" name="to" value={other} />
                      <SubmitButton variant="secondary" disabled={!!why}>
                        {MODE[other]}{josa(MODE[other], "으로")} 바꾸기
                      </SubmitButton>
                      <p className="text-xs text-[var(--muted)]">
                        {why ||
                          (other === "tunnel"
                            ? "공격이 몰리거나 공유기를 바꿀 때처럼 직접 접속이 어려울 때 씁니다. 메뉴가 0.3~0.5초쯤 느려집니다."
                            : "공유기 443 포트 포워딩이 되어 있어야 합니다. 서버가 확인하고, 안 되면 터널로 되돌립니다.")}
                      </p>
                    </form>
                  )}
                  {r && (
                    <p className="text-xs">
                      지난 바꾸기 {fmtTime(r.at)}: {r.ok ? <Badge tone="ok">성공</Badge> : <Badge tone="danger">실패</Badge>} {r.message}
                    </p>
                  )}
                  {direct && (
                    <p>
                      http:// 넘기기:{" "}
                      {st.http80 === "ok" ? (
                        <>
                          <Badge tone="ok">켜짐</Badge> http:// 로 열거나 주소만 보내도 https:// 로 넘어갑니다.
                        </>
                      ) : st.http80 === "closed" ? (
                        <>
                          <Badge tone="warn">공유기 설정 필요</Badge> 공유기 포트 포워딩에 <b>외부 80 → 내부 IP {st.lanIp || "(미니 PC 주소)"}, 내부 80, TCP</b> 한 줄을 더 넣어 주세요(서버 설명서 9-1). 넣으면 10분 안에 여기 &apos;켜짐&apos;으로 바뀝니다.
                        </>
                      ) : (
                        <span className="text-[var(--muted)]">새 버전이 올라간 뒤 10분 안에 확인합니다.</span>
                      )}
                    </p>
                  )}
                </div>
              );
            })()}
          </Card>
      )}
        <Card title="업데이트 이력" help={{ kind: "panel", id: "server.history" }}>
          {v.history.length ? (
            <>
            <ul className="divide-y divide-[var(--line)]">
              {v.history.map((e, i) => (
                // 처음 몇 줄만 보이고, PC 에서는 옆 패널 바닥까지 들어가는 만큼 더, 남은 줄은 '더보기'(대표 지시 2026-12-04)
                <li key={`${e.at}-${i}`} data-more={i >= HISTORY_FIRST ? "" : undefined} hidden={i >= HISTORY_FIRST} className="py-2">
                  <details>
                    <summary className="flex cursor-pointer flex-wrap items-center gap-2 text-sm">
                      <span className="font-mono text-xs text-[var(--muted)]">{e.at}</span>
                      {e.ok ? isRollback(e.how) ? <Badge tone="warn">되돌림</Badge> : <Badge tone="ok">올림</Badge> : <Badge tone="danger">실패</Badge>}
                      <span className="text-xs text-[var(--muted)]">{HOW_LABEL[e.how] ?? e.how}</span>
                      {/* 버전·변경 수는 늘 둘째 줄(글자 수·창 폭에 따라 한 줄/두 줄이 섞이지 않게, 대표 2026-12-10) */}
                      {e.ok ? (
                        <span className="basis-full">
                          <span className="font-mono text-xs">
                            {e.fromLabel || e.from || "?"} → {e.toLabel || e.to}
                          </span>
                          {e.changes.length > 0 && <span className="ml-2 text-xs">{isRollback(e.how) ? "빠진" : ""} 변경 {e.changes.length}개</span>}
                        </span>
                      ) : (
                        <span className="basis-full text-xs">{e.message}</span>
                      )}
                    </summary>
                    <div className="mt-2 pl-1">
                      {e.ok ? (
                        <>
                          {isRollback(e.how) && e.changes.length > 0 && <p className="mb-1 text-xs text-[var(--muted)]">되돌려서 잠시 빠진 변경입니다. 고친 새 버전이 올라가면 다시 들어갑니다.</p>}
                          <Changes list={e.changes} />
                        </>
                      ) : (
                        <p className="text-xs text-[var(--muted)]">{isRollback(e.how) ? "원래 버전이 그대로 돌고 있습니다." : /저절로 되돌림/.test(e.message) ? "이력의 '되돌림' 줄처럼 직전 버전으로 저절로 되돌렸습니다." : "이전 버전이 그대로 돌고 있습니다."} 계속 실패하면 미니 PC를 다시 켠 뒤 &lsquo;지금 새 버전 올리기&rsquo;를 한 번 더 누르고, 그래도 실패하면 자동 올리기를 꺼 두고 지금 버전을 그대로 쓰세요.</p>
                      )}
                    </div>
                  </details>
                </li>
              ))}
            </ul>
            {v.history.length > HISTORY_FIRST && <MoreRows hidden={v.history.length - HISTORY_FIRST} />}
            </>
          ) : (
            <p className="text-sm text-[var(--muted)]">아직 이력이 없습니다. 서버가 다음 상태 알림 때 그동안의 업데이트 기록을 보내 줍니다.</p>
          )}
        </Card>
        <Card title="24시간 흐름" help={{ kind: "panel", id: "server.trend" }}>
          {v.series.length ? (
            <>
              <div className="grid gap-4">
                {charts.map((c) => (
                  <Spark key={c.title} title={c.title} kind={c.kind} points={grid(v.series, now, c.pick)} />
                ))}
              </div>
              <p className="mt-3 text-xs text-[var(--muted)]">5분마다 한 점입니다. 그래프에 마우스나 손가락을 대면 그때 값이 나옵니다. 선이 끊긴 곳은 서버 소식이 없던 때입니다.</p>
              {hours.length > 0 && (
                <details className="mt-3 text-sm">
                  <summary className="cursor-pointer">표로 보기(1시간 단위)</summary>
                  <div className="mt-2 overflow-x-auto">
                    <table className="w-full text-right text-xs tabular-nums">
                      <thead className="text-[var(--muted)]">
                        <tr>
                          <th className="py-1 text-left font-normal">시각</th>
                          {direct && <th className="font-normal">요청</th>}
                          {direct && <th className="font-normal">오류</th>}
                          <th className="font-normal">{direct ? "느린 쪽" : "앱 응답"}</th>
                          <th className="font-normal">보낸</th>
                          <th className="font-normal">받은</th>
                          <th className="font-normal">CPU</th>
                        </tr>
                      </thead>
                      <tbody>
                        {hours.map((h) => (
                          <tr key={h.at} className="border-t border-[var(--line)]">
                            <td className="py-1 text-left">{h.at}</td>
                            {direct && <td>{h.reqs >= 0 ? h.reqs.toLocaleString("ko-KR") : "-"}</td>}
                            {direct && <td>{h.errors >= 0 ? h.errors : "-"}</td>}
                            <td>{(direct ? h.p95 : h.app) >= 0 ? fmtValue("ms", direct ? h.p95 : h.app) : "-"}</td>
                            <td>{h.tx >= 0 ? fmtBytes(h.tx) : "-"}</td>
                            <td>{h.rx >= 0 ? fmtBytes(h.rx) : "-"}</td>
                            <td>{h.cpu >= 0 ? `${h.cpu}%` : "-"}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </details>
              )}
            </>
          ) : (
            <p className="text-sm text-[var(--muted)]">아직 모인 기록이 없습니다. 서버가 1분마다 알려 오는 값을 5분 칸으로 모아 24시간까지 보여 줍니다.</p>
          )}
        </Card>
      </Panels>
    </>
  );
}

/** 사무실 대기 서버 '사진·첨부 파일' 줄: 첫 복사 진행률, 또는 바로 보내기·5분 점검 */
function standbyAppText(a: NonNullable<Awaited<ReturnType<typeof standbyView>>["agent"]>) {
  const vm = a.sync?.standby;
  if (!vm) return "-";
  const sw = vm.switch;
  if (sw?.running) return `전환 중 · ${sw.message}`;
  const base = vm.appReady ? `준비됨(${vm.app}) · 전환하면 1~3분 안에 열림` : vm.appPrev ? `새 버전 만드는 중(10~20분) · 그 사이 전환하면 바로 앞 버전(${vm.app})으로 엶` : vm.building ? "만드는 중(10~20분)" : vm.app ? `옛 버전(${vm.app}) · 곧 새로 만듦` : "아직 없음 · 곧 만듦";
  const last = sw && !sw.ok && sw.at ? ` · 마지막 전환 ${fmtTime(sw.at)} 멈춤: ${sw.message}` : "";
  return base + last;
}

function standbyFilesText(a: NonNullable<Awaited<ReturnType<typeof standbyView>>["agent"]>) {
  const sy = a.sync;
  const vm = sy?.standby?.files ? ` · 대기 서버에 ${sy.standby.files}` : "";
  if (!sy?.filesAt) {
    if (a.progress && a.progress.total > 0) return `첫 복사 중 ${a.progress.pct}% (${fmtBytes((a.progress.total * a.progress.pct) / 100)} / ${fmtBytes(a.progress.total)})`;
    return sy?.ok ? `첫 복사 중${vm}(처음에는 몇 시간)` : "아직 안 보냄";
  }
  const w = a.watch;
  const check = `5분 점검 ${fmtTime(sy.filesAt)}`;
  if (!w) return `5분마다 보냄 · ${check}${vm}`;
  return [
    "바로 보냄 켜짐",
    // 마지막 한 번에 보낸 수만(대표 2026-12-23). 옛 판은 수가 없어 시각만
    w.sentAt ? `마지막으로 보낸 것 ${fmtTime(w.sentAt)}${w.lastN != null ? `(${w.lastN}개)` : ""}` : "켜진 뒤 새 파일 없음",
    w.pending > 0 ? `보낼 것 ${w.pending}개 남음` : "남은 것 없음",
    w.err,
    check,
  ]
    .filter(Boolean)
    .join(" · ");
}
