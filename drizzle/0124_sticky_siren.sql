ALTER TABLE "invitations_partenaires" ADD COLUMN "mode" text DEFAULT 'partenaire' NOT NULL;--> statement-breakpoint
ALTER TABLE "partenaires" ADD COLUMN "mode" text DEFAULT 'partenaire' NOT NULL;