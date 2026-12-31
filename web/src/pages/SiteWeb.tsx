import { useCallback, useEffect, useState } from 'react';
import {
  choisirPropriete,
  connecterAnalytics,
  fetchProprietes,
  fetchRapportSite,
  fetchSiteWeb,
  fetchTempsReelSite,
  relierCloudflare,
  type EtatSiteWeb,
  type ProprieteAnalytics,
  type RapportSite,
  type RapportVisites,
  type TempsReelSite,
} from '../api.js';
import { Icon } from '../icons.js';

const entier = (n: number) => Math.round(n).toLocaleString('fr-FR');
const pourcent = (n: number) => `${Math.round(n * 100)} %`;
const duree = (s: number) => {
  const m = Math.floor(s / 60);
  return m ? `${m} min ${String(Math.round(s % 60)).padStart(2, '0')} s` : `${Math.round(s)} s`;
};
const jour = (iso: string) =>
  new Date(`${iso}T12:00:00Z`).toLocaleDateString('fr-FR', { day: 'numeric', month: 'short' });
const MOIS = [
  'janv.',
  'févr.',
  'mars',
  'avr.',
  'mai',
  'juin',
  'juil.',
  'août',
  'sept.',
  'oct.',
  'nov.',
  'déc.',
];
const libelleMois = (m: string) => MOIS[Number(m.slice(5, 7)) - 1] ?? m;
const heure = (iso: string) =>
  new Date(iso).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' });
const decimale = (n: number, minimum = 0) =>
  n.toLocaleString('fr-FR', { minimumFractionDigits: minimum, maximumFractionDigits: 1 });
const taux = (d: number, v: number) => (v ? d / v : 0);

// Change against the previous 28 days, in words and arrow as well as color.
export function Evolution({ actuel, precedent }: { actuel: number; precedent: number }) {
  if (precedent === 0) {
    return <span className="small muted">{actuel === 0 ? 'stable' : 'nouveau'}</span>;
  }
  const ecart = Math.round(((actuel - precedent) / precedent) * 100);
  if (ecart === 0) return <span className="small muted">= stable</span>;
  return (
    <span className={`small sw-evol ${ecart > 0 ? 'up' : 'down'}`}>
      {ecart > 0 ? '▲ +' : '▼ '}
      {ecart} % vs 28 j précédents
    </span>
  );
}

const RAFRAICHISSEMENT_MS = 30_000;

// Who is on the site right now: Google's realtime window (30 minutes), refreshed while the screen
// is open and visible.
export function EnCeMoment({ slug }: { slug: string }) {
  const [donnees, setDonnees] = useState<TempsReelSite | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    let actif = true;
    const lire = () => {
      if (document.visibilityState === 'hidden') return;
      fetchTempsReelSite(slug).then(
        (d) => {
          if (!actif) return;
          setDonnees(d);
          setError(null);
        },
        (e: unknown) => actif && setError(e instanceof Error ? e.message : String(e)),
      );
    };
    lire();
    const timer = setInterval(lire, RAFRAICHISSEMENT_MS);
    document.addEventListener('visibilitychange', lire);
    return () => {
      actif = false;
      clearInterval(timer);
      document.removeEventListener('visibilitychange', lire);
    };
  }, [slug]);

  const max = Math.max(1, ...(donnees?.parMinute ?? []));
  return (
    <div className="panel sw-direct" style={{ marginBottom: 18 }}>
      <div className="panel-h">
        <div>
          <h2>En ce moment</h2>
          <div className="small muted">
            Visiteurs actifs sur le site ces 30 dernières minutes, mis à jour toutes les 30 s.
          </div>
        </div>
      </div>
      <div className="panel-b">
        {error && !donnees && <div className="empty">{error}</div>}
        {donnees && (
          <div className="grid g2">
            <div>
              <div className="kpi" style={{ border: 0, padding: 0 }}>
                <span className="l">Visiteurs actifs</span>
                <span className="v" aria-live="polite">
                  {entier(donnees.visiteurs)}
                </span>
              </div>
              <div
                className="sw-cols"
                role="img"
                aria-label={`Visiteurs actifs par minute sur les 30 dernières minutes, maximum ${max}`}
                style={{ height: 56 }}
              >
                {donnees.parMinute.map((n, k) => (
                  <div key={k} className="sw-col" title={`il y a ${29 - k} min : ${n}`}>
                    <div
                      className="sw-col-bar"
                      style={{ height: `${Math.max(2, (n / max) * 100)}%` }}
                    />
                  </div>
                ))}
              </div>
              <div className="small muted">
                De il y a 30 min (à gauche) à maintenant (à droite).
              </div>
            </div>
            <table className="tbl small">
              <thead>
                <tr>
                  <th>Page lue en ce moment</th>
                  <th className="r">Visiteurs</th>
                </tr>
              </thead>
              <tbody>
                {donnees.pages.length === 0 && (
                  <tr>
                    <td colSpan={2} className="muted">
                      Personne sur le site pour l'instant.
                    </td>
                  </tr>
                )}
                {donnees.pages.map((p) => (
                  <tr key={p.titre}>
                    <td>{p.titre || '(sans titre)'}</td>
                    <td className="r num">{entier(p.visiteurs)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {!donnees && !error && <div className="empty">Lecture en direct…</div>}
      </div>
    </div>
  );
}

function Kpi({
  libelle,
  valeur,
  actuel,
  precedent,
  aide,
}: {
  libelle: string;
  valeur: string;
  actuel: number;
  // Null: nothing to compare with.
  precedent: number | null;
  aide: string;
}) {
  return (
    <div className="panel kpi">
      <span className="l">{libelle}</span>
      <span className="v">{valeur}</span>
      {precedent !== null && <Evolution actuel={actuel} precedent={precedent} />}
      <span className="small muted sw-aide">{aide}</span>
    </div>
  );
}

// One bar per month, the last one still running.
function BarresMois({
  mois,
  libelle,
}: {
  mois: { mois: string; valeur: number; detail: string }[];
  libelle: string;
}) {
  const max = Math.max(1, ...mois.map((m) => m.valeur));
  return (
    <div className="panel-b">
      {mois.every((m) => m.valeur === 0) ? (
        <div className="empty">Pas encore de visite enregistrée.</div>
      ) : (
        <div className="sw-cols" role="list" aria-label={libelle}>
          {mois.map((m, k) => {
            const enCours = k === mois.length - 1;
            const titre = `${libelleMois(m.mois)} ${m.mois.slice(0, 4)} : ${m.detail}${enCours ? ' (mois en cours)' : ''}`;
            return (
              <div key={m.mois} className="sw-col" role="listitem" title={titre} aria-label={titre}>
                <span className="sw-col-v num">{entier(m.valeur)}</span>
                <div
                  className={`sw-col-bar${enCours ? ' partiel' : ''}`}
                  // Less the room of the two labels: past it, the tallest bars were all cut level.
                  style={{ height: `calc((100% - 44px) * ${Math.max(0.02, m.valeur / max)})` }}
                />
                <span className="sw-col-l">{libelleMois(m.mois)}</span>
              </div>
            );
          })}
        </div>
      )}
      {mois.some((m) => m.valeur > 0) && (
        <p className="small muted">Le dernier mois, hachuré, est en cours.</p>
      )}
    </div>
  );
}

// The audience counted by Cloudflare: visits, never people.
function Visites({
  r,
  onFrais,
  onModifier,
}: {
  r: RapportVisites;
  onFrais: () => void;
  onModifier: () => void;
}) {
  const { actuel: a, precedent: p } = r;
  return (
    <>
      <div className="sw-entete">
        <div className="small muted">
          {r.hote}, du {jour(r.periode.du)} au {jour(r.periode.au)}
          {p &&
            ` (comparé aux 28 jours précédents, ${jour(r.precedente.du)} – ${jour(r.precedente.au)})`}{' '}
          · Mis à jour à {heure(r.genereLe)}
        </div>
        <div className="sw-actions">
          <button className="btn sm ghost" onClick={onModifier}>
            Modifier la connexion
          </button>
          <button className="btn sm" onClick={onFrais}>
            Actualiser
          </button>
        </div>
      </div>

      <div className="grid g2">
        <Kpi
          libelle="Visites"
          valeur={entier(a.visites)}
          actuel={a.visites}
          precedent={p && p.visites}
          aide="arrivées sur le site, depuis un autre site ou en direct"
        />
        <Kpi
          libelle="Demandes reçues par le formulaire"
          valeur={entier(r.demandes.actuel)}
          actuel={r.demandes.actuel}
          precedent={r.demandes.precedent}
          aide="relevées par l'OS dans votre Inbox"
        />
        <Kpi
          libelle="Visites qui mènent à une demande"
          valeur={`${decimale(taux(r.demandes.actuel, a.visites) * 100, 1)} %`}
          actuel={taux(r.demandes.actuel, a.visites)}
          precedent={p && taux(r.demandes.precedent, p.visites)}
          aide="le rendement du site : demandes ÷ visites"
        />
        <Kpi
          libelle="Pages vues par visite"
          valeur={decimale(taux(a.pagesVues, a.visites))}
          actuel={taux(a.pagesVues, a.visites)}
          precedent={p && taux(p.pagesVues, p.visites)}
          aide={`${entier(a.pagesVues)} pages vues en tout`}
        />
      </div>

      <div className="panel" style={{ marginTop: 18 }}>
        <div className="panel-h">
          <div>
            <h2>Visites par mois</h2>
            <div className="small muted">Six mois au plus, selon ce que Cloudflare garde.</div>
          </div>
        </div>
        <BarresMois
          libelle="Visites par mois"
          mois={r.mois.map((m) => ({
            mois: m.mois,
            valeur: m.visites,
            detail: `${entier(m.visites)} visites`,
          }))}
        />
      </div>

      <div className="grid g2" style={{ marginTop: 18 }}>
        <div className="panel">
          <div className="panel-h">
            <h2>D'où viennent les visites</h2>
          </div>
          <div className="panel-b">
            {r.sources.length === 0 ? (
              <div className="empty">Aucune visite sur la période.</div>
            ) : (
              <table className="tbl small">
                <thead>
                  <tr>
                    <th>Source</th>
                    <th className="r">Visites</th>
                  </tr>
                </thead>
                <tbody>
                  {r.sources.map((s) => (
                    <tr key={s.source}>
                      <td>{s.source || 'Accès direct'}</td>
                      <td className="r num">{entier(s.visites)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        </div>
        <div className="panel">
          <div className="panel-h">
            <h2>Pages les plus lues</h2>
          </div>
          <div className="panel-b">
            {r.pages.length === 0 ? (
              <div className="empty">Aucune page vue sur la période.</div>
            ) : (
              <table className="tbl small">
                <thead>
                  <tr>
                    <th>Page</th>
                    <th className="r">Vues</th>
                  </tr>
                </thead>
                <tbody>
                  {r.pages.map((pg) => (
                    <tr key={pg.chemin}>
                      <td>{pg.chemin === '/' ? 'Accueil' : pg.chemin}</td>
                      <td className="r num">{entier(pg.vues)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        </div>
      </div>

      <p className="small muted" style={{ marginTop: 18 }}>
        Cloudflare compte sans cookie et n'identifie personne : une même personne qui revient compte
        pour deux visites. Un navigateur qui bloque la mesure n'est pas compté.
      </p>
    </>
  );
}

function FormulaireCloudflare({
  slug,
  actuel,
  onRelie,
  onAnnuler,
}: {
  slug: string;
  actuel: EtatSiteWeb['cloudflare'];
  onRelie: () => void;
  onAnnuler: () => void;
}) {
  const [hote, setHote] = useState(actuel?.hote ?? '');
  const [compte, setCompte] = useState(actuel?.compte ?? '');
  const [cle, setCle] = useState('');
  const [envoi, setEnvoi] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const relier = () => {
    setEnvoi(true);
    setError(null);
    // An address copied from the browser comes with its protocol and a trailing slash.
    const adresse = hote
      .trim()
      .toLowerCase()
      .replace(/^https?:\/\//, '')
      .replace(/\/.*$/, '');
    relierCloudflare(slug, { hote: adresse, compte: compte.trim(), cle: cle.trim() }).then(
      onRelie,
      (e: unknown) => {
        setError(e instanceof Error ? e.message : String(e));
        setEnvoi(false);
      },
    );
  };
  return (
    <form
      className="panel"
      onSubmit={(e) => {
        e.preventDefault();
        relier();
      }}
    >
      <div className="panel-h">
        <div>
          <h2>Compter les visites avec Cloudflare</h2>
          <div className="small muted">
            Sans cookie ni compte Google. L'OS lit les chiffres, il ne modifie rien.
          </div>
        </div>
      </div>
      <div className="panel-b stack">
        <label className="field">
          <span>Adresse du site</span>
          <input
            className="input"
            value={hote}
            placeholder="www.exemple.fr"
            required
            onChange={(e) => setHote(e.target.value)}
          />
        </label>
        <label className="field">
          <span>Identifiant du compte Cloudflare</span>
          <input
            className="input"
            value={compte}
            placeholder="32 lettres et chiffres"
            autoComplete="off"
            required
            onChange={(e) => setCompte(e.target.value)}
          />
        </label>
        <label className="field">
          <span>Clé de lecture</span>
          <input
            className="input"
            type="password"
            value={cle}
            autoComplete="off"
            required
            onChange={(e) => setCle(e.target.value)}
          />
        </label>
        <p className="small muted">
          Créez la clé chez Cloudflare avec le seul droit « Account Analytics : Read ». Elle reste
          sur le serveur de l'OS et ne s'affiche plus ensuite.
        </p>
        {error && (
          <div className="alert amber" role="alert">
            <Icon name="info" />
            <div>{error}</div>
          </div>
        )}
        <div className="sw-actions">
          <button className="btn primary" type="submit" disabled={envoi}>
            {envoi ? 'Vérification…' : 'Vérifier et relier'}
          </button>
          <button className="btn ghost" type="button" onClick={onAnnuler}>
            Annuler
          </button>
        </div>
      </div>
    </form>
  );
}

const BoutonCloudflare = ({ onClick }: { onClick: () => void }) => (
  <button className="btn ghost sm" onClick={onClick}>
    Compter sans Google, avec Cloudflare
  </button>
);

function Rapport({
  r,
  slug,
  onFrais,
  onChanger,
}: {
  r: RapportSite;
  slug: string;
  onFrais: () => void;
  onChanger: () => void;
}) {
  const { actuel: a, precedent: p } = r;
  const totalCanaux = r.canaux.reduce((s, c) => s + c.sessions, 0) || 1;
  const maxCanal = Math.max(1, ...r.canaux.map((c) => c.sessions));
  return (
    <>
      <EnCeMoment slug={slug} />
      <div className="sw-entete">
        <div className="small muted">
          Du {jour(r.periode.du)} au {jour(r.periode.au)}, comparé aux 28 jours précédents (
          {jour(r.precedente.du)} – {jour(r.precedente.au)}). Mis à jour à {heure(r.genereLe)}.
        </div>
        <div className="sw-actions">
          <button className="btn sm ghost" onClick={onChanger}>
            Changer de site
          </button>
          <button className="btn sm" onClick={onFrais}>
            Actualiser
          </button>
        </div>
      </div>

      <div className="grid g3">
        <Kpi
          libelle="Visiteurs"
          valeur={entier(a.visiteurs)}
          actuel={a.visiteurs}
          precedent={p.visiteurs}
          aide={`dont ${entier(a.nouveaux)} venus pour la première fois`}
        />
        <Kpi
          libelle="Demandes reçues par le formulaire"
          valeur={entier(r.demandes.actuel)}
          actuel={r.demandes.actuel}
          precedent={r.demandes.precedent}
          aide="relevées par l'OS dans votre Inbox"
        />
        <Kpi
          libelle="Visiteurs qui font une demande"
          valeur={`${(taux(r.demandes.actuel, a.visiteurs) * 100).toLocaleString('fr-FR', { minimumFractionDigits: 1, maximumFractionDigits: 1 })} %`}
          actuel={taux(r.demandes.actuel, a.visiteurs)}
          precedent={taux(r.demandes.precedent, p.visiteurs)}
          aide="le rendement du site : demandes ÷ visiteurs"
        />
        <Kpi
          libelle="Visites engagées"
          valeur={pourcent(a.engagement)}
          actuel={a.engagement}
          precedent={p.engagement}
          aide="visites de plus de 10 s ou de 2 pages et plus"
        />
        <Kpi
          libelle="Durée moyenne d'une visite"
          valeur={duree(a.dureeMoyenne)}
          actuel={a.dureeMoyenne}
          precedent={p.dureeMoyenne}
          aide={`${entier(a.sessions)} visites, ${entier(a.pagesVues)} pages vues`}
        />
        <Kpi
          libelle="Pages vues par visite"
          valeur={(a.sessions ? a.pagesVues / a.sessions : 0).toLocaleString('fr-FR', {
            maximumFractionDigits: 1,
          })}
          actuel={a.sessions ? a.pagesVues / a.sessions : 0}
          precedent={p.sessions ? p.pagesVues / p.sessions : 0}
          aide="plus il est haut, plus le visiteur explore"
        />
      </div>

      <div className="panel" style={{ marginTop: 18 }}>
        <div className="panel-h">
          <div>
            <h2>Visiteurs par mois</h2>
            <div className="small muted">
              Douze mois : la tendance de fond, au-delà des à-coups.
            </div>
          </div>
        </div>
        <BarresMois
          libelle="Visiteurs par mois"
          mois={r.mois.map((m) => ({
            mois: m.mois,
            valeur: m.visiteurs,
            detail: `${entier(m.visiteurs)} visiteurs, ${entier(m.sessions)} visites`,
          }))}
        />
      </div>

      <div className="grid g2" style={{ marginTop: 18 }}>
        <div className="panel">
          <div className="panel-h">
            <div>
              <h2>D'où viennent les visiteurs</h2>
              <div className="small muted">Visites des 28 derniers jours, par canal.</div>
            </div>
          </div>
          <div className="panel-b bars">
            {r.canaux.length === 0 && <div className="empty">Aucune visite sur la période.</div>}
            {r.canaux.map((c) => (
              <div
                key={c.canal}
                className="row"
                title={`${c.canal} : ${entier(c.sessions)} visites, ${pourcent(c.engagement)} engagées`}
              >
                <span>{c.canal}</span>
                <div className="bar" style={{ width: `${(c.sessions / maxCanal) * 100}%` }} />
                <span className="v">{pourcent(c.sessions / totalCanaux)}</span>
              </div>
            ))}
          </div>
        </div>
        <div className="panel">
          <div className="panel-h">
            <div>
              <h2>Sites qui vous envoient du monde</h2>
              <div className="small muted">Moteurs, réseaux, sites partenaires.</div>
            </div>
          </div>
          <div className="panel-b">
            <table className="tbl small">
              <thead>
                <tr>
                  <th>Source</th>
                  <th className="r">Visites</th>
                </tr>
              </thead>
              <tbody>
                {r.sources.map((s) => (
                  <tr key={s.source}>
                    <td>{s.source === '(direct)' ? 'Accès direct' : s.source}</td>
                    <td className="r num">{entier(s.sessions)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      </div>

      <div className="panel" style={{ marginTop: 18 }}>
        <div className="panel-h">
          <div>
            <h2>Pages les plus lues</h2>
            <div className="small muted">
              Ce qui intéresse vos visiteurs : à rapprocher des demandes reçues.
            </div>
          </div>
        </div>
        <div className="panel-b">
          <table className="tbl small">
            <thead>
              <tr>
                <th>Page</th>
                <th className="r">Vues</th>
                <th className="r">Visiteurs</th>
              </tr>
            </thead>
            <tbody>
              {r.pages.map((pg) => (
                <tr key={`${pg.chemin}|${pg.titre}`}>
                  <td>
                    {pg.titre || pg.chemin}
                    <div className="small muted">{pg.chemin}</div>
                  </td>
                  <td className="r num">{entier(pg.vues)}</td>
                  <td className="r num">{entier(pg.visiteurs)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </>
  );
}

function Choix({
  slug,
  onChoisi,
  onConnecter,
  onCloudflare,
}: {
  slug: string;
  onChoisi: () => void;
  onConnecter: () => void;
  onCloudflare: () => void;
}) {
  const [liste, setListe] = useState<ProprieteAnalytics[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    fetchProprietes(slug).then(setListe, (e: unknown) =>
      setError(e instanceof Error ? e.message : String(e)),
    );
  }, [slug]);
  if (error)
    return (
      <div className="stack">
        <div className="alert amber">
          <Icon name="info" />
          <div>{error}</div>
        </div>
        <div>
          <button className="btn sm" onClick={onConnecter}>
            Reconnecter le compte Google
          </button>{' '}
          <BoutonCloudflare onClick={onCloudflare} />
        </div>
      </div>
    );
  if (!liste) return <div className="empty">Lecture des sites accessibles…</div>;
  return (
    <div className="panel">
      <div className="panel-h">
        <h2>Quel est votre site ?</h2>
      </div>
      <div className="panel-b stack">
        {liste.length === 0 ? (
          <p>
            Ce compte Google n'a accès à aucun site dans Google Analytics. Reconnectez-vous avec un
            autre compte, par exemple celui qui a créé le site.
          </p>
        ) : (
          <>
            <p className="small muted">Comptes et sites que ce compte Google peut lire :</p>
            {liste.map((p) => (
              <button
                key={p.id}
                className="btn"
                onClick={() =>
                  void choisirPropriete(slug, p.id, p.nom).then(onChoisi, (e: unknown) =>
                    setError(String(e)),
                  )
                }
              >
                {p.nom}
                {p.compte && <span className="muted small"> ({p.compte})</span>}
              </button>
            ))}
          </>
        )}
        <div>
          <button className="btn ghost sm" onClick={onConnecter}>
            Utiliser un autre compte Google
          </button>{' '}
          <BoutonCloudflare onClick={onCloudflare} />
        </div>
      </div>
    </div>
  );
}

export function SiteWeb({ slug }: { slug: string }) {
  const [etat, setEtat] = useState<EtatSiteWeb | null>(null);
  const [rapport, setRapport] = useState<RapportSite | RapportVisites | null>(null);
  const [changer, setChanger] = useState(false);
  const [formulaire, setFormulaire] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const err = (e: unknown) => setError(e instanceof Error ? e.message : String(e));

  const charger = useCallback(
    (frais = false) => {
      setError(null);
      fetchSiteWeb(slug).then((e) => {
        setEtat(e);
        if (e.cloudflare || (e.connecte && e.propriete))
          fetchRapportSite(slug, frais).then(setRapport, err);
      }, err);
    },
    [slug],
  );
  useEffect(() => charger(), [charger]);

  const connecter = () =>
    connecterAnalytics(slug).then(({ url }) => {
      window.location.href = url;
    }, err);

  if (!etat)
    return (
      <div className="empty" role="status" aria-live="polite">
        {error ?? 'Chargement du site web…'}
      </div>
    );

  if (formulaire) {
    return (
      <FormulaireCloudflare
        slug={slug}
        actuel={etat.cloudflare}
        onAnnuler={() => setFormulaire(false)}
        onRelie={() => {
          setFormulaire(false);
          setChanger(false);
          setRapport(null);
          charger();
        }}
      />
    );
  }
  const ouvrirFormulaire = () => setFormulaire(true);

  if (!etat.cloudflare && !etat.googleClientDisponible) {
    return (
      <div className="alert amber">
        <Icon name="lock" />
        <div>
          Le code secret Google de l'OS n'est pas encore enregistré :{' '}
          <a href={`#/${slug}/parametres`}>Paramètres &gt; Connexions</a>.{' '}
          <BoutonCloudflare onClick={ouvrirFormulaire} />
        </div>
      </div>
    );
  }

  if (!etat.cloudflare && !etat.connecte) {
    return (
      <div className="panel">
        <div className="panel-h">
          <h2>Connecter Google Analytics</h2>
        </div>
        <div className="panel-b stack">
          <p>
            L'OS lit l'audience de votre site dans Google Analytics, en lecture seule : il ne
            modifie rien. Choisissez le compte Google qui a accès aux statistiques du site ; si vous
            ne savez pas lequel, essayez votre compte habituel, l'OS vous dira s'il voit votre site.
          </p>
          <p className="small muted">
            Cette connexion est séparée de votre messagerie : elle ne change rien à Gmail ni à
            l'agenda.
          </p>
          {error && (
            <div className="alert amber">
              <Icon name="info" />
              <div>{error}</div>
            </div>
          )}
          <div>
            <button className="btn primary" onClick={() => void connecter()}>
              Connecter le compte Google Analytics
            </button>{' '}
            <BoutonCloudflare onClick={ouvrirFormulaire} />
          </div>
        </div>
      </div>
    );
  }

  if (!etat.cloudflare && (!etat.propriete || changer)) {
    return (
      <Choix
        slug={slug}
        onConnecter={() => void connecter()}
        onCloudflare={ouvrirFormulaire}
        onChoisi={() => {
          setChanger(false);
          setRapport(null);
          charger();
        }}
      />
    );
  }

  if (error) {
    return (
      <div className="stack">
        <div className="alert amber">
          <Icon name="info" />
          <div>{error}</div>
        </div>
        <div>
          <button className="btn sm" onClick={() => charger(true)}>
            Réessayer
          </button>{' '}
          {etat.cloudflare ? (
            <button className="btn sm ghost" onClick={ouvrirFormulaire}>
              Modifier la connexion
            </button>
          ) : (
            <button className="btn sm ghost" onClick={() => void connecter()}>
              Reconnecter le compte Google
            </button>
          )}
        </div>
      </div>
    );
  }
  if (!rapport) return <div className="empty">Lecture de l'audience…</div>;
  if ('source' in rapport) {
    return <Visites r={rapport} onFrais={() => charger(true)} onModifier={ouvrirFormulaire} />;
  }
  return (
    <Rapport
      r={rapport}
      slug={slug}
      onFrais={() => charger(true)}
      onChanger={() => setChanger(true)}
    />
  );
}
