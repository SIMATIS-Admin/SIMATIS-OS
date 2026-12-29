import { useEffect, useState } from 'react';
import {
  createTache,
  fetchOptions,
  saveOptions,
  updateTache,
  type TacheSaisie,
  type TacheVue,
} from '../../api.js';
import { EditionTache, Ensuite, type Enregistrement } from './Edition.js';

export const estSimulation = (r: unknown): r is { simulation: true; message: string } =>
  typeof r === 'object' && r !== null && 'simulation' in r;
const raison = (e: unknown) => (e instanceof Error ? e.message : String(e));

// Créer, modifier et finir une activité, avec la suite proposée une fois qu'elle est faite. `dire`
// reçoit un refus ou l'annonce d'une simulation, null sinon.
export function useActivites(
  slug: string,
  {
    hubspot,
    relire,
    dire,
  }: { hubspot: boolean; relire: () => Promise<void>; dire: (message: string | null) => void },
) {
  const [edition, setEdition] = useState<TacheVue | 'nouvelle' | null>(null);
  const [ensuite, setEnsuite] = useState<TacheVue | null>(null);
  const [proposer, setProposer] = useState(true);
  useEffect(() => {
    fetchOptions().then(
      (o) => setProposer(o.ensuite),
      () => undefined,
    );
  }, []);

  const apres = async (r: unknown) => {
    dire(estSimulation(r) ? r.message : null);
    await relire();
  };
  // Une tâche se change toujours par l'espace auquel elle appartient.
  const slugDe = (t: TacheVue) => t.instance?.slug ?? slug;
  const proposerSuite = (t: TacheVue, r: unknown) => {
    if (proposer && !estSimulation(r) && !t.opportunite?.clos) setEnsuite(t);
  };
  const creer = async ({ hubspot: aussi, ...saisie }: Enregistrement) =>
    apres(await createTache(slug, { ...saisie, hubspot: aussi }));
  // `relu` à false : d'autres suivent, une seule relecture à la fin suffit.
  const modifier = async (t: TacheVue, patch: TacheSaisie, relu = true): Promise<boolean> => {
    try {
      const r = await updateTache(slugDe(t), t.id, patch);
      if (relu) await apres(r);
      else if (estSimulation(r)) dire(r.message);
      return true;
    } catch (e) {
      dire(raison(e));
      return false;
    }
  };
  const cocher = async (t: TacheVue) => {
    try {
      const r = await updateTache(slugDe(t), t.id, { fait: !t.fait });
      await apres(r);
      if (!t.fait) proposerSuite(t, r);
    } catch (e) {
      dire(raison(e));
    }
  };

  const fenetres = (
    <>
      {edition && (
        <EditionTache
          tache={edition === 'nouvelle' ? null : edition}
          hubspot={hubspot}
          slug={edition === 'nouvelle' ? slug : slugDe(edition)}
          onClose={() => setEdition(null)}
          onSave={async ({ hubspot: aussi, ...saisie }) => {
            if (edition === 'nouvelle') {
              await creer({ ...saisie, hubspot: aussi });
              setEdition(null);
              return;
            }
            const r = await updateTache(slugDe(edition), edition.id, saisie);
            setEdition(null);
            await apres(r);
            if (saisie.fait && !edition.fait) proposerSuite(edition, r);
          }}
        />
      )}
      {ensuite && (
        <Ensuite
          apres={ensuite}
          hubspot={hubspot}
          onPlanifier={creer}
          onFermer={(plusJamais) => {
            setEnsuite(null);
            if (plusJamais) {
              setProposer(false);
              void saveOptions({ ensuite: false });
            }
          }}
        />
      )}
    </>
  );
  return {
    ouvrir: setEdition,
    nouvelle: () => setEdition('nouvelle'),
    modifier,
    cocher,
    fenetres,
  };
}
