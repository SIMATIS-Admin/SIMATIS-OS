import { Agenda as Ecran } from './agenda/Agenda.js';
import { Taches } from './Taches.js';

// Un jour qui existe : « 2027-02-31 » n'en est pas un.
const jourDe = (ouvrir: string | undefined): string | undefined => {
  const jour = /^jour-(\d{4}-\d{2}-\d{2})$/.exec(ouvrir ?? '')?.[1];
  const lu = jour && new Date(`${jour}T12:00:00Z`);
  return lu && !Number.isNaN(lu.getTime()) && lu.toISOString().startsWith(jour) ? jour : undefined;
};

// `#/<slug>/agenda/ouvrir/taches` : le tableau de toutes les tâches ; `…/ouvrir/jour-2027-01-07` :
// l'agenda à ce jour-là.
export function Agenda({ slug, ouvrir }: { slug: string; ouvrir?: string | undefined }) {
  return ouvrir === 'taches' ? (
    <Taches slug={slug} />
  ) : (
    <Ecran slug={slug} depart={jourDe(ouvrir)} />
  );
}
