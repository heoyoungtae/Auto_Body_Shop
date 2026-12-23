import Link from "@/app/_link";
import { canRegisterDaily } from "@/modules/staff/daily";
import { seoulDate } from "@/modules/platform/time";
import { AssistForm } from "../../../_assist";
import { SubmitButton } from "../../../_submit";
import { requireUser } from "../../../_lib/session";
import { Card, ErrorBox, PageTitle } from "../../../_ui";
import { registerDailyAction } from "../actions";
import { DailyFields } from "../daily-fields";
import { MustList } from "../daily-musts";
import { DAILY_MUSTS } from "@/modules/staff/daily-rules";

/** 일용근로자 등록(로그인 계정 없이) */
export default async function DailyNewPage({ searchParams }: { searchParams: Promise<{ error?: string }> }) {
  const { error } = await searchParams;
  const user = await requireUser();
  if (!canRegisterDaily(user))
    return (
      <>
        <PageTitle help="staff.dailyNew">일용근로자 등록</PageTitle>
        <ErrorBox message="일용근로자 등록은 대표·회계 담당이 합니다." />
      </>
    );
  return (
    <>
      <PageTitle help="staff.dailyNew" crumbs={[{ label: "일용직", href: "/staff/daily" }]} sub={<>로그인 계정 없이 등록합니다. 로그인하는 직원은 <Link href="/staff/new">직원 등록</Link>에서 넣습니다.</>}>
        일용근로자 등록
      </PageTitle>
      <ErrorBox message={error} />
      <AssistForm id="daily-new" action={registerDailyAction} className="mt-4 space-y-4" draft>
        <Card title="일용근로자 등록 내용" help={{ kind: "panel", id: "daily.form" }}>
          <DailyFields w={null} today={seoulDate()} />
        </Card>
        <SubmitButton>일용근로자 등록</SubmitButton>
      </AssistForm>
      <div className="mt-4">
        <Card title="일용직 쓸 때 꼭 할 일" help={{ kind: "panel", id: "daily.musts" }}>
          <MustList items={DAILY_MUSTS} />
        </Card>
      </div>
    </>
  );
}
