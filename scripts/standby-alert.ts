// 사무실 대기 서버(deploy/standby/standby.sh alert)가 미리 만든 앱 이미지로 부른다: 대표에게 문자 한 통.
//   docker run --rm --network deploy_default -e DATABASE_URL=… -e APP_ENCRYPTION_KEY=… auto-body-shop-app node_modules/.bin/tsx scripts/standby-alert.ts "글"
// 데이터베이스는 읽기만 한다(복제본).
import { connect } from "@/db/client";
import { sendOwnerAlert } from "@/modules/messaging/owner-alert";

const text = process.argv[2] ?? "";
if (!text.trim()) {
  console.error("보낼 글이 없습니다");
  process.exit(2);
}
const db = await connect();
const r = await sendOwnerAlert(db, text);
console.log(r.sent > 0 ? `문자 보냄 ${r.sent}건` : `문자 못 보냄: ${r.error}`);
process.exit(r.sent > 0 ? 0 : 1);
