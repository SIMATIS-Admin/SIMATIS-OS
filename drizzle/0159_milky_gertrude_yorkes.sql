CREATE TABLE "agenda_invitations" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"instance_id" uuid NOT NULL,
	"source" text DEFAULT 'natif' NOT NULL,
	"source_id" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"message_id" uuid,
	"methode" text,
	"uid" text DEFAULT '' NOT NULL,
	"occurrence" text DEFAULT '' NOT NULL,
	"debut" timestamp with time zone,
	"ics" text,
	"ma_reponse" text,
	"adresse" text,
	"reponse" text,
	"le" timestamp with time zone NOT NULL
);
--> statement-breakpoint
ALTER TABLE "agenda_invitations" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "agenda_invitations" ADD CONSTRAINT "agenda_invitations_instance_id_instances_id_fk" FOREIGN KEY ("instance_id") REFERENCES "public"."instances"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "agenda_invitations" ADD CONSTRAINT "agenda_invitations_message_id_mail_messages_id_fk" FOREIGN KEY ("message_id") REFERENCES "public"."mail_messages"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "agenda_invitations_message_idx" ON "agenda_invitations" USING btree ("message_id");--> statement-breakpoint
CREATE INDEX "agenda_invitations_uid_idx" ON "agenda_invitations" USING btree ("instance_id","uid");--> statement-breakpoint
CREATE POLICY "agenda_invitations_instance_isolation" ON "agenda_invitations" AS PERMISSIVE FOR ALL TO public USING (instance_id = nullif(current_setting('app.instance_id', true), '')::uuid) WITH CHECK (instance_id = nullif(current_setting('app.instance_id', true), '')::uuid);