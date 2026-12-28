CREATE TABLE "mail_dossiers" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"instance_id" uuid NOT NULL,
	"source" text DEFAULT 'natif' NOT NULL,
	"source_id" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"boite_id" uuid NOT NULL,
	"chemin" text NOT NULL,
	"nom" text NOT NULL,
	"usage" text NOT NULL,
	"etat" text,
	"uid_validite" text,
	"releve_at" timestamp with time zone
);
--> statement-breakpoint
ALTER TABLE "mail_dossiers" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "mail_exemplaires" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"instance_id" uuid NOT NULL,
	"source" text DEFAULT 'natif' NOT NULL,
	"source_id" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"boite_id" uuid NOT NULL,
	"dossier_id" uuid NOT NULL,
	"uid" integer,
	"cle" text NOT NULL,
	"lu" boolean NOT NULL,
	"suivi" boolean NOT NULL,
	"recu_le" timestamp with time zone NOT NULL,
	"version" integer NOT NULL,
	"disparu" boolean DEFAULT false NOT NULL
);
--> statement-breakpoint
ALTER TABLE "mail_exemplaires" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "mail_conversations" ADD COLUMN "attente_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "mail_conversations" ADD COLUMN "attente_jusqua" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "mail_messages" ADD COLUMN "racine" text;--> statement-breakpoint
UPDATE "mail_messages" SET "racine" = coalesce("refs"[1], "en_reponse_a");--> statement-breakpoint
ALTER TABLE "mail_messages" ADD COLUMN "a_pousser_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "mail_dossiers" ADD CONSTRAINT "mail_dossiers_instance_id_instances_id_fk" FOREIGN KEY ("instance_id") REFERENCES "public"."instances"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "mail_dossiers" ADD CONSTRAINT "mail_dossiers_boite_id_mail_boites_id_fk" FOREIGN KEY ("boite_id") REFERENCES "public"."mail_boites"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "mail_exemplaires" ADD CONSTRAINT "mail_exemplaires_instance_id_instances_id_fk" FOREIGN KEY ("instance_id") REFERENCES "public"."instances"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "mail_exemplaires" ADD CONSTRAINT "mail_exemplaires_boite_id_mail_boites_id_fk" FOREIGN KEY ("boite_id") REFERENCES "public"."mail_boites"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "mail_exemplaires" ADD CONSTRAINT "mail_exemplaires_dossier_id_mail_dossiers_id_fk" FOREIGN KEY ("dossier_id") REFERENCES "public"."mail_dossiers"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "mail_dossiers_chemin_idx" ON "mail_dossiers" USING btree ("boite_id","chemin");--> statement-breakpoint
CREATE UNIQUE INDEX "mail_exemplaires_uid_idx" ON "mail_exemplaires" USING btree ("dossier_id","uid");--> statement-breakpoint
CREATE INDEX "mail_exemplaires_cle_idx" ON "mail_exemplaires" USING btree ("boite_id","cle");--> statement-breakpoint
CREATE INDEX "mail_exemplaires_version_idx" ON "mail_exemplaires" USING btree ("boite_id","version");--> statement-breakpoint
CREATE INDEX "mail_conversations_attente_idx" ON "mail_conversations" USING btree ("instance_id","attente_jusqua");--> statement-breakpoint
CREATE INDEX "mail_messages_racine_idx" ON "mail_messages" USING btree ("racine");--> statement-breakpoint
CREATE INDEX "mail_messages_en_reponse_idx" ON "mail_messages" USING btree ("en_reponse_a");--> statement-breakpoint
CREATE INDEX "mail_messages_a_pousser_idx" ON "mail_messages" USING btree ("boite_id","a_pousser_at");--> statement-breakpoint
CREATE POLICY "mail_dossiers_instance_isolation" ON "mail_dossiers" AS PERMISSIVE FOR ALL TO public USING (instance_id = nullif(current_setting('app.instance_id', true), '')::uuid) WITH CHECK (instance_id = nullif(current_setting('app.instance_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "mail_exemplaires_instance_isolation" ON "mail_exemplaires" AS PERMISSIVE FOR ALL TO public USING (instance_id = nullif(current_setting('app.instance_id', true), '')::uuid) WITH CHECK (instance_id = nullif(current_setting('app.instance_id', true), '')::uuid);