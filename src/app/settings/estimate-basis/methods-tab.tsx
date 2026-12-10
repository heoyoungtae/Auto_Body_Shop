// 설정 › 견적 기준 › 수리 방법(대표 2026-12-10 "외주 진단은 사실상 안 한다. 설정에서 끌 수 있나", "수리 방법을 추가할 수도 있나" → '진행').
// 방법마다 켬·끔, 이름, 색. 기본 6가지는 지우지 못하고, 새 방법은 '하는 일'(기본 방법 하나)을 골라 더한다.
import { BASE_METHODS, METHOD_WORK, METHODS, baseMethod, type BaseMethod, type MethodsCfg } from "@/modules/repair/method-reg";
import type { FieldHelpKey } from "@/modules/help/fields";
import { HelpButton } from "../../_help-drawer";
import { SubmitButton } from "../../_submit";
import { Card } from "../../_ui";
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
const Lab = ({ id, label, children }: { id: FieldHelpKey; label: string; children: React.ReactNode }) => (
  <div className="flex flex-col gap-1 text-sm">
    <span className="inline-flex items-center gap-1 text-xs text-[var(--muted)]">
      {label}
      <HelpButton topic={{ kind: "field", id }} name={label} />
    </span>
    {children}
  </div>
);

export function MethodsTab({ cfg, use, canEdit }: { cfg: MethodsCfg; use: Record<string, number>; canEdit: boolean }) {
  const dis = !canEdit;
  const title = `쓰는 수리 방법 · 켬 ${cfg.defs.filter((d) => d.on).length}/${cfg.defs.length}`;
  return (
    <form action={saveMethodsAction} className="space-y-4">
      <Card title={title} help={{ kind: "panel", id: "set.methods" }} actions={canEdit ? <SubmitButton>저장</SubmitButton> : undefined}>
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="text-xs text-[var(--muted)]">
              <tr>
                <Head id="method.on" label="켬" />
                <Head id="method.name" label="이름" />
                <Head id="method.color" label="색" />
                <Head id="method.work" label="하는 일" />
                <Head id="method.use" label="쓴 진단 줄" right />
                <th className={cell} />
              </tr>
            </thead>
            <tbody>
              {cfg.defs.map((d) => (
                <tr key={d.key} className={`border-t border-[var(--line)] ${d.on ? "" : "opacity-60"}`}>
                  <td className={cell}>
                    <input type="hidden" name="keys" value={d.key} />
                    <input data-assist="grid" type="checkbox" name={`on_${d.key}`} defaultChecked={d.on} disabled={dis} aria-label={`${d.name} 켜기`} className="size-5" />
                  </td>
                  <td className={cell}>
                    <input data-assist="grid" name={`name_${d.key}`} defaultValue={d.name} disabled={dis} maxLength={30} aria-label="이름" className="h-9 w-full min-w-40 rounded-md border border-[var(--line-strong)] bg-[var(--surface)] px-2" />
                    {d.builtin && d.name !== METHODS[d.key as BaseMethod] && <div className="text-xs text-[var(--muted)]">처음 이름: {METHODS[d.key as BaseMethod]}</div>}
                  </td>
                  <td className={cell}>
                    <input data-assist="grid" type="color" name={`color_${d.key}`} defaultValue={d.color} disabled={dis} aria-label="색" className="h-9 w-12 rounded-md border border-[var(--line-strong)] bg-transparent" />
                  </td>
                  <td className={`${cell} text-[var(--muted)]`}>
                    {METHOD_WORK[baseMethod(d.key) as BaseMethod]}
                    {!d.builtin && <span className="ml-1 text-xs">({METHODS[baseMethod(d.key) as BaseMethod]}과 같게)</span>}
                  </td>
                  <td className={`${cell} text-right tabular-nums`}>{use[d.key] ?? 0}</td>
                  <td className={`${cell} text-right`}>
                    {d.builtin ? (
                      <span className="text-xs text-[var(--muted)]">기본</span>
                    ) : (
                      canEdit && !use[d.key] && (
                        <button name="remove" value={d.key} className="text-xs text-[var(--danger)] underline">
                          지우기
                        </button>
                      )
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Card>
      {canEdit && (
        <Card title="＋ 새 방법 더하기" help={{ kind: "panel", id: "set.methodAdd" }}>
          <div className="flex flex-wrap items-end gap-3">
            <Lab id="method.addName" label="이름">
              <input data-assist="grid" name="add_name" maxLength={30} placeholder="예: 교환(중고 부품)" aria-label="새 방법 이름" className="h-10 w-56 rounded-md border border-[var(--line-strong)] bg-[var(--surface)] px-2" />
            </Lab>
            <Lab id="method.addBase" label="하는 일">
              <select data-assist="grid" name="add_base" defaultValue="partial" aria-label="새 방법 하는 일" className="h-10 rounded-md border border-[var(--line-strong)] bg-[var(--surface)] px-2">
                {BASE_METHODS.map((b) => (
                  <option key={b} value={b}>
                    {METHOD_WORK[b]} ({METHODS[b]}과 같게)
                  </option>
                ))}
              </select>
            </Lab>
            <Lab id="method.addColor" label="색">
              <input data-assist="grid" type="color" name="add_color" defaultValue="#2f9e8f" aria-label="새 방법 색" className="h-10 w-14 rounded-md border border-[var(--line-strong)] bg-transparent" />
            </Lab>
            <SubmitButton name="op" value="add">더하기</SubmitButton>
          </div>
        </Card>
      )}
    </form>
  );
}
