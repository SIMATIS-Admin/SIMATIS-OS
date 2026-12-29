import { useRef, useState } from 'react';
import {
  creerEvenement,
  fetchEvenement,
  modifierEvenement,
  nouvelId,
  type FicheEvenement,
  type MailInvitation,
  type Portee,
} from '../../agenda.js';
import { regler } from './courrier.js';
import {
  changements,
  estCommencee,
  nouvelleSaisie,
  retouches,
  saisieDe,
  versEvenement,
  type Depart,
  type Saisie,
} from './saisie.js';
import { jourDit, quandDit } from './temps.js';
import type { useGestes } from './useGestes.js';

export type Edition = {
  // Celui du formulaire, et du rendez-vous qu'il crée : l'envoyer deux fois n'en crée qu'un.
  id: string;
  // Ce dont le formulaire part, et ce qu'il montre en s'ouvrant.
  base: Saisie;
  saisie: Saisie;
  // Une saisie laissée en plan, remise dans le formulaire.
  reprise: boolean;
  modifie?: { id: string; version: string; serie: boolean };
};
// `ferme` : ce qui se dit quand le formulaire n'est plus là pour montrer le refus.
type Echec = { texte: string; ferme?: string };
const cleDe = ({ modifie, base }: Edition) => modifie?.id ?? base.genre;

// Le formulaire ouvert, et les saisies fermées avant d'avoir été enregistrées.
export function useEdition(slug: string, { geste, inviter, dire }: ReturnType<typeof useGestes>) {
  const [edition, setEdition] = useState<Edition | null>(null);
  const ouverte = useRef(edition);
  ouverte.current = edition;
  const brouillons = useRef(new Map<string, Partial<Saisie>>());
  const partis = useRef(new Set<string>());

  const garder = (e: Edition, s: Saisie) => {
    // Une création se garde entière : son mail parle de l'heure qu'elle avait.
    const change = e.modifie ? retouches(e.base, s) : estCommencee(s) ? s : {};
    if (Object.keys(change).length === 0) brouillons.current.delete(cleDe(e));
    else brouillons.current.set(cleDe(e), change);
  };
  const ouvrir = (
    cle: string,
    base: Saisie,
    modifie?: Edition['modifie'],
    nature?: Depart['nature'],
  ) => {
    const avant = brouillons.current.get(cle);
    // « La reprendre » n'a plus rien à reprendre.
    dire((f) => (f?.mot ? null : f));
    const saisie = { ...base, ...avant };
    // À une création, c'est l'heure qu'on vient de choisir qui compte.
    const { jour, jourFin, de, duree, agendaId } = base;
    const horaire = { jour, jourFin, de, duree, agendaId };
    setEdition({
      id: nouvelId(),
      base,
      saisie: modifie ? saisie : regler(saisie, horaire, nature ? { nature } : {}),
      reprise: avant !== undefined,
      ...(modifie ? { modifie } : {}),
    });
  };

  // La même saisie, pour un autre rendez-vous.
  const reprendre = (e: Edition, s: Saisie) => {
    if (ouverte.current) return garder(e, s);
    brouillons.current.delete(cleDe(e));
    setEdition({ id: nouvelId(), base: e.base, saisie: s, reprise: true });
  };

  // `mail` absent : l'OS demandera s'il faut prévenir. Null : non.
  const envoyer = async (
    e: Edition,
    s: Saisie,
    portee: Portee,
    mail?: MailInvitation | null,
  ): Promise<Echec | null> => {
    const { id, modifie } = e;
    const nomme = (texte: string) => `« ${versEvenement(s).titre} » : ${texte}`;
    if (!modifie) {
      const saisie = versEvenement(s);
      const { titre, debut } = saisie;
      const creer = () =>
        creerEvenement(slug, { id, ...(s.agendaId ? { agendaId: s.agendaId } : {}), saisie });
      const texte = s.journee ? `${titre}, ${jourDit(s.jour)}.` : `${titre}, ${quandDit(debut)}.`;
      const refus = await (mail === undefined
        ? geste(creer, texte)
        : inviter(creer, texte, mail, () => reprendre(e, s)));
      if (!refus?.perdue) return refus;
      return {
        texte:
          'L’OS n’a pas répondu. Vous pouvez recommencer : le rendez-vous ne sera pas créé deux fois.',
        ferme: nomme(refus.texte),
      };
    }
    const saisie = changements(e.base, s);
    if (Object.keys(saisie).length === 0) return null;
    const deplace = saisie.debut !== undefined && !s.journee;
    const refus = await geste(
      () =>
        modifierEvenement(slug, modifie.id, {
          version: modifie.version,
          portee: modifie.serie ? portee : 'une',
          saisie,
        }),
      deplace ? `Rendez-vous déplacé au ${quandDit(saisie.debut!)}.` : 'Rendez-vous modifié.',
      { id: modifie.id },
    );
    if (refus?.perdue) return { texte: refus.texte, ferme: nomme(refus.texte) };
    if (!refus?.ailleurs) return refus;
    // La saisie reste : elle s'appuiera sur le rendez-vous tel qu'il est maintenant.
    const f = await fetchEvenement(slug, modifie.id).catch(() => null);
    if (!f) return { texte: 'Ce rendez-vous n’est plus dans l’agenda.' };
    setEdition((o) => (o?.id === id ? { ...o, modifie: { ...modifie, version: f.version } } : o));
    return {
      texte:
        'Ce rendez-vous a changé ailleurs entre-temps. Enregistrez à nouveau pour garder vos changements.',
    };
  };

  return {
    edition,
    nouveau: (genre: Saisie['genre'], depart: Depart) =>
      ouvrir(genre, nouvelleSaisie(genre, depart), undefined, depart.nature),
    modifier: (f: FicheEvenement) =>
      ouvrir(f.id, saisieDe(f), { id: f.id, version: f.version, serie: f.serie }),
    vider: () => {
      if (!edition) return;
      brouillons.current.delete(cleDe(edition));
      setEdition({ ...edition, id: nouvelId(), saisie: edition.base, reprise: false });
    },
    fermer: (s: Saisie) => {
      // Ce qui est en train de partir n'est pas laissé en plan.
      if (edition && !partis.current.has(edition.id)) {
        garder(edition, s);
        if (s.courrier && estCommencee(s))
          dire({
            texte: s.invites.length
              ? 'Invitation fermée, rien n’est parti.'
              : 'Rendez-vous fermé, rien n’est enregistré.',
            mot: s.invites.length ? 'La reprendre' : 'Le reprendre',
            annuler: () => Promise.resolve(reprendre(edition, s)),
          });
      }
      setEdition(null);
    },
    // Rend la raison d'un refus.
    enregistrer: async (
      s: Saisie,
      portee: Portee,
      mail?: MailInvitation | null,
    ): Promise<string | null> => {
      const e = edition!;
      brouillons.current.delete(cleDe(e));
      partis.current.add(e.id);
      const refus = await envoyer(e, s, portee, mail);
      partis.current.delete(e.id);
      if (refus === null) setEdition((o) => (o?.id === e.id ? null : o));
      else if (ouverte.current?.id !== e.id) {
        if (!brouillons.current.has(cleDe(e))) garder(e, s);
        const { titre } = versEvenement(s);
        const quoi = refus.ferme ?? `« ${titre} » n’est pas enregistré. ${refus.texte}`;
        const retour = e.modifie ? 'quand vous le modifierez' : 'avec le bouton Créer';
        dire({ texte: '', refus: `${quoi} Votre saisie reviendra ${retour}.` });
      }
      return refus?.texte ?? null;
    },
  };
}
