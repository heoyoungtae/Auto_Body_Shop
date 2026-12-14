// 앱 링크(대표 2026-12-14 '내 IP 를 왜 막았나'): Next 링크는 화면에 보이기만 해도 그 화면을 미리 불러오고,
// 화면 실시간 반영(router.refresh)이 일어날 때마다 보이는 링크를 모두 다시 미리 불러온다. 홈 화면 하나에서 1분에 수백 번이 나가
// 요청 폭주로 대표 주소가 막혔다. 그래서 앱의 모든 링크는 미리 불러오지 않는다(누를 때 그 화면만 불러옴).
// 꼭 미리 불러와야 하는 링크만 prefetch 를 직접 준다. 새 화면도 next/link 대신 이것을 쓴다(tests/unit/no-prefetch-link.test.ts).
import NextLink from "next/link";
import type { ComponentProps } from "react";

export default function Link({ prefetch = false, ...props }: ComponentProps<typeof NextLink>) {
  return <NextLink prefetch={prefetch} {...props} />;
}
