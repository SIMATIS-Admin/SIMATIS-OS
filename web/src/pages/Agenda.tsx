import { useEffect, useState } from 'react';
import { Agenda as Ecran } from './agenda/Agenda.js';
import { Visio } from './agenda/Visio.js';
import type { Fait } from './messages/Annonce.js';
import { Taches } from './Taches.js';

// Un jour qui existe : « 2027-02-31 » n'en est pas un.
const jourDe = (ouvrir: string | undefined): string | undefined => {
  const jour = /^jour-(\d{4}-\d{2}-\d{2})$/.exec(ouvrir ?? '')?.[1];
  const lu = jour && new Date(`${jour}T12:00:00Z`);
  return lu && !Number.isNaN(lu.getTime()) && lu.toISOString().startsWith(jour) ? jour : undefined;
};
const suivreAdresse = (adresse: string) => {
  location.href = adresse;
};

// `#/<slug>/agenda/ouvrir/taches` : le tableau de toutes les tâches ; `…/ouvrir/jour-2027-01-07` :
// l'agenda à ce jour-là ; `…/visio/<rendez-vous>` : le volet de cette visio.
export function Agenda({
  slug,
  ouvrir,
  visio,
  lancer = suivreAdresse,
}: {
  slug: string;
  ouvrir?: string | undefined;
  visio?: string | undefined;
  lancer?: (adresse: string) => void;
}) {
  // Ce que l'agenda annonce au retour d'une visio.
  const [quittee, setQuittee] = useState<Fait | null>(null);
  useEffect(() => {
    if (visio) setQuittee(null);
  }, [visio]);
  if (visio)
    return <Visio key={visio} slug={slug} rdvId={visio} lancer={lancer} onQuitter={setQuittee} />;
  return ouvrir === 'taches' ? (
    <Taches slug={slug} />
  ) : (
    <Ecran
      slug={slug}
      depart={jourDe(ouvrir)}
      annonce={quittee}
      onAnnoncee={() => setQuittee(null)}
    />
  );
}
