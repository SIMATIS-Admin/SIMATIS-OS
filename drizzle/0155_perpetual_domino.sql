CREATE TABLE "mail_demandes" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"instance_id" uuid NOT NULL,
	"source" text DEFAULT 'natif' NOT NULL,
	"source_id" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"conversation_id" uuid NOT NULL,
	"consigne" text NOT NULL,
	"demande_at" timestamp with time zone NOT NULL,
	"redaction_id" uuid,
	"version_at" timestamp with time zone,
	"repondu_at" timestamp with time zone,
	"mot" text,
	"erreur" text,
	"avant" text
);
--> statement-breakpoint
ALTER TABLE "mail_demandes" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "mail_redactions" ADD COLUMN "claude_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "mail_redactions" ADD COLUMN "sujet_id" uuid;--> statement-breakpoint
ALTER TABLE "mail_demandes" ADD CONSTRAINT "mail_demandes_instance_id_instances_id_fk" FOREIGN KEY ("instance_id") REFERENCES "public"."instances"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "mail_demandes" ADD CONSTRAINT "mail_demandes_conversation_id_mail_conversations_id_fk" FOREIGN KEY ("conversation_id") REFERENCES "public"."mail_conversations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "mail_demandes" ADD CONSTRAINT "mail_demandes_redaction_id_mail_redactions_id_fk" FOREIGN KEY ("redaction_id") REFERENCES "public"."mail_redactions"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "mail_demandes_conversation_idx" ON "mail_demandes" USING btree ("conversation_id");--> statement-breakpoint
CREATE INDEX "mail_demandes_attente_idx" ON "mail_demandes" USING btree ("instance_id","repondu_at");--> statement-breakpoint
ALTER TABLE "mail_redactions" ADD CONSTRAINT "mail_redactions_sujet_id_sujets_id_fk" FOREIGN KEY ("sujet_id") REFERENCES "public"."sujets"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE POLICY "mail_demandes_instance_isolation" ON "mail_demandes" AS PERMISSIVE FOR ALL TO public USING (instance_id = nullif(current_setting('app.instance_id', true), '')::uuid) WITH CHECK (instance_id = nullif(current_setting('app.instance_id', true), '')::uuid);