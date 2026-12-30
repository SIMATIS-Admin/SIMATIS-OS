import {
  convenuATort,
  dateFausse,
  demandeAccord,
  estConvenu,
  objet,
  quandDit,
  rediger,
  suivre,
  suivreObjet,
  visioATort,
  type Invitation,
  type Quand,
} from '../../../../src/visio/invitation.js';
import { nommerRdv } from '../../../../src/visio/nomenclature.js';
import { nouvelleSalle } from '../../../../src/visio/salle.js';
import type { InvitesConnus, LiensRdv } from '../../agenda.js';
import { jourParis } from '../taches/creneaux.js';
import type { Saisie } from './saisie.js';
import { heureDite, instantDe } from './temps.js';

export type Connus = InvitesConnus;
export type Nature = Invitation['nature'];
// Ce que le formulaire sait en plus du rendez-vous : le mail qui l'annonce.
export type Courrier = {
  nature: Nature;
  theme: string;
  // Null : l'OS juge d'après l'heure que le client avait donnée.
  convenu: boolean | null;
  // Les invités ont déjà une invitation à ce rendez-vous.
  deja: Invitation['deja'];
  confirme: Quand | null;
  // Le mail reçu auquel l'invitation répond, et à qui.
  reponse: { messageId: string; objet: string; a: string[] } | null;
  // La fiche sans adresse d'où l'on invite, et ce qui s'y rattache.
  fiche: { nom: string; liens: LiensRdv } | null;
  accord: boolean;
  // Vide ou null : l'OS l'écrit d'après les réglages.
  objet: string;
  texte: string | null;
  // Absente : la signature par défaut. Null : sans signature.
  signature?: string | null;
  salle: string;
  connus: Connus | null;
};

export const RAPPEL = 30;

export const nouveauCourrier = (
  nature: Nature,
  {
    confirme = null,
    reponse = null,
    fiche = null,
    propose = false,
  }: Partial<Pick<Courrier, 'confirme' | 'reponse' | 'fiche'>> & {
    propose?: boolean | undefined;
  } = {},
): Courrier => ({
  nature,
  theme: '',
  convenu: propose ? false : null,
  deja: null,
  confirme,
  reponse,
  fiche,
  accord: true,
  objet: '',
  texte: null,
  salle: nouvelleSalle(),
  connus: null,
});

const connu = (c: Courrier, adresse: string) =>
  c.connus?.gens.find((g) => g.adresse === adresse.trim().toLowerCase());

const AU_TELEPHONE = /(?<!\p{L})t[ée]l(?:[ée]phone)?(?!\p{L})/iu;
// Le nom du rendez-vous dans l'agenda, tant que Marc n'en a pas écrit un.
export function titreAuto(s: Saisie): string {
  const c = s.courrier;
  if (!c?.connus) return '';
  const gens = s.invites.map((i) => {
    const { nom, entreprise } = connu(c, i.adresse) ?? {};
    return { nom: nom ?? i.nom, entreprise };
  });
  const client = gens.find((g) => g.entreprise)?.entreprise ?? gens.find((g) => g.nom)?.nom;
  if (!client) return '';
  const theme = c.theme.trim();
  const lettre = c.nature === 'visio' ? 'V' : AU_TELEPHONE.test(s.lieu) ? 'T' : 'P';
  if (c.connus.hote)
    return nommerRdv({ lettre, entreprise: client, hote: c.connus.hote, motif: theme });
  return [`${lettre} - ${client}`, theme].filter(Boolean).join(' - ');
}

export function invitationDe(s: Saisie): Invitation {
  const c = s.courrier!;
  const [seul, autre] = s.invites;
  // L'heure donnée par l'auteur du mail n'engage que lui.
  const pourUnAutre = c.reponse !== null && reponseDe(s) === null;
  return {
    nature: c.nature,
    prenom: (seul && !autre && connu(c, seul.adresse)?.prenom) || null,
    quand: { jour: s.jour, de: s.de, journee: s.journee },
    leJourMeme: s.jour === jourParis(new Date().toISOString()),
    confirme: pourUnAutre ? null : c.confirme,
    theme: c.theme,
    lieu: s.lieu,
    rythme: s.repetition?.rythme ?? null,
    jusquau: s.repetition?.jusquau ?? null,
    deja: c.deja,
    convenu: c.convenu ?? (pourUnAutre ? false : null),
    accord: c.accord,
  };
}
// À quelqu'un d'autre, le mail part seul : la conversation ne le regarde pas.
export function reponseDe(s: Saisie): Courrier['reponse'] {
  const r = s.courrier?.reponse;
  return r && s.invites.some((i) => r.a.includes(i.adresse.toLowerCase())) ? r : null;
}
export const objetDuMail = (s: Saisie) =>
  s.courrier!.objet.trim() || reponseDe(s)?.objet || objet(invitationDe(s));
export const texteDuMail = (s: Saisie) => s.courrier!.texte ?? rediger(invitationDe(s));

// Un réglage change : ce que Marc a retouché dans le mail garde ses mots, et suit la date.
export function regler(s: Saisie, plus: Partial<Saisie>, courrier: Partial<Courrier> = {}): Saisie {
  const enVisio = courrier.nature === 'visio' && s.courrier?.nature !== 'visio';
  const apres: Saisie = {
    ...s,
    ...(enVisio ? { journee: false, rappelMin: s.rappelMin ?? RAPPEL } : {}),
    ...plus,
    courrier: s.courrier && { ...s.courrier, ...courrier },
  };
  if (!s.courrier || !apres.courrier) return apres;
  const [i, j] = [invitationDe(s), invitationDe(apres)];
  const sien = courrier.objet ?? (s.courrier.objet && suivreObjet(s.courrier.objet, i, j));
  apres.courrier.objet = '';
  if (sien !== objetDuMail(apres)) apres.courrier.objet = sien;
  // Ce que l'OS aurait écrit n'est pas à Marc : il continue de suivre.
  if (apres.titre === titreAuto(apres)) apres.titre = '';
  const { texte } = s.courrier;
  if (texte === null || courrier.texte !== undefined) return apres;
  return poserTexte(apres, suivre(texte, i, j));
}
// L'adresse écrite pour une fiche qui n'en avait pas est la sienne.
export function inviter(s: Saisie, invites: Saisie['invites']): Saisie {
  const [seul, autre] = invites;
  const nom = s.courrier?.fiche?.nom;
  return regler(s, {
    invites: seul && !autre && !seul.nom && nom ? [{ ...seul, nom }] : invites,
  });
}
// Le texte de l'OS n'a pas à être retenu : il se réécrit.
const poserTexte = (s: Saisie, texte: string): Saisie => ({
  ...s,
  courrier: { ...s.courrier!, texte: texte === rediger(invitationDe(s)) ? null : texte },
});

export function ecrireTexte(s: Saisie, texte: string): Saisie {
  const c = s.courrier!;
  const accord = c.nature === 'visio' ? demandeAccord(texte) : c.accord;
  return poserTexte({ ...s, courrier: { ...c, accord } }, texte);
}

// Marc s'écarte de l'heure que le client avait donnée : le dire, et de quoi y revenir.
export function heureReprise(s: Saisie): { texte: string; nom: string; saisie: Saisie } | null {
  const i = invitationDe(s);
  const { confirme, quand } = i;
  if (!confirme) return null;
  const memeJour = confirme.jour === quand.jour && !quand.journee;
  if (memeJour && confirme.de === quand.de) return null;
  const suite = estConvenu(i) ? '' : ' Le mail propose donc le nouvel horaire.';
  return {
    texte: `${i.prenom ?? 'Votre client'} avait confirmé ${quandDit(confirme)}.${suite}`,
    nom: `Reprendre ${memeJour ? heureDite(confirme.de) : quandDit(confirme)}`,
    saisie: regler(s, { jour: confirme.jour, de: confirme.de, journee: false }),
  };
}

export type Alerte = { texte: string; corrections: { nom: string; saisie: Saisie }[] };

// Ce qui retient l'envoi au premier clic.
export function alertes(s: Saisie, maintenant: Date): Alerte[] {
  const i = invitationDe(s);
  const texte = texteDuMail(s);
  const trouvees: Alerte[] = [];
  const passe = s.journee
    ? instantDe(s.jourFin < s.jour ? s.jour : s.jourFin, 24 * 60 - 1)
    : instantDe(s.jour, s.de);
  if (Date.parse(passe) < maintenant.getTime()) {
    const fini = Date.parse(passe) + (s.journee ? 0 : s.duree * 60_000) <= maintenant.getTime();
    // Le serveur n'annonce pas ce qui est terminé.
    const suite = fini && !s.repetition ? ' : aucun mail ne partira' : '';
    trouvees.push({ texte: `Ce créneau est déjà passé${suite}.`, corrections: [] });
  }
  const { objet: sien } = s.courrier!;
  const dansLObjet = dateFausse(sien, i);
  if (dansLObjet) {
    const juste = sien.replace(dansLObjet.lu, () => dansLObjet.juste);
    trouvees.push({
      texte: `L’objet dit « ${dansLObjet.lu} », le créneau est ${quandDit(i.quand)}.`,
      corrections: [{ nom: 'Corriger l’objet', saisie: regler(s, {}, { objet: juste }) }],
    });
  }
  const fausse = dateFausse(texte, i);
  if (fausse)
    trouvees.push({
      texte: `Le mail dit « ${fausse.lu.replace(/,$/, '')} », le créneau est ${quandDit(i.quand)}.`,
      corrections: [
        {
          nom: 'Corriger le mail',
          saisie: ecrireTexte(
            s,
            texte.replace(fausse.lu, () => fausse.juste),
          ),
        },
      ],
    });
  if (s.courrier!.texte !== null && visioATort(texte, i))
    trouvees.push({
      texte: 'Le mail parle d’une visio, mais ce rendez-vous est sur place.',
      corrections: [{ nom: 'Réécrire le mail', saisie: regler(s, {}, { texte: null }) }],
    });
  if (convenuATort(texte, i))
    trouvees.push({
      texte: 'Le mail dit « comme convenu », mais ce créneau est une proposition.',
      corrections: [
        { nom: 'Il est convenu', saisie: regler(s, {}, { convenu: true }) },
        { nom: 'Réécrire le mail', saisie: regler(s, {}, { texte: null }) },
      ],
    });
  return trouvees;
}
