ALTER TABLE "enregistrements_visio" ADD COLUMN "signe_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "enregistrements_visio" ADD COLUMN "en_pause" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "enregistrements_visio" ADD COLUMN "secondes" integer;--> statement-breakpoint
ALTER TABLE "enregistrements_visio" ADD COLUMN "commande" text;