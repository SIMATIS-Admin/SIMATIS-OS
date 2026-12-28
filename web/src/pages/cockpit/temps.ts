// Le temps dont le pilote dispose. Fonction pure : l'écran la rappelle à chaque minute, sans
// interroger le serveur.
import type { CreneauCockpit } from '../../api.js';

export const MINUTE = 60_000;

export type FenetreDeTemps = {
  // Rendez-vous en cours : le temps se compte à partir de sa fin.
  enRdv: CreneauCockpit | null;
  // Celui qui le suit sans laisser de temps libre.
  enchaine: CreneauCockpit | null;
  // Où commence le temps libre : maintenant, ou la fin des rendez-vous enchaînés.
  libreA: number;
  // Prochain vrai rendez-vous, après ceux-là.
  prochain: CreneauCockpit | null;
  // Minutes libres avant lui ; null si plus rien n'arrête la journée.
  minutes: number | null;
};

export function fenetreDeTemps(agenda: CreneauCockpit[], maintenant: number): FenetreDeTemps {
  const rdv = agenda.filter((a) => !a.reserve);
  const occupe = (instant: number) =>
    rdv.find((r) => Date.parse(r.debut) <= instant && instant < Date.parse(r.fin));
  const enRdv = occupe(maintenant) ?? null;
  // Sans les secondes : le compte tombe juste avec l'heure affichée.
  // Deux rendez-vous qui s'enchaînent ou se chevauchent : libre seulement à la fin du dernier.
  let depart = Math.floor(maintenant / MINUTE) * MINUTE;
  let enchaine: CreneauCockpit | null = null;
  for (let r = occupe(depart); r; r = occupe(depart)) {
    if (enRdv && r !== enRdv) enchaine ??= r;
    depart = Date.parse(r.fin);
  }
  const prochain = rdv.find((r) => Date.parse(r.debut) > depart) ?? null;
  return {
    enRdv,
    enchaine,
    libreA: depart,
    prochain,
    minutes: prochain && Math.floor((Date.parse(prochain.debut) - depart) / MINUTE),
  };
}
