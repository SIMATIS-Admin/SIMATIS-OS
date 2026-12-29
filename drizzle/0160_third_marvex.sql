ALTER TABLE "rendez_vous" ADD COLUMN "notes" text;--> statement-breakpoint
ALTER TABLE "rendez_vous" ADD COLUMN "points" jsonb DEFAULT '[]'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "rendez_vous" ADD COLUMN "accord_demande" boolean DEFAULT false NOT NULL;