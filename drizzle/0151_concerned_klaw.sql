ALTER TABLE "sujets" ADD COLUMN "suivi" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "sujets" ADD COLUMN "ouvert_le" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "sujets" ADD COLUMN "revient_le" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "sujets" ADD COLUMN "brouillon" text;--> statement-breakpoint
ALTER TABLE "sujets" ADD COLUMN "reponse_copiee_le" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "sujets" ADD COLUMN "lot" uuid;--> statement-breakpoint
ALTER TABLE "sujets" ADD COLUMN "issue" text;