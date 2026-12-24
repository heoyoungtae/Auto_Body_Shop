// 설정 › 테크베이 › 관제시스템(대표 2026-12-04): 도색/판금 관제 로그인 정보(대표만, 암호화)와 입고 차량 현황표에 싣는 기준.
import Link from "@/app/_link";
import type { rscInfo } from "@/modules/partner/rsc-service";
import { seoulDateTime } from "@/modules/platform/time";
import { AssistForm } from "../../_assist";
import { CheckGroup, NumberField, RadioRow, TextField } from "../../_input";
import { FILL_ITEMS } from "@/modules/partner/rsc-fill";
import { SubmitButton } from "../../_submit";
import { Badge, Card } from "../../_ui";
import { PrintLink } from "../../_print-link";
import { rscAction } from "./actions";

type Info = Awaited<ReturnType<typeof rscInfo>>;
const ONOFF = [
  { value: "1", label: "켬" },
  { value: "0", label: "끔" },
];

/** back: 설정 › 외부 연결 탭에서 쓸 때 저장 뒤 돌아갈 곳 */
export function RscCard({ info, canEdit, back, test }: { info: Info; canEdit: boolean; back?: string; /** 고치지 않는 화면에서도 연결 시험 단추(대표) */ test?: boolean }) {
  const saved = !!info.username && info.hasPassword;
  const err =
    info.lastError &&
    (!info.lastOk || info.lastError.slice(0, 24) > info.lastOk);
  return (
    <Card title="관제시스템 연결" help={{ kind: "panel", id: "set.rsc" }}>
      <div className="space-y-2 text-sm">
        <p className="flex flex-wrap items-center gap-2">
          <Badge tone={!saved ? "neutral" : err ? "warn" : "ok"}>
            {!saved ? "저장 안 됨" : err ? "읽기 실패" : "저장됨"}
          </Badge>
          {saved && (
            <span className="text-xs text-[var(--muted)]">
              아이디 {info.username}
              {info.lastOk
                ? ` · 마지막으로 읽은 때 ${seoulDateTime(info.lastOk)}`
                : ""}
            </span>
          )}
        </p>
        {saved && (
          <p className="text-xs" title="관제가 먼저 출고한 차의 남은 칸·자동 합격 검사자·차체 자동 칸 끝으로 적는 직원입니다. 이 아이디를 자기 관제 계정(내 계정)으로 가진 직원을 찾아 씁니다(보기만)">
            회사 계정 직원:{" "}
            {info.company ? (
              <b>{info.company.name}</b>
            ) : (
              <span className="text-[var(--danger)]">못 찾음 — 이 아이디를 내 계정의 관제 계정으로 넣은 직원이 한 사람 있어야 합니다</span>
            )}
            <span className="text-[var(--muted)]"> · 관제 먼저 출고한 차의 남은 칸·자동 합격 검사자·차체 자동 칸 끝을 이 직원으로 적음(보기만)</span>
          </p>
        )}
        {err && (
          <p className="text-xs text-[var(--danger)]">
            {info.lastError!.slice(25)}
          </p>
        )}
        {canEdit ? (
          <>
            <AssistForm
              id="rsc-settings"
              action={rscAction}
              className="space-y-2"
            >
              <input type="hidden" name="intent" value="save" />
              {back && <input type="hidden" name="back" value={back} />}
              <TextField
                help="rsc.username"
                name="username"
                required
                defaultValue={info.username}
                autoComplete="off"
              />
              <TextField
                help="rsc.password"
                name="password"
                type="password"
                required={!info.hasPassword}
                autoComplete="new-password"
              />
              <details className="rounded-md border border-[var(--line)]">
                <summary className="cursor-pointer px-3 py-1.5 text-xs text-[var(--accent)]">
                  주소·업체 번호
                </summary>
                <div className="space-y-2 border-t border-[var(--line)] p-2">
                  <TextField
                    help="rsc.url"
                    name="url"
                    defaultValue={info.url}
                  />
                  <TextField
                    help="rsc.vendor"
                    name="vendorId"
                    inputMode="numeric"
                    defaultValue={String(info.vendorId)}
                  />
                </div>
              </details>
              <SubmitButton>저장</SubmitButton>
            </AssistForm>
            {saved && (
              <div className="flex flex-wrap gap-2">
                <form action={rscAction}>
                  <input type="hidden" name="intent" value="test" />
                  {back && <input type="hidden" name="back" value={back} />}
                  <SubmitButton variant="secondary">연결 시험</SubmitButton>
                </form>
                <form action={rscAction}>
                  <input type="hidden" name="intent" value="clear" />
                  {back && <input type="hidden" name="back" value={back} />}
                  <SubmitButton variant="secondary">
                    로그인 정보 지우기
                  </SubmitButton>
                </form>
              </div>
            )}
          </>
        ) : (
          <div className="flex flex-wrap items-center gap-2 text-xs">
            {saved && test && (
              <form action={rscAction}>
                <input type="hidden" name="intent" value="test" />
                <SubmitButton variant="secondary">연결 시험</SubmitButton>
              </form>
            )}
            <Link href="/settings/connections?tab=partner" className="text-[var(--accent)]">
              관제 아이디·비밀번호는 설정 › 외부 연결 →
            </Link>
          </div>
        )}
      </div>
    </Card>
  );
}

export function RscSheetCard({
  info,
  canEdit,
}: {
  info: Info;
  canEdit: boolean;
}) {
  const s = info.sheet;
  return (
    <Card
      title="입고 차량 현황표에 싣기"
      help={{ kind: "panel", id: "set.rscSheet" }}
    >
      {canEdit ? (
        <AssistForm
          id="rsc-sheet"
          action={rscAction}
          className="space-y-2 text-sm"
        >
          <input type="hidden" name="intent" value="sheet" />
          <RadioRow
            help="rsc.sheetRsc"
            name="rsc"
            options={ONOFF}
            defaultValue={s.rsc ? "1" : "0"}
          />
          <RadioRow
            help="rsc.sheetOnly"
            name="rscOnly"
            options={ONOFF}
            defaultValue={s.rscOnly ? "1" : "0"}
          />
          <RadioRow
            help="rsc.sheetMemo"
            name="memo"
            options={ONOFF}
            defaultValue={s.memo ? "1" : "0"}
          />
          <NumberField
            help="rsc.sheetLive"
            name="live"
            unit="초"
            min={30}
            max={600}
            required
            defaultValue={s.live}
          />
          <RadioRow
            help="rsc.sheetBatch"
            name="batch"
            options={ONOFF}
            defaultValue={s.batch ? "1" : "0"}
          />
          <NumberField
            help="rsc.sheetPaintMin"
            name="paintMin"
            unit="분"
            min={10}
            max={480}
            required
            defaultValue={s.paintMin}
          />
          <TextField
            help="rsc.sheetCatchAll"
            name="catchAll"
            defaultValue={s.catchAll}
          />
          <TextField
            help="rsc.sheetPartWords"
            name="partWords"
            defaultValue={s.partWords}
          />
          <div className="flex flex-wrap gap-2">
            <SubmitButton>저장</SubmitButton>
            <PrintLink
              href="/repairs/sheet/print"
              variant="secondary"
            >
              현황표 보기
            </PrintLink>
          </div>
        </AssistForm>
      ) : (
        <ul className="text-sm">
          <li>관제 남은 작업 싣기: {s.rsc ? "켬" : "끔"}</li>
          <li>관제에만 있는 차도 싣기: {s.rscOnly ? "켬" : "끔"}</li>
          <li>메모 칸: {s.memo ? "켬" : "끔"}</li>
          <li>실시간 현황 새로 보기: {s.live}초마다</li>
          <li>작업별 보기 2쪽: {s.batch ? "켬" : "끔"}</li>
          <li>도장 한 번 시간: {s.paintMin}분</li>
          <li>나머지 견적 줄 받는 파츠: {s.catchAll}</li>
          <li>파츠 이름 낱말: {s.partWords}</li>
        </ul>
      )}
    </Card>
  );
}

/** 입고완료 뒤 관제에서 차량 정보 채우기(대표 2026-12-04): 항목마다 켜고 끄기, 읽는 간격·기간 */
export function RscFillCard({
  info,
  canEdit,
}: {
  info: Info;
  canEdit: boolean;
}) {
  const f = info.fill;
  const on = FILL_ITEMS.filter((x) => f[x.k]).map((x) => x.k);
  return (
    <Card
      title="관제에서 차량 정보 채우기"
      help={{ kind: "panel", id: "set.rscFill" }}
    >
      <p className="mb-2 text-xs text-[var(--muted)]">
        테크베이 차가 입고완료되면 관제를 읽어 차량정보의 빈 칸만 채우고, 다른
        값·추가 요청 항목·반납일은 공장장·상담원에게 알립니다. 지금까지{" "}
        {info.filledCount}대 확인.
      </p>
      {canEdit ? (
        <AssistForm
          id="rsc-fill"
          action={rscAction}
          className="space-y-2 text-sm"
        >
          <input type="hidden" name="intent" value="fill" />
          <RadioRow
            help="rsc.fillOn"
            name="on"
            options={ONOFF}
            defaultValue={f.on ? "1" : "0"}
          />
          <CheckGroup
            help="rsc.fillItems"
            name="items"
            options={FILL_ITEMS.map((x) => ({ value: x.k, label: x.label }))}
            defaultChecked={on}
          />
          <div className="flex flex-wrap gap-3">
            <NumberField
              help="rsc.fillHours"
              name="hours"
              unit="시간"
              min={1}
              max={24}
              required
              defaultValue={f.hours}
            />
          </div>
          <SubmitButton>저장</SubmitButton>
        </AssistForm>
      ) : (
        <ul className="text-sm">
          <li>채우기: {f.on ? "켬" : "끔"}</li>
          {FILL_ITEMS.map((x) => (
            <li key={x.k}>
              {x.label}: {f[x.k] ? "켬" : "끔"}
            </li>
          ))}
          <li>
            입고완료 뒤 {f.hours}시간까지(간격은 동기화 시간)
          </li>
        </ul>
      )}
    </Card>
  );
}
