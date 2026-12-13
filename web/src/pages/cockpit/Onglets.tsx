import { useRef, useState, type KeyboardEvent, type ReactNode } from 'react';

export type Onglet = { id: string; titre: string; contenu: ReactNode };

// Les informations de second rang du cockpit, une à la fois. Seul l'onglet ouvert est monté : les
// autres ne chargent rien tant qu'on ne les ouvre pas. Flèches, Début et Fin changent d'onglet.
export function Onglets({ onglets, label }: { onglets: Onglet[]; label: string }) {
  const [actif, setActif] = useState(onglets[0]?.id ?? '');
  const boutons = useRef<Record<string, HTMLButtonElement | null>>({});
  const courant = onglets.find((o) => o.id === actif) ?? onglets[0];
  if (!courant) return null;

  const aller = (i: number) => {
    const cible = onglets[(i + onglets.length) % onglets.length];
    if (!cible) return;
    setActif(cible.id);
    boutons.current[cible.id]?.focus();
  };
  const clavier = (ev: KeyboardEvent, i: number) => {
    const sauts: Record<string, number> = {
      ArrowRight: i + 1,
      ArrowLeft: i - 1,
      Home: 0,
      End: onglets.length - 1,
    };
    const cible = sauts[ev.key];
    if (cible === undefined) return;
    ev.preventDefault();
    aller(cible);
  };

  return (
    <section className="cockpit-onglets" aria-label={label}>
      <div className="cockpit-onglets-liste" role="tablist" aria-label={label}>
        {onglets.map((o, i) => (
          <button
            key={o.id}
            ref={(b) => {
              boutons.current[o.id] = b;
            }}
            type="button"
            role="tab"
            id={`onglet-${o.id}`}
            aria-selected={o.id === courant.id}
            aria-controls={`panneau-${o.id}`}
            tabIndex={o.id === courant.id ? 0 : -1}
            onClick={() => setActif(o.id)}
            onKeyDown={(ev) => clavier(ev, i)}
          >
            {o.titre}
          </button>
        ))}
      </div>
      <div
        className="cockpit-onglets-panneau"
        role="tabpanel"
        id={`panneau-${courant.id}`}
        aria-labelledby={`onglet-${courant.id}`}
        tabIndex={0}
      >
        {courant.contenu}
      </div>
    </section>
  );
}
