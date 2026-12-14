import Link from "@/app/_link";
import { and, isNotNull, isNull } from "drizzle-orm";
import { can } from "@/modules/auth/permissions";
import { getDb } from "@/db/runtime";
import { workStep } from "@/db/schema";
import { loadPolicy } from "@/modules/platform/policy";
import { seoulDate } from "@/modules/platform/time";
import { processLabel } from "@/modules/repair/work-rules";
import { rscNote, rscSkillStats } from "@/modules/staff/competency-rsc";
import { onSkills, skillOf, skillUses } from "@/modules/staff/people-basis";
import { loadPeopleBasis } from "@/modules/staff/people-basis-store";
import { allCompetencyHistory, canAssess, listStaff } from "@/modules/staff/service";
import { requireUser } from "../../_lib/session";
import { buttonClass, Card, ErrorBox, Notice, PageTitle } from "../../_ui";
import { CompetencyGrid, type GridCell, type GridHist } from "./grid";

/**
 * 역량 표(F-11-02, STD-11 6절): 사람 × 직무 단계.
 * 대표 2026-12-06 "제안대로 진행": 표에서 칸을 눌러 바로 고친다(근거는 관제 실적·지난 근거를 눌러 채우고 날짜는 오늘), 칸마다 이력,
 * 공장장 평가는 점선 칸에서 대표가 확인, 직무 목록·단계 뜻은 설정 › 인사 기준 › 역량 직무·단계. 위 설명 문장은 ? 도움말로.
 * "역량표를 작성할 때 미치는 영향을 알려 주도록": 단계 단추를 누르면 혼자 맡기·지도자·최종 검사·작업 보드·맡은 작업에 미치는 영향이 바로 보인다.
 */
export default async function CompetencyPage({ searchParams }: { searchParams: Promise<{ error?: string; notice?: string; u?: string; s?: string }> }) {
  const { error, notice, u, s } = await searchParams;
  const user = await requireUser();
  const db = await getDb();
  const today = seoulDate();
  const now = new Date();
  const [rows, pol, book, hist, rsc, open] = await Promise.all([
    listStaff(db, user),
    loadPolicy(db, today),
    loadPeopleBasis(db),
    allCompetencyHistory(db),
    rscSkillStats(db, now),
    db.select({ assignee: workStep.assignee, process: workStep.process }).from(workStep).where(and(isNull(workStep.endedAt), isNotNull(workStep.assignee))),
  ]);
  const people = rows.filter((r) => r.active && !r.leftOn);
  const owner = can(user, "staff.confirm");
  const skills = onSkills(book);
  const uses = skillUses(book, processLabel);
  const openCnt = new Map<string, number>();
  for (const o of open) {
    const sk = skillOf(book, o.process);
    if (sk && o.assignee) openCnt.set(`${o.assignee}|${sk}`, (openCnt.get(`${o.assignee}|${sk}`) ?? 0) + 1);
  }
  const byCell = new Map<string, GridHist[]>();
  for (const { c, by } of hist) {
    const k = `${c.userId}|${c.skill}`;
    byCell.set(k, [...(byCell.get(k) ?? []), { id: c.id, on: c.assessedOn, level: c.level, note: c.note ?? "", by: by ?? "", state: c.confirmedAt ? "ok" : c.rejectedAt ? "back" : "wait" }]);
  }
  const cells: Record<string, GridCell> = {};
  for (const p of people)
    for (const sk of skills) {
      const k = `${p.id}|${sk.key}`;
      const h = byCell.get(k) ?? [];
      const wait = h.find((x) => x.state === "wait");
      const st = rsc.stats.get(k);
      cells[k] = {
        level: p.levels[sk.key] ?? 0,
        wait: wait ? { id: wait.id, level: wait.level, by: wait.by } : null,
        hist: h.slice(0, 8),
        open: openCnt.get(k) ?? 0,
        rsc: st ? { n: st.n, redo: st.redo, note: rscNote(st, rsc.from, rsc.to) } : null,
      };
    }
  const recentNotes = [...new Set(hist.map((x) => x.c.note ?? "").filter((x) => x && !x.startsWith("관제 기록")))].slice(0, 6);
  return (
    <>
      <PageTitle
        help="staff.competency"
        actions={
          <Link href="/settings/people-basis?tab=skills" className={buttonClass("secondary")} title="직무 목록·단계 뜻·기준 숫자(설정 › 인사 기준)">
            ⚙ 직무·단계 기준
          </Link>
        }
      >
        역량 표
      </PageTitle>
      <ErrorBox message={error} />
      {notice && <Notice>{notice}</Notice>}
      <div className="mt-3">
        <Card title="사람별 역량 단계" help={{ kind: "panel", id: "comp.matrix" }} noFold>
          <CompetencyGrid
            people={people.map((p) => ({ id: p.id, name: p.name }))}
            skills={skills.map((x) => ({ key: x.key, label: x.label, uses: uses.get(x.key) ?? [], inspect: x.key === "inspect" }))}
            levels={book.levels}
            cells={cells}
            rules={{ minSolo: pol["competency.min_solo_level"], mentor: pol["competency.mentor_level"], inspector: pol["competency.inspector_level"], boardSolo: book.boardFilter === "solo", rscAlertMin: book.rscAlertMin }}
            canAssess={canAssess(user)}
            owner={owner}
            today={today}
            recentNotes={recentNotes}
            focus={u ? { u, s: s ?? "" } : null}
          />
        </Card>
      </div>
    </>
  );
}
