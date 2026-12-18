import Link from "@/app/_link";
import { ColorDot } from "@/app/_color-dot";
import { getDb } from "@/db/runtime";
import { can } from "@/modules/auth/permissions";
import { listColors } from "@/modules/customer/colors";
import { COATS, COLOR_FAMILIES, COLOR_KINDS, familyText, GLOSS } from "@/modules/customer/paint-info";
import { MAKER_NAMES } from "@/modules/customer/vehicles";
import { paintBackfillInfo } from "@/modules/partner/rsc-service";
import { seoulDateTime } from "@/modules/platform/time";
import { AssistForm } from "../../_assist";
import { SelectField, TextAreaField, TextField } from "../../_input";
import { SubmitButton } from "../../_submit";
import { requireUser } from "../../_lib/session";
import { Badge, buttonClass, Card, ErrorBox, Notice, PageTitle } from "../../_ui";
import { colorAction } from "./actions";

const opts = (o: Record<string, string>) => Object.entries(o).map(([value, label]) => ({ value, label }));

/** 차량 색상 코드 표(대표 2026-12-18): 제조사+코드 한 줄에 색 이름·코트·광·색 종류·색 계열, 쓰는 차종 여럿 */
export default async function ColorsPage({ searchParams }: { searchParams: Promise<{ error?: string; notice?: string; id?: string; new?: string; q?: string }> }) {
  const { error, notice, id, new: isNew, q } = await searchParams;
  const user = await requireUser();
  const db = await getDb();
  const [list, fill] = await Promise.all([listColors(db), paintBackfillInfo(db)]);
  const edit = can(user, "diag.confirm") || can(user, "settings.edit");
  const cur = id ? list.find((x) => x.id === id) : undefined;
  const editing = edit && (cur || isNew);
  const words = (q ?? "").trim().toUpperCase().split(/\s+/).filter(Boolean);
  const shown = words.length ? list.filter((c) => words.every((w) => [c.maker, c.code, c.name, ...c.models].filter(Boolean).join(" ").toUpperCase().includes(w))) : list;
  const makers = [...new Set([...MAKER_NAMES, ...(cur?.maker && !MAKER_NAMES.includes(cur.maker) ? [cur.maker] : [])])];
  return (
    <>
      <PageTitle
        help="settings.colors"
        sub="차량 칸에서 색상 코드를 고르면 여기 값(색 이름·코트·광·색 종류)을 불러옵니다. 한 코드를 여러 차종이 함께 씁니다."
        actions={
          edit && (
            <Link href="/settings/colors?new=1" className={buttonClass("secondary")}>
              색상 코드 더하기
            </Link>
          )
        }
      >
        차량 색상 코드
      </PageTitle>
      <div className="mb-4 space-y-2">
        <ErrorBox message={error} />
        {notice && <Notice>{notice}</Notice>}
      </div>
      <div className="grid gap-4 xl:grid-cols-3 xl:items-start">
        <div className="space-y-4 xl:col-span-2">
          {editing && (
            <Card title={cur ? `${cur.maker ?? ""} ${cur.code} 고치기`.trim() : "색상 코드 더하기"} help={{ kind: "panel", id: "colors.edit" }}>
              <AssistForm id={`color-${cur?.id ?? "new"}`} action={colorAction} className="space-y-3">
                <input type="hidden" name="id" value={cur?.id ?? ""} />
                <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
                  <SelectField help="color.maker" name="maker" defaultValue={cur?.maker ?? ""} placeholder="모름" options={makers.map((m) => ({ value: m, label: m }))} />
                  <TextField help="color.code" name="code" required defaultValue={cur?.code ?? ""} autoComplete="off" />
                  <div className="xl:col-span-2">
                    <TextField help="veh.colorName" name="name" defaultValue={cur?.name ?? ""} autoComplete="off" />
                  </div>
                </div>
                <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-5">
                  <SelectField help="veh.coat" name="coat" defaultValue={cur?.coat ? String(cur.coat) : ""} placeholder="모름" options={opts(COATS)} />
                  <SelectField help="veh.gloss" name="gloss" defaultValue={cur?.gloss ?? ""} placeholder="모름" options={opts(GLOSS)} />
                  <SelectField help="veh.colorKind" name="kind" defaultValue={cur?.kind ?? ""} placeholder="모름" options={opts(COLOR_KINDS)} />
                  <SelectField
                    help="color.family"
                    name="family"
                    defaultValue={cur?.family ?? ""}
                    placeholder="모름"
                    options={[...opts(COLOR_FAMILIES), ...(cur?.family && !COLOR_FAMILIES[cur.family] ? [{ value: cur.family, label: cur.family }] : [])]}
                  />
                  <TextField help="color.hex" name="hex" defaultValue={(cur?.hex ?? []).join(" ")} autoComplete="off" />
                </div>
                <TextAreaField help="color.models" name="models" rows={3} defaultValue={(cur?.models ?? []).join("\n")} />
                <TextField help="color.note" name="note" defaultValue={cur?.note ?? ""} />
                {cur?.rscAt && (
                  <p className="text-xs text-[var(--muted)]">
                    관제에서 받은 값({seoulDateTime(cur.rscAt)}):{" "}
                    {Object.entries(cur.rscRaw ?? {})
                      .map(([k, x]) => `${k} ${x ?? "—"}`)
                      .join(" · ")}
                  </p>
                )}
                <div className="flex flex-wrap gap-2">
                  <SubmitButton>{cur ? "고치기" : "더하기"}</SubmitButton>
                  <Link href="/settings/colors" className={buttonClass("secondary")}>
                    닫기
                  </Link>
                </div>
              </AssistForm>
              {cur && cur.cars === 0 && (
                <form action={colorAction} className="mt-3 border-t border-[var(--line)] pt-3">
                  <input type="hidden" name="id" value={cur.id} />
                  <input type="hidden" name="intent" value="delete" />
                  <SubmitButton variant="danger" confirm={`색상 코드 ${cur.code}${cur.name ? `(${cur.name})` : ""}를 지울까요?\n쓰는 차가 없는 코드입니다. 지우면 되돌릴 수 없고, 다시 쓰려면 새로 더해야 합니다.`}>
                    이 코드 지우기
                  </SubmitButton>
                </form>
              )}
            </Card>
          )}
          <Card title={`색상 코드 ${shown.length}${words.length ? ` / ${list.length}` : ""}개`} help={{ kind: "panel", id: "colors.list" }} wide>
            <form className="mb-2 flex gap-2" action="/settings/colors">
              <input type="search" name="q" defaultValue={q ?? ""} placeholder="코드·색 이름·차종·제조사" aria-label="색상 코드 찾기" className="h-10 w-64 max-w-full rounded-lg border border-[var(--line-strong)] bg-[var(--surface)] px-3 text-sm" />
              <SubmitButton variant="secondary">찾기</SubmitButton>
            </form>
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead className="text-left text-xs text-[var(--muted)]">
                  <tr>
                    <th className="py-1.5 pr-2">제조사</th>
                    <th className="py-1.5 pr-2">코드</th>
                    <th className="py-1.5 pr-2">색 이름</th>
                    <th className="py-1.5 pr-2">코트·광·종류</th>
                    <th className="py-1.5 pr-2">색 계열</th>
                    <th className="py-1.5 pr-2">쓰는 차종</th>
                    <th className="py-1.5 pr-2 text-right">차</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--line)]">
                  {shown.map((c) => (
                    <tr key={c.id}>
                      <td className="py-1.5 pr-2 whitespace-nowrap">{c.maker ?? <span className="text-[var(--muted)]">모름</span>}</td>
                      <td className="py-1.5 pr-2 whitespace-nowrap font-medium">
                        {edit ? (
                          <Link href={`/settings/colors?id=${c.id}`} className="text-[var(--accent)]">
                            {c.code}
                          </Link>
                        ) : (
                          c.code
                        )}
                        {c.rscAt && <Badge tone="accent">관제</Badge>}
                      </td>
                      <td className="py-1.5 pr-2">
                        <ColorDot hex={c.hex} /> {c.name ?? "—"}
                      </td>
                      <td className="py-1.5 pr-2 whitespace-nowrap">
                        {[c.coat ? COATS[String(c.coat) as keyof typeof COATS] : null, c.gloss ? GLOSS[c.gloss as keyof typeof GLOSS] : null, c.kind ? COLOR_KINDS[c.kind as keyof typeof COLOR_KINDS] : null].filter(Boolean).join(" · ") || "—"}
                      </td>
                      <td className="py-1.5 pr-2 whitespace-nowrap">{familyText(c.family) ?? "—"}</td>
                      <td className="py-1.5 pr-2 text-xs">{c.models.join(", ") || "—"}</td>
                      <td className="py-1.5 pr-2 text-right tabular-nums">{c.cars}</td>
                    </tr>
                  ))}
                  {!shown.length && (
                    <tr>
                      <td colSpan={7} className="py-3 text-center text-[var(--muted)]">
                        {words.length ? "찾는 색상 코드가 없습니다" : "아직 색상 코드가 없습니다. 차량 칸에 코드를 적으면 저절로 더해집니다"}
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </Card>
        </div>
        <Card title="관제 도장 정보 받기" help={{ kind: "panel", id: "colors.rsc" }}>
          <p className="text-sm">
            지난 테크베이 차 중 관제 값을 아직 안 받은 차: <b>{fill.finished ? 0 : fill.left}대</b>
          </p>
          <p className="mt-1 text-sm text-[var(--muted)]">
            {fill.finished ? `다 봤습니다(${seoulDateTime(new Date(fill.finished))})` : fill.lastTry ? `마지막으로 읽은 때 ${seoulDateTime(new Date(fill.lastTry))}` : "아직 읽지 않았습니다"}
            {fill.filled ? ` · 채운 차 ${fill.filled}대` : ""}
          </p>
          {fill.error && <p className="mt-1 text-sm text-[var(--warn)]">⚠ {fill.error}</p>}
        </Card>
      </div>
    </>
  );
}
