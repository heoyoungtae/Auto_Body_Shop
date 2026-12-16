// 설정 › 알림 기준(대표 2026-12-07 "분류도", "중요도도", '진행'): 알림 분류(가리키는 화면 주소·글 낱말)·종류별 기본 중요도,
// 급함·참고로 볼 낱말, 마지막 것만 남길 알림, 휴대폰 푸시 중요도. 아래 '내 최근 알림'에서 지금 기준으로 어떻게 나뉘는지 본다.
import { getDb } from "@/db/runtime";
import { can } from "@/modules/auth/permissions";
import type { FieldHelpKey } from "@/modules/help/fields";
import { classifyNotice, DEFAULT_NOTIFY_BASIS, ETC_KIND, KINDS_MAX, NOTICE_LEVELS, type NoticeLevel, type NotifyBasis } from "@/modules/platform/notify-basis";
import { isDefaultNotify, loadNotifyBasis } from "@/modules/platform/notify-basis-store";
import { listNotifications, noticesSince } from "@/modules/platform/notify";
import { seoulDate } from "@/modules/platform/time";
import { AssistForm } from "../../_assist";
import { HelpButton } from "../../_help-drawer";
import { NumberField, RadioRow, SelectField, TextAreaField } from "../../_input";
import { SubmitButton } from "../../_submit";
import { requireUser } from "../../_lib/session";
import { Card, ErrorBox, Notice, PageTitle } from "../../_ui";
import { resetNotifyAction, saveKindsAction, saveLevelsAction, saveTrimAction, saveWorkerAction } from "./actions";

const LEVEL_OPTS = (Object.keys(NOTICE_LEVELS) as NoticeLevel[]).map((v) => ({ value: v, label: NOTICE_LEVELS[v] }));
const LEVEL_TONE: Record<NoticeLevel, string> = { urgent: "text-[var(--danger)] font-bold", normal: "", info: "text-[var(--muted)]" };
/** '받은 알림 수'를 세는 날수 */
const COUNT_DAYS = 7;

/** 직원마다 오늘 수·지난 COUNT_DAYS일 합·분류별 수(지금 기준으로 나눔). 많이 받는 사람부터 */
function countBy(rows: { userId: string; name: string; title: string; link: string | null; at: Date }[], b: NotifyBasis) {
  const today = seoulDate(new Date());
  const map = new Map<string, { userId: string; name: string; today: number; total: number; by: Record<string, number> }>();
  const used = new Set<string>();
  for (const n of rows) {
    const c = classifyNotice(n, b);
    const p = map.get(n.userId) ?? { userId: n.userId, name: n.name, today: 0, total: 0, by: {} };
    p.total++;
    if (seoulDate(n.at) === today) p.today++;
    p.by[c.kind] = (p.by[c.kind] ?? 0) + 1;
    used.add(c.kind);
    map.set(n.userId, p);
  }
  const kinds = [...b.kinds, ETC_KIND].filter((k) => used.has(k.key)).map((k) => ({ key: k.key, label: k.label }));
  return { kinds, people: [...map.values()].sort((x, y) => y.total - x.total) };
}

const box = "h-9 w-full rounded-md border border-[var(--line-strong)] bg-[var(--surface)] px-2 text-sm";

export default async function NotifyBasisPage({ searchParams }: { searchParams: Promise<{ error?: string; notice?: string }> }) {
  const q = await searchParams;
  const user = await requireUser();
  const canEdit = can(user, "settings.edit");
  const db = await getDb();
  const [b, recent, week] = await Promise.all([loadNotifyBasis(db), listNotifications(db, user.id, 30), noticesSince(db, COUNT_DAYS)]);
  const counts = countBy(week, b);
  const rows = [...b.kinds.map((k) => ({ ...k, isNew: false })), ...(b.kinds.length < KINDS_MAX ? [{ key: "", label: "", paths: [], words: [], level: "normal" as NoticeLevel, isNew: true }] : [])];
  const head = (id: FieldHelpKey, label: string, cls = "") => (
    <th className={`py-1.5 pr-2 font-medium ${cls}`}>
      <span className="inline-flex items-center gap-1">
        {label}
        <HelpButton topic={{ kind: "field", id }} name={label} />
      </span>
    </th>
  );
  return (
    <>
      <PageTitle help="settings.notifyBasis" sub={`알림을 어떤 분류로 나누고, 무엇을 급함·참고로 볼지 정합니다. 기준을 바꾸면 이미 온 알림에도 바로 맞습니다.${canEdit ? "" : " 바꾸는 것은 대표가 합니다."}`}>
        알림 기준
      </PageTitle>
      <div className="mb-3 space-y-2">
        <ErrorBox message={q.error} />
        {q.notice && <Notice>{q.notice}</Notice>}
      </div>
      <div className="mb-4 space-y-4">
        <Card title="알림 줄이기" help={{ kind: "panel", id: "set.nbTrim" }}>
          {canEdit ? (
            <AssistForm id="nb-trim" action={saveTrimAction} className="space-y-2">
              <div className="fld-row">
                <RadioRow help="nb.onePerPerson" name="onePerPerson" required defaultValue={b.onePerPerson ? "on" : "off"} options={[{ value: "on", label: "한 번만", tone: "ok" }, { value: "off", label: "역할마다" }]} />
                <NumberField help="nb.sameMin" name="sameMin" required defaultValue={b.sameMin} unit="분" min={1} max={1440} />
                <RadioRow help="nb.skipSelf" name="skipSelf" required defaultValue={b.skipSelf ? "on" : "off"} options={[{ value: "on", label: "안 보냄", tone: "ok" }, { value: "off", label: "보냄" }]} />
                <RadioRow help="nb.quietRscOutsider" name="quietRscOutsider" required defaultValue={b.quietRscOutsider ? "on" : "off"} options={[{ value: "on", label: "알리지 않음", tone: "ok" }, { value: "off", label: "알림" }]} />
              </div>
              <div className="fld-half">
                <TextAreaField help="nb.offWords" name="offWords" rows={5} defaultValue={b.offWords.join("\n")} />
                <TextAreaField help="nb.onceWords" name="onceWords" rows={5} defaultValue={b.onceWords.join("\n")} />
              </div>
              <SubmitButton>저장</SubmitButton>
            </AssistForm>
          ) : (
            <dl className="space-y-1 text-sm">
              <div><dt className="inline font-semibold">한 사람에게: </dt><dd className="inline">{b.onePerPerson ? `한 번만(${b.sameMin}분)` : "역할마다"}</dd></div>
              <div><dt className="inline font-semibold">본인이 누른 일: </dt><dd className="inline">{b.skipSelf ? "안 보냄" : "보냄"}</dd></div>
              <div><dt className="inline font-semibold">만들지 않을 알림: </dt><dd className="inline">{b.offWords.join(", ") || "없음"}</dd></div>
              <div><dt className="inline font-semibold">처음 한 번만: </dt><dd className="inline">{b.onceWords.join(", ") || "없음"}</dd></div>
            </dl>
          )}
        </Card>
        <Card title={`받은 알림 수(지난 ${COUNT_DAYS}일)`} help={{ kind: "panel", id: "set.nbCount" }}>
          {counts.people.length === 0 ? (
            <p className="text-sm text-[var(--muted)]">지난 {COUNT_DAYS}일 동안 받은 알림이 없습니다.</p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead className="text-left text-xs text-[var(--muted)]">
                  <tr>
                    <th className="py-1.5 pr-2 font-medium whitespace-nowrap">직원</th>
                    <th className="py-1.5 pr-2 text-right font-medium whitespace-nowrap">오늘</th>
                    <th className="py-1.5 pr-2 text-right font-medium whitespace-nowrap">하루 평균</th>
                    {counts.kinds.map((k) => (
                      <th key={k.key} className="py-1.5 pr-2 text-right font-medium whitespace-nowrap">
                        {k.label}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {counts.people.map((r) => (
                    <tr key={r.userId}>
                      <td className="py-1 pr-2 whitespace-nowrap">{r.name}</td>
                      <td className="py-1 pr-2 text-right font-semibold tabular-nums">{r.today}</td>
                      <td className="py-1 pr-2 text-right tabular-nums">{Math.round(r.total / COUNT_DAYS)}</td>
                      {counts.kinds.map((k) => (
                        <td key={k.key} className="py-1 pr-2 text-right tabular-nums text-[var(--muted)]">
                          {r.by[k.key] || ""}
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Card>
      </div>
      <div className="mb-4">
        <Card title="분류" help={{ kind: "panel", id: "set.nbKinds" }}>
          <p className="mb-2 text-xs text-[var(--muted)]">알림이 가리키는 화면 주소로 위 분류부터 차례로 맞춰 보고, 가리키는 화면이 없으면 알림 글의 낱말로 나눕니다. 어디에도 안 맞으면 &lsquo;기타&rsquo;입니다. 이름을 비우면 그 분류를 뺍니다.</p>
          <AssistForm id="nb-kinds" action={saveKindsAction} className="space-y-2">
            <div className="overflow-x-auto">
              <table className="w-full min-w-[40rem] text-sm">
                <thead className="text-left text-xs text-[var(--muted)]">
                  <tr>
                    {head("nb.kindLabel", "이름", "w-28")}
                    {head("nb.kindPaths", "화면 주소")}
                    {head("nb.kindWords", "글 낱말")}
                    {head("nb.kindLevel", "기본 중요도", "w-28 whitespace-nowrap")}
                  </tr>
                </thead>
                <tbody>
                  {rows.map((k, i) => (
                    <tr key={k.key || "new"} className="align-top">
                      <td className="py-1 pr-2">
                        <input type="hidden" name={`k${i}_key`} value={k.key} />
                        <input data-assist="grid" aria-label={`${i + 1}번째 분류 이름`} name={`k${i}_label`} defaultValue={k.label} maxLength={12} placeholder={k.isNew ? "새 분류" : ""} disabled={!canEdit} className={box} />
                      </td>
                      <td className="py-1 pr-2">
                        <input data-assist="grid" aria-label={`${i + 1}번째 분류 화면 주소`} name={`k${i}_paths`} defaultValue={k.paths.join(" ")} placeholder={k.isNew ? "/stock /purchases" : ""} disabled={!canEdit} className={box} />
                      </td>
                      <td className="py-1 pr-2">
                        <input data-assist="grid" aria-label={`${i + 1}번째 분류 글 낱말`} name={`k${i}_words`} defaultValue={k.words.join(", ")} placeholder={k.isNew ? "발주, 재고" : ""} disabled={!canEdit} className={box} />
                      </td>
                      <td className="py-1">
                        <select data-assist="grid" aria-label={`${i + 1}번째 분류 기본 중요도`} name={`k${i}_level`} defaultValue={k.level} disabled={!canEdit} className={box}>
                          {LEVEL_OPTS.map((o) => (
                            <option key={o.value} value={o.value}>
                              {o.label}
                            </option>
                          ))}
                        </select>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {canEdit && <SubmitButton>분류 저장</SubmitButton>}
          </AssistForm>
        </Card>
      </div>
      <div className="grid items-start gap-4 xl:grid-cols-2">
        <Card title="중요도·마지막 것만·휴대폰 푸시" help={{ kind: "panel", id: "set.nbLevels" }}>
          <p className="mb-2 text-xs text-[var(--muted)]">한 줄에 하나(쉼표도 됨). * 는 아무 글자입니다(예: 새 버전*있음). 급함 낱말을 먼저 보고, 다음 참고 낱말, 둘 다 없으면 분류의 기본 중요도입니다. 참고는 흐리게 보이고 종 숫자에서 빠집니다.</p>
          {canEdit ? (
            <AssistForm id="nb-levels" action={saveLevelsAction} className="space-y-2">
              <div className="fld-half">
                <TextAreaField help="nb.urgentWords" name="urgent" rows={4} defaultValue={b.urgentWords.join("\n")} />
                <TextAreaField help="nb.infoWords" name="info" rows={4} defaultValue={b.infoWords.join("\n")} />
              </div>
              <TextAreaField help="nb.latestOnly" name="latest" rows={2} defaultValue={b.latestOnly.join("\n")} />
              <SelectField help="nb.push" name="push" required defaultValue={b.push} options={[{ value: "info", label: "모두(참고까지)" }, { value: "normal", label: "보통 이상(참고 빼고)" }, { value: "urgent", label: "급함만" }]} />
              <SubmitButton>저장</SubmitButton>
            </AssistForm>
          ) : (
            <dl className="space-y-1 text-sm">
              <div><dt className="inline font-semibold">급함: </dt><dd className="inline">{b.urgentWords.join(", ") || "없음"}</dd></div>
              <div><dt className="inline font-semibold">참고: </dt><dd className="inline">{b.infoWords.join(", ") || "없음"}</dd></div>
              <div><dt className="inline font-semibold">마지막 것만: </dt><dd className="inline">{b.latestOnly.join(", ") || "없음"}</dd></div>
              <div><dt className="inline font-semibold">휴대폰 푸시: </dt><dd className="inline">{NOTICE_LEVELS[b.push]} 이상</dd></div>
            </dl>
          )}
          {canEdit && !isDefaultNotify(b) && (
            <form action={resetNotifyAction} className="mt-2">
              <SubmitButton variant="secondary">알림 기준을 처음 값으로</SubmitButton>
            </form>
          )}
        </Card>
        <Card title="작업자에게 보낼 알림" help={{ kind: "panel", id: "set.nbWorker" }}>
          <p className="mb-2 text-xs text-[var(--muted)]">작업자(역할이 기술자 하나뿐인 사람)에게는 아래 낱말이 든 알림만 보냅니다. 작업자가 할 일은 휴대폰 내 작업 화면에 보이므로, 모두에게 가는 알림(손상 진단 대기, 새 작업 칸 골라 잡기, 새 공용 일정 등)은 보내지 않습니다.</p>
          {canEdit ? (
            <AssistForm id="nb-worker" action={saveWorkerAction} className="space-y-2">
              <RadioRow help="nb.workerOnly" name="workerOnly" required defaultValue={b.workerOnly ? "on" : "off"} options={[{ value: "on", label: "꼭 필요한 것만", tone: "ok" }, { value: "off", label: "모두 보냄" }]} />
              <TextAreaField help="nb.workerWords" name="workerWords" rows={6} defaultValue={b.workerWords.join("\n")} />
              <SubmitButton>저장</SubmitButton>
            </AssistForm>
          ) : (
            <p className="text-sm">{b.workerOnly ? `꼭 필요한 것만: ${b.workerWords.join(", ")}` : "모두 보냄"}</p>
          )}
        </Card>
        <Card title="내 최근 알림이 나뉘는 모양" help={{ kind: "panel", id: "set.nbPreview" }}>
          {recent.length === 0 ? (
            <p className="text-sm text-[var(--muted)]">아직 알림이 없습니다.</p>
          ) : (
            <ul className="divide-y divide-[var(--line)] text-sm">
              {recent.map((n) => {
                const c = classifyNotice(n, b);
                return (
                  <li key={n.id} className="flex gap-2 py-1">
                    <span className={`w-10 shrink-0 text-xs leading-5 ${LEVEL_TONE[c.level]}`}>{NOTICE_LEVELS[c.level]}</span>
                    <span className="w-24 shrink-0 text-xs leading-5 text-[var(--muted)]">{c.kindLabel}</span>
                    <span className="min-w-0 flex-1 truncate" title={n.title}>
                      {n.title}
                    </span>
                  </li>
                );
              })}
            </ul>
          )}
          <p className="mt-2 text-xs text-[var(--muted)]">처음 값 분류: {DEFAULT_NOTIFY_BASIS.kinds.map((k) => k.label).join(" · ")} · 기타</p>
        </Card>
      </div>
    </>
  );
}
