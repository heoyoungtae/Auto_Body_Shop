// 설정 › 테크베이 › 연결 '주소'(대표 2026-12-12 "주소가 바뀌면 바로 대처, 앱이 스스로"):
// 상품화 데이터 주소·요청 경로(관제 경로 포함), 자동 대처 기준, 마지막 진단, 확인 기다리는 후보.
// 관제 주소 자체는 관제시스템 탭(아이디·비밀번호와 같은 곳)에서 고친다.
import { PATH_INFO, PATHS, type Sys, TB_API_DEFAULT } from "@/modules/partner/endpoints";
import type { endpointInfo } from "@/modules/partner/endpoint-guard";
import { seoulDateTime } from "@/modules/platform/time";
import { CheckGroup, NumberField, TextField } from "../../_input";
import { SubmitButton } from "../../_submit";
import { Badge, Card } from "../../_ui";
import { endpointAction } from "./actions";

type Info = Awaited<ReturnType<typeof endpointInfo>>;
const NAME: Record<Sys, string> = { tb: "상품화 앱", rsc: "관제" };

export function AddrCard({ info, canEdit, canRun }: { info: Info; canEdit: boolean; canRun: boolean }) {
  const { ep, state, now } = info;
  return (
    <Card title="주소" help={{ kind: "panel", id: "tb.addr" }}>
      <div className="space-y-3 text-sm">
        {(["tb", "rsc"] as Sys[]).map((sys) => {
          const st = state[sys] ?? {};
          return (
            <div key={sys} className="space-y-1">
              <p className="flex flex-wrap items-baseline gap-2">
                <span className="font-medium">{NAME[sys]}</span>
                {st.held ? <Badge tone="danger">멈춤</Badge> : st.candidate ? <Badge tone="warn">확인 기다림</Badge> : <Badge tone="ok">정상</Badge>}
                <span className="break-all text-xs text-[var(--muted)]">{now[sys].base}</span>
              </p>
              {st.held && <p className="text-xs text-[var(--danger)]">보내기 멈춤(모아 둠): {st.held.why}</p>}
              {st.diag && (
                <details className="text-xs">
                  <summary className="cursor-pointer text-[var(--muted)]">
                    마지막 진단 {seoulDateTime(st.diag.at)} · {st.diag.verdict}
                  </summary>
                  <ul className="mt-1 space-y-0.5">
                    {st.diag.rows.map((r, i) => (
                      <li key={i}>
                        {r.ok === true ? "✓" : r.ok === false ? "✕" : "·"} {r.step}: {r.msg}
                      </li>
                    ))}
                  </ul>
                </details>
              )}
              {st.prev && (
                <p className="text-xs text-[var(--muted)]">
                  마지막으로 바꾼 것 {seoulDateTime(st.prev.at)}: {st.prev.to}
                  {st.probation ? " · 보내기는 한 건 먼저 확인 중" : ""}
                </p>
              )}
              {st.candidate && (
                <div className="rounded-md border border-[var(--warn)] p-2 text-xs">
                  <p>
                    후보: {st.candidate.base ?? ""}
                    {Object.entries(st.candidate.paths ?? {}).map(([k, v]) => ` ${PATH_INFO[sys][k]?.label ?? k} → ${v}`)}
                  </p>
                  <p className="text-[var(--muted)]">{st.candidate.why}</p>
                  {canEdit && (
                    <form action={endpointAction} className="mt-1" data-confirm={`${NAME[sys]} 주소·경로를 이 후보로 바꿀까요? 바꾼 이력에 남고 되돌릴 수 있습니다`}>
                      <input type="hidden" name="intent" value="use" />
                      <input type="hidden" name="sys" value={sys} />
                      <SubmitButton variant="secondary">이 후보로 바꾸기</SubmitButton>
                    </form>
                  )}
                </div>
              )}
            </div>
          );
        })}
        {canRun && (
          <form action={endpointAction}>
            <input type="hidden" name="intent" value="check" />
            <SubmitButton variant="secondary">지금 진단</SubmitButton>
          </form>
        )}
        {canEdit && (
          <details>
            <summary className="cursor-pointer text-[var(--accent)]">주소·경로·자동 대처 기준 고치기</summary>
            <form action={endpointAction} className="mt-2 space-y-2">
              <input type="hidden" name="intent" value="save" />
              <TextField help="ep.tbApi" name="tbApi" type="url" defaultValue={ep.tb.api ?? ""} placeholder={TB_API_DEFAULT} />
              <p className="text-xs text-[var(--muted)]">경로는 비워 두면 처음 값을 씁니다. {"{id}"} 같은 칸은 그대로 둡니다.</p>
              {(["tb", "rsc"] as Sys[]).map((sys) => (
                <fieldset key={sys} className="space-y-1">
                  <legend className="text-xs font-medium">{NAME[sys]} 요청 경로</legend>
                  <div className="grid gap-x-3 sm:grid-cols-2">
                    {Object.keys(PATHS[sys]).map((k) => (
                      <TextField key={k} help={sys === "tb" ? "ep.tbPath" : "ep.rscPath"} label={PATH_INFO[sys][k].label} name={`${sys}.${k}`} defaultValue={(sys === "tb" ? ep.tb.paths : ep.rsc.paths)?.[k] ?? ""} placeholder={PATHS[sys][k]} />
                    ))}
                  </div>
                </fieldset>
              ))}
              <div className="flex flex-wrap items-end gap-3">
                <CheckGroup help="ep.on" name="on" options={[{ value: "on", label: "스스로 찾아 바꾸기" }]} defaultChecked={ep.auto.on ? ["on"] : []} />
                <TextField help="ep.allow" name="allow" defaultValue={ep.auto.allow} />
                <NumberField help="ep.perDay" name="perDay" defaultValue={ep.auto.perDay} min={0} max={20} unit="번" />
                <NumberField help="ep.rollbackMin" name="rollbackMin" defaultValue={ep.auto.rollbackMin} min={5} max={240} unit="분" />
                <NumberField help="ep.scanHours" name="scanHours" defaultValue={ep.auto.scanHours} min={0} max={24} unit="시간" />
              </div>
              <SubmitButton variant="secondary">저장</SubmitButton>
            </form>
          </details>
        )}
      </div>
    </Card>
  );
}
