// 설정 › 공임 기준표 › 업체 단가표(대표 결정 2026-12-01, 테크베이 별도 단가).
// 업체마다 공임 기준표 항목의 고정 금액(국산·수입, 부가세 별도)을 정한다. 보기는 견적 쓰는 직원도, 바꾸기는 대표·회계.
import Link from "@/app/_link";
import { asc, eq } from "drizzle-orm";
import { getDb } from "@/db/runtime";
import { customer } from "@/db/schema";
import { can } from "@/modules/auth/permissions";
import { LABOR_CATS } from "@/modules/repair/labor";
import { LINE_CATEGORIES } from "@/modules/repair/estimate-rules";
import { partnerConfigs, partnerDefs, partnerHistory, partnerTables, ratePairs, upcomingRates } from "@/modules/repair/partner-rate";
import { ORIGINS, PARTNER_OWN_SECTION, pairWon } from "@/modules/repair/partner-rate-rules";
import { loadGrade } from "@/modules/repair/sheet-grade";
import { sheetRange } from "@/modules/repair/sheet-grade-rules";
import { seoulDate } from "@/modules/platform/time";
import { SheetFile } from "../../../money/bank/sheet-file";
import { AssistForm } from "../../../_assist";
import { CheckGroup, DateField, NumberField, SelectField, TextField } from "../../../_input";
import { SubmitButton } from "../../../_submit";
import { requireUser } from "../../../_lib/session";
import { Badge, buttonClass, Card, Empty, ErrorBox, fmtTime, Notice, PageTitle } from "../../../_ui";
import { addPartnerItemAction, createPartnerTableAction, removePartnerItemAction, importPartnerSheetAction, setPartnerRateAction, setSpotPctAction } from "./actions";
import { BasisTabs } from "../../_basis-tabs";
import { josa } from "@/modules/platform/josa";

const w = (n: number | null | undefined) => (n == null ? "—" : `${n.toLocaleString("ko-KR")}원`);

type HistRow = { code: string; name: string; section: string; dom: number | null; imp: number | null };
/** 바꾼 이력 한 묶음의 항목들: 이름(구분은 작게)·금액(수입이 다르면 함께) */
function HistRows({ rows }: { rows: HistRow[] }) {
  return (
    <ul className="mt-0.5 grid grid-cols-[minmax(0,1fr)_auto] gap-x-3">
      {rows.map((r) => (
        <li key={r.code} className="contents">
          <span className="truncate" data-tip={`${r.section} › ${r.name}`}>
            {r.name} <span className="text-xs text-[var(--muted)]">{r.section.replace(/\(.*\)/, "")}</span>
          </span>
          <span className="text-right tabular-nums whitespace-nowrap">
            {r.dom == null && r.imp == null ? "단가 없음" : <b>{w(r.dom ?? r.imp)}</b>}
            {r.imp != null && r.dom != null && r.imp !== r.dom && <span className="text-xs text-[var(--muted)]"> 수입 {w(r.imp)}</span>}
          </span>
        </li>
      ))}
    </ul>
  );
}

export default async function PartnerRatePage({ searchParams }: { searchParams: Promise<{ c?: string; code?: string; error?: string; notice?: string }> }) {
  const q = await searchParams;
  const user = await requireUser();
  const edit = can(user, "rates.partner");
  const db = await getDb();
  const grade = await loadGrade(db);
  const today = seoulDate();
  const tables = await partnerTables(db);
  const cid = q.c && tables.some((t) => t.id === q.c) ? q.c : tables[0]?.id;
  const cur = tables.find((t) => t.id === cid);
  const businesses = edit ? (await db.select({ id: customer.id, name: customer.name, portal: customer.portal }).from(customer).where(eq(customer.kind, "business")).orderBy(asc(customer.name))).filter((b) => !tables.some((t) => t.id === b.id)) : [];
  const empty = { defs: [] as Awaited<ReturnType<typeof partnerDefs>>, pairs: {} as Awaited<ReturnType<typeof ratePairs>>, history: [] as Awaited<ReturnType<typeof partnerHistory>>, upcoming: [] as Awaited<ReturnType<typeof upcomingRates>>, cfgs: {} as Awaited<ReturnType<typeof partnerConfigs>> };
  const { defs, pairs, history, upcoming, cfgs } = cid
    ? await Promise.all([partnerDefs(db, cid), ratePairs(db, cid, today), partnerHistory(db, cid), upcomingRates(db, cid, today), partnerConfigs(db)]).then(([defs, pairs, history, upcoming, cfgs]) => ({ defs, pairs, history, upcoming, cfgs }))
    : empty;
  const cfg = cid ? cfgs[cid] : undefined;
  const spotPct = cfg?.spotPct ?? 50;
  const sections = [...new Set(defs.map((d) => d.section))];
  const sel = q.code ? defs.find((d) => d.code === q.code && !d.spot) : undefined;
  const nameOf = (code: string) => {
    const d = defs.find((x) => x.code === code);
    return d ? `${d.section} › ${d.name}` : code;
  };
  const valueOf = (code: string, o: "dom" | "imp") => {
    if (code.startsWith("SPOT-")) {
      const b = pairWon(pairs[`PNT-${code.slice(5)}`], o);
      return b == null ? null : Math.round((b * spotPct) / 100 / 10) * 10;
    }
    return pairWon(pairs[code], o);
  };
  const setCount = defs.filter((d) => !d.spot && pairs[d.code]).length;
  // 바꾼 이력 묶음: 같은 사람·같은 분·같은 사유·같은 시행일 = 한 번에 바꾼 것. 국산·수입은 한 줄
  const groups: { key: string; reason: string; from: string; by: string | null; at: Date; rows: HistRow[] }[] = [];
  for (const h of history) {
    const key = `${h.by ?? ""}|${new Date(h.at).toISOString().slice(0, 16)}|${h.reason}|${h.effectiveFrom}`;
    let g = groups.find((x) => x.key === key);
    if (!g) groups.push((g = { key, reason: h.reason, from: h.effectiveFrom, by: h.by, at: h.at, rows: [] }));
    let r = g.rows.find((x) => x.code === h.code);
    if (!r) {
      const d = defs.find((x) => x.code === h.code);
      g.rows.push((r = { code: h.code, name: d?.name ?? h.code, section: d?.section ?? "", dom: null, imp: null }));
    }
    if (h.origin === "imp") r.imp = h.value;
    else r.dom = h.value;
  }

  return (
    <>
      <PageTitle help="settings.partnerRate" std="F-03-01 · STD-03 3.1·7절" sub="업체와 맺은 단가로 견적을 계산합니다. 고정 금액(시간 계산 없음)·부가세 별도입니다.">
        업체 단가표
      </PageTitle>
      <BasisTabs on="partner" />
      <ErrorBox message={q.error} />
      {q.notice && <Notice>{q.notice}</Notice>}
      <div className="my-3 flex flex-wrap items-center gap-2 text-sm">
        <Link href="/settings/labor" className="text-[var(--accent)] hover:underline">
          ← 기본 공임 기준표
        </Link>
        {tables.map((t) => (
          <Link key={t.id} href={`/settings/labor/partner?c=${t.id}`} className={buttonClass(t.id === cid ? "primary" : "secondary")}>
            {t.name}
          </Link>
        ))}
      </div>
      <p className="mb-3 rounded-md border border-[var(--line)] bg-[var(--bg)] px-3 py-2 text-sm">
        단가표가 있는 업체의 <b>일반 수리 건</b>은 견적을 만들 때 <b>입고일</b>의 이 단가가 저절로 들어갑니다(보험 수리 건은 보험사 계약 단가). 국산·수입은 차 제조사로 정하고(쉐보레·르노는 국산), 정하지 않은 항목은 견적에 0원으로 들어가 금액을 적게 됩니다. 단가를 바꿔도 이미 만든 견적·명세서·청구서는 그대로입니다(소급 없음).
      </p>

      {!cur ? (
        <Card title="업체 단가표" help={{ kind: "panel", id: "prate.create" }}>
          <Empty>아직 단가표가 있는 업체가 없습니다.{edit ? " 아래에서 업체를 골라 만드세요." : " 대표·회계 담당이 만듭니다."}</Empty>
        </Card>
      ) : (
        <div className="grid gap-4 xl:grid-cols-3 xl:items-start">
          <div className="space-y-4 xl:col-span-2">
            <p className="text-sm">
              <b>{cur.name}</b> · 정한 항목 {setCount}개 / {defs.filter((d) => !d.spot).length}개 · 부분 도장 = 판 도장 단가의 {spotPct}%
              <a href={`/api/partner-rate/${cid}`} className="ml-2 text-[var(--accent)] hover:underline">
                엑셀로 내려받기
              </a>
              <Link href={`/customers/${cid}`} className="ml-2 text-[var(--accent)] hover:underline">
                업체 고객 상세
              </Link>
            </p>
            {sections.map((sec) => (
              <Card key={sec} title={sec} help={{ kind: "panel", id: "prate.section" }}>
                <table className="w-full text-sm">
                  <thead className="text-left text-xs text-[var(--muted)]">
                    <tr>
                      <th className="py-1 pr-2">항목</th>
                      <th className="py-1 pr-2 text-right">{ORIGINS.dom}</th>
                      <th className="py-1 pr-2 text-right">{ORIGINS.imp}</th>
                      <th />
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[var(--line)]">
                    {defs
                      .filter((d) => d.section === sec)
                      .map((d) => {
                        const dom = valueOf(d.code, "dom");
                        const imp = valueOf(d.code, "imp");
                        return (
                          <tr key={d.code} className={`${sel?.code === d.code ? "bg-[var(--accent-soft)]" : ""} ${d.hidden ? "opacity-50" : ""}`}>
                            <td className="py-1.5 pr-2">
                              {d.name}
                              {d.custom && d.section === PARTNER_OWN_SECTION && <Badge tone="ok">업체 전용</Badge>}
                              {d.spot && <span className="ml-1 text-xs text-[var(--muted)]">판 단가 × {spotPct}%</span>}
                            </td>
                            <td className="py-1.5 pr-2 text-right tabular-nums">{dom == null ? <span className="text-xs text-[var(--muted)]">단가 없음</span> : <b>{w(dom)}</b>}</td>
                            <td className="py-1.5 pr-2 text-right tabular-nums">{imp == null ? "" : imp === dom ? <span className="text-[var(--muted)]">{w(imp)}</span> : <b>{w(imp)}</b>}</td>
                            <td className="py-1.5 text-right whitespace-nowrap">
                              {edit && !d.spot && (
                                <Link href={`/settings/labor/partner?c=${cid}&code=${encodeURIComponent(d.code)}`} className="text-xs text-[var(--accent)]">
                                  바꾸기
                                </Link>
                              )}
                              {/* 업체 전용 항목만 빼기(대표 2026-12-16), 늘 확인 창. 기본 항목은 빼지 않는다 */}
                              {edit && d.custom && /^P-\d+$/.test(d.code) && (
                                <form action={removePartnerItemAction} className="ml-2 inline">
                                  <input type="hidden" name="customerId" value={cid} />
                                  <input type="hidden" name="code" value={d.code} />
                                  <button type="submit" aria-label="빼기" data-tip="빼기" data-confirm={`업체 전용 항목 '${d.name}'${josa(d.name, "을")} 뺄까요?\n견적의 '기준표에서 고르기'에서 빠집니다. 이미 쓴 견적 줄은 그대로이고, 다시 쓰려면 새로 더해야 합니다.`} className="text-xs text-[var(--danger)]">
                                    ✕
                                  </button>
                                </form>
                              )}
                            </td>
                          </tr>
                        );
                      })}
                  </tbody>
                </table>
              </Card>
            ))}
          </div>
          <div className="space-y-4 xl:sticky xl:top-[4.5rem]">
            {edit && (
              <Card title={sel ? `바꾸기: ${sel.section} › ${sel.name}` : "단가 바꾸기"} help={{ kind: "panel", id: "prate.change" }}>
                {sel ? (
                  <AssistForm id={`prate-${cid}-${sel.code}`} action={setPartnerRateAction} className="space-y-3">
                    <input type="hidden" name="customerId" value={cid} />
                    <input type="hidden" name="code" value={sel.code} />
                    <div className="grid gap-3 sm:grid-cols-2">
                      <NumberField help="prate.dom" name="dom" unit="원" min={0} current={pairs[sel.code]?.dom ?? undefined} defaultValue={pairs[sel.code]?.dom ?? null} />
                      <NumberField help="prate.imp" name="imp" unit="원" min={0} current={pairWon(pairs[sel.code], "imp") ?? undefined} defaultValue={pairs[sel.code] ? pairWon(pairs[sel.code], "imp") : null} />
                    </div>
                    {sel.cat === "sheet" && (
                      <p className="text-xs text-[var(--muted)]">
                        판금은 부위·손상별로 {sheetRange(grade)[0].toLocaleString("ko-KR")}~{sheetRange(grade)[1].toLocaleString("ko-KR")}원 안에서 정합니다(설정 › 견적 기준 › 판금 단계). 테크베이는 견적 판금 줄에서 고른 판금 단계 금액을 씁니다.
                      </p>
                    )}
                    <DateField help="policy.effectiveFrom" name="effectiveFrom" defaultValue={today} min={today} required />
                    <TextField help="prate.reason" name="reason" required />
                    <CheckGroup
                      help="prate.opt"
                      name="opt"
                      options={[{ value: "clear", label: "단가 지우기(단가 없음으로)" }, ...(sel.cat === "sheet" ? [{ value: "range", label: "범위 밖이어도 저장" }] : [])]}
                    />
                    <SubmitButton>바꾸기</SubmitButton>
                  </AssistForm>
                ) : (
                  <p className="text-sm text-[var(--muted)]">왼쪽 표에서 바꿀 항목의 &lsquo;바꾸기&rsquo;를 누르세요. 부분 도장은 판 도장 단가에서 저절로 계산됩니다.</p>
                )}
              </Card>
            )}
            {edit && (
              <Card title="부분 도장 비율" help={{ kind: "panel", id: "prate.spot" }}>
                <AssistForm id={`prate-spot-${cid}`} action={setSpotPctAction} className="space-y-3">
                  <input type="hidden" name="customerId" value={cid} />
                  <NumberField help="prate.spotPct" name="pct" unit="%" min={10} max={100} required current={spotPct} defaultValue={spotPct} />
                  <SubmitButton variant="secondary">비율 저장</SubmitButton>
                </AssistForm>
              </Card>
            )}
            {edit && (
              <Card title="업체 전용 항목 추가" help={{ kind: "panel", id: "prate.add" }}>
                <AssistForm id={`prate-add-${cid}`} action={addPartnerItemAction} className="space-y-3">
                  <input type="hidden" name="customerId" value={cid} />
                  <TextField help="prate.name" name="name" required />
                  <SelectField help="labor.newCat" name="cat" required placeholder="고르기" options={LABOR_CATS.map((c) => ({ value: c, label: LINE_CATEGORIES[c] }))} />
                  <div className="grid gap-3 sm:grid-cols-2">
                    <NumberField help="prate.dom" name="dom" unit="원" min={1} required />
                    <NumberField help="prate.imp" name="imp" unit="원" min={0} />
                  </div>
                  <SubmitButton variant="secondary">항목 추가</SubmitButton>
                </AssistForm>
              </Card>
            )}
            {edit && (
              <Card title="엑셀로 한꺼번에 바꾸기" help={{ kind: "panel", id: "prate.import" }}>
                <AssistForm id={`prate-import-${cid}`} action={importPartnerSheetAction} className="space-y-3" guard={false}>
                  <input type="hidden" name="customerId" value={cid} />
                  <SheetFile help="prate.file" />
                  <DateField help="policy.effectiveFrom" name="effectiveFrom" defaultValue={today} min={today} required />
                  <TextField help="prate.reason" name="reason" required />
                  <p className="text-xs text-[var(--muted)]">&lsquo;엑셀로 내려받기&rsquo;로 받은 파일의 국산·수입 칸을 고쳐 올립니다. 지금과 다른 줄만 바뀌고, 빈 칸은 그대로 둡니다.</p>
                  <SubmitButton variant="secondary">올려서 바꾸기</SubmitButton>
                </AssistForm>
              </Card>
            )}
            {upcoming.length > 0 && (
              <Card title="시행 예정" help={{ kind: "panel", id: "prate.history" }}>
                <ul className="space-y-1 text-sm">
                  {upcoming
                    .filter((r) => r.origin === "dom")
                    .map((r) => (
                      <li key={r.id}>
                        {r.effectiveFrom}부터 {nameOf(r.code)} → <b>{w(r.valueWon)}</b>
                      </li>
                    ))}
                </ul>
              </Card>
            )}
            <Card title="바꾼 이력" help={{ kind: "panel", id: "prate.history" }}>
              {/* 정리정돈(대표 2026-12-16): 한 번에 같이 바꾼 것(같은 사람·시각·사유·시행일)은 한 묶음, 항목은 이름·금액 두 칸, 많으면 접음 */}
              {groups.length ? (
                <ul className="divide-y divide-[var(--line)] text-sm">
                  {groups.slice(0, 20).map((g) => (
                    <li key={g.key} className="py-1.5">
                      <p className="text-xs text-[var(--muted)]">
                        <b className="font-medium text-[var(--fg)]">{g.reason}</b> · {g.from.slice(5).replace("-", ".")}부터 · {g.by ?? "앱"} {fmtTime(g.at)}
                        {g.rows.length > 1 && ` · ${g.rows.length}개`}
                      </p>
                      <HistRows rows={g.rows.slice(0, 4)} />
                      {g.rows.length > 4 && (
                        <details>
                          <summary className="cursor-pointer text-xs text-[var(--accent)]">나머지 {g.rows.length - 4}개</summary>
                          <HistRows rows={g.rows.slice(4)} />
                        </details>
                      )}
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="text-sm text-[var(--muted)]">아직 바꾼 적이 없습니다.</p>
              )}
            </Card>
          </div>
        </div>
      )}

      {edit && businesses.length > 0 && (
        <div className="mt-4 max-w-xl">
          <Card title="업체 단가표 만들기" help={{ kind: "panel", id: "prate.create" }}>
            <AssistForm id="prate-create" action={createPartnerTableAction} className="space-y-3">
              <SelectField help="prate.customer" name="customerId" required placeholder="업체 고르기" options={businesses.map((b) => ({ value: b.id, label: `${b.name}${b.portal === "techbay" ? " (테크베이)" : ""}` }))} />
              <CheckGroup help="prate.seed" name="seed" options={[{ value: "techbay", label: "테크베이가 준 단가로 채우기" }]} defaultChecked={businesses.some((b) => b.portal === "techbay") ? ["techbay"] : []} />
              <SubmitButton>단가표 만들기</SubmitButton>
            </AssistForm>
          </Card>
        </div>
      )}
    </>
  );
}
