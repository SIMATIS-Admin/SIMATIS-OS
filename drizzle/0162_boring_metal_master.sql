ALTER TABLE "rendez_vous" ADD COLUMN "compte_rendu_origine" text;--> statement-breakpoint
ALTER TABLE "rendez_vous" ADD COLUMN "compte_rendu_relu_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "enregistrements_visio" ADD COLUMN "texte_range" text;