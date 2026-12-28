import { useState, type ReactNode } from 'react';
import type { ChangementAssistant, SujetVue } from '../../../api.js';
import claudeMark from '../../../assets/claude-mark.svg';
import { Icon } from '../../../icons.js';
import { Case } from '../Boutons.js';
import { Choix, Menu } from '../Menu.js';
import { adresseEntree } from '../onglets.js';
import { enTete } from '../textes.js';
import { bilan, proposees, type Gestes, type LigneProposee } from './gestes.js';
import { Quoi, Qui } from './Ligne.js';
import { ChoixJour } from './MenusInbox.js';
import {
  echeanceDuJour,
  jourDit,
  pourQuand,
  RANGEMENTS,
  type DecisionRangeable,
} from './regles.js';

// Au-delà, on valide par sorte de décision plutôt que ligne à ligne.
const COURTE = 8;
const SORTES = Object.keys(RANGEMENTS) as DecisionRangeable[];

export const Claude = () => (
  <span className="inbox-claude" aria-hidden="true">
    <img src={claudeMark} alt="" />
  </span>
);

const verbe = (l: LigneProposee, maintenant: Date) =>
  l.genre === 'attente'
    ? `Revient ${jourDit(l.date!, maintenant)}`
    : l.genre === 'tache' && l.date
      ? `Tâche ${pourQuand(l.date, maintenant)}`
      : RANGEMENTS[l.genre].nom;

type Change = (ids: string[], x: Partial<LigneProposee>) => void;
type Autre = ChangementAssistant & { coche: boolean; onCoche: () => void };

function Une({
  slug,
  l,
  maintenant,
  onChange,
  court = false,
}: {
  slug: string;
  l: LigneProposee;
  maintenant: Date;
  onChange: Change;
  // Sous le titre de sa sorte, la ligne ne la répète pas.
  court?: boolean;
}) {
  const { s } = l;
  const dit = verbe(l, maintenant);
  const mot = !l.coche
    ? 'Reste dans la liste'
    : !court
      ? dit
      : l.genre === 'tache'
        ? l.date
          ? enTete(pourQuand(l.date, maintenant))
          : 'Sans date'
        : 'Changer';
  return (
    <li className={l.coche ? undefined : 'non'}>
      <Case
        nom={`${dit} : ${s.titre}`}
        coche={l.coche}
        onChange={() => onChange([s.id], { coche: !l.coche })}
      />
      <a href={adresseEntree(slug, s.id)}>
        <Qui s={s} slug={slug} /> <Quoi s={s} />
      </a>
      <Menu
        droite
        classe="inbox-puce"
        nom={`${mot}, changer pour : ${s.titre}`}
        contenu={
          <>
            {mot}
            <Icon name="down" />
          </>
        }
      >
        {(fermer) => {
          const faire = (x: Partial<LigneProposee>) => {
            fermer();
            onChange([s.id], x);
          };
          return (
            <>
              {SORTES.filter((g) => g !== 'doublon' || s.tri?.doublonDe).map((g) => (
                <Choix
                  key={g}
                  icone={RANGEMENTS[g].icone}
                  coche={l.coche && l.genre === g}
                  onClick={() => faire({ genre: g, coche: true })}
                >
                  {RANGEMENTS[g].nom}
                </Choix>
              ))}
              <Choix icone="list" coche={!l.coche} onClick={() => faire({ coche: false })}>
                La laisser dans la liste
              </Choix>
              {l.coche && l.genre === 'tache' && (
                <ChoixJour
                  nom="Tâche pour le"
                  onChoix={(jour) => faire({ date: echeanceDuJour(jour) })}
                />
              )}
            </>
          );
        }}
      </Menu>
    </li>
  );
}

function Sorte({
  genre,
  lignes,
  onChange,
  onValider,
  ...reste
}: {
  slug: string;
  genre: DecisionRangeable;
  lignes: LigneProposee[];
  maintenant: Date;
  onChange: Change;
  onValider: (lignes: LigneProposee[]) => void;
}) {
  const [ouverte, setOuverte] = useState(false);
  const { nom } = RANGEMENTS[genre];
  const n = lignes.filter((l) => l.coche).length;
  const tout = n === lignes.length;
  return (
    <section aria-label={nom}>
      <div className="inbox-sorte">
        <Case
          nom={`Tout cocher : ${nom}`}
          coche={tout}
          onChange={() =>
            onChange(
              lignes.map((l) => l.s.id),
              { coche: !tout },
            )
          }
        />
        <button type="button" aria-expanded={ouverte} onClick={() => setOuverte(!ouverte)}>
          <b>{nom}</b> <small>{lignes.length}</small>
          <Icon name="down" />
        </button>
        <button
          type="button"
          className={`btn sm${ouverte ? ' primary' : ''}`}
          disabled={ouverte && n === 0}
          onClick={() => (ouverte ? onValider(lignes) : setOuverte(true))}
        >
          {!ouverte
            ? lignes.length > 1
              ? `Voir les ${lignes.length}`
              : 'Voir'
            : tout
              ? `Valider les ${n}`
              : `Valider ${n} sur ${lignes.length}`}
        </button>
      </div>
      {ouverte && (
        <ul>
          {lignes.map((l) => (
            <Une key={l.s.id} l={l} court onChange={onChange} {...reste} />
          ))}
        </ul>
      )}
    </section>
  );
}

// Une seule forme pour tout ce que Claude propose de changer : un titre, un bilan, des lignes à
// relire, et un geste pour valider ce qui est coché.
export function Propositions({
  slug,
  titre,
  sous,
  lignes,
  maintenant,
  ouvert,
  onOuvrir,
  onChange,
  onValider,
  onFermer,
  autres = [],
  action,
  children,
}: {
  slug: string;
  titre: string;
  sous?: string;
  lignes: LigneProposee[];
  maintenant: Date;
  ouvert: boolean;
  onOuvrir?: () => void;
  onChange: Change;
  onValider: (lignes: LigneProposee[]) => void;
  onFermer?: () => void;
  // Des changements qui ne rangent rien, pris ou laissés d'un bloc.
  autres?: Autre[];
  action?: ReactNode;
  children?: ReactNode;
}) {
  const total = lignes.length + autres.length;
  const n = [...lignes, ...autres].filter((l) => l.coche).length;
  const longue = lignes.length > COURTE;
  const parSorte = SORTES.map((genre) => ({
    genre,
    lignes: lignes.filter((l) => l.genre === genre),
  })).filter((g) => g.lignes.length > 0);
  // Ce qui a été demandé à Claude se valide en une fois : ses lignes restent à plat.
  const aPlat = !longue || Boolean(onFermer);
  return (
    <section className={`inbox-propose${ouvert ? ' ouverte' : ''}`} aria-label={titre}>
      <header>
        <Claude />
        <div>
          <h3>{titre}</h3>
          {sous && <p>{sous}</p>}
        </div>
        <span className="inbox-propose-a">
          {onOuvrir && (
            <button
              type="button"
              className={`btn sm${ouvert ? ' ghost' : ''}`}
              aria-expanded={ouvert}
              onClick={onOuvrir}
            >
              {ouvert ? 'Replier' : lignes.length > 1 ? `Voir les ${lignes.length}` : 'Voir'}
            </button>
          )}
          {onFermer && (
            <button type="button" className="btn sm ghost" onClick={onFermer}>
              {total > 0 ? 'Écarter' : 'Fermer'}
            </button>
          )}
          {action}
          {ouvert && total > 0 && aPlat && (
            <button
              type="button"
              className="btn sm primary"
              disabled={n === 0 && Boolean(onFermer)}
              onClick={() => onValider(lignes)}
            >
              {n === total
                ? n > 1
                  ? `Valider les ${n}`
                  : 'Valider'
                : n > 0
                  ? `Valider ${n} sur ${total}`
                  : 'Tout laisser'}
            </button>
          )}
        </span>
      </header>
      {ouvert && children}
      {ouvert && total > 0 && (
        <div className="inbox-propose-l">
          {aPlat ? (
            <ul>
              {autres.map((a) => (
                <li key={a.resume} className={a.coche ? undefined : 'non'}>
                  <Case nom={a.resume} coche={a.coche} onChange={a.onCoche} />
                  <span className="inbox-autre">
                    <b>{a.resume}</b>
                    <small>
                      {a.operation.op === 'reponse' ? a.operation.texte : a.titres.join(', ')}
                    </small>
                  </span>
                </li>
              ))}
              {lignes.map((l) => (
                <Une key={l.s.id} slug={slug} l={l} maintenant={maintenant} onChange={onChange} />
              ))}
            </ul>
          ) : (
            parSorte.map((g) => (
              <Sorte
                key={g.genre}
                slug={slug}
                {...g}
                maintenant={maintenant}
                onChange={onChange}
                onValider={onValider}
              />
            ))
          )}
        </div>
      )}
    </section>
  );
}

// Le bandeau du haut de la liste : ce que Claude a trié depuis le dernier passage, à valider une fois.
export function Rangement({
  slug,
  l,
  maintenant,
  gestes,
}: {
  slug: string;
  l: SujetVue[];
  maintenant: Date;
  gestes: Gestes;
}) {
  const [ouvert, setOuvert] = useState(false);
  // Ce que le pilote a changé ici, gardé quand la liste se relit.
  const [repris, setRepris] = useState<ReadonlyMap<string, Partial<LigneProposee>>>(new Map());
  if (l.length === 0) return null;
  const lignes = proposees(l, repris);
  return (
    <Propositions
      slug={slug}
      titre={`Claude propose d’en ranger ${l.length}`}
      sous={bilan(lignes, false, maintenant)}
      lignes={lignes}
      maintenant={maintenant}
      ouvert={ouvert}
      onOuvrir={() => setOuvert(!ouvert)}
      onChange={(ids, x) =>
        setRepris((avant) => {
          const suite = new Map(avant);
          for (const id of ids) suite.set(id, { ...suite.get(id), ...x });
          return suite;
        })
      }
      onValider={(validees) => void gestes.appliquer(validees, maintenant)}
    />
  );
}
