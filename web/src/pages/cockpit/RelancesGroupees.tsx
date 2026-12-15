import { useCallback, useEffect, useRef, useState } from 'react';
import {
  fetchBrouillonsPrepares,
  fetchMasqueesRelance,
  fetchTaches,
  masquerRelance,
  updateTache,
  type CandidatCockpit,
  type PropositionItem,
} from '../../api.js';
import { actionsParPersonne, type ActionRelance, type Masquees } from '../../aideRelance.js';
import { dansJours } from '../AideRelanceVolet.js';
import { Fenetre } from '../Fenetre.js';
import { SequenceRelance } from '../SequenceRelance.js';
import { personneDe } from './temps.js';

// Un réseau bloqué ne doit pas retenir la fenêtre.
const ATTENTE_MAX = 3_000;

// La séquence de relance sur les mails d'une carte du cockpit, un contact à la fois. L'OS prépare,
// le pilote relit et envoie.
export function RelancesGroupees({
  slug,
  jour,
  taches,
  onFermer,
}: {
  slug: string;
  jour: string;
  // Toutes du même espace, dans l'ordre de la carte.
  taches: CandidatCockpit[];
  // Nombre de tâches qui n'ont pas pu changer de date.
  onFermer: (echecs: number) => void;
}) {
  // La liste est celle du clic : une relecture du cockpit ne change pas la séquence en route.
  // Ni le passage de minuit : le jour reste celui du clic.
  const [demandees] = useState(taches);
  const [jourDemande] = useState(jour);
  const [lu, setLu] = useState<{
    actions: ActionRelance[];
    brouillons: PropositionItem[];
    masquees: Masquees;
    absentes: number;
  } | null>(null);
  const [erreur, setErreur] = useState<string | null>(null);
  // Reports partis sans faire attendre l'écran : la fermeture les attend, pour relire le vrai état.
  const enRoute = useRef<Promise<unknown>[]>([]);
  const echecs = useRef(0);
  const espace = demandees[0]?.espace ?? slug;

  const charger = useCallback(() => {
    setErreur(null);
    const personnes = new Map<string, string[]>();
    for (const t of demandees)
      personnes.set(personneDe(t), [...(personnes.get(personneDe(t)) ?? []), t.sourceId]);
    Promise.all([
      fetchTaches(espace, jourDemande, jourDemande),
      // Sans les brouillons de la routine, l'OS propose son propre texte.
      fetchBrouillonsPrepares(espace).catch(() => []),
      fetchMasqueesRelance(slug).catch(() => ({})),
    ]).then(
      ([semaine, brouillons, masquees]) => {
        const actions = actionsParPersonne([...personnes.values()], semaine, slug);
        setLu({ actions, brouillons, masquees, absentes: personnes.size - actions.length });
      },
      (e: unknown) => setErreur(e instanceof Error ? e.message : String(e)),
    );
  }, [demandees, espace, jourDemande, slug]);
  useEffect(charger, [charger]);

  // Même mémoire que l'aide à la relance : elle ne repropose pas tout de suite la même entreprise.
  // Un « Pas pertinent » ou un report plus lointain y reste tel quel.
  const masquer = (a: ActionRelance, jusqua: number) => {
    if ((lu?.masquees[a.id] ?? 0) < jusqua)
      enRoute.current.push(masquerRelance(slug, a.id, jusqua).catch(() => undefined));
  };
  const reporter = (a: ActionRelance, jours: number) => {
    const jusqua = dansJours(jours);
    masquer(a, jusqua.getTime());
    for (const id of a.tacheIds)
      enRoute.current.push(
        updateTache(espace, id, { echeance: jusqua.toISOString(), localSeul: true }).catch(() => {
          echecs.current += 1;
        }),
      );
  };
  const fermer = () =>
    void Promise.race([
      Promise.all(enRoute.current),
      new Promise((r) => setTimeout(r, ATTENTE_MAX)),
    ]).then(() => onFermer(echecs.current));

  if (lu && lu.actions.length > 0)
    return (
      <SequenceRelance
        slug={slug}
        actions={lu.actions}
        brouillons={lu.brouillons}
        ecarter={false}
        note={
          lu.absentes > 0
            ? `${lu.absentes} autre(s) contact(s) de la carte avai(en)t déjà été traité(s).`
            : null
        }
        onMasquer={reporter}
        onFait={(a, jours) => masquer(a, dansJours(Math.max(jours, 7)).getTime())}
        onFermer={fermer}
      />
    );
  return (
    <Fenetre
      titre="Relances"
      onFermer={() => onFermer(0)}
      pied={
        erreur ? (
          <button type="button" className="btn primary" onClick={charger}>
            Réessayer
          </button>
        ) : undefined
      }
    >
      {erreur ? (
        <p role="alert">Les relances n'ont pas pu être préparées : {erreur}</p>
      ) : (
        <p role="status">
          {lu ? 'Ces relances ont déjà été traitées.' : 'Préparation des relances en cours…'}
        </p>
      )}
    </Fenetre>
  );
}
