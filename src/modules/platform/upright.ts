// 카메라 화면에서 뜬 사진을 바로 세우는 계산(대표 2026-12-12 "가로로 찍은 사진이 세로로 누움, 자동으로 바로잡아야").
// 결과보고서 연속 찍기는 카메라 화면 한 장면을 떠서 저장하는데, 휴대폰 화면이 돌지 않으면(자동 회전 꺼짐) 장면이 세로 틀 그대로라
// 가로로 들고 찍어도 옆으로 누운 사진이 된다. 찍는 순간 휴대폰 기울기(중력 방향)를 읽어 사진을 돌려 저장한다. 작업자가 할 일은 없다.

/** 휴대폰이 원래(세로) 자세에서 얼마나 돌았나: 0·90·180·270. screen.orientation.angle 과 같은 뜻(90 = 위쪽이 왼쪽으로 가게 눕힘). 평평하게 눕혀 알 수 없으면 null */
export function tiltAngle(beta: number | null, gamma: number | null): 0 | 90 | 180 | 270 | null {
  if (beta == null || gamma == null) return null;
  const r = Math.PI / 180;
  // 기기 좌표(오른쪽 x, 위쪽 y)로 본 아래(중력) 방향
  const dx = Math.cos(beta * r) * Math.sin(gamma * r);
  const dy = -Math.sin(beta * r);
  // 화면이 거의 하늘·바닥을 보면(기울기 0.5 미만 ≒ 30° 안쪽) 방향을 정할 수 없다
  if (Math.hypot(dx, dy) < 0.5) return null;
  if (Math.abs(dy) >= Math.abs(dx)) return dy < 0 ? 0 : 180;
  return dx < 0 ? 90 : 270;
}

/** 카메라 장면을 몇 도(시계 방향) 돌려야 바로 서나. 화면이 이미 돌아 있으면(screen 각도) 장면도 그만큼 돌아 있으므로 그 차이만 */
export function uprightTurn(device: number | null, screen: number): 0 | 90 | 180 | 270 {
  if (device == null) return 0;
  return ((((screen - device) % 360) + 360) % 360) as 0 | 90 | 180 | 270;
}
