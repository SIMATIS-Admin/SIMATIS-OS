CREATE TABLE "mail_boites" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"instance_id" uuid NOT NULL,
	"source" text DEFAULT 'natif' NOT NULL,
	"source_id" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"adresse" text NOT NULL,
	"alias" text[] DEFAULT '{}' NOT NULL,
	"fournisseur" text DEFAULT 'gmail' NOT NULL,
	"total" integer DEFAULT 0 NOT NULL,
	"repere" text,
	"curseur" text,
	"a_lire" text[] DEFAULT '{}' NOT NULL,
	"copie_debut_at" timestamp with time zone,
	"copie_finie_at" timestamp with time zone,
	"libelles_at" timestamp with time zone,
	"releve_at" timestamp with time zone,
	"echecs" integer DEFAULT 0 NOT NULL,
	"prochain_essai_at" timestamp with time zone,
	"erreur" text,
	"a_reconnecter" boolean DEFAULT false NOT NULL
);
--> statement-breakpoint
ALTER TABLE "mail_boites" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "mail_conversations" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"instance_id" uuid NOT NULL,
	"source" text DEFAULT 'natif' NOT NULL,
	"source_id" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"boite_id" uuid NOT NULL,
	"cle_fil" text NOT NULL,
	"objet" text,
	"extrait" text DEFAULT '' NOT NULL,
	"interlocuteurs" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"dernier_at" timestamp with time zone NOT NULL,
	"nb_messages" integer DEFAULT 0 NOT NULL,
	"non_lus" integer DEFAULT 0 NOT NULL,
	"en_boite" boolean DEFAULT false NOT NULL,
	"suivi" boolean DEFAULT false NOT NULL,
	"envoye" boolean DEFAULT false NOT NULL,
	"brouillon" boolean DEFAULT false NOT NULL,
	"spam" boolean DEFAULT false NOT NULL,
	"corbeille" boolean DEFAULT false NOT NULL,
	"pieces" boolean DEFAULT false NOT NULL,
	"moi" boolean DEFAULT false NOT NULL,
	"dernier_de_moi" boolean DEFAULT false NOT NULL,
	"attend_reponse" boolean DEFAULT false NOT NULL,
	"sans_reponse_at" timestamp with time zone,
	"contact_id" uuid
);
--> statement-breakpoint
ALTER TABLE "mail_conversations" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "mail_libelles" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"instance_id" uuid NOT NULL,
	"source" text DEFAULT 'natif' NOT NULL,
	"source_id" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"boite_id" uuid NOT NULL,
	"cle" text NOT NULL,
	"nom" text NOT NULL,
	"fond" text,
	"encre" text,
	"entreprise_id" uuid
);
--> statement-breakpoint
ALTER TABLE "mail_libelles" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "mail_message_libelles" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"instance_id" uuid NOT NULL,
	"source" text DEFAULT 'natif' NOT NULL,
	"source_id" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"message_id" uuid NOT NULL,
	"libelle_id" uuid NOT NULL
);
--> statement-breakpoint
ALTER TABLE "mail_message_libelles" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "mail_messages" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"instance_id" uuid NOT NULL,
	"source" text DEFAULT 'natif' NOT NULL,
	"source_id" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"boite_id" uuid NOT NULL,
	"conversation_id" uuid NOT NULL,
	"cle" text NOT NULL,
	"message_id" text,
	"en_reponse_a" text,
	"refs" text[] DEFAULT '{}' NOT NULL,
	"de" jsonb,
	"a" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"cc" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"objet" text,
	"recu_le" timestamp with time zone NOT NULL,
	"extrait" text DEFAULT '' NOT NULL,
	"texte" text,
	"html" text,
	"tronque" boolean DEFAULT false NOT NULL,
	"automatique" boolean DEFAULT false NOT NULL,
	"lu" boolean DEFAULT true NOT NULL,
	"suivi" boolean DEFAULT false NOT NULL,
	"emplacements" text[] DEFAULT '{}' NOT NULL,
	"vu_at" timestamp with time zone NOT NULL,
	"recherche" text DEFAULT '' NOT NULL,
	"index_recherche" "tsvector" GENERATED ALWAYS AS (to_tsvector('simple', recherche)) STORED
);
--> statement-breakpoint
ALTER TABLE "mail_messages" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "mail_pieces" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"instance_id" uuid NOT NULL,
	"source" text DEFAULT 'natif' NOT NULL,
	"source_id" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"message_id" uuid NOT NULL,
	"cle" text NOT NULL,
	"nom" text NOT NULL,
	"type" text NOT NULL,
	"taille" integer DEFAULT 0 NOT NULL,
	"cid" text
);
--> statement-breakpoint
ALTER TABLE "mail_pieces" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "mail_boites" ADD CONSTRAINT "mail_boites_instance_id_instances_id_fk" FOREIGN KEY ("instance_id") REFERENCES "public"."instances"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "mail_conversations" ADD CONSTRAINT "mail_conversations_instance_id_instances_id_fk" FOREIGN KEY ("instance_id") REFERENCES "public"."instances"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "mail_conversations" ADD CONSTRAINT "mail_conversations_boite_id_mail_boites_id_fk" FOREIGN KEY ("boite_id") REFERENCES "public"."mail_boites"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "mail_conversations" ADD CONSTRAINT "mail_conversations_contact_id_contacts_id_fk" FOREIGN KEY ("contact_id") REFERENCES "public"."contacts"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "mail_libelles" ADD CONSTRAINT "mail_libelles_instance_id_instances_id_fk" FOREIGN KEY ("instance_id") REFERENCES "public"."instances"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "mail_libelles" ADD CONSTRAINT "mail_libelles_boite_id_mail_boites_id_fk" FOREIGN KEY ("boite_id") REFERENCES "public"."mail_boites"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "mail_libelles" ADD CONSTRAINT "mail_libelles_entreprise_id_entreprises_id_fk" FOREIGN KEY ("entreprise_id") REFERENCES "public"."entreprises"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "mail_message_libelles" ADD CONSTRAINT "mail_message_libelles_instance_id_instances_id_fk" FOREIGN KEY ("instance_id") REFERENCES "public"."instances"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "mail_message_libelles" ADD CONSTRAINT "mail_message_libelles_message_id_mail_messages_id_fk" FOREIGN KEY ("message_id") REFERENCES "public"."mail_messages"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "mail_message_libelles" ADD CONSTRAINT "mail_message_libelles_libelle_id_mail_libelles_id_fk" FOREIGN KEY ("libelle_id") REFERENCES "public"."mail_libelles"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "mail_messages" ADD CONSTRAINT "mail_messages_instance_id_instances_id_fk" FOREIGN KEY ("instance_id") REFERENCES "public"."instances"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "mail_messages" ADD CONSTRAINT "mail_messages_boite_id_mail_boites_id_fk" FOREIGN KEY ("boite_id") REFERENCES "public"."mail_boites"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "mail_messages" ADD CONSTRAINT "mail_messages_conversation_id_mail_conversations_id_fk" FOREIGN KEY ("conversation_id") REFERENCES "public"."mail_conversations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "mail_pieces" ADD CONSTRAINT "mail_pieces_instance_id_instances_id_fk" FOREIGN KEY ("instance_id") REFERENCES "public"."instances"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "mail_pieces" ADD CONSTRAINT "mail_pieces_message_id_mail_messages_id_fk" FOREIGN KEY ("message_id") REFERENCES "public"."mail_messages"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "mail_boites_adresse_idx" ON "mail_boites" USING btree ("instance_id","adresse");--> statement-breakpoint
CREATE UNIQUE INDEX "mail_conversations_fil_idx" ON "mail_conversations" USING btree ("boite_id","cle_fil");--> statement-breakpoint
CREATE INDEX "mail_conversations_boite_idx" ON "mail_conversations" USING btree ("instance_id","en_boite","dernier_at");--> statement-breakpoint
CREATE INDEX "mail_conversations_date_idx" ON "mail_conversations" USING btree ("instance_id","dernier_at");--> statement-breakpoint
CREATE INDEX "mail_conversations_contact_idx" ON "mail_conversations" USING btree ("contact_id");--> statement-breakpoint
CREATE UNIQUE INDEX "mail_libelles_cle_idx" ON "mail_libelles" USING btree ("boite_id","cle");--> statement-breakpoint
CREATE UNIQUE INDEX "mail_message_libelles_paire_idx" ON "mail_message_libelles" USING btree ("message_id","libelle_id");--> statement-breakpoint
CREATE INDEX "mail_message_libelles_libelle_idx" ON "mail_message_libelles" USING btree ("libelle_id");--> statement-breakpoint
CREATE UNIQUE INDEX "mail_messages_cle_idx" ON "mail_messages" USING btree ("boite_id","cle");--> statement-breakpoint
CREATE INDEX "mail_messages_conversation_idx" ON "mail_messages" USING btree ("conversation_id","recu_le");--> statement-breakpoint
CREATE INDEX "mail_messages_message_id_idx" ON "mail_messages" USING btree ("message_id");--> statement-breakpoint
CREATE INDEX "mail_messages_recherche_idx" ON "mail_messages" USING gin ("index_recherche");--> statement-breakpoint
CREATE INDEX "mail_pieces_message_idx" ON "mail_pieces" USING btree ("message_id");--> statement-breakpoint
CREATE POLICY "mail_boites_instance_isolation" ON "mail_boites" AS PERMISSIVE FOR ALL TO public USING (instance_id = nullif(current_setting('app.instance_id', true), '')::uuid) WITH CHECK (instance_id = nullif(current_setting('app.instance_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "mail_conversations_instance_isolation" ON "mail_conversations" AS PERMISSIVE FOR ALL TO public USING (instance_id = nullif(current_setting('app.instance_id', true), '')::uuid) WITH CHECK (instance_id = nullif(current_setting('app.instance_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "mail_libelles_instance_isolation" ON "mail_libelles" AS PERMISSIVE FOR ALL TO public USING (instance_id = nullif(current_setting('app.instance_id', true), '')::uuid) WITH CHECK (instance_id = nullif(current_setting('app.instance_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "mail_message_libelles_instance_isolation" ON "mail_message_libelles" AS PERMISSIVE FOR ALL TO public USING (instance_id = nullif(current_setting('app.instance_id', true), '')::uuid) WITH CHECK (instance_id = nullif(current_setting('app.instance_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "mail_messages_instance_isolation" ON "mail_messages" AS PERMISSIVE FOR ALL TO public USING (instance_id = nullif(current_setting('app.instance_id', true), '')::uuid) WITH CHECK (instance_id = nullif(current_setting('app.instance_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "mail_pieces_instance_isolation" ON "mail_pieces" AS PERMISSIVE FOR ALL TO public USING (instance_id = nullif(current_setting('app.instance_id', true), '')::uuid) WITH CHECK (instance_id = nullif(current_setting('app.instance_id', true), '')::uuid);