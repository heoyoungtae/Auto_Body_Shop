import { Plate } from "@/app/_plate";
import Link from "@/app/_link";
import { getDb } from "@/db/runtime";
import { can } from "@/modules/auth/permissions";
import { PORTAL_STEPS } from "@/modules/money/credit-rules";
import { seoulDate, seoulDateTime, seoulDateTimeLocal } from "@/modules/platform/time";
import { liveOf, portalCustomers, portalDoneKinds, portalOrders, techbayAttachCandidates, techbayIntakeOrders, techbayStatus, techbayWatchInfo } from "@/modules/partner/service";
import type { TechbayOrder } from "@/modules/partner/techbay";
import { countKinds, DONE_KINDS, isDoneKind, outInPeriod, type DoneInfo, type DoneKind } from "@/modules/partner/done-kind";
import { PeriodSet } from "../_list-bar-parts";
import { needsTechbayCheck } from "@/modules/partner/techbay-check";
import { reworkHintForOrder, reworkHintOf } from "@/modules/repair/rework-store";
import { resumeHintForOrder, resumeHintOf } from "@/modules/repair/parts-out";
import { noRepairHintForOrder, noRepairHintOf } from "@/modules/repair/no-repair";
import { techbayOrderPreviews, techbayPreview, type TechbayPreview } from "@/modules/partner/techbay-preview";
import { AssistForm } from "../_assist";
import { koMoney } from "../_format";
import { CheckGroup, RadioRow, SelectField, TextField } from "../_input";
import { partnerApproveOn, partnerAwaiting } from "@/modules/repair/estimate-approval";
import { PARTNER_CHANNELS } from "@/modules/repair/estimate-rules";
import { requireUser, userMessage } from "../_lib/session";
import { SubmitButton } from "../_submit";
import { Badge, buttonClass, Card, Empty, ErrorBox, Notice, PageTitle } from "../_ui";
import { PreviewBody } from "../consults/[id]/estimate-preview";
import { importAction, partnerApproveAction } from "./actions";
import { PortalSteps, TechbayCells } from "./portal-steps";
import { ListSearch } from "./list-search";
import { PreviewDialog } from "./preview-dialog";
import { memoWithoutHolidayNote } from "@/modules/partner/techbay-needs";
import { RefreshStates } from "./refresh-states";
import { MenuCount } from "../_menu-count";
import { josa } from "@/modules/platform/josa";

type Q = { customer?: string; tab?: string; kind?: string; from?: string; to?: string; p?: string; load?: string; src?: string; error?: string; notice?: string };
const isDay = (v: string | undefined): v is string => !!v && /^\d{4}-\d{2}-\d{2}$/.test(v);

/** 단계별 목록(대표 2026-12-07 "상품화 접수된/입고완료된/상품화 완료된 주문으로 나누기") */
/** 상품화 앱에서만 끝난 주문 표시(payload.outside) */
const outsideOf = (o: { payload: unknown }) => ((o.payload as { outside?: { reason: string } } | null)?.outside ?? null);

const TABS = { wait: "상품화접수", in: "입고완료", done: "상품화 완료" } as const;
type Tab = keyof typeof TABS;
const isTab = (s: string | undefined): s is Tab => !!s && s in TABS;

/**
 * 테크베이 상품화 접수(대표 2026-12-07 '제안대로 모두'): 읽어 오기 단추 없이 화면에 들어오면 상품화접수 목록을 늘 보인다.
 * 줄마다 주문 번호(누르면 예상 견적 창)·예상 금액·'입고'. '입고'를 누르는 순간 그 주문을 최종본으로 다시 읽어 상담을 만들고
 * 작업 내용 확인으로 간다(확인을 마치면 입고되고 상품화 앱에 입고완료가 간다). 읽기만 해서는 테크베이에 아무것도 보내지 않는다.
 * 불러온 주문은 상품화접수(입고 전)·입고완료·상품화 완료 세 목록으로 나눈다. 놓친 건(상품화 앱에서 먼저 입고완료)은 입고완료 목록 위.
 * ?load·?src 는 옛 주소라 무시한다
 */
export default async function PortalOrdersPage({ searchParams }: { searchParams: Promise<Q> }) {
  const q = await searchParams;
  const user = await requireUser();
  if (!can(user, "portal.order")) return <p className="text-sm text-[var(--muted)]">테크베이 상품화 접수는 대표·공장장·상담원이 씁니다.</p>;
  const db = await getDb();
  const [st, custs, list, partnerOn, watch] = await Promise.all([techbayStatus(db), portalCustomers(db), portalOrders(db), partnerApproveOn(db), techbayWatchInfo(db)]);
  // 간소화 '업체 고객 담당자 승인 기록'을 켰을 때만: 승인 기다리는 업체 견적을 여러 대 한 번에 기록(대표 2026-12-03)
  const awaiting = partnerOn ? await partnerAwaiting(db) : [];
  const techbayCusts = custs.filter((c) => c.portal === "techbay");
  const custId = q.customer && techbayCusts.some((c) => c.id === q.customer) ? q.customer : (techbayCusts[0]?.id ?? "");
  // 화면에 들어올 때마다 상품화접수(아직 안 불러온 것)와 놓친 건을 읽는다. 저장하지 않는다
  let loaded: Awaited<ReturnType<typeof techbayIntakeOrders>> | null = null;
  let loadError = "";
  let previews = new Map<string, TechbayPreview>();
  if (st.connected && custId) {
    try {
      loaded = await techbayIntakeOrders(db, user);
      if (loaded.connected) previews = await techbayOrderPreviews(db, custId, loaded.requested).catch(() => new Map());
    } catch (e) {
      loadError = userMessage(e);
    }
  }
  const fresh = loaded?.connected ? loaded.requested : [];
  const missed = loaded?.connected ? loaded.missed : [];
  // 상품화 앱이 끊겼을 때 손으로 만든 상담(같은 번호판)과 이을 수 있는 주문(대표 2026-12-07 점검 12번)
  const attach = await techbayAttachCandidates(db, [...fresh, ...missed]).catch(() => new Map<string, { consultId: string; docNo: string; roDocNo: string | null }>());
  // 마지막으로 상품화 앱을 읽은 시각(주문마다 남긴 것 가운데 가장 늦은 것)
  const lastLive = list.reduce<string | null>((m, o) => {
    const a = liveOf(o.o)?.at ?? null;
    return a && (!m || a > m) ? a : m;
  }, null);
  // 불러온 주문의 단계: 상품화 완료(상품화 앱) > 입고완료(수리 건 있음) > 상품화접수(상담만, 예전에 미리 불러 둔 것)
  const stageOf = (o: (typeof list)[number]): Tab => (liveOf(o.o)?.status === "completed" ? "done" : o.ro ? "in" : "wait");
  const byTab: Record<Tab, typeof list> = { wait: [], in: [], done: [] };
  for (const o of list) byTab[stageOf(o)].push(o);
  // 상담만 만든 접수 건(입고 전)의 예상 견적과 다음 할 곳(작업 내용 확인 또는 상담)
  type RwHint = { text: string; sure: boolean } | null;
  const waitInfo = new Map<string, { p: TechbayPreview | null; check: boolean; rw: RwHint }>();
  const rwOf = (h: { text: string; words: string[] } | null | undefined): RwHint => (h ? { text: h.text, sure: h.words.length > 0 } : null);
  for (const o of byTab.wait) {
    if (o.o.platform !== "techbay" || !o.o.consultationId) continue;
    waitInfo.set(o.o.id, { p: await techbayPreview(db, o.o.consultationId).catch(() => null), check: await needsTechbayCheck(db, o.o.consultationId), rw: rwOf(await reworkHintOf(db, o.o.consultationId)) });
  }
  // 재접수(보증 재작업)일 수 있는 주문(대표 2026-12-07): 번호판 옆 표시, 마우스를 올리면 까닭
  const freshRw = new Map<string, NonNullable<RwHint>>();
  for (const r of fresh) {
    const h = await reworkHintForOrder(db, r);
    if (h) freshRw.set(r.hashId, rwOf(h)!);
  }
  // 부품대기로 나가 있는 같은 차(재입고, 같은 수리 건 이어 받기, 대표 2026-12-07)
  const backMark = new Map<string, string>();
  for (const r of fresh) {
    const h = await resumeHintForOrder(db, r);
    if (h) backMark.set(r.hashId, `${h.docNo} · ${h.note}`);
  }
  for (const o of byTab.wait) {
    const h = o.o.consultationId ? await resumeHintOf(db, o.o.consultationId) : null;
    if (h) backMark.set(o.o.id, `${h.docNo} · ${h.note}`);
  }
  // 최근 수리 없이 출고한 같은 차(대표 2026-12-10)
  const nrMark = new Map<string, string>();
  for (const r of fresh) {
    const h = await noRepairHintForOrder(db, r);
    if (h) nrMark.set(r.hashId, `${h.docNo} · ${h.reason} · ${h.days}일 전`);
  }
  for (const o of byTab.wait) {
    const h = o.o.consultationId ? await noRepairHintOf(db, o.o.consultationId) : null;
    if (h) nrMark.set(o.o.id, `${h.docNo} · ${h.reason} · ${h.days}일 전`);
  }
  const nrTag = (t: string | undefined) => (t ? <span title={`최근 수리 없이 출고한 차: ${t}`} className="ml-1 rounded bg-[var(--surface-2)] px-1 text-xs font-normal text-[var(--muted)]">수리 안 함</span> : null);
  const reMark = (t: string | undefined) => (t ? <span title={`부품대기 재입고일 수 있음: ${t}. 작업 내용 확인 화면에서 '이어 받기'`} className="ml-1 rounded bg-[var(--accent-soft)] px-1 text-xs font-normal text-[var(--accent)]">재입고?</span> : null);
  const rwMark = (t: string | null | undefined) => (t ? <span title={`재접수(보증 재작업)일 수 있음: ${t}`} className="ml-1 rounded bg-[var(--warn-soft)] px-1 text-xs font-normal text-[var(--warn)]">재접수?</span> : null);
  // 숫자는 상품화 앱 탭과 같은 범위(대표 2026-12-15 "수량을 맞출 것"): 입고완료에는 아직 안 불러온 놓친 건도 센다
  const counts: Record<Tab, number> = { wait: fresh.length + byTab.wait.length, in: byTab.in.length + missed.length, done: byTab.done.length };
  // 처음 여는 목록: 입고할 접수 건이 있으면 상품화접수, 없으면 입고완료
  const tab: Tab = isTab(q.tab) ? q.tab : counts.wait ? "wait" : "in";
  // 입고완료 목록은 RO 번호 큰 것부터, 상품화 완료도 같다
  // 상품화 완료 구분(대표 2026-12-15 "수리없이 출고나 보증 건도 목록화"): 청구·수리 없이 출고·보증·출고 전
  const kinds = tab === "done" ? await portalDoneKinds(db, byTab.done) : new Map<string, DoneInfo>();
  // 상품화 완료 기간 조회(대표 2026-12-16 "탭 옆에 기간 조회 칸"): 출고 일시로 거른다. 기간을 고르면 출고 전 주문은 빠진다
  // 처음 열면 오늘 출고한 것만(대표 2026-12-17 "오늘 온이 기본"). 전체 기간은 p=all(두 칸 비우고 거르기·'오늘' 끄기)
  const today = seoulDate();
  const allDays = q.p === "all";
  const [pa, pb] =
    tab !== "done" ? [null, null] : isDay(q.from) || isDay(q.to) ? [isDay(q.from) ? q.from : null, isDay(q.to) ? q.to : null] : allDays ? [null, null] : [today, today];
  const [from, to] = pa && pb && pa > pb ? [pb, pa] : [pa, pb];
  const onlyToday = from === today && to === today;
  const outOf = (id: string) => kinds.get(id)?.outAt ?? null;
  const inPeriod = byTab.done.filter((o) => outInPeriod(outOf(o.o.id), from, to, (iso) => seoulDate(new Date(iso))));
  const kindCounts = countKinds(inPeriod.map((o) => kinds.get(o.o.id)).filter((x): x is DoneInfo => !!x));
  const kind: DoneKind | null = tab === "done" && isDoneKind(q.kind) ? q.kind : null;
  // 입고완료는 RO 번호 큰 것부터, 상품화 완료는 출고 일시 늦은 것부터(출고 전은 맨 위)
  const rows =
    tab === "done"
      ? inPeriod.filter((o) => !kind || kinds.get(o.o.id)?.kind === kind).sort((a, b) => (outOf(b.o.id) ?? "9").localeCompare(outOf(a.o.id) ?? "9") || (b.ro?.docNo ?? "").localeCompare(a.ro?.docNo ?? ""))
      : [...byTab[tab]].sort((a, b) => (b.ro?.docNo ?? "").localeCompare(a.ro?.docNo ?? ""));
  const custQ: Record<string, string> = custId && techbayCusts.length > 1 ? { customer: custId } : {};
  const qs = (t: Tab, k?: DoneKind | null) => `/portal-orders?${new URLSearchParams({ ...custQ, tab: t, ...(k ? { kind: k } : {}), ...(t === "done" && from ? { from } : {}), ...(t === "done" && to ? { to } : {}), ...(t === "done" && tab === "done" && !from && !to ? { p: "all" } : {}) })}`;
  /** 상품화 완료 줄의 출고 일시(월-일 시:분) */
  const outText = (id: string) => {
    const at = outOf(id);
    return at ? seoulDateTime(at).slice(5) : "";
  };
  const back = qs(tab, kind);
  const label = (r: TechbayOrder) =>
    `${r.plateNo || "번호 없음"} ${[r.make, r.model, r.year && `${r.year}년`, r.mileage && `${r.mileage.toLocaleString("ko-KR")}km`].filter(Boolean).join(" ")} · ${r.items.length ? r.items.map((i) => i.content).join(", ").slice(0, 80) : "항목 없음"}${r.requestedAt ? ` · 요청 ${r.requestedAt.slice(0, 10)}` : ""}`;
  const reqText = (items: { content: string }[]) => items.map((i) => i.content).join(", ");
  /** 불러온 주문의 차종(불러올 때 받은 제작사·모델, 대표 2026-12-09 "번호판 옆에 차종") */
  const carOf = (payload: unknown) => {
    const v = (payload ?? {}) as { make?: string; model?: string };
    return [v.make, v.model].filter(Boolean).join(" ");
  };
  /** 테크베이 요구의 메모(재접수 '불량N·사유N', 반납일 등). 입고 전에도 예상 견적 창에서 보이게(대표 2026-12-14 "요구의 메모도 읽어오게") */
  const memoOf = (payload: unknown) => String((payload as { memo?: unknown } | null)?.memo ?? "");
  // 목록 줄에는 넣지 않고 주문 번호를 누르면 뜨는 창에서만 보인다(대표 2026-12-14). 늘 같은 문구는 뺀다
  const memoLine = (raw: string) => {
    const memo = memoWithoutHolidayNote(raw);
    if (!memo) return null;
    return (
      <div className="mt-3 rounded bg-[var(--surface-2)] px-3 py-2 text-sm">
        <p className="text-xs text-[var(--muted)]">메모</p>
        <p className="whitespace-pre-wrap">{memo}</p>
      </div>
    );
  };
  const itemsOf = (payload: unknown) => {
    const it = (payload as { items?: unknown } | null)?.items;
    return Array.isArray(it) ? (it as { content?: string }[]).map((i) => ({ content: String(i?.content ?? "") })) : [];
  };
  /** 견적 항목 칸(대표 2026-12-09 "요청 뒤에 견적항목 열"): 예상 견적의 줄 이름. 구분은 [ ]로 묶음(대표 2026-12-10). 마우스를 올리면 요청별로 */
  const estItems = (p: TechbayPreview | null | undefined) => {
    if (!p) return <span className="text-xs text-[var(--muted)]">-</span>;
    const all = [...p.reqs.flatMap((r) => r.lines), ...p.extra];
    if (!all.length) return <span className="text-xs text-[var(--muted)]">{p.open ? `확인 필요 ${p.open}` : "-"}</span>;
    const tip = [...p.reqs.filter((r) => r.lines.length).map((r) => `요${r.no} ${r.lines.map((l) => `[${l.categoryLabel}] ${l.name}`).join(", ")}`), ...p.extra.map((l) => `자동 [${l.categoryLabel}] ${l.name}`)].join("\n");
    return (
      <span title={tip}>
        {all.map((l) => `[${l.categoryLabel}] ${l.name}`).join(", ")}
      </span>
    );
  };
  /**
   * 예상 금액 칸: 주문 번호와 같은 창을 연다.
   * 재접수(대표 2026-12-10): 메모에 재접수 낱말·'불량N'이 있으면 0원(보증)과 원래 금액. 지난 수리 건만으로는 재접수로 보지 않는다(대표 2026-12-14).
   * 부품대기 재입고면 견적을 다시 넣지 않으므로 금액 대신 '견적 다시 안 함'
   */
  const money = (p: TechbayPreview | null | undefined, rw?: RwHint, back?: boolean) =>
    back ? (
      <span className="whitespace-nowrap text-xs text-[var(--muted)]" title="부품대기로 나가 있던 차입니다. 같은 수리 건에 이어 받고 견적은 다시 넣지 않습니다">
        견적 다시 안 함(이어 받기)
      </span>
    ) : p && rw?.sure ? (
      <span className="whitespace-nowrap tabular-nums" title={`재접수(보증 재작업)로 보입니다: ${rw.text}. 입고 전 확인에서 보증을 고르면 0원으로 만들어집니다`}>
        <b>0원</b> <span className="text-xs text-[var(--warn)]">보증</span>
        <span className="text-xs text-[var(--muted)]"> · 원래 {koMoney(p.total)}</span>
      </span>
    ) : p ? (
      <span className="whitespace-nowrap tabular-nums">
        <b>{koMoney(p.total)}</b>
        {rw && <span className="text-xs text-[var(--warn)]" title={`재접수(보증 재작업)일 수 있음: ${rw.text}`}> · 보증이면 0원</span>}
        {p.open > 0 && <span className="text-xs text-[var(--warn)]"> · 확인 필요 {p.open}</span>}
        {p.parts > 0 && <span className="text-xs text-[var(--muted)]"> · 부품값 별도</span>}
      </span>
    ) : (
      <span className="text-xs text-[var(--muted)]">-</span>
    );
  const th = "pb-1.5 pr-3 font-medium";
  const td = "py-1.5 pr-3";
  const hasRows = tab === "wait" ? counts.wait > 0 : rows.length > 0;
  return (
    <>
      <PageTitle
        help="portal"
        actions={
          // 연결 상태는 제목 줄 오른쪽(대표 2026-12-09). 연결이 끊겼으면 배지를 눌러 설정 › 테크베이 로그인으로
          // 휴대폰 정리정돈(대표 2026-12-16): 설명 글은 ? 도움말로, 연결·로그인·감시를 한 줄로(날짜 연도 뺌, 00:00~23:59 는 '24시간')
          <span className="flex flex-wrap items-center justify-end gap-x-2 gap-y-1 text-sm">
            {st.connected ? (
              <Badge tone="ok">연결됨</Badge>
            ) : (
              <Link href="/settings/techbay?tab=connect" title="설정 › 테크베이에서 로그인">
                <Badge tone="danger">연결 안 됨 · 로그인</Badge>
              </Link>
            )}
            {st.connected && (
              <span className="text-xs text-[var(--muted)]">
                {st.shop}
                {st.at ? ` · ${seoulDateTime(st.at).slice(5)} 로그인` : ""}
              </span>
            )}
            {/* 메뉴 숫자 = 상품화접수 탭 건수(불러왔지만 입고 전인 차 포함) + 놓친 건(대표 2026-12-16 "같은 값으로", 2026-12-23 "접수건이 1이면 배지도 1") */}
            {watch.on && loaded?.connected && <MenuCount href="/portal-orders?src=requested" n={counts.wait + missed.length} />}
            {watch.on && <Badge tone={watch.error ? "danger" : "ok"}>{watch.error === "login" ? "감시: 로그인 끊김" : watch.error ? "감시: 읽기 실패" : watch.from === "00:00" && watch.to === "23:59" ? "감시 24시간" : `감시 ${watch.from}~${watch.to}`}</Badge>}
          </span>
        }
      >
        테크베이 상품화 접수
      </PageTitle>
      <ErrorBox message={q.error || loadError} />
      {q.notice && <Notice>{q.notice}</Notice>}
      {/* 대표 2026-12-09: '테크베이 열기'·'설정 › 테크베이' 단추와 오른쪽 연결 패널을 없앰(연결 상태는 제목 줄 오른쪽). 승인 기다리는 업체 견적은 목록 아래 */}
      <div className="space-y-4">
        <div className="space-y-4">
          <Card
            title="테크베이 주문"
            help={{ kind: "panel", id: "portal.todo" }}
            actions={
              <span className="flex min-w-0 items-center gap-2">
                {hasRows && <ListSearch target="portal-list" total={tab === "wait" ? counts.wait : rows.length} />}
                {st.connected && list.some((o) => o.o.platform === "techbay") && <RefreshStates last={lastLive} listAt={loaded?.connected ? loaded.readAt : null} />}
              </span>
            }
          >
            <div className="space-y-3">
              {/* 단계별 목록 고르기(건수는 제목에) */}
              <div className="flex flex-wrap items-end gap-x-3 gap-y-2 border-b border-[var(--line)]">
              <nav className="flex min-w-0 flex-wrap items-center gap-1 self-stretch text-sm max-sm:basis-full max-sm:flex-nowrap max-sm:gap-0 max-sm:overflow-x-auto max-sm:whitespace-nowrap" aria-label="단계별 목록">
                {(Object.keys(TABS) as Tab[]).map((t) => (
                  <Link
                    key={t}
                    href={qs(t)}
                    aria-current={t === tab ? "page" : undefined}
                    className={`-mb-px border-b-2 px-3 py-1.5 max-sm:px-2 ${t === tab ? "border-[var(--accent)] font-semibold text-[var(--text)]" : "border-transparent text-[var(--muted)] hover:text-[var(--text)]"}`}
                  >
                    {/* 상품화 완료 대수도 고른 기간에 맞춘다(대표 2026-12-17 "기간에 맞춰 숫자 바꿔야지") */}
                    {TABS[t]} {t === "done" ? inPeriod.length : counts[t]}
                    {t === "in" && missed.length > 0 && <span className="ml-1 text-xs text-[var(--warn)]">(놓친 {missed.length} 포함)</span>}
                  </Link>
                ))}
              </nav>
              {tab === "done" && byTab.done.length > 0 && (
                // 기간 조회(대표 2026-12-16): 탭 바로 옆, 출고 일시 기준. 두 칸을 비우고 거르면 전체
                // 기간 오른쪽 '오늘'(대표 2026-12-17): 처음엔 켜져 있음(오늘 출고한 것만), 켜진 채 다시 누르면 전체 기간으로
                <span className="mb-1.5 flex items-stretch gap-1.5 max-sm:basis-full">
                  <PeriodSet key={`${from}|${to}`} action="/portal-orders" hidden={Object.entries({ ...custQ, tab: "done", ...(kind ? { kind } : {}) })} dates={[{ key: "out", label: "출고 일시" }]} dateKey="out" from={from} to={to} custom={!!(from || to) && !onlyToday} />
                  <Link
                    href={`/portal-orders?${new URLSearchParams({ ...custQ, tab: "done", ...(kind ? { kind } : {}), ...(onlyToday ? { p: "all" } : { from: today, to: today }) })}`}
                    aria-current={onlyToday ? "true" : undefined}
                    title={onlyToday ? "다시 누르면 전체 기간" : "오늘 출고한 것만 보기"}
                    className={`inline-flex h-11 shrink-0 items-center rounded-md border px-3 text-sm whitespace-nowrap shadow-[var(--shadow)] ${onlyToday ? "border-[var(--accent)] bg-[var(--accent)] font-semibold text-[var(--accent-fg)]" : "border-[var(--line-strong)] bg-[var(--surface)] hover:bg-[var(--surface-2)]"}`}
                  >
                    오늘
                  </Link>
                </span>
              )}
                {techbayCusts.length > 1 && (
                  <form method="get" className="ml-auto flex items-end gap-2 pb-1">
                    <input type="hidden" name="tab" value={tab} />
                    <div className="min-w-48">
                      <SelectField help="portal.customer" name="customer" required defaultValue={custId} options={techbayCusts.map((c) => ({ value: c.id, label: c.name }))} />
                    </div>
                    <button className={buttonClass("secondary")}>보기</button>
                  </form>
                )}
              </div>
              {tab === "done" && byTab.done.length > 0 && (
                // 구분 고르기(대표 2026-12-15 시안 '진행'): 누르면 그 구분만
                <nav className="flex flex-wrap items-center gap-1.5 text-[13px] max-sm:flex-nowrap max-sm:overflow-x-auto max-sm:whitespace-nowrap" aria-label="구분 고르기">
                  {([null, ...(Object.keys(DONE_KINDS) as DoneKind[])] as (DoneKind | null)[])
                    .filter((k) => !k || k !== "wait" || kindCounts.wait > 0)
                    .map((k) => (
                      <Link
                        key={k ?? "all"}
                        href={qs("done", k)}
                        aria-current={k === kind ? "page" : undefined}
                        className={`shrink-0 rounded-full border px-3 py-0.5 max-sm:px-2.5 ${k === kind ? "border-[var(--accent)] bg-[var(--accent)] text-white" : "border-[var(--line)] text-[var(--text)] hover:border-[var(--accent)]"}`}
                      >
                        {k ? DONE_KINDS[k] : "전체"} <b className="font-semibold">{k ? kindCounts[k] : inPeriod.length}</b>
                      </Link>
                    ))}
                </nav>
              )}
              {!techbayCusts.length ? (
                <Empty action={<Link href="/customers/new" className={buttonClass()}>업체 고객 등록</Link>}>테크베이로 주문하는 업체 고객이 없습니다. 업체 고객을 등록하고 '주문 앱'을 테크베이로 고르세요.</Empty>
              ) : (
                <>
                  {!st.connected && <p className="text-sm text-[var(--muted)]">테크베이에 연결되어 있지 않아 새 상품화접수를 읽지 못합니다. 제목 오른쪽 '연결 안 됨 · 로그인'을 눌러 설정 › 테크베이에서 인증번호로 로그인하세요.</p>}
                  {loaded && !loaded.connected && <p className="text-sm text-[var(--danger)]">테크베이 연결이 끝났습니다. 설정 › 테크베이에서 인증번호로 다시 로그인하세요.</p>}
                  {tab === "in" && missed.length > 0 && (
                    // 놓친 건: 상품화 앱에서 누가 먼저 입고완료를 눌러 상품화접수 목록에서 빠진 것(입고완료는 다시 보내지 않음)
                    <AssistForm id="portal-missed" action={importAction} className="space-y-2 rounded-md border border-[var(--warn)] bg-[var(--warn-soft)] p-2.5">
                      <input type="hidden" name="customerId" value={custId} />
                      <input type="hidden" name="back" value={back} />
                      <CheckGroup help="portal.missed" name="missed" defaultChecked={missed.map((r) => r.hashId)} options={missed.map((r) => ({ value: r.hashId, label: label(r) }))} />
                      <div className="flex flex-wrap gap-2">
                        <SubmitButton>고른 놓친 건을 상담으로 만들기</SubmitButton>
                        <SubmitButton variant="secondary" name="intent" value="skip">
                          고른 건은 불러오지 않음(목록에서 빼기)
                        </SubmitButton>
                      </div>
                    </AssistForm>
                  )}
                  {tab === "in" && missed.some((r) => attach.has(r.hashId)) && (
                    // 놓친 건 가운데 손으로 만든 상담(같은 번호판)이 있는 것: 새 상담을 만들지 않고 잇는다
                    <AssistForm id="portal-attach" action={importAction} className="space-y-1 rounded-md border border-[var(--line)] p-2.5 text-sm">
                      <input type="hidden" name="customerId" value={custId} />
                      <input type="hidden" name="back" value={back} />
                      <p className="text-xs text-[var(--muted)]">손으로 만든 상담과 이을 수 있는 주문(같은 번호판, 30일 안)</p>
                      {missed
                        .filter((r) => attach.has(r.hashId))
                        .map((r) => {
                          const a = attach.get(r.hashId)!;
                          return (
                            <div key={r.hashId} className="flex flex-wrap items-center gap-2">
                              <span className="font-semibold"><Plate v={r.plateNo} /></span>
                              <span className="text-xs text-[var(--muted)]">{label(r)}</span>
                              <SubmitButton name="attach" value={`${a.consultId}:${r.hashId}`} variant="secondary">
                                {a.roDocNo ?? a.docNo}{josa(a.roDocNo ?? a.docNo, "과")} 잇기
                              </SubmitButton>
                            </div>
                          );
                        })}
                    </AssistForm>
                  )}
                  {tab === "wait" ? (
                    counts.wait ? (
                      // 대표 2026-12-07: 줄마다 '입고'(그 차만 최종본으로 읽어 작업 내용 확인으로), 주문 번호를 누르면 예상 견적 창
                      // 열 차례(대표 2026-12-09): 요청 일시·번호판·차종·주문 번호·요청·견적 항목·예상 견적·입고
                      // 표 폭(대표 2026-12-10 "공간이 있는데 글씨 작고 …"): 표는 폭 끝까지, 요청·견적 항목이 남는 폭을 나눠 갖고 줄이지 않음, 글씨 14px(일시·차종·주문 번호 13px)
                      <AssistForm id="portal-intake" action={importAction}>
                        <input type="hidden" name="customerId" value={custId} />
                        <input type="hidden" name="back" value={back} />
                        <div id="portal-list" className="overflow-x-auto">
                          <table className="tb-list tb-wait w-full text-sm">
                            <thead>
                              <tr className="border-b border-[var(--line)] text-left text-xs text-[var(--muted)]">
                                {["요청 일시", "번호판", "차종", "주문 번호", "요청", "견적 항목", "예상 견적", ""].map((h, i) => (
                                  <th key={i} scope="col" className={th}>
                                    {h}
                                  </th>
                                ))}
                              </tr>
                            </thead>
                            <tbody className="divide-y divide-[var(--line)]">
                              {fresh.map((r) => {
                                const p = previews.get(r.hashId);
                                const no = r.hashId.slice(0, 10);
                                const car = [r.make, r.model, r.year && `${r.year}년`].filter(Boolean).join(" ");
                                return (
                                  <tr key={r.hashId} data-q={[no, r.plateNo, car, reqText(r.items)].join(" ")} className="align-top">
                                    <td className={`${td} tb-at whitespace-nowrap text-[13px] tabular-nums text-[var(--muted)]`}>{r.requestedAt ? seoulDateTimeLocal(r.requestedAt).slice(5) : "-"}</td>
                                    <td className={`${td} tb-plate whitespace-nowrap font-semibold`}><Plate v={r.plateNo || "-"} />{rwMark(freshRw.get(r.hashId)?.text)}{reMark(backMark.get(r.hashId))}{nrTag(nrMark.get(r.hashId))}</td>
                                    <td className={`${td} tb-car whitespace-nowrap text-[13px]`}>{car || "-"}</td>
                                    <td className={`${td} tb-no text-[13px]`}>
                                      {p ? (
                                        <PreviewDialog trigger={no} title={`${r.plateNo || "번호 없음"} ${car}`} hint="테크베이 주문 번호. 누르면 예상 견적">
                                          <PreviewBody p={p} />
                                          {memoLine(r.memo)}
                                        </PreviewDialog>
                                      ) : (
                                        <span className="text-[var(--muted)]">{no}</span>
                                      )}
                                    </td>
                                    <td className={`${td} tb-req w-[30%] text-[var(--muted)]`} title={r.items.map((i) => i.content).join("\n")}>
                                      <span>{reqText(r.items) || "항목 없음"}</span>
                                    </td>
                                    <td className={`${td} tb-est w-[30%]`}>{estItems(p)}</td>
                                    <td className={`${td} tb-won`}>{money(p, freshRw.get(r.hashId), backMark.has(r.hashId))}</td>
                                    <td className="tb-go py-1">
                                      {attach.get(r.hashId) ? (
                                        <SubmitButton name="attach" value={`${attach.get(r.hashId)!.consultId}:${r.hashId}`} variant="secondary">
                                          {attach.get(r.hashId)!.roDocNo ?? attach.get(r.hashId)!.docNo}{josa(attach.get(r.hashId)!.roDocNo ?? attach.get(r.hashId)!.docNo, "과")} 잇기
                                        </SubmitButton>
                                      ) : (
                                        <SubmitButton name="one" value={r.hashId}>
                                          입고
                                        </SubmitButton>
                                      )}
                                    </td>
                                  </tr>
                                );
                              })}
                              {byTab.wait.map((o) => {
                                const w = waitInfo.get(o.o.id);
                                const no = o.o.extNo ?? o.o.extId;
                                const go = o.o.consultationId ? (w?.check ? `/consults/${o.o.consultationId}/techbay-check` : `/consults/${o.o.consultationId}`) : null;
                                return (
                                  <tr key={o.o.id} data-q={[no, o.o.plateNo, carOf(o.o.payload), reqText(itemsOf(o.o.payload)), o.customerName, "상담"].join(" ")} className="align-top">
                                    <td className={`${td} tb-at whitespace-nowrap text-[13px] tabular-nums text-[var(--muted)]`}>{o.o.requestedAt ? seoulDateTimeLocal(o.o.requestedAt).slice(5) : "-"}</td>
                                    <td className={`${td} tb-plate whitespace-nowrap font-semibold`}><Plate v={o.o.plateNo ?? "-"} />{rwMark(w?.rw?.text)}{reMark(backMark.get(o.o.id))}{nrTag(nrMark.get(o.o.id))}</td>
                                    <td className={`${td} tb-car whitespace-nowrap text-[13px]`}>{carOf(o.o.payload) || "-"}</td>
                                    <td className={`${td} tb-no text-[13px]`}>
                                      {w?.p ? (
                                        <PreviewDialog trigger={no} title={o.o.plateNo ?? ""} hint="테크베이 주문 번호. 누르면 예상 견적">
                                          <PreviewBody p={w.p} />
                                          {memoLine(memoOf(o.o.payload))}
                                        </PreviewDialog>
                                      ) : (
                                        <span className="text-[var(--muted)]">{no}</span>
                                      )}
                                    </td>
                                    <td className={`${td} tb-req w-[30%] text-[var(--muted)]`} title={itemsOf(o.o.payload).map((i) => i.content).join("\n")}>
                                      <span>{reqText(itemsOf(o.o.payload)) || "항목 없음"}</span>
                                    </td>
                                    <td className={`${td} tb-est w-[30%]`}>{estItems(w?.p)}</td>
                                    <td className={`${td} tb-won`}>{money(w?.p, w?.rw, backMark.has(o.o.id))}</td>
                                    <td className="tb-go py-1">
                                      {go && (
                                        <Link href={go} className={buttonClass()}>
                                          입고
                                        </Link>
                                      )}
                                    </td>
                                  </tr>
                                );
                              })}
                            </tbody>
                          </table>
                        </div>
                        {/* 예상 견적 풀이(오늘 단가·부가세 포함·부품값 별도·저장 안 함)는 패널 ? 도움말에(대표 2026-12-16 정리정돈) */}
                      </AssistForm>
                    ) : (
                      <Empty>{st.connected ? "입고를 기다리는 상품화접수 주문이 없습니다." : "불러 둔 상품화접수 주문이 없습니다."}</Empty>
                    )
                  ) : rows.length ? (
                    // 대표 2026-12-04 "정렬하고": 칸을 세로로 맞춘 표. RO 번호 큰 것부터
                    // 폭이 좁으면(Ctrl+ 확대 등, 대표 2026-12-06) 일시·업체·단계 글이 두 줄로 접혀 패널 안에 들고, 그래도 넓으면 표만 옆으로 밀어 본다
                    <div id="portal-list" className="overflow-x-auto">
                      {/* 표 폭(대표 2026-12-10 "입고완료나 상품화 완료는 개선 안 했어?"): 상품화접수처럼 폭 끝까지, 글씨 14px(일시·주문 번호 13px) */}
                      <table className="tb-list tb-in w-full text-sm" data-cards-wide>
                        {/* 열 제목(대표 2026-12-06 "열 제목도 추가") */}
                        <thead>
                          <tr className="border-b border-[var(--line)] text-left text-xs text-[var(--muted)]">
                            {[tab === "done" ? "출고 일시" : "불러온 일시", "번호판", "차종", "주문 번호", "수리 건", ...(tab === "done" ? ["구분", "청구 금액·까닭"] : [])].map((h) => (
                              <th key={h} scope="col" className={th}>
                                {h}
                              </th>
                            ))}
                            {rows.every((o) => o.o.platform === "techbay") ? (
                              (tab === "done" ? ["결과보고서", "상품화 완료"] : ["상품화접수", "입고완료", "결과보고서", "상품화 완료"]).map((h) => (
                                <th key={h} scope="col" className="pb-1.5 pr-2 font-medium">
                                  {h}
                                </th>
                              ))
                            ) : (
                              <th scope="col" colSpan={4} className="whitespace-nowrap pb-1.5 font-medium">
                                진행 단계
                              </th>
                            )}
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-[var(--line)]">
                          {rows.map((o) => {
                            const live = liveOf(o.o);
                            const dk = kinds.get(o.o.id);
                            const q = [dk ? DONE_KINDS[dk.kind] : "", dk?.why, tab === "done" ? outText(o.o.id) : seoulDateTime(o.o.createdAt.toISOString()).slice(5), o.o.plateNo, carOf(o.o.payload), o.customerName, o.o.extNo ?? o.o.extId, o.ro?.docNo ?? (outsideOf(o.o) ? `상품화 앱에서만 완료 ${outsideOf(o.o)!.reason}` : "상담 입고 전"), live?.label].filter(Boolean).join(" ");
                            return (
                              <tr key={o.o.id} data-q={q}>
                                {/* 대표 2026-12-05 "불러온 일시를 앞에", 상품화 완료는 출고 일시(대표 2026-12-16) */}
                                {tab === "done" ? (
                                  <td className={`tb-at ${outOf(o.o.id) ? "tb-out" : "tb-out-none"} whitespace-nowrap py-1.5 pr-3 text-[13px] tabular-nums text-[var(--muted)]`} title={outOf(o.o.id) ? "우리 앱에서 출고한 일시(수리 없이 출고는 그 처리 일시)" : "아직 출고 전"}>
                                    {outText(o.o.id) || "출고 전"}
                                  </td>
                                ) : (
                                  <td className="tb-at whitespace-nowrap py-1.5 pr-3 text-[13px] tabular-nums text-[var(--muted)]" title="이 앱으로 불러온 일시">
                                    {seoulDateTime(o.o.createdAt.toISOString()).slice(5)}
                                  </td>
                                )}
                                <td className="tb-plate whitespace-nowrap py-1.5 pr-3 font-semibold"><Plate v={o.o.plateNo ?? "-"} /></td>
                                {/* 대표 2026-12-09: 업체 열 빼고 번호판 옆에 차종. 업체는 마우스를 올리면 */}
                                <td className="tb-car whitespace-nowrap py-1.5 pr-3" title={o.customerName}>{carOf(o.o.payload) || "-"}</td>
                                <td className={`tb-no ${tab === "done" ? "whitespace-nowrap" : "break-all"} py-1.5 pr-3 text-[13px] text-[var(--muted)]`}>{o.o.extNo ?? o.o.extId}</td>
                                <td className="tb-ro whitespace-nowrap py-1.5 pr-3">
                                  {o.ro ? (
                                    <Link href={`/repairs/${o.ro.id}#portal`} className="text-[var(--accent)] hover:underline">
                                      {o.ro.docNo}
                                    </Link>
                                  ) : o.o.consultationId ? (
                                    <Link href={`/consults/${o.o.consultationId}`} className="text-[var(--accent)] hover:underline">
                                      상담(입고 전)
                                    </Link>
                                  ) : (
                                    outsideOf(o.o) && (
                                      // 우리 앱을 거치지 않고 상품화 앱에서만 끝난 주문(대표 2026-12-15): 입고 기록이 없어 청구하지 않음
                                      <span className="text-[13px] text-[var(--warn)]" title={`${outsideOf(o.o)!.reason} · 우리 앱에 상담·수리 건이 없어 청구하지 않습니다`}>
                                        상품화 앱에서만 완료
                                      </span>
                                    )
                                  )}
                                </td>
                                {dk && (
                                  <>
                                    <td className="tb-kind whitespace-nowrap py-1.5 pr-3">
                                      <Badge tone={dk.kind === "bill" ? "ok" : dk.kind === "norepair" ? "warn" : dk.kind === "warranty" ? "accent" : "neutral"}>{DONE_KINDS[dk.kind]}</Badge>
                                    </td>
                                    <td className="tb-why max-w-[22rem] py-1.5 pr-3 text-[13px]">
                                      {dk.kind === "bill" ? (
                                        <span className="tabular-nums">{(dk.won ?? 0).toLocaleString("ko-KR")}원</span>
                                      ) : dk.kind === "warranty" ? (
                                        <span>
                                          0원{dk.why ? ` · ${dk.why}` : ""}
                                          {dk.priorRo && (
                                            <>
                                              {" · 앞 수리 "}
                                              <Link href={`/repairs/${dk.priorRo.id}`} className="text-[var(--accent)] hover:underline">
                                                {dk.priorRo.docNo}
                                              </Link>
                                            </>
                                          )}
                                        </span>
                                      ) : (
                                        <span className="text-[var(--muted)]">{dk.why || (dk.kind === "wait" ? "정비명세서 발급 전" : "")}</span>
                                      )}
                                    </td>
                                  </>
                                )}
                                {o.o.platform === "techbay" ? (
                                  <TechbayCells v={o} back={back} skip={tab === "done" ? 2 : 0} />
                                ) : (
                                  <td colSpan={4} className="py-1.5">
                                    <span className="flex flex-wrap items-center gap-2">
                                      {o.todo.length ? <Badge tone="warn">등록할 것: {o.todo.map((s) => PORTAL_STEPS[s]).join("·")}</Badge> : o.posted.length ? <Badge tone="ok">등록 끝</Badge> : null}
                                      {o.todo.length > 0 && <PortalSteps v={o} back={back} />}
                                    </span>
                                  </td>
                                )}
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    </div>
                  ) : (
                    <Empty>{tab === "in" ? "입고완료된 주문이 없습니다." : from || to ? "이 기간에 출고한 상품화 완료 주문이 없습니다." : "상품화 완료된 주문이 없습니다."}</Empty>
                  )}
                </>
              )}
            </div>
          </Card>

          {partnerOn && (
            <div id="partner-approve">
              <Card title={`승인 기다리는 업체 견적 ${awaiting.length}건`} help={{ kind: "panel", id: "portal.partnerApprove" }}>
                {awaiting.length ? (
                  <AssistForm id="partner-approve" action={partnerApproveAction} className="space-y-3">
                    <input type="hidden" name="back" value={back} />
                    <CheckGroup
                      help="portal.approveIds"
                      name="est"
                      options={awaiting.map((a) => ({
                        value: a.id,
                        label: `${a.plateNo} ${a.model ?? ""} · ${a.customerName} · ${a.docNo} · ${a.total.toLocaleString("ko-KR")}원${a.issuedOn ? ` · 발급 ${a.issuedOn.slice(5)}` : ""}`,
                      }))}
                    />
                    <RadioRow help="approve.channel" name="channel" required options={Object.entries(PARTNER_CHANNELS).map(([value, label]) => ({ value, label }))} />
                    <TextField help="approve.partnerName" name="approverName" required defaultValue={awaiting[0].customerName} from="고객 기록" />
                    <TextField help="approve.partnerNote" name="partnerNote" />
                    <SubmitButton>고른 견적 승인 기록</SubmitButton>
                  </AssistForm>
                ) : (
                  <Empty>승인을 기다리는 업체 견적이 없습니다.</Empty>
                )}
              </Card>
            </div>
          )}
        </div>

      </div>
    </>
  );
}
