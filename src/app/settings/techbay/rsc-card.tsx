// 설정 › 테크베이 › 관제시스템(대표 2026-12-04): 도색/판금 관제 로그인 정보(대표만, 암호화)와 입고 차량 현황표에 싣는 기준.
import type { rscInfo } from "@/modules/partner/rsc-service";
import { seoulDateTime } from "@/modules/platform/time";
import { AssistForm } from "../../_assist";
import { RadioRow, TextField } from "../../_input";
import { SubmitButton } from "../../_submit";
import { Badge, Card } from "../../_ui";
import { PrintLink } from "../../_print-link";
import { rscAction } from "./actions";

type Info = Awaited<ReturnType<typeof rscInfo>>;
const ONOFF = [
  { value: "1", label: "켬" },
  { value: "0", label: "끔" },
];

export function RscCard({ info, canEdit }: { info: Info; canEdit: boolean }) {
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
                  <SubmitButton variant="secondary">연결 시험</SubmitButton>
                </form>
                <form action={rscAction}>
                  <input type="hidden" name="intent" value="clear" />
                  <SubmitButton variant="secondary">
                    로그인 정보 지우기
                  </SubmitButton>
                </form>
              </div>
            )}
          </>
        ) : (
          <p className="text-xs text-[var(--muted)]">
            관제 아이디·비밀번호는 대표가 넣습니다.
          </p>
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
          <div className="flex flex-wrap gap-2">
            <SubmitButton>저장</SubmitButton>
            <PrintLink
              href="/repairs/sheet?back=/settings/techbay?tab=rsc"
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
        </ul>
      )}
    </Card>
  );
}
