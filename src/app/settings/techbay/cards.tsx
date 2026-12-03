// 설정 › 테크베이(대표 결정 2026-12-03): 테크베이 관련 설정을 한 화면에 모은다.
// 연결(로그인)·상품화 접수 감시·기억한 말·TV 현황판 링크. 업체 단가표는 그대로 두고 바로가기만(대표 2026-12-03)
import Link from "next/link";
import { ROLE_LABEL } from "@/modules/auth/roles";
import type {
  techbayStatus,
  techbayWatchInfo,
} from "@/modules/partner/service";
import { WATCH_ROLES } from "@/modules/partner/service";
import type { tvLinkView } from "@/modules/dashboard/tv";
import { seoulDateTime } from "@/modules/platform/time";
import { AssistForm } from "../../_assist";
import { CheckGroup, NumberField, RadioRow, TextField } from "../../_input";
import { SubmitButton } from "../../_submit";
import { Badge, buttonClass, Card, fmtTime } from "../../_ui";
import { CopyButton } from "../../money/bank/copy-button";
import { techbayAction } from "../../portal-orders/actions";
import { removeTbWordAction } from "../body-parts/actions";
import { tvLinkAction } from "../tv/actions";
import type { RuleGroup } from "@/modules/partner/techbay-rules";

type St = Awaited<ReturnType<typeof techbayStatus>>;
type Watch = Awaited<ReturnType<typeof techbayWatchInfo>>;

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
              로그인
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
          <Badge tone={!watch.on ? "neutral" : watch.error ? "danger" : "ok"}>
            {!watch.on
              ? "꺼짐"
              : watch.error === "login"
                ? "로그인 끊김"
                : watch.error
                  ? "읽기 실패"
                  : "켜짐"}
          </Badge>
          {watch.on && (
            <span className="text-xs text-[var(--muted)]">
              영업일 {watch.from}~{watch.to}, {watch.every}분마다
              {watch.lastOk
                ? ` · 마지막 확인 ${seoulDateTime(watch.lastOk)}`
                : " · 아직 읽지 않음"}
            </span>
          )}
        </p>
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
          <NumberField
            help="portal.watchEvery"
            name="every"
            unit="분"
            min={1}
            max={60}
            required
            defaultValue={watch.every}
          />
          <SubmitButton variant="secondary">감시 설정 저장</SubmitButton>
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

/** 앱에 들어 있는 기본 규칙(대표 요청 2026-12-03). 읽기 전용이고 기억한 말보다 뒤에 적용된다 */
export function BaseRulesCard({ groups }: { groups: RuleGroup[] }) {
  return (
    <Card title="기본 규칙(앱에 들어 있음)" help={{ kind: "panel", id: "set.tbRules" }}>
      <p className="mb-2 text-sm text-[var(--muted)]">
        테크베이 요청 줄을 읽을 때 앱이 처음부터 쓰는 규칙입니다. 여기서는 바꿀 수 없습니다. 기억한 말이 있으면 그 말을 먼저 바꿔 읽은 뒤 이 규칙을 씁니다.
      </p>
      <div className="space-y-2">
        {groups.map((g) => (
          <details key={g.title} className="rounded-md border border-[var(--line)]">
            <summary className="cursor-pointer px-3 py-1.5 text-sm font-semibold">
              {g.title} <span className="text-xs font-normal text-[var(--muted)]">· {g.rows.length}줄</span>
            </summary>
            <div className="border-t border-[var(--line)] px-3 py-2">
              {g.note && <p className="mb-1.5 text-xs text-[var(--muted)]">{g.note}</p>}
              <table className="w-full text-sm">
                <tbody className="divide-y divide-[var(--line)]">
                  {g.rows.map((r, i) => (
                    <tr key={i}>
                      <td className="py-1 pr-3 align-top">{r.words.map((w) => `'${w}'`).join(", ")}</td>
                      <td className="w-2/5 py-1 align-top font-medium">→ {r.means}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </details>
        ))}
      </div>
    </Card>
  );
}
