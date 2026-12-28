const a = (d: Date, jours: number, heures: number) =>
  new Date(d.getFullYear(), d.getMonth(), d.getDate() + jours, heures);

// Une demi-heure au moins : plus près, autant envoyer tout de suite.
const MARGE = 30 * 60_000;

// Les moments les plus demandés, sans heure passée ni doublon.
export function moments(maintenant: Date): { nom: string; le: Date }[] {
  const versLundi = (8 - maintenant.getDay()) % 7 || 7;
  return [
    { nom: 'Ce soir', le: a(maintenant, 0, 18) },
    { nom: 'Demain matin', le: a(maintenant, 1, 8) },
    { nom: 'Lundi matin', le: a(maintenant, versLundi, 8) },
  ].filter(
    ({ le }, i, tous) =>
      le.getTime() - maintenant.getTime() >= MARGE &&
      tous.findIndex((m) => m.le.getTime() === le.getTime()) === i,
  );
}
