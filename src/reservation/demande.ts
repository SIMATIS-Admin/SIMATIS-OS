import { z } from 'zod';
import { jourDe } from '../pilotage/realisees.js';
import { nommerRdv } from '../visio/nomenclature.js';
import { quandDit } from '../visio/invitation.js';

// Page de rendez-vous du site (docs/superpowers/specs/2026-12-31-page-reservation-design.md).
export const REGLES = {
  dureeMin: 15,
  plages: [
    ['09:30', '12:00'],
    ['14:00', '17:00'],
  ] as [string, string][],
  jours: 'ouvres' as const,
  fuseau: 'Europe/Paris' as const,
  delaiHeures: 24,
  horizonJours: 21,
};
export const PAGE_RDV = 'https://www.simatis.fr/rendez-vous';

const MINUTE = 60_000;
const instant = z.iso.datetime({ offset: true });
// Postgres refuse le caractère nul et les demi-caractères : un seul bloquerait la demande à chaque
// passage.
export const sansControle = (s: string) => s.toWellFormed().replace(/(?![\t\n\r])\p{Cc}/gu, '');
// Un nom part dans un titre et dans l'en-tête d'un mail : sur une seule ligne.
const ligne = (max: number) =>
  z
    .string()
    .max(max)
    .transform((s) => sansControle(s).replace(/\s+/g, ' ').trim())
    .pipe(z.string().min(1));

// Une réservation, telle que le site la garde. L'adresse n'est pas vérifiée ici : inutilisable, elle
// laisse quand même une demande à rappeler.
export const demandeRdv = z.object({
  id: z.uuid(),
  recueLe: instant,
  debut: instant,
  nom: ligne(120),
  entreprise: ligne(160),
  email: z
    .string()
    .max(200)
    .transform((s) => sansControle(s).trim()),
  telephone: z.string().max(40).transform(sansControle).nullish(),
  message: z.string().max(4000).transform(sansControle).nullish(),
});
export type DemandeRdv = z.infer<typeof demandeRdv>;

export const debutDe = (d: Pick<DemandeRdv, 'debut'>) => new Date(d.debut);
export const finDe = (d: Pick<DemandeRdv, 'debut'>) =>
  new Date(debutDe(d).getTime() + REGLES.dureeMin * MINUTE);

// « mardi 5 janvier à 10 h »
export function dire(quand: Date): string {
  const [h, m] = quand
    .toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit', timeZone: REGLES.fuseau })
    .split(':')
    .map(Number);
  return quandDit({ jour: jourDe(quand), de: h! * 60 + m!, journee: false });
}

export const titreDe = (d: DemandeRdv, hote: string) =>
  nommerRdv({
    lettre: 'V',
    entreprise: d.entreprise,
    hote,
    motif: `Échange de ${REGLES.dureeMin} minutes`,
  });

export const resumeDe = (d: DemandeRdv): string =>
  [
    `Contact : ${d.nom}`,
    `Email : ${d.email}`,
    d.telephone && `Téléphone : ${d.telephone}`,
    d.message && `Message :\n${d.message}`,
  ]
    .filter(Boolean)
    .join('\n');
