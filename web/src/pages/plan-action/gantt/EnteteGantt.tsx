import type { PlanComplet } from '../../../api.js';
import { enRetard } from './calcul.js';

const MOIS_LONGS = [
  'janvier',
  'février',
  'mars',
  'avril',
  'mai',
  'juin',
  'juillet',
  'août',
  'septembre',
  'octobre',
  'novembre',
  'décembre',
];
const moisLong = (iso: string) => `${MOIS_LONGS[Number(iso.slice(5, 7)) - 1]} ${iso.slice(0, 4)}`;
const jourFr = (iso: string) => `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(0, 4)}`;
const nMois = (de: string, a: string) =>
  (Number(a.slice(0, 4)) - Number(de.slice(0, 4))) * 12 +
  Number(a.slice(5, 7)) -
  Number(de.slice(5, 7)) +
  1;

// La période couverte, dite comme sur les plannings remis aux clients.
export function periodeGantt(c: PlanComplet, relatif: boolean): string | null {
  const debuts = c.actions.map((a) => a.debut).filter((d): d is string => !!d);
  const fins = [...c.actions.map((a) => a.fin), ...c.jalons.map((j) => j.date)].filter(
    (d): d is string => !!d,
  );
  const demarrage = c.plan.demarrage;
  const debut = demarrage ?? [...debuts].sort()[0];
  const fin = [...fins, ...debuts].sort().at(-1);
  if (!debut || !fin) return null;
  if (relatif && demarrage) {
    const hypothese = c.plan.demarrageConfirme ? '' : ', par hypothèse';
    const phrase = `De M1 (${moisLong(demarrage)}${hypothese}) à M${nMois(demarrage, fin)} (${moisLong(fin)}).`;
    return c.plan.demarrageConfirme
      ? phrase
      : `${phrase} Si le démarrage se décale, tout le planning se décale d’autant.`;
  }
  return `Du ${jourFr(debut)} au ${jourFr(fin)}.`;
}

// En tête du Gantt : la période, puis trois chiffres (actions, réalisé, en retard).
export function EnteteGantt({
  complet,
  aujourdhui,
  relatif,
}: {
  complet: PlanComplet;
  aujourdhui: string;
  relatif: boolean;
}) {
  // Comme sur les plannings remis aux clients, on compte les actions, pas leurs sous-actions.
  const vivantes = complet.actions.filter((a) => !a.parentId && a.statut !== 'abandonnee');
  const faites = vivantes.filter((a) => a.statut === 'faite').length;
  const retard = vivantes.filter((a) => enRetard(a, aujourdhui)).length;
  const realise = vivantes.length ? Math.round((faites / vivantes.length) * 100) : 0;
  const periode = periodeGantt(complet, relatif);
  return (
    <div className="gt-entete-plan">
      <p className="gt-periode">{periode ?? 'Aucune date posée pour l’instant.'}</p>
      <dl className="gt-chiffres">
        <div>
          <dt>actions</dt>
          <dd>{vivantes.length}</dd>
        </div>
        <div>
          <dt>réalisé</dt>
          <dd>{realise} %</dd>
        </div>
        <div className={retard > 0 ? 'gt-chiffre-alerte' : undefined}>
          <dt>en retard</dt>
          <dd>{retard}</dd>
        </div>
      </dl>
    </div>
  );
}
