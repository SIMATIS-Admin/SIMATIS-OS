import type React from 'react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  fetchDecksCours,
  fetchTexteCours,
  lancerPassationDiag,
  ouvrirConsoleDiagnostic,
  ouvrirEspaceTesteurVma,
  supprimerSupportCours,
  urlFichierCours,
  type DeckCours,
} from '../api.js';
import { Chrono } from '../shell/Chrono.js';
import { useModePresentation } from '../shell/modePresentation.js';
import { documentImpression, documentSlide, incorporerImages, lireSlideHtml } from './html.js';
import { Editeur } from './Editeur.js';
import { Markdown } from './Markdown.js';
import { SlideHtml } from './SlideHtml.js';
import {
  lireManifest,
  lireModule,
  remplacerVariables,
  type Manifest,
  type Module,
  type TypeSlide,
} from './parseur.js';
import './cours.css';

const LIBELLES: Record<TypeSlide, string> = {
  titre: 'Titre',
  concept: 'Concept',
  demo: 'Démo',
  atelier: 'Atelier',
  recap: 'Récapitulatif',
  piege: 'Piège',
};

// Pour un support en HTML libre, le document de chaque slide est préparé au chargement.
type Charge = {
  manifest: Manifest;
  modules: Module[];
  documents: Map<string, string>;
  // Le support entier, prêt à imprimer en PDF (supports HTML seulement).
  impression: string | null;
};
type Position = { m: number; s: number };
const DUREE_PAR_DEFAUT = 30;

const AIDE: [string, string][] = [
  ['← → espace', 'Slide précédente ou suivante'],
  ['PageUp PageDown', 'Slide précédente ou suivante'],
  ['↑ ↓', 'Module précédent ou suivant'],
  ['1 à 9', 'Aller au module n'],
  ['N', 'Notes du formateur et aperçu de la suivante'],
  ['E', 'Modifier la slide (Ctrl ou ⌘ + S pour enregistrer)'],
  ['F', 'Plein écran'],
  ['B', 'Masquer ou afficher la barre du bas'],
  ['?', 'Cette aide'],
];

// La position se garde dans l'adresse (?m=2&s=3) : recharger la page reprend où on s'était arrêté.
const lirePosition = (): Position => {
  const q = new URLSearchParams(location.hash.split('?')[1] ?? '');
  const n = (v: string | null) => Math.max(0, Number.parseInt(v ?? '', 10) || 0);
  return { m: n(q.get('m')), s: n(q.get('s')) };
};
const imageEnDonnees = async (slug: string, deck: string, chemin: string) => {
  const r = await fetch(urlFichierCours(slug, deck, chemin));
  if (!r.ok) throw new Error('image absente');
  const blob = await r.blob();
  return new Promise<string>((resolve, reject) => {
    const lecteur = new FileReader();
    lecteur.onload = () => resolve(typeof lecteur.result === 'string' ? lecteur.result : '');
    lecteur.onerror = () => reject(new Error('image illisible'));
    lecteur.readAsDataURL(blob);
  });
};
// Le fichier à modifier : la slide en HTML libre, le module en markdown.
const enHtmlFichier = (manifest: Manifest, slideHtml: string | null | undefined, m: number) =>
  manifest.format === 'html' ? slideHtml : manifest.modules[m];
const lireClient = () => new URLSearchParams(location.hash.split('?')[1] ?? '').get('client');

export function Cours({ slug, deck }: { slug: string; deck: string }) {
  const [etat, setEtat] = useState<
    { statut: 'chargement' } | { statut: 'erreur'; message: string } | ({ statut: 'pret' } & Charge)
  >({ statut: 'chargement' });
  const [pos, setPos] = useState<Position>(lirePosition);
  const [notes, setNotes] = useState(false);
  const [aide, setAide] = useState(false);
  // La barre du bas peut se masquer : sa place reste sous l'écran, elle y revient au survol.
  const [barreMasquee, setBarreMasquee] = useState(false);
  const [edition, setEdition] = useState(false);
  // Relire le support après un enregistrement, sans quitter la slide.
  const [rechargement, setRechargement] = useState(0);
  const racine = useRef<HTMLDivElement>(null);
  // Plein écran = mode présentation de l'OS : barre du haut et console masquées, colonne de gauche
  // conservée (Échap en sort).
  const { actif, basculer } = useModePresentation();

  useEffect(() => {
    let annule = false;
    (async () => {
      const manifest = lireManifest(JSON.parse(await fetchTexteCours(slug, deck, 'manifest.json')));
      const client = lireClient();
      let profil: Record<string, string> = {};
      if (client) {
        try {
          profil = JSON.parse(
            await fetchTexteCours(slug, deck, `clients/${client}.json`),
          ) as Record<string, string>;
        } catch {
          // Profil absent : les valeurs génériques du manifest s'appliquent.
        }
      }
      if (manifest.format === 'html') {
        const css = manifest.css ? await fetchTexteCours(slug, deck, manifest.css) : '';
        const documents = new Map<string, string>();
        const rendus = new Map<string, string>();
        const modules: Module[] = await Promise.all(
          manifest.parties.map(async (partie) => {
            const slides = await Promise.all(
              partie.slides.map(async (f) => {
                const source = await fetchTexteCours(slug, deck, f);
                const slide = lireSlideHtml(
                  remplacerVariables(source, profil, manifest.generique),
                  f,
                );
                if (!slide?.html) return null;
                const html = await incorporerImages(slide.html, (c) =>
                  imageEnDonnees(slug, deck, c),
                );
                rendus.set(f, html);
                documents.set(f, documentSlide(html, css, manifest.polices));
                return { ...slide, html: f };
              }),
            );
            return {
              titre: partie.titre,
              duree: partie.duree,
              objectif: '',
              slides: slides.filter((x): x is NonNullable<typeof x> => x !== null),
            };
          }),
        );
        const pages = manifest.parties
          .flatMap((p) => p.slides)
          .flatMap((f) => (rendus.has(f) ? [rendus.get(f)!] : []));
        return {
          manifest,
          modules,
          documents,
          impression: documentImpression(pages, css, manifest.polices),
        };
      }
      const sources = await Promise.all(
        manifest.modules.map((f) => fetchTexteCours(slug, deck, f)),
      );
      const modules = sources.map((src) =>
        lireModule(remplacerVariables(src, profil, manifest.generique)),
      );
      return { manifest, modules, documents: new Map<string, string>(), impression: null };
    })().then(
      (c) => !annule && setEtat({ statut: 'pret', ...c }),
      (e: unknown) =>
        !annule &&
        setEtat({
          statut: 'erreur',
          message: e instanceof Error ? e.message : 'Support indisponible',
        }),
    );
    return () => {
      annule = true;
    };
  }, [slug, deck, rechargement]);

  const modules = etat.statut === 'pret' ? etat.modules : [];
  const m = Math.min(pos.m, Math.max(0, modules.length - 1));
  const slides = modules[m]?.slides ?? [];
  const s = Math.min(pos.s, Math.max(0, slides.length - 1));

  const aller = useCallback((suivant: Position) => {
    setPos(suivant);
    const base = location.hash.split('?')[0]!;
    const q = new URLSearchParams(location.hash.split('?')[1] ?? '');
    q.set('m', String(suivant.m));
    q.set('s', String(suivant.s));
    history.replaceState(null, '', `${base}?${q.toString()}`);
  }, []);
  const suivante = useCallback(() => {
    if (s < slides.length - 1) aller({ m, s: s + 1 });
    else if (m < modules.length - 1) aller({ m: m + 1, s: 0 });
  }, [aller, m, s, slides.length, modules.length]);
  const precedente = useCallback(() => {
    if (s > 0) aller({ m, s: s - 1 });
    else if (m > 0) aller({ m: m - 1, s: Math.max(0, (modules[m - 1]?.slides.length ?? 1) - 1) });
  }, [aller, m, s, modules]);

  useEffect(() => {
    if (etat.statut !== 'pret') return;
    const touche = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      const cible = e.target instanceof HTMLElement ? e.target : null;
      if (cible?.closest('input, textarea, select, [contenteditable="true"]')) return;
      if (e.key === 'ArrowRight' || e.key === ' ' || e.key === 'PageDown') suivante();
      else if (e.key === 'ArrowLeft' || e.key === 'PageUp') precedente();
      else if (e.key === 'ArrowDown' && m < modules.length - 1) aller({ m: m + 1, s: 0 });
      else if (e.key === 'ArrowUp' && m > 0) aller({ m: m - 1, s: 0 });
      else if (/^[1-9]$/.test(e.key) && Number(e.key) <= modules.length)
        aller({ m: Number(e.key) - 1, s: 0 });
      else if (e.key === 'n' || e.key === 'N') setNotes((v) => !v);
      else if (e.key === '?') setAide((v) => !v);
      else if (e.key === 'e' || e.key === 'E') setEdition((v) => !v);
      else if (e.key === 'f' || e.key === 'F') basculer();
      else if (e.key === 'b' || e.key === 'B') setBarreMasquee((v) => !v);
      else if (e.key === 'Escape') setAide(false);
      else return;
      e.preventDefault();
    };
    document.addEventListener('keydown', touche);
    return () => document.removeEventListener('keydown', touche);
  }, [etat.statut, suivante, precedente, aller, m, modules.length, basculer]);

  // Une fois présenté, le support quitte l'OS : le deck publié (ou son PDF) reste l'archive.
  const terminer = async () => {
    if (
      !window.confirm(
        'Supprimer ce support de l’OS ? Le deck d’origine (claude.ai) ou son PDF reste votre archive.',
      )
    )
      return;
    try {
      await supprimerSupportCours(slug, deck);
      window.location.hash = `#/${slug}/cours`;
    } catch (e) {
      setEtat({
        statut: 'erreur',
        message: e instanceof Error ? e.message : 'Suppression impossible',
      });
    }
  };

  // Module d'essai du Test VMA : l'onglet s'ouvre pendant le clic (après une attente, le navigateur
  // le bloquerait), puis reçoit le lien de l'espace testeur.
  const ouvrirTesteur = async () => {
    const onglet = window.open('', '_blank');
    try {
      const { lien } = await ouvrirEspaceTesteurVma(slug);
      if (onglet) onglet.location.href = lien;
      else window.location.href = lien;
    } catch (e) {
      onglet?.close();
      window.alert(e instanceof Error ? e.message : 'Espace testeur indisponible');
    }
  };

  // Console du diagnostic : même principe que le module d'essai du Test VMA.
  const ouvrirConsole = async () => {
    const onglet = window.open('', '_blank');
    try {
      const { lien } = await ouvrirConsoleDiagnostic(slug);
      if (onglet) onglet.location.href = lien;
      else window.location.href = lien;
    } catch (e) {
      onglet?.close();
      window.alert(e instanceof Error ? e.message : 'Console du diagnostic indisponible');
    }
  };

  // Support d'ouverture d'un projet : le diagnostic de ce projet, ouvert sur le site.
  const lancerDiagnosticProjet = async (projet: string) => {
    const onglet = window.open('', '_blank');
    try {
      const { lien } = await lancerPassationDiag(slug, projet);
      if (onglet) onglet.location.href = lien;
      else window.location.href = lien;
    } catch (e) {
      onglet?.close();
      window.alert(e instanceof Error ? e.message : 'Diagnostic indisponible');
    }
  };

  // Archive : le support entier, une slide par page, dans la boîte d'impression du navigateur
  // (« Enregistrer au format PDF »). Le cadre n'exécute aucun script.
  const imprimer = (document_: string) => {
    const cadre = document.createElement('iframe');
    cadre.setAttribute('sandbox', 'allow-same-origin allow-modals');
    cadre.setAttribute('aria-hidden', 'true');
    cadre.style.cssText = 'position:fixed;left:-9999px;top:0;width:1920px;height:1080px;border:0';
    cadre.srcdoc = document_;
    cadre.onload = () => {
      const fenetre = cadre.contentWindow;
      void (fenetre?.document.fonts?.ready ?? Promise.resolve()).then(() => {
        setTimeout(() => {
          fenetre?.focus();
          fenetre?.print();
          setTimeout(() => cadre.remove(), 60_000);
        }, 300);
      });
    };
    document.body.appendChild(cadre);
  };

  const resoudre = useMemo(() => (src: string) => urlFichierCours(slug, deck, src), [slug, deck]);

  if (etat.statut === 'chargement')
    return (
      <p className="empty" role="status">
        Chargement du support…
      </p>
    );
  if (etat.statut === 'erreur')
    return (
      <div className="empty" role="alert">
        <p>{etat.message}</p>
        <a className="btn sm" href={`#/${slug}/cours`}>
          ← Tous les supports
        </a>
      </div>
    );

  const module = modules[m];
  const slide = slides[s];
  if (!module || !slide) return <p className="empty">Ce support n’a pas encore de slides.</p>;
  const prochaine = slides[s + 1] ?? modules[m + 1]?.slides[0];

  const documents = etat.documents;
  // Toutes les slides du support, parties comprises : les voisines se chargent d'avance.
  const ordre = modules.flatMap((mod) => mod.slides.map((sl) => sl.html ?? ''));
  const fichierEdite = enHtmlFichier(etat.manifest, slide.html, m);
  const enHtml = etat.manifest.format === 'html';
  // Durée prévue du support : la somme des durées de ses parties, 30 minutes faute de mieux
  // (réglable sur le chrono).
  const dureeTotale = modules.reduce((t, mod) => t + (mod.duree ?? 0), 0) || DUREE_PAR_DEFAUT;
  // Slide HTML sans volet ouvert : le cadre épouse la slide 16:9, le fond de l'OS se voit autour.
  const ajuste = enHtml && Boolean(slide.html) && !notes && !(edition && fichierEdite);
  const lancer =
    etat.manifest.diagnosticProjet && m === modules.length - 1 && s === slides.length - 1 ? (
      <button
        className={`btn go cours-lancer${enHtml && slide.html ? ' sur-slide' : ''}`}
        type="button"
        aria-label="Lancer le diagnostic"
        title="Lancer le diagnostic"
        onClick={() => void lancerDiagnosticProjet(etat.manifest.diagnosticProjet!)}
      >
        ▶
      </button>
    ) : null;
  return (
    <div
      className={`cours${ajuste ? ' ajuste' : ''}${barreMasquee ? ' barre-masquee' : ''}`}
      ref={racine}
      role="region"
      aria-label={etat.manifest.titre}
      style={
        {
          ...(etat.manifest.couleur ? { '--marque': etat.manifest.couleur } : {}),
          ...(etat.manifest.accent ? { '--accent': etat.manifest.accent } : {}),
        } as React.CSSProperties
      }
    >
      <div className="cours-cadre">
        <div className="cours-scene">
          <Chrono cle={`cours:${slug}:${deck}`} dureeMin={dureeTotale} actif={actif} />
          {!(enHtml && slide.html) && lancer}
          {enHtml && slide.html ? (
            <article
              className="cours-slide cours-slide-html"
              aria-label={`Slide ${s + 1} sur ${slides.length}`}
            >
              <SlideHtml
                cle={slide.html}
                ordre={ordre}
                documentDe={(f) => documents.get(f) ?? ''}
                titre={slide.titre}
                superposition={lancer}
              />
            </article>
          ) : (
            <article
              key={`${m}-${s}`}
              className={`cours-slide type-${slide.type}`}
              aria-label={`Slide ${s + 1} sur ${slides.length}`}
            >
              <header className="cours-bandeau">
                {etat.manifest.logo && (
                  <img
                    className="cours-logo"
                    src={resoudre(etat.manifest.logo)}
                    alt={etat.manifest.titre}
                  />
                )}
                <span className="cours-type">{LIBELLES[slide.type]}</span>
                <span className="cours-module">
                  {module.titre || `Module ${m + 1}`}
                  {module.duree ? ` · ${module.duree} min` : ''}
                </span>
              </header>
              <h2>{slide.titre}</h2>
              <div className={`cours-colonnes n${slide.colonnes.length}`}>
                {slide.colonnes.map((c, k) => (
                  <div key={k} className="cours-colonne">
                    <Markdown source={c} resoudre={resoudre} />
                  </div>
                ))}
              </div>
              {slide.livrable && (
                <p className="cours-livrable">
                  <b>Livrable</b> {slide.livrable}
                </p>
              )}
            </article>
          )}
          {notes && (
            <aside className="cours-notes" aria-label="Notes du formateur">
              <b>Notes du formateur</b>
              <p>{slide.notes || 'Pas de note pour cette slide.'}</p>
              {prochaine && (
                <p className="cours-suivante">
                  <b>Suivante</b> {prochaine.titre}
                </p>
              )}
            </aside>
          )}
          {edition && fichierEdite && (
            <Editeur
              slug={slug}
              deck={deck}
              fichier={fichierEdite}
              onEnregistre={() => setRechargement((n) => n + 1)}
              onFermer={() => setEdition(false)}
            />
          )}
          {aide && (
            <div className="cours-aide" role="dialog" aria-label="Raccourcis">
              <b>Raccourcis</b>
              <dl>
                {AIDE.map(([touche, texte]) => (
                  <div key={touche}>
                    <dt>{touche}</dt>
                    <dd>{texte}</dd>
                  </div>
                ))}
              </dl>
            </div>
          )}
        </div>
      </div>
      <nav className="cours-commande" aria-label="Navigation du support">
        <a
          className="cours-outil texte cours-retour"
          href={`#/${slug}/cours`}
          title="Tous les supports"
        >
          <Icone nom="retour" />
          <span>Supports</span>
        </a>
        <span className="cours-sep" aria-hidden="true" />
        <div className="cours-modules" role="group" aria-label="Modules">
          {modules.map((mod, k) => (
            <button
              key={k}
              type="button"
              className={k === m ? 'on' : ''}
              aria-current={k === m ? 'step' : undefined}
              title={mod.titre || `Module ${k + 1}`}
              onClick={() => aller({ m: k, s: 0 })}
            >
              <span className="cours-module-num">{k + 1}</span>
              {mod.titre && <span className="cours-module-nom">{mod.titre}</span>}
            </button>
          ))}
        </div>
        <div className="cours-pas" role="group" aria-label="Slides">
          <button
            className="cours-outil"
            type="button"
            aria-label="Slide précédente"
            title="Slide précédente (←)"
            disabled={m === 0 && s === 0}
            onClick={precedente}
          >
            <Icone nom="precedente" />
          </button>
          <span className="cours-compteur">
            {s + 1} / {slides.length}
          </span>
          <button
            className="cours-outil"
            type="button"
            aria-label="Slide suivante"
            title="Slide suivante (→)"
            disabled={m === modules.length - 1 && s === slides.length - 1}
            onClick={suivante}
          >
            <Icone nom="suivante" />
          </button>
        </div>
        <span className="cours-sep" aria-hidden="true" />
        <div className="cours-outils" role="group" aria-label="Outils">
          {etat.manifest.action === 'testeur-vma' && (
            <button
              className="cours-outil texte"
              type="button"
              onClick={() => void ouvrirTesteur()}
            >
              Module d’essai
            </button>
          )}
          {etat.manifest.action === 'console-diagnostic' && (
            <button
              className="cours-outil texte"
              type="button"
              onClick={() => void ouvrirConsole()}
            >
              Console du diagnostic
            </button>
          )}
          <button
            className="cours-outil"
            type="button"
            aria-label="Notes"
            title="Notes du formateur (N)"
            aria-pressed={notes}
            onClick={() => setNotes((v) => !v)}
          >
            <Icone nom="notes" />
          </button>
          <button
            className="cours-outil"
            type="button"
            aria-label="Modifier"
            title="Modifier la slide (E)"
            aria-pressed={edition}
            onClick={() => setEdition((v) => !v)}
          >
            <Icone nom="modifier" />
          </button>
          {etat.impression && (
            <button
              className="cours-outil"
              type="button"
              aria-label="Imprimer en PDF"
              title="Imprimer en PDF"
              onClick={() => imprimer(etat.impression!)}
            >
              <Icone nom="imprimer" />
            </button>
          )}
          {!etat.manifest.permanent && (
            <button
              className="cours-outil"
              type="button"
              aria-label="Terminer et supprimer"
              title="Terminer et supprimer le support"
              onClick={() => void terminer()}
            >
              <Icone nom="supprimer" />
            </button>
          )}
          <button
            className="cours-outil"
            type="button"
            aria-label="Plein écran"
            title="Plein écran (F)"
            aria-pressed={actif}
            onClick={basculer}
          >
            <Icone nom={actif ? 'reduire' : 'plein-ecran'} />
          </button>
          <button
            className="cours-outil"
            type="button"
            aria-label="Masquer la barre"
            title="Masquer la barre (B) : elle revient au survol"
            aria-pressed={barreMasquee}
            onClick={() => setBarreMasquee((v) => !v)}
          >
            <Icone nom="barre" />
          </button>
        </div>
      </nav>
    </div>
  );
}

// Icônes de la barre du bas (trait, 24 × 24).
const TRACES = {
  retour: 'M15 6l-6 6 6 6',
  precedente: 'M15 6l-6 6 6 6',
  suivante: 'M9 6l6 6-6 6',
  notes: 'M6 3.5h12v17H6zM9 8.5h6M9 12h6M9 15.5h3.5',
  modifier: 'M4.5 19.5h4l10-10-4-4-10 10zM13 7l4 4',
  imprimer:
    'M7 9V4h10v5M7 17H5.5A1.5 1.5 0 0 1 4 15.5v-5A1.5 1.5 0 0 1 5.5 9h13a1.5 1.5 0 0 1 1.5 1.5v5a1.5 1.5 0 0 1-1.5 1.5H17M7 14h10v6H7z',
  supprimer: 'M5 7h14M10 7V4.5h4V7M7 7l1 13h8l1-13M10.5 11v5M13.5 11v5',
  'plein-ecran': 'M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5',
  reduire: 'M9 4v5H4M15 4v5h5M9 20v-5H4M15 20v-5h5',
  barre: 'M3.5 5h17v14h-17zM3.5 15h17M7 17h2M11 17h2',
} as const;

function Icone({ nom }: { nom: keyof typeof TRACES }) {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true">
      <path d={TRACES[nom]} />
    </svg>
  );
}

// Liste des supports du dossier configuré : les présentations permanentes d'abord, puis les supports
// de rendez-vous (supprimés après la présentation). Une ligne par support ; un clic ouvre le lecteur.
const pluriel = (n: number, mot: string) => `${n} ${mot}${n > 1 ? 's' : ''}`;
const details = (d: DeckCours) =>
  [
    typeof d.slides === 'number' ? pluriel(d.slides, 'slide') : null,
    typeof d.duree === 'number' ? `${d.duree} min` : null,
  ].filter((detail): detail is string => detail !== null);

function CoursLigneIcone({ deck }: { deck: DeckCours }) {
  const identite = `${deck.id} ${deck.titre}`.toLocaleLowerCase('fr');
  const type = !deck.permanent
    ? 'document'
    : identite.includes('vma')
      ? 'chrono'
      : identite.includes('simatis')
        ? 'equipe'
        : 'presentation';

  return (
    <span className="cours-ligne-icone" aria-hidden="true">
      <svg viewBox="0 0 24 24" fill="none">
        {type === 'document' && (
          <>
            <path d="M7 3.5h7l4 4V20.5H7z" />
            <path d="M14 3.5v4h4M9.5 12h5M9.5 15.5h5" />
          </>
        )}
        {type === 'chrono' && (
          <>
            <circle cx="12" cy="13" r="7.5" />
            <path d="M12 8.5V13l2.8 1.8M9.5 2.8h5M12 2.8v2.7" />
          </>
        )}
        {type === 'equipe' && (
          <>
            <circle cx="12" cy="8" r="2.7" />
            <circle cx="5.6" cy="10.2" r="2.1" />
            <circle cx="18.4" cy="10.2" r="2.1" />
            <path d="M7.8 19v-2.2a4.2 4.2 0 0 1 8.4 0V19M2.5 18v-1.5a3.1 3.1 0 0 1 3.1-3.1c.8 0 1.5.3 2.1.8M21.5 18v-1.5a3.1 3.1 0 0 0-3.1-3.1c-.8 0-1.5.3-2.1.8" />
          </>
        )}
        {type === 'presentation' && (
          <>
            <path d="M4 4.5h16v10H4zM12 14.5v6M8.5 20.5 12 17l3.5 3.5M3 3h18" />
          </>
        )}
      </svg>
    </span>
  );
}

function CoursLigneFleche() {
  return (
    <span className="cours-ligne-fleche" aria-hidden="true">
      <svg viewBox="0 0 24 24" fill="none">
        <path d="M5 12h13M14 7l5 5-5 5" />
      </svg>
    </span>
  );
}

export function CoursListe({ slug }: { slug: string }) {
  const [decks, setDecks] = useState<DeckCours[] | null>(null);
  const [erreur, setErreur] = useState<string | null>(null);
  useEffect(() => {
    fetchDecksCours(slug).then(setDecks, (e: unknown) =>
      setErreur(e instanceof Error ? e.message : 'Supports indisponibles'),
    );
  }, [slug]);
  if (erreur)
    return (
      <p className="empty" role="alert">
        {erreur}
      </p>
    );
  if (!decks) return <p className="empty">Chargement…</p>;
  if (decks.length === 0) return <p className="empty">Aucun support dans le dossier configuré.</p>;
  const groupes: [string, DeckCours[]][] = [
    ['Présentations', decks.filter((d) => d.permanent)],
    ['Supports de rendez-vous', decks.filter((d) => !d.permanent)],
  ];
  return (
    <div className="cours-liste">
      {groupes
        .filter(([, liste]) => liste.length > 0)
        .map(([titre, liste]) => (
          <section
            key={titre}
            className={`cours-groupe ${liste[0]?.permanent ? 'permanent' : 'rendez-vous'}`}
            aria-label={titre}
          >
            <h2 aria-label={titre}>
              {titre}
              <span className="cours-groupe-compte" aria-hidden="true">
                {liste.length}
              </span>
            </h2>
            <ul>
              {liste.map((d) => (
                <li key={d.id}>
                  <a
                    className="cours-ligne"
                    href={`#/${slug}/cours/deck/${encodeURIComponent(d.id)}`}
                  >
                    <CoursLigneIcone deck={d} />
                    <span className="cours-ligne-texte">
                      <b>{d.titre}</b>
                      {d.permanent && d.soustitre && <span>{d.soustitre}</span>}
                    </span>
                    <span className="cours-ligne-details">
                      {details(d).map((detail) => (
                        <span key={detail}>{detail}</span>
                      ))}
                    </span>
                    <CoursLigneFleche />
                  </a>
                </li>
              ))}
            </ul>
          </section>
        ))}
    </div>
  );
}
