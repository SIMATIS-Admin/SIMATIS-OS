ALTER TABLE "plan_acces_externes" ADD COLUMN "canal" text DEFAULT 'site' NOT NULL;--> statement-breakpoint
ALTER TABLE "plan_acces_externes" ADD COLUMN "partenaire_id" uuid;--> statement-breakpoint
ALTER TABLE "plan_acces_externes" ADD COLUMN "ref_client" text;