import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
  type RefObject,
} from 'react';
import type { SujetVue } from '../../../api.js';
import { Icon } from '../../../icons.js';
import { Modal } from '../../Overlay.js';
import { Bouton, Case } from '../Boutons.js';
import { Choix, Menu } from '../Menu.js';
import { adresseEntree, adresseOnglet, NOUVELLE } from '../onglets.js';
import { useTouches } from '../useTouches.js';
import { pluriel } from '../textes.js';
import type { Gestes } from './gestes.js';
import { Ligne } from './Ligne.js';
import { MenuAttente, MenuEcheance, MenuTache } from './MenusInbox.js';
import { Rangement } from './Rangement.js';
import {
  aRanger,
  enAttente,
  quandRevient,
  type Groupe,
  type OrdreInbox,
  type VueInbox,
} from './regles.js';

const TOUCHES: [touches: string, geste: string][] = [
  ['J  K', 'Descendre, monter'],
  ['O', 'Ouvrir'],
  ['X', 'Sélectionner'],
  ['E', 'Classer sans suite'],
  ['B', 'Mettre en attente'],
  ['T', 'En faire une tâche'],
  ['S', 'Suivre'],
  ['C', 'Ajouter une entrée'],
  ['Z', 'Annuler la dernière action'],
  ['U', 'Revenir à la liste'],
];

type Props = {
  slug: string;
  vue: VueInbox;
  titre: string;
  // null tant que rien n'est lu.
  entrees: SujetVue[] | null;
  echec: boolean;
  relire: () => Promise<void>;
  groupes: Groupe[];
  ordre: OrdreInbox;
  onOrdre: (o: OrdreInbox) => void;
  maintenant: Date;
  gestes: Gestes;
  // Annule la dernière action, si elle peut l'être.
  annuler: () => void;
  // Entrée affichée à la place de la liste, qui garde sa sélection et sa hauteur.
  ouverte?: string;
  boutonColonne: RefObject<HTMLButtonElement | null>;
  colonneOuverte: boolean;
  onColonne: () => void;
  onRevue: () => void;
  // Ce qui est déjà fait, à la place des entrées à décider.
  faites?: ReactNode;
  // Vers les mails du même client.
  pont?: ReactNode;
  // La demande à Claude, au pied de la liste.
  demande: (affichees: SujetVue[], choisies: string[]) => ReactNode;
};

export function ListeInbox({
  slug,
  vue,
  titre,
  entrees,
  echec,
  relire,
  groupes,
  ordre,
  onOrdre,
  maintenant,
  gestes,
  annuler,
  ouverte,
  boutonColonne,
  colonneOuverte,
  onColonne,
  onRevue,
  faites,
  pont,
  demande,
}: Props) {
  const cache = ouverte !== undefined;
  const [selection, setSelection] = useState<ReadonlySet<string>>(new Set());
  const [aide, setAide] = useState(false);
  const lignes = groupes.flatMap((g) => g.lignes);
  const selectionnables = lignes.filter((s) => s.type !== 'a_valider');
  // Ce qui a quitté la liste ne compte plus, même coché avant.
  const choisies = selectionnables.filter((s) => selection.has(s.id));
  const ids = choisies.map((s) => s.id);
  const n = ids.length;
  const seule = n === 1 ? choisies[0]! : null;
  const toutes = n > 0 && n === selectionnables.length;
  const vider = () => setSelection(new Set());
  const cocher = (id: string) => {
    const suite = new Set(selection);
    if (!suite.delete(id)) suite.add(id);
    setSelection(suite);
  };
  useEffect(vider, [vue]);

  /* ---------- La ligne regardée, et celle que le clavier désigne ---------- */
  const defile = useRef<HTMLDivElement>(null);
  const barre = useRef<HTMLDivElement>(null);
  const ancre = useRef<{ id: string; ecart: number } | null>(null);
  // Entrée désignée, et son rang : si elle quitte la liste, celle qui prend sa place la remplace.
  const designee = useRef<{ id: string; rang: number } | null>(null);
  const rangs = () => [...(defile.current?.querySelectorAll<HTMLElement>('[data-ligne]') ?? [])];
  const lien = (li: HTMLElement | undefined) => li?.querySelector<HTMLElement>('[data-entree]');
  const noter = () => {
    const d = defile.current;
    if (!d) return;
    const premiere = rangs().find((l) => l.offsetTop + l.offsetHeight > d.scrollTop);
    ancre.current =
      d.scrollTop > 8 && premiere
        ? { id: premiere.dataset.ligne!, ecart: premiere.offsetTop - d.scrollTop }
        : null;
  };
  useLayoutEffect(() => {
    ancre.current = null;
    designee.current = null;
    if (defile.current) defile.current.scrollTop = 0;
  }, [vue, ordre]);
  const cles = lignes.map((s) => s.id).join();
  useLayoutEffect(() => {
    const d = defile.current;
    if (!d || cache) return;
    const tous = rangs();
    const a = ancre.current;
    const vueAvant = a && tous.find((l) => l.dataset.ligne === a.id);
    if (vueAvant) d.scrollTop = vueAvant.offsetTop - a.ecart;
    const x = designee.current;
    if (!x || (document.activeElement !== document.body && document.activeElement)) return;
    const suivante = tous.find((l) => l.dataset.ligne === x.id) ?? tous[x.rang] ?? tous.at(-1);
    lien(suivante)?.focus({ preventScroll: true });
  }, [cles, cache]);
  // De retour d'une entrée : la même ligne, ou celle qui a pris sa place.
  const quittee = useRef<string | undefined>(undefined);
  useLayoutEffect(() => {
    const id = quittee.current;
    quittee.current = ouverte;
    if (ouverte !== undefined || id === undefined) return;
    const tous = rangs();
    const cible =
      tous.find((l) => l.dataset.ligne === id) ?? tous[designee.current?.rang ?? 0] ?? tous.at(-1);
    lien(cible)?.focus({ preventScroll: true });
    cible?.scrollIntoView?.({ block: 'nearest' });
  }, [ouverte]);

  useTouches(!cache, (touche) => {
    const tous = rangs();
    const ici = tous.findIndex((l) => l.contains(document.activeElement));
    const li = tous[ici];
    const s = lignes.find((x) => x.id === li?.dataset.ligne);
    // Le même bouton que la souris, dans la barre s'il y a une sélection, sinon sur la ligne.
    const presser = (nom: RegExp) => {
      const boutons = (n > 0 ? barre.current : li)?.querySelectorAll('button') ?? [];
      const b = [...boutons].find((x) => nom.test(x.getAttribute('aria-label') ?? ''));
      b?.click();
      return b !== undefined;
    };
    const faire: Record<string, () => boolean | void> = {
      j: () => aller(ici + 1),
      k: () => aller(ici - 1),
      o: () => (li ? lien(li)?.click() : false),
      x: () => (s && s.type !== 'a_valider' ? cocher(s.id) : false),
      s: () => (s ? void gestes.suivre(s) : false),
      e: () => presser(/^Classer sans suite/),
      b: () => presser(/^Mettre en attente/),
      t: () => presser(/^En faire/),
      c: () => void (location.hash = adresseEntree(slug, NOUVELLE)),
      z: annuler,
      '?': () => setAide(true),
      Escape: () => (n > 0 ? vider() : false),
    };
    const aller = (rang: number) => {
      const depart = Math.max(
        0,
        tous.findIndex((l) => l.dataset.ligne === ancre.current?.id),
      );
      const cible = lien(tous[ici < 0 ? depart : rang]);
      cible?.focus();
    };
    const f = Object.hasOwn(faire, touche) ? faire[touche] : undefined;
    return f ? f() !== false : false;
  });

  const bandeau = vue === 'decider' ? aRanger(entrees ?? [], maintenant) : [];
  return (
    <section className="mails-liste inbox-liste" aria-label={titre} hidden={cache}>
      <div className="mails-outils" ref={barre}>
        {n > 0 ? (
          <>
            <Case
              nom={toutes ? 'Tout désélectionner' : 'Tout sélectionner'}
              coche={toutes}
              onChange={() => setSelection(new Set(toutes ? [] : selectionnables.map((s) => s.id)))}
            />
            <h2 className="sr-only">{titre}</h2>
            <b className="inbox-compte" role="status">
              {pluriel(n, 'entrée', 'entrées')}
            </b>
            <Bouton
              icone="archive"
              nom="Classer sans suite"
              touche="E"
              onClick={() => void gestes.sansSuite(ids)}
            />
            <MenuAttente
              touche="B"
              promise={seule?.echeance}
              onChoix={(retour) => {
                void gestes.attendre(ids, retour, maintenant);
                vider();
              }}
            />
            {seule ? (
              <MenuTache
                touche="T"
                s={seule}
                onCreer={(t, date) => void gestes.enTache(seule.id, t, date, maintenant)}
              />
            ) : (
              <Bouton
                icone="tache"
                nom="En faire des tâches"
                touche="T"
                onClick={() => void gestes.enTaches(ids)}
              />
            )}
            <MenuEcheance
              echeance={seule ? seule.echeance : undefined}
              onChoix={(date) => {
                void gestes.dater(ids, date, maintenant);
                vider();
              }}
            />
            <span className="mails-pousse" />
            <Bouton icone="x" nom="Annuler la sélection" onClick={vider} />
          </>
        ) : (
          <>
            <h2 className="mails-titre" tabIndex={-1}>
              {titre}
            </h2>
            <button
              ref={boutonColonne}
              type="button"
              className="mails-changer"
              aria-label={`${titre}, changer de vue`}
              aria-expanded={colonneOuverte}
              aria-controls="inbox-colonne"
              onClick={onColonne}
            >
              <span>{titre}</span>
              <Icon name="down" />
            </button>
            <span className="mails-pousse" />
            {lignes.length > 0 && vue !== 'attente' && (
              <button type="button" className="btn sm" onClick={onRevue}>
                <Icon name="play" />
                Passer en revue
              </button>
            )}
            <Menu nom="Autres actions" icone="points" droite>
              {(fermer) => {
                const faire = (f: () => void) => () => {
                  fermer();
                  f();
                };
                return (
                  <>
                    {!faites && (
                      <>
                        <p className="mails-menu-t">Ordre de la liste</p>
                        <Choix
                          coche={ordre === 'echeance'}
                          onClick={faire(() => onOrdre('echeance'))}
                        >
                          Par échéance
                        </Choix>
                        <Choix
                          coche={ordre === 'arrivee'}
                          onClick={faire(() => onOrdre('arrivee'))}
                        >
                          Les plus récentes d’abord
                        </Choix>
                        <hr />
                      </>
                    )}
                    {selectionnables.length > 0 && (
                      <Choix
                        icone="check"
                        onClick={faire(() =>
                          setSelection(new Set(selectionnables.map((s) => s.id))),
                        )}
                      >
                        Tout sélectionner
                      </Choix>
                    )}
                    <Choix icone="info" onClick={faire(() => setAide(true))}>
                      Raccourcis du clavier
                    </Choix>
                  </>
                );
              }}
            </Menu>
          </>
        )}
      </div>
      {pont}
      <div className="mails-zone">
        <div
          ref={defile}
          className="mails-defile"
          onScroll={noter}
          onFocus={(ev) => {
            const li = ev.target.closest<HTMLElement>('[data-ligne]');
            designee.current = li ? { id: li.dataset.ligne!, rang: rangs().indexOf(li) } : null;
          }}
        >
          {!entrees && !echec && <Silhouettes />}
          {!entrees && echec && (
            <div className="messages-vide">
              <h2>Vos entrées ne se chargent pas</h2>
              <p>Le serveur de l’OS n’a pas répondu.</p>
              <button type="button" className="btn" onClick={() => void relire()}>
                Réessayer
              </button>
            </div>
          )}
          {entrees && echec && (
            <p className="mails-bandeau attention" role="status">
              <Icon name="alerte" />
              Le serveur de l’OS ne répond plus. Cette liste peut dater.
            </p>
          )}
          {entrees && faites}
          {entrees && !faites && (
            <>
              <Rangement slug={slug} l={bandeau} maintenant={maintenant} gestes={gestes} />
              {groupes.map((g) => (
                <div key={g.titre ?? ''}>
                  {g.titre && (
                    <h3 className={g.titre === 'En retard' ? 'retard' : undefined}>
                      {g.titre} <span>{g.lignes.length}</span>
                    </h3>
                  )}
                  <ul>
                    {g.lignes.map((s) => (
                      <Ligne
                        key={s.id}
                        slug={slug}
                        s={s}
                        groupe={g.titre}
                        maintenant={maintenant}
                        coche={selection.has(s.id)}
                        onCocher={() => cocher(s.id)}
                        gestes={gestes}
                      />
                    ))}
                  </ul>
                </div>
              ))}
              {lignes.length === 0 && (
                <Vide
                  slug={slug}
                  vue={vue}
                  entrees={entrees}
                  aRelire={bandeau.length > 0}
                  maintenant={maintenant}
                />
              )}
            </>
          )}
        </div>
      </div>
      {!cache && !faites && demande(lignes, ids)}
      {aide && (
        <Modal title="Raccourcis du clavier" onClose={() => setAide(false)}>
          <dl className="inbox-touches">
            {TOUCHES.map(([t, geste]) => (
              <div key={t}>
                <dt>{geste}</dt>
                <dd>
                  {t.split('  ').map((x) => (
                    <kbd key={x}>{x}</kbd>
                  ))}
                </dd>
              </div>
            ))}
          </dl>
        </Modal>
      )}
    </section>
  );
}

function Vide({
  slug,
  vue,
  entrees,
  aRelire,
  maintenant,
}: {
  slug: string;
  vue: VueInbox;
  entrees: SujetVue[];
  aRelire: boolean;
  maintenant: Date;
}) {
  if (vue !== 'decider')
    return (
      <div className="messages-vide">
        <h2>Rien ici</h2>
        <p>Aucune entrée dans cette vue pour l’instant.</p>
      </div>
    );
  if (aRelire)
    return (
      <div className="messages-vide">
        <h2>Il ne reste qu’à ranger</h2>
        <p>Relisez la proposition de Claude ci-dessus, puis validez-la.</p>
      </div>
    );
  const [prochaine] = entrees
    .filter((s) => enAttente(s, maintenant))
    .sort((a, b) => Date.parse(a.revientLe!) - Date.parse(b.revientLe!));
  return (
    <div className="messages-vide">
      <h2>Plus rien à décider</h2>
      <p>
        Claude ajoutera ici ce qui demande votre avis.
        {prochaine &&
          ` Prochaine à revenir : « ${prochaine.titre} », ${quandRevient(prochaine.revientLe!, maintenant)}.`}
      </p>
      <a className="btn" href={adresseOnglet(slug, 'mails')}>
        Aller aux mails
      </a>
    </div>
  );
}

const Silhouettes = () => (
  <div role="status" aria-busy="true" aria-label="Chargement des entrées">
    {[62, 48, 70, 55, 66, 44].map((largeur) => (
      <div className="mails-ligne inbox-ligne mails-os" key={largeur}>
        <i style={{ width: 130 }} />
        <i style={{ width: `${largeur}%` }} />
      </div>
    ))}
  </div>
);
