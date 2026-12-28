import { desc, eq } from 'drizzle-orm';
import { connexions } from '../connexions/schema.js';
import type { Executor } from '../db.js';
import { currentInstance } from '../db/columns.js';
import { withInstance } from '../db/context.js';
import type { Instance } from '../instances/schema.js';
import { decaler, jourDe } from '../pilotage/realisees.js';
import { concerne, ROUTINES, resume, rythme } from './params.js';
import { heurePrevue } from './planification.js';
import { FOURNISSEURS } from './prealable.js';
import { postes, type EtatPoste } from './schema.js';
import { dernieresExecutions, listerRoutines } from './service.js';

// A runner polls every 30 s: beyond two minutes without news, it is considered stopped.
const PRESENCE_MS = 2 * 60_000;
// L'exécuteur arrête une routine à 50 minutes : au-delà d'une heure, une exécution ouverte est suspecte.
const OUVERTE_SUSPECTE_MS = 3_600_000;
const FUSEAU = 'Europe/Paris';

export type Etat = 'ok' | 'attention' | 'manque';
export type Controle = { id: string; libelle: string; etat: Etat; detail: string; action?: string };

const NOM_CONNEXION = { messagerie: 'Messagerie', agenda: 'Agenda' } as const;

const depuis = (date: Date, maintenant: Date) => {
  const min = Math.round((maintenant.getTime() - date.getTime()) / 60_000);
  if (min < 60) return `${min} min`;
  const h = Math.round(min / 60);
  return h < 48 ? `${h} h` : `${Math.round(h / 24)} jours`;
};

// Next scheduled run within a week, if the routine is clock-driven.
function prochaine(
  cle: (typeof ROUTINES)[number]['cle'],
  params: Record<string, unknown>,
  maintenant: Date,
) {
  const jour = jourDe(maintenant, FUSEAU);
  for (let k = 0; k < 8; k += 1) {
    const at = heurePrevue(cle, params, decaler(jour, k));
    if (at && at > maintenant) return at;
  }
  return null;
}

const CONNEXION_CLAUDE: Record<
  EtatPoste['claude'],
  { etat: Etat; detail: (duree: string) => string; action?: string }
> = {
  ok: { etat: 'ok', detail: () => 'Session ouverte sur le Mac.' },
  deconnecte: {
    etat: 'manque',
    detail: (d) =>
      `Déconnecté depuis ${d}. Les routines attendent, elles partiront dès la reconnexion.`,
    action: 'reconnecter',
  },
  limite: {
    etat: 'attention',
    detail: (d) =>
      `Limite d'usage atteinte depuis ${d}. Les routines attendent, elles partiront d'elles-mêmes.`,
  },
  reseau: {
    etat: 'attention',
    detail: (d) =>
      `Injoignable depuis ${d} : le réseau du Mac, ou Claude surchargé. Un nouvel essai a lieu toutes les 10 minutes.`,
  },
};

export async function dernierPoste(db: Executor, maintenant: Date) {
  const [poste] = await db.select().from(postes).orderBy(desc(postes.vuLe)).limit(1);
  return { poste, enVie: !!poste && maintenant.getTime() - poste.vuLe.getTime() < PRESENCE_MS };
}

// What each routine needs to run, checked one by one: runner, Claude Code, skill, connections.
export async function santeRoutines(db: Executor, instance: Instance, maintenant = new Date()) {
  const { poste, enVie } = await dernierPoste(db, maintenant);

  return withInstance(db, instance.id, async (tx) => {
    const routines = (await listerRoutines(tx)).filter((r) => concerne(r.cle, instance));
    const dernieres = await dernieresExecutions(tx);
    const conn = await tx
      .select({ kind: connexions.kind, fournisseur: connexions.fournisseur, etat: connexions.etat })
      .from(connexions)
      .where(eq(connexions.instanceId, currentInstance));
    const branchee = (kind: 'messagerie' | 'agenda') => {
      const c = conn.find((x) => x.kind === kind);
      if (!c || c.etat === 'non_configuree') return false;
      if (c.fournisseur === 'fake') return instance.type === 'prospect';
      return FOURNISSEURS[kind].includes(c.fournisseur) && c.etat !== 'erreur';
    };

    const executeur: Controle =
      poste && enVie
        ? {
            id: 'executeur',
            libelle: "L'exécuteur tourne sur l'ordinateur",
            etat: 'ok',
            detail: `${poste.nom}, dernier signe de vie il y a ${depuis(poste.vuLe, maintenant)}.`,
          }
        : {
            id: 'executeur',
            libelle: "L'exécuteur tourne sur l'ordinateur",
            etat: 'manque',
            detail: poste
              ? `Aucun signe de vie depuis ${depuis(poste.vuLe, maintenant)} (${poste.nom}) : le Mac est éteint, en veille ou hors réseau. Les routines partiront à son réveil.`
              : "Il n'a jamais tourné : les routines sont demandées mais personne ne les lance.",
            action: 'executeur',
          };
    const claude: Controle = poste?.claude
      ? { id: 'claude', libelle: 'Claude Code est installé', etat: 'ok', detail: poste.claude }
      : {
          id: 'claude',
          libelle: 'Claude Code est installé',
          etat: 'manque',
          detail: poste
            ? "L'exécuteur ne trouve pas la commande claude sur ce poste."
            : "Inconnu tant que l'exécuteur n'a pas tourné.",
          action: 'claude',
        };

    const session: Controle[] = poste?.etat
      ? [
          {
            id: 'connexion-claude',
            libelle: 'Claude est connecté',
            etat: CONNEXION_CLAUDE[poste.etat.claude].etat,
            detail: CONNEXION_CLAUDE[poste.etat.claude].detail(
              depuis(new Date(poste.etat.depuis), maintenant),
            ),
            ...(CONNEXION_CLAUDE[poste.etat.claude].action
              ? { action: CONNEXION_CLAUDE[poste.etat.claude].action }
              : {}),
          },
        ]
      : [];

    return {
      executeur: { actif: enVie, poste: poste?.nom ?? null, vuLe: poste?.vuLe ?? null },
      routines: routines.map((r) => {
        const def = ROUTINES.find((x) => x.cle === r.cle);
        const etapes = (def?.etapes ?? []).map((e) => ({
          texte: e.texte,
          besoin: e.besoin ?? null,
          bloquee: e.besoin ? !branchee(e.besoin) : false,
        }));
        const skill: Controle = poste?.skills.includes(r.skill)
          ? {
              id: 'skill',
              libelle: `La skill « ${r.skill} » existe`,
              etat: 'ok',
              detail: 'Trouvée dans ~/.claude/skills.',
            }
          : {
              id: 'skill',
              libelle: `La skill « ${r.skill} » existe`,
              etat: 'manque',
              detail: poste
                ? `Absente de ~/.claude/skills sur ${poste.nom} : Claude ne saura pas quoi faire.`
                : "Inconnu tant que l'exécuteur n'a pas tourné.",
              action: 'skill',
            };
        const besoins = [...new Set(etapes.flatMap((e) => (e.besoin ? [e.besoin] : [])))];
        const connexionsCtl: Controle[] = besoins.map((b) => {
          const premiere = etapes.find((e) => e.besoin === b);
          return branchee(b)
            ? {
                id: b,
                libelle: `${NOM_CONNEXION[b]} branchée`,
                etat: 'ok',
                detail: 'Connexion de cette instance.',
              }
            : {
                id: b,
                libelle: `${NOM_CONNEXION[b]} branchée`,
                etat: 'attention',
                detail: `Sans elle, la routine s'arrête à l'étape « ${premiere?.texte ?? ''} ».`,
                action: 'connexions',
              };
        });
        const quand = prochaine(r.cle, r.params, maintenant);
        const planif: Controle = !r.actif
          ? {
              id: 'actif',
              libelle: 'Routine active',
              etat: 'attention',
              detail: 'En pause : elle ne part ni à l’heure ni à la demande.',
              action: 'activer',
            }
          : {
              id: 'actif',
              libelle: 'Routine active',
              etat: 'ok',
              detail: quand
                ? `Prochaine exécution : ${quand.toLocaleString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit', timeZone: FUSEAU })}.`
                : `${rythme(r.cle, r.params)}.`,
            };
        const derniere = dernieres.find((d) => d.cle === r.cle)?.derniere ?? null;
        const suspecte: Controle[] =
          derniere?.statut === 'en_cours' &&
          derniere.debut &&
          maintenant.getTime() - derniere.debut.getTime() > OUVERTE_SUSPECTE_MS
            ? [
                {
                  id: 'execution',
                  libelle: 'Exécution en cours depuis longtemps',
                  etat: 'attention',
                  detail: `Ouverte depuis ${depuis(derniere.debut, maintenant)} : sans nouvelle du Mac, elle sera fermée puis refaite.`,
                },
              ]
            : [];
        const passage: Controle[] =
          derniere?.statut === 'echouee'
            ? [
                {
                  id: 'dernier-passage',
                  libelle: 'Le dernier passage a échoué',
                  etat: 'attention',
                  detail: derniere.rapport?.echec[0] ?? 'Motif inconnu.',
                },
              ]
            : [];
        const controles = [
          executeur,
          claude,
          ...session,
          skill,
          ...connexionsCtl,
          planif,
          ...suspecte,
          ...passage,
        ];
        const feu: Etat = controles.some((c) => c.etat === 'manque')
          ? 'manque'
          : controles.some((c) => c.etat === 'attention')
            ? 'attention'
            : 'ok';
        return {
          cle: r.cle,
          nom: def?.nom ?? r.cle,
          skill: r.skill,
          actif: r.actif,
          resume: resume(r.cle, r.params),
          feu,
          controles,
          etapes,
          derniere,
        };
      }),
    };
  });
}

// Sign of life sent by the runner at each pass.
export async function signalerPoste(
  db: Executor,
  p: { nom: string; claude: string | null; skills: string[]; etat?: EtatPoste | undefined },
  maintenant = new Date(),
) {
  const valeurs = {
    vuLe: maintenant,
    claude: p.claude,
    skills: p.skills,
    etat: p.etat ?? null,
  };
  await db
    .insert(postes)
    .values({ nom: p.nom, ...valeurs })
    .onConflictDoUpdate({ target: postes.nom, set: valeurs });
}
