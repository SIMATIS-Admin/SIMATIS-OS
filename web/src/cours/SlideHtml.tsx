import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';

// Délai au-delà duquel une slide s'affiche même si son cadre n'a pas signalé la fin du chargement.
const ATTENTE_MAX = 1500;
// Durée du fondu (à garder égale à celle de cours.css) : la slide quittée reste dessous jusque-là.
const FONDU = 280;

// Les slides en HTML libre, affichées telles quelles à la taille de la zone : des cadres de
// 1920 × 1080 réduits à l'échelle. Chaque cadre est isolé (sandbox sans droits) : aucun script,
// aucun accès à l'OS.
// Un cadre qui change de document repasse par une page blanche et recharge ses polices : d'où un
// éclair entre deux slides. Les voisines sont donc chargées d'avance, cachées, et la nouvelle slide
// n'apparaît qu'une fois prête, en fondu par-dessus celle qu'elle remplace.
export function SlideHtml({
  cle,
  ordre,
  documentDe,
  titre,
  superposition,
}: {
  // Le fichier de la slide à montrer, et ceux du support dans l'ordre (pour charger d'avance la
  // précédente et la suivante).
  cle: string;
  ordre: string[];
  documentDe: (cle: string) => string;
  titre: string;
  // Posé dans le repère 1920 × 1080 de la slide (l'iframe isolée ne se laisse pas mesurer).
  superposition?: ReactNode;
}) {
  const zone = useRef<HTMLDivElement>(null);
  const [echelle, setEchelle] = useState(0.5);
  // Cadres chargés, slide affichée, et slide quittée (gardée dessous le temps du fondu).
  const [prets, setPrets] = useState<ReadonlySet<string>>(() => new Set());
  const [affichee, setAffichee] = useState<string | null>(null);
  const [quittee, setQuittee] = useState<string | null>(null);

  useEffect(() => {
    const el = zone.current;
    if (!el) return;
    const mesurer = () => {
      const { width, height } = el.getBoundingClientRect();
      if (width > 0 && height > 0) setEchelle(Math.min(width / 1920, height / 1080));
    };
    mesurer();
    const obs = new ResizeObserver(mesurer);
    obs.observe(el);
    return () => obs.disconnect();
  }, []);

  useEffect(() => {
    if (cle === affichee) return;
    const montrer = () => {
      setQuittee(affichee);
      setAffichee(cle);
    };
    if (prets.has(cle)) {
      montrer();
      return;
    }
    const minuterie = setTimeout(montrer, ATTENTE_MAX);
    return () => clearTimeout(minuterie);
  }, [cle, affichee, prets]);

  useEffect(() => {
    if (!quittee) return;
    const minuterie = setTimeout(() => setQuittee(null), FONDU + 120);
    return () => clearTimeout(minuterie);
  }, [quittee]);

  const charge = useCallback(
    (c: string, pret: boolean) =>
      setPrets((avant) => {
        if (avant.has(c) === pret) return avant;
        const apres = new Set(avant);
        if (pret) apres.add(c);
        else apres.delete(c);
        return apres;
      }),
    [],
  );

  const rang = ordre.indexOf(cle);
  // Rangées dans l'ordre du support : un cadre déplacé dans la page se recharge, celui-ci ne bouge
  // donc jamais d'une slide à l'autre.
  const couches = [...new Set([quittee, affichee, cle, ordre[rang - 1], ordre[rang + 1]])]
    .filter((c): c is string => Boolean(c))
    .sort((a, b) => ordre.indexOf(a) - ordre.indexOf(b));
  return (
    <div className="cours-html" ref={zone}>
      <div style={{ position: 'relative', width: 1920 * echelle, height: 1080 * echelle }}>
        {couches.map((c) => (
          <Couche
            key={c}
            cle={c}
            document={documentDe(c)}
            titre={c === cle ? titre : 'Slide préchargée'}
            visible={c === affichee}
            courante={c === cle}
            echelle={echelle}
            onCharge={charge}
          />
        ))}
        {superposition}
      </div>
    </div>
  );
}

function Couche({
  cle,
  document: doc,
  titre,
  visible,
  courante,
  echelle,
  onCharge,
}: {
  cle: string;
  document: string;
  titre: string;
  visible: boolean;
  courante: boolean;
  echelle: number;
  onCharge: (cle: string, pret: boolean) => void;
}) {
  // Un cadre démonté, ou dont le document change (slide modifiée), n'est plus prêt. Rien à faire à
  // l'apparition : le cadre peut avoir fini de charger avant que cet effet ne passe.
  useEffect(() => () => onCharge(cle, false), [cle, doc, onCharge]);
  return (
    <div
      className={`cours-couche${visible ? ' on' : ''}`}
      data-courante={courante ? '' : undefined}
      aria-hidden={courante ? undefined : true}
    >
      <iframe
        title={titre}
        sandbox=""
        srcDoc={doc}
        tabIndex={courante ? undefined : -1}
        onLoad={() => onCharge(cle, true)}
        style={{ width: 1920, height: 1080, transform: `scale(${echelle})` }}
      />
    </div>
  );
}
