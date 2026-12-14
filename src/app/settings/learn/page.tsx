import { getDb } from "@/db/runtime";
import { can } from "@/modules/auth/permissions";
import { type Entry, entryState, LEARN_COLS, LEARN_KINDS, LEARN_LABEL, type LearnCfg, type LearnKind, type Replay, STATE_LABEL } from "@/modules/learn/classify-learn";
import Link from "@/app/_link";
import { type EstTpl, loadLearn } from "@/modules/learn/classify-learn-store";
import { categoryOptions } from "@/modules/repair/line-recategorize";
import { listWorkplaces } from "@/modules/platform/branch";
import { seoulDateTime } from "@/modules/platform/time";
import { AssistForm } from "../../_assist";
import { CheckGroup, MiniSelect, NumberField } from "../../_input";
import { requireUser } from "../../_lib/session";
import { SubmitButton } from "../../_submit";
import { Badge, Card, ErrorBox, Notice, PageTitle, Panels } from "../../_ui";
import { learnNowAction, learnOverrideAction, saveLearnAction } from "./actions";

const pct = (a: number, b: number) => (b ? `${Math.round((a * 100) / b)}%` : "-");
const TONE = { on: "ok", low: "neutral", off: "neutral", fixed: "accent" } as const;

function ReplayRow({ kind, r }: { kind: LearnKind; r?: Replay }) {
  if (!r || !r.total)
    return (
      <tr>
        <td className="py-1.5 pr-3 whitespace-nowrap">{LEARN_LABEL[kind]}</td>
        <td className="py-1.5 pr-3 text-[var(--muted)]" colSpan={3}>
          아직 기록 없음
        </td>
      </tr>
    );
  return (
    <tr>
      <td className="py-1.5 pr-3 whitespace-nowrap">{LEARN_LABEL[kind]}</td>
      <td className="py-1.5 pr-3 text-right whitespace-nowrap tabular-nums">{kind === "est" ? `요청 ${r.total}건` : kind === "place" ? `${r.total}번` : `${r.total}줄`}</td>
      <td className="py-1.5 pr-3 whitespace-nowrap tabular-nums">
        {kind === "est" || kind === "place" ? (
          <span className="text-[var(--muted)]">규칙 없음</span>
        ) : (
          <>
            {pct(r.rule, r.total)} → <b>{pct(r.withLearn, r.total)}</b>
          </>
        )}
      </td>
      <td className="py-1.5 whitespace-nowrap tabular-nums">
        {r.suggested ? (
          <>
            {r.right}/{r.suggested} <span className="text-[var(--muted)]">({pct(r.right, r.suggested)})</span>
          </>
        ) : (
          <span className="text-[var(--muted)]">추천 없음</span>
        )}
      </td>
    </tr>
  );
}

// 글자 단추 대신 아이콘(대표 선호·공간 낭비 싫어함), 마우스를 올리면 리본으로 뜻을 보인다
const ICON = "inline-flex size-8 items-center justify-center rounded-md text-base leading-none hover:bg-[var(--accent-soft)]";

function OvIcon({ kind, k, op, icon, tip, className = "" }: { kind: LearnKind; k: string; op: "off" | "on" | "fix"; icon: string; tip: string; className?: string }) {
  return (
    <form action={learnOverrideAction} className="inline-flex">
      <input type="hidden" name="kind" value={kind} />
      <input type="hidden" name="key" value={k} />
      <input type="hidden" name="op" value={op} />
      <button type="submit" aria-label={tip} data-tip={tip} className={`${ICON} ${className}`}>
        {icon}
      </button>
    </form>
  );
}

function KindTable({ kind, cfg, canEdit, wpOpts }: { kind: LearnKind; cfg: LearnCfg; canEdit: boolean; wpOpts: { value: string; label: string }[] }) {
  // 고정·끔만 남은 줄(다시 배워 사라진 줄)도 보인다
  const rows: Entry[] = [...cfg.learned[kind]];
  for (const [ok, o] of Object.entries(cfg.ov)) {
    if (!ok.startsWith(`${kind}:`)) continue;
    const key = ok.slice(kind.length + 1);
    if (!rows.some((e) => e.key === key)) rows.push({ key, keyLabel: o.keyLabel ?? key, ans: o.fix ?? "", label: o.label ?? "", n: 0, hit: 0, at: "" });
  }
  // ② 는 같은 요청 문장끼리 붙여 두고 문장은 첫 줄에만 쓴다
  if (kind === "est") rows.sort((a, b) => a.keyLabel.localeCompare(b.keyLabel, "ko"));
  const opts = kind === "cat" ? categoryOptions(false) : kind === "place" ? wpOpts : null;
  return (
    <Card title={`배운 것 · ${LEARN_LABEL[kind]}`} help={{ kind: "panel", id: "set.learnList" }} wide={kind === "req"} actions={<Badge tone={cfg.on[kind] ? "ok" : "neutral"}>{cfg.on[kind] ? "켜짐" : "꺼짐"}</Badge>}>
      <div id={`learn-${kind}`} className="scroll-mt-20" />
      {!rows.length ? (
        <p className="text-sm text-[var(--muted)]">아직 배운 것이 없습니다. 그 전에는 지금 규칙대로 합니다.</p>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-[var(--line)] text-left text-xs text-[var(--muted)]">
                <th className="py-1.5 pr-3 font-medium">{LEARN_COLS[kind].key}</th>
                <th className="py-1.5 pr-3 font-medium">{LEARN_COLS[kind].ans}</th>
                <th className="py-1.5 pr-3 text-right font-medium">횟수</th>
                <th className="py-1.5 pr-3 font-medium">상태</th>
                {canEdit && <th className="py-1.5" />}
              </tr>
            </thead>
            <tbody>
              {rows.map((e, i) => {
                const st = entryState(cfg, kind, e);
                const o = cfg.ov[`${kind}:${e.key}`];
                const shown = o?.fix && o.fix !== e.ans ? (o.label ?? o.fix) : e.label;
                const sameKey = kind === "est" && i > 0 && rows[i - 1].keyLabel === e.keyLabel;
                const t = kind === "est" ? ((o?.payload ?? e.payload) as EstTpl | undefined) : undefined;
                return (
                  <tr key={e.key} className={st.state === "off" ? "text-[var(--muted)]" : ""}>
                    <td className="py-1.5 pr-3">{sameKey ? <span className="text-[var(--muted)]">〃</span> : e.keyLabel}</td>
                    <td className={`py-1.5 pr-3 ${opts ? "whitespace-nowrap" : ""}`}>
                      {shown}
                      {o?.fix && o.fix !== e.ans && e.label && <span className="ml-1 text-xs text-[var(--muted)]">(배운 답: {e.label})</span>}
                    </td>
                    <td className="py-1.5 pr-3 text-right text-[13px] whitespace-nowrap tabular-nums text-[var(--muted)]" data-tip={e.n ? `${e.n}번 중 ${e.hit}번 같은 답` : undefined}>
                      {e.n ? `${e.hit}/${e.n}번` : "-"}
                    </td>
                    <td className="py-1.5 pr-3 whitespace-nowrap">
                      <Badge tone={TONE[st.state]}>{STATE_LABEL[st.state]}</Badge>
                    </td>
                    {canEdit && (
                      <td className="py-0.5 text-right whitespace-nowrap">
                        <div className="inline-flex items-center justify-end gap-0.5">
                          {opts && (
                            <form action={learnOverrideAction} className="mr-1 inline-flex items-center gap-0.5">
                              <input type="hidden" name="kind" value={kind} />
                              <input type="hidden" name="key" value={e.key} />
                              <input type="hidden" name="op" value="fix" />
                              <MiniSelect help={kind === "cat" ? "learn.fixCat" : "learn.fixPlace"} name="answer" defaultValue="" placeholder="다른 답" options={opts} required />
                              <button type="submit" aria-label="그 답으로 고치기" data-tip="고른 답으로 고치기(고정)" className={`${ICON} text-[var(--accent)]`}>
                                ✓
                              </button>
                            </form>
                          )}
                          {t?.part && (
                            <Link
                              href={`/settings/estimate-rules/new?${new URLSearchParams({ paint: t.part, when: t.method ?? "", code: t.laborCode ?? "", name: t.name, cat: t.category, won: String(t.won ?? 0), back: "/settings/learn" })}`}
                              aria-label="규칙으로 만들기"
                              data-tip="규칙으로 만들기(후보로 띄우지 않고 견적 자동 규칙으로 바로 넣기)"
                              className={`${ICON} text-[var(--accent)]`}
                            >
                              ⚙
                            </Link>
                          )}
                          {st.state === "fixed" ? (
                            <OvIcon kind={kind} k={e.key} op="on" icon="📌" tip="고정 풀기(다시 배운 대로)" className="bg-[var(--accent-soft)]" />
                          ) : st.state !== "off" && e.ans ? (
                            <OvIcon kind={kind} k={e.key} op="fix" icon="📌" tip="고정(다시 배워도 이 답, 기준과 상관없이 씀)" className="opacity-35 grayscale hover:opacity-100 hover:grayscale-0" />
                          ) : (
                            <span className="inline-block size-8" />
                          )}
                          {st.state === "off" ? (
                            <OvIcon kind={kind} k={e.key} op="on" icon="○" tip="다시 켜기" className="text-[var(--muted)]" />
                          ) : st.state === "fixed" ? (
                            <span className="inline-block size-8" />
                          ) : (
                            <OvIcon kind={kind} k={e.key} op="off" icon="●" tip="끄기(이 줄은 추천하지 않음)" className="text-[var(--ok)]" />
                          )}
                        </div>
                      </td>
                    )}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </Card>
  );
}

/** 설정 › 배운 것(대표 결정 2026-12-07): 이름 규칙을 일일이 만들지 않고 직원이 고른 기록으로 배운 답을 보고·끄고·고정한다 */
export default async function LearnPage({ searchParams }: { searchParams: Promise<{ error?: string; notice?: string }> }) {
  const { error, notice } = await searchParams;
  const user = await requireUser();
  const canEdit = can(user, "settings.edit");
  const db = await getDb();
  const [cfg, wps] = await Promise.all([loadLearn(db), listWorkplaces(db, { activeOnly: true })]);
  const wpOpts = wps.map((w) => ({ value: w.id, label: w.name }));
  return (
    <>
      <PageTitle help="settings.learn" sub="직원이 고른 기록을 세어 같은 꼴에 같은 답이면 다음부터 추천합니다. 외부 AI 없이 앱 안에서 세고, 추천은 진행을 막지 않습니다.">
        배운 것(자동 분류)
      </PageTitle>
      <div className="space-y-2 empty:hidden">
        <ErrorBox message={error} />
        {notice && <Notice>{notice}</Notice>}
      </div>
      <Panels min="30rem">
        <Card
          title="배우기 설정"
          help={{ kind: "panel", id: "set.learn" }}
          actions={
            <span className="inline-flex items-center gap-1 text-[13px] text-[var(--muted)]">
              <span data-tip="매일 새벽 3시 15분에 저절로 다시 셉니다">{cfg.at ? `${seoulDateTime(new Date(cfg.at))} 배움` : "아직 안 배움"}</span>
              {canEdit && (
                <form action={learnNowAction} className="inline-flex">
                  <button type="submit" aria-label="지금 배우기" data-tip="지금 배우기(맞힌 비율도 다시 잼)" className={`${ICON} text-[var(--accent)]`}>
                    ↻
                  </button>
                </form>
              )}
            </span>
          }
        >
          {canEdit ? (
            <AssistForm id="learn-set" action={saveLearnAction} className="flex flex-wrap items-end gap-3">
              <CheckGroup help="learn.on" name="on" options={LEARN_KINDS.map((k) => ({ value: k, label: LEARN_LABEL[k] }))} defaultChecked={LEARN_KINDS.filter((k) => cfg.on[k])} />
              <NumberField help="learn.min" name="min" unit="번" min={1} max={50} defaultValue={cfg.min} />
              <NumberField help="learn.pct" name="pct" unit="%" min={50} max={100} defaultValue={cfg.pct} />
              <SubmitButton>저장</SubmitButton>
            </AssistForm>
          ) : (
            <p className="text-sm">
              켠 종류: {LEARN_KINDS.filter((k) => cfg.on[k]).map((k) => LEARN_LABEL[k]).join(", ") || "없음"} · 기준 {cfg.min}번 이상, 같은 답 {cfg.pct}% 이상
            </p>
          )}
        </Card>
        <Card title="지난 기록으로 맞힌 비율" help={{ kind: "panel", id: "set.learnReplay" }}>
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-[var(--line)] text-left text-xs text-[var(--muted)]">
                  <th className="py-1.5 pr-3 font-medium">종류</th>
                  <th className="py-1.5 pr-3 text-right font-medium">본 기록</th>
                  <th className="py-1.5 pr-3 font-medium">맞힌 비율(규칙만 → 더함)</th>
                  <th className="py-1.5 font-medium">배운 답 추천 맞음</th>
                </tr>
              </thead>
              <tbody>
                {LEARN_KINDS.map((k) => (
                  <ReplayRow key={k} kind={k} r={cfg.replay[k]} />
                ))}
              </tbody>
            </table>
          </div>
        </Card>
        {LEARN_KINDS.map((k) => (
          <KindTable key={k} kind={k} cfg={cfg} canEdit={canEdit} wpOpts={wpOpts} />
        ))}
      </Panels>
    </>
  );
}

