// 설정 › 법령 근거 › 한 법령: 최근 판, 앱이 근거로 쓰는 조문(새 글), 바뀐 조의 앞 판 글, 신구조문대비표, 그 조를 쓰는 앱 글
import Link from "@/app/_link";
import { getDb } from "@/db/runtime";
import { lawKeyOf } from "@/modules/law/cite";
import { formCites, tidyArticle } from "@/modules/law/cite";
import { decodeEnt, LAW_REFS, lawDetail, lawFormHref, matchByl, type Byl, type OldNew } from "@/modules/law/store";
import { lawLink } from "@/modules/platform/policy-meta";
import { seoulDate } from "@/modules/platform/time";
import { AssistForm } from "../../../_assist";
import { InlineChecks } from "../../../_input";
import { requireUser } from "../../../_lib/session";
import { SubmitButton } from "../../../_submit";
import { Badge, Card, Empty, ErrorBox, fmtTime, Notice, PageTitle, Panels } from "../../../_ui";
import { ackLawVersionAction, saveArtAreasAction } from "../actions";
import { ArtFind } from "./art-find";
import { artAreas, LAW_AREAS, loadLawAreaEdits } from "@/modules/law/areas";
import { LawBody } from "./law-body";

const joNum = (j: string) => j.split("의").map(Number);

export default async function LawViewPage({ searchParams }: { searchParams: Promise<{ law?: string; notice?: string; error?: string }> }) {
  const q = await searchParams;
  const user = await requireUser();
  const owner = user.roles.includes("owner");
  const law = String(q.law ?? "").trim();
  const db = await getDb();
  const { versions, cur, prev, arts, prevArts } = law ? await lawDetail(db, law) : { versions: [], cur: null, prev: null, arts: [], prevArts: [] };
  const refs = LAW_REFS.filter((r) => lawKeyOf(r.law) === lawKeyOf(law)).sort((a, b) => joNum(a.jo)[0] - joNum(b.jo)[0] || (joNum(a.jo)[1] ?? 0) - (joNum(b.jo)[1] ?? 0));
  const changed = new Set((cur?.changedJos as string[] | undefined) ?? []);
  const open = !!cur && !cur.first && !cur.ackedAt;
  const oldNew = (cur?.oldNew as OldNew | null) ?? null;
  const today = seoulDate();
  const pending = !!cur?.effective && cur.effective > today;
  const byl = (cur?.byl as Byl[] | null | undefined) ?? null;
  const refJoSet = new Set(refs.map((r) => r.jo));
  // 앱 근거 조가 아니지만 본문에서 이어져 받아 둔 조(다른 조문의 '제N조'를 누르면 여기로)
  const linked = arts.filter((a) => !refJoSet.has(a.jo)).sort((a, b) => joNum(a.jo)[0] - joNum(b.jo)[0] || (joNum(a.jo)[1] ?? 0) - (joNum(b.jo)[1] ?? 0));
  // 보이는 조문이 가리키는 별지·별표
  const forms = new Map<string, { kind: "별지" | "별표"; no: number; branch: number; b: Byl | null }>();
  for (const a of arts)
    for (const c of formCites(tidyArticle(a.body, a.jo))) {
      const k = `${c.kind}-${c.no}-${c.branch}`;
      if (!forms.has(k)) forms.set(k, { ...c, b: byl ? matchByl(byl, c.kind, c.no, c.branch) : null });
    }
  const areaMap = artAreas(refs, await loadLawAreaEdits(db));
  const areasOf = (jo: string) => Object.entries(areaMap).find(([l]) => lawKeyOf(l) === lawKeyOf(law))?.[1][jo] ?? [];
  const joLabel = (jo: string) => `제${jo.replace("의", "조의")}${jo.includes("의") ? "" : "조"}`;
  return (
    <>
      <PageTitle help="settings.lawView" crumbs={[{ label: "법령 근거", href: "/settings/laws" }]} sub={cur ? `${cur.promulgated} 공포 · ${cur.effective} 시행${cur.kind ? ` · ${cur.kind}` : ""}` : "아직 받은 조문이 없습니다"} actions={arts.length > 0 ? <ArtFind /> : undefined}>
        {law || "법령"}
      </PageTitle>
      {q.notice && <Notice>{q.notice}</Notice>}
      <ErrorBox message={q.error} />
      {cur?.kind === "폐지" && (
        <div className="mb-3 rounded-md border border-[var(--danger)]/40 bg-[var(--danger-soft)] px-3 py-2 text-sm">
          <b>폐지된 법령</b> · {cur.effective} 시행으로 폐지됐습니다. 이 법령을 가리키는 조문·앱 글은 근거를 다시 확인하세요.
        </div>
      )}
      {open && (
        <div className="mb-3 flex flex-wrap items-center gap-2 rounded-md border border-[var(--warn)]/40 bg-[var(--warn-soft)] px-3 py-2 text-sm">
          <span>
            <b>개정됨</b> · {cur!.effective} 시행{pending ? "(시행 예정)" : ""} · 앱 근거 {changed.size ? `${changed.size}개 조 바뀜` : "조는 그대로"}
            {oldNew?.exists ? " · 아래 신구조문대비표" : ""}
          </span>
          {owner && (
            <AssistForm id="law-ack" action={ackLawVersionAction} guard={false}>
              <input type="hidden" name="law" value={law} />
              <SubmitButton variant="secondary">확인했음</SubmitButton>
            </AssistForm>
          )}
        </div>
      )}
      <p data-art-none hidden className="mb-2 text-sm text-[var(--muted)]">
        맞는 조문·서식이 없습니다.
      </p>
      <Panels>
        <Card wide title={`앱 근거 조문 ${refs.length}개`} help={{ kind: "panel", id: "set.lawArticles" }}>
          {refs.length === 0 ? (
            <Empty>앱 글에 이 법령의 조 근거가 없습니다. 법규 대장·세법 확인으로만 지켜봅니다.</Empty>
          ) : (
            <ul className="space-y-3">
              {refs.map((r) => {
                const a = arts.find((x) => x.jo === r.jo);
                const before = changed.has(r.jo) ? prevArts.find((x) => x.jo === r.jo) : undefined;
                return (
                  <li key={r.jo} id={`jo-${r.jo}`} data-art className="scroll-mt-20 rounded-md border border-[var(--line)] p-2">
                    <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                      <p className="font-medium">
                        {joLabel(r.jo)}
                        {a?.title ? `(${a.title})` : ""} {changed.has(r.jo) && <Badge tone="warn">개정</Badge>}
                      </p>
                      <span className="text-xs text-[var(--muted)]">{areasOf(r.jo).map((k) => LAW_AREAS[k]).join(" · ") || "분야 없음"}</span>
                      {owner && (
                        <details className="text-xs">
                          <summary className="cursor-pointer text-[var(--accent)]">분야 고치기</summary>
                          <AssistForm id={`law-area-${r.jo}`} action={saveArtAreasAction} guard={false} className="mt-1 flex flex-wrap items-center gap-2">
                            <input type="hidden" name="law" value={law} />
                            <input type="hidden" name="jo" value={r.jo} />
                            <InlineChecks help="law.areas" name="area" options={Object.entries(LAW_AREAS).map(([value, label]) => ({ value, label }))} defaultChecked={areasOf(r.jo)} />
                            <SubmitButton variant="secondary">저장</SubmitButton>
                          </AssistForm>
                        </details>
                      )}
                    </div>
                    {a ? <LawBody law={law} jo={r.jo} body={a.body} byl={byl} className="mt-1 text-sm" /> : <p className="mt-1 text-xs text-[var(--muted)]">조문을 아직 받지 못했습니다(다음 확인 때 받음).</p>}
                    {before && (
                      <details className="mt-1 text-xs">
                        <summary className="cursor-pointer text-[var(--muted)]">앞 판 글 보기</summary>
                        <p className="mt-1 whitespace-pre-line text-[var(--muted)]">{tidyArticle(before.body, r.jo)}</p>
                      </details>
                    )}
                    <div className="mt-2 border-t border-[var(--line)] pt-1 text-xs text-[var(--muted)]">
                      <p>이 조를 쓰는 앱 글 {r.places.length}곳{changed.has(r.jo) ? " — 새 조문과 맞는지 확인하세요" : ""}</p>
                      <ul className="list-disc pl-5">
                        {r.places.map((p, i) => (
                          <li key={i}>
                            <b>{p.where}</b>: {p.text}
                          </li>
                        ))}
                      </ul>
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
        </Card>
        {linked.length > 0 && (
          <Card wide title={`본문에서 이어진 조문 ${linked.length}개`} help={{ kind: "panel", id: "set.lawLinked" }}>
            <ul className="space-y-2">
              {linked.map((a) => (
                <li key={a.jo} id={`jo-${a.jo}`} data-art className="scroll-mt-20 rounded-md border border-[var(--line)] p-2">
                  <p className="font-medium">
                    {joLabel(a.jo)}
                    {a.title ? `(${a.title})` : ""}
                  </p>
                  <LawBody law={law} jo={a.jo} body={a.body} byl={byl} className="mt-1 text-sm" />
                </li>
              ))}
            </ul>
          </Card>
        )}
        {(forms.size > 0 || (byl?.length ?? 0) > 0) && (
          <Card title={`별표·서식${byl ? ` (이 법령 ${byl.length}개)` : ""}`} help={{ kind: "panel", id: "set.lawForms" }}>
            {forms.size === 0 ? (
              <p className="text-sm text-[var(--muted)]">보이는 조문이 가리키는 별표·서식이 없습니다.</p>
            ) : (
              <ul className="divide-y divide-[var(--line)] text-sm">
                {[...forms.values()].map((f) => (
                  <li key={`${f.kind}-${f.no}-${f.branch}`} data-art className="py-1">
                    <span className="font-medium">
                      {f.kind} {f.no}
                      {f.branch ? `의${f.branch}` : ""}
                    </span>{" "}
                    {f.b ? (
                      <Link href={lawFormHref(law, f.b)} className="text-[var(--accent)]">
                        {decodeEnt(f.b.title)}
                      </Link>
                    ) : (
                      <span className="text-xs text-[var(--muted)]">{byl ? "이 법령 별표·서식 목록에 없음" : "목록은 다음 확인 때 받음"}</span>
                    )}
                  </li>
                ))}
              </ul>
            )}
          </Card>
        )}
        {oldNew?.exists && (
          <Card wide title="신구조문대비표" help={{ kind: "panel", id: "set.lawOldNew" }}>
            <div className="overflow-x-auto">
              <table className="w-full table-fixed text-sm">
                <thead className="text-left text-xs text-[var(--muted)]">
                  <tr>
                    <th className="w-1/2 py-1 pr-2">현행(앞 판)</th>
                    <th className="w-1/2 py-1">개정(새 판)</th>
                  </tr>
                </thead>
                <tbody>
                  {oldNew.rows.map((r, i) => (
                    <tr key={i} className="border-t border-[var(--line)] align-top">
                      <td className="whitespace-pre-line py-1 pr-2 text-[var(--muted)]">{r.old}</td>
                      <td className="whitespace-pre-line py-1">{r.new}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </Card>
        )}
        <Card title="받은 판" help={{ kind: "panel", id: "set.lawVersions" }}>
          {versions.length === 0 ? (
            <Empty>아직 받은 판이 없습니다. OC 값을 넣으면 다음 확인 때 받습니다.</Empty>
          ) : (
            <ul className="divide-y divide-[var(--line)] text-sm">
              {versions.map((v) => (
                <li key={v.id} className="py-1.5">
                  {v.promulgated} 공포 · {v.effective} 시행 {v.kind && <span className="text-xs text-[var(--muted)]">· {v.kind}</span>}{" "}
                  {v.first ? <Badge>기준</Badge> : v.ackedAt ? <Badge tone="ok">확인함</Badge> : <Badge tone="warn">확인 필요</Badge>}
                  <span className="block text-xs text-[var(--muted)]">받은 때 {fmtTime(v.fetchedAt)}</span>
                </li>
              ))}
            </ul>
          )}
          {cur?.reason && (
            <details className="mt-2 text-xs">
              <summary className="cursor-pointer text-[var(--muted)]">개정 이유·주요 내용</summary>
              <p className="mt-1 whitespace-pre-line">{cur.reason}</p>
            </details>
          )}
          {prev && <p className="mt-2 text-xs text-[var(--muted)]">앞 판: {prev.promulgated} 공포 · {prev.effective} 시행</p>}
          <p className="mt-2 text-xs">
            <a href={lawLink(law)} target="_blank" rel="noreferrer" className="text-[var(--accent)] underline">
              국가법령정보센터에서 전체 보기
            </a>{" "}
            · <Link href="/settings/laws" className="text-[var(--accent)]">법령 근거 목록</Link>
          </p>
        </Card>
      </Panels>
    </>
  );
}
