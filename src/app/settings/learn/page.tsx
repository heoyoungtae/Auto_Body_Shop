import { getDb } from "@/db/runtime";
import { can } from "@/modules/auth/permissions";
import { type Entry, entryState, LEARN_COLS, LEARN_KINDS, LEARN_LABEL, type LearnCfg, type LearnKind, type Replay, STATE_LABEL } from "@/modules/learn/classify-learn";
import Link from "next/link";
import { type EstTpl, loadLearn } from "@/modules/learn/classify-learn-store";
import { categoryOptions } from "@/modules/repair/line-recategorize";
import { listWorkplaces } from "@/modules/platform/branch";
import { seoulDateTime } from "@/modules/platform/time";
import { AssistForm } from "../../_assist";
import { CheckGroup, MiniSelect, NumberField } from "../../_input";
import { requireUser } from "../../_lib/session";
import { SubmitButton } from "../../_submit";
import { Badge, Card, ErrorBox, Notice, PageTitle } from "../../_ui";
import { learnNowAction, learnOverrideAction, saveLearnAction } from "./actions";

const pct = (a: number, b: number) => (b ? `${Math.round((a * 100) / b)}%` : "-");
const TONE = { on: "ok", low: "neutral", off: "neutral", fixed: "accent" } as const;

function ReplayRow({ kind, r }: { kind: LearnKind; r?: Replay }) {
  if (!r || !r.total)
    return (
      <tr className="border-b border-[var(--line)] last:border-0">
        <td className="py-1 pr-3">{LEARN_LABEL[kind]}</td>
        <td className="py-1 pr-3 text-[var(--muted)]" colSpan={3}>
          아직 기록 없음
        </td>
      </tr>
    );
  return (
    <tr className="border-b border-[var(--line)] last:border-0">
      <td className="py-1 pr-3 whitespace-nowrap">{LEARN_LABEL[kind]}</td>
      <td className="py-1 pr-3 whitespace-nowrap">{kind === "est" ? `요청 ${r.total}건` : kind === "place" ? `자리 바꾸기 ${r.total}번` : `${r.total}줄`}</td>
      <td className="py-1 pr-3 whitespace-nowrap">
        {kind === "est" || kind === "place" ? (
          <span className="text-[var(--muted)]">규칙 없음</span>
        ) : (
          <>
            규칙만 {r.rule} ({pct(r.rule, r.total)}) → 배운 것 더함 <b>{r.withLearn}</b> ({pct(r.withLearn, r.total)})
          </>
        )}
      </td>
      <td className="py-1 pr-3 whitespace-nowrap">
        {kind === "est" ? `추천 ${r.suggested}줄 중 실제로 넣음 ${r.right}줄 (${pct(r.right, r.suggested)})` : `배운 답 추천 ${r.suggested}번 중 맞음 ${r.right}번 (${pct(r.right, r.suggested)})`}
      </td>
    </tr>
  );
}

function OvButton({ kind, k, op, label, variant = "secondary" }: { kind: LearnKind; k: string; op: "off" | "on" | "fix"; label: string; variant?: "secondary" | "primary" }) {
  return (
    <form action={learnOverrideAction} className="inline">
      <input type="hidden" name="kind" value={kind} />
      <input type="hidden" name="key" value={k} />
      <input type="hidden" name="op" value={op} />
      <SubmitButton variant={variant}>{label}</SubmitButton>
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
  const opts = kind === "cat" ? categoryOptions(false) : kind === "place" ? wpOpts : null;
  return (
    <Card title={`배운 것 · ${LEARN_LABEL[kind]}`} help={{ kind: "panel", id: "set.learnList" }} actions={<Badge tone={cfg.on[kind] ? "ok" : "neutral"}>{cfg.on[kind] ? "켜짐" : "꺼짐"}</Badge>}>
      <div id={`learn-${kind}`} className="scroll-mt-20" />
      {!rows.length ? (
        <p className="text-sm text-[var(--muted)]">아직 배운 것이 없습니다. 직원이 고른 기록이 쌓이고 다시 배우면 나옵니다. 그 전에는 지금 규칙대로 합니다.</p>
      ) : (
        <div className="overflow-x-auto">
          <table className="text-sm">
            <thead>
              <tr className="border-b border-[var(--line)] text-left text-xs text-[var(--muted)]">
                <th className="py-1.5 pr-3 font-medium">{LEARN_COLS[kind].key}</th>
                <th className="py-1.5 pr-3 font-medium">{LEARN_COLS[kind].ans}</th>
                <th className="py-1.5 pr-3 font-medium">횟수</th>
                <th className="py-1.5 pr-3 font-medium">상태</th>
                {canEdit && <th className="py-1.5 pr-2 font-medium">고치기</th>}
              </tr>
            </thead>
            <tbody>
              {rows.map((e) => {
                const st = entryState(cfg, kind, e);
                const o = cfg.ov[`${kind}:${e.key}`];
                const shown = o?.fix && o.fix !== e.ans ? (o.label ?? o.fix) : e.label;
                return (
                  <tr key={e.key} className="border-b border-[var(--line)] align-top last:border-0">
                    <td className="max-w-[22rem] py-1 pr-3">{e.keyLabel}</td>
                    <td className="max-w-[22rem] py-1 pr-3">
                      {shown}
                      {o?.fix && o.fix !== e.ans && e.label && <span className="block text-xs text-[var(--muted)]">배운 답: {e.label}</span>}
                    </td>
                    <td className="py-1 pr-3 whitespace-nowrap text-xs text-[var(--muted)]">{e.n ? `${e.n}번 중 ${e.hit}번` : "-"}</td>
                    <td className="py-1 pr-3 whitespace-nowrap">
                      <Badge tone={TONE[st.state]}>{STATE_LABEL[st.state]}</Badge>
                    </td>
                    {canEdit && (
                      <td className="py-1 pr-2">
                        <div className="flex flex-wrap items-center gap-1.5">
                          {st.state === "off" || st.state === "fixed" ? <OvButton kind={kind} k={e.key} op="on" label={st.state === "off" ? "다시 켜기" : "고정 풀기"} /> : <OvButton kind={kind} k={e.key} op="off" label="끄기" />}
                          {st.state !== "fixed" && st.state !== "off" && e.ans && <OvButton kind={kind} k={e.key} op="fix" label="고정" />}
                          {kind === "est" && (() => {
                            const t = (o?.payload ?? e.payload) as EstTpl | undefined;
                            if (!t?.part) return null;
                            const q = new URLSearchParams({ paint: t.part, when: t.method ?? "", code: t.laborCode ?? "", name: t.name, cat: t.category, won: String(t.won ?? 0), back: "/settings/learn" });
                            return (
                              <Link href={`/settings/estimate-rules/new?${q}`} className="text-xs text-[var(--accent)] hover:underline" data-tip="후보로 띄우지 말고 견적 자동 규칙으로 바로 넣기">
                                규칙으로 만들기
                              </Link>
                            );
                          })()}
                          {opts && (
                            <form action={learnOverrideAction} className="inline-flex items-center gap-1">
                              <input type="hidden" name="kind" value={kind} />
                              <input type="hidden" name="key" value={e.key} />
                              <input type="hidden" name="op" value="fix" />
                              <MiniSelect help={kind === "cat" ? "learn.fixCat" : "learn.fixPlace"} name="answer" defaultValue="" placeholder="다른 답" options={opts} />
                              <SubmitButton variant="secondary">고치기</SubmitButton>
                            </form>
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
      <div className="mb-3 space-y-2">
        <ErrorBox message={error} />
        {notice && <Notice>{notice}</Notice>}
      </div>
      <div className="space-y-4">
        <Card title="배우기 설정" help={{ kind: "panel", id: "set.learn" }}>
          <p className="mb-2 text-sm text-[var(--muted)]">
            마지막으로 배운 때: {cfg.at ? seoulDateTime(new Date(cfg.at)) : "아직 안 함"} · 매일 새벽 3시 15분에 저절로 다시 셉니다. 앞서는 차례: 설정에서 고정한 것 → 배운 것 → 기본 규칙.
          </p>
          {canEdit ? (
            <div className="space-y-3">
              <AssistForm id="learn-set" action={saveLearnAction} className="space-y-3">
                <CheckGroup help="learn.on" name="on" options={LEARN_KINDS.map((k) => ({ value: k, label: LEARN_LABEL[k] }))} defaultChecked={LEARN_KINDS.filter((k) => cfg.on[k])} />
                <div className="grid gap-3 sm:grid-cols-2">
                  <NumberField help="learn.min" name="min" unit="번" min={1} max={50} defaultValue={cfg.min} />
                  <NumberField help="learn.pct" name="pct" unit="%" min={50} max={100} defaultValue={cfg.pct} />
                </div>
                <SubmitButton>저장</SubmitButton>
              </AssistForm>
              <form action={learnNowAction}>
                <SubmitButton variant="secondary">지금 배우기</SubmitButton>
              </form>
            </div>
          ) : (
            <p className="text-sm">
              켠 종류: {LEARN_KINDS.filter((k) => cfg.on[k]).map((k) => LEARN_LABEL[k]).join(", ") || "없음"} · 기준 {cfg.min}번 이상, 같은 답 {cfg.pct}% 이상
            </p>
          )}
        </Card>
        <Card title="지난 기록으로 맞힌 비율" help={{ kind: "panel", id: "set.learnReplay" }}>
          <div className="overflow-x-auto">
            <table className="text-sm">
              <thead>
                <tr className="border-b border-[var(--line)] text-left text-xs text-[var(--muted)]">
                  <th className="py-1.5 pr-3 font-medium">종류</th>
                  <th className="py-1.5 pr-3 font-medium">본 기록</th>
                  <th className="py-1.5 pr-3 font-medium">맞힌 수</th>
                  <th className="py-1.5 pr-3 font-medium">배운 답 추천</th>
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
      </div>
    </>
  );
}

