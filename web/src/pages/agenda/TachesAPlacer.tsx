import { useEffect, useRef, useState, type PointerEvent } from 'react';
import type { TacheVue } from '../../api.js';
import { Icon } from '../../icons.js';
import { jourParis } from '../taches/creneaux.js';
import type { Creneau } from './libre.js';
import { DUREE_TACHE } from './Grille.js';
import { heureDite, jourDit, semaineLongue } from './temps.js';

const MONTREES = 5;
export type GroupeTaches = { titre: string; taches: TacheVue[]; retard?: boolean };

const JOUR_MS = 86_400_000;
export function retardDit(echeance: string, aujourdhui: string): string {
  const jours = Math.round((Date.parse(aujourdhui) - Date.parse(jourParis(echeance))) / JOUR_MS);
  if (jours < 60) return `En retard de ${jours} jour${jours > 1 ? 's' : ''}`;
  return `En retard de ${Math.round(jours / 30)} mois`;
}

type Props = {
  slug: string;
  groupes: GroupeTaches[];
  aujourdhui: string;
  // Le premier créneau libre de la période affichée.
  libre: (t: TacheVue) => Creneau | null;
  // Un agenda de Marc n'est pas affiché : l'OS ne sait pas ce qu'il contient.
  agendaCache: boolean;
  // Rien ne se glisse dans un mois, ni sur un téléphone.
  glisser: boolean;
  echec: boolean;
  onPrendre: (ev: PointerEvent, t: TacheVue) => void;
  onPlacer: (t: TacheVue, c: Creneau) => void;
  onOuvrir: (t: TacheVue) => void;
  onCocher: (t: TacheVue) => void;
  onToutReporter: () => void;
  onNouvelle: () => void;
  onFermer: () => void;
};

export function TachesAPlacer(p: Props) {
  const [depliees, setDepliees] = useState<string[]>([]);
  const [confirme, setConfirme] = useState(false);
  // Une tâche placée ou faite quitte la liste avec le bouton qui avait le clavier.
  const panneau = useRef<HTMLElement>(null);
  const partie = useRef<{ rang: number; classe: string } | null>(null);
  const boutons = (classe: string) => [
    ...(panneau.current?.querySelectorAll<HTMLElement>(`li .${classe}`) ?? []),
  ];
  const partir = (b: HTMLElement, classe: string) => {
    partie.current = { rang: boutons(classe).indexOf(b), classe };
  };
  useEffect(() => {
    if (!partie.current || document.activeElement !== document.body) return;
    const { rang, classe } = partie.current;
    partie.current = null;
    const restants = boutons(classe);
    (
      restants[Math.min(rang, restants.length - 1)] ??
      panneau.current?.querySelector<HTMLElement>('.fermer')
    )?.focus();
  }, [p.groupes]);
  const jourDitCourt = (jour: string) =>
    jour === p.aujourdhui ? 'aujourd’hui' : semaineLongue(jour);
  const ligne = (t: TacheVue, retard = false) => {
    const c = p.libre(t);
    // Celles de l'espace ouvert ne le répètent pas.
    const espace = t.instance?.slug === p.slug ? null : t.instance?.nom;
    const de = [t.contact?.nom, t.entreprise?.nom ?? espace].filter(Boolean).join(' · ');
    return (
      <li
        key={t.id}
        className={p.glisser ? 'prenable' : undefined}
        onPointerDown={p.glisser ? (ev) => p.onPrendre(ev, t) : undefined}
      >
        <button
          type="button"
          className="agenda-rond"
          aria-label={`Marquer faite : ${t.titre}`}
          title="Marquer faite"
          onClick={(e) => {
            partir(e.currentTarget, 'agenda-rond');
            p.onCocher(t);
          }}
        >
          <Icon name="check" />
        </button>
        <div>
          <button type="button" className="agenda-tache-t" onClick={() => p.onOuvrir(t)}>
            {t.titre}
          </button>
          {de && <small>{de}</small>}
          {t.echeance && retard && (
            <small className="tard">{retardDit(t.echeance, p.aujourdhui)}</small>
          )}
          {c && (
            <button
              type="button"
              className="lien placer"
              aria-label={`Placer « ${t.titre} » ${jourDit(c.jour)} à ${heureDite(c.de)}`}
              onClick={(e) => {
                partir(e.currentTarget, 'placer');
                p.onPlacer(t, c);
              }}
            >
              Placer {jourDitCourt(c.jour)} à {heureDite(c.de)}
            </button>
          )}
        </div>
      </li>
    );
  };
  const pleins = p.groupes.filter((g) => g.taches.length > 0);
  return (
    <aside ref={panneau} id="agenda-taches" className="agenda-taches" aria-label="Tâches à placer">
      <header>
        <h2>Tâches à placer</h2>
        <button
          type="button"
          className="mails-bouton"
          aria-label="Nouvelle tâche"
          title="Nouvelle tâche"
          onClick={p.onNouvelle}
        >
          <Icon name="plus" />
        </button>
        <button
          type="button"
          className="mails-bouton fermer"
          aria-label="Fermer les tâches"
          title="Fermer"
          onClick={p.onFermer}
        >
          <Icon name="x" />
        </button>
      </header>
      {p.echec && <p role="alert">Les tâches n’ont pas pu être lues.</p>}
      {pleins.length === 0 && !p.echec && <p>Aucune tâche à placer.</p>}
      {pleins.map((g) => {
        const tout = depliees.includes(g.titre);
        const reste = g.taches.length - MONTREES;
        return (
          <section key={g.titre}>
            <h3>
              {g.titre} <span>{g.taches.length}</span>
            </h3>
            <ul>
              {(tout ? g.taches : g.taches.slice(0, MONTREES)).map((t) => ligne(t, g.retard))}
            </ul>
            {g.retard &&
              g.taches.length > 1 &&
              (confirme ? (
                <p className="agenda-tri">
                  Reporter ces {g.taches.length} tâches à aujourd’hui ?
                  <button
                    type="button"
                    className="btn"
                    onClick={() => {
                      setConfirme(false);
                      p.onToutReporter();
                    }}
                  >
                    Reporter
                  </button>
                  <button type="button" className="btn" onClick={() => setConfirme(false)}>
                    Non
                  </button>
                </p>
              ) : (
                <button type="button" className="lien" onClick={() => setConfirme(true)}>
                  Tout reporter à aujourd’hui
                </button>
              ))}
            {reste > 0 && !tout && (
              <button
                type="button"
                className="lien"
                onClick={() => setDepliees([...depliees, g.titre])}
              >
                {reste === 1 ? 'Voir la dernière' : `Voir les ${reste} autres`}
              </button>
            )}
          </section>
        );
      })}
      {pleins.length > 0 && (
        <p className="agenda-aide">
          L’heure proposée est votre premier créneau libre
          {p.agendaCache && ', d’après les agendas affichés'}, pour {DUREE_TACHE} minutes sauf durée
          choisie.
          {p.glisser && ' Vous pouvez aussi glisser la tâche dans l’agenda.'}
        </p>
      )}
      <a href={`#/${p.slug}/agenda/ouvrir/taches`}>Toutes les tâches</a>
    </aside>
  );
}
