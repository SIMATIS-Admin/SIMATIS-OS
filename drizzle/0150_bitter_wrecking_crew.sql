DROP INDEX "mail_boites_adresse_idx";--> statement-breakpoint
ALTER TABLE "mail_boites" ADD COLUMN "mis_de_cote" text[] DEFAULT '{}' NOT NULL;--> statement-breakpoint
ALTER TABLE "mail_boites" ADD COLUMN "reessayer_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "mail_boites" ADD COLUMN "lot_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "mail_boites" ADD COLUMN "lot_taille" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
CREATE UNIQUE INDEX "mail_boites_instance_idx" ON "mail_boites" USING btree ("instance_id");