ALTER TABLE "mail_boites" ADD COLUMN "bascule_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "mail_boites" ADD COLUMN "bascule_bilan" jsonb;--> statement-breakpoint
ALTER TABLE "mail_exemplaires" ADD COLUMN "message_id" text;--> statement-breakpoint
ALTER TABLE "mail_exemplaires" ADD COLUMN "ecrit_le" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "mail_messages" ADD COLUMN "seul_ici" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "mail_messages" ADD COLUMN "original_at" timestamp with time zone;