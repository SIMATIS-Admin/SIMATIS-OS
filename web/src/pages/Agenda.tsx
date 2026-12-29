import { Agenda as Ecran } from './agenda/Agenda.js';
import { Taches } from './Taches.js';

// `#/<slug>/agenda/ouvrir/taches` : le tableau de toutes les tâches.
export function Agenda({ slug, ouvrir }: { slug: string; ouvrir?: string | undefined }) {
  return ouvrir === 'taches' ? <Taches slug={slug} /> : <Ecran slug={slug} />;
}
