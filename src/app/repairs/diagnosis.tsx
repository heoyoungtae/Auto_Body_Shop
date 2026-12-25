// 손상 진단(STD-02 5절) — 수리 건 화면 안의 부분. 줄마다 따로 저장하고, 공장장이 확인하면 견적 대기로 넘어간다.
import type { roDamage } from "@/db/schema";
import { type CarLook, cellsLabel, sideOfCells } from "@/modules/repair/body-map";
import { type BodyMark, damageSeverity, DAMAGE_KINDS, diagnosisIssues, hasSeverityBasis, isUnchecked, PAINT_LAYERS, partName, SEVERITY_LABEL, TECHBAY_METHOD_REASON } from "@/modules/repair/rules";
import { AssistForm } from "../_assist";
import { CheckGroup, NumberField, SelectField, TextAreaField, TextField } from "../_input";
import { SubmitButton } from "../_submit";
import { Badge, Card } from "../_ui";
import { PhotoStrip } from "../photo-strip";
import { confirmDiagnosisAction, damageAction, relinkDamageAction, removeDamagePhotoAction, uploadDamagePhotoAction } from "./actions";
import { canRelinkStatus } from "@/modules/repair/damage-relink";
import { CarMap } from "./car-map";
import { damageFills, damagePins, MethodLegend, PriorLegend, priorPins, viewOf, WorksText } from "./damage-map";
import { WorkPicker } from "./work-picker";
import { MethodHint } from "./method-hint";
import { circled } from "@/modules/repair/damage-text";
import { PartPicker } from "./part-picker";
import type { Aliases } from "@/modules/repair/sub-alias";

type Damage = typeof roDamage.$inferSelect;
/** 테크베이 차: 요청 줄(입고 전 확인 번호·글). 진단 줄이 어느 요청을 맡는지 고른다(대표 2026-12-06 번호 사슬) */
export type ReqPick = { no: number; text: string };
const opts = (o: Record<string, string>) => Object.entries(o).map(([value, label]) => ({ value, label }));

function DamageFields({ d, options, others, extra, car, reqs, aliases }: { d?: Damage; options: string[]; others: Damage[]; extra?: Record<string, string[]>; car?: CarLook; reqs?: ReqPick[]; aliases?: Aliases }) {
  return (
    <div className="space-y-4">
      <PartPicker initial={d ? { part: d.part, view: viewOf(d), cells: d.cells } : undefined} subPart={d?.subPart} others={damageFills(others, true)} from={d?.note?.startsWith("입고 도면에서 불러옴") ? "입고 도면" : undefined} extra={extra} car={car} aliases={aliases} />
      <div className="grid gap-4 md:grid-cols-2 2xl:grid-cols-3">
        <SelectField help="dmg.kind" name="kind" required defaultValue={d?.kind ?? "D"} options={opts(DAMAGE_KINDS)} />
        <NumberField help="dmg.size" name="sizeCm" unit="cm" min={0} max={500} defaultValue={d?.sizeCm ?? null} />
        <NumberField help="dmg.depth" name="depthMm" unit="mm" min={0} max={200} defaultValue={d?.depthMm ?? null} />
      </div>
      <div className="grid gap-4 md:grid-cols-2 2xl:grid-cols-3">
        <SelectField help="dmg.paintLayer" name="paintLayer" required defaultValue={d?.paintLayer ?? "none"} options={opts(PAINT_LAYERS)} />
        <CheckGroup
          help="dmg.flags"
          name="flags"
          options={[
            { value: "crease", label: "날카로운 꺾임·능선 변형" },
            { value: "broken", label: "찢어짐·플라스틱 파손" },
            { value: "structural", label: "보강재·프레임 의심, 간격 틀어짐" },
          ]}
          defaultChecked={[...(d?.crease ? ["crease"] : []), ...(d?.broken ? ["broken"] : []), ...(d?.structural ? ["structural"] : [])]}
        />
        <CheckGroup help="dmg.extra" name="flags" options={[{ value: "inner", label: "안쪽(내판)도 도장" }]} defaultChecked={d?.innerPanel ? ["inner"] : []} />
      </div>
      <MethodHint options={options} />
      <WorkPicker d={d} />
      <div className="grid gap-4 md:grid-cols-2 2xl:grid-cols-4">
        <TextField help="dmg.methodReason" name="methodReason" defaultValue={d?.methodReason ?? ""} />
        <SelectField
          help="dmg.calibrate"
          name="calibrate"
          defaultValue={d ? (d.calibrate ? "1" : "0") : ""}
          placeholder="차량 사양으로 자동 판단"
          options={[
            { value: "1", label: "보정 필요" },
            { value: "0", label: "보정 필요 없음" },
          ]}
        />
      </div>
      {reqs && reqs.length > 0 && (
        <>
          <input type="hidden" name="reqField" value="1" />
          <CheckGroup help="dmg.reqNos" name="reqNos" options={reqs.map((r) => ({ value: String(r.no), label: `요${r.no} ${r.text}` }))} defaultChecked={(d?.reqNos ?? []).map(String)} />
        </>
      )}
      <TextAreaField help="dmg.note" name="note" rows={2} defaultValue={d?.note ?? undefined} />
    </div>
  );
}

/** 번호 잇기만 고치기(대표 2026-12-25 "견적 항목을 바꾸는 것이 아니라 번호잇기를 수정하는 것이니 승인 없이"): 부위·맡은 요청만, 견적 줄 없는 번호는 지우기 */
function RelinkForm({ roId, d, others, car, reqs }: { roId: string; d: Damage; others: Damage[]; car?: CarLook; reqs?: ReqPick[] }) {
  return (
    <details className="mt-1">
      <summary className="cursor-pointer text-xs text-[var(--accent)]">번호 잇기 고치기</summary>
      <form action={relinkDamageAction} className="mt-2 space-y-3 rounded-md border border-[var(--line)] p-3">
        <input type="hidden" name="id" value={roId} />
        <input type="hidden" name="damageId" value={d.id} />
        <PartPicker initial={{ part: d.part, view: viewOf(d), cells: d.cells }} others={damageFills(others, true)} car={car} noSub />
        {reqs && reqs.length > 0 && (
          <>
            <input type="hidden" name="reqField" value="1" />
            <CheckGroup help="dmg.reqNos" name="reqNos" options={reqs.map((r) => ({ value: String(r.no), label: `요${r.no} ${r.text}` }))} defaultChecked={(d.reqNos ?? []).map(String)} />
          </>
        )}
        <div className="flex flex-wrap gap-2">
          <SubmitButton name="intent" value="save">
            번호 잇기 저장
          </SubmitButton>
          <SubmitButton name="intent" value="remove" variant="danger" noValidate>
            빈 번호 지우기
          </SubmitButton>
        </div>
      </form>
    </details>
  );
}

/** 부위 이름 + 자리. 칸 이름(가운데·정가운데 등)은 정책값 diagnosis.show_cells가 1일 때만, 아니면 한쪽 칸이면 '조수석 쪽 앞범퍼'처럼 쪽만(대표 2026-12-10) */
function placeOf(d: Damage, showCells: boolean): { name: string; cells: string | null } {
  const name = partName(d.part, d.subPart);
  if (showCells) return { name, cells: cellsLabel(viewOf(d), d.cells) };
  const side = /운전석|조수석/.test(name) ? null : sideOfCells(viewOf(d), d.cells);
  return { name: side ? `${side} ${name}` : name, cells: null };
}
/** 요청 방법을 그대로 쓴 줄: 요청이 근거라 '제안과 다름'·'다른 방법 사유'를 보이지 않는다 */
export const byRequest = (d: Pick<Damage, "methodReason">) => d.methodReason === TECHBAY_METHOD_REASON;

function Summary({ d, tag, showCells }: { d: Damage; tag?: string; showCells: boolean }) {
  // 사람이 아직 저장하지 않은 줄: 앱이 짐작한 손상 종류·도장 손상·정도는 감추고 '진단 전'(대표 2026-12-10 "기본값이 마치 진단한 것처럼 보인다")
  const guess = isUnchecked(d);
  const place = placeOf(d, showCells);
  return (
    <span className="inline-flex flex-wrap items-center gap-1.5 align-middle">
      <b>
        {circled(d.seq)}
        {tag && <span className="text-[var(--accent)]">·{tag}</span>} {place.name}
      </b>
      {place.cells && <span className="text-[var(--muted)]">{place.cells}</span>}
      {!guess && <span>{DAMAGE_KINDS[d.kind as keyof typeof DAMAGE_KINDS] ?? d.kind}</span>}
      {d.sizeCm != null && <span className="text-[var(--muted)]">{d.sizeCm}cm</span>}
      {!guess && d.paintLayer !== "none" && <span className="text-[var(--muted)]">{PAINT_LAYERS[d.paintLayer as keyof typeof PAINT_LAYERS]}</span>}
      {!guess && hasSeverityBasis(d) && <span className="text-[var(--muted)]">정도 {SEVERITY_LABEL[damageSeverity(d)]}</span>}
      {/* 할 작업(대표 2026-12-12 작업 체크 조합): 견적 줄이 기준이라 견적에서 줄을 고치면 저절로 따라감 */}
      <span className="inline-flex items-center gap-1 rounded-full border border-[var(--line)] px-2 py-0.5 text-xs font-medium">
        <WorksText d={d} />
      </span>
      {d.innerPanel && <Badge>안쪽(내판) 포함</Badge>}
      {d.method !== d.suggested && !byRequest(d) && <Badge tone="warn">제안과 다름</Badge>}
      {d.calibrate && <Badge tone="warn">센서 보정</Badge>}
      {guess && <span className="rounded border border-dashed border-[var(--accent)] px-1.5 text-xs text-[var(--accent)]" title="앱이 요청 글·도면으로 채운 줄입니다. 차를 보고 손상 종류·도장 손상을 고른 뒤 '이 줄 저장'을 누르면 빠집니다">진단 전</span>}
    </span>
  );
}

export function Diagnosis({ roId, status, damages, canDiagnose, canConfirm, alsoEstimate = false, options, diagNote, photos = [], canPhoto = false, subExtras, aliases, car, fresh = {}, reqs, tags = {}, marks = [], folded = false, showCells = false }: { /** 정책값 diagnosis.show_cells: 칸 이름 글 보이기 */ showCells?: boolean; /** 테크베이 요청 줄(진단 줄이 맡을 요청 고르기) */ reqs?: ReqPick[]; /** 진단 줄 id → 꼬리표(요3·추1) */ tags?: Record<string, string>; /** 입고 도면 기호(있던 흠을 그림에 겹친다) */ marks?: BodyMark[]; /** 작업이 시작돼 접어 둠(펼치면 그대로) */ folded?: boolean; /** 진단 줄마다 동시 수정 확인 표(id → 표) */ fresh?: Record<string, string>; roId: string; status: string; damages: Damage[]; canDiagnose: boolean; canConfirm: boolean; /** 간소화 simple.diag_auto: 확인하면서 견적까지 만든다 */ alsoEstimate?: boolean; options: string[]; diagNote: string | null; photos?: { damageId: string; path: string }[]; canPhoto?: boolean; subExtras?: Record<string, string[]>; /** 다른 말 → 표준 말 표(세부 부위 칸 아래 바꾸기) */ aliases?: Aliases; car?: CarLook }) {
  const editable = status === "checked" && canDiagnose;
  // 견적·작업·검사 단계: 공장장이 부위·맡은 요청(번호 잇기)만 다시 열지 않고 고친다(대표 2026-12-25)
  const relinkable = canConfirm && canRelinkStatus(status);
  // 손상 줄 사진(가까이 찍은 것): 진단부터 검사까지 붙이고 뺄 수 있다. 견적·손님 설명에 같이 쓴다
  const photoEditable = canPhoto && ["checked", "estimating", "working", "inspecting"].includes(status);
  const linePhotos = (d: Damage) => {
    const list = photos.filter((p) => p.damageId === d.id).map((p) => p.path);
    if (!list.length && !photoEditable) return null;
    return (
      <div className="mt-2">
        <PhotoStrip fields={{ id: roId, damageId: d.id }} upload={uploadDamagePhotoAction} remove={removeDamagePhotoAction} photos={list} editable={photoEditable} label={`${circled(d.seq)} ${partName(d.part, d.subPart)}`} />
      </div>
    );
  };
  const issues = diagnosisIssues(damages);
  return (
    <section id="diagnosis" className="space-y-4">
      <Card title="손상 진단" help={{ kind: "panel", id: "ro.diagnosis" }} fold={folded ? "closed" : undefined}>
        {damages.length > 0 && (
          <div className="mb-4">
            <CarMap label="진단한 손상 위치(색은 수리 방법)" fills={damageFills(damages)} pins={[...damagePins(damages), ...priorPins(marks)]} car={car} />
            <MethodLegend />
            <PriorLegend marks={marks} />
          </div>
        )}
        {damages.length ? (
          <ul className="divide-y divide-[var(--line)] text-sm">
            {damages.map((d) => (
              <li key={d.id} className="py-2">
                {editable ? (
                  <details>
                    <summary className="cursor-pointer">
                      <Summary d={d} tag={tags[d.id]} showCells={showCells} />
                    </summary>
                    <AssistForm id={`dmg-${d.id}`} action={damageAction} fresh={fresh[d.id]} className="mt-3 space-y-3 rounded-md border border-[var(--line)] p-3">
                      <input type="hidden" name="id" value={roId} />
                      <input type="hidden" name="damageId" value={d.id} />
                      <DamageFields d={d} options={options} others={damages.filter((x) => x.id !== d.id)} extra={subExtras} car={car} reqs={reqs} aliases={aliases} />
                      <div className="flex flex-wrap gap-2">
                        <SubmitButton name="intent" value="save">
                          이 줄 저장
                        </SubmitButton>
                        <SubmitButton name="intent" value="remove" variant="danger" noValidate>
                          이 줄 지우기
                        </SubmitButton>
                      </div>
                    </AssistForm>
                  </details>
                ) : (
                  <>
                    <Summary d={d} tag={tags[d.id]} showCells={showCells} />
                    {((d.methodReason && !byRequest(d)) || d.note) && <p className="mt-0.5 text-xs text-[var(--muted)]">{[d.methodReason && !byRequest(d) && `다른 방법 사유: ${d.methodReason}`, d.note].filter(Boolean).join(" · ")}</p>}
                    {relinkable && <RelinkForm roId={roId} d={d} others={damages.filter((x) => x.id !== d.id)} car={car} reqs={reqs} />}
                  </>
                )}
                {linePhotos(d)}
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-sm text-[var(--muted)]">아직 진단한 손상이 없습니다{editable ? ". 아래에서 부위를 넣으세요" : ""}.</p>
        )}
        {editable && (
          <details className="mt-3" open={!damages.length}>
            <summary className="cursor-pointer text-sm font-semibold text-[var(--accent)]">+ 손상 부위 넣기</summary>
            <AssistForm id={`dmg-new-${roId}`} action={damageAction} className="mt-3 space-y-3 rounded-md border border-[var(--line)] p-3">
              <input type="hidden" name="id" value={roId} />
              <DamageFields options={options} others={damages} extra={subExtras} car={car} reqs={reqs} aliases={aliases} />
              <SubmitButton name="intent" value="save">
                넣기
              </SubmitButton>
            </AssistForm>
          </details>
        )}
      </Card>
      {status === "checked" && (
        <Card title="공장장 확인" help={{ kind: "panel", id: "ro.diagConfirm" }}>
          {issues.length ? (
            <div className="mb-3 rounded-md border border-[var(--warn)] bg-[var(--warn-soft)] px-3 py-2.5 text-sm">
              <p className="font-semibold text-[var(--warn)]">아직 확인할 수 없습니다({issues.length}건)</p>
              <ul className="mt-1 space-y-0.5">
                {issues.map((i) => (
                  <li key={i.msg}>⚠ {i.msg}</li>
                ))}
              </ul>
            </div>
          ) : (
            <p className="mb-3 rounded-md border border-[var(--line)] bg-[var(--ok-soft)] px-3 py-2 text-sm text-[var(--ok)]">진단이 갖춰졌습니다. 공장장이 확인하면 견적으로 넘어갑니다.</p>
          )}
          {canConfirm ? (
            <AssistForm id={`diag-ok-${roId}`} action={confirmDiagnosisAction} className="space-y-3">
              <input type="hidden" name="id" value={roId} />
              {alsoEstimate && <input type="hidden" name="then" value="estimate" />}
              <TextAreaField help="dmg.confirmNote" name="diagNote" rows={2} />
              <SubmitButton>{alsoEstimate ? "진단 확인하고 견적 쓰기" : "진단 확인 → 견적으로"}</SubmitButton>
            </AssistForm>
          ) : (
            <p className="text-sm text-[var(--muted)]">공장장(또는 대표)이 확인합니다.</p>
          )}
        </Card>
      )}
      {(status === "estimating" || status === "working") && (
        <Card title="공장장 확인" help={{ kind: "panel", id: "ro.diagConfirm" }}>
          <p className="text-sm">
            <Badge tone="ok">진단 확인됨</Badge> {diagNote}
          </p>
          {canConfirm ? (
            <form action={confirmDiagnosisAction} className="mt-2 space-y-2">
              <input type="hidden" name="id" value={roId} />
              <input type="hidden" name="intent" value="reopen" />
              <SubmitButton variant="secondary">진단 다시 열기(고치기)</SubmitButton>
            </form>
          ) : null}
        </Card>
      )}
    </section>
  );
}
