import { createHash } from 'node:crypto';
import {
  adopterIcs,
  ecrireIcs,
  invitation,
  lireIcs,
  lireInvitation,
  modifierIcs,
  repondreIcs,
  retirerOccurrence,
} from './ical.js';
import {
  GesteImpossible,
  ModifieAilleurs,
  type Cible,
  type EcrivainAgenda,
  type EvenementLu,
  type Fait,
  type LectureAgenda,
  type ObjetLu,
  type Portee,
  type SaisieEvenement,
} from './types.js';

// Où sont les fichiers d'un agenda : chez Infomaniak, ou dans l'OS.
export type Depot = {
  lire(cle: string): Promise<ObjetLu | null>;
  // `version` null : le fichier ne doit pas exister. Jette `ModifieAilleurs` si elle est périmée.
  poser(cle: string, ics: string, version: string | null): Promise<ObjetLu>;
  retirer(cle: string, version: string): Promise<void>;
};

const adressesDe = (invites: { adresse: string }[], sauf: string[] = []) =>
  invites
    .map((i) => i.adresse.toLowerCase())
    .filter((a) => !sauf.includes(a))
    .sort()
    .join();

// Ce que Marc voyait est-il encore vrai ? La réponse d'un invité, elle, a pu arriver entre-temps.
// `saisie` : ce qu'elle remplace doit être ce qu'il voyait aussi.
export function verifierInchange(
  vu: Cible,
  actuel: EvenementLu | undefined,
  saisie: Partial<SaisieEvenement> = {},
): void {
  const moi = [...(vu.moi ?? []), ...(actuel?.organisateur ? [actuel.organisateur] : [])];
  if (
    !actuel ||
    // Importé sans ses invités : l'OS, lui, les connaît encore, et la saisie les rend.
    (saisie.invites &&
      vu.invites &&
      actuel.invites.length > 0 &&
      adressesDe(actuel.invites, moi) !== adressesDe(vu.invites, moi)) ||
    (saisie.lienVisio !== undefined &&
      vu.lienVisio !== undefined &&
      actuel.lienVisio !== vu.lienVisio) ||
    (saisie.rappelMin !== undefined &&
      vu.rappelMin !== undefined &&
      actuel.rappelMin !== vu.rappelMin) ||
    actuel.titre !== vu.titre ||
    actuel.description !== vu.description ||
    actuel.lieu !== vu.lieu ||
    actuel.journee !== vu.journee ||
    actuel.debut.getTime() !== vu.debut.getTime() ||
    actuel.fin.getTime() !== vu.fin.getTime()
  )
    throw new ModifieAilleurs();
}

// L'événement d'un autre organisateur, ou parti : ce n'est pas à Marc d'y inviter.
export const pasDInvitation = () => {
  throw new ModifieAilleurs();
};
// Déjà supprimé ailleurs : c'est ce que Marc voulait, et il n'y a plus rien à remettre.
export const dejaParti = (uid: string, lecture: LectureAgenda): Fait => ({
  uid,
  lecture,
  invitation: pasDInvitation,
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
// Rien n'a changé.
export const inchange: LectureAgenda = { evenements: [], partiel: true };
const inviter =
  (ics: string, portee: Portee): Fait['invitation'] =>
  (methode, organisateur, invites, envoi) =>
    invitation(ics, {
      ...envoi,
      methode,
      occurrence: portee === 'tout' ? undefined : portee.occurrence,
      organisateur,
      invites,
      maintenant: new Date(),
    });

const JOUR = 86_400_000;
// Ce que dit un fichier, sans ce que le serveur y met de son côté ni les réponses des invités.
function contenu(ics: string, debut: Date): string {
  const periode = {
    du: new Date(debut.getTime() - 60 * JOUR),
    au: new Date(debut.getTime() + 400 * JOUR),
  };
  const lus = lireIcs(ics, { ...periode, moi: [], cle: '', version: '' });
  if (lus.length === 0) return ics;
  return JSON.stringify(
    lus
      .sort((a, b) => a.occurrence.localeCompare(b.occurrence))
      .map((e) => ({ ...e, maReponse: null, invites: adressesDe(e.invites) })),
  );
}

export function ecrivainIcs(depot: Depot): EcrivainAgenda {
  function verifier(vu: Cible, { ics, version }: ObjetLu, saisie?: Partial<SaisieEvenement>) {
    const lus = lireIcs(ics, { du: vu.debut, au: vu.fin, moi: [], cle: vu.cle, version });
    verifierInchange(
      vu,
      lus.find((e) => e.uid === vu.uid && e.occurrence === vu.occurrence),
      saisie,
    );
  }
  // La version à écraser pour annuler : celle du geste, ou une autre si le rendez-vous est redevenu
  // ce que le geste en avait fait (un geste suivant, annulé avant lui).
  async function versionDe(laisse: ObjetLu, debut: Date): Promise<string> {
    const actuel = await depot.lire(laisse.cle);
    if (!actuel) throw new ModifieAilleurs();
    if (
      actuel.version !== laisse.version &&
      contenu(actuel.ics, debut) !== contenu(laisse.ics, debut)
    )
      throw new ModifieAilleurs();
    return actuel.version;
  }
  const remettre = async (laisse: ObjetLu, ics: string, debut: Date) =>
    range(await depot.poser(laisse.cle, ics, await versionDe(laisse, debut)));
  // Pose l'un, puis retire l'autre : à aucun moment l'événement ne manque.
  async function echanger(ancien: ObjetLu, cle: string, ics: string): Promise<ObjetLu> {
    const pose = await depot.poser(cle, ics, null).catch(async (erreur: unknown) => {
      // Resté d'un essai interrompu.
      const deja = erreur instanceof ModifieAilleurs ? await depot.lire(cle) : null;
      if (!deja) throw erreur;
      return depot.poser(cle, ics, deja.version);
    });
    try {
      await depot.retirer(ancien.cle, ancien.version);
    } catch (erreur) {
      // Le serveur n'a pas répondu, mais il a pu le faire : le nouveau ne repart que si l'ancien est là.
      if (await depot.lire(ancien.cle)) {
        await depot.retirer(pose.cle, pose.version);
        throw erreur;
      }
    }
    return pose;
  }
  return {
    async creer(agenda, saisie, { id, idOs, organisateur }) {
      const cle = `${agenda.replace(/\/$/, '')}/${id}.ics`;
      const ics = ecrireIcs(id, saisie, { organisateur, idOs, maintenant: new Date() });
      const o = await depot.poser(cle, ics, null).catch(async (erreur: unknown) => {
        const deja = erreur instanceof ModifieAilleurs ? await depot.lire(cle) : null;
        if (!deja) throw erreur;
        // Envoyé deux fois : la seconde saisie corrige peut-être la première.
        const corrige = modifierIcs(deja.ics, 'tout', saisie, new Date());
        const debut = new Date(saisie.debut);
        return contenu(corrige, debut) === contenu(deja.ics, debut)
          ? deja
          : depot.poser(cle, corrige, deja.version);
      });
      return {
        uid: id,
        lecture: range(o),
        invitation: inviter(o.ics, 'tout'),
        async defaire() {
          await depot.retirer(cle, await versionDe(o, new Date(saisie.debut)));
          return parti(cle);
        },
      };
    },

    async modifier(_agenda, vu, portee, saisie) {
      const avant = await depot.lire(vu.cle);
      if (!avant) throw new ModifieAilleurs();
      verifier(vu, avant, saisie);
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
        defaire: () => remettre(apres, avant.ics, vu.debut),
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
        defaire: () => remettre(apres, avant.ics, vu.debut),
      };
    },

    async relire(_agenda, vu) {
      const o = await depot.lire(vu.cle);
      if (!o) throw new ModifieAilleurs();
      verifier(vu, o);
      return {
        uid: vu.uid,
        lecture: inchange,
        invitation: inviter(o.ics, 'tout'),
        defaire: () => Promise.resolve(inchange),
      };
    },

    async adopter(agenda, vu, { uid, organisateur, invites, saisie }) {
      const avant = await depot.lire(vu.cle);
      if (!avant) throw new ModifieAilleurs();
      verifier(vu, avant, saisie);
      const maintenant = new Date();
      const repris = adopterIcs(avant.ics, { uid, organisateur, invites, maintenant });
      const ics = modifierIcs(repris, 'tout', saisie, maintenant, vu.occurrence || undefined);
      // Toujours le même nom : repris deux fois, il n'y en a qu'un.
      const nom = createHash('sha256').update(uid).digest('hex').slice(0, 32);
      const cle = `${agenda.replace(/\/$/, '')}/${nom}.ics`;
      const apres = await echanger(avant, cle, ics);
      return {
        uid,
        lecture: { ...range(apres), source: parti(avant.cle) },
        invitation: inviter(apres.ics, 'tout'),
        async defaire() {
          const actuel = { ...apres, version: await versionDe(apres, vu.debut) };
          const remis = await echanger(actuel, avant.cle, avant.ics);
          return { ...parti(cle), source: range(remis) };
        },
      };
    },

    async repondre(agenda, { ics, cle, id, moi, reponse }) {
      const lue = lireInvitation(ics, moi);
      if (!lue?.debut) throw new GesteImpossible('Cette invitation ne se lit pas.');
      const { uid, debut } = lue;
      const ou = cle ?? `${agenda.replace(/\/$/, '')}/${id}.ics`;
      const avant = await depot.lire(ou);
      const apres = await depot.poser(
        ou,
        repondreIcs(ics, avant?.ics ?? null, moi, reponse),
        avant?.version ?? null,
      );
      return {
        uid,
        lecture: range(apres),
        invitation: pasDInvitation,
        async defaire() {
          if (avant) return remettre(apres, avant.ics, debut);
          await depot.retirer(ou, await versionDe(apres, debut));
          return parti(ou);
        },
      };
    },
  };
}
