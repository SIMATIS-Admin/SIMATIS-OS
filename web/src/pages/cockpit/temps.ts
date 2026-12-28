// Le temps dont le pilote dispose. Fonction pure : l'écran la rappelle à chaque minute, sans
// interroger le serveur.
import type { CreneauCockpit } from '../../api.js';

export const MINUTE = 60_000;

export type FenetreDeTemps = {
  // Rendez-vous en cours : le temps se compte à partir de sa fin.
  enRdv: CreneauCockpit | null;
  // Prochain vrai rendez-vous, après celui en cours.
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
  for (let r = occupe(depart); r; r = occupe(depart)) depart = Date.parse(r.fin);
  const prochain = rdv.find((r) => Date.parse(r.debut) > depart) ?? null;
  return {
    enRdv,
    prochain,
    minutes: prochain && Math.floor((Date.parse(prochain.debut) - depart) / MINUTE),
  };
}
