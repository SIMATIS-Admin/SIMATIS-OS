ALTER TABLE "taches" ADD COLUMN "mission_indicateur_id" uuid;--> statement-breakpoint
ALTER TABLE "taches" ADD CONSTRAINT "taches_mission_indicateur_id_fk" FOREIGN KEY ("mission_indicateur_id") REFERENCES "plan_indicateurs"("id") ON DELETE SET NULL;
