import { ecrireIcs, invitation, lireIcs, modifierIcs, retirerOccurrence } from './ical.js';
import {
  ModifieAilleurs,
  type Cible,
  type EcrivainAgenda,
  type EvenementLu,
  type Fait,
  type LectureAgenda,
  type ObjetLu,
  type Portee,
} from './types.js';

// Où sont les fichiers d'un agenda : chez Infomaniak, ou dans l'OS.
export type Depot = {
  lire(cle: string): Promise<ObjetLu | null>;
  // `version` null : le fichier ne doit pas exister. Jette `ModifieAilleurs` si elle est périmée.
  poser(cle: string, ics: string, version: string | null): Promise<ObjetLu>;
  retirer(cle: string, version: string): Promise<void>;
};

// Ce que Marc voyait est-il encore vrai ? La réponse d'un invité, elle, a pu arriver entre-temps.
export function verifierInchange(vu: Cible, actuel: EvenementLu | undefined): void {
  if (
    !actuel ||
    actuel.titre !== vu.titre ||
    actuel.description !== vu.description ||
    actuel.lieu !== vu.lieu ||
    actuel.journee !== vu.journee ||
    actuel.debut.getTime() !== vu.debut.getTime() ||
    actuel.fin.getTime() !== vu.fin.getTime()
  )
    throw new ModifieAilleurs();
}

// Déjà supprimé ailleurs : c'est ce que Marc voulait, et il n'y a plus rien à remettre.
export const dejaParti = (uid: string, lecture: LectureAgenda): Fait => ({
  uid,
  lecture,
  invitation: () => {
    throw new ModifieAilleurs();
  },
  defaire: () => Promise.reject(new ModifieAilleurs()),
});

const range = (o: ObjetLu): LectureAgenda => ({
  objets: [o],
  presents: null,
  retires: [],
  repere: null,
  partiel: true,
});
const parti = (cle: string): LectureAgenda => ({
  objets: [],
  presents: null,
  retires: [cle],
  repere: null,
  partiel: true,
});
const inviter =
  (ics: string, portee: Portee): Fait['invitation'] =>
  (methode, organisateur, invites) =>
    invitation(ics, {
      methode,
      occurrence: portee === 'tout' ? undefined : portee.occurrence,
      organisateur,
      invites,
      maintenant: new Date(),
    });

export function ecrivainIcs(depot: Depot): EcrivainAgenda {
  function verifier(vu: Cible, { ics, version }: ObjetLu) {
    const lus = lireIcs(ics, { du: vu.debut, au: vu.fin, moi: [], cle: vu.cle, version });
    verifierInchange(
      vu,
      lus.find((e) => e.uid === vu.uid && e.occurrence === vu.occurrence),
    );
  }
  return {
    async creer(agenda, saisie, { id, idOs, organisateur }) {
      const cle = `${agenda.replace(/\/$/, '')}/${id}.ics`;
      const ics = ecrireIcs(id, saisie, { organisateur, idOs, maintenant: new Date() });
      const o = await depot.poser(cle, ics, null).catch(async (erreur: unknown) => {
        const deja = erreur instanceof ModifieAilleurs ? await depot.lire(cle) : null;
        if (!deja) throw erreur;
        return deja;
      });
      return {
        uid: id,
        lecture: range(o),
        invitation: inviter(o.ics, 'tout'),
        async defaire() {
          await depot.retirer(cle, o.version);
          return parti(cle);
        },
      };
    },

    async modifier(_agenda, vu, portee, saisie) {
      const avant = await depot.lire(vu.cle);
      if (!avant) throw new ModifieAilleurs();
      verifier(vu, avant);
      const ics = modifierIcs(
        avant.ics,
        portee,
        saisie,
        new Date(),
        portee === 'tout' && vu.occurrence ? vu.occurrence : undefined,
      );
      const apres = await depot.poser(vu.cle, ics, avant.version);
      return {
        uid: vu.uid,
        lecture: range(apres),
        invitation: inviter(apres.ics, portee),
        defaire: async () => range(await depot.poser(vu.cle, avant.ics, apres.version)),
      };
    },

    async supprimer(_agenda, vu, portee) {
      const avant = await depot.lire(vu.cle);
      if (!avant) return dejaParti(vu.uid, parti(vu.cle));
      verifier(vu, avant);
      const fait = { uid: vu.uid, invitation: inviter(avant.ics, portee) };
      if (portee === 'tout') {
        await depot.retirer(vu.cle, avant.version);
        return {
          ...fait,
          lecture: parti(vu.cle),
          defaire: async () => range(await depot.poser(vu.cle, avant.ics, null)),
        };
      }
      const ics = retirerOccurrence(avant.ics, portee.occurrence, new Date());
      const apres = await depot.poser(vu.cle, ics, avant.version);
      return {
        ...fait,
        lecture: range(apres),
        defaire: async () => range(await depot.poser(vu.cle, avant.ics, apres.version)),
      };
    },
  };
}
