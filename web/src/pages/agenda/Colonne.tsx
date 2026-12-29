import { useEffect, useRef, useState, type ReactNode } from 'react';
import type { AgendaOs } from '../../api.js';
import { Icon } from '../../icons.js';
import { COULEURS } from '../messages/couleurs.js';
import { Choix, Menu } from '../messages/Menu.js';
import { teinteAgenda } from './evenements.js';
import { joursDuMois, jourDit, moisDit, plusMois } from './temps.js';

const SEMAINE = ['lun', 'mar', 'mer', 'jeu', 'ven', 'sam', 'dim'];
export type ReglageAgenda = { affiche?: boolean; nom?: string; couleur?: string };

function PetitMois({
  jour,
  aujourdhui,
  montres,
  onJour,
}: {
  jour: string;
  aujourdhui: string;
  // Les jours affichés à côté.
  montres: string[];
  onJour: (jour: string) => void;
}) {
  const [mois, setMois] = useState(jour);
  useEffect(() => setMois(jour), [jour]);
  const titre = moisDit(mois);
  return (
    <div className="agenda-mini" role="group" aria-label={`Calendrier, ${titre}`}>
      <div className="agenda-mini-t">
        <b aria-live="polite">{titre}</b>
        <button
          type="button"
          className="mails-bouton"
          aria-label="Mois précédent du petit calendrier"
          onClick={() => setMois(plusMois(mois, -1))}
        >
          <Icon name="left" />
        </button>
        <button
          type="button"
          className="mails-bouton"
          aria-label="Mois suivant du petit calendrier"
          onClick={() => setMois(plusMois(mois, 1))}
        >
          <Icon name="right" />
        </button>
      </div>
      <div className="agenda-mini-g">
        {SEMAINE.map((s) => (
          <span key={s} aria-hidden="true">
            {s.charAt(0)}
          </span>
        ))}
        {joursDuMois(mois).map((j) => (
          <button
            key={j}
            type="button"
            className={[
              j.slice(0, 7) !== mois.slice(0, 7) && 'dehors',
              montres.length <= 7 && montres.includes(j) && 'montre',
              j === aujourdhui && 'actuel',
            ]
              .filter(Boolean)
              .join(' ')}
            aria-label={jourDit(j)}
            aria-current={j === aujourdhui ? 'date' : undefined}
            aria-pressed={j === jour}
            onClick={() => onJour(j)}
          >
            {Number(j.slice(8))}
          </button>
        ))}
      </div>
    </div>
  );
}

function Renommer({ agenda, onFini }: { agenda: AgendaOs; onFini: (nom: string | null) => void }) {
  const [nom, setNom] = useState(agenda.nom);
  const champ = useRef<HTMLInputElement>(null);
  useEffect(() => champ.current?.select(), []);
  return (
    <form
      className="agenda-renommer"
      onSubmit={(e) => {
        e.preventDefault();
        onFini(nom.trim() && nom.trim() !== agenda.nom ? nom.trim() : null);
      }}
    >
      <input
        ref={champ}
        autoFocus
        aria-label={`Nouveau nom de l’agenda ${agenda.nom}`}
        maxLength={120}
        value={nom}
        onChange={(e) => setNom(e.target.value)}
        onKeyDown={(e) => {
          if (e.key !== 'Escape') return;
          e.stopPropagation();
          onFini(null);
        }}
      />
      <button
        type="submit"
        className="mails-bouton"
        aria-label="Enregistrer le nom"
        title="Enregistrer"
      >
        <Icon name="check" />
      </button>
    </form>
  );
}

type Props = {
  jour: string;
  aujourdhui: string;
  montres: string[];
  agendas: AgendaOs[];
  ouverte: boolean;
  // De qui sont les tâches affichées ; un seul espace ne se filtre pas.
  espaces: { slug: string; nom: string }[];
  masques: string[];
  creer: ReactNode;
  onJour: (jour: string) => void;
  onFermer: () => void;
  onEspace: (slug: string) => void;
  onRegler: (a: AgendaOs, choix: ReglageAgenda) => void;
  onSeul: (a: AgendaOs) => void;
  onRetirer: (a: AgendaOs) => void;
  onAjouter: () => void;
};

const etatDe = (a: AgendaOs): string | null =>
  a.attente ? 'En attente' : a.erreur ? 'Illisible' : null;

export function Colonne(p: Props) {
  const [renomme, setRenomme] = useState<string | null>(null);
  const nav = useRef<HTMLElement>(null);
  useEffect(() => {
    if (p.ouverte) nav.current?.querySelector<HTMLElement>('button')?.focus();
  }, [p.ouverte]);

  const ligne = (a: AgendaOs) => {
    if (renomme === a.id)
      return (
        <li key={a.id}>
          <Renommer
            agenda={a}
            onFini={(nom) => {
              setRenomme(null);
              if (nom) p.onRegler(a, { nom });
            }}
          />
        </li>
      );
    const etat = etatDe(a);
    return (
      <li key={a.id} className={etat ? 'mal' : undefined}>
        <label title={a.erreur ?? a.nom}>
          <input
            type="checkbox"
            checked={a.affiche}
            style={{ accentColor: teinteAgenda(a) }}
            onChange={() => p.onRegler(a, { affiche: !a.affiche })}
          />
          <span>{a.nom}</span>
          {etat && <small>{etat}</small>}
        </label>
        <Menu nom={`Réglages de l’agenda ${a.nom}`} icone="points" droite>
          {(fermer) => {
            const puis = (faire: () => void) => () => {
              fermer();
              faire();
            };
            return (
              <>
                {a.site && <p className="mails-menu-t">Relié par un lien de {a.site}</p>}
                {a.erreur && <p className="mails-menu-t">{a.erreur}</p>}
                <Choix onClick={puis(() => p.onSeul(a))}>Afficher seulement celui-ci</Choix>
                <Choix onClick={puis(() => setRenomme(a.id))}>Renommer</Choix>
                <div className="agenda-teintes" role="group" aria-label="Couleur">
                  {COULEURS.flatMap((c) =>
                    c.fond === null ? (
                      []
                    ) : (
                      <button
                        key={c.fond}
                        type="button"
                        aria-label={c.nom}
                        title={c.nom}
                        aria-pressed={a.couleur === c.fond}
                        style={{ background: c.fond }}
                        onClick={puis(() => p.onRegler(a, { couleur: c.fond! }))}
                      >
                        {a.couleur === c.fond && <Icon name="check" />}
                      </button>
                    ),
                  )}
                </div>
                {a.supprimable && (
                  <Choix onClick={puis(() => p.onRetirer(a))}>
                    {a.fournisseur === 'lien' ? 'Ne plus relier' : 'Supprimer'}
                  </Choix>
                )}
              </>
            );
          }}
        </Menu>
      </li>
    );
  };
  const groupe = (titre: string, membres: AgendaOs[]) =>
    membres.length > 0 && (
      <section>
        <h2 id={`agenda-g-${titre}`}>{titre}</h2>
        <ul aria-labelledby={`agenda-g-${titre}`}>{membres.map(ligne)}</ul>
      </section>
    );

  return (
    <nav
      ref={nav}
      id="agenda-colonne"
      className={`mails-colonne agenda-colonne${p.ouverte ? ' ouverte' : ''}`}
      aria-label="Calendrier et agendas"
      onKeyDown={(ev) => {
        if (ev.key !== 'Escape' || !p.ouverte) return;
        ev.stopPropagation();
        p.onFermer();
      }}
    >
      {p.creer}
      <PetitMois
        jour={p.jour}
        aujourdhui={p.aujourdhui}
        montres={p.montres}
        onJour={(j) => {
          p.onFermer();
          p.onJour(j);
        }}
      />
      {groupe(
        'Mes agendas',
        p.agendas.filter((a) => a.sorte === 'moi'),
      )}
      {groupe(
        'Agendas reliés',
        p.agendas.filter((a) => a.sorte === 'relie'),
      )}
      {groupe(
        'Dans l’OS',
        p.agendas.filter((a) => a.sorte === 'os'),
      )}
      {p.espaces.length > 1 && (
        <section>
          <h2 id="agenda-g-taches">Tâches de</h2>
          <ul aria-labelledby="agenda-g-taches">
            {p.espaces.map((e) => (
              <li key={e.slug}>
                <label title={e.nom}>
                  <input
                    type="checkbox"
                    checked={!p.masques.includes(e.slug)}
                    onChange={() => p.onEspace(e.slug)}
                  />
                  <span>{e.nom}</span>
                </label>
              </li>
            ))}
          </ul>
        </section>
      )}
      <div className="mails-autres">
        <button
          type="button"
          onClick={() => {
            p.onFermer();
            p.onAjouter();
          }}
        >
          <Icon name="plus" />
          <span className="mails-nom">Ajouter un agenda</span>
        </button>
      </div>
    </nav>
  );
}
