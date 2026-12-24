ALTER TABLE "exit_check" ADD COLUMN IF NOT EXISTS "retire" jsonb DEFAULT '{}'::jsonb NOT NULL;
