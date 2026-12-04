ALTER TABLE "app_user" ADD COLUMN "lock_pin_hash" text;--> statement-breakpoint
ALTER TABLE "session" ADD COLUMN "locked_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "session" ADD COLUMN "pin_fails" integer DEFAULT 0 NOT NULL;