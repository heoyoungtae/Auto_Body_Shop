// 설정 › 테크베이(대표 결정 2026-12-03): 테크베이 관련 설정을 한 화면에 모은다.
// 연결(로그인)·상품화 접수 감시·기억한 말·TV 현황판 링크. 업체 단가표는 그대로 두고 바로가기만(대표 2026-12-03)
import Link from "@/app/_link";
import { ROLE_LABEL } from "@/modules/auth/roles";
import type {
  techbayMissedInfo,
  techbayStatus,
  techbayWatchInfo,
} from "@/modules/partner/service";
import { WATCH_ROLES, watchAllDay } from "@/modules/partner/service";
import type { tvLinkView } from "@/modules/dashboard/tv";
import { seoulDateTime } from "@/modules/platform/time";
import { AssistForm } from "../../_assist";
import { CheckGroup, NumberField, RadioRow, SelectField, TextAreaField, TextField } from "../../_input";
import { SubmitButton } from "../../_submit";
import { KeepWordsAsk } from "./_keep-words";
import { Badge, buttonClass, Card, fmtTime } from "../../_ui";
import { CopyButton } from "../../money/bank/copy-button";
import { techbayAction } from "../../portal-orders/actions";
import { removeTbWordAction } from "../body-parts/actions";
import { tvLinkAction } from "../tv/actions";
import type { RuleGroup } from "@/modules/partner/techbay-rules";
import { josa } from "@/modules/platform/josa";
import { SUB_HOME_CHOICES } from "@/modules/partner/techbay-rule-set";
import { addSmallPartAction, healthAction, ruleRowAction, rulesResetAction, ruleTryAction, techbayCarInfoAction, techbayColorAction, techbayLinkAction } from "./actions";

type St = Awaited<ReturnType<typeof techbayStatus>>;
type Watch = Awaited<ReturnType<typeof techbayWatchInfo>>;
type Missed = Awaited<ReturnType<typeof techbayMissedInfo>>;

export function ConnectCard({ st, back }: { st: St; back: string }) {
  return (
    <Card title="테크베이 연결" help={{ kind: "panel", id: "portal.connect" }}>
      <div className="space-y-3 text-sm">
        <p className="flex flex-wrap items-center gap-2">
          <Badge tone={st.connected ? "ok" : "neutral"}>
            {st.connected ? "연결됨" : "연결 안 됨"}
          </Badge>
          {st.connected && (
            <span className="text-xs text-[var(--muted)]">
              {st.shop} · {st.phone} · {st.at ? seoulDateTime(st.at) : ""}{" "}
              로그인 ·{" "}
              {st.exp ? `${seoulDateTime(st.exp)} 만료` : "만료 시각 모름(다음 로그인 때 받음)"}
            </span>
          )}
        </p>
        {st.connected ? (
          <form action={techbayAction}>
            <input type="hidden" name="intent" value="logout" />
            <input type="hidden" name="back" value={back} />
            <SubmitButton variant="secondary">연결 끊기</SubmitButton>
          </form>
        ) : (
          <>
            <AssistForm
              id="tb-code"
              action={techbayAction}
              className="space-y-2"
              guard={false}
            >
              <input type="hidden" name="intent" value="code" />
              <input type="hidden" name="back" value={back} />
              <TextField
                help="portal.phone"
                name="phone"
                required
                inputMode="tel"
                defaultValue={st.savedPhone}
                from={st.savedPhone ? "연결 설정" : undefined}
              />
              <SubmitButton variant="secondary">인증번호 받기</SubmitButton>
            </AssistForm>
            {st.waitingCode && (
              <AssistForm
                id="tb-login"
                action={techbayAction}
                className="space-y-2"
                guard={false}
              >
                <input type="hidden" name="intent" value="login" />
                <input type="hidden" name="back" value={back} />
                <TextField
                  help="portal.code"
                  name="code"
                  required
                  inputMode="numeric"
                  autoComplete="one-time-code"
                />
                <SubmitButton>로그인</SubmitButton>
              </AssistForm>
            )}
          </>
        )}
        <details className="rounded-md border border-[var(--line)]">
          <summary className="cursor-pointer px-3 py-2 text-xs text-[var(--accent)]">
            연결 설정(웹 주소·로그인 휴대폰)
          </summary>
          <AssistForm
            id="tb-settings"
            action={techbayAction}
            className="space-y-2 border-t border-[var(--line)] p-3"
          >
            <input type="hidden" name="intent" value="settings" />
            <input type="hidden" name="back" value={back} />
            <TextField
              help="portal.url"
              name="url"
              type="url"
              defaultValue={st.url}
            />
            <TextField
              help="portal.phone"
              name="phone"
              inputMode="tel"
              defaultValue={st.savedPhone}
            />
            <SubmitButton variant="secondary">설정 저장</SubmitButton>
          </AssistForm>
        </details>
      </div>
    </Card>
  );
}

export function WatchCard({ watch, back }: { watch: Watch; back: string }) {
  return (
    <Card title="상품화 접수 감시" help={{ kind: "panel", id: "portal.watch" }}>
      <div className="space-y-3 text-sm">
        <p className="flex flex-wrap items-center gap-2">
          <Badge tone={watch.error === "shape" ? "danger" : !watch.on ? "neutral" : watch.error ? "danger" : "ok"}>
            {watch.error === "shape"
              ? "모양 바뀜"
              : !watch.on
              ? "꺼짐"
              : watch.error === "login"
                ? "로그인 끊김"
                : watch.error
                  ? "읽기 실패"
                  : "켜짐"}
          </Badge>
          {watch.on && (
            <span className="text-xs text-[var(--muted)]">
              영업일 {watchAllDay(watch) ? "24시간" : `${watch.from}~${watch.to}`}
              {watch.lastOk
                ? ` · 마지막 확인 ${seoulDateTime(watch.lastOk)}`
                : " · 아직 읽지 않음"}
            </span>
          )}
        </p>
        {watch.error === "shape" && watch.shapeMsg && (
          <p className="rounded-md border border-[var(--danger)] px-2 py-1 text-xs">
            {watch.shapeMsg}. 상품화 앱이 바뀐 것 같아 불러오기를 멈췄습니다. 주문은 상품화 앱에서 직접 보고 ? 도움말 &apos;막혔을 때&apos; 순서로 처리하세요. 고친 새 버전이 올라가면 저절로 풀립니다.
          </p>
        )}
        <AssistForm id="tb-watch" action={techbayAction} className="space-y-2">
          <input type="hidden" name="intent" value="watch" />
          <input type="hidden" name="back" value={back} />
          <RadioRow
            help="portal.watchOn"
            name="on"
            defaultValue={watch.on ? "1" : "0"}
            options={[
              { value: "1", label: "켜기", tone: "ok" },
              { value: "0", label: "끄기" },
            ]}
          />
          <CheckGroup
            help="portal.watchRoles"
            name="roles"
            options={WATCH_ROLES.map((r) => ({
              value: r,
              label: ROLE_LABEL[r],
            }))}
            defaultChecked={watch.roles}
          />
          <TextField
            help="portal.watchFrom"
            name="from"
            type="time"
            required
            defaultValue={watch.from}
          />
          <TextField
            help="portal.watchTo"
            name="to"
            type="time"
            required
            defaultValue={watch.to}
          />
          <p className="text-xs text-[var(--muted)]">
            새 주문 감시·입고한 주문 상태·결과보고서를 읽는 간격은{" "}
            <Link href="/settings/techbay?tab=sync" className="text-[var(--accent)] hover:underline">
              동기화 시간
            </Link>{" "}
            탭에서 정합니다.
          </p>
          <SubmitButton variant="secondary">감시 설정 저장</SubmitButton>
        </AssistForm>
      </div>
    </Card>
  );
}

/** 놓친 건(상품화 앱에서 먼저 입고완료) 기준일·빼 둔 건(대표 2026-12-03) */
export function MissedCard({ missed, back }: { missed: Missed; back: string }) {
  return (
    <Card title="놓친 건 기준" help={{ kind: "panel", id: "portal.missed" }}>
      <div className="space-y-3 text-sm">
        <p className="text-xs text-[var(--muted)]">
          {missed.since
            ? `지금은 ${missed.since} 이후 요청한 주문만 놓친 건으로 셉니다${missed.fixed ? "(정해 둔 날)" : "(테크베이 주문을 처음 불러온 날)"}.`
            : "아직 테크베이 주문을 하나도 불러오지 않아 놓친 건을 세지 않습니다."}
          {missed.skipped ? ` '불러오지 않음'으로 빼 둔 건 ${missed.skipped}건.` : ""}
        </p>
        <AssistForm id="tb-missed" action={techbayAction} className="space-y-2">
          <input type="hidden" name="intent" value="missed" />
          <input type="hidden" name="back" value={back} />
          <TextField
            help="portal.missedSince"
            name="since"
            type="date"
            defaultValue={missed.fixed ? (missed.since ?? "") : ""}
          />
          <div className="flex flex-wrap gap-2">
            <SubmitButton variant="secondary">기준일 저장</SubmitButton>
            {missed.skipped > 0 && (
              <SubmitButton variant="secondary" name="unskip" value="1">
                빼 둔 {missed.skipped}건 다시 보이기
              </SubmitButton>
            )}
          </div>
        </AssistForm>
      </div>
    </Card>
  );
}

export function WordsCard({
  words,
  canEdit,
  back,
}: {
  words: { word: string; means: string }[];
  canEdit: boolean;
  back: string;
}) {
  return (
    <Card
      title="테크베이 작업 내용에서 기억한 말"
      help={{ kind: "panel", id: "set.tbWords" }}
    >
      {words.length ? (
        <ul className="divide-y divide-[var(--line)] text-sm">
          {words.map((w) => (
            <li
              key={w.word}
              className="flex flex-wrap items-center gap-2 py-1.5"
            >
              <span className="flex-1">
                &lsquo;{w.word}&rsquo; → <b>{w.means}</b>
              </span>
              {canEdit && (
                <form action={removeTbWordAction}>
                  <input type="hidden" name="word" value={w.word} />
                  <input type="hidden" name="back" value={back} />
                  <SubmitButton variant="secondary">지우기</SubmitButton>
                </form>
              )}
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-sm text-[var(--muted)]">
          아직 없습니다. 테크베이 작업 내용 확인 화면에서 고쳐 적은 줄의
          &lsquo;다음부터 알아듣기&rsquo;를 체크하면 여기에 모입니다.
        </p>
      )}
      {!canEdit && words.length > 0 && (
        <p className="mt-2 text-xs text-[var(--muted)]">
          지우기는 공장장·대표가 합니다.
        </p>
      )}
    </Card>
  );
}

export function TvCard({
  tb,
  tbUrl,
  back,
}: {
  tb: Awaited<ReturnType<typeof tvLinkView>>;
  tbUrl: string | null;
  back: string;
}) {
  return (
    <Card
      title="테크베이용 현황판 링크"
      help={{ kind: "panel", id: "tv.techbay" }}
    >
      <p className="mb-2 text-sm text-[var(--muted)]">
        테크베이 고객 차만, 공정별 색으로 보여 줍니다. 위쪽은 오늘 입고 → 각
        공정 → 출고 대기 → 오늘 출고 순서이고, 입고·출고 예정 칸은 없습니다.
        열쇠가 따로라 테크베이 쪽에 건네도 다른 손님 차는 보이지 않습니다.{" "}
        <Link
          href="/tv/techbay"
          className="text-[var(--accent)] hover:underline"
        >
          앱에서 열기
        </Link>
      </p>
      {tb.canEdit ? (
        <div className="space-y-2 text-sm">
          {tbUrl ? (
            <>
              <p className="break-all rounded-md bg-[var(--surface-2)] px-3 py-2 font-mono text-xs">
                {tbUrl}
              </p>
              <div className="flex flex-wrap items-center gap-2">
                <CopyButton text={tbUrl} label="링크 복사" />
                <a
                  href={tbUrl}
                  target="_blank"
                  rel="noreferrer"
                  className={buttonClass("secondary")}
                >
                  새 창으로 열기
                </a>
                <form action={tvLinkAction}>
                  <input type="hidden" name="intent" value="issue" />
                  <input type="hidden" name="board" value="techbay" />
                  <input type="hidden" name="back" value={back} />
                  <SubmitButton variant="danger">
                    새로 만들기(예전 링크 막기)
                  </SubmitButton>
                </form>
                <form action={tvLinkAction}>
                  <input type="hidden" name="intent" value="revoke" />
                  <input type="hidden" name="board" value="techbay" />
                  <input type="hidden" name="back" value={back} />
                  <SubmitButton variant="secondary">링크 끊기</SubmitButton>
                </form>
              </div>
              <p className="text-xs text-[var(--muted)]">
                만든 때 {tb.at ? fmtTime(tb.at) : "-"}.
              </p>
            </>
          ) : (
            <form action={tvLinkAction}>
              <input type="hidden" name="intent" value="issue" />
              <input type="hidden" name="board" value="techbay" />
              <input type="hidden" name="back" value={back} />
              <SubmitButton>테크베이용 링크 만들기</SubmitButton>
            </form>
          )}
        </div>
      ) : (
        <p className="text-sm text-[var(--muted)]">
          {tb.made
            ? "테크베이용 링크가 만들어져 있습니다."
            : "아직 테크베이용 링크가 없습니다."}{" "}
          링크는 대표가 만들고 관리합니다.
        </p>
      )}
    </Card>
  );
}

/** 시험 문장을 읽은 결과 */
export type TryResult = { text: string; items: string[]; method: string | null; issues: string[] };

function TryView({ r }: { r: TryResult }) {
  return (
    <div className="mt-2 rounded-md border border-[var(--accent)] bg-[var(--accent-soft)] px-3 py-2 text-sm">
      <p className="text-xs text-[var(--muted)]">&lsquo;{r.text}&rsquo; 읽은 결과</p>
      <p>
        <b>요청 방법</b> {r.method ?? "못 찾음"}
      </p>
      <p>
        <b>부위</b> {r.items.length ? r.items.join(", ") : "못 찾음"}
      </p>
      {r.issues.length > 0 && <p className="text-[var(--danger)]">확인 필요: {r.issues.join(" / ")}</p>}
    </div>
  );
}

/** 기본 규칙(대표 2026-12-03): 보기, 줄마다 낱말 더하기·빼기, 줄·묶음·전체 원래대로, 이력으로 되돌리기, 시험해 보기 */
export function BaseRulesCard({
  groups,
  canEdit,
  edit,
  draft,
  tryText,
  tryResult,
  clashes,
  history,
}: {
  groups: RuleGroup[];
  canEdit: boolean;
  edit?: string;
  draft?: { remove: string[]; add: string } | null;
  tryText?: string;
  tryResult?: TryResult | null;
  clashes: string[];
  history: { at: string; who: string; what: string }[];
}) {
  const changed = groups.some((g) => g.rows.some((r) => r.added?.length || r.removed?.length));
  return (
    <Card title="기본 규칙" help={{ kind: "panel", id: "set.tbRules" }}>
      <p className="mb-2 text-sm text-[var(--muted)]">
        테크베이 요청 줄을 읽을 때 쓰는 규칙입니다. 기억한 말이 있으면 그 말을 먼저 바꿔 읽은 뒤 이 규칙을 씁니다.
        {canEdit ? " 줄마다 '고치기'로 낱말을 더하거나 뺄 수 있습니다. 앱 원본은 그대로 남아 언제든 원래대로 되돌릴 수 있습니다." : " 바꾸기는 공장장·대표가 합니다."}
      </p>
      {clashes.length > 0 && (
        <ul className="mb-2 list-disc rounded-md border border-[var(--warn)] bg-[var(--warn-soft)] py-1.5 pr-3 pl-7 text-sm">
          {clashes.map((c) => (
            <li key={c}>{c}</li>
          ))}
        </ul>
      )}
      <form id="rule-try" action={ruleTryAction} className="mb-3 flex flex-wrap items-end gap-2">
        <div className="min-w-0 flex-1">
          <TextField help="set.ruleTry" name="try" defaultValue={edit ? "" : tryText} />
        </div>
        <SubmitButton variant="secondary">시험해 보기</SubmitButton>
      </form>
      {!edit && tryResult && <TryView r={tryResult} />}
      <div className="mt-3 space-y-2">
        {groups.map((g) => {
          const gChanged = g.rows.some((r) => r.added?.length || r.removed?.length);
          const open = gChanged || g.rows.some((r) => r.key === edit);
          return (
            <details key={g.title} open={open} className="rounded-md border border-[var(--line)]">
              <summary className="cursor-pointer px-3 py-1.5 text-sm font-semibold">
                {g.title} <span className="text-xs font-normal text-[var(--muted)]">· {g.rows.length}줄</span>
                {gChanged && (
                  <span className="ml-2">
                    <Badge tone="warn">바꿈</Badge>
                  </span>
                )}
              </summary>
              <div className="border-t border-[var(--line)] px-3 py-2">
                {g.note && <p className="mb-1.5 text-xs text-[var(--muted)]">{g.note}</p>}
                <ul className="divide-y divide-[var(--line)] text-sm">
                  {g.rows.map((r, i) => {
                    const mod = !!(r.added?.length || r.removed?.length);
                    return (
                      <li key={r.key ?? i} id={r.key ? `rule-${r.key}` : undefined} className="py-1.5">
                        <div className="flex flex-wrap items-start gap-2">
                          <span className="min-w-0 flex-1">
                            {r.key
                              ? [
                                  ...(r.defaults ?? []).map((w) => (
                                    <span key={`d-${w}`} className={`mr-1.5 ${r.removed?.includes(w) ? "text-[var(--muted)] line-through" : ""}`}>
                                      &lsquo;{w}&rsquo;
                                    </span>
                                  )),
                                  ...(r.added ?? []).map((w) => (
                                    <span key={`a-${w}`} className="mr-1.5 font-semibold text-[var(--ok)]">
                                      ＋&lsquo;{w}&rsquo;
                                    </span>
                                  )),
                                ]
                              : r.words.map((w) => `'${w}'`).join(", ")}
                          </span>
                          <span className="w-2/5 font-medium">
                            → {r.means} {mod && <Badge tone="warn">바꿈</Badge>}
                          </span>
                          {canEdit && r.key && r.key !== edit && (
                            <Link href={`/settings/techbay?tab=words&edit=${encodeURIComponent(r.key)}#rule-${r.key}`} className="text-xs text-[var(--accent)] hover:underline">
                              고치기
                            </Link>
                          )}
                        </div>
                        {canEdit && r.key && r.key === edit && (
                          <form action={ruleRowAction} className="mt-2 space-y-2 rounded-md bg-[var(--surface-2)] p-2">
                            <input type="hidden" name="key" value={r.key} />
                            {(r.defaults ?? []).map((w) => (
                              <input key={w} type="hidden" name="all" value={w} />
                            ))}
                            {(r.defaults ?? []).length > 0 && (
                              <CheckGroup
                                help="set.ruleKeep"
                                name="keep"
                                options={(r.defaults ?? []).map((w) => ({ value: w, label: w }))}
                                defaultChecked={(r.defaults ?? []).filter((w) => !(draft ? draft.remove : (r.removed ?? [])).includes(w))}
                              />
                            )}
                            <TextField help="set.ruleAdd" name="add" defaultValue={draft ? draft.add : (r.added ?? []).join(", ")} />
                            <KeepWordsAsk had={r.added ?? []} />
                            <TextField help="set.ruleTry" name="try" defaultValue={tryText} />
                            {tryResult && <TryView r={tryResult} />}
                            <div className="flex flex-wrap gap-2">
                              <SubmitButton name="intent" value="save">
                                저장
                              </SubmitButton>
                              <SubmitButton name="intent" value="try" variant="secondary">
                                시험만 해 보기
                              </SubmitButton>
                              {r.custom ? (
                                <button type="submit" name="intent" value="reset" data-confirm={`작은 부품 '${(r.key ?? "").slice(4)}'${josa((r.key ?? "").slice(4), "을")} 뺄까요?\n앞으로 확인하는 테크베이 주문부터 이 부품으로 읽지 않습니다. 이미 확인한 주문은 그대로입니다.`} className={buttonClass("secondary")}>
                                  이 부품 빼기
                                </button>
                              ) : (
                                mod && (
                                  <SubmitButton name="intent" value="reset" variant="secondary">
                                    이 줄 원래대로
                                  </SubmitButton>
                                )
                              )}
                              <Link href="/settings/techbay?tab=words" className={buttonClass("secondary")}>
                                닫기
                              </Link>
                            </div>
                          </form>
                        )}
                      </li>
                    );
                  })}
                </ul>
                {canEdit && g.title === "작은 부품" && (
                  <form id="small-add" action={addSmallPartAction} className="mt-2 space-y-2 rounded-md bg-[var(--surface-2)] p-2">
                    <p className="text-sm font-semibold">작은 부품 더하기</p>
                    <TextField help="set.smallName" name="name" required />
                    <TextField help="set.smallWords" name="words" />
                    <SelectField help="set.smallHome" name="home" required defaultValue="범퍼" options={[...SUB_HOME_CHOICES.map(([value, label]) => ({ value, label })), { value: "-", label: "붙이지 않음(부위 이름이 꼭 있어야 읽음)" }]} />
                    <CheckGroup help="set.smallMolding" name="molding" options={[{ value: "1", label: "견적은 이 부품만 잡기(부품 + 작은 부품 탈부착, 큰 판 교환·도장 아님)" }]} defaultChecked={["1"]} />
                    <SubmitButton>더하기</SubmitButton>
                  </form>
                )}
                {canEdit && gChanged && (
                  <form action={rulesResetAction} className="mt-2">
                    <input type="hidden" name="group" value={g.title} />
                    <SubmitButton variant="secondary">이 묶음 원래대로</SubmitButton>
                  </form>
                )}
              </div>
            </details>
          );
        })}
      </div>
      {canEdit && changed && (
        <form action={rulesResetAction} className="mt-3">
          <SubmitButton variant="danger">모든 기본 규칙 원래대로</SubmitButton>
        </form>
      )}
      {history.length > 0 && (
        <details className="mt-3 rounded-md border border-[var(--line)]">
          <summary className="cursor-pointer px-3 py-1.5 text-sm font-semibold">바꾼 이력 · 최근 {history.length}번</summary>
          <ul className="divide-y divide-[var(--line)] border-t border-[var(--line)] px-3 text-sm">
            {history.map((h) => (
              <li key={h.at} className="flex flex-wrap items-center gap-2 py-1.5">
                <span className="flex-1">
                  {seoulDateTime(h.at)} · {h.who} · {h.what}
                </span>
                {canEdit && (
                  <form action={rulesResetAction}>
                    <input type="hidden" name="at" value={h.at} />
                    <SubmitButton variant="secondary">이것 바꾸기 전으로</SubmitButton>
                  </form>
                )}
              </li>
            ))}
          </ul>
        </details>
      )}
    </Card>
  );
}

/** 외장 색 → 차량 색상 코드(대표 결정 2026-12-04). 켜고 끄기는 대표만 */
export function ColorCard({ on, canEdit }: { on: boolean; canEdit: boolean }) {
  return (
    <Card title="외장 색 → 차량 색상 코드" help={{ kind: "panel", id: "set.tbColor" }}>
      <p className="mb-2 text-sm text-[var(--muted)]">
        주문의 외장 글(예: 판테라 그레이(PG9))에서 코드를 읽어 색상 코드가 빈 차에 넣습니다. 이미 다른 코드가 있으면 바꾸지 않고 알려 드립니다.{" "}
        <Badge tone={on ? "ok" : "neutral"}>{on ? "켜짐" : "꺼짐"}</Badge>
      </p>
      {canEdit ? (
        <form action={techbayColorAction}>
          <input type="hidden" name="on" value={on ? "0" : "1"} />
          <SubmitButton variant="secondary">{on ? "끄기" : "켜기"}</SubmitButton>
        </form>
      ) : (
        <p className="text-xs text-[var(--muted)]">켜고 끄기는 대표가 합니다.</p>
      )}
    </Card>
  );
}

/** 상품화 차량 정보 → 차량 정보 빈 칸(대표 2026-12-15). left: 아직 다시 읽지 않은 지난 차 수 */
export function CarInfoCard({ on, left, canEdit }: { on: boolean; left: number; canEdit: boolean }) {
  return (
    <Card title="상품화 차량 정보 → 차량 정보" help={{ kind: "panel", id: "set.tbCar" }}>
      <p className="mb-2 text-sm text-[var(--muted)]">
        최초 등록일·연료·색 이름·색 값·차대번호·연식을 빈 칸에 넣고, 주행거리는 더 크면 바꿉니다. <Badge tone={on ? "ok" : "neutral"}>{on ? "켜짐" : "꺼짐"}</Badge>{" "}
        {on && <Badge tone={left ? "warn" : "ok"}>{left ? `지난 차 ${left}대 채우는 중` : "지난 차 모두 채움"}</Badge>}
      </p>
      {canEdit ? (
        <form action={techbayCarInfoAction}>
          <input type="hidden" name="on" value={on ? "0" : "1"} />
          <SubmitButton variant="secondary">{on ? "끄기" : "켜기"}</SubmitButton>
        </form>
      ) : (
        <p className="text-xs text-[var(--muted)]">켜고 끄기는 대표가 합니다.</p>
      )}
    </Card>
  );
}

/** 요청 항목 번호 잇기(대표 2026-12-06): 번호 규칙 설명과 점검 알림 켬·끔 */
export function LinkCard({ o, words, canEdit, late }: { o: { diag: boolean; estimate: boolean; release: boolean; rematch: boolean; block: boolean }; words: { small: string; panel: string }; canEdit: boolean; late?: { cars: number; requests: number; recent: { plate: string | null; n: number; at: string }[] } }) {
  const rows = [
    { v: "diag", label: "진단 확인 때", what: "요청이 진단에 없음(입고 뒤 상품화 앱에 새로 생긴 요청은 뒤 번호로 더해져 여기 나옴)" },
    { v: "estimate", label: "견적 검토 요청 때", what: "위 + 부위 번호에 견적 작업항목 없음" },
    { v: "release", label: "출고 때", what: "위 + 승인한 작업항목이 공정 칸에 없음, 요청 작업 안 끝남, 관제 요청 항목 짝 없음" },
  ] as const;
  return (
    <Card title="요청 항목 번호 잇기" help={{ kind: "panel", id: "set.tbLink" }}>
      <ul className="mb-3 list-disc space-y-0.5 pl-5 text-sm">
        <li>부위 번호(①②③)는 설정 › 견적 기준의 부위 차례, 작업항목은 ②-1·②-2(번호 없는 줄은 기-1)</li>
        <li>요청에서 온 부위는 ①·요3, 우리가 더한 부위는 ③·추1</li>
        <li>고객에게 견적을 보낸 뒤에는 번호를 다시 매기지 않고 새 줄만 뒤 번호</li>
        <li>상품화 항목 번호와 관제 요청 항목 번호는 같은 차 안에서 같은 글끼리 처음 한 번 짝지어 저장</li>
      </ul>
      {late && (
        <p className="mb-3 text-xs text-[var(--muted)]">
          지금까지 입고 뒤 상품화 요청이 더해진 차 {late.cars}대(요청 {late.requests}건)
          {late.recent.length > 0 && ` · 최근 ${late.recent.map((r) => `${r.plate ?? "번호 없음"} ${r.n}건${r.at ? `(${seoulDateTime(r.at)})` : ""}`).join(", ")}`}
        </p>
      )}
      {canEdit ? (
        <form action={techbayLinkAction} className="space-y-2">
          <p className="text-sm font-semibold">빠진 고리가 있으면 공장장에게 알림(막지 않음)</p>
          <CheckGroup help="set.tbLinkOn" name="on" options={rows.map((r) => ({ value: r.v, label: `${r.label}: ${r.what}` }))} defaultChecked={rows.filter((r) => o[r.v]).map((r) => r.v)} />
          <p className="text-sm font-semibold">견적 검토 요청 막기</p>
          <CheckGroup help="set.tbLinkBlock" name="on" options={[{ value: "block", label: "테크베이 차 견적 검토 요청 때 위 '견적 검토 요청 때' 빠진 고리가 있으면 검토 요청을 막음(번호를 고친 뒤 다시 누름)" }]} defaultChecked={o.block ? ["block"] : []} />
          <p className="text-sm font-semibold">짜임 비교 낱말(한 줄에 이름=낱말,낱말)</p>
          <div className="grid gap-2 @md:grid-cols-2">
            <TextAreaField help="set.tbShapeSmall" name="small" rows={8} defaultValue={words.small} />
            <TextAreaField help="set.tbShapePanel" name="panel" rows={8} defaultValue={words.panel} />
          </div>
          <p className="text-sm font-semibold">견적 승인 뒤 상품화 요청이 바뀌면</p>
          <CheckGroup help="set.tbRematch" name="on" options={[{ value: "rematch", label: "요청 목록 전체를 입고 때 규칙으로 견적 줄에 다시 맞추고(요N 번호만 바뀜) 그 차 관제를 바로 읽음, 빠진 요청은 결과보고서에서 내림. 맞는 진단 줄이 둘 이상이면 세부 부위(가니쉬 등)까지 맞는 줄 → 작업(교환·도장·판금)까지 맞는 줄 → 요청이 안 붙은 줄 → 부위 차례로 고름. 맞는 줄이 없으면 요청만 결과보고서에 두고 공장장 알림" }]} defaultChecked={o.rematch ? ["rematch"] : []} />
          <SubmitButton variant="secondary">저장</SubmitButton>
        </form>
      ) : (
        <p className="text-xs text-[var(--muted)]">
          알림: {rows.filter((r) => o[r.v]).map((r) => r.label).join(", ") || "모두 끔"} · 검토 요청 막기 {o.block ? "켬" : "끔"} · 요청 바뀌면 다시 맞추기 {o.rematch ? "켬" : "끔"} · 켜고 끄기는 대표가 합니다.
        </p>
      )}
    </Card>
  );
}

type HealthInfo = Awaited<ReturnType<typeof import("@/modules/partner/sync-health").healthInfo>>;
const HEALTH_TONE = { ok: "ok", warn: "warn", stop: "danger" } as const;
const HEALTH_WORD = { ok: "초록", warn: "노랑", stop: "빨강" } as const;

/** 연결 점검(대표 2026-12-07): 상품화 앱·관제를 한 번씩 읽어 초록·노랑·빨강 */
export function HealthCard({ info, canRun, canEdit }: { info: HealthInfo; canRun: boolean; canEdit: boolean }) {
  const h = info.last;
  return (
    <Card title="연결 점검" help={{ kind: "panel", id: "tb.health" }}>
      <div className="space-y-2 text-sm">
        {h ? (
          <>
            <p className="text-xs text-[var(--muted)]">
              마지막 점검 {seoulDateTime(h.at)} · {h.by === "auto" ? "매일 점검" : "지금 점검"}
            </p>
            <ul className="space-y-1">
              {h.rows.map((r, i) => (
                <li key={i} className="flex flex-wrap items-baseline gap-2">
                  <Badge tone={HEALTH_TONE[r.level]}>{HEALTH_WORD[r.level]}</Badge>
                  <span className="font-medium">{r.name}</span>
                  <span className="text-xs text-[var(--muted)]">{r.msg}</span>
                </li>
              ))}
            </ul>
          </>
        ) : (
          <p className="text-xs text-[var(--muted)]">아직 점검하지 않았습니다.</p>
        )}
        <div className="flex flex-wrap items-end gap-2">
          {canRun && (
            <form action={healthAction}>
              <input type="hidden" name="intent" value="run" />
              <SubmitButton variant="secondary">지금 점검</SubmitButton>
            </form>
          )}
          {canEdit && (
            <AssistForm id="tb-health" action={healthAction} className="flex flex-wrap items-end gap-2">
              <input type="hidden" name="intent" value="at" />
              <TextField help="tb.healthAt" name="at" type="time" defaultValue={info.at} />
              <SubmitButton variant="secondary">저장</SubmitButton>
            </AssistForm>
          )}
        </div>
      </div>
    </Card>
  );
}
