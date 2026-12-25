// 설정 › 작업·검사 기준 › 파츠×작업(대표 2026-12-05). 견적 줄 → 관제 파츠 짝, (파츠·줄 종류) → 작업 칸, 학습 기준,
// 지금 학습·새 기준 소급·이전 방식 되돌리기. 고친 값 > 학습 값(최소 표본 이상) > 이름 규칙.
import Link from "@/app/_link";
import { partLabel } from "@/modules/repair/body-map";
import {
  CELL_CHECK_EVERY,
  KIND_LABEL,
  PART_TASKS,
  RSC_PARTS,
  SMALL_LABEL,
  SMALL_WORDS,
  partOf,
  tasksOf,
  type LineKind,
  type PartsTaskCfg,
} from "@/modules/repair/parts-task";
import { processLabel } from "@/modules/repair/work-rules";
import { DEFAULT_SHEET_ONLY } from "@/modules/repair/parts-task";
import { PERSON_ROLES, ROLE_LABEL } from "@/modules/auth/roles";
import { seoulDateTime } from "@/modules/platform/time";
import { AssistForm } from "../../_assist";
import { CheckGroup, MiniSelect, NumberField, SelectField, TextField } from "../../_input";
import { TIME_OPTIONS } from "@/modules/staff/leave-rules";
import { HelpButton } from "../../_help-drawer";
import { SubmitButton } from "../../_submit";
import { AheadFields } from "./ahead-fields";
import { Badge, Card } from "../../_ui";
import {
  convertPartsAction,
  learnPartsAction,
  revertPartsAction,
  savePartsTaskAction,
} from "./actions";

const FROM = { set: "고침", learned: "학습", rule: "규칙" } as const;
const KINDS: LineKind[] = ["detach", "part", "sheet", "paint"];

export function keyLabel(key: string) {
  const [part, small] = key.split(":");
  const p = part === "-" ? "부위 없음" : partLabel(part);
  return small ? `${p} · ${SMALL_LABEL[small] ?? small}` : p;
}

export function PartsTaskCard({
  cfg,
  canEdit,
  on,
  conv,
  backups,
  left,
}: {
  cfg: PartsTaskCfg;
  canEdit: boolean;
  on: boolean;
  conv: { at: string | null; n: number; revertedAt: string | null };
  backups: number;
  left: number;
}) {
  const keys = [
    ...new Set([...Object.keys(cfg.learned.parts), ...Object.keys(cfg.parts)]),
  ].sort((a, b) => keyLabel(a).localeCompare(keyLabel(b), "ko"));
  const partOpts = RSC_PARTS.map((p) => ({ value: p, label: p }));
  return (
    <div className="space-y-4">
      <Card
        title="파츠×작업 공정"
        help={{ kind: "panel", id: "set.wbParts" }}
        actions={
          <Badge tone={on ? "ok" : "warn"}>{on ? "켜짐" : "꺼짐"}</Badge>
        }
      >
        <p className="text-sm text-[var(--muted)]">
          켜고 끄기는{" "}
          <Link
            href="/settings/simplify"
            className="text-[var(--accent)] hover:underline"
          >
            설정 › 간소화
          </Link>{" "}
          &apos;파츠×작업 공정&apos;입니다. 학습:{" "}
          {cfg.learned.at
            ? `${seoulDateTime(new Date(cfg.learned.at))} · 테크베이 차 ${cfg.learned.cars}대`
            : "아직 안 함"}
          .
        </p>
        {canEdit && (
          <form action={learnPartsAction} className="mt-2">
            <SubmitButton variant="secondary">지금 학습</SubmitButton>
          </form>
        )}
      </Card>
      {canEdit ? (
        <AssistForm
          id="wb-parts"
          action={savePartsTaskAction}
          className="space-y-4"
        >
          <Card
            title="견적 줄 → 관제 파츠"
            help={{ kind: "panel", id: "set.wbParts" }}
          >
            {!keys.length && (
              <p className="text-sm text-[var(--muted)]">
                학습한 짝이 아직 없습니다. 관제 기록이 쌓이고 &apos;지금
                학습&apos;을 누르면 나옵니다. 그 전에는 이름 규칙으로 나눕니다.
              </p>
            )}
            {!!keys.length && (
              <div className="overflow-x-auto">
                <table className="text-sm">
                  <thead>
                    <tr className="border-b border-[var(--line)] text-left text-xs text-[var(--muted)]">
                      <th className="py-1.5 pr-3 font-medium">견적 부위</th>
                      <th className="py-1.5 pr-3 font-medium">지금</th>
                      <th className="py-1.5 pr-3 font-medium">
                        {cfg.useLearned ? "학습" : "학습 제안"}(차 수·비율)
                      </th>
                      <th className="py-1.5 pr-2 font-medium">고치기</th>
                    </tr>
                  </thead>
                  <tbody>
                    {keys.map((k) => {
                      const now = partOf(k, cfg);
                      const l = cfg.learned.parts[k];
                      return (
                        <tr
                          key={k}
                          className="border-b border-[var(--line)] last:border-0"
                        >
                          <td className="py-1 pr-3 whitespace-nowrap">
                            {keyLabel(k)}
                          </td>
                          <td className="py-1 pr-3 whitespace-nowrap">
                            {now.part}{" "}
                            <span className="text-xs text-[var(--muted)]">
                              {FROM[now.from]}
                            </span>
                          </td>
                          <td className="py-1 pr-3 text-xs text-[var(--muted)]">
                            {l ? `${l.part} · ${l.n}대 · ${l.share}%` : "-"}
                          </td>
                          <td className="py-1 pr-2">
                            <MiniSelect
                              help="wb.ptPart"
                              name={`p_${k}`}
                              defaultValue={cfg.parts[k] ?? ""}
                              placeholder={cfg.useLearned ? "학습·규칙대로" : "규칙대로"}
                              options={partOpts}
                            />
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </Card>
          <Card
            title="파츠·줄 종류 → 작업 칸"
            help={{ kind: "panel", id: "set.wbParts" }}
          >
            <p className="mb-2 text-xs text-[var(--muted)]">
              체크한 작업 칸을 만듭니다. 학습·규칙과 같으면 저장해도
              &apos;고침&apos;이 되지 않고 학습을 계속 따라갑니다. 외주·보정은
              차 단위 칸 하나입니다.
            </p>
            <div className="overflow-x-auto">
              <table className="text-sm">
                <thead>
                  <tr className="border-b border-[var(--line)] text-left text-xs text-[var(--muted)]">
                    <th className="py-1.5 pr-3 font-medium">파츠</th>
                    <th className="py-1.5 pr-3 font-medium">
                      줄 종류{" "}
                      <HelpButton
                        topic={{
                          kind: "field",
                          id: "wb.ptTask",
                          label: "작업 칸",
                        }}
                        name="wb-pt-task"
                      />
                    </th>
                    {PART_TASKS.map((t) => (
                      <th
                        key={t}
                        className="px-1.5 py-1.5 text-center font-medium"
                      >
                        {processLabel(t)}
                      </th>
                    ))}
                    <th className="py-1.5 pl-2 font-medium">근거</th>
                  </tr>
                </thead>
                <tbody>
                  {RSC_PARTS.flatMap((p) =>
                    KINDS.map((kind, i) => {
                      const now = tasksOf(p, kind, cfg);
                      const l = cfg.learned.tasks[`${p}|${kind}`];
                      return (
                        <tr
                          key={`${p}|${kind}`}
                          className={
                            i === 0 ? "border-t border-[var(--line)]" : ""
                          }
                        >
                          <td className="py-0.5 pr-3 font-medium whitespace-nowrap">
                            {i === 0 ? p : ""}
                          </td>
                          <td className="py-0.5 pr-3 whitespace-nowrap">
                            {KIND_LABEL[kind]}
                          </td>
                          {PART_TASKS.map((t) => (
                            <td key={t} className="px-1.5 py-0.5 text-center">
                              <input
                                type="checkbox"
                                data-assist="grid"
                                name={`t_${p}|${kind}`}
                                value={t}
                                defaultChecked={now.tasks.includes(t)}
                                aria-label={`${p} ${KIND_LABEL[kind]} ${processLabel(t)}`}
                                className="h-4 w-4"
                              />
                            </td>
                          ))}
                          <td className="py-0.5 pl-2 text-xs whitespace-nowrap text-[var(--muted)]">
                            {FROM[now.from]}
                            {l ? ` · ${l.n}대` : ""}
                          </td>
                        </tr>
                      );
                    }),
                  )}
                </tbody>
              </table>
            </div>
          </Card>
          <Card
            title="학습·알림 기준"
            help={{ kind: "panel", id: "set.wbParts" }}
          >
            <div className="grid gap-3 sm:grid-cols-3">
              <NumberField
                help="wb.ptMin"
                name="minSamples"
                unit="대"
                min={1}
                max={50}
                defaultValue={cfg.minSamples}
              />
              <NumberField
                help="wb.ptShare"
                name="taskShare"
                unit="%"
                min={10}
                max={100}
                defaultValue={cfg.taskShare}
              />
              <NumberField
                help="wb.ptClaim"
                name="claimAlertHours"
                unit="시간"
                min={0}
                max={72}
                defaultValue={cfg.claimAlertHours}
              />
              {(["common", "rscOnly"] as const).map((k) => (
                <SelectField
                  key={k}
                  help={k === "common" ? "wb.statCommon" : "wb.statRscOnly"}
                  name={`stat_${k}`}
                  defaultValue={cfg.stats[k] ? "1" : "0"}
                  options={[
                    { value: "1", label: "켬" },
                    { value: "0", label: "끔" },
                  ]}
                />
              ))}
              <SelectField
                help="wb.detachKinds"
                name="detachKinds"
                defaultValue={cfg.detachKinds.join(",")}
                options={[
                  { value: "detach,part", label: "탈부착·부품 교환" },
                  { value: "detach", label: "탈부착만" },
                ]}
              />
              <SelectField
                help="wb.useLearned"
                name="useLearned"
                defaultValue={cfg.useLearned ? "1" : "0"}
                options={[
                  { value: "0", label: "기준만 씀(배운 짝은 제안으로만)" },
                  { value: "1", label: "배운 짝도 씀" },
                ]}
              />
              <SelectField
                help="wb.panelBody"
                name="panelBody"
                defaultValue={cfg.panelBody ? "1" : "0"}
                options={[
                  { value: "1", label: "판 줄 차체·범퍼, 램프 줄 기타 부품(배운 짝 안 씀)" },
                  { value: "0", label: "판·램프 줄도 배운 짝 씀" },
                ]}
              />
              <SelectField
                help="wb.allDetach"
                name="allDetach"
                defaultValue={cfg.allDetach ? "1" : "0"}
                options={[
                  { value: "1", label: "파츠 2개 이상이면 모든 파츠 탈거·장착" },
                  { value: "0", label: "탈부착 줄 있는 파츠만" },
                ]}
              />
              <SelectField
                help="wb.bodyAutoOn"
                name="bodyAutoOn"
                defaultValue={cfg.bodyAuto.on ? "1" : "0"}
                options={[
                  { value: "1", label: "차체 탈거·장착 자동(다른 파츠 칸으로 채움)" },
                  { value: "0", label: "차체 탈거·장착도 사람이 누름" },
                ]}
              />
              <SelectField
                help="wb.bodyAutoSend"
                name="bodyAutoSend"
                defaultValue={cfg.bodyAuto.send ? "1" : "0"}
                options={[
                  { value: "1", label: "테크베이 차는 그 순간 관제에도 보냄" },
                  { value: "0", label: "관제로 보내지 않음" },
                ]}
              />
              <SelectField
                help="wb.exPaintOnly"
                name="exPaintOnly"
                defaultValue={cfg.exPaintOnly !== false ? "1" : "0"}
                options={[
                  { value: "1", label: "교환한 그 부품만 칠하면 도장만(샌딩 없음)" },
                  { value: "0", label: "도장 줄이면 늘 샌딩·도장" },
                ]}
              />
              <TextField
                help="wb.sheetOnly"
                name="sheetOnly"
                defaultValue={(cfg.sheetOnly ?? DEFAULT_SHEET_ONLY).join(", ")}
              />
              <SelectField
                help="wb.ownParts"
                name="ownParts"
                defaultValue={cfg.ownParts ? "1" : "0"}
                options={[
                  { value: "1", label: "떼는·교환 줄 부품은 따로 파츠로" },
                  { value: "0", label: "관제 파츠(없으면 차체)에만" },
                ]}
              />
              <TextField
                help="wb.notBumper"
                name="notBumper"
                defaultValue={cfg.notBumper.join(", ")}
              />
              <SelectField
                help="wb.appOnly"
                name="appOnly"
                defaultValue={cfg.appOnly ? "1" : "0"}
                options={[
                  { value: "1", label: "앱만으로 남김" },
                  { value: "0", label: "관제대로 지움" },
                ]}
              />
              <SelectField
                help="wb.rscOnlyMark"
                name="rscOnlyMark"
                defaultValue={cfg.rscOnlyMark ? "1" : "0"}
                options={[
                  { value: "1", label: "관제만 칸 표시" },
                  { value: "0", label: "표시 안 함" },
                ]}
              />
            </div>
          </Card>
          <Card
            title="작업 시간 재기"
            help={{ kind: "panel", id: "set.wbHours" }}
          >
            <div className="flex flex-wrap items-end gap-3">
              <SelectField
                help="wb.hoursOn"
                name="hoursOn"
                defaultValue={cfg.hours.on ? "1" : "0"}
                options={[
                  { value: "1", label: "작업자 출퇴근 안만 잼" },
                  { value: "0", label: "시작~끝 그대로 잼" },
                ]}
              />
              <SelectField help="wb.hoursStart" name="hoursStart" defaultValue={cfg.hours.start} options={TIME_OPTIONS} />
              <SelectField help="wb.hoursEnd" name="hoursEnd" defaultValue={cfg.hours.end} options={TIME_OPTIONS} />
              <SelectField
                help="wb.holidayWork"
                name="holidayWork"
                defaultValue={cfg.hours.holidayWork ?? "schedule"}
                options={[
                  { value: "schedule", label: "휴일 출근: 영업일처럼 업무 시간 안" },
                  { value: "approved", label: "휴일 출근: 승인된 휴일근무만" },
                ]}
              />
              <SelectField
                help="wb.offDayPay"
                name="offDayPay"
                defaultValue={cfg.hours.offDayPay ?? "base"}
                options={[
                  { value: "base", label: "토요일 출근 급여: 기본급 포함(연장 지시만 연장)" },
                  { value: "overtime", label: "토요일 출근 급여: 모두 연장근로" },
                  { value: "holiday", label: "토요일 출근 급여: 휴일근로" },
                ]}
              />
              <SelectField
                help="wb.otOrderFull"
                name="otOrderFull"
                defaultValue={cfg.hours.otOrderFull === false ? "0" : "1"}
                options={[
                  { value: "1", label: "연장 지시: 일찍 퇴근해도 지시 시간 전체" },
                  { value: "0", label: "연장 지시: 실제 퇴근까지만" },
                ]}
              />
            </div>
            {/* 휴게(대표 2026-12-17): 점심·저녁(연장근로 때)·오전·오후. 비우면 없음. 작업 시간에서 뺀다 */}
            <div className="mt-3 grid gap-2 sm:grid-cols-2">
              {(
                [
                  ["점심", "breakStart", "breakEnd", "wb.breakStart", "wb.breakEnd"],
                  ["저녁(연장근로 때)", "dinnerStart", "dinnerEnd", "wb.dinnerStart", "wb.dinnerEnd"],
                  ["오전 휴게", "amStart", "amEnd", "wb.amStart", "wb.amEnd"],
                  ["오후 휴게", "pmStart", "pmEnd", "wb.pmStart", "wb.pmEnd"],
                ] as const
              ).map(([label, a, b, ha, hb]) => (
                <fieldset key={a} className="flex flex-wrap items-end gap-2 rounded-md border border-[var(--line)] px-3 pb-2 pt-1">
                  <legend className="px-1 text-xs text-[var(--muted)]">{label}</legend>
                  <SelectField help={ha} name={a} defaultValue={cfg.hours[a] ?? ""} placeholder="없음" options={TIME_OPTIONS} />
                  <SelectField help={hb} name={b} defaultValue={cfg.hours[b] ?? ""} placeholder="없음" options={TIME_OPTIONS} />
                </fieldset>
              ))}
            </div>
          </Card>
          <Card
            title="작업 보드 정체 구간"
            help={{ kind: "panel", id: "set.wbJam" }}
          >
            <div className="flex flex-wrap items-end gap-3">
              <SelectField
                help="wb.jamOn"
                name="jamOn"
                defaultValue={cfg.jam.on ? "1" : "0"}
                options={[
                  { value: "1", label: "배경색으로 보임" },
                  { value: "0", label: "보이지 않음" },
                ]}
              />
              <NumberField help="wb.jamWarnH" name="jamWarnMin" unit="분" min={10} max={2880} defaultValue={cfg.jam.warnMin} />
              <NumberField help="wb.jamJamH" name="jamJamMin" unit="분" min={10} max={4320} defaultValue={cfg.jam.jamMin} />
              <NumberField help="wb.jamWarnCells" name="jamWarnCells" unit="칸" min={0} max={99} defaultValue={cfg.jam.warnCells} />
              <NumberField help="wb.jamJamCells" name="jamJamCells" unit="칸" min={0} max={99} defaultValue={cfg.jam.jamCells} />
            </div>
          </Card>
          <Card title="공정 칸 확인" help={{ kind: "panel", id: "set.wbCellCheck" }}>
            <input type="hidden" name="ccForm" value="1" />
            <div className="flex flex-wrap items-end gap-3">
              <SelectField
                help="wb.ccBand"
                name="ccBand"
                defaultValue={cfg.cellCheck.band ? "1" : "0"}
                options={[
                  { value: "1", label: "작업 공정 화면 위 띠 보임" },
                  { value: "0", label: "띠 보이지 않음" },
                ]}
              />
              <SelectField
                help="wb.ccEvery"
                name="ccEvery"
                defaultValue={String(cfg.cellCheck.everyMin)}
                options={CELL_CHECK_EVERY.map((m) => ({ value: String(m), label: m < 60 ? `${m}분마다` : `${m / 60}시간마다` }))}
              />
              <CheckGroup
                help="wb.ccItems"
                name="ccItems"
                options={[
                  { value: "missing", label: "견적엔 있는데 칸이 없음" },
                  { value: "extra", label: "견적·설정 기준 변경으로 빠진 작업(시작 전)" },
                  { value: "startedExtra", label: "견적·설정 기준 변경으로 빠진 작업인데 시작한 칸" },
                ]}
                defaultChecked={[...(cfg.cellCheck.missing ? ["missing"] : []), ...(cfg.cellCheck.extra ? ["extra"] : []), ...(cfg.cellCheck.startedExtra ? ["startedExtra"] : [])]}
              />
              <CheckGroup
                help="wb.ccNotify"
                name="ccNotify"
                options={PERSON_ROLES.map((r) => ({ value: r, label: ROLE_LABEL[r] }))}
                defaultChecked={cfg.cellCheck.notify}
              />
              <TextField help="wb.ccKeep" name="ccKeep" defaultValue={cfg.cellCheck.keep.join(", ")} placeholder="없음" />
            </div>
          </Card>
          <Card title="앞 공정 기준" help={{ kind: "panel", id: "set.wbAhead" }}>
            <AheadFields ahead={cfg.ahead} />
          </Card>
          <Card title="작은 부품 낱말" help={{ kind: "panel", id: "set.wbSmall" }}>
            <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
              {Object.keys(SMALL_WORDS).map((k) => (
                <TextField key={k} help="wb.smallWords" label={SMALL_LABEL[k] ?? k} name={`small_${k}`} defaultValue={(cfg.small[k] ?? []).join(", ")} placeholder="찾지 않음" />
              ))}
              <TextField help="wb.smallNot" label="작은 부품 아닌 말" name="small_not" defaultValue={(cfg.small.not ?? []).join(", ")} placeholder="없음" />
            </div>
          </Card>
          <SubmitButton>저장</SubmitButton>
        </AssistForm>
      ) : (
        <p className="text-sm text-[var(--muted)]">
          바꾸는 것은 대표가 합니다. 최소 표본 {cfg.minSamples}대 · 작업 넣는
          비율 {cfg.taskShare}% · 안 잡은 칸 알림 {cfg.claimAlertHours}시간 · 파츠 2개 이상이면 모든 파츠 탈거·장착 {cfg.allDetach ? "만듦" : "안 만듦"} · 차체 탈거·장착 {cfg.bodyAuto.on ? `자동${cfg.bodyAuto.send ? "(관제에도 보냄)" : ""}` : "사람이 누름"} · 교환한 부품 도장 {cfg.exPaintOnly !== false ? "도장만" : "샌딩·도장"} · 도장 없는 판금 {(cfg.sheetOnly ?? DEFAULT_SHEET_ONLY).length ? "판금만" : "판금·샌딩"} · 떼는·교환 줄 부품 {cfg.ownParts ? "따로 파츠" : "관제 파츠에"} · 탈부착으로 보는 견적 줄 {cfg.detachKinds.includes("part") ? "탈부착·부품 교환" : "탈부착만"} ·
          작업 보드 정체 구간 {cfg.jam.on ? `주의 ${cfg.jam.warnMin}분·${cfg.jam.warnCells}칸, 정체 ${cfg.jam.jamMin}분·${cfg.jam.jamCells}칸` : "안 보임"} ·
          앞 공정 기준 {cfg.ahead.on ? `${cfg.ahead.unstarted === "block" ? "시작 전이면 막음" : "시작 전이면 알림"}, ${cfg.ahead.started === "ask" ? "작업 중이면 대신 끝내고 시작 물음" : cfg.ahead.started === "block" ? "작업 중이면 막음" : "작업 중이면 알림"}` : "보지 않음"} ·
          작업 시간 {cfg.hours.on ? `작업자 출근~퇴근 안만(기록 없는 날 0, 업무 시간 ${cfg.hours.start}~${cfg.hours.end}${[["점심", cfg.hours.breakStart, cfg.hours.breakEnd], ["저녁", cfg.hours.dinnerStart, cfg.hours.dinnerEnd], ["오전", cfg.hours.amStart, cfg.hours.amEnd], ["오후", cfg.hours.pmStart, cfg.hours.pmEnd]].filter(([, a]) => a).map(([n, a, b]) => `, ${n} ${a}~${b}`).join("")}, 겹친 칸도 칸마다)` : "시작~끝 그대로"}.
        </p>
      )}
      <Card
        title="새 기준 소급·이전 방식 되돌리기"
        help={{ kind: "panel", id: "set.wbPartsConvert" }}
      >
        <p className="text-sm">
          예전 방식 작업 지시서 {left}건 남음 · 소급 {conv.n}건
          {conv.at ? `(끝 ${seoulDateTime(new Date(conv.at))})` : ""} · 백업{" "}
          {backups}건
          {conv.revertedAt
            ? ` · 되돌림 ${seoulDateTime(new Date(conv.revertedAt))}`
            : ""}
        </p>
        {canEdit && (
          <div className="mt-2 flex flex-wrap gap-2">
            {left > 0 && (
              <form action={convertPartsAction}>
                <SubmitButton variant="secondary">새 기준 소급</SubmitButton>
              </form>
            )}
            {backups > 0 && (
              <form action={revertPartsAction}>
                <SubmitButton variant="secondary">
                  이전 방식으로 되돌리기
                </SubmitButton>
              </form>
            )}
          </div>
        )}
      </Card>
    </div>
  );
}
