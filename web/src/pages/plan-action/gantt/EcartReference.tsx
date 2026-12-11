import type { EcartPlan } from './ecart.js';

const signe = (n: number) => (n > 0 ? `+${n}` : n < 0 ? `−${Math.abs(n)}` : '0');
const pluriel = (n: number, mot: string, motPluriel = `${mot}s`) =>
  `${n} ${n > 1 ? motPluriel : mot}`;

// Ce qui a bougé depuis la version de référence, dit en mots sous le diagramme.
export function EcartReference({ numero, ecart }: { numero: number; ecart: EcartPlan }) {
  if (ecart.identique)
    return <p className="small muted plan-ecart">Aucun écart avec la référence v{numero}.</p>;
  const resume = [
    pluriel(ecart.decalees.length, 'action décalée', 'actions décalées'),
    pluriel(ecart.ajoutees.length, 'ajoutée'),
    pluriel(ecart.retirees, 'retirée'),
  ];
  return (
    <div className="plan-ecart">
      <p className="small">
        Référence v{numero} : {resume.join(', ')}.
      </p>
      {ecart.decalees.length > 0 && (
        <ul className="small">
          {ecart.decalees.map((e) => (
            <li key={e.actionId}>
              {e.ref} {e.titre} : fin {signe(e.finJours)} j
              {e.debutJours !== 0 ? `, début ${signe(e.debutJours)} j` : ''}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
