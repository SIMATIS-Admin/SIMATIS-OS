ALTER TABLE "contacts" ADD COLUMN "prenom" text;--> statement-breakpoint
ALTER TABLE "contacts" ADD COLUMN "nom_famille" text;--> statement-breakpoint
-- `nom` reste le nom complet lu partout. Un prénom ou un nom de famille écrit le recompose ; un nom
-- complet modifié seul rend la séparation fausse : elle est vidée plutôt que de rester périmée.
CREATE FUNCTION "contacts_composer_nom"() RETURNS trigger AS $$
DECLARE
  complet text;
BEGIN
  IF TG_OP = 'UPDATE'
    AND NEW.prenom IS NOT DISTINCT FROM OLD.prenom
    AND NEW.nom_famille IS NOT DISTINCT FROM OLD.nom_famille THEN
    IF NEW.nom IS DISTINCT FROM OLD.nom THEN
      NEW.prenom := NULL;
      NEW.nom_famille := NULL;
    END IF;
    RETURN NEW;
  END IF;
  complet := btrim(concat_ws(' ',
    nullif(btrim(coalesce(NEW.prenom, '')), ''),
    nullif(btrim(coalesce(NEW.nom_famille, '')), '')));
  IF complet <> '' THEN
    NEW.nom := complet;
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;--> statement-breakpoint
CREATE TRIGGER "contacts_composer_nom_trg"
  BEFORE INSERT OR UPDATE OF "nom", "prenom", "nom_famille" ON "contacts"
  FOR EACH ROW EXECUTE FUNCTION "contacts_composer_nom"();
