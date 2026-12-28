CREATE TABLE "mail_redaction_pieces" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"instance_id" uuid NOT NULL,
	"source" text DEFAULT 'natif' NOT NULL,
	"source_id" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"redaction_id" uuid NOT NULL,
	"nom" text NOT NULL,
	"type" text NOT NULL,
	"taille" integer NOT NULL,
	"contenu" "bytea",
	"piece_id" uuid
);
--> statement-breakpoint
ALTER TABLE "mail_redaction_pieces" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "mail_redactions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"instance_id" uuid NOT NULL,
	"source" text DEFAULT 'natif' NOT NULL,
	"source_id" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"boite_id" uuid NOT NULL,
	"mode" text NOT NULL,
	"conversation_id" uuid,
	"message_source_id" uuid,
	"en_reponse_a" text,
	"refs" text[] DEFAULT '{}' NOT NULL,
	"a" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"cc" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"cci" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"objet" text DEFAULT '' NOT NULL,
	"corps" text DEFAULT '' NOT NULL,
	"citation" text DEFAULT '' NOT NULL,
	"signature_id" uuid,
	"etat" text DEFAULT 'brouillon' NOT NULL,
	"envoyer_at" timestamp with time zone,
	"message_id" text,
	"tentatives" integer DEFAULT 0 NOT NULL,
	"erreur" text,
	"cle_envoyee" text,
	"envoye_at" timestamp with time zone
);
--> statement-breakpoint
ALTER TABLE "mail_redactions" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "mail_messages" ADD COLUMN "repondre_a" jsonb DEFAULT '[]'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "prospection_signatures" ADD COLUMN "largeur" integer DEFAULT 480 NOT NULL;--> statement-breakpoint
ALTER TABLE "prospection_signatures" ADD COLUMN "lien" text;--> statement-breakpoint
ALTER TABLE "prospection_signatures" ADD COLUMN "alt" text DEFAULT 'Signature' NOT NULL;--> statement-breakpoint
ALTER TABLE "prospection_signatures" ADD COLUMN "defaut_reponse" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "mail_redaction_pieces" ADD CONSTRAINT "mail_redaction_pieces_instance_id_instances_id_fk" FOREIGN KEY ("instance_id") REFERENCES "public"."instances"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "mail_redaction_pieces" ADD CONSTRAINT "mail_redaction_pieces_redaction_id_mail_redactions_id_fk" FOREIGN KEY ("redaction_id") REFERENCES "public"."mail_redactions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "mail_redaction_pieces" ADD CONSTRAINT "mail_redaction_pieces_piece_id_mail_pieces_id_fk" FOREIGN KEY ("piece_id") REFERENCES "public"."mail_pieces"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "mail_redactions" ADD CONSTRAINT "mail_redactions_instance_id_instances_id_fk" FOREIGN KEY ("instance_id") REFERENCES "public"."instances"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "mail_redactions" ADD CONSTRAINT "mail_redactions_boite_id_mail_boites_id_fk" FOREIGN KEY ("boite_id") REFERENCES "public"."mail_boites"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "mail_redactions" ADD CONSTRAINT "mail_redactions_conversation_id_mail_conversations_id_fk" FOREIGN KEY ("conversation_id") REFERENCES "public"."mail_conversations"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "mail_redactions" ADD CONSTRAINT "mail_redactions_message_source_id_mail_messages_id_fk" FOREIGN KEY ("message_source_id") REFERENCES "public"."mail_messages"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "mail_redactions" ADD CONSTRAINT "mail_redactions_signature_id_prospection_signatures_id_fk" FOREIGN KEY ("signature_id") REFERENCES "public"."prospection_signatures"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "mail_redaction_pieces_redaction_idx" ON "mail_redaction_pieces" USING btree ("redaction_id");--> statement-breakpoint
CREATE INDEX "mail_redactions_etat_idx" ON "mail_redactions" USING btree ("instance_id","etat","envoyer_at");--> statement-breakpoint
CREATE INDEX "mail_redactions_conversation_idx" ON "mail_redactions" USING btree ("conversation_id");--> statement-breakpoint
CREATE POLICY "mail_redaction_pieces_instance_isolation" ON "mail_redaction_pieces" AS PERMISSIVE FOR ALL TO public USING (instance_id = nullif(current_setting('app.instance_id', true), '')::uuid) WITH CHECK (instance_id = nullif(current_setting('app.instance_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "mail_redactions_instance_isolation" ON "mail_redactions" AS PERMISSIVE FOR ALL TO public USING (instance_id = nullif(current_setting('app.instance_id', true), '')::uuid) WITH CHECK (instance_id = nullif(current_setting('app.instance_id', true), '')::uuid);--> statement-breakpoint
-- La signature déjà choisie sert aussi aux réponses, tant que le pilote n’en choisit pas une autre.
UPDATE "prospection_signatures" SET "defaut_reponse" = "defaut";
