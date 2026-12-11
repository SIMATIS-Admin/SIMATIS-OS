import { and, count, eq, gte, isNull, lt, ne, type SQL, sql } from 'drizzle-orm';
import { activites, opportunites, rendezVous } from '../crm/schema.js';
import type { Tx } from '../db.js';
import { currentInstance } from '../db/columns.js';
import { score, SEUIL_CHAUDE } from '../pilotage/tableau.js';
import type { MesureIndicateur } from './schema.js';
import { chargerPlan } from './service.js';
import { calculerSuivi } from './suivi.js';

type Unite = 'nombre' | 'euros' | 'pourcent';
type Fiche = {
  libelle: string;
  unite: Unite;
  // « periode » se rattrape dans le passé ; « instant » n'a de sens qu'au moment du relevé.
  nature: 'periode' | 'instant';
  description: string;
};

// Les mesures proposées pour un indicateur, calculées sur le CRM de l'espace du plan. Pour un
// mandat, c'est la copie du CRM du client tenue par le relais. La saisie manuelle n'en fait pas partie.
export const CATALOGUE: Record<Exclude<MesureIndicateur, 'manuelle'>, Fiche> = {
  rdv: {
    libelle: 'Rendez-vous',
    unite: 'nombre',
    nature: 'periode',
    description: 'Rendez-vous de la période, hors rendez-vous ignorés.',
  },
  opportunites_creees: {
    libelle: 'Opportunités créées',
    unite: 'nombre',
    nature: 'periode',
    description: 'Opportunités créées dans la période.',
  },
  commandes_signees: {
    libelle: 'Commandes signées',
    unite: 'nombre',
    nature: 'periode',
    description:
      'Affaires gagnées dans la période (début d’engagement, à défaut dernière mise à jour).',
  },
  activites: {
    libelle: 'Activités enregistrées',
    unite: 'nombre',
    nature: 'periode',
    description: 'Appels, e-mails, réunions et notes enregistrés dans la période.',
  },
  opportunites_chaudes: {
    libelle: 'Opportunités chaudes',
    unite: 'nombre',
    nature: 'instant',
    description: 'Opportunités ouvertes dont le score de qualification est d’au moins 12 sur 15.',
  },
  pipeline: {
    libelle: 'Pipeline ouvert',
    unite: 'euros',
    nature: 'instant',
    description: 'Montant des opportunités ouvertes (ponctuel + engagements récurrents).',
  },
  avancement_plan: {
    libelle: 'Avancement du plan',
    unite: 'pourcent',
    nature: 'instant',
    description: 'Part des actions faites parmi les actions non abandonnées.',
  },
};

const parisDebutDeJour = (jour: string): SQL =>
  sql`(${jour}::date)::timestamp at time zone 'Europe/Paris'`;
const jourParis = (d: Date): string => d.toLocaleDateString('sv-SE', { timeZone: 'Europe/Paris' });

// La valeur d'une mesure pour la période [debut, fin[ (jours « AAAA-MM-JJ » de Paris). Les mesures
// « instant » ignorent la période : elles disent l'état du moment.
export async function mesurerPlan(
  tx: Tx,
  instanceId: string,
  planId: string,
  mesure: Exclude<MesureIndicateur, 'manuelle'>,
  debut: string,
  fin: string,
): Promise<number> {
  const dedans = (colonne: Parameters<typeof gte>[0]) =>
    and(gte(colonne, parisDebutDeJour(debut)), lt(colonne, parisDebutDeJour(fin)));
  switch (mesure) {
    case 'rdv': {
      const [r] = await tx
        .select({ n: count() })
        .from(rendezVous)
        .where(
          and(
            eq(rendezVous.instanceId, currentInstance),
            ne(rendezVous.statut, 'ignore'),
            dedans(rendezVous.debut),
          ),
        );
      return r?.n ?? 0;
    }
    case 'opportunites_creees': {
      const [r] = await tx
        .select({ n: count() })
        .from(opportunites)
        .where(and(eq(opportunites.instanceId, currentInstance), dedans(opportunites.createdAt)));
      return r?.n ?? 0;
    }
    case 'activites': {
      const [r] = await tx
        .select({ n: count() })
        .from(activites)
        .where(and(eq(activites.instanceId, currentInstance), dedans(activites.at)));
      return r?.n ?? 0;
    }
    case 'commandes_signees': {
      const gagnees = await tx
        .select({
          debutEngagement: opportunites.debutEngagement,
          updatedAt: opportunites.updatedAt,
        })
        .from(opportunites)
        .where(and(eq(opportunites.instanceId, currentInstance), eq(opportunites.clos, 'gagne')));
      return gagnees.filter((o) => {
        const jour = o.debutEngagement ?? jourParis(o.updatedAt);
        return jour >= debut && jour < fin;
      }).length;
    }
    case 'opportunites_chaudes':
    case 'pipeline': {
      const ouvertes = await tx
        .select({
          montant: opportunites.montant,
          mode: opportunites.modeFacturation,
          duree: opportunites.dureeEngagementMois,
          qualification: opportunites.qualification,
        })
        .from(opportunites)
        .where(and(eq(opportunites.instanceId, currentInstance), isNull(opportunites.clos)));
      if (mesure === 'opportunites_chaudes')
        return ouvertes.filter((o) => score(o.qualification) >= SEUIL_CHAUDE).length;
      return ouvertes.reduce(
        (somme, o) => somme + (o.montant ?? 0) * (o.mode === 'recurrent' ? o.duree : 1),
        0,
      );
    }
    case 'avancement_plan': {
      const complet = await chargerPlan(tx, instanceId, planId);
      return calculerSuivi(complet, jourParis(new Date())).avancement.pourcentage;
    }
  }
}
