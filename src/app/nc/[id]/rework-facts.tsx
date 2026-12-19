import { Plate } from "@/app/_plate";
// 업체 재접수 불량 보고서의 '불량 근거'(대표 2026-12-15): 실제 기록만 보인다. 없는 값은 '비어 있음'
import Link from "@/app/_link";
import type { ReworkNcFacts } from "@/modules/quality/nc-rework";
import { STAGES } from "@/modules/repair/photo-stage";
import { Badge, Card, fmtTime } from "../../_ui";

const src = (p: string) => `/api/files/${p}`;
const Empty = ({ what }: { what: string }) => <span className="text-[var(--muted)]">비어 있음{what ? ` — ${what}` : ""}</span>;
const RESULT: Record<string, string> = { pass: "합격", fail: "불합격" };

export function ReworkFacts({ f, immediate, photos: issuePhotos }: { f: NonNullable<ReworkNcFacts>; /** 아래 원인 분석 칸에서 고치는 동안은 주지 않는다(같은 값 두 번 안 보임) */ immediate?: string | null; photos: React.ReactNode }) {
  const row = (k: string, v: React.ReactNode) => (
    <div className="flex gap-2 py-0.5">
      <dt className="w-24 shrink-0 text-[var(--muted)]">{k}</dt>
      <dd className="min-w-0 whitespace-pre-wrap">{v}</dd>
    </div>
  );
  // 사진: 요청 항목(묶음)마다 이름표 + 썸네일, 묶음끼리 옆으로 이어 붙여 빈 줄이 생기지 않게(대표 2026-12-15 '화면 정리정돈')
  const photos = (rows: typeof f.photosNow, none: string) =>
    rows.length ? (
      <ul className="flex flex-wrap gap-x-2 gap-y-2">
        {rows.map((r) => (
          <li key={r.key} className="w-min min-w-[4rem] max-w-full">
            <p className="line-clamp-2 text-xs leading-tight" title={r.label}>
              {r.hit && <Badge tone="danger">불량 부위</Badge>} {r.label}
              {r.photos.length > 1 && <span className="text-[var(--muted)]"> {r.photos.length}장</span>}
            </p>
            <div className="mt-0.5 flex w-max max-w-[calc(100vw-3rem)] flex-wrap gap-1 sm:max-w-[34rem]">
              {r.photos.slice(0, 12).map((p) => (
                <a key={p.path} href={src(p.path)} target="_blank" rel="noreferrer" title={[r.label, STAGES[p.stage as keyof typeof STAGES], p.who, p.at ? fmtTime(new Date(p.at)) : ""].filter(Boolean).join(" · ")}>
                  <img src={src(p.path)} alt={STAGES[p.stage as keyof typeof STAGES] ?? "사진"} loading="lazy" className="h-12 w-16 rounded object-cover" />
                </a>
              ))}
            </div>
          </li>
        ))}
      </ul>
    ) : (
      <Empty what={none} />
    );
  // 직원이 적은 까닭: 들은 곳·사람이 까닭과 같은 글이면 한 번만
  const heard = f.rework ? [f.rework.via, f.rework.from].filter((x): x is string => !!x && x.trim() !== (f.rework?.reason ?? "").trim()) : [];
  return (
    <div className="xl:col-span-2">
    <Card title="불량 근거" help={{ kind: "panel", id: "nc.reworkFacts" }}>
      <div className="grid gap-x-6 gap-y-3 text-sm lg:grid-cols-2">
        <div className="min-w-0 space-y-3">
        <dl>
          {row("차량", <><Plate v={f.car.plate} />{f.car.model ? ` · ${f.car.model}` : ""}{f.car.color ? ` · ${f.car.color}` : ""}</>)}
          {row("주문", f.order ? `${f.order.platform === "techbay" ? "테크베이" : f.order.platform}${f.order.extNo ? ` ${f.order.extNo}` : ""}${f.order.requestedAt ? ` · 요청 ${f.order.requestedAt.slice(0, 10)}` : ""}` : <Empty what="업체 주문 없음" />)}
          {row(
            "불량",
            f.memo.bad.length ? (
              <ul>
                {f.memo.bad.map((b) => (
                  <li key={b.no}>
                    <Badge tone="warn">불량{b.no}</Badge> {b.text}
                  </li>
                ))}
              </ul>
            ) : (
              <Empty what="메모에 불량N 없음" />
            ),
          )}
          {row(
            f.memo.why.length || !f.rework?.reason ? "사유 원문" : "재접수 까닭",
            f.memo.why.length ? (
              <ul>
                {f.memo.why.map((w) => (
                  <li key={w.no}>
                    <Badge tone="warn">사유{w.no}</Badge> {w.text}
                  </li>
                ))}
              </ul>
            ) : f.rework?.reason ? (
              `${f.rework.reason}${heard.length ? ` (${heard.join(" · ")})` : ""}`
            ) : (
              <Empty what="업체에 묻고 수리 건 화면에 적기" />
            ),
          )}
          {row("흠 종류", f.defects.length ? f.defects.map((d) => `${d.part} ${d.defect}`).join(", ") : <Empty what="수리 건 '보증 재작업'에서 부위마다 고름" />)}
          {row(
            "수리 건",
            <>
              <Link href={`/repairs/${f.ro.id}`} className="text-[var(--accent)]">
                {f.ro.docNo}
              </Link>
              {f.complaint && (
                <>
                  {" · 불만 처리부 "}
                  <Link href={`/complaints/${f.complaint.id}`} className="text-[var(--accent)]">
                    {f.complaint.docNo}
                  </Link>
                </>
              )}
            </>,
          )}
          {immediate !== undefined && row("즉시 조치", immediate || <Empty what="" />)}
          {row(
            "지난 수리 건",
            f.prior ? (
              <>
                <Link href={`/repairs/${f.prior.id}`} className="text-[var(--accent)]">
                  {f.prior.docNo}
                </Link>{" "}
                · 입고 {f.prior.inOn}
                {f.prior.deliveredOn ? ` · 출고 ${f.prior.deliveredOn}` : " · 출고 전"}
                {f.prior.warrantyUntil ? ` · 보증 ${f.prior.warrantyUntil}까지` : ""}
              </>
            ) : (
              <>
                <Empty what={`수리 건 ${f.ro.docNo} '보증 재작업'에서 고름`} />
                {f.others.length > 0 && <span className="block text-xs text-[var(--muted)]">같은 차 수리 건: {f.others.map((o) => `${o.docNo}(${o.deliveredOn ? `${o.deliveredOn} 출고` : `${o.inOn} 입고`})`).join(", ")}</span>}
              </>
            ),
          )}
        </dl>
          <div className="min-w-0">
            <p className="mb-1 font-semibold">지난 수리 사진</p>
            {photos(f.photosPrior, f.prior ? "사진 없음" : "지난 수리 건을 고르면 보임")}
          </div>
        </div>
        <div className="min-w-0 space-y-3">
          <div>
            <p className="mb-1 font-semibold">지난 수리 공정·작업자 {f.prior && <span className="text-xs font-normal text-[var(--muted)]">({f.fromRsc ? "관제 작업 기록" : "우리 작업 칸"})</span>}</p>
            {f.work.length ? (
              <ul className="text-xs">
                {f.work.map((w, i) => (
                  <li key={i} className={`flex flex-wrap gap-x-2 px-1 py-0.5 ${w.hit ? "bg-[var(--danger-soft)]" : "even:bg-[var(--zebra)]"}`}>
                    <span className="min-w-0 grow">
                      {w.hit && <Badge tone="danger">불량 부위</Badge>} {w.what || "—"}
                    </span>
                    <span className="whitespace-nowrap">{w.who}</span>
                    <span className="whitespace-nowrap text-[var(--muted)]">{w.at ? fmtTime(new Date(w.at)) : "—"}</span>
                    {w.where && <span className="whitespace-nowrap text-[var(--muted)]">{w.where}</span>}
                  </li>
                ))}
              </ul>
            ) : (
              <Empty what={f.prior ? "지난 수리 건에 작업 기록 없음" : "지난 수리 건을 고르면 보임"} />
            )}
          </div>
          <div>
            <p className="mb-1 font-semibold">지난 수리 최종 검사</p>
            {f.inspections.length ? (
              <ul className="text-xs">
                {f.inspections.map((x, i) => (
                  <li key={i}>
                    {x.round}차 {RESULT[x.result ?? ""] ?? x.result ?? "판정 전"} · {x.who}
                    {x.at ? ` · ${fmtTime(new Date(x.at))}` : ""}
                  </li>
                ))}
              </ul>
            ) : (
              <Empty what={f.prior ? "검사 기록 없음" : ""} />
            )}
          </div>
        </div>
        <div className="min-w-0 lg:col-span-2">
          <p className="mb-1 font-semibold">이번(불량 입고) 사진</p>
          {photos(f.photosNow, "아직 사진 없음")}
          <div className="mt-1.5">{issuePhotos}</div>
        </div>
      </div>
    </Card>
    </div>
  );
}
