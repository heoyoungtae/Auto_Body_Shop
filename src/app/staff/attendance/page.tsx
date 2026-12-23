import Link from "@/app/_link";
import { eq } from "drizzle-orm";
import { getDb } from "@/db/runtime";
import { appUser } from "@/db/schema";
import { can } from "@/modules/auth/permissions";
import { isTabletOnly } from "@/modules/auth/roles";
import { seoulDate, addDays } from "@/modules/platform/time";
import { listLeaves } from "@/modules/staff/attendance";
import { attendanceBoard, cellPressTimes, leaveShort, type AttendanceBoard, type BoardCell, type BoardRow } from "@/modules/staff/attendance-board";
import { leaveSummary } from "@/modules/staff/leave-rules";
import { DEFAULT_SCHEDULE } from "@/modules/staff/punch";
import { durText, hm, hmText } from "@/modules/staff/punch-rules";
import { userRole } from "@/db/schema";
import { requireUser } from "../../_lib/session";
import { buttonClass, Card, Empty, ErrorBox, Notice, PageTitle, StatusBadge } from "../../_ui";
import { OrderCard } from "../../attendance/punch-panels";
import { AssistForm } from "../../_assist";
import { DateField, InlineDate, InlineSelect, SelectField, TextAreaField, TextField } from "../../_input";
import { SubmitButton } from "../../_submit";
import { EDIT_KINDS } from "@/modules/staff/attendance";
import { LEAVE_KINDS } from "@/modules/staff/leave-rules";
import { editDayAction, leaveAction, saveHoursAction } from "./actions";
import { MoreRows } from "../../_more";
import type { LeaveData } from "@/modules/staff/attendance";
import { TIME_OPTIONS } from "@/modules/staff/leave-rules";

const DOW = ["일", "월", "화", "수", "목", "금", "토"];
/** 분 → "8.5"(시간, 소수 한 자리) */
/** "08:37" → "8:37"(칸 폭 아끼기) */
const t5 = (t?: string) => (t ? t.replace(/^0/, "") : t);
const h1 = (m: number) => (Math.round((m / 60) * 10) / 10).toFixed(1).replace(/\.0$/, "");

/** 칸 설명(마우스를 대면 리본으로) */
function cellTip(c: BoardCell, name: string, iso: string) {
  const head = `${name} ${iso.slice(5).replace("-", "/")}`;
  if (c.kind === "leave") return `${head} · ${c.leave}${c.pending ? "(결재 중)" : ""}`;
  if (c.kind === "miss" && c.noshow) return `${head} · 결근(근태 신청 없이 출퇴근 기록 없음)`;
  if (c.kind === "miss") return `${head} · 출퇴근 기록 없음${c.fixPending ? " · 정정 결재 중" : " · 근태 신청 결재 중"}`;
  if (c.kind === "rest") return `${head} · 쉬는 날`;
  if (c.kind === "wait") return `${head} · 아직 출근 전${c.leave ? ` · ${c.leave}` : ""}`;
  if (c.kind === "future") return c.leave ? `${head} · ${c.leave} 예정` : head;
  if (c.kind === "none") return `${head} · 재직 기간 아님`;
  if (c.kind === "pre") return `${head} · 앱으로 출퇴근을 찍기 전`;
  const p = [`출근 ${c.inText ?? "—"}`, `퇴근 ${c.outText ?? (c.open ? "기록 없음" : "—")}`];
  if (c.work) p.push(`근무 ${durText(c.work)}(휴게 뺌)`);
  if (c.ot) p.push(`연장 인정 ${durText(c.ot)}`);
  if (c.over) p.push(`승인 없이 ${durText(c.over)}`);
  if (c.late) p.push(`지각 ${durText(c.late)}${c.lateOk ? "(신고함)" : "(신고 안 함)"}`);
  if (c.early) p.push(`조퇴 ${durText(c.early)}${c.earlyOk ? "(신고함)" : "(신고 안 함)"}`);
  if (c.leave) p.push(c.leave + (c.pending ? "(결재 중)" : ""));
  if (c.fixed) p.push("정정 값");
  if (c.fixPending) p.push("정정 결재 중");
  if (c.holidayWork) p.push("쉬는 날 근무, 연장 신청 없음");
  return `${head} · ${p.join(" · ")}`;
}

/** 칸 바탕 */
function cellTone(c: BoardCell) {
  if (c.kind === "leave") return c.leaveKind === "absent" ? "bg-[var(--danger-soft)] text-[var(--danger)]" : "bg-[var(--accent-soft)] text-[var(--accent)]";
  if (c.kind === "miss") return c.noshow ? "bg-[var(--danger-soft)] text-[var(--danger)]" : "bg-[var(--warn-soft)] text-[var(--warn)]";
  if (c.kind === "rest" || c.kind === "none") return "bg-[var(--surface-2)]";
  // 승인 없이 남은 날은 바탕색 없이 글자만 빨강, 연장 해당일(승인 연장 인정·쉬는 날 인정 근무)에 바탕색(대표 2026-12-20)
  if (c.kind === "work" && c.otDay) return "bg-[var(--accent-soft)]";
  return "";
}

/** 칸 안: 일한 날 = 출근·퇴근 두 줄(show=time) 또는 근무 시간(show=hours) */
function CellBody({ c, show, roomy = false }: { c: BoardCell; show: "time" | "hours"; /** 칸이 넓을 때(주 보기) 시각과 근무 시간을 같이 */ roomy?: boolean }) {
  if (c.kind === "leave") return <b className={c.pending ? "opacity-60" : ""}>{leaveShort(c.leaveKind)}</b>;
  if (c.kind === "miss") return <b>{c.noshow ? "결" : c.fixPending ? "정" : "?"}</b>;
  if (c.kind === "future" || c.kind === "wait") return c.leave ? <b className="text-[var(--accent)] opacity-60">{leaveShort(c.leaveKind)}</b> : c.kind === "wait" ? <span className="text-[var(--muted)]">·</span> : null;
  if (c.kind !== "work") return null;
  const lateBad = !!c.late && !c.lateOk;
  const earlyBad = !!c.early && !c.earlyOk;
  const mark = (
    <>
      {c.leave && <sup className="ml-px font-bold text-[var(--accent)]">반</sup>}
      {(c.fixed || c.fixPending) && <sup className="ml-px font-bold text-[var(--muted)]">정</sup>}
    </>
  );
  if (show === "hours")
    return (
      <span className="leading-tight">
        <span className={lateBad || earlyBad ? "font-semibold text-[var(--warn)]" : ""}>{c.open && !c.work ? "근무" : h1(c.work ?? 0)}</span>
        {mark}
        {!!c.ot && <span className="block text-[0.9em] font-semibold text-[var(--accent)]">+{h1(c.ot)}</span>}
      </span>
    );
  return (
    <span className="block leading-[1.15] whitespace-nowrap">
      <span className={lateBad ? "font-semibold text-[var(--warn)]" : ""}>{t5(c.inText)}</span>
      {mark}
      <span className={`block ${earlyBad ? "font-semibold text-[var(--warn)]" : c.over ? "font-semibold text-[var(--danger)]" : c.ot ? "font-semibold text-[var(--accent)]" : ""}`}>{t5(c.outText) ?? (c.open ? "근무" : "")}</span>
      {/* 근무시간/연장시간(대표 2026-12-20 "불인정 시간이 아니라"). 승인 없이 남은 것은 칸 바탕·퇴근 시각 색으로만 */}
      {roomy && !!c.work && (
        <span className="block text-[var(--muted)]">
          {h1(c.work)}h/<span className={c.ot ? "font-semibold text-[var(--accent)]" : ""}>{h1(c.ot ?? 0)}h</span>
        </span>
      )}
    </span>
  );
}

const SUMS: { key: string; label: string; tip: string; val: (r: BoardRow) => string; bad?: (r: BoardRow) => boolean }[] = [
  { key: "work", label: "근무", tip: "근무 시간(휴게 뺌)", val: (r) => `${h1(r.sum.work)}h` },
  { key: "ot", label: "연장", tip: "연장 인정 시간(승인 ∩ 실제)", val: (r) => (r.sum.ot ? `${h1(r.sum.ot)}h` : "—") },
  { key: "over", label: "미승인", tip: "승인 없이 늦게 남은 시간", val: (r) => (r.sum.over ? `${h1(r.sum.over)}h` : "—"), bad: (r) => r.sum.over > 0 },
  { key: "late", label: "지각/조퇴", tip: "늦게 온 날·일찍 간 날", val: (r) => (r.sum.late || r.sum.early ? `${r.sum.late}/${r.sum.early}` : "—"), bad: (r) => r.sum.late + r.sum.early > 0 },
  { key: "miss", label: "결근/빠짐", tip: "결근(신고한 날 + 근태 신청 없이 빠진 날)·출퇴근 기록 빠짐(퇴근 안 찍음·결재 중)", val: (r) => (r.sum.absent || r.sum.miss ? `${r.sum.absent}/${r.sum.miss}` : "—"), bad: (r) => r.sum.absent + r.sum.miss > 0 },
  { key: "leave", label: "연차", tip: "쓴 연차(반차 0.5)", val: (r) => (r.sum.leaveDays ? `${r.sum.leaveDays}일` : "—") },
  { key: "fix", label: "정정", tip: "출퇴근 정정 결재 중", val: (r) => (r.sum.fixPending ? `${r.sum.fixPending}건` : "—"), bad: (r) => r.sum.fixPending > 0 },
];

function dayHead(d: AttendanceBoard["days"][number]) {
  return d.dow === 0 || !d.open ? "text-[var(--danger)]" : d.dow === 6 ? "text-[var(--accent)]" : "";
}

/** PC: 직원 줄 × 날짜 칸, 오른쪽에 이달 합계 */
function BoardPc({ b, show, href, pick }: { b: AttendanceBoard; show: "time" | "hours"; href: Href; pick: string }) {
  // 칸이 넓은 주 보기는 글자도 키운다(대표 2026-12-20 "칸이 넓어졌는데 글자는 여전히 작네"). 월 보기는 31칸이라 작게
  const roomy = b.days.length <= 10;
  return (
    <div className="hidden overflow-x-auto md:block">
      <table className={`att-board w-full table-fixed border-collapse tabular-nums ${roomy ? "text-sm" : "text-[10px] tracking-tight"}`} style={{ minWidth: b.days.length > 31 ? `${4 + b.days.length * 2.3 + SUMS.length * 3.3}rem` : undefined }}>
        <colgroup>
          <col className="w-[4rem]" />
          {b.days.map((d) => (
            <col key={d.iso} />
          ))}
          {SUMS.map((s) => (
            <col key={s.key} className="w-[3.3rem]" />
          ))}
        </colgroup>
        <thead>
          <tr className="text-[var(--muted)]">
            <th className="sticky left-0 z-10 bg-[var(--surface)] px-1 py-1 text-left text-xs">직원</th>
            {b.days.map((d) => (
              <th key={d.iso} title={d.why ?? undefined} className={`px-0 py-1 text-center font-medium ${dayHead(d)} ${d.today ? "font-bold !text-[var(--accent)] underline decoration-2 underline-offset-2" : ""}`}>
                {d.d}
                <span className={`block font-normal ${roomy ? "text-xs" : "text-[10px]"}`}>{DOW[d.dow]}</span>
              </th>
            ))}
            {SUMS.map((s) => (
              <th key={s.key} title={s.tip} className="border-l border-[var(--line)] px-1 py-1 text-right text-[11px] leading-tight font-medium whitespace-nowrap">
                {s.label}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {b.rows.map((r) => (
            <tr key={r.id} className="border-t border-[var(--line)]">
              <td className="sticky left-0 z-10 bg-[var(--surface)] px-1 py-0.5 text-sm leading-tight font-medium whitespace-nowrap">
                {r.name}
                <span className="block text-[10px] font-normal text-[var(--muted)]">출근 {r.sum.days}일</span>
              </td>
              {r.cells.map((c, i) => (
                <td key={b.days[i].iso} title={cellTip(c, r.name, b.days[i].iso)} className={`h-9 border-l border-[var(--line)] p-0 text-center align-middle ${cellTone(c)} ${pickCls(pick, r.id, b.days[i].iso, b.days[i].today)}`}>
                  <CellLink href={href(r.id, b.days[i].iso, c)}>
                    <CellBody c={c} show={show} roomy={roomy} />
                  </CellLink>
                </td>
              ))}
              {SUMS.map((s) => (
                <td key={s.key} className={`border-l border-[var(--line)] px-1 text-right text-xs whitespace-nowrap ${s.bad?.(r) ? "font-semibold text-[var(--warn)]" : ""}`}>
                  {s.val(r)}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** 휴대폰: 날짜 줄 × 직원 칸(사람이 열이라 폭에 맞음), 위에 이달 합계 */
function BoardPhone({ b, show, href, pick }: { b: AttendanceBoard; show: "time" | "hours"; href: Href; pick: string }) {
  const short = (n: string) => (n.length > 3 ? n.slice(0, 3) : n);
  return (
    <div className="overflow-x-auto md:hidden">
      <table className="w-full border-collapse text-[11px] tabular-nums">
        <thead className="sticky top-0 z-10 bg-[var(--surface)]">
          <tr className="text-[var(--muted)]">
            <th className="w-10 py-1 text-left text-[10px] font-medium">날짜</th>
            {b.rows.map((r) => (
              <th key={r.id} className="py-1 text-center text-xs font-semibold text-[var(--text)]">
                {short(r.name)}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {SUMS.filter((s) => ["work", "ot", "late", "miss", "leave"].includes(s.key)).map((s) => (
            <tr key={s.key} className="bg-[var(--surface-2)]">
              <th className="py-0.5 text-left text-[10px] font-medium whitespace-nowrap text-[var(--muted)]">{s.label}</th>
              {b.rows.map((r) => (
                <td key={r.id} className={`py-0.5 text-center ${s.bad?.(r) ? "font-semibold text-[var(--warn)]" : ""}`}>
                  {s.val(r)}
                </td>
              ))}
            </tr>
          ))}
          {b.days.map((d, i) => {
            // 아무도 일하지 않은 쉬는 날·앞날은 낮은 줄로(공간 아끼기)
            const quiet = b.rows.every((r) => ["rest", "none", "future"].includes(r.cells[i].kind) && !r.cells[i].leave);
            return (
            <tr key={d.iso} className={`border-t border-[var(--line)] ${d.today ? "outline outline-1 -outline-offset-1 outline-[var(--accent)]" : ""}`}>
              <th className={`py-0.5 text-left text-[11px] font-medium whitespace-nowrap ${dayHead(d)}`}>
                {d.d} <span className="text-[10px]">{DOW[d.dow]}</span>
              </th>
              {b.rows.map((r) => (
                <td key={r.id} title={cellTip(r.cells[i], r.name, d.iso)} className={`${quiet ? "h-5" : "h-8"} border-l border-[var(--line)] p-0 text-center align-middle ${cellTone(r.cells[i])} ${pickCls(pick, r.id, d.iso, false)}`}>
                  <CellLink href={href(r.id, d.iso, r.cells[i])}>
                    <CellBody c={r.cells[i]} show={show} />
                  </CellLink>
                </td>
              ))}
            </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

type Href = (uid: string, iso: string, c: BoardCell) => string | null;
const pickCls = (pick: string, uid: string, iso: string, today: boolean) =>
  pick === `${uid}:${iso}` ? "outline outline-2 -outline-offset-2 outline-[var(--warn)]" : today ? "outline outline-1 -outline-offset-1 outline-[var(--accent)]" : "";
/** 칸 전체를 누르는 링크(고칠 수 있는 사람만). 고칠 수 없으면 그냥 칸 */
function CellLink({ href, children }: { href: string | null; children: React.ReactNode }) {
  if (!href) return <span className="flex h-full min-h-full w-full items-center justify-center">{children}</span>;
  return (
    <Link href={href} scroll={false} className="flex h-full min-h-full w-full items-center justify-center hover:bg-[var(--accent-soft)]">
      {children}
    </Link>
  );
}

/** 칸을 누르면 위에 뜨는 고치기 패널(공장장·대표, 대표 2026-12-18 "근태 관리는 수정도 가능하게") */
function EditCard({ b, uid, iso, docs, back, close }: { b: AttendanceBoard; uid: string; iso: string; docs: { id: string; docNo: string; text: string; status: string }[]; back: string; close: string }) {
  const r = b.rows.find((x) => x.id === uid);
  const di = b.days.findIndex((d) => d.iso === iso);
  if (!r || di < 0) return null;
  const c = r.cells[di];
  const d = b.days[di];
  const now = [c.inText && `출근 ${c.inText}`, c.outText ? `퇴근 ${c.outText}` : c.open ? "퇴근 기록 없음" : null, c.work ? `근무 ${durText(c.work)}` : null, c.ot ? `연장 ${durText(c.ot)}` : null, c.kind === "miss" ? "출퇴근 기록 없음" : null, c.kind === "rest" ? "쉬는 날" : null]
    .filter(Boolean)
    .join(" · ");
  const options = EDIT_KINDS.map((k) => ({ value: k, label: k === "punch_fix" ? "출퇴근 시각 고치기" : LEAVE_KINDS[k].label }));
  return (
    <Card
      id="edit"
      wide
      title={`근태 고치기 · ${r.name} ${iso.slice(5).replace("-", "/")}(${DOW[d.dow]})`}
      help={{ kind: "panel", id: "att.edit" }}
      actions={
        <Link href={close} scroll={false} className="text-sm text-[var(--muted)]">
          닫기 ✕
        </Link>
      }
    >
      <p className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm">
        <span>{now || "기록 없음"}</span>
        {docs.map((x) => (
          <Link key={x.id} href={`/approvals/${x.id}`} className="inline-flex items-center gap-1 text-[var(--accent)]">
            {x.text} <StatusBadge status={x.status} />
          </Link>
        ))}
      </p>
      <AssistForm id={`att-edit-${uid}-${iso}`} action={editDayAction} className="mt-2 space-y-2" guard={false}>
        <input type="hidden" name="userId" value={uid} />
        <input type="hidden" name="day" value={iso} />
        <input type="hidden" name="back" value={back} />
        <div className="grid gap-2 md:grid-cols-3">
          <SelectField help="att.editKind" name="leaveKind" required defaultValue="punch_fix" options={options} />
          <TextField help="att.editFrom" name="fromTime" type="time" defaultValue={c.inText ?? ""} />
          <TextField help="att.editTo" name="toTime" type="time" defaultValue={c.outText ?? ""} />
        </div>
        <TextAreaField help="leave.reason" name="reason" required rows={1} />
        <SubmitButton>고치기</SubmitButton>
      </AssistForm>
    </Card>
  );
}

/** 근태 신청 넣기·고치기·지우기(대표 2026-12-20 "근태신청 CRUD 가능하게"). doc 없으면 새로 넣기 */
function LeaveCard({ people, doc, today, back, close }: { people: { id: string; name: string }[]; doc: { id: string; docNo: string; name: string; userId: string; data: LeaveData } | null; today: string; back: string; close: string }) {
  const d = doc?.data;
  const options = EDIT_KINDS.map((k) => ({ value: k, label: k === "punch_fix" ? "출퇴근 시각 고치기" : LEAVE_KINDS[k].label }));
  const kind = d && (EDIT_KINDS as readonly string[]).includes(d.leaveKind) ? d.leaveKind : d ? "" : "punch_fix";
  return (
    <Card
      id="leave"
      wide
      title={doc ? `근태 신청 고치기 · ${doc.name} ${doc.docNo}` : "근태 신청 넣기"}
      help={{ kind: "panel", id: "att.leaveEdit" }}
      actions={
        <Link href={close} scroll={false} className="text-sm text-[var(--muted)]">
          닫기 ✕
        </Link>
      }
    >
      {doc && <p className="text-sm">지금: {leaveSummary(doc.data)}</p>}
      <AssistForm id={`att-leave-${doc?.id ?? "new"}`} action={leaveAction} className="mt-2 space-y-2" guard={false}>
        <input type="hidden" name="back" value={back} />
        {doc && <input type="hidden" name="id" value={doc.id} />}
        {doc && <input type="hidden" name="userId" value={doc.userId} />}
        <div className="grid gap-2 md:grid-cols-3">
          {!doc && <SelectField help="att.leaveWho" name="userId" required options={people.map((u) => ({ value: u.id, label: u.name }))} />}
          <SelectField help="att.editKind" name="leaveKind" required defaultValue={kind} options={options} />
          <DateField help="leave.fromDate" name="day" required defaultValue={d?.fromDate ?? today} quick={["today"]} />
          <DateField help="leave.toDate" name="toDate" defaultValue={d && d.toDate !== d.fromDate ? d.toDate : ""} quick={[]} />
          <TextField help="att.editFrom" name="fromTime" type="time" defaultValue={d?.fromTime ?? ""} />
          <TextField help="att.editTo" name="toTime" type="time" defaultValue={d?.toTime ?? ""} />
        </div>
        <TextAreaField help="leave.reason" name="reason" required rows={1} defaultValue={d?.reason ?? ""} />
        <div className="flex flex-wrap gap-2">
          <SubmitButton>{doc ? "고쳐 저장" : "넣기"}</SubmitButton>
          {doc && (
            <SubmitButton variant="secondary" name="intent" value="delete" noValidate>
              지우기
            </SubmitButton>
          )}
        </div>
      </AssistForm>
    </Card>
  );
}

/** 출퇴근·공정 칸 대비(대표 2026-12-20 "출퇴근 공정시간 대비표", "작업자/날짜 거르기"). 기간은 근태 표 보기를 따른다 */
function CmpCard({ b, press, today, pw, only, base, label }: { b: AttendanceBoard; press: Map<string, { first: number | null; last: number | null }>; today: string; pw: string; only: boolean; base: string; label: string }) {
  const link = (o: { pw?: string; pd?: boolean }) => {
    const w = o.pw ?? pw;
    const d = o.pd ?? only;
    return `${base}${w ? `&pw=${w}` : ""}${d ? "&pd=1" : ""}#cmp`;
  };
  const rows: { name: string; iso: string; dow: number; inT?: string; outT?: string; fixed?: boolean; first: number | null; last: number | null; early: boolean; late: boolean }[] = [];
  for (const r of b.rows) {
    if (pw && r.id !== pw) continue;
    b.days.forEach((d, i) => {
      if (d.iso > today) return;
      const c = r.cells[i];
      const p = press.get(`${r.id}|${d.iso}`);
      if (!c.inText && !c.outText && !p) return;
      const first = p?.first ?? null;
      const last = p?.last ?? null;
      const inM = c.inText ? hm(c.inText) : null;
      const outM = c.outText ? hm(c.outText) : null;
      const early = first != null && inM != null && first < inM;
      const late = last != null && outM != null && last > outM;
      if (only && !early && !late) return;
      rows.push({ name: r.name, iso: d.iso, dow: d.dow, inT: c.inText, outT: c.outText, fixed: c.fixed, first, last, early, late });
    });
  }
  const chip = (on: boolean) => `rounded px-2 py-0.5 ${on ? "bg-[var(--accent)] text-white" : "text-[var(--accent)]"}`;
  return (
    <Card id="cmp" wide title={`출퇴근·공정 칸 대비 ${label}`} help={{ kind: "panel", id: "att.cmp" }}>
      <div className="mb-2 flex flex-wrap items-center gap-1 text-sm">
        <span className="text-[var(--muted)]">작업자</span>
        <Link href={link({ pw: "" }).replace(/&pw=[^&#]*/, "")} scroll={false} className={chip(!pw)}>
          전체
        </Link>
        {b.rows.map((r) => (
          <Link key={r.id} href={link({ pw: r.id })} scroll={false} className={chip(pw === r.id)}>
            {r.name}
          </Link>
        ))}
        <Link href={link({ pd: !only })} scroll={false} className={`ml-2 ${chip(only)}`}>
          어긋난 날만
        </Link>
      </div>
      {rows.length ? (
        <div className="overflow-x-auto">
          <table className="w-full text-sm tabular-nums">
            <thead>
              <tr className="text-left text-xs text-[var(--muted)]">
                <th className="py-1 pr-2">날짜</th>
                <th className="pr-2">직원</th>
                <th className="pr-2">출근</th>
                <th className="pr-2">첫 누름</th>
                <th className="pr-2">마지막 누름</th>
                <th className="pr-2">퇴근</th>
                <th className="pr-2 text-right">차이(분)</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((x) => {
                const outM = x.outT ? hm(x.outT) : null;
                const diff = x.last != null && outM != null ? x.last - outM : null;
                return (
                  <tr key={`${x.name}|${x.iso}`} className={`border-t border-[var(--line)] ${x.early || x.late ? "bg-[var(--warn-soft)]" : ""}`}>
                    <td className="py-1 pr-2 whitespace-nowrap">
                      {x.iso.slice(5).replace("-", "/")}({DOW[x.dow]})
                    </td>
                    <td className="pr-2 whitespace-nowrap">{x.name}</td>
                    <td className="pr-2">
                      {x.inT ?? "—"}
                      {x.fixed && <sup className="text-[var(--muted)]">정</sup>}
                    </td>
                    <td className={`pr-2 ${x.early ? "font-semibold text-[var(--warn)]" : ""}`}>{x.first != null ? hmText(x.first) : "—"}</td>
                    <td className={`pr-2 ${x.late ? "font-semibold text-[var(--warn)]" : ""}`}>{x.last != null ? hmText(x.last) : "—"}</td>
                    <td className="pr-2">
                      {x.outT ?? "—"}
                      {x.fixed && <sup className="text-[var(--muted)]">정</sup>}
                    </td>
                    <td className="pr-2 text-right">{diff == null ? "" : diff > 0 ? `+${diff}` : diff}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      ) : (
        <Empty>{only ? "어긋난 날이 없습니다." : "이 기간 출퇴근·칸 기록이 없습니다."}</Empty>
      )}
    </Card>
  );
}

const WD = ["일", "월", "화", "수", "목", "금", "토"];
/** 근무 기준 한 줄(대표 2026-12-18 "정상 근무 시간과 휴게 시간 설정을 여기서"): 누르면 직원별 근무 조건이 펼쳐진다 */
function BasisBand({ b, open, href }: { b: AttendanceBoard; open: boolean; href: string }) {
  const h = b.basis.hours;
  const diff = b.basis.people.filter((p) => p.differs).length;
  const none = b.basis.people.filter((p) => !p.hasContract).length;
  return (
    <Link href={href} scroll={false} className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1 rounded-lg border border-[var(--line)] px-3 py-1.5 text-sm hover:bg-[var(--surface-2)]">
      <b>근무 기준</b>
      <span className="tabular-nums">
        근무 {h.start}~{h.end}
      </span>
      {h.breakStart && h.breakEnd && <span className="tabular-nums">점심 {h.breakStart}~{h.breakEnd}</span>}
      {h.dinnerStart && h.dinnerEnd && <span className="tabular-nums">저녁 {h.dinnerStart}~{h.dinnerEnd}(연장 때)</span>}
      <span className={diff ? "text-[var(--accent)]" : "text-[var(--muted)]"}>
        시간 다른 직원 <b className="tabular-nums">{diff}</b>
      </span>
      {none > 0 && (
        <span className="text-[var(--warn)]">
          계약서 없음 <b className="tabular-nums">{none}</b>
        </span>
      )}
      <span className="ml-auto text-[var(--accent)]">{open ? "접기 ▴" : "직원별 근무 조건 ▾"}</span>
    </Link>
  );
}

function BasisCard({ b, edit, back, close }: { b: AttendanceBoard; edit: boolean; back: string; close: string }) {
  const h = b.basis.hours;
  return (
    <Card
      id="basis"
      wide
      title="근무 조건"
      help={{ kind: "panel", id: "att.basis" }}
      actions={
        <Link href={close} scroll={false} className="text-sm text-[var(--muted)]">
          닫기 ✕
        </Link>
      }
    >
      {edit ? (
        <AssistForm id="att-basis" action={saveHoursAction} className="flex flex-wrap items-end gap-x-3 gap-y-2" guard={false}>
          <input type="hidden" name="back" value={back} />
          <b className="self-center text-sm">회사 기준</b>
          <InlineSelect help="wb.hoursStart" name="start" label="근무" defaultValue={h.start} options={TIME_OPTIONS} />
          <InlineSelect help="wb.hoursEnd" name="end" label="~" defaultValue={h.end} options={TIME_OPTIONS} />
          <InlineSelect help="wb.breakStart" name="breakStart" label="점심" defaultValue={h.breakStart ?? ""} placeholder="없음" options={TIME_OPTIONS} />
          <InlineSelect help="wb.breakEnd" name="breakEnd" label="~" defaultValue={h.breakEnd ?? ""} placeholder="없음" options={TIME_OPTIONS} />
          <InlineSelect help="wb.dinnerStart" name="dinnerStart" label="저녁" defaultValue={h.dinnerStart ?? ""} placeholder="없음" options={TIME_OPTIONS} />
          <InlineSelect help="wb.dinnerEnd" name="dinnerEnd" label="~" defaultValue={h.dinnerEnd ?? ""} placeholder="없음" options={TIME_OPTIONS} />
          <SubmitButton>저장</SubmitButton>
        </AssistForm>
      ) : (
        <p className="text-sm">
          회사 기준: 근무 {h.start}~{h.end}
          {h.breakStart && h.breakEnd ? ` · 점심 ${h.breakStart}~${h.breakEnd}` : ""}
          {h.dinnerStart && h.dinnerEnd ? ` · 저녁 ${h.dinnerStart}~${h.dinnerEnd}(연장 때)` : ""}
        </p>
      )}
      <div className="mt-3 overflow-x-auto">
        <table className="w-full text-sm">
          <thead className="text-left text-xs text-[var(--muted)]">
            <tr>
              <th className="py-1 pr-3 font-normal">직원</th>
              <th className="py-1 pr-3 font-normal">근무</th>
              <th className="py-1 pr-3 font-normal">점심</th>
              <th className="py-1 pr-3 font-normal">근무 요일</th>
              <th className="py-1 pr-3 font-normal">약정 연장</th>
              <th className="py-1 font-normal">기준</th>
            </tr>
          </thead>
          <tbody>
            {b.basis.people.map((p) => (
              <tr key={p.id} className="border-t border-[var(--line)]">
                <td className="py-1 pr-3">
                  <Link href={`/staff/${p.id}`} className="text-[var(--accent)]">
                    {p.name}
                  </Link>
                </td>
                <td className={`py-1 pr-3 tabular-nums ${p.timeFromContract && (p.start !== h.start || p.end !== h.end) ? "font-semibold text-[var(--accent)]" : ""}`}>
                  {p.start}~{p.end}
                </td>
                <td className={`py-1 pr-3 tabular-nums ${p.lunchFromContract && p.lunch !== (h.breakStart && h.breakEnd ? `${h.breakStart}~${h.breakEnd}` : "") ? "font-semibold text-[var(--accent)]" : ""}`}>{p.lunch || "없음"}</td>
                <td className="py-1 pr-3">{p.workDays?.length ? p.workDays.map((d) => WD[d]).join("") : "-"}</td>
                <td className="py-1 pr-3 tabular-nums">{p.fixedOtHours ? `월 ${p.fixedOtHours}시간` : "-"}</td>
                <td className={`py-1 ${p.hasContract ? "text-[var(--muted)]" : "text-[var(--warn)]"}`}>{!p.hasContract ? "계약서 없음 · 회사 기준" : p.timeFromContract || p.lunchFromContract ? "근로계약서" : "회사 기준"}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </Card>
  );
}

function Legend() {
  const item = (box: React.ReactNode, text: string) => (
    <span className="inline-flex items-center gap-1">
      {box}
      {text}
    </span>
  );
  const sq = (cls: string, t = "") => <span className={`inline-flex h-4 min-w-4 items-center justify-center rounded-sm px-0.5 text-[10px] font-bold ${cls}`}>{t}</span>;
  return (
    <p className="mt-2 flex flex-wrap gap-x-3 gap-y-1 text-xs text-[var(--muted)]">
      {item(sq("bg-[var(--accent-soft)] text-[var(--accent)]", "연"), "연차·병·경조")}
      {item(sq("text-[var(--accent)]", "반"), "반차")}
      {item(sq("bg-[var(--danger-soft)] text-[var(--danger)]", "결"), "결근")}
      {item(sq("bg-[var(--warn-soft)] text-[var(--warn)]", "?"), "기록 빠짐(결재 중 등)")}
      {item(sq("text-[var(--muted)]", "정"), "정정")}
      {item(sq("text-[var(--warn)]", "8:42"), "지각·조퇴(신고 안 함)")}
      {item(sq("bg-[var(--accent-soft)] text-[var(--accent)]", "19:30"), "연장 해당일(연장 인정)")}
      {item(sq("text-[var(--danger)]", "20:10"), "승인 없이 남음")}
      {item(sq("text-[var(--muted)]", "8h/2h"), "근무/연장 시간(주 보기)")}
      {item(sq("", "근무"), "근무 중")}
      {item(sq("text-[var(--muted)]", "·"), "아직 출근 전")}
      {item(sq("bg-[var(--surface-2)]"), "쉬는 날")}
    </p>
  );
}

type View = "week" | "month" | "range";
/** 보기에 맞는 시작·끝 날짜. 주 = 그 날이 든 월~일, 월 = 그 달, 기간 = 고른 날(최대 BOARD_MAX_DAYS) */
function viewSpan(view: View, anchor: string, from: string, to: string) {
  if (view === "week") {
    const dow = new Date(`${anchor}T00:00:00Z`).getUTCDay();
    const mon = addDays(anchor, -((dow + 6) % 7));
    return { from: mon, to: addDays(mon, 6) };
  }
  if (view === "month") {
    const f = `${anchor.slice(0, 7)}-01`;
    return { from: f, to: addDays(`${addDays(f, 32).slice(0, 7)}-01`, -1) };
  }
  return from <= to ? { from, to } : { from: to, to: from };
}
const md = (iso: string) => `${Number(iso.slice(5, 7))}/${Number(iso.slice(8))}`;
function viewLabel(view: View, from: string, to: string) {
  if (view === "month") return from.slice(0, 7);
  return `${md(from)}(${DOW[new Date(`${from}T00:00:00Z`).getUTCDay()]}) ~ ${md(to)}(${DOW[new Date(`${to}T00:00:00Z`).getUTCDay()]})`;
}

/** 전 직원 근태 한눈에(인사·급여, 대표 2026-12-18). 내 출퇴근은 내 업무 › 내 출퇴근·근태 */
export default async function StaffAttendancePage({ searchParams }: { searchParams: Promise<{ error?: string; notice?: string; m?: string; v?: string; d?: string; from?: string; to?: string; show?: string; edit?: string; basis?: string; lv?: string; pw?: string; pd?: string }> }) {
  const { error, notice, m, v: vRaw, d: dRaw, from: fRaw, to: tRaw, show: showRaw, edit, basis: basisRaw, lv, pw, pd } = await searchParams;
  const user = await requireUser();
  const db = await getDb();
  const today = seoulDate();
  const show = showRaw === "hours" ? "hours" : "time";
  // 보기: 주(월~일)·월·기간(대표 2026-12-18 "주/월/기간으로"). 예전 주소 ?m=YYYY-MM 은 월 보기
  const ISO = /^\d{4}-\d{2}-\d{2}$/;
  const view: View = vRaw === "week" || vRaw === "range" ? vRaw : "month";
  const anchor = ISO.test(dRaw ?? "") ? dRaw! : /^\d{4}-\d{2}$/.test(m ?? "") ? `${m}-01` : today;
  const span = viewSpan(view, anchor, ISO.test(fRaw ?? "") ? fRaw! : addDays(today, -13), ISO.test(tRaw ?? "") ? tRaw! : today);
  const b = await attendanceBoard(db, user, span.from, span.to);
  if (!b)
    return (
      <>
        <PageTitle help="staff.attendance">전 직원 근태</PageTitle>
        <Empty>대표·공장장·회계 담당만 봅니다. 내 출퇴근은 내 업무 › 내 출퇴근·근태에서 봅니다.</Empty>
      </>
    );
  const orderer = can(user, "leave.approve");
  const [leaves, staffRows, roles] = await Promise.all([
    listLeaves(db, user, { all: true, from: b.from, to: b.to }),
    orderer ? db.select({ id: appUser.id, name: appUser.name }).from(appUser).where(eq(appUser.active, true)).orderBy(appUser.name) : Promise.resolve([]),
    orderer ? db.select({ userId: userRole.userId, role: userRole.role }).from(userRole) : Promise.resolve([]),
  ]);
  const roleOf = new Map<string, string[]>();
  for (const r of roles) roleOf.set(r.userId, [...(roleOf.get(r.userId) ?? []), r.role]);
  // 지시하는 사람 본인도 고를 수 있다(대표 2026-12-20 "작업자에 본인도 포함해야지")
  const people = staffRows.filter((u) => !isTabletOnly(roleOf.get(u.id) ?? []));
  const pending = leaves.filter((r) => r.doc.status === "in_progress");
  const sorted = [...pending, ...leaves.filter((r) => r.doc.status !== "in_progress")];
  const q = (o: { v?: View; d?: string; show?: string } = {}) => {
    const v = o.v ?? view;
    const base = v === "range" ? `v=range&from=${b.from}&to=${b.to}` : `v=${v}&d=${o.d ?? (o.v && o.v !== view ? today : anchor)}`;
    return `/staff/attendance?${base}${(o.show ?? show) === "hours" ? "&show=hours" : ""}`;
  };
  const step = view === "week" ? [addDays(anchor, -7), addDays(anchor, 7)] : [addDays(`${b.from.slice(0, 7)}-01`, -1), addDays(b.to, 1)];
  const label = viewLabel(view, b.from, b.to);
  const t = b.todayBand;
  // 고치기: 공장장·대표만 칸을 누를 수 있다. 입사 전·퇴직 뒤 칸은 못 누름
  const pick = /^[0-9a-f-]{36}:\d{4}-\d{2}-\d{2}$/.test(edit ?? "") ? edit! : "";
  const href: Href = (uid, iso, c) => (orderer && c.kind !== "none" ? `${q()}&edit=${uid}:${iso}#edit` : null);
  const [pUid, pIso] = pick ? pick.split(/:(?=\d{4}-)/) : ["", ""];
  const pickDocs = pick
    ? leaves
        .filter((r) => r.doc.drafterId === pUid && r.data.fromDate <= pIso && r.data.toDate >= pIso && !["discarded", "cancelled", "rejected"].includes(r.doc.status))
        .map((r) => ({ id: r.doc.id, docNo: r.doc.docNo, text: leaveSummary(r.data), status: r.doc.status }))
    : [];
  // 근태 신청 넣기(lv=new)·고치기(lv=문서 id)
  const lvRow = lv && lv !== "new" ? leaves.find((r) => r.doc.id === lv && !r.doc.cancelsId) : undefined;
  const lvOn = lv === "new" || !!lvRow;
  const nameOf = new Map(staffRows.map((u) => [u.id, u.name]));
  const lvDoc = lvRow ? { id: lvRow.doc.id, docNo: lvRow.doc.docNo, name: nameOf.get(lvRow.doc.drafterId ?? "") ?? "", userId: lvRow.doc.drafterId ?? "", data: lvRow.data } : null;
  const FIRST = 5;
  const press = await cellPressTimes(db, b.from, b.to < today ? b.to : today);
  const chip = (on: boolean) => `rounded px-2 py-0.5 ${on ? "bg-[var(--accent)] text-white" : "text-[var(--accent)]"}`;
  return (
    <>
      <PageTitle
        help="staff.attendance"
        std="STD-11"
        actions={
          <Link href="/staff/daily" className={buttonClass("secondary")}>
            일용직 근무
          </Link>
        }
      >
        전 직원 근태
      </PageTitle>
      <ErrorBox message={error} />
      {notice && <Notice>{notice}</Notice>}
      {/* 숫자 띠 한 줄(오늘) */}
      <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-1 rounded-lg border border-[var(--line)] bg-[var(--surface)] px-3 py-2 text-sm">
        <b>오늘 {today.slice(5).replace("-", "/")}</b>
        {t ? (
          <>
            <span>
              출근 <b className="tabular-nums">{t.in}</b>/{t.staff}
            </span>
            <span>
              근무 중 <b className="tabular-nums">{t.working}</b>
            </span>
            <span>
              휴가 <b className="tabular-nums">{t.leave}</b>
            </span>
            <span className={t.none ? "text-[var(--warn)]" : ""}>
              아직 <b className="tabular-nums">{t.none}</b>
            </span>
            <span className={t.late ? "text-[var(--warn)]" : ""}>
              지각 미신고 <b className="tabular-nums">{t.late}</b>
            </span>
          </>
        ) : (
          <span className="text-[var(--muted)]">다른 달을 보는 중</span>
        )}
        <Link href="/approvals" className={`ml-auto ${pending.length ? "font-semibold text-[var(--warn)]" : "text-[var(--muted)]"}`}>
          결재 기다리는 근태 {pending.length}건 →
        </Link>
      </div>
      <BasisBand b={b} open={basisRaw === "1"} href={basisRaw === "1" ? q() : `${q()}&basis=1#basis`} />
      {/* 표는 한 줄 전체, 아래 두 패널은 나란히(자동 배치가 아래 패널을 전체 폭으로 늘려 빈 공간이 생겨서 고정 2칸) */}
      <div className="mt-4 space-y-4">
        {basisRaw === "1" && <BasisCard b={b} edit={can(user, "settings.edit")} back={`${q()}&basis=1`} close={q()} />}
        {orderer && lvOn && <LeaveCard people={people} doc={lvDoc} today={today} back={`${q()}&lv=${lv}`} close={q()} />}
        {orderer && pick && <EditCard b={b} uid={pUid} iso={pIso} docs={pickDocs} back={`${q()}&edit=${pick}`} close={q()} />}
        <Card
          wide
          title={`근태 표 ${label}`}
          help={{ kind: "panel", id: "att.board" }}
          actions={
            <span className="flex flex-wrap items-center gap-3 text-sm">
              <span className="flex gap-1 rounded border border-[var(--line)] p-0.5 text-xs">
                {(["week", "month", "range"] as const).map((v) => (
                  <Link key={v} href={q({ v })} className={chip(view === v)}>
                    {{ week: "주", month: "월", range: "기간" }[v]}
                  </Link>
                ))}
              </span>
              {view === "range" ? (
                <form action="/staff/attendance" className="flex items-center gap-1 text-xs">
                  <input type="hidden" name="v" value="range" />
                  {show === "hours" && <input type="hidden" name="show" value="hours" />}
                  <InlineDate help="att.rangeFrom" name="from" label="시작일" labelClass="sr-only" defaultValue={b.from} />
                  ~
                  <InlineDate help="att.rangeTo" name="to" label="끝일" labelClass="sr-only" defaultValue={b.to} />
                  <button className="h-9 rounded bg-[var(--accent)] px-2 text-white">보기</button>
                </form>
              ) : (
                <span className="flex items-center gap-2">
                  <Link href={q({ d: step[0] })} className="text-[var(--accent)]" aria-label="앞">
                    ←
                  </Link>
                  <Link href={q({ d: today })} className="text-xs text-[var(--accent)]">
                    {view === "week" ? "이번 주" : "이번 달"}
                  </Link>
                  <Link href={q({ d: step[1] })} className="text-[var(--accent)]" aria-label="뒤">
                    →
                  </Link>
                </span>
              )}
              <span className="flex gap-1 rounded border border-[var(--line)] p-0.5 text-xs">
                <Link href={q({ show: "time" })} className={chip(show === "time")}>
                  출퇴근 시각
                </Link>
                <Link href={q({ show: "hours" })} className={chip(show === "hours")}>
                  근무 시간
                </Link>
              </span>
            </span>
          }
        >
          {b.rows.length ? (
            <>
              <BoardPc b={b} show={show} href={href} pick={pick} />
              <BoardPhone b={b} show={show} href={href} pick={pick} />
              <Legend />
            </>
          ) : (
            <Empty>이 달에 재직한 직원이 없습니다.</Empty>
          )}
        </Card>
      </div>
      <div className={`mt-4 grid items-start gap-4 ${orderer ? "lg:grid-cols-2" : ""}`}>
        <Card
          title={`근태 신청 ${label}`}
          help={{ kind: "panel", id: "leave.team" }}
          actions={
            orderer ? (
              <Link href={`${q()}&lv=new#leave`} scroll={false} className="text-sm text-[var(--accent)]">
                + 넣기
              </Link>
            ) : undefined
          }
        >
          {sorted.length ? (
            <ul className="divide-y divide-[var(--line)] text-sm">
              {sorted.map((r, i) => (
                <li key={r.doc.id} className="flex flex-wrap items-center gap-x-2 py-1.5" {...(i >= FIRST ? { "data-more": "", hidden: true } : {})}>
                  <span className="w-14 shrink-0 font-medium">{r.name}</span>
                  <Link href={`/approvals/${r.doc.id}`} className="min-w-0 flex-1 text-[var(--accent)]">
                    {leaveSummary(r.data)}
                  </Link>
                  <StatusBadge status={r.doc.status} />
                  {orderer && !["cancelled", "discarded"].includes(r.doc.status) && (
                    <Link href={`${q()}&lv=${r.doc.id}#leave`} scroll={false} className="text-[var(--muted)] hover:text-[var(--accent)]" aria-label="고치기·지우기" title="고치기·지우기">
                      ✎
                    </Link>
                  )}
                </li>
              ))}
            </ul>
          ) : (
            <Empty>이 달 근태 신청이 없습니다.</Empty>
          )}
          {sorted.length > FIRST && <MoreRows hidden={sorted.length - FIRST} />}
        </Card>
        {orderer && <OrderCard users={people} today={today} defaultFrom={b.basis.hours.dinnerEnd || b.basis.hours.end || hmText(DEFAULT_SCHEDULE.end)} back={q()} />}
      </div>
      <div className="mt-4"><CmpCard b={b} press={press} today={today} pw={pw ?? ""} only={pd === "1"} base={q()} label={label} /></div>
    </>
  );
}
