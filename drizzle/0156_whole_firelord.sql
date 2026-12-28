ALTER TABLE "mail_dossiers" ADD COLUMN "disparu" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "mail_messages" ADD COLUMN "a_deplacer" boolean DEFAULT false NOT NULL;