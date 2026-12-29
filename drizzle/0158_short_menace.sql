CREATE TABLE "agenda_evenements" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"instance_id" uuid NOT NULL,
	"source" text DEFAULT 'natif' NOT NULL,
	"source_id" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"agenda_id" uuid NOT NULL,
	"event_id" text NOT NULL,
	"cle" text NOT NULL,
	"uid" text NOT NULL,
	"occurrence" text DEFAULT '' NOT NULL,
	"titre" text DEFAULT '' NOT NULL,
	"description" text,
	"lieu" text,
	"debut" timestamp with time zone NOT NULL,
	"fin" timestamp with time zone NOT NULL,
	"journee" boolean DEFAULT false NOT NULL,
	"occupe" boolean DEFAULT true NOT NULL,
	"organisateur" text,
	"invites" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"ma_reponse" text,
	"lien_visio" text,
	"lien" text,
	"couleur" text,
	"regle" text,
	"rappel_min" integer,
	"id_os" text,
	"version" text NOT NULL,
	"supprime_le" timestamp with time zone
);
--> statement-breakpoint
ALTER TABLE "agenda_evenements" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "agenda_objets" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"instance_id" uuid NOT NULL,
	"source" text DEFAULT 'natif' NOT NULL,
	"source_id" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"agenda_id" uuid NOT NULL,
	"cle" text NOT NULL,
	"version" text NOT NULL,
	"ics" text NOT NULL
);
--> statement-breakpoint
ALTER TABLE "agenda_objets" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "agendas" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"instance_id" uuid NOT NULL,
	"source" text DEFAULT 'natif' NOT NULL,
	"source_id" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"sorte" text NOT NULL,
	"fournisseur" text NOT NULL,
	"cle" text NOT NULL,
	"nom" text NOT NULL,
	"nom_choisi" text,
	"couleur" text,
	"couleur_choisie" text,
	"affiche" boolean DEFAULT true NOT NULL,
	"suivi" boolean DEFAULT false NOT NULL,
	"droits" text NOT NULL,
	"principal" boolean DEFAULT false NOT NULL,
	"genre" text DEFAULT 'simple' NOT NULL,
	"lien" text,
	"repere" text,
	"deplie_le" text,
	"releve_le" timestamp with time zone,
	"vide_le" timestamp with time zone,
	"erreur" text,
	"supprime_le" timestamp with time zone
);
--> statement-breakpoint
ALTER TABLE "agendas" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "agenda_evenements" ADD CONSTRAINT "agenda_evenements_instance_id_instances_id_fk" FOREIGN KEY ("instance_id") REFERENCES "public"."instances"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "agenda_evenements" ADD CONSTRAINT "agenda_evenements_agenda_id_agendas_id_fk" FOREIGN KEY ("agenda_id") REFERENCES "public"."agendas"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "agenda_objets" ADD CONSTRAINT "agenda_objets_instance_id_instances_id_fk" FOREIGN KEY ("instance_id") REFERENCES "public"."instances"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "agenda_objets" ADD CONSTRAINT "agenda_objets_agenda_id_agendas_id_fk" FOREIGN KEY ("agenda_id") REFERENCES "public"."agendas"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "agendas" ADD CONSTRAINT "agendas_instance_id_instances_id_fk" FOREIGN KEY ("instance_id") REFERENCES "public"."instances"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "agenda_evenements_occurrence_idx" ON "agenda_evenements" USING btree ("agenda_id","uid","occurrence");--> statement-breakpoint
CREATE INDEX "agenda_evenements_debut_idx" ON "agenda_evenements" USING btree ("instance_id","debut");--> statement-breakpoint
CREATE INDEX "agenda_evenements_event_idx" ON "agenda_evenements" USING btree ("instance_id","event_id");--> statement-breakpoint
CREATE INDEX "agenda_evenements_uid_idx" ON "agenda_evenements" USING btree ("instance_id","uid");--> statement-breakpoint
CREATE UNIQUE INDEX "agenda_objets_cle_idx" ON "agenda_objets" USING btree ("agenda_id","cle");--> statement-breakpoint
CREATE UNIQUE INDEX "agendas_cle_idx" ON "agendas" USING btree ("instance_id","fournisseur","cle");--> statement-breakpoint
CREATE POLICY "agenda_evenements_instance_isolation" ON "agenda_evenements" AS PERMISSIVE FOR ALL TO public USING (instance_id = nullif(current_setting('app.instance_id', true), '')::uuid) WITH CHECK (instance_id = nullif(current_setting('app.instance_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "agenda_objets_instance_isolation" ON "agenda_objets" AS PERMISSIVE FOR ALL TO public USING (instance_id = nullif(current_setting('app.instance_id', true), '')::uuid) WITH CHECK (instance_id = nullif(current_setting('app.instance_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "agendas_instance_isolation" ON "agendas" AS PERMISSIVE FOR ALL TO public USING (instance_id = nullif(current_setting('app.instance_id', true), '')::uuid) WITH CHECK (instance_id = nullif(current_setting('app.instance_id', true), '')::uuid);--> statement-breakpoint
-- Rien n'est encore copié : le premier relevé est à faire tout de suite.
UPDATE "connexions" SET "derniere_synchro" = NULL, "derniere_tentative" = NULL, "derniere_erreur" = NULL WHERE "kind" = 'agenda';
