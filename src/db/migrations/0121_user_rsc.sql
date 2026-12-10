-- 작업자 본인 관제 계정(대표 2026-12-10 "관제 아이디·비밀번호는 모든 작업자가 우리 앱 내 계정에 넣음").
-- 태블릿·휴대폰에서 시작(장소)·끝·대기를 그 작업자 이름으로 관제에 보낼 때 쓴다. 비밀번호·토큰은 암호화, 넣을 때 관제 로그인으로 확인
ALTER TABLE "app_user" ADD COLUMN "rsc_login" text;
--> statement-breakpoint
ALTER TABLE "app_user" ADD COLUMN "rsc_password_enc" text;
--> statement-breakpoint
ALTER TABLE "app_user" ADD COLUMN "rsc_token_enc" text;
--> statement-breakpoint
ALTER TABLE "app_user" ADD COLUMN "rsc_checked_at" timestamp with time zone;
