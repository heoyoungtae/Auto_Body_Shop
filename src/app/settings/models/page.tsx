import Link from "@/app/_link";
import { getDb } from "@/db/runtime";
import { can } from "@/modules/auth/permissions";
import { listTree, mismatchedCars, unmatchedCars, type FlNode, type MakerNode, type ModelNode } from "@/modules/customer/models";
import { ENGINE, MATCH_WHY, norm, POWERS, yearsText } from "@/modules/customer/model-rules";
import { BODY_TYPES, modelBodyText, SHARED_CLASSES, type SharedClass } from "@/modules/repair/body-map";
import { loadBasis } from "@/modules/repair/estimate-basis-store";
import { ORIGINS } from "@/modules/repair/partner-rate-rules";
import { AssistForm } from "../../_assist";
import { CheckGroup, InlineChecks, MiniSelect, SelectField, TextAreaField, TextField } from "../../_input";
import { MoreRows } from "../../_more";
import { SubmitButton } from "../../_submit";
import { requireUser } from "../../_lib/session";
import { Badge, buttonClass, Card, ErrorBox, Notice, PageTitle } from "../../_ui";
import { modelAction, pickAction, sharedBodyAction } from "./actions";

const opts = (o: Record<string, string>) => Object.entries(o).map(([value, label]) => ({ value, label }));
const originText = (o: string | null) => (o ? (ORIGINS[o as keyof typeof ORIGINS] ?? o) : null);
const powerText = (p: string | null) => (p ? (POWERS[p as keyof typeof POWERS] ?? p) : null);
const FIRST = 6;
const LIST_FIRST = 40;
const modelLabel = (m: ModelNode) => [m.name, m.gen, yearsText(m) && `(${yearsText(m)})`].filter(Boolean).join(" ");
const flLabel = (f: FlNode) => [f.name, yearsText(f) && `(${yearsText(f)})`, powerText(f.power)].filter(Boolean).join(" ");
const edLink = (kind: string, id: string, parent?: string) => `/settings/models?edit=${kind}:${id}${parent ? `&parent=${parent}` : ""}`;

/** 차종 표(대표 2026-12-20): 제조사 → 차종(세대) → 부분변경(동력별) 세 단계. 차는 차종·부분변경을 불러 쓴다 */
export default async function ModelsPage({ searchParams }: { searchParams: Promise<{ error?: string; notice?: string; edit?: string; parent?: string; q?: string; maker?: string }> }) {
  const { error, notice, edit: editParam, parent, q, maker: makerFilter } = await searchParams;
  const user = await requireUser();
  const db = await getDb();
  const [tree, unmatched, mismatched, { sharedBody }] = await Promise.all([listTree(db), unmatchedCars(db), mismatchedCars(db), loadBasis(db)]);
  const bodyText = (b: string | null) => (b ? (modelBodyText(b, sharedBody) ?? b) : null);
  const sharedKeys = Object.keys(SHARED_CLASSES) as SharedClass[];
  // 차종 줄 차형 칸: 공용(차급) 먼저, 그다음 전용 그림(대표 2026-12-25)
  const bodyOptions = [...sharedKeys.filter((k) => k !== "unknown").map((k) => ({ value: `*${k}`, label: `공용(${SHARED_CLASSES[k]}) → ${BODY_TYPES[sharedBody[k]]}` })), ...opts(BODY_TYPES).map((o) => ({ ...o, label: `전용: ${o.label}` }))];
  const edit = can(user, "diag.confirm") || can(user, "settings.edit");
  const allModels = tree.flatMap((k) => k.models.map((m) => ({ ...m, maker: k })));
  const allFls = allModels.flatMap((m) => m.fls.map((f) => ({ ...f, model: m })));
  const [kind, eid] = (editParam ?? "").split(":");
  const isNew = eid === "new";
  const curMaker = kind === "maker" && !isNew ? tree.find((k) => k.id === eid) : undefined;
  const curModel = kind === "model" && !isNew ? allModels.find((m) => m.id === eid) : undefined;
  const curFl = kind === "fl" && !isNew ? allFls.find((f) => f.id === eid) : undefined;
  const flParent = kind === "fl" ? (curFl?.model ?? allModels.find((m) => m.id === parent)) : undefined;
  const editing = edit && (curMaker || curModel || curFl || (isNew && (kind === "maker" || kind === "model" || (kind === "fl" && flParent))));
  const words = (q ?? "").trim().toLowerCase().split(/\s+/).filter(Boolean);
  const hay = (m: (typeof allModels)[number]) => [m.maker.name, m.name, m.gen, m.genName, ...m.aliases, ...m.fls.flatMap((f) => [f.name, ...f.aliases])].filter(Boolean).join(" ").toLowerCase();
  const shown = allModels.filter((m) => (!makerFilter || m.makerId === makerFilter) && words.every((w) => hay(m).includes(w)));
  const linked = tree.reduce((s, k) => s + k.cars, 0);
  const waiting = unmatched.reduce((s, u) => s + u.cars.length, 0);
  const makerOf = (name: string | null) => (name ? tree.find((k) => [k.name, ...k.aliases].some((a) => norm(a) === norm(name))) : undefined);
  const delButton = (k: string, id: string, what: string, extra: string) => (
    <form action={modelAction} className="mt-3 border-t border-[var(--line)] pt-3">
      <input type="hidden" name="kind" value={k} />
      <input type="hidden" name="id" value={id} />
      <input type="hidden" name="intent" value="delete" />
      <SubmitButton variant="danger" confirm={`${what}을(를) 지울까요?\n${extra}지우면 되돌릴 수 없고, 다시 쓰려면 새로 더해야 합니다.`}>
        지우기
      </SubmitButton>
    </form>
  );
  const close = (
    <Link href={`/settings/models${makerFilter ? `?maker=${makerFilter}` : ""}`} className={buttonClass("secondary")}>
      닫기
    </Link>
  );
  return (
    <>
      <PageTitle
        help="settings.models"
        sub="제조사 → 차종(세대) → 부분변경 세 단계. 차는 차종과 부분변경을 불러와 씁니다."
        actions={
          edit && (
            <div className="flex flex-wrap gap-2">
              <Link href={edLink("maker", "new")} className={buttonClass("secondary")}>
                제조사 더하기
              </Link>
              <Link href={edLink("model", "new", makerFilter)} className={buttonClass("secondary")}>
                차종 더하기
              </Link>
            </div>
          )
        }
      >
        차종
      </PageTitle>
      <div className="mb-4 space-y-2">
        <ErrorBox message={error} />
        {notice && <Notice>{notice}</Notice>}
      </div>
      <div className="grid gap-4 xl:grid-cols-3 xl:items-start">
        <div className="space-y-4 xl:col-span-2">
          {editing && kind === "maker" && (
            <Card title={curMaker ? `제조사 ${curMaker.name} 고치기` : "제조사 더하기"} help={{ kind: "panel", id: "models.makerEdit" }}>
              <AssistForm id={`maker-${curMaker?.id ?? "new"}`} action={modelAction} className="space-y-3">
                <input type="hidden" name="kind" value="maker" />
                <input type="hidden" name="id" value={curMaker?.id ?? ""} />
                <div className="grid gap-3 sm:grid-cols-3">
                  <TextField help="maker.name" name="name" required defaultValue={curMaker?.name ?? ""} autoComplete="off" />
                  <SelectField help="maker.origin" name="origin" defaultValue={curMaker?.origin ?? ""} placeholder="모름" options={opts(ORIGINS)} />
                  <TextField help="maker.wmi" name="wmi" defaultValue={(curMaker?.wmi ?? []).join(", ")} autoComplete="off" />
                </div>
                <TextAreaField help="maker.aliases" name="aliases" rows={2} defaultValue={(curMaker?.aliases ?? []).join("\n")} />
                <div className="grid gap-3 sm:grid-cols-[1fr_auto]">
                  <TextField help="model.note" name="note" defaultValue={curMaker?.note ?? ""} />
                  <CheckGroup help="model.inactive" name="inactive" options={[{ value: "1", label: "쓰지 않음" }]} defaultChecked={curMaker?.inactive ? ["1"] : []} />
                </div>
                <div className="flex flex-wrap gap-2">
                  <SubmitButton>{curMaker ? "고치기" : "더하기"}</SubmitButton>
                  {close}
                </div>
              </AssistForm>
              {curMaker && !curMaker.models.length && delButton("maker", curMaker.id, `제조사 ${curMaker.name}`, "차종이 없는 제조사입니다. ")}
            </Card>
          )}
          {editing && kind === "model" && (
            <Card title={curModel ? `${curModel.maker.name} ${modelLabel(curModel)} 고치기` : "차종 더하기"} help={{ kind: "panel", id: "models.edit" }}>
              <AssistForm id={`model-${curModel?.id ?? "new"}`} action={modelAction} className="space-y-3">
                <input type="hidden" name="kind" value="model" />
                <input type="hidden" name="id" value={curModel?.id ?? ""} />
                <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
                  <SelectField help="model.maker" name="parent" required defaultValue={curModel?.makerId ?? parent ?? ""} placeholder="고르세요" options={tree.map((k) => ({ value: k.id, label: k.name }))} />
                  <TextField help="model.name" name="name" required defaultValue={curModel?.name ?? ""} autoComplete="off" />
                  <TextField help="model.gen" name="gen" defaultValue={curModel?.gen ?? ""} autoComplete="off" />
                  <TextField help="model.genName" name="genName" defaultValue={curModel?.genName ?? ""} autoComplete="off" />
                </div>
                <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
                  <TextField help="model.yearFrom" name="yearFrom" defaultValue={curModel?.yearFrom ? String(curModel.yearFrom) : ""} autoComplete="off" />
                  <TextField help="model.yearTo" name="yearTo" defaultValue={curModel?.yearTo ? String(curModel.yearTo) : ""} autoComplete="off" />
                  <SelectField help="model.bodyType" name="bodyType" defaultValue={curModel?.bodyType ?? ""} placeholder="모름" options={bodyOptions} />
                  <SelectField help="model.origin" name="origin" defaultValue={curModel?.origin ?? ""} placeholder="제조사 값" options={opts(ORIGINS)} />
                </div>
                <TextAreaField help="model.aliases" name="aliases" rows={2} defaultValue={(curModel?.aliases ?? []).join("\n")} />
                <div className="grid gap-3 sm:grid-cols-[1fr_auto]">
                  <TextField help="model.note" name="note" defaultValue={curModel?.note ?? ""} />
                  <CheckGroup help="model.inactive" name="inactive" options={[{ value: "1", label: "쓰지 않음" }]} defaultChecked={curModel?.inactive ? ["1"] : []} />
                </div>
                <div className="flex flex-wrap gap-2">
                  <SubmitButton>{curModel ? "고치기" : "더하기"}</SubmitButton>
                  {curModel && (
                    <Link href={edLink("fl", "new", curModel.id)} className={buttonClass("secondary")}>
                      부분변경 더하기
                    </Link>
                  )}
                  {close}
                </div>
              </AssistForm>
              {curModel && curModel.cars === 0 && delButton("model", curModel.id, `차종 ${curModel.maker.name} ${modelLabel(curModel)}`, `이어진 차가 없는 차종입니다.${curModel.fls.length ? ` 아래 부분변경 ${curModel.fls.length}줄도 함께 지웁니다.` : ""} `)}
            </Card>
          )}
          {editing && kind === "fl" && flParent && (
            <Card title={curFl ? `부분변경 ${curFl.name} 고치기` : "부분변경 더하기"} help={{ kind: "panel", id: "models.fl" }}>
              <p className="mb-2 text-sm">
                차종: <b>{`${flParent.maker.name} ${modelLabel(flParent)}`}</b>
              </p>
              <AssistForm id={`fl-${curFl?.id ?? "new"}`} action={modelAction} className="space-y-3">
                <input type="hidden" name="kind" value="fl" />
                <input type="hidden" name="id" value={curFl?.id ?? ""} />
                <input type="hidden" name="parent" value={flParent.id} />
                <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
                  <TextField help="fl.name" name="name" required defaultValue={curFl?.name ?? ""} autoComplete="off" />
                  <TextField help="fl.yearFrom" name="yearFrom" defaultValue={curFl?.yearFrom ? String(curFl.yearFrom) : ""} autoComplete="off" />
                  <TextField help="fl.yearTo" name="yearTo" defaultValue={curFl?.yearTo ? String(curFl.yearTo) : ""} autoComplete="off" />
                  <SelectField help="fl.power" name="power" defaultValue={curFl?.power ?? ""} placeholder={ENGINE} options={opts(POWERS)} />
                </div>
                <TextAreaField help="fl.aliases" name="aliases" rows={2} defaultValue={(curFl?.aliases ?? []).join("\n")} />
                <TextField help="model.note" name="note" defaultValue={curFl?.note ?? ""} />
                <div className="flex flex-wrap gap-2">
                  <SubmitButton>{curFl ? "고치기" : "더하기"}</SubmitButton>
                  <Link href={edLink("model", flParent.id)} className={buttonClass("secondary")}>
                    차종 보기
                  </Link>
                  {close}
                </div>
              </AssistForm>
              {curFl && curFl.cars === 0 && delButton("fl", curFl.id, `부분변경 ${curFl.name}`, "이어진 차가 없는 부분변경입니다. ")}
            </Card>
          )}
          <Card title={`차종 ${shown.length}${shown.length !== allModels.length ? ` / ${allModels.length}` : ""}줄 · 부분변경 ${allFls.length}줄 · 이은 차 ${linked}대`} help={{ kind: "panel", id: "models.list" }} wide>
            <form className="mb-2 flex flex-wrap gap-2" action="/settings/models">
              {makerFilter && <input type="hidden" name="maker" value={makerFilter} />}
              <input type="search" name="q" defaultValue={q ?? ""} placeholder="차종·세대·판매 이름" aria-label="차종 찾기" className="h-10 w-56 max-w-full rounded-lg border border-[var(--line-strong)] bg-[var(--surface)] px-3 text-sm" />
              <SubmitButton variant="secondary">찾기</SubmitButton>
              {makerFilter && (
                <Link href="/settings/models" className={buttonClass("secondary")}>
                  {tree.find((k) => k.id === makerFilter)?.name ?? ""} 거르기 풀기
                </Link>
              )}
            </form>
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead className="text-left text-xs text-[var(--muted)]">
                  <tr>
                    {!makerFilter && <th className="py-1.5 pr-2">제조사</th>}
                    <th className="py-1.5 pr-2">차종 · 세대</th>
                    <th className="py-1.5 pr-2">생산 연도</th>
                    <th className="py-1.5 pr-2">차형</th>
                    <th className="py-1.5 pr-2">국산·수입</th>
                    <th className="py-1.5 pr-2">부분변경(판매 이름 · 기간 · 동력)</th>
                    <th className="py-1.5 pr-2 text-right">차</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--line)]">
                  {shown.map((m, i) => (
                    <tr key={m.id} {...(i >= LIST_FIRST ? { "data-more": "", hidden: true } : {})} className={`align-top ${m.inactive || m.maker.inactive ? "text-[var(--muted)]" : ""}`}>
                      {!makerFilter && <td className="py-1.5 pr-2 whitespace-nowrap">{m.maker.name}</td>}
                      <td className="py-1.5 pr-2 whitespace-nowrap">
                        {edit ? (
                          <Link href={edLink("model", m.id)} className="font-medium text-[var(--accent)]">
                            {m.name}
                          </Link>
                        ) : (
                          <b>{m.name}</b>
                        )}
                        {m.gen && <span> {m.gen}</span>}
                        {m.genName && <span className="text-xs text-[var(--muted)]"> {m.genName}</span>}
                        {m.inactive && <Badge>쓰지 않음</Badge>}
                        {!!m.aliases.length && <div className="text-xs text-[var(--muted)]">= {m.aliases.join(", ")}</div>}
                      </td>
                      <td className="py-1.5 pr-2 whitespace-nowrap tabular-nums">{yearsText(m) || "—"}</td>
                      <td className="py-1.5 pr-2 whitespace-nowrap">{bodyText(m.bodyType) ?? "—"}</td>
                      <td className="py-1.5 pr-2 whitespace-nowrap">{originText(m.origin ?? m.maker.origin) ?? "—"}</td>
                      <td className="py-1.5 pr-2">
                        <ul className="space-y-0.5">
                          {m.fls.map((f) => (
                            <li key={f.id} className="flex flex-wrap items-baseline gap-x-1.5">
                              {edit ? (
                                <Link href={edLink("fl", f.id)} className="text-[var(--accent)]">
                                  {f.name}
                                </Link>
                              ) : (
                                <span>{f.name}</span>
                              )}
                              <span className="text-xs tabular-nums text-[var(--muted)]">{yearsText(f)}</span>
                              {f.power && <Badge>{powerText(f.power)}</Badge>}
                              {!!f.cars && <span className="text-xs tabular-nums text-[var(--muted)]">{f.cars}대</span>}
                            </li>
                          ))}
                          {edit && (
                            <li>
                              <Link href={edLink("fl", "new", m.id)} className="text-xs text-[var(--muted)] hover:text-[var(--accent)]" title="부분변경 더하기">
                                ＋ 부분변경
                              </Link>
                            </li>
                          )}
                        </ul>
                      </td>
                      <td className="py-1.5 pr-2 text-right tabular-nums">{m.cars || ""}</td>
                    </tr>
                  ))}
                  {!shown.length && (
                    <tr>
                      <td colSpan={7} className="py-3 text-center text-[var(--muted)]">
                        찾는 차종이 없습니다
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
            {shown.length > LIST_FIRST && <MoreRows hidden={shown.length - LIST_FIRST} unit="줄" />}
          </Card>
        </div>
        <div className="space-y-4">
          <Card title="공용 그림" help={{ kind: "panel", id: "models.shared" }}>
            <form action={sharedBodyAction} className="space-y-2">
              <table className="w-full text-sm">
                <tbody>
                  {sharedKeys.map((k) => (
                    <tr key={k} className="border-b border-[var(--line)] last:border-0">
                      <th className="py-1.5 pr-2 text-left font-normal whitespace-nowrap">{SHARED_CLASSES[k]}</th>
                      <td className="py-1.5">{edit ? <MiniSelect help="model.sharedBody" name={`s_${k}`} defaultValue={sharedBody[k]} options={opts(BODY_TYPES)} /> : BODY_TYPES[sharedBody[k]]}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              {edit && <SubmitButton>공용 그림 저장</SubmitButton>}
            </form>
          </Card>
          <Card title={`제조사 ${tree.length}`} help={{ kind: "panel", id: "models.makers" }}>
            <ul className="divide-y divide-[var(--line)] text-sm">
              {tree.map((k: MakerNode, i) => (
                <li key={k.id} className={`flex flex-wrap items-baseline gap-x-2 py-1.5 ${k.inactive ? "text-[var(--muted)]" : ""}`} {...(i >= 10 ? { "data-more": "", hidden: true } : {})}>
                  <Link href={`/settings/models?maker=${k.id}`} className={`font-medium ${makerFilter === k.id ? "text-[var(--accent)] underline" : ""}`}>
                    {k.name}
                  </Link>
                  <span className="text-xs text-[var(--muted)]">{[originText(k.origin), k.wmi.join("·"), k.aliases.join(", ")].filter(Boolean).join(" · ")}</span>
                  <span className="ml-auto text-xs tabular-nums">
                    {k.models.length}줄{k.cars ? ` · ${k.cars}대` : ""}
                  </span>
                  {edit && (
                    <Link href={edLink("maker", k.id)} className="text-xs text-[var(--muted)] hover:text-[var(--accent)]" title="제조사 고치기" aria-label={`${k.name} 고치기`}>
                      ✎
                    </Link>
                  )}
                </li>
              ))}
            </ul>
            {tree.length > 10 && <MoreRows hidden={tree.length - 10} unit="곳" />}
          </Card>
          <Card title={`짝 확인 ${waiting}대`} help={{ kind: "panel", id: "models.unmatched" }}>
            {unmatched.length ? (
              <ul className="divide-y divide-[var(--line)] text-sm">
                {unmatched.map((u, i) => {
                  const mk = makerOf(u.maker);
                  const pool = allModels.filter((m) => !m.inactive && (!mk || m.makerId === mk.id));
                  return (
                    <li key={i} className="py-2" {...(i >= FIRST ? { "data-more": "", hidden: true } : {})}>
                      <div className="flex flex-wrap items-baseline gap-x-2">
                        <b>{[u.maker, u.model].filter(Boolean).join(" ") || "차종 없음"}</b>
                        <span className="text-xs text-[var(--muted)]">{[u.year ? `${u.year}년식` : "연식 없음", u.generation, u.fuel].filter(Boolean).join(" · ")}</span>
                        <span className="ml-auto text-xs">{u.cars.map((c) => c.plateNo).join(", ")}</span>
                      </div>
                      {u.srcName && <p className="text-xs text-[var(--muted)]">상품화 이름: {u.srcName}</p>}
                      {u.modelLabel && <p className="text-xs text-[var(--muted)]">이어진 차종: {u.modelLabel}</p>}
                      <p className="text-xs text-[var(--warn)]">{MATCH_WHY[u.why]}</p>
                      {edit && (
                        <form action={pickAction} className="mt-1 flex flex-wrap items-center gap-1.5">
                          <input type="hidden" name="cars" value={u.cars.map((c) => c.id).join(",")} />
                          <MiniSelect
                            help="model.pick"
                            name="target"
                            required
                            placeholder="차종·부분변경 고르기"
                            options={pool.flatMap((m) => [{ value: `model:${m.id}`, label: `${mk ? "" : `${m.maker.name} `}${modelLabel(m)}` }, ...m.fls.map((f) => ({ value: `fl:${f.id}`, label: `　└ ${flLabel(f)}` }))])}
                          />
                          <InlineChecks help="model.addAlias" name="alias" options={[{ value: "1", label: "켬" }]} defaultChecked={u.model ? ["1"] : []} />
                          <SubmitButton variant="secondary">잇기</SubmitButton>
                        </form>
                      )}
                    </li>
                  );
                })}
              </ul>
            ) : (
              <p className="text-sm text-[var(--muted)]">모든 차가 차종에 이어져 있습니다.</p>
            )}
            {unmatched.length > FIRST && <MoreRows hidden={unmatched.length - FIRST} unit="묶음" />}
          </Card>
          <Card title={`값이 다른 차 ${mismatched.length}대`} help={{ kind: "panel", id: "models.mismatch" }}>
            {mismatched.length ? (
              <ul className="divide-y divide-[var(--line)] text-sm">
                {mismatched.map((m, i) => (
                  <li key={m.id} className="py-2" {...(i >= FIRST ? { "data-more": "", hidden: true } : {})}>
                    <div className="flex flex-wrap items-baseline gap-x-2">
                      <b>{m.plateNo}</b>
                      <span className="text-xs text-[var(--muted)]">{[m.maker, m.model].filter(Boolean).join(" ")}</span>
                      {edit && (
                        <Link href={edLink("model", m.modelId)} className="ml-auto text-xs text-[var(--accent)]">
                          차종 보기
                        </Link>
                      )}
                    </div>
                    {m.what.includes("origin") && (
                      <p className="text-xs">
                        국산·수입: 차량 칸 <b>{originText(m.carOrigin)}</b> ↔ 차종 <b>{originText(m.rowOrigin)}</b>
                      </p>
                    )}
                    {m.what.includes("body") && (
                      <p className="text-xs">
                        차형: 차량 칸 <b>{bodyText(m.carBody)}</b> ↔ 차종 <b>{bodyText(m.rowBody)}</b>
                      </p>
                    )}
                  </li>
                ))}
              </ul>
            ) : (
              <p className="text-sm text-[var(--muted)]">차량 칸과 차종 값이 다른 차가 없습니다.</p>
            )}
            {mismatched.length > FIRST && <MoreRows hidden={mismatched.length - FIRST} unit="대" />}
          </Card>
        </div>
      </div>
    </>
  );
}
