import { useRef, useState } from 'react';
import { estMeet } from '../../../../src/agenda/traces-google.js';
import {
  convertirEvenement,
  creerEvenement,
  fetchEvenement,
  modifierEvenement,
  nouvelId,
  renvoyerEvenement,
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
  saisieInvitee,
  versEvenement,
  type Depart,
  type Saisie,
} from './saisie.js';
import { jourDit, quandDit } from './temps.js';
import type { useGestes } from './useGestes.js';

export type Edition = {
  // Ce qui retrouve une saisie laissée en plan : le rendez-vous modifié, ou d'où vient la création.
  cle: string;
  // Celui du formulaire, et du rendez-vous qu'il crée : l'envoyer deux fois n'en crée qu'un.
  id: string;
  // Ce dont le formulaire part, et ce qu'il montre en s'ouvrant.
  base: Saisie;
  saisie: Saisie;
  // Une saisie laissée en plan, remise dans le formulaire.
  reprise: boolean;
  modifie?: { id: string; version: string; serie: boolean };
  // Un rendez-vous déjà annoncé : converti, ou seulement annoncé à nouveau.
  invite?: Invite;
};
export type Invite = {
  acte: 'convertir' | 'renvoyer';
  id: string;
  version: string;
  serie: boolean;
  // Sa visio était chez Google Meet.
  meet: boolean;
};
// `ferme` : ce qui se dit quand le formulaire n'est plus là pour montrer le refus.
type Echec = { texte: string; ferme?: string };
export const converti = (titre: string, serie: boolean) =>
  `${titre} : ${serie ? 'toute la série est' : 'il est'} dans votre agenda OS.`;
// Rien n'a bougé depuis l'ouverture : il n'y a rien à garder.
const sansConnus = (s: Saisie) =>
  JSON.stringify({ ...s, courrier: s.courrier && { ...s.courrier, connus: null } });

// Les saisies laissées en plan, par espace : changer d'écran ne les perd pas.
const laissees = new Map<string, Map<string, Partial<Saisie>>>();
function laisseesDe(slug: string) {
  const siennes = laissees.get(slug) ?? new Map<string, Partial<Saisie>>();
  laissees.set(slug, siennes);
  return siennes;
}
export const oublierSaisies = () => laissees.clear();

// Le formulaire ouvert, et les saisies fermées avant d'avoir été enregistrées.
export function useEdition(slug: string, { geste, inviter, dire }: ReturnType<typeof useGestes>) {
  const [edition, setEdition] = useState<Edition | null>(null);
  const ouverte = useRef(edition);
  ouverte.current = edition;
  const brouillons = laisseesDe(slug);
  const partis = useRef(new Set<string>());

  const garder = (e: Edition, s: Saisie) => {
    // Une création se garde entière : son mail parle de l'heure qu'elle avait.
    const commencee = estCommencee(s) && sansConnus(s) !== sansConnus(e.base);
    // Le nom que l'OS remplit s'écrit : comparé à celui du rendez-vous, il n'est pas un changement.
    const sienne = { ...s, titre: versEvenement(s).titre };
    const change = e.modifie
      ? retouches(e.base, s)
      : e.invite
        ? retouches(e.base, { ...sienne, courrier: { ...s.courrier!, connus: null } })
        : commencee
          ? s
          : {};
    if (Object.keys(change).length === 0) brouillons.delete(e.cle);
    else brouillons.set(e.cle, change);
  };
  const ouvrir = (
    cle: string,
    base: Saisie,
    { modifie, invite, depart }: Pick<Edition, 'modifie' | 'invite'> & { depart?: Depart } = {},
  ) => {
    const avant = brouillons.get(cle);
    // « La reprendre » n'a plus rien à reprendre.
    dire((f) => (f?.mot ? null : f));
    const saisie = { ...base, ...avant };
    // Dans l'agenda, c'est l'heure et la nature qu'on vient de choisir qui comptent ; celle que l'OS
    // propose ne remplace rien. Depuis un mail, c'est ce que ce mail dit maintenant.
    const { jour, jourFin, de, duree, agendaId } = base;
    const { nature, propose } = depart ?? {};
    const horaire = propose ? {} : { jour, jourFin, de, duree, agendaId };
    const { confirme = null, reponse = null } = base.courrier ?? {};
    const refaite = (): Saisie =>
      invite
        ? saisie
        : cle === base.genre
          ? regler(saisie, horaire, nature ? { nature } : {})
          : regler(saisie, {}, { confirme, reponse });
    setEdition({
      cle,
      id: nouvelId(),
      base,
      saisie: modifie ? saisie : refaite(),
      reprise: avant !== undefined,
      ...(modifie ? { modifie } : {}),
      ...(invite ? { invite } : {}),
    });
  };

  // La même saisie, pour un autre rendez-vous.
  const reprendre = (e: Edition, s: Saisie) => {
    if (ouverte.current) return garder(e, s);
    brouillons.delete(e.cle);
    const { cle, base, invite } = e;
    setEdition({
      ...{ cle, id: nouvelId(), base, saisie: s, reprise: true },
      ...(invite ? { invite } : {}),
    });
  };

  // Changé ailleurs entre-temps : la saisie reste, et s'appuiera sur le rendez-vous à jour.
  const rattraper = async (e: Edition, id: string, encore: string): Promise<Echec> => {
    const f = await fetchEvenement(slug, id).catch(() => null);
    if (!f) return { texte: 'Ce rendez-vous n’est plus dans l’agenda.' };
    const { version } = f;
    setEdition((o) => {
      if (o?.id !== e.id) return o;
      return {
        ...o,
        ...(o.modifie ? { modifie: { ...o.modifie, version } } : {}),
        ...(o.invite ? { invite: { ...o.invite, version } } : {}),
      };
    });
    return { texte: `Ce rendez-vous a changé ailleurs entre-temps. ${encore}` };
  };

  const renvoyer = async (
    e: Edition,
    { acte, id, version, serie, meet }: Invite,
    s: Saisie,
    mail: MailInvitation | null,
  ): Promise<Echec | null> => {
    const { titre, lienVisio } = versEvenement(s);
    const saisie = changements(e.base, s);
    // Le lien de Google ne change que si ses invités l'apprennent, ou si Marc l'a changé lui-même.
    const memeNature = s.courrier!.nature === e.base.courrier!.nature;
    const garde = mail === null && memeNature && !s.lienVisio.trim();
    if (meet && !garde) saisie.lienVisio = lienVisio;
    const refus = await inviter(
      () =>
        acte === 'convertir'
          ? convertirEvenement(slug, id, { version, saisie })
          : renvoyerEvenement(slug, id, version),
      acte === 'convertir' ? converti(titre, serie) : 'Invitation prête.',
      mail,
      () => reprendre(e, s),
    );
    if (refus?.perdue)
      return {
        texte: `L’OS n’a pas répondu. Vous pouvez recommencer${acte === 'convertir' ? ' : le rendez-vous ne sera pas converti deux fois' : ''}.`,
        ferme: `« ${titre} » : ${refus.texte}`,
      };
    return refus?.ailleurs ? rattraper(e, id, 'Vérifiez-le, puis recommencez.') : refus;
  };

  // `mail` absent : l'OS demandera s'il faut prévenir. Null : non.
  const envoyer = async (
    e: Edition,
    s: Saisie,
    portee: Portee,
    mail?: MailInvitation | null,
  ): Promise<Echec | null> => {
    const { id, modifie, invite } = e;
    if (invite) return renvoyer(e, invite, s, mail ?? null);
    const nomme = (texte: string) => `« ${versEvenement(s).titre} » : ${texte}`;
    if (!modifie) {
      const saisie = versEvenement(s);
      const { titre, debut } = saisie;
      const creer = () =>
        creerEvenement(slug, {
          id,
          ...(s.agendaId ? { agendaId: s.agendaId } : {}),
          saisie,
          ...(s.courrier?.fiche ? { liens: s.courrier.fiche.liens } : {}),
        });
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
    return rattraper(e, modifie.id, 'Enregistrez à nouveau pour garder vos changements.');
  };

  return {
    edition,
    // `cle` : d'où l'on invite, hors de l'agenda.
    nouveau: (genre: Saisie['genre'], depart: Depart, cle: string = genre) =>
      ouvrir(cle, nouvelleSaisie(genre, depart), { depart }),
    modifier: (f: FicheEvenement) =>
      ouvrir(f.id, saisieDe(f), { modifie: { id: f.id, version: f.version, serie: f.serie } }),
    // Rouvre l'invitation d'un rendez-vous que ses invités ont déjà.
    reinviter: (f: FicheEvenement, acte: Invite['acte']) =>
      ouvrir(`${acte}:${f.id}`, saisieInvitee(f, acte === 'convertir' ? 'remplacee' : 'renvoyee'), {
        invite: {
          ...{ acte, id: f.id, version: f.version, serie: f.serie },
          meet: acte === 'convertir' && estMeet(f.lienVisio),
        },
      }),
    vider: () => {
      if (!edition) return;
      brouillons.delete(edition.cle);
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
      brouillons.delete(e.cle);
      partis.current.add(e.id);
      const refus = await envoyer(e, s, portee, mail);
      partis.current.delete(e.id);
      if (refus === null) setEdition((o) => (o?.id === e.id ? null : o));
      else if (ouverte.current?.id !== e.id) {
        if (!brouillons.has(e.cle)) garder(e, s);
        const { titre } = versEvenement(s);
        const quoi = refus.ferme ?? `« ${titre} » n’est pas enregistré. ${refus.texte}`;
        const bouton = e.cle === s.genre ? 'Créer' : 'Visio';
        const retour = e.modifie
          ? 'quand vous le modifierez'
          : e.invite
            ? 'quand vous le rouvrirez'
            : `avec le bouton ${bouton}`;
        dire({ texte: '', refus: `${quoi} Votre saisie reviendra ${retour}.` });
      }
      return refus?.texte ?? null;
    },
  };
}
