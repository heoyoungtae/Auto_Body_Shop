// 설정 › 견적 기준 › 수리 방법(대표 2026-12-12 수리 방법 → 작업 체크 조합, "나눠 칠함이 낫다. 진행하라").
// 작업(탈부착·판금·교환·도장·부분 도장)마다 켬·이름·색. 진단 번호의 수리 방법은 체크한 작업을 이은 것이고, 견적 줄이 기준이다.
// 외주 진단 후 결정·수리 안 함은 작업과 섞지 않는 결정이라 따로(켬·이름·색). 예전 '새 방법 더하기'·'하는 일'은 없앴다.
import { DEFAULT_LOOK, HI_MAX, HI_MIN, INK_BAND_NAMES, INK_BANDS, LOOK_SHAPES, PROGRESS_KEYS, PROGRESS_NAMES, type MethodsCfg } from "@/modules/repair/method-reg";
import { MiniSelect } from "../../_input";
import { DEFAULT_WORK_DEFS, WORK_DEFAULTS, WORK_LINES, WORK_MEANING } from "@/modules/repair/works";
import type { FieldHelpKey } from "@/modules/help/fields";
import { HelpButton } from "../../_help-drawer";
import { SubmitButton } from "../../_submit";
import { Card } from "../../_ui";
import { PinIcon } from "../../repairs/car-map";
import { saveMethodsAction } from "./actions";

const cell = "px-2 py-1.5 align-middle";
const Head = ({ id, label, right }: { id: FieldHelpKey; label: string; right?: boolean }) => (
  <th className={`${cell} ${right ? "text-right" : "text-left"} font-medium`}>
    <span className="inline-flex items-center gap-1">
      {label}
      <HelpButton topic={{ kind: "field", id }} name={label} />
    </span>
  </th>
);
const shapeOpts = Object.entries(LOOK_SHAPES).map(([value, label]) => ({ value, label }));
const swatchOpts = [
  { value: "circle", label: "원" },
  { value: "square", label: "네모" },
];
const nameBox = "h-9 w-full min-w-32 rounded-md border border-[var(--line-strong)] bg-[var(--surface)] px-2";

export function MethodsTab({ cfg, use, canEdit }: { cfg: MethodsCfg; use: Record<string, number>; canEdit: boolean }) {
  const dis = !canEdit;
  const works = cfg.works ?? DEFAULT_WORK_DEFS;
  const look = cfg.look ?? DEFAULT_LOOK;
  const decisions = cfg.defs.filter((d) => d.key === "outsource" || d.key === "none");
  const title = `할 작업 · 켬 ${works.filter((w) => w.on).length}/${works.length}`;
  return (
    <form action={saveMethodsAction} className="space-y-4">
      <Card title={title} help={{ kind: "panel", id: "set.methods" }} actions={canEdit ? <SubmitButton>저장</SubmitButton> : undefined}>
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="text-xs text-[var(--muted)]">
              <tr>
                <Head id="method.on" label="켬" />
                <Head id="method.work" label="작업" />
                <Head id="method.name" label="이름" />
                <Head id="method.color" label="색" />
                <Head id="method.lines" label="이 작업으로 보는 견적 줄" />
              </tr>
            </thead>
            <tbody>
              {works.map((w) => (
                <tr key={w.key} className={`border-t border-[var(--line)] ${w.on ? "" : "opacity-60"}`}>
                  <td className={cell}>
                    <input type="hidden" name="wkeys" value={w.key} />
                    <input data-assist="grid" type="checkbox" name={`won_${w.key}`} defaultChecked={w.on} disabled={dis} aria-label={`${w.name} 켜기`} className="size-5" />
                  </td>
                  <td className={cell}>{WORK_MEANING[w.key]}</td>
                  <td className={cell}>
                    <input data-assist="grid" name={`wname_${w.key}`} defaultValue={w.name} disabled={dis} maxLength={20} aria-label="이름" className={nameBox} />
                    {w.name !== WORK_DEFAULTS[w.key].name && <div className="text-xs text-[var(--muted)]">처음 이름: {WORK_DEFAULTS[w.key].name}</div>}
                  </td>
                  <td className={cell}>
                    <input data-assist="grid" type="color" name={`wcolor_${w.key}`} defaultValue={w.color} disabled={dis} aria-label="색" className="h-9 w-12 rounded-md border border-[var(--line-strong)] bg-transparent" />
                  </td>
                  <td className={`${cell} text-xs text-[var(--muted)]`}>{WORK_LINES[w.key]}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Card>
      <Card title="결정(작업과 섞지 않음)" help={{ kind: "panel", id: "set.methodDecisions" }}>
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="text-xs text-[var(--muted)]">
              <tr>
                <Head id="method.on" label="켬" />
                <Head id="method.name" label="이름" />
                <Head id="method.color" label="색" />
                <Head id="method.use" label="쓴 진단 줄" right />
              </tr>
            </thead>
            <tbody>
              {decisions.map((d) => (
                <tr key={d.key} className={`border-t border-[var(--line)] ${d.on ? "" : "opacity-60"}`}>
                  <td className={cell}>
                    <input type="hidden" name="keys" value={d.key} />
                    <input data-assist="grid" type="checkbox" name={`on_${d.key}`} defaultChecked={d.on} disabled={dis} aria-label={`${d.name} 켜기`} className="size-5" />
                  </td>
                  <td className={cell}>
                    <span className="flex items-center gap-2">
                      <PinIcon shape={look.shapes.decision} color={d.color} size={14} />
                      <input data-assist="grid" name={`name_${d.key}`} defaultValue={d.name} disabled={dis} maxLength={30} aria-label="이름" className={nameBox} />
                    </span>
                  </td>
                  <td className={cell}>
                    <input data-assist="grid" type="color" name={`color_${d.key}`} defaultValue={d.color} disabled={dis} aria-label="색" className="h-9 w-12 rounded-md border border-[var(--line-strong)] bg-transparent" />
                  </td>
                  <td className={`${cell} text-right tabular-nums`}>{use[d.key] ?? 0}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Card>
      {/* 그림 색·모양(대표 2026-12-15 "작업색, 진행색, 모양에 대해서도 설정에 두라", "작업 진행 색은 공정 칸의 진행 색을 따라간다") */}
      <Card title="그림 색·모양" help={{ kind: "panel", id: "set.mapLook" }}>
        <div className="grid gap-4 sm:grid-cols-3">
          <div>
            <p className="mb-1 inline-flex items-center gap-1 text-xs text-[var(--muted)]">
              진행 색(공정 칸·차 그림) <HelpButton topic={{ kind: "field", id: "look.progress" }} name="진행 색" />
            </p>
            {PROGRESS_KEYS.map((k) => (
              <label key={k} className="flex items-center justify-between gap-2 py-0.5 text-sm">
                {PROGRESS_NAMES[k]}
                <input data-assist="grid" type="color" name={`look_p_${k}`} defaultValue={look.progress[k]} disabled={dis} aria-label={`${PROGRESS_NAMES[k]} 색`} className="h-8 w-12 rounded-md border border-[var(--line-strong)] bg-transparent" />
              </label>
            ))}
            <p className="mt-2 mb-1 inline-flex items-center gap-1 text-xs text-[var(--muted)]">
              공정 칸 오른쪽 위 표시 <HelpButton topic={{ kind: "field", id: "look.mark" }} name="공정 칸 표시" />
            </p>
            {(
              [
                ["app", "앱만(관제에 없는 작업)"],
                ["rsc", "관제만(견적에 없는 작업)"],
              ] as const
            ).map(([k, label]) => (
              <label key={k} className="flex items-center justify-between gap-2 py-0.5 text-sm">
                <span className="inline-flex items-center gap-1">
                  <span className="inline-block size-0" style={{ borderTop: `12px solid ${look.marks[k]}`, borderLeft: "12px solid transparent" }} />
                  {label}
                </span>
                <input data-assist="grid" type="color" name={`look_m_${k}`} defaultValue={look.marks[k]} disabled={dis} aria-label={`${label} 색`} className="h-8 w-12 rounded-md border border-[var(--line-strong)] bg-transparent" />
              </label>
            ))}
          </div>
          <div>
            <p className="mb-1 inline-flex items-center gap-1 text-xs text-[var(--muted)]">
              번호 모양 <HelpButton topic={{ kind: "field", id: "look.shape" }} name="번호 모양" />
            </p>
            {(
              [
                ["full", "한판 도장"],
                ["part", "부분 도장"],
                ["decision", "외주 진단·수리 안 함"],
              ] as const
            ).map(([k, label]) => (
              <label key={k} className="flex items-center justify-between gap-2 py-0.5 text-sm">
                {label}
                {canEdit ? <MiniSelect help="look.shape" name={`look_s_${k}`} defaultValue={look.shapes[k]} options={shapeOpts} /> : LOOK_SHAPES[look.shapes[k]]}
              </label>
            ))}
          </div>
          <div>
            <p className="mb-1 inline-flex items-center gap-1 text-xs text-[var(--muted)]">
              범례 색 모양 <HelpButton topic={{ kind: "field", id: "look.swatch" }} name="범례 색 모양" />
            </p>
            {(
              [
                ["work", "작업 색"],
                ["progress", "진행 색"],
              ] as const
            ).map(([k, label]) => (
              <label key={k} className="flex items-center justify-between gap-2 py-0.5 text-sm">
                {label}
                {canEdit ? <MiniSelect help="look.swatch" name={`look_l_${k}`} defaultValue={look.legend[k]} options={swatchOpts} /> : look.legend[k] === "circle" ? "원" : "네모"}
              </label>
            ))}
            <p className="mt-2 mb-1 inline-flex items-center gap-1 text-xs text-[var(--muted)]">
              차 색 칠한 그림 선 색 <HelpButton topic={{ kind: "field", id: "look.ink" }} name="차 색 칠한 그림 선 색" />
            </p>
            {INK_BANDS.map((k) => (
              <label key={k} className="flex items-center justify-between gap-2 py-0.5 text-sm">
                {INK_BAND_NAMES[k]}
                <input data-assist="grid" type="color" name={`look_i_${k}`} defaultValue={look.ink[k]} disabled={dis} aria-label={`${INK_BAND_NAMES[k]} 선 색`} className="h-8 w-12 rounded-md border border-[var(--line-strong)] bg-transparent" />
              </label>
            ))}
            <p className="mt-2 mb-1 inline-flex items-center gap-1 text-xs text-[var(--muted)]">
              고른 부위 강조 <HelpButton topic={{ kind: "field", id: "look.hi" }} name="고른 부위 강조 진하기" />
            </p>
            <label className="flex items-center justify-between gap-2 py-0.5 text-sm">
              진하기(%)
              <input data-assist="grid" type="number" name="look_hi" min={HI_MIN} max={HI_MAX} step={5} defaultValue={look.hi} disabled={dis} aria-label="고른 부위 강조 진하기(%)" className="h-8 w-16 rounded-md border border-[var(--line-strong)] bg-transparent px-1 text-right" />
            </label>
          </div>
        </div>
      </Card>
    </form>
  );
}
