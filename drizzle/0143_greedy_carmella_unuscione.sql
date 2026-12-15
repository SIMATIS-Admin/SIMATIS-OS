ALTER TABLE "cockpit_jours" ADD COLUMN "seances_faites_at" jsonb DEFAULT '{}'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "cockpit_jours" ADD COLUMN "en_cours" jsonb;