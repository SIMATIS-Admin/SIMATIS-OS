const LETTRES = 'abcdefghijklmnopqrstuvwxyz0123456789';
const LONGUEUR = 24;
// Au-delà, le reste de la division favoriserait les premières lettres.
const JUSTE = 256 - (256 % LETTRES.length);

// Une salle kMeet est une adresse que personne ne peut deviner : Infomaniak l'ouvre au premier
// arrivé, sans compte ni réservation.
export function nouvelleSalle(): string {
  let nom = '';
  while (nom.length < LONGUEUR)
    for (const n of crypto.getRandomValues(new Uint8Array(LONGUEUR)))
      if (n < JUSTE && nom.length < LONGUEUR) nom += LETTRES[n % LETTRES.length];
  return `https://kmeet.infomaniak.com/simatis-${nom}`;
}
