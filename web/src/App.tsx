import { lazy, Suspense, useCallback, useEffect, useLayoutEffect, useState } from 'react';
import {
  fetchCompteurInbox,
  fetchCompteurRdv,
  fetchCompteurTaches,
  fetchFavoris,
  fetchInstances,
  saveFavoris,
} from './api.js';
import { Icon } from './icons.js';
import {
  allItems,
  reorderFavoris,
  toggleFavori,
  vueCanonique,
  type InstanceSummary,
} from './nav.js';
import { Barre } from './shell/Barre.js';
import { Ambiance } from './shell/Ambiance.js';
import { lireAmbiance } from './shell/ambiances.js';
import { EssentielContext, MODULE_ESSENTIEL } from './shell/essentiel.js';
import { Console } from './shell/Console.js';
import { EngagementIA } from './shell/EngagementIA.js';
import type { KindFiche } from './api.js';
import { Departs } from './pages/cockpit/Departs.js';
import {
  adresseEntree,
  dernierOnglet,
  estOnglet,
  lireBoite,
  lireVue,
  NOUVELLE,
} from './pages/messages/onglets.js';
import { lireVueInbox } from './pages/messages/inbox/regles.js';
import { Marketing } from './pages/marketing/Marketing.js';
import { Contacts } from './pages/Contacts.js';
import { Entreprises } from './pages/Entreprises.js';
import { Pipeline } from './pages/Pipeline.js';
import { ModePresentationContext, estVuePresentation } from './shell/modePresentation.js';
import { Sidebar } from './shell/Sidebar.js';

const Agenda = lazy(() => import('./pages/Agenda.js').then((m) => ({ default: m.Agenda })));
const Atelier = lazy(() => import('./pages/Atelier.js').then((m) => ({ default: m.Atelier })));
const PlanAction = lazy(() =>
  import('./pages/PlanAction.js').then((m) => ({ default: m.PlanAction })),
);
const Bases = lazy(() => import('./pages/Bases.js').then((m) => ({ default: m.Bases })));
const Bientot = lazy(() => import('./pages/Bientot.js').then((m) => ({ default: m.Bientot })));
const Radar = lazy(() =>
  import('./pages/RadarAffaires.js').then((m) => ({ default: m.RadarAffaires })),
);
const SuiviProspection = lazy(() => import('./pages/Radar.js').then((m) => ({ default: m.Radar })));
const Icp = lazy(() => import('./pages/Icp.js').then((m) => ({ default: m.Icp })));
const Recherches = lazy(() =>
  import('./pages/Recherches.js').then((m) => ({ default: m.Recherches })),
);
const Cockpit = lazy(() => import('./pages/Cockpit.js').then((m) => ({ default: m.Cockpit })));
const Cerveau = lazy(() => import('./pages/Cerveau.js').then((m) => ({ default: m.Cerveau })));
const Devis = lazy(() => import('./pages/Devis.js').then((m) => ({ default: m.Devis })));
const Diagnostics = lazy(() =>
  import('./pages/Diagnostics.js').then((m) => ({ default: m.Diagnostics })),
);
const FeuilleDeRouteOS = lazy(() =>
  import('./pages/FeuilleDeRouteOS.js').then((m) => ({ default: m.FeuilleDeRouteOS })),
);
const Fiche = lazy(() => import('./pages/Fiche.js').then((m) => ({ default: m.Fiche })));
const FicheRdv = lazy(() => import('./pages/FicheRdv.js').then((m) => ({ default: m.FicheRdv })));
const Gestion = lazy(() => import('./pages/Gestion.js').then((m) => ({ default: m.Gestion })));
const Messages = lazy(() =>
  import('./pages/messages/Messages.js').then((m) => ({ default: m.Messages })),
);
const VersFil = lazy(() =>
  import('./pages/messages/VersFil.js').then((m) => ({ default: m.VersFil })),
);
const Parametres = lazy(() =>
  import('./pages/Parametres.js').then((m) => ({ default: m.Parametres })),
);
const Portefeuille = lazy(() =>
  import('./pages/Portefeuille.js').then((m) => ({ default: m.Portefeuille })),
);
const DiaporamaProjet = lazy(() =>
  import('./pages/DiaporamaProjet.js').then((m) => ({ default: m.DiaporamaProjet })),
);
const Cours = lazy(() => import('./cours/Cours.js').then((m) => ({ default: m.Cours })));
const CoursListe = lazy(() => import('./cours/Cours.js').then((m) => ({ default: m.CoursListe })));
const Prospection = lazy(() =>
  import('./pages/Prospection.js').then((m) => ({ default: m.Prospection })),
);
const RendezVous = lazy(() =>
  import('./pages/RendezVous.js').then((m) => ({ default: m.RendezVous })),
);
const SiteWeb = lazy(() => import('./pages/SiteWeb.js').then((m) => ({ default: m.SiteWeb })));
const Tableau = lazy(() => import('./pages/Tableau.js').then((m) => ({ default: m.Tableau })));

const DEFAULT_VIEW = 'cockpit';

// Anciens écrans devenus l'onglet d'un autre.
const ONGLETS = new Map([
  ['plan-com', { view: 'publications', id: 'plan' }],
  ['inbox', { view: 'messages', id: 'inbox' }],
  ['validations', { view: 'messages', id: 'inbox' }],
]);

// Same URL scheme as the mockup: #/<instance>/<screen>.
// `#/<slug>/<view>`, or `#/<slug>/fiche/<kind>/<id>` for a detail page.
function readHash(): {
  slug: string | null;
  view: string;
  kind?: string;
  id?: string;
  depuis?: string;
  vue?: string;
  q?: string;
  boite?: string;
} {
  const m = /^#\/([\w-]+)\/([\w-]+)(?:\/([\w-]+)\/([^/?#]+))?/.exec(location.hash);
  if (!m) return { slug: null, view: DEFAULT_VIEW };
  // Messages s'ouvre sur le dernier onglet utilisé. L'adresse le dit, sinon Retour n'y ramènerait pas.
  const onglet =
    m[2] === 'messages' && !m[3]
      ? { view: 'messages', id: dernierOnglet() as string }
      : ONGLETS.get(m[2] ?? '');
  if (m[1] && onglet) {
    history.replaceState(null, '', `#/${m[1]}/${onglet.view}/onglet/${onglet.id}`);
    return { slug: m[1], view: onglet.view, kind: 'onglet', id: onglet.id };
  }
  const view = vueCanonique(m[2] ?? DEFAULT_VIEW);
  if (m[1] && view !== m[2]) history.replaceState(null, '', `#/${m[1]}/${view}`);
  // A calendar event id is not always plain letters and digits: links carry it encoded.
  let id = m[4];
  try {
    if (id) id = decodeURIComponent(id);
  } catch {
    // Left as written.
  }
  const options = new URLSearchParams(location.hash.split('?')[1] ?? '');
  const depuis = options.get('depuis') ?? undefined;
  return {
    slug: m[1] ?? null,
    view,
    kind: m[3],
    id,
    depuis,
    vue: options.get('vue') ?? undefined,
    q: options.get('q') ?? undefined,
    boite: lireBoite(options.get('boite')),
  };
}
const KINDS_FICHE = ['affaire', 'contact', 'entreprise'];
const TITRES_FICHE: Record<string, string> = {
  affaire: 'Affaire',
  contact: 'Contact',
  entreprise: 'Organisation',
  rdv: 'Rendez-vous',
};

export function App() {
  const [instances, setInstances] = useState<InstanceSummary[] | null>(null);
  const [favoris, setFavoris] = useState<string[]>([]);
  // Un outil ouvert (diagnostic, test) donne son nom à l'en-tête à la place de celui de la section.
  const [titreOutil, setTitreOutil] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [route, setRoute] = useState(readHash);
  const [menuOpen, setMenuOpen] = useState(false);
  // Mode présentation : la barre du haut et la console se masquent, la barre latérale reste.
  const [presentation, setPresentation] = useState(false);

  const loadInstances = useCallback(() => {
    fetchInstances().then(setInstances, (e: unknown) => setError(String(e)));
  }, []);

  useEffect(() => {
    loadInstances();
    fetchFavoris().then(setFavoris, () => setFavoris([]));
    const onHash = () => {
      setRoute(readHash());
      setMenuOpen(false);
    };
    window.addEventListener('hashchange', onHash);
    return () => window.removeEventListener('hashchange', onHash);
  }, [loadInstances]);

  // Le mode présentation ne survit pas à un changement d'écran, et Échap en sort.
  useEffect(() => setPresentation(false), [route.view, route.slug]);
  useEffect(() => {
    if (!presentation) return;
    const sortir = (e: KeyboardEvent) => e.key === 'Escape' && setPresentation(false);
    document.addEventListener('keydown', sortir);
    return () => document.removeEventListener('keydown', sortir);
  }, [presentation]);

  const slugCourant = instances
    ? (instances.find((i) => i.slug === route.slug) ?? instances[0])?.slug
    : undefined;
  const [compteurs, setCompteurs] = useState<Record<string, number>>({});
  // Bumped by the Inbox after an action, so the menu counter follows at once.
  const [recharge, setRecharge] = useState(0);
  useEffect(() => {
    if (!slugCourant || route.view === 'portefeuille') return setCompteurs({});
    const charger = () =>
      Promise.all([
        fetchCompteurTaches(slugCourant).catch(() => 0),
        fetchCompteurInbox(slugCourant).catch(() => 0),
        fetchCompteurRdv(slugCourant).catch(() => 0),
      ]).then(([taches, inbox, rdv]) =>
        setCompteurs({ agenda: taches, messages: inbox, 'rendez-vous': rdv }),
      );
    void charger();
    const minuteur = window.setInterval(() => void charger(), 5 * 60_000);
    return () => window.clearInterval(minuteur);
  }, [slugCourant, route.view, recharge]);

  const essentiel = Boolean(
    (instances?.find((i) => i.slug === route.slug) ?? instances?.[0])?.modules.includes(
      MODULE_ESSENTIEL,
    ),
  );
  // Le sélecteur de thème est masqué en mode essentiel : le thème enregistré reste appliqué.
  useLayoutEffect(() => {
    if (essentiel) document.documentElement.dataset.ambiance = lireAmbiance();
  }, [essentiel]);

  // Optimistic: the menu changes at once, then follows what the server kept.
  const updateFavoris = (next: string[]) => {
    setFavoris(next);
    saveFavoris(next).then(setFavoris, () => undefined);
  };

  if (error) return <p className="empty">Impossible de joindre l'OS : {error}</p>;
  if (!instances)
    return (
      <p className="empty" role="status" aria-live="polite">
        Chargement de SIMATIS OS…
      </p>
    );
  if (instances.length === 0) return <p className="empty">Aucune instance.</p>;

  const current = instances.find((i) => i.slug === route.slug) ?? instances[0];
  if (!current) return null;
  const view = route.view;
  const enchainer = view === 'cockpit' && route.kind === 'enchainer' ? route.id : undefined;
  const conversation = view === 'messages' && route.kind === 'mail' ? route.id : undefined;
  const entree = view === 'messages' && route.kind === 'entree' ? route.id : undefined;
  const ongletMessages = conversation
    ? 'mails'
    : !entree && estOnglet(route.id)
      ? route.id
      : 'inbox';
  const title =
    view === 'portefeuille'
      ? 'Portefeuille'
      : view === 'fiche'
        ? (TITRES_FICHE[route.kind ?? ''] ?? 'Fiche')
        : view === 'diaporama'
          ? route.kind === 'support'
            ? 'Support d’ouverture'
            : route.kind === 'deck'
              ? 'Deck'
              : 'Restitution'
          : view === 'cours'
            ? 'Supports'
            : view === 'feuille-de-route-os'
              ? 'Feuille de route de l’OS'
              : view === 'gestion'
                ? 'Gestion'
                : (allItems().find((i) => i.id === view)?.label ?? 'Écran inconnu');

  const page = () => {
    switch (view) {
      case 'entreprises':
        return <Entreprises key={current.slug} slug={current.slug} />;
      case 'contacts':
        return <Contacts key={current.slug} slug={current.slug} />;
      case 'cockpit':
        return (
          <Cockpit
            key={current.slug}
            slug={current.slug}
            nom={current.nom}
            propre={current.type === 'propre'}
            enchainer={enchainer}
            trier={current.type === 'propre' && route.kind === 'trier'}
            semaine={current.type === 'propre' && route.kind === 'semaine' ? route.id : undefined}
          />
        );
      case 'messages':
        if (route.kind === 'fil' && route.id)
          return <VersFil key={route.id} slug={current.slug} cle={route.id} />;
        return (
          <Messages
            key={current.slug}
            slug={current.slug}
            nom={current.nom}
            couleur={current.couleur}
            onglet={ongletMessages}
            aDecider={compteurs.messages ?? 0}
            espaceMails={instances.find((i) => i.type === 'propre')?.slug}
            mailsIci={current.type !== 'prospect'}
            mandats={instances
              .filter((i) => i.type === 'mandat')
              .map((i) => ({ slug: i.slug, nom: i.nom }))}
            mails={{
              vue: lireVue(route.vue),
              q: route.q ?? '',
              conversation,
              boite: route.boite,
            }}
            inbox={{
              vue: lireVueInbox(route.vue),
              entree,
              onChange: () => setRecharge((n) => n + 1),
            }}
          />
        );
      case 'radar':
        return (
          <Radar
            key={`${current.slug}-${route.kind === 'ouvrir' ? route.id : ''}`}
            slug={current.slug}
            ouvrir={route.kind === 'ouvrir' ? route.id : undefined}
          />
        );
      case 'recherches':
        return (
          <Recherches
            key={`${current.slug}-${route.kind === 'ouvrir' ? route.id : ''}`}
            slug={current.slug}
            icp={route.kind === 'ouvrir' ? route.id : undefined}
          />
        );
      case 'icp':
        return <Icp key={current.slug} slug={current.slug} nom={current.nom} />;
      case 'pipeline':
        return (
          <Pipeline
            key={current.slug}
            slug={current.slug}
            devisAutorise={current.modules.includes('devis')}
          />
        );
      case 'agenda':
        // « ouvrir/taches » : toutes les tâches, en tableau ; « visio/<rendez-vous> » : son volet.
        return (
          <Agenda
            key={current.slug}
            slug={current.slug}
            ouvrir={route.kind === 'ouvrir' ? route.id : undefined}
            visio={route.kind === 'visio' ? route.id : undefined}
          />
        );
      case 'rendez-vous':
        // « ouvrir » + identifiant : la ligne du rendez-vous s'ouvre directement.
        return (
          <RendezVous
            key={current.slug}
            slug={current.slug}
            ouvrir={route.kind === 'ouvrir' ? route.id : undefined}
          />
        );
      case 'devis':
        // `#/<slug>/devis/ouvrir/<devis>` ouvre un devis ; `#/<slug>/devis/affaire/<affaire>` prépare
        // (ou rouvre) celui d'une affaire.
        return (
          <Devis
            key={`${current.slug}-${route.kind ?? ''}-${route.id ?? ''}`}
            slug={current.slug}
            ouvrir={route.kind === 'ouvrir' ? route.id : undefined}
            affaire={route.kind === 'affaire' ? route.id : undefined}
          />
        );
      case 'diagnostics':
        return (
          <Diagnostics
            key={`${current.slug}-${route.id ?? ''}`}
            slug={current.slug}
            ouvrirTest={route.kind === 'test' ? route.id : undefined}
            ouvrir={route.kind === 'ouvrir' ? route.id : undefined}
            onTitre={setTitreOutil}
          />
        );
      case 'atelier':
        return (
          <Atelier
            key={`${current.slug}-${route.kind === 'ouvrir' ? route.id : ''}`}
            slug={current.slug}
            ouvrir={route.kind === 'ouvrir' ? route.id : undefined}
            onTitre={setTitreOutil}
          />
        );
      case 'plan-action':
        return (
          <PlanAction
            key={`${current.slug}-${route.kind === 'ouvrir' ? route.id : ''}`}
            slug={current.slug}
            instanceType={current.type}
            ouvrir={route.kind === 'ouvrir' ? route.id : undefined}
            onTitre={setTitreOutil}
          />
        );
      case 'diaporama':
        return route.id &&
          (route.kind === 'support' || route.kind === 'restitution' || route.kind === 'deck') ? (
          <DiaporamaProjet
            key={`${current.slug}-${route.kind}-${route.id}`}
            slug={current.slug}
            genre={route.kind}
            id={route.id}
          />
        ) : (
          <p className="empty">Diaporama introuvable.</p>
        );
      case 'cours':
        return route.kind === 'deck' && route.id ? (
          <Cours key={`${current.slug}-${route.id}`} slug={current.slug} deck={route.id} />
        ) : (
          <CoursListe slug={current.slug} />
        );
      case 'publications':
        return (
          <Marketing
            key={current.slug}
            slug={current.slug}
            marque={current.nom}
            onglet={route.kind === 'onglet' ? route.id : undefined}
          />
        );
      case 'bases':
        return (
          <Bases
            key={`${current.slug}-${route.kind === 'ouvrir' ? route.id : ''}`}
            slug={current.slug}
            ouvrir={route.kind === 'ouvrir' ? route.id : undefined}
          />
        );
      case 'prospection':
        if (route.kind === 'ouvrir' && route.id === 'suivi')
          return <SuiviProspection slug={current.slug} />;
        return (
          <Prospection
            key={`${current.slug}-${route.kind === 'ouvrir' ? route.id : ''}`}
            slug={current.slug}
            ouvrir={route.kind === 'ouvrir' ? route.id : undefined}
          />
        );
      case 'siteweb':
        return <SiteWeb key={current.slug} slug={current.slug} />;
      case 'tableau':
        return <Tableau key={current.slug} slug={current.slug} />;
      case 'cerveau':
        return (
          <Cerveau key={current.slug} slug={current.slug} seulPartage={current.type !== 'propre'} />
        );
      case 'gestion':
        return (
          <Gestion
            key={current.slug}
            slug={current.slug}
            autorise={current.type === 'propre' && current.modules.includes('gestion')}
            mandats={instances
              .filter((i) => i.type === 'mandat')
              .map((i) => ({ slug: i.slug, nom: i.nom }))}
          />
        );
      case 'feuille-de-route-os':
        return (
          <FeuilleDeRouteOS
            key={current.slug}
            slug={current.slug}
            autorise={current.type === 'propre' && current.modules.includes('cerveau')}
            instances={instances}
          />
        );
      case 'parametres':
        return <Parametres key={current.slug} slug={current.slug} onRenamed={loadInstances} />;
      case 'fiche':
        if (route.kind === 'rdv' && route.id)
          return (
            <FicheRdv key={`${current.slug}-rdv-${route.id}`} slug={current.slug} id={route.id} />
          );
        return route.kind && KINDS_FICHE.includes(route.kind) && route.id ? (
          <Fiche
            key={`${current.slug}-${route.kind}-${route.id}`}
            slug={current.slug}
            kind={route.kind as KindFiche}
            id={route.id}
            devisAutorise={current.modules.includes('devis')}
          />
        ) : (
          <Bientot view={view} />
        );
      case 'portefeuille':
        return <Portefeuille instances={instances} onCreated={loadInstances} />;
      default:
        return <Bientot view={view} />;
    }
  };

  return (
    <EssentielContext.Provider value={essentiel}>
      <div className="app" data-view={view}>
        <Sidebar
          instances={instances}
          current={current}
          view={
            view === 'fiche'
              ? ({
                  contact: 'contacts',
                  entreprise: 'entreprises',
                  affaire: route.depuis === 'radar' ? 'radar' : 'pipeline',
                  rdv: 'rendez-vous',
                }[route.kind ?? ''] ?? view)
              : estVuePresentation(view)
                ? 'diagnostics'
                : view
          }
          open={menuOpen}
          favoris={favoris}
          compteurs={compteurs}
          onToggleFavori={(id) => updateFavoris(toggleFavori(favoris, id))}
          onMoveFavori={(id, cible, apres) =>
            updateFavoris(reorderFavoris(favoris, id, cible, apres))
          }
        />
        <ModePresentationContext.Provider
          value={{
            actif: presentation && estVuePresentation(view),
            basculer: () => setPresentation((p) => !p),
          }}
        >
          <main className={presentation && estVuePresentation(view) ? 'main presentation' : 'main'}>
            <div className="top">
              <div>
                <button
                  className="btn ghost menu-btn"
                  aria-label="Menu"
                  onClick={() => setMenuOpen(!menuOpen)}
                >
                  <Icon name="menu" />
                </button>
                <h1>
                  {(view === 'diagnostics' || view === 'atelier' || view === 'plan-action') &&
                  titreOutil
                    ? titreOutil
                    : title}
                </h1>
                {view === 'cockpit' && (
                  <button
                    className="btn carre"
                    aria-label={
                      essentiel
                        ? 'Ajouter une entrée à « À traiter »'
                        : "Ajouter une entrée à l'Inbox"
                    }
                    title="Ajouter une entrée"
                    onClick={() => {
                      location.hash = adresseEntree(current.slug, NOUVELLE);
                    }}
                  >
                    <Icon name="inbox" />
                    <span className="carre-plus" aria-hidden="true">
                      +
                    </span>
                  </button>
                )}
              </div>
              {!essentiel && <EngagementIA />}
              {view !== 'portefeuille' ? (
                <Barre
                  key={current.slug}
                  slug={current.slug}
                  mails={current.type !== 'prospect'}
                  boites={
                    current.type === 'propre' ? instances.filter((i) => i.type === 'mandat') : []
                  }
                  enMessages={view === 'messages'}
                />
              ) : (
                !essentiel && <Ambiance />
              )}
            </div>
            <div className="content">
              <Suspense
                fallback={
                  <div className="empty" role="status" aria-live="polite">
                    Chargement de l’espace…
                  </div>
                }
              >
                {page()}
              </Suspense>
            </div>
            {view !== 'portefeuille' && !essentiel && (
              <Console key={current.slug} slug={current.slug} />
            )}
            {/* La page où l'on enchaîne a la sienne, hors du chemin de ses boutons. */}
            {!enchainer && <Departs />}
          </main>
        </ModePresentationContext.Provider>
      </div>
    </EssentielContext.Provider>
  );
}
