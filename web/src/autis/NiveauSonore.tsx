import { useEffect, useRef, useState } from 'react';

const BARRES = 16;
const PERIODE_MS = 100;
// Une respiration entre deux phrases est normale ; au-delà, le micro est sans doute coupé.
const SILENCE_MS = 6000;

/** Preuve que le micro capte : les derniers niveaux, et un avertissement si rien n’arrive. */
export function NiveauSonore({ lire }: { lire: () => number | null }) {
  const barres = useRef<HTMLSpanElement>(null);
  const [etat, setEtat] = useState<'inconnu' | 'entend' | 'silence'>(() =>
    lire() === null ? 'inconnu' : 'entend',
  );
  useEffect(() => {
    const niveaux = new Array<number>(BARRES).fill(0);
    let dernierSon = Date.now();
    const timer = setInterval(() => {
      const niveau = lire();
      if (niveau !== 0) dernierSon = Date.now();
      setEtat(
        niveau === null ? 'inconnu' : Date.now() - dernierSon > SILENCE_MS ? 'silence' : 'entend',
      );
      niveaux.push(niveau ?? 0);
      niveaux.shift();
      // Écrit hors de React : dix rendus par seconde ralentiraient tout l’écran.
      niveaux.forEach((n, i) => {
        (barres.current?.children[i] as HTMLElement | undefined)?.style.setProperty(
          '--niveau',
          String(n),
        );
      });
    }, PERIODE_MS);
    return () => clearInterval(timer);
  }, [lire]);
  if (etat === 'inconnu') return null;
  return (
    <>
      <span className="autis-niveau" ref={barres} aria-hidden="true">
        {Array.from({ length: BARRES }, (_, i) => (
          <i key={i} />
        ))}
      </span>
      <span className="autis-silence" role="status">
        {etat === 'silence' && 'Autis n’entend rien. Vérifiez votre micro.'}
      </span>
    </>
  );
}
