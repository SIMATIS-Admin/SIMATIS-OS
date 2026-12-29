import { useCallback, useEffect, useState } from 'react';
import { fetchTaches, type SemaineTaches, type TacheSaisie, type TacheVue } from '../api.js';
import { Icon } from '../icons.js';
import { ACTIVITES, ORDRE_ACTIVITES, lundiDe, plusJours } from './taches/commun.js';
import { periode, type CleePeriode } from './taches/periodes.js';
import { Tableau } from './listes/Tableau.js';
import { useMasques } from './taches/masques.js';
import { useActivites } from './taches/useActivites.js';

type FiltreStatut = 'a_faire' | 'faites';
type FiltreOrigine = 'tout' | TacheVue['origine'];

const echeanceLisible = (e: string | null) =>
  e
    ? new Date(e).toLocaleString('fr-FR', {
        timeZone: 'Europe/Paris',
        weekday: 'short',
        day: 'numeric',
        month: 'short',
        hour: '2-digit',
        minute: '2-digit',
      })
    : 'Sans échéance';

const PERIODES: [CleePeriode | 'plage', string][] = [
  ['retard', 'En retard'],
  ['aujourdhui', "Aujourd'hui"],
  ['demain', 'Demain'],
  ['semaine', 'Cette semaine'],
  ['prochaine', 'Semaine prochaine'],
  ['plage', 'Plage'],
];

// Pipedrive list: type toggles and a period of its own, independent of the week shown.
function Liste({
  slug,
  version,
  hubspot,
  visible,
  onOpen,
  onFait,
  onModifier,
}: {
  slug: string;
  version: number;
  visible: (t: TacheVue) => boolean;
  hubspot: boolean;
  onOpen: (t: TacheVue) => void;
  onFait: (t: TacheVue) => void;
  onModifier: (t: TacheVue, patch: TacheSaisie) => Promise<unknown>;
}) {
  const [types, setTypes] = useState<Set<TacheVue['type']>>(new Set(ORDRE_ACTIVITES));
  const [cle, setCle] = useState<CleePeriode | 'plage'>('semaine');
  const [plage, setPlage] = useState({ du: '', au: '' });
  const [statut, setStatut] = useState<FiltreStatut>('a_faire');
  const [origine, setOrigine] = useState<FiltreOrigine>('tout');
  const [vue, setVue] = useState<{ taches: TacheVue[]; enRetard: TacheVue[] } | null>(null);
  const [erreur, setErreur] = useState<string | null>(null);

  useEffect(() => {
    const p = cle === 'plage' ? plage : periode(cle);
    // Overdue: what is late before today, read with today as the period.
    const bornes = p === 'retard' ? (periode('aujourdhui') as { du: string; au: string }) : p;
    if (!bornes.du || !bornes.au) return;
    fetchTaches(slug, bornes.du, bornes.au).then(
      (d) =>
        setVue(
          p === 'retard'
            ? { taches: [], enRetard: d.enRetard }
            : cle === 'semaine'
              ? { taches: [...d.taches, ...d.sansEcheance], enRetard: d.enRetard }
              : { taches: d.taches, enRetard: [] },
        ),
      (e: unknown) => setErreur(e instanceof Error ? e.message : String(e)),
    );
  }, [slug, cle, plage, version]);

  const basculer = (t: TacheVue['type']) =>
    setTypes((cur) => {
      // All on: a click isolates that type (Pipedrive); otherwise it toggles it.
      if (cur.size === ORDRE_ACTIVITES.length) return new Set([t]);
      const next = new Set(cur);
      if (next.has(t)) next.delete(t);
      else next.add(t);
      return next.size ? next : new Set(ORDRE_ACTIVITES);
    });
  const toutes = vue ? [...vue.enRetard, ...vue.taches] : [];
  const shown = toutes
    .filter((t) => (statut === 'faites' ? t.fait : !t.fait))
    .filter((t) => types.has(t.type))
    .filter((t) => origine === 'tout' || t.origine === origine)
    .filter(visible)
    .sort(
      (a, b) =>
        (a.echeance ? Date.parse(a.echeance) : Infinity) -
        (b.echeance ? Date.parse(b.echeance) : Infinity),
    );
  const chip = <T extends string>(v: T, cur: T, set: (v: T) => void, label: string) => (
    <button key={v} className={`chip ${cur === v ? 'on' : ''}`} onClick={() => set(v)}>
      {label}
    </button>
  );
  return (
    <div className="panel">
      <div className="vq-filter">
        <button
          className={`chip ${types.size === ORDRE_ACTIVITES.length ? 'on' : ''}`}
          onClick={() => setTypes(new Set(ORDRE_ACTIVITES))}
        >
          Tous
        </button>
        {ORDRE_ACTIVITES.map((t) => {
          const [ico, lbl] = ACTIVITES[t];
          const actif = types.has(t) && types.size < ORDRE_ACTIVITES.length;
          return (
            <button
              key={t}
              className={`chip ${actif ? 'on' : ''}`}
              aria-label={lbl}
              aria-pressed={actif}
              title={lbl}
              onClick={() => basculer(t)}
            >
              <Icon name={ico} />
            </button>
          );
        })}
        <span className="muted">·</span>
        {chip<FiltreStatut>('a_faire', statut, setStatut, 'À faire')}
        {chip<FiltreStatut>('faites', statut, setStatut, 'Faites')}
        {hubspot && (
          <>
            <span className="muted">·</span>
            {chip<FiltreOrigine>('tout', origine, setOrigine, 'Toutes origines')}
            {chip<FiltreOrigine>('hubspot', origine, setOrigine, 'HubSpot')}
            {chip<FiltreOrigine>('os', origine, setOrigine, 'OS')}
          </>
        )}
      </div>
      <div className="vq-filter">
        {PERIODES.map(([v, l]) => chip(v, cle, setCle, l))}
        {cle === 'plage' && (
          <>
            <label className="small">
              Du{' '}
              <input
                className="input"
                type="date"
                aria-label="Du"
                value={plage.du}
                onChange={(e) => setPlage({ ...plage, du: e.target.value })}
              />
            </label>
            <label className="small">
              Au{' '}
              <input
                className="input"
                type="date"
                aria-label="Au"
                value={plage.au}
                onChange={(e) => setPlage({ ...plage, au: e.target.value })}
              />
            </label>
          </>
        )}
      </div>
      <div className="panel-b">
        {erreur && (
          <p className="small" style={{ color: 'var(--red)' }}>
            {erreur}
          </p>
        )}
        {shown.length ? (
          <Tableau
            cle="activites"
            lignes={shown}
            titre={(t) => t.titre}
            onOuvrir={onOpen}
            onModifier={async (t, champ, v) => void (await onModifier(t, { [champ]: v }))}
            colonnes={[
              {
                cle: 'sujet',
                label: 'Sujet',
                valeur: (t) => t.titre,
                edition: { champ: 'titre' },
                affiche: (t) => (
                  <>
                    <input
                      type="checkbox"
                      aria-label={`Marquer faite : ${t.titre}`}
                      checked={t.fait}
                      onClick={(e) => e.stopPropagation()}
                      onChange={() => onFait(t)}
                    />{' '}
                    <b>{t.titre}</b>
                    {t.notes?.startsWith('Pourquoi : ') && !t.fait ? (
                      <div className="muted small">{t.notes}</div>
                    ) : null}
                  </>
                ),
              },
              {
                cle: 'type',
                label: 'Type',
                valeur: (t) => ACTIVITES[t.type][1],
                affiche: (t) => (
                  <span className="badge">
                    <Icon name={ACTIVITES[t.type][0]} /> {ACTIVITES[t.type][1]}
                  </span>
                ),
              },
              { cle: 'affaire', label: 'Affaire', valeur: (t) => t.opportunite?.titre ?? null },
              { cle: 'personne', label: 'Contact', valeur: (t) => t.contact?.nom ?? null },
              {
                cle: 'email',
                label: 'Email',
                valeur: (t) => t.contact?.email ?? null,
                masquee: true,
              },
              {
                cle: 'telephone',
                label: 'Téléphone',
                valeur: (t) => t.contact?.telephone ?? null,
                masquee: true,
              },
              {
                cle: 'organisation',
                label: 'Organisation',
                valeur: (t) => t.entreprise?.nom ?? null,
              },
              {
                cle: 'echeance',
                label: 'Échéance',
                valeur: (t) => t.echeance,
                affiche: (t) => (
                  <span className={vue?.enRetard.includes(t) ? 'late' : ''}>
                    {echeanceLisible(t.echeance)}
                  </span>
                ),
              },
              {
                cle: 'origine',
                label: 'Origine',
                valeur: (t) => (t.origine === 'hubspot' ? 'HubSpot' : 'OS'),
                affiche: (t) => (
                  <span className={`badge ${t.origine === 'hubspot' ? 'blue' : ''}`}>
                    {t.origine === 'hubspot' ? 'HubSpot' : 'OS'}
                  </span>
                ),
              },
            ]}
          />
        ) : (
          <div className="empty">Aucune activité pour ces filtres.</div>
        )}
      </div>
    </div>
  );
}

// Toutes les tâches, en tableau. Celles qui ont leur heure se voient aussi dans l'Agenda.
export function Taches({ slug }: { slug: string }) {
  const [data, setData] = useState<SemaineTaches | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [version, setVersion] = useState(0);
  const { masques, visible, basculer } = useMasques();
  const relire = useCallback(async () => {
    setVersion((v) => v + 1);
    const lundi = lundiDe(new Date());
    try {
      setData(await fetchTaches(slug, lundi, plusJours(lundi, 6)));
    } catch (e) {
      setMessage(e instanceof Error ? e.message : String(e));
    }
  }, [slug]);
  useEffect(() => void relire(), [relire]);
  const activites = useActivites(slug, {
    hubspot: data?.hubspot ?? false,
    relire,
    dire: setMessage,
  });

  return (
    <section>
      <div className="ag-barre">
        <a className="btn" href={`#/${slug}/agenda`}>
          <Icon name="left" /> Agenda
        </a>
        <div className="ag-barre-d">
          {data && data.instances.length > 1 && (
            <details className="ag-instances">
              <summary className="input">
                {masques.length === 0
                  ? 'Toutes'
                  : `${data.instances.filter((i) => !masques.includes(i.slug)).length} sur ${data.instances.length}`}
              </summary>
              <div className="ag-instances-liste" role="group" aria-label="Instances affichées">
                {data.instances.map((i) => (
                  <label key={i.slug}>
                    <input
                      type="checkbox"
                      checked={!masques.includes(i.slug)}
                      onChange={() => basculer(i.slug)}
                    />
                    {i.nom}
                  </label>
                ))}
              </div>
            </details>
          )}
          <button className="btn primary" onClick={() => activites.nouvelle()}>
            Nouvelle tâche
          </button>
        </div>
      </div>
      {message && (
        <div className="alert amber" style={{ marginBottom: 12 }}>
          <div>{message}</div>
        </div>
      )}
      {data && (
        <Liste
          slug={slug}
          version={version}
          visible={visible}
          hubspot={data.hubspot}
          onOpen={activites.ouvrir}
          onModifier={activites.modifier}
          onFait={(t) => void activites.cocher(t)}
        />
      )}
      {activites.fenetres}
    </section>
  );
}
