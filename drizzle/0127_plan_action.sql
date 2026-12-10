CREATE TABLE "plan_acteurs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"instance_id" uuid NOT NULL,
	"source" text DEFAULT 'natif' NOT NULL,
	"source_id" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"plan_id" uuid NOT NULL,
	"camp" text NOT NULL,
	"contact_id" uuid,
	"libelle" text NOT NULL,
	"domaine" text,
	"profil" text
);
--> statement-breakpoint
ALTER TABLE "plan_acteurs" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "plan_actions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"instance_id" uuid NOT NULL,
	"source" text DEFAULT 'natif' NOT NULL,
	"source_id" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"plan_id" uuid NOT NULL,
	"chantier_id" uuid NOT NULL,
	"parent_id" uuid,
	"ref" text NOT NULL,
	"titre" text NOT NULL,
	"livrable" text,
	"debut" date,
	"fin" date,
	"continue" boolean DEFAULT false NOT NULL,
	"statut" text DEFAULT 'a_venir' NOT NULL,
	"avancement" integer,
	"note_privee" text,
	"ordre" integer DEFAULT 0 NOT NULL
);
--> statement-breakpoint
ALTER TABLE "plan_actions" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "plan_chantiers" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"instance_id" uuid NOT NULL,
	"source" text DEFAULT 'natif' NOT NULL,
	"source_id" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"plan_id" uuid NOT NULL,
	"numero" integer NOT NULL,
	"titre" text NOT NULL,
	"priorite" text,
	"couleur" text,
	"ordre" integer DEFAULT 0 NOT NULL
);
--> statement-breakpoint
ALTER TABLE "plan_chantiers" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "plan_jalons" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"instance_id" uuid NOT NULL,
	"source" text DEFAULT 'natif' NOT NULL,
	"source_id" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"plan_id" uuid NOT NULL,
	"date" date NOT NULL,
	"libelle" text NOT NULL,
	"type" text DEFAULT 'jalon' NOT NULL,
	"action_id" uuid,
	"description" text
);
--> statement-breakpoint
ALTER TABLE "plan_jalons" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "plan_phases" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"instance_id" uuid NOT NULL,
	"source" text DEFAULT 'natif' NOT NULL,
	"source_id" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"plan_id" uuid NOT NULL,
	"libelle" text NOT NULL,
	"debut" date NOT NULL,
	"fin" date NOT NULL,
	"ordre" integer DEFAULT 0 NOT NULL
);
--> statement-breakpoint
ALTER TABLE "plan_phases" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "plan_responsabilites" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"instance_id" uuid NOT NULL,
	"source" text DEFAULT 'natif' NOT NULL,
	"source_id" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"action_id" uuid NOT NULL,
	"acteur_id" uuid NOT NULL,
	"role" text NOT NULL,
	"du" date,
	"au" date
);
--> statement-breakpoint
ALTER TABLE "plan_responsabilites" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "plans_action" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"instance_id" uuid NOT NULL,
	"source" text DEFAULT 'natif' NOT NULL,
	"source_id" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"nature" text NOT NULL,
	"entreprise_id" uuid,
	"titre" text NOT NULL,
	"source_type" text DEFAULT 'autre' NOT NULL,
	"source_ref" text,
	"demarrage" date,
	"demarrage_confirme" boolean DEFAULT false NOT NULL,
	"statut" text DEFAULT 'brouillon' NOT NULL,
	"note_privee" text
);
--> statement-breakpoint
ALTER TABLE "plans_action" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "plan_acteurs" ADD CONSTRAINT "plan_acteurs_instance_id_instances_id_fk" FOREIGN KEY ("instance_id") REFERENCES "public"."instances"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "plan_acteurs" ADD CONSTRAINT "plan_acteurs_plan_id_plans_action_id_fk" FOREIGN KEY ("plan_id") REFERENCES "public"."plans_action"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "plan_acteurs" ADD CONSTRAINT "plan_acteurs_contact_id_contacts_id_fk" FOREIGN KEY ("contact_id") REFERENCES "public"."contacts"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "plan_actions" ADD CONSTRAINT "plan_actions_instance_id_instances_id_fk" FOREIGN KEY ("instance_id") REFERENCES "public"."instances"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "plan_actions" ADD CONSTRAINT "plan_actions_plan_id_plans_action_id_fk" FOREIGN KEY ("plan_id") REFERENCES "public"."plans_action"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "plan_actions" ADD CONSTRAINT "plan_actions_chantier_id_plan_chantiers_id_fk" FOREIGN KEY ("chantier_id") REFERENCES "public"."plan_chantiers"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "plan_actions" ADD CONSTRAINT "plan_actions_parent_id_plan_actions_id_fk" FOREIGN KEY ("parent_id") REFERENCES "public"."plan_actions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "plan_chantiers" ADD CONSTRAINT "plan_chantiers_instance_id_instances_id_fk" FOREIGN KEY ("instance_id") REFERENCES "public"."instances"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "plan_chantiers" ADD CONSTRAINT "plan_chantiers_plan_id_plans_action_id_fk" FOREIGN KEY ("plan_id") REFERENCES "public"."plans_action"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "plan_jalons" ADD CONSTRAINT "plan_jalons_instance_id_instances_id_fk" FOREIGN KEY ("instance_id") REFERENCES "public"."instances"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "plan_jalons" ADD CONSTRAINT "plan_jalons_plan_id_plans_action_id_fk" FOREIGN KEY ("plan_id") REFERENCES "public"."plans_action"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "plan_jalons" ADD CONSTRAINT "plan_jalons_action_id_plan_actions_id_fk" FOREIGN KEY ("action_id") REFERENCES "public"."plan_actions"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "plan_phases" ADD CONSTRAINT "plan_phases_instance_id_instances_id_fk" FOREIGN KEY ("instance_id") REFERENCES "public"."instances"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "plan_phases" ADD CONSTRAINT "plan_phases_plan_id_plans_action_id_fk" FOREIGN KEY ("plan_id") REFERENCES "public"."plans_action"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "plan_responsabilites" ADD CONSTRAINT "plan_responsabilites_instance_id_instances_id_fk" FOREIGN KEY ("instance_id") REFERENCES "public"."instances"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "plan_responsabilites" ADD CONSTRAINT "plan_responsabilites_action_id_plan_actions_id_fk" FOREIGN KEY ("action_id") REFERENCES "public"."plan_actions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "plan_responsabilites" ADD CONSTRAINT "plan_responsabilites_acteur_id_plan_acteurs_id_fk" FOREIGN KEY ("acteur_id") REFERENCES "public"."plan_acteurs"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "plans_action" ADD CONSTRAINT "plans_action_instance_id_instances_id_fk" FOREIGN KEY ("instance_id") REFERENCES "public"."instances"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "plans_action" ADD CONSTRAINT "plans_action_entreprise_id_entreprises_id_fk" FOREIGN KEY ("entreprise_id") REFERENCES "public"."entreprises"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "plan_acteurs_instance_idx" ON "plan_acteurs" USING btree ("instance_id");--> statement-breakpoint
CREATE INDEX "plan_acteurs_plan_idx" ON "plan_acteurs" USING btree ("plan_id");--> statement-breakpoint
CREATE INDEX "plan_actions_instance_idx" ON "plan_actions" USING btree ("instance_id");--> statement-breakpoint
CREATE INDEX "plan_actions_plan_idx" ON "plan_actions" USING btree ("plan_id");--> statement-breakpoint
CREATE INDEX "plan_actions_chantier_idx" ON "plan_actions" USING btree ("chantier_id");--> statement-breakpoint
CREATE INDEX "plan_chantiers_instance_idx" ON "plan_chantiers" USING btree ("instance_id");--> statement-breakpoint
CREATE INDEX "plan_chantiers_plan_idx" ON "plan_chantiers" USING btree ("plan_id");--> statement-breakpoint
CREATE INDEX "plan_jalons_instance_idx" ON "plan_jalons" USING btree ("instance_id");--> statement-breakpoint
CREATE INDEX "plan_jalons_plan_idx" ON "plan_jalons" USING btree ("plan_id");--> statement-breakpoint
CREATE INDEX "plan_phases_instance_idx" ON "plan_phases" USING btree ("instance_id");--> statement-breakpoint
CREATE INDEX "plan_phases_plan_idx" ON "plan_phases" USING btree ("plan_id");--> statement-breakpoint
CREATE INDEX "plan_responsabilites_instance_idx" ON "plan_responsabilites" USING btree ("instance_id");--> statement-breakpoint
CREATE INDEX "plan_responsabilites_action_idx" ON "plan_responsabilites" USING btree ("action_id");--> statement-breakpoint
CREATE INDEX "plans_action_instance_idx" ON "plans_action" USING btree ("instance_id");--> statement-breakpoint
CREATE POLICY "plan_acteurs_instance_isolation" ON "plan_acteurs" AS PERMISSIVE FOR ALL TO public USING (instance_id = nullif(current_setting('app.instance_id', true), '')::uuid) WITH CHECK (instance_id = nullif(current_setting('app.instance_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "plan_actions_instance_isolation" ON "plan_actions" AS PERMISSIVE FOR ALL TO public USING (instance_id = nullif(current_setting('app.instance_id', true), '')::uuid) WITH CHECK (instance_id = nullif(current_setting('app.instance_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "plan_chantiers_instance_isolation" ON "plan_chantiers" AS PERMISSIVE FOR ALL TO public USING (instance_id = nullif(current_setting('app.instance_id', true), '')::uuid) WITH CHECK (instance_id = nullif(current_setting('app.instance_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "plan_jalons_instance_isolation" ON "plan_jalons" AS PERMISSIVE FOR ALL TO public USING (instance_id = nullif(current_setting('app.instance_id', true), '')::uuid) WITH CHECK (instance_id = nullif(current_setting('app.instance_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "plan_phases_instance_isolation" ON "plan_phases" AS PERMISSIVE FOR ALL TO public USING (instance_id = nullif(current_setting('app.instance_id', true), '')::uuid) WITH CHECK (instance_id = nullif(current_setting('app.instance_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "plan_responsabilites_instance_isolation" ON "plan_responsabilites" AS PERMISSIVE FOR ALL TO public USING (instance_id = nullif(current_setting('app.instance_id', true), '')::uuid) WITH CHECK (instance_id = nullif(current_setting('app.instance_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "plans_action_instance_isolation" ON "plans_action" AS PERMISSIVE FOR ALL TO public USING (instance_id = nullif(current_setting('app.instance_id', true), '')::uuid) WITH CHECK (instance_id = nullif(current_setting('app.instance_id', true), '')::uuid);