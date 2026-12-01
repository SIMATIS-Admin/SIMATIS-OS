// Pipeline stages and display helpers, from the mockup (data.js ETAPES, core.js eur).
export const ETAPES = [
  { id: 'detection', nom: 'Détection' },
  { id: 'prospection', nom: 'Prospection' },
  { id: 'qualification', nom: 'Qualification' },
  { id: 'proposition', nom: 'Proposition' },
  { id: 'negociation', nom: 'Négociation' },
];

export const etapeNom = (o: { etape: string; clos: 'gagne' | 'perdu' | null }) =>
  o.clos === 'gagne'
    ? 'Gagnée'
    : o.clos === 'perdu'
      ? 'Perdue'
      : (ETAPES.find((e) => e.id === o.etape)?.nom ?? o.etape);

export const eur = (n: number) => `${Math.round(n).toLocaleString('fr-FR')} €`;

// `montant` is euros once for a spot deal, euros per month for a recurring one: both are shown
// side by side and never added together.
export type Facturation = {
  montant: number | null;
  modeFacturation: 'spot' | 'recurrent';
  dureeEngagementMois: number;
  taciteReconduction: boolean;
};
export const montantEur = (o: Pick<Facturation, 'montant' | 'modeFacturation'>) =>
  o.montant ? `${eur(o.montant)}${o.modeFacturation === 'recurrent' ? '/mois' : ''}` : '';
export const engagement = (o: Facturation) =>
  `${o.dureeEngagementMois} mois${o.taciteReconduction ? ', tacite reconduction' : ''}`;
type Engagement = Pick<Facturation, 'modeFacturation' | 'dureeEngagementMois'> & {
  debutEngagement?: string | null;
};
// Dernier jour couvert (AAAA-MM-JJ) : la veille du même quantième, `durée` mois après le début,
// borné à la fin du mois. Sans objet pour une vente ponctuelle ou sans date de début.
export const dernierJourEngagement = (o: Engagement): string | null => {
  if (o.modeFacturation !== 'recurrent' || !o.debutEngagement) return null;
  const [a, m, j] = o.debutEngagement.split('-').map(Number) as [number, number, number];
  const mois = m - 1 + o.dureeEngagementMois;
  const finDeMois = new Date(Date.UTC(a, mois + 1, 0)).getUTCDate();
  return new Date(Date.UTC(a, mois, Math.min(j, finDeMois) - 1)).toISOString().slice(0, 10);
};
export const engagementTermine = (
  o: Engagement,
  aujourdhui = new Date().toLocaleDateString('sv-SE', { timeZone: 'Europe/Paris' }),
) => {
  const fin = dernierJourEngagement(o);
  return fin !== null && aujourdhui > fin;
};
// The hand-set probability of a deal wins over its stage's standard one.
export const probabiliteEffective = (
  manuelle: number | null | undefined,
  etape: number | null | undefined,
) => manuelle ?? etape ?? null;
export const sommes = <T extends Pick<Facturation, 'montant' | 'modeFacturation'>>(
  os: T[],
  poids: (o: T) => number = () => 1,
) => {
  const total = (recurrent: boolean) =>
    os.reduce(
      (a, o) =>
        a + ((o.modeFacturation === 'recurrent') === recurrent ? (o.montant ?? 0) * poids(o) : 0),
      0,
    );
  return { spot: total(false), mensuel: total(true) };
};
export const sommeEur = (s: { spot: number; mensuel: number }) =>
  [s.spot || !s.mensuel ? eur(s.spot) : '', s.mensuel ? `${eur(s.mensuel)}/mois` : '']
    .filter(Boolean)
    .join(' + ');
