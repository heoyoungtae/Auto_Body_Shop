"use client";
// 휴대폰 '내 작업'의 내 메뉴(대표 2026-12-11 "작업자는 휴대폰의 내 작업만으로 가능하게. PC용 메뉴를 옮기는 것이 아니다"):
// 작업자가 하루에 하는 개인 일 — 출근·퇴근(업무일지 마감 함께)·알림·받은 업무지시 보고·휴가·근태 신청·비밀번호·PIN·기기 — 을
// PC 화면으로 넘어가지 않고 이 창 안에서 끝낸다.
import { useState, useTransition, type FormEvent } from "react";
import { useBackClose } from "@/app/_back-close";
import { Gear } from "../tablet/gear-icon";
import { DateField, PasswordField, RadioRow, TextAreaField, TextField } from "../../_input";
import { useRouter } from "next/navigation";
import { punchCloseAction, punchInAction, punchOutAction } from "../../attendance/actions";
import { logoutAction } from "../../login/actions";
import { removeTaskPhotoAction, uploadTaskPhotoAction } from "../../tasks/actions";
import { PhotoStrip } from "../../photo-strip";
import { SlipSheet } from "../../payroll/_sheet";
import { mineEndOthersAction, mineLeaveAction, mineOutAction, minePasswordAction, minePinAction, mineReadAction, mineRscAction, mineSlipAction, mineTaskAction, type MineResult } from "./actions";

export type Punch = { day: string; inText: string | null; outText: string | null; punched: boolean; open: boolean; out: "out" | "close" | "journal" };

export type MineData = {
  hasPin: boolean;
  /** 내 관제 계정(테크베이 차 칸 보내기). null = 관제 연동 안 씀 */
  rsc: { login: string; has: boolean } | null;
  otherDevices: number;
  journal: { notes: string; tomorrow: string; closed: boolean };
  notices: { id: string; title: string; body: string | null; at: string; read: boolean }[];
  unread: number;
  tasks: { id: string; title: string; body: string | null; from: string; due: string; urgent: boolean; returnNote: string | null; needPhoto: boolean; photos: string[] }[];
  /** 내 임금명세서(지급된 달) */
  slips: { id: string; ym: string; payDate: string; net: number; seen: boolean }[];
  leaveKinds: { key: string; label: string; unit: "day" | "half" | "time"; hint: string }[];
  today: string;
};

type View = "home" | "out" | "notice" | "tasks" | "leave" | "pw" | "pin" | "rsc" | "pay" | "slip";
type Slip = Extract<Awaited<ReturnType<typeof mineSlipAction>>, { ok: true }>["slip"];

const btn = "h-12 rounded-xl px-5 text-base font-bold";
const full = `${btn} w-full bg-[var(--accent)] text-[var(--accent-fg)] disabled:opacity-50`;
/** 칸은 입력도우미 부품(_input)으로, 보낼 때 FormData 로 모은다 */
const grab = (e: FormEvent<HTMLFormElement>) => {
  e.preventDefault();
  const f = new FormData(e.currentTarget);
  return (k: string) => String(f.get(k) ?? "");
};

export function MineMenu(p: { name: string; sub: string; punch: Punch; data: MineData; start?: View; onClose: () => void; onGear: () => void }) {
  const [view, setView] = useState<View>(p.start ?? "home");
  const [msg, setMsg] = useState<MineResult | null>(null);
  const [busy, startBusy] = useTransition();
  const router = useRouter();
  const go = (v: View) => {
    setMsg(null);
    setView(v);
  };
  const send = (fn: () => Promise<MineResult>, then?: View) =>
    startBusy(async () => {
      const r = await fn();
      setMsg(r);
      if (r.ok) {
        router.refresh();
        if (then) setView(then);
      }
    });
  const d = p.data;
  const [slip, setSlip] = useState<Slip | null>(null);
  const openSlip = (id: string) =>
    startBusy(async () => {
      const r = await mineSlipAction(id);
      if (r.ok) {
        setSlip(r.slip);
        setMsg(null);
        setView("slip");
      } else setMsg({ ok: false, text: r.text });
    });
  // 휴대폰 뒤로 단추 = 왼쪽 위 단추와 같음(안쪽 화면이면 한 단계 위로, 내 메뉴면 닫기)
  useBackClose(true, p.onClose);
  useBackClose(view !== "home", () => go(view === "slip" ? "pay" : "home"));
  const title: Record<View, string> = { home: "내 메뉴", out: "퇴근 · 업무일지 마감", notice: "알림", tasks: "받은 업무지시", leave: "휴가·근태 신청", pw: "비밀번호 바꾸기", pin: "PIN 바꾸기", rsc: "내 관제 계정", pay: "내 임금명세서", slip: "임금명세서" };

  return (
    <div className="fixed inset-0 z-[95] flex flex-col bg-[var(--bg)]" role="dialog" aria-label={title[view]}>
      <div className="flex h-12 shrink-0 items-center gap-2 border-b border-[var(--line)] px-2" style={{ background: "#0b0d10" }}>
        <button type="button" onClick={() => (view === "home" ? p.onClose() : go(view === "slip" ? "pay" : "home"))} className="grid size-10 place-items-center text-xl" aria-label={view === "home" ? "닫기" : "뒤로"}>
          {view === "home" ? "✕" : "←"}
        </button>
        <b className="flex-1 text-base">{title[view]}</b>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto p-3 pb-10">
        {msg && (
          <p className="mb-3 rounded-xl border px-3 py-2.5 text-sm" style={{ borderColor: msg.ok ? "var(--ok)" : "var(--danger)", background: msg.ok ? "var(--ok-soft)" : "var(--danger-soft)" }}>
            {msg.text}
          </p>
        )}

        {view === "home" && (
          <>
            <div className="mb-1 flex items-baseline gap-2.5">
              <b className="text-[19px]">{p.name}</b>
              <span className="text-[13px] text-[var(--muted)]">{p.sub}</span>
            </div>
            <div className="mb-3 flex items-center gap-2 rounded-xl border border-[var(--line)] bg-[var(--surface-2)] px-3 py-2.5">
              <span className="flex-1 text-sm">
                {p.punch.open ? (
                  <>
                    <span style={{ color: "var(--ok)" }}>●</span> 출근 {p.punch.inText} · 근무 중
                  </>
                ) : p.punch.punched ? (
                  `출근 ${p.punch.inText} · 퇴근 ${p.punch.outText ?? ""}`
                ) : (
                  "오늘 아직 출근 전"
                )}
              </span>
              <PunchButtons punch={p.punch} onJournal={() => go("out")} />
            </div>
            <Row icon="🔔" onClick={() => go("notice")} badge={d.unread}>
              알림
            </Row>
            <Row icon="📋" onClick={() => go("tasks")} badge={d.tasks.length}>
              받은 업무지시
            </Row>
            <Row icon="🗓" onClick={() => go("leave")}>
              휴가·근태 신청 <span className="text-xs text-[var(--muted)]">연차·조퇴·정정</span>
            </Row>
            <Row icon="💰" onClick={() => go("pay")} badge={d.slips.filter((x) => !x.seen).length}>
              내 임금명세서
            </Row>
            <p className="mt-4 mb-1 px-1.5 text-xs text-[var(--muted)]">개인 설정</p>
            <Row icon="🔑" onClick={() => go("pw")}>
              비밀번호 바꾸기
            </Row>
            <Row icon="🔢" onClick={() => go("pin")}>
              PIN {d.hasPin ? "바꾸기" : "정하기"} <span className="text-xs text-[var(--muted)]">잠금 화면·작업장 태블릿</span>
            </Row>
            {d.rsc && (
              <Row icon="📡" onClick={() => go("rsc")}>
                내 관제 계정 <span className="text-xs text-[var(--muted)]">{d.rsc.has ? d.rsc.login : "없음"}</span>
              </Row>
            )}
            <Row icon={<Gear size={20} />} onClick={p.onGear}>
              화면·글자·알림 소리 <span className="text-xs text-[var(--muted)]">홈 화면 설치</span>
            </Row>
            <Row icon="📱" onClick={() => send(mineEndOthersAction)} disabled={busy || !d.otherDevices}>
              다른 기기 로그아웃 <span className="text-xs text-[var(--muted)]">{d.otherDevices ? `${d.otherDevices}곳` : "없음"}</span>
            </Row>
            <form action={logoutAction}>
              <button className="flex h-[52px] w-full items-center gap-2.5 px-1.5 text-base" style={{ color: "var(--danger)" }}>
                ⏻ <span>로그아웃</span>
              </button>
            </form>
          </>
        )}

        {view === "out" && <OutForm journal={d.journal} busy={busy} onSend={(v) => send(() => mineOutAction(v), "home")} />}

        {view === "notice" && (
          <>
            {d.unread > 0 && (
              <button type="button" disabled={busy} onClick={() => send(() => mineReadAction("all"))} className="mb-2 h-10 rounded-xl border border-[var(--line-strong)] px-4 text-sm">
                모두 읽음
              </button>
            )}
            {d.notices.length === 0 && <p className="py-10 text-center text-[var(--muted)]">알림이 없습니다</p>}
            {d.notices.map((n) => (
              <button
                key={n.id}
                type="button"
                onClick={() => !n.read && send(() => mineReadAction(n.id))}
                className="flex w-full items-start gap-2 border-b border-[var(--line)] px-1.5 py-2.5 text-left"
              >
                <span className="pt-0.5 text-xs" style={{ color: n.read ? "var(--muted)" : "var(--accent)" }}>
                  {n.read ? "○" : "●"}
                </span>
                <span className="min-w-0 flex-1">
                  <span className={`block text-[15px] ${n.read ? "text-[var(--muted)]" : "font-semibold"}`}>{n.title}</span>
                  {n.body && <span className="block text-[13px] text-[var(--muted)]">{n.body}</span>}
                  <span className="block text-xs text-[var(--muted)]">{n.at}</span>
                </span>
              </button>
            ))}
          </>
        )}

        {view === "tasks" && (
          <>
            {d.tasks.length === 0 && <p className="py-10 text-center text-[var(--muted)]">보고할 업무지시가 없습니다</p>}
            {d.tasks.map((t) => (
              <TaskCard key={t.id} t={t} today={d.today} busy={busy} onSend={(v) => send(() => mineTaskAction({ task: t.id, ...v }))} />
            ))}
          </>
        )}

        {view === "leave" && <LeaveForm kinds={d.leaveKinds} today={d.today} busy={busy} onSend={(v) => send(() => mineLeaveAction(v), "home")} />}

        {view === "pw" && <PwForm busy={busy} onSend={(v) => send(() => minePasswordAction(v), "home")} />}

        {view === "rsc" && d.rsc && <RscForm login={d.rsc.login} has={d.rsc.has} busy={busy} onSend={(v) => send(() => mineRscAction(v), "home")} />}

        {view === "pay" && (
          <>
            {d.slips.length === 0 && <p className="py-10 text-center text-[var(--muted)]">아직 받은 명세서가 없습니다</p>}
            {d.slips.map((x) => (
              <button key={x.id} type="button" disabled={busy} onClick={() => openSlip(x.id)} className="flex h-[56px] w-full items-center gap-2.5 border-b border-[var(--line)] px-1.5 text-left">
                <b className="w-20 text-base">{x.ym}</b>
                <span className="flex-1 text-sm text-[var(--muted)]">
                  {x.payDate} 지급 · 실지급 {x.net.toLocaleString("ko-KR")}원
                </span>
                {!x.seen && <span className="rounded-full px-2 text-xs font-bold" style={{ background: "var(--accent)", color: "var(--accent-fg)" }}>새</span>}
                <span className="text-[var(--muted)]">›</span>
              </button>
            ))}
          </>
        )}

        {view === "slip" && slip && (
          <div className="rounded-lg border border-[var(--line)] bg-[var(--surface)] p-2 text-[13px]">
            <SlipSheet {...slip} />
          </div>
        )}

        {view === "pin" && <PinForm has={d.hasPin} busy={busy} onSend={(v) => send(() => minePinAction(v), "home")} />}
      </div>
    </div>
  );
}

function Row({ icon, badge, onClick, disabled, children }: { icon: React.ReactNode; badge?: number; onClick: () => void; disabled?: boolean; children: React.ReactNode }) {
  return (
    <button type="button" onClick={onClick} disabled={disabled} className="flex h-[52px] w-full items-center gap-2.5 border-b border-[var(--line)] px-1.5 text-left text-base disabled:opacity-60">
      <span className="grid w-6 place-items-center">{icon}</span>
      <span className="flex-1">{children}</span>
      {!!badge && <span className="grid h-5 min-w-5 place-items-center rounded-full px-1.5 text-xs font-bold" style={{ background: "var(--accent)", color: "var(--accent-fg)" }}>{badge}</span>}
      <span className="text-[var(--muted)]">›</span>
    </button>
  );
}

/** 출근 전 = 출근, 근무 중 = 퇴근. 업무일지를 아직 안 닫았으면 퇴근을 누를 때 이 창에서 마감까지(PC 업무일지로 안 넘어감) */
export function PunchButtons({ punch, onJournal }: { punch: Punch; onJournal: () => void }) {
  const b = "h-10 rounded-xl px-[18px] text-[15px] font-bold";
  if (!punch.punched)
    return (
      <form action={punchInAction}>
        <input type="hidden" name="back" value="/work/mine" />
        <button className={`${b} bg-[var(--accent)] text-[var(--accent-fg)]`}>출근</button>
      </form>
    );
  if (!punch.open) return null;
  if (punch.out === "journal")
    return (
      <button type="button" onClick={onJournal} className={`${b} border border-[var(--line-strong)] bg-[var(--surface)]`}>
        퇴근
      </button>
    );
  return (
    <form action={punch.out === "close" ? punchCloseAction : punchOutAction}>
      <input type="hidden" name="back" value="/work/mine" />
      <button className={`${b} border border-[var(--line-strong)] bg-[var(--surface)]`} title={punch.out === "close" ? "다친 일·아차사고 없음으로 업무일지를 마감하고 퇴근" : undefined}>
        퇴근
      </button>
    </form>
  );
}

function OutForm({ journal, busy, onSend }: { journal: MineData["journal"]; busy: boolean; onSend: (v: { notes: string; tomorrow: string; safe: boolean; safetyNote: string }) => void }) {
  const [safe, setSafe] = useState("");
  return (
    <form className="space-y-3" onChange={(e) => setSafe(String(new FormData(e.currentTarget).get("safety") ?? ""))} onSubmit={(e) => {
      const g = grab(e);
      onSend({ notes: g("notes"), tomorrow: g("tomorrow"), safe: g("safety") === "yes", safetyNote: g("safetyNote") });
    }}>
      <p className="text-sm text-[var(--muted)]">오늘 누른 작업 칸은 업무일지에 저절로 들어갑니다. 더 적을 것만 적고 마감하세요.</p>
      <TextAreaField help="journal.notes" name="notes" defaultValue={journal.notes} rows={3} />
      <TextAreaField help="journal.tomorrow" name="tomorrow" defaultValue={journal.tomorrow} rows={2} />
      <RadioRow help="journal.safety" name="safety" required options={[{ value: "yes", label: "없음", tone: "ok" }, { value: "no", label: "있음", tone: "danger" }]} />
      {safe === "no" && <TextAreaField help="journal.safetyNote" name="safetyNote" required rows={3} />}
      <button disabled={busy} className={full}>
        업무일지 마감하고 퇴근
      </button>
    </form>
  );
}

function TaskCard({ t, today, busy, onSend }: { t: MineData["tasks"][number]; today: string; busy: boolean; onSend: (v: { result: string; report: string }) => void }) {
  const late = t.due < today;
  return (
    <section className="mb-3 rounded-xl border border-[var(--line)] bg-[var(--surface)] p-3">
      <div className="mb-1 flex items-baseline gap-2">
        {t.urgent && <b className="text-xs" style={{ color: "var(--danger)" }}>급함</b>}
        <b className="flex-1 text-[16px]">{t.title}</b>
      </div>
      <p className="text-xs" style={{ color: late ? "var(--danger)" : "var(--muted)" }}>
        {t.from} · 기한 {t.due}
        {late ? " · 지남" : ""}
      </p>
      {t.body && <p className="mt-1.5 whitespace-pre-wrap text-sm">{t.body}</p>}
      {t.returnNote && <p className="mt-1.5 rounded-lg px-2 py-1 text-sm" style={{ background: "var(--warn-soft)" }}>보완 요청: {t.returnNote}</p>}
      {t.needPhoto && <p className="mt-1.5 text-xs" style={{ color: "var(--warn)" }}>사진이 필요한 지시입니다(완료 보고 전에 사진을 올려야 함)</p>}
      <div className="mt-2">
        <PhotoStrip fields={{ task: t.id, ins: "" }} upload={uploadTaskPhotoAction} remove={removeTaskPhotoAction} photos={t.photos} editable label="보고" />
      </div>
      <form className="mt-2 space-y-2" onSubmit={(e) => {
        const g = grab(e);
        onSend({ result: g("result"), report: g("report") });
      }}>
        <RadioRow help="task.result" name="result" required options={[{ value: "done", label: "완료", tone: "ok" }, { value: "notdone", label: "못함", tone: "warn" }]} />
        <TextAreaField help="task.report" name="report" required rows={2} />
        <button disabled={busy} className={full}>
          결과보고 올리기
        </button>
      </form>
    </section>
  );
}

function LeaveForm({ kinds, today, busy, onSend }: { kinds: MineData["leaveKinds"]; today: string; busy: boolean; onSend: (v: { leaveKind: string; fromDate: string; toDate: string; fromTime: string; toTime: string; reason: string }) => void }) {
  const [k, setK] = useState("");
  const kind = kinds.find((x) => x.key === k);
  return (
    <form className="space-y-3" onChange={(e) => setK(String(new FormData(e.currentTarget).get("leaveKind") ?? ""))} onSubmit={(e) => {
      const g = grab(e);
      onSend({ leaveKind: g("leaveKind"), fromDate: g("fromDate"), toDate: kind?.unit === "day" ? g("toDate") : g("fromDate"), fromTime: g("fromTime"), toTime: g("toTime"), reason: g("reason") });
    }}>
      <RadioRow help="leave.kind" name="leaveKind" required options={kinds.map((x) => ({ value: x.key, label: x.label }))} />
      {kind && <p className="text-xs text-[var(--muted)]">{kind.hint}</p>}
      <DateField help={kind?.unit === "day" ? "leave.fromDate" : "leave.date"} name="fromDate" required defaultValue={today} quick={["today", "tomorrow"]} />
      {kind?.unit === "day" && <DateField help="leave.toDate" name="toDate" required defaultValue={today} quick={[]} />}
      {kind?.unit === "time" && (
        <div className="grid grid-cols-2 gap-2">
          <TextField help="leave.fromTime" name="fromTime" type="time" required />
          <TextField help="leave.toTime" name="toTime" type="time" required />
        </div>
      )}
      <TextAreaField help="leave.reason" name="reason" rows={2} />
      <button disabled={busy || !kind} className={full}>
        신청 올리기
      </button>
    </form>
  );
}

function PwForm({ busy, onSend }: { busy: boolean; onSend: (v: { current: string; next: string; next2: string }) => void }) {
  return (
    <form className="space-y-3" onSubmit={(e) => {
      const g = grab(e);
      onSend({ current: g("current"), next: g("next"), next2: g("next2") });
    }}>
      <PasswordField help="account.current" name="current" required autoComplete="current-password" />
      <PasswordField help="account.next" name="next" required rules autoComplete="new-password" />
      <PasswordField help="account.next2" name="next2" required matchName="next" autoComplete="new-password" />
      <button disabled={busy} className={full}>
        바꾸기
      </button>
    </form>
  );
}

function PinForm({ has, busy, onSend }: { has: boolean; busy: boolean; onSend: (v: { password: string; pin: string }) => void }) {
  return (
    <form className="space-y-3" onSubmit={(e) => {
      const g = grab(e);
      onSend({ password: g("password"), pin: g("pin") });
    }}>
      <p className="text-sm text-[var(--muted)]">숫자 4~6자리. 잠금 화면을 풀 때와 작업장 태블릿에서 이름을 고른 뒤 씁니다.{has ? " 비워서 보내면 PIN 을 지웁니다." : ""}</p>
      <PasswordField help="lock.password" name="password" required autoComplete="current-password" />
      <TextField help="lock.pin" name="pin" type="password" inputMode="numeric" autoComplete="off" maxLength={6} required={!has} />
      <button disabled={busy} className={full}>
        {has ? "PIN 바꾸기" : "PIN 정하기"}
      </button>
    </form>
  );
}

function RscForm({ login, has, busy, onSend }: { login: string; has: boolean; busy: boolean; onSend: (v: { login: string; password: string }) => void }) {
  return (
    <form className="space-y-3" onSubmit={(e) => {
      const g = grab(e);
      onSend({ login: g("rscLogin"), password: g("rscPassword") });
    }}>
      <p className="text-sm text-[var(--muted)]">테크베이 차 칸을 여기서 누르면 이 계정으로 관제에 보냅니다. 관제에 로그인해 맞을 때만 저장합니다.{has ? " 비밀번호를 비우면 예전 것으로 다시 확인합니다." : ""}</p>
      <TextField help="account.rscLogin" name="rscLogin" required defaultValue={login} autoComplete="off" />
      <PasswordField help="account.rscPassword" name="rscPassword" required={!has} autoComplete="off" />
      <button disabled={busy} className={full}>
        확인하고 저장
      </button>
    </form>
  );
}
