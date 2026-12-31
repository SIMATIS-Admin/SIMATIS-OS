import { useEffect, useState, type FormEvent, type ReactNode } from 'react';
import {
  creerProjetDiag,
  cadrerRapportDiag,
  demandeRapportDiag,
  demandeRestitutionDiag,
  enregistrerCapitalisationDiag,
  proposerCapitalisationDiag,
  rendezVousCapitalisationDiag,
  type RdvCapitalisation,
  exporterRestitutionDiag,
  fetchDecksCours,
  importerDeckRestitutionDiag,
  importerPdfDeckDiag,
  purgerPresentationRestitutionDiag,
  urlPptxRestitutionDiag,
  viderConversationDiag,
  lancerPassationDiag,
  importerRapportDiag,
  annulerRegleDiag,
  capitaliserAnalyseDiag,
  capitaliserRapportDiag,
  capitaliserDeckDiag,
  capitaliserSupportDiag,
  preparerRevueDiag,
  preRemplirPreparationDiag,
  adapterQuestionsDiag,
  exporterRevueDiag,
  preparerDossierRapportDiag,
  journalReglesDiag,
  majReglagesDiagnostic,
  marquerDeckFinalDiag,
  marquerRapportFinal,
  reglagesDiagnostic,
  demandeSupportDiag,
  envoyerMessageDiag,
  fetchProjetsDiag,
  majProjetDiag,
  urlLogoDiag,
  urlRapportDiag,
  type ChatEtape,
  type Dimensions,
  type Proposition,
  type EntreeReglesDiag,
  type ProjetDiag,
  type ProjetDiagPatch,
} from '../api.js';
import { Icon } from '../icons.js';
import { ChampDictee, DicteeProvider } from '../dictee/ChampDictee.js';
import { etapeEnCours, etatsEtapes } from './etapes.js';
import { ChoixFiche } from './liens/ChoixFiche.js';

// Libellés des activités et des modèles : les valeurs sont celles que le serveur accepte.
export const ACTIVITES = [
  ['usinage', 'Usinage et chaudronnerie'],
  ['services', 'Conseil et services aux PME'],
  ['batiment', 'Artisanat et bâtiment'],
  ['autre', 'Autre activité'],
] as const;
export const ETAPES = [
  'Préparer la présentation',
  'Entretien et résultat de l’outil',
  'Revue des préconisations',
  'Rapport',
  'Restitution et capitalisation',
];
const MODELES = [
  ['haiku', 'Haiku 5.5'],
  ['sonnet', 'Sonnet 5.5'],
  ['opus', 'Opus 5.5'],
  ['fable', 'Fable 5.1'],
] as const;
const EFFORTS = [
  ['faible', 'Faible'],
  ['moyen', 'Moyen'],
  ['eleve', 'Élevé'],
  ['max', 'Max'],
] as const;
// Préparation, entretien et restitution en Sonnet effort moyen ; revue et rapport en Opus
// effort max. Le lien vide
// est requis par le serveur : sans lui, changer le modèle d'une étape neuve était refusé.
const CHAT_DEFAUT: Record<number, ChatEtape> = {
  1: { modele: 'sonnet', effort: 'moyen', lien: '' },
  2: { modele: 'sonnet', effort: 'moyen', lien: '' },
  3: { modele: 'opus', effort: 'max', lien: '' },
  4: { modele: 'opus', effort: 'max', lien: '' },
  5: { modele: 'sonnet', effort: 'moyen', lien: '' },
};
// Aux étapes 4 et 5, le chat sert à donner ses modifications avant de lancer une production.
const CHAT_TITRE: Record<number, string> = {
  4: 'Modifications du rapport',
  5: 'Proposition de collaboration',
};
const CHAT_AIDE: Record<number, string> = {
  4: 'Plusieurs messages possibles avant de produire la nouvelle version du rapport',
  5: 'Plusieurs messages possibles avant de produire le deck de restitution',
};
const CHAT_VIDE: Record<number, string> = {
  4: 'Donnez ici les modifications à intégrer au rapport. Claude les note et vous répond, sans produire le rapport : la production se lance avec le bouton, avec le modèle et l’effort choisis ci-dessous.',
  5: 'Donnez ici vos tarifs et votre mode de fonctionnement pour la dernière diapositive. Claude les note, sans créer le deck : la production se lance avec le bouton « Produire le deck de restitution ».',
};
const DIMENSIONS: [keyof Dimensions, string][] = [
  ['outils', 'Outils et méthode'],
  ['strategie', 'Stratégie, régularité, endurance'],
  ['polyvalence', 'Polyvalence'],
];
const SEUIL = 6;
// Places du chat : moitié-moitié quand la conversation est l'outil de l'étape (1 et 5), sous le
// rapport à l'étape 4 ; pas de chat aux étapes 2 et 3.
const MISE_EN_PAGE: Record<number, string> = { 1: 'moitie', 4: 'empile', 5: 'moitie' };
const STATUTS_SUPPORT: Record<ProjetDiag['supportStatut'], string> = {
  aucun: 'Pas encore préparé',
  preparation: 'Claude prépare le deck…',
  pret: 'Deck prêt, à corriger si besoin',
  final: 'Support final archivé',
};

const messageErreur = (e: unknown) => (e instanceof Error ? e.message : String(e));
const libelle = (liste: readonly (readonly [string, string])[], v: string) =>
  liste.find(([k]) => k === v)?.[1] ?? v;

export function Diagnostic({ slug }: { slug: string }) {
  const [projets, setProjets] = useState<ProjetDiag[] | null>(null);
  const [ouvert, setOuvert] = useState<string | null>(null);
  const [erreur, setErreur] = useState<string | null>(null);

  useEffect(() => {
    fetchProjetsDiag(slug)
      .then(setProjets)
      .catch((e) => setErreur(messageErreur(e)));
  }, [slug]);

  const remplacer = (maj: ProjetDiag) =>
    setProjets((liste) => liste?.map((p) => (p.id === maj.id ? maj : p)) ?? null);
  const projet = projets?.find((p) => p.id === ouvert) ?? null;

  if (!projets) {
    return erreur ? (
      <div className="alert amber">{erreur}</div>
    ) : (
      <div className="panel empty">Chargement…</div>
    );
  }
  // Une action refusée s'affiche au-dessus de la page, sans la remplacer.
  const alerte = erreur && (
    <div className="alert amber diag-alerte" role="alert">
      <span>{erreur}</span>
      <button className="btn carre" onClick={() => setErreur(null)} title="Fermer">
        <Icon name="x" />
        <span className="sr-only">Fermer</span>
      </button>
    </div>
  );
  if (projet) {
    return (
      <div className="stack">
        {alerte}
        <ProjetVue
          key={projet.id}
          slug={slug}
          projet={projet}
          onChange={remplacer}
          onRetour={() => setOuvert(null)}
          onErreur={setErreur}
        />
      </div>
    );
  }
  return (
    <div className="stack">
      {alerte}
      <ListeProjets
        slug={slug}
        projets={projets}
        onOuvrir={setOuvert}
        onCree={(p) => {
          setProjets((liste) => [p, ...(liste ?? [])]);
          setOuvert(p.id);
        }}
        onErreur={setErreur}
      />
    </div>
  );
}

function ListeProjets({
  slug,
  projets,
  onOuvrir,
  onCree,
  onErreur,
}: {
  slug: string;
  projets: ProjetDiag[];
  onOuvrir: (id: string) => void;
  onCree: (p: ProjetDiag) => void;
  onErreur: (m: string) => void;
}) {
  const [creation, setCreation] = useState(false);
  const [nom, setNom] = useState('');
  const [activite, setActivite] = useState<string>(ACTIVITES[0][0]);
  const [entrepriseId, setEntrepriseId] = useState<string | null>(null);
  const [contactId, setContactId] = useState<string | null>(null);
  const [manque, setManque] = useState<string | null>(null);

  const creer = async (e: FormEvent) => {
    e.preventDefault();
    if (!nom.trim()) return setManque('Donnez un nom à l’entreprise.');
    try {
      onCree(
        await creerProjetDiag(
          slug,
          nom,
          activite,
          entrepriseId ?? undefined,
          contactId ?? undefined,
        ),
      );
    } catch (err) {
      onErreur(messageErreur(err));
    }
  };

  return (
    <div className="stack">
      <div className="panel">
        <div className="panel-h">
          <div>
            <h2>Diagnostic d’endurance commerciale</h2>
            <div className="small muted">
              Un projet par entreprise. Vous pouvez le quitter : il reprend à la même étape.
            </div>
          </div>
          {!creation && (
            <button
              className="btn go carre"
              onClick={() => setCreation(true)}
              title="Nouveau projet"
            >
              <Icon name="plus" />
              <span className="sr-only">Nouveau projet</span>
            </button>
          )}
        </div>
        {creation && (
          <form
            className="panel-b stack"
            onSubmit={(e) => void creer(e)}
            aria-label="Nouveau projet"
          >
            <label className="field">
              <span>Nom de l’entreprise</span>
              <input value={nom} onChange={(e) => setNom(e.target.value)} autoFocus />
            </label>
            <ChoixFiche
              slug={slug}
              kind="entreprise"
              label="Organisation"
              id={entrepriseId}
              onChange={(id, n) => {
                setEntrepriseId(id);
                if (n && !nom.trim()) setNom(n);
              }}
            />
            <ChoixFiche
              slug={slug}
              kind="contact"
              label="Contact"
              id={contactId}
              entrepriseId={entrepriseId}
              onChange={setContactId}
            />
            <label className="field">
              <span>Activité</span>
              <select value={activite} onChange={(e) => setActivite(e.target.value)}>
                {ACTIVITES.map(([id, nomActivite]) => (
                  <option key={id} value={id}>
                    {nomActivite}
                  </option>
                ))}
              </select>
            </label>
            {manque && <div className="alert amber">{manque}</div>}
            <div className="decision">
              <button className="btn go carre" type="submit" title="Créer et préparer">
                <Icon name="check" />
                <span className="sr-only">Créer et préparer</span>
              </button>
              <button
                className="btn carre"
                type="button"
                onClick={() => setCreation(false)}
                title="Annuler"
              >
                <Icon name="x" />
                <span className="sr-only">Annuler</span>
              </button>
            </div>
          </form>
        )}
      </div>
      {projets.length === 0 ? (
        <div className="panel empty">
          Aucun projet. Créez-en un pour préparer le premier entretien.
        </div>
      ) : (
        <div className="diag-projets">
          {projets.map((p) => (
            <button key={p.id} className="panel diag-projet" onClick={() => onOuvrir(p.id)}>
              <div className="row1">
                <b>{p.nom}</b>
                <span className="badge">
                  Étape {p.etapeMax} · {ETAPES[p.etapeMax - 1]}
                </span>
              </div>
              <small>
                {libelle(ACTIVITES, p.activite)}, modifié le{' '}
                {new Date(p.updatedAt).toLocaleDateString('fr-FR')}
              </small>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

// Écran d'un projet : réutilisé par la section Diagnostics (une ligne ouverte mène ici).
export function ProjetVue({
  slug,
  projet,
  onChange,
  onRetour,
  onErreur,
}: {
  slug: string;
  projet: ProjetDiag;
  onChange: (p: ProjetDiag) => void;
  onRetour: () => void;
  onErreur: (m: string) => void;
}) {
  const [chatE4, setChatE4] = useState<'ouvert' | 'reduit' | 'ferme'>('reduit');
  // Pendant que Claude répond, le projet est relu toutes les cinq secondes.
  useEffect(() => {
    if (
      projet.statutChat === 'repos' &&
      projet.supportStatut !== 'preparation' &&
      projet.rapportLienStatut !== 'en_cours' &&
      projet.restitutionStatut !== 'en_cours'
    )
      return;
    const minuteur = setInterval(() => {
      fetchProjetsDiag(slug)
        .then((liste) => {
          const maj = liste.find((p) => p.id === projet.id);
          if (maj) onChange(maj);
        })
        .catch(() => undefined);
    }, 5000);
    return () => clearInterval(minuteur);
  }, [
    slug,
    projet.id,
    projet.statutChat,
    projet.supportStatut,
    projet.rapportLienStatut,
    projet.restitutionStatut,
    onChange,
  ]);

  const etats = etatsEtapes(projet);
  const encours = etapeEnCours(etats);
  const etatAffiche = etats[projet.etape - 1];

  const sauver = async (patch: ProjetDiagPatch) => {
    try {
      onChange(await majProjetDiag(slug, projet.id, patch));
    } catch (err) {
      onErreur(messageErreur(err));
    }
  };

  return (
    <div className="stack">
      <div className="panel diag-tete">
        <div className="panel-h">
          <div>
            <h2>{projet.nom}</h2>
            <div className="small muted">{libelle(ACTIVITES, projet.activite)}</div>
          </div>
          <button className="btn carre" onClick={onRetour} title="Tous les projets">
            <Icon name="left" />
            <span className="sr-only">← Tous les projets</span>
          </button>
        </div>
        <div className="panel-b">
          <ol className="diag-etapes" aria-label="Étapes du diagnostic">
            {ETAPES.map((titre, i) => (
              <li key={titre}>
                <button
                  className={`diag-etape ${projet.etape === i + 1 ? 'on' : ''} ${etats[i]?.ok ? 'fait' : ''} ${encours === i + 1 ? 'encours' : ''}`}
                  aria-current={projet.etape === i + 1 ? 'step' : undefined}
                  onClick={() => void sauver({ etape: i + 1 })}
                >
                  <span className="diag-num">{i + 1}</span>
                  {titre}
                  {etats[i]?.ok && (
                    <span className="diag-ok" aria-hidden="true">
                      ✓
                    </span>
                  )}
                  {encours === i + 1 && <span className="diag-tag">En cours</span>}
                </button>
              </li>
            ))}
          </ol>
          <p className="small muted" style={{ margin: 0 }}>
            {encours
              ? `Étape en cours : ${encours}, ${ETAPES[encours - 1]}.`
              : 'Toutes les étapes sont OK.'}
          </p>
        </div>
      </div>
      <div className={`diag-layout ${MISE_EN_PAGE[projet.etape] ?? ''}`}>
        <div className="diag-main">
          {etatAffiche && (
            <p className={`diag-statut ${etatAffiche.ok ? 'ok' : 'attente'}`} role="status">
              Étape {projet.etape} : {etatAffiche.ok ? 'OK' : 'à faire'} · {etatAffiche.libelle}
            </p>
          )}
          {projet.etape === 1 && (
            <Preparation
              slug={slug}
              projet={projet}
              onSauver={sauver}
              onChange={onChange}
              onErreur={onErreur}
            />
          )}
          {projet.etape === 1 && (
            <Support
              slug={slug}
              projet={projet}
              onSauver={sauver}
              onChange={onChange}
              onErreur={onErreur}
            />
          )}
          {projet.etape === 2 && (
            <Resultat
              slug={slug}
              projet={projet}
              onSauver={sauver}
              onChange={onChange}
              onErreur={onErreur}
            />
          )}
          {projet.etape === 3 && (
            <Revue
              slug={slug}
              projet={projet}
              onSauver={sauver}
              onChange={onChange}
              onErreur={onErreur}
            />
          )}
          {projet.etape === 4 && (
            <Rapport
              slug={slug}
              projet={projet}
              onChange={onChange}
              onErreur={onErreur}
              onOuvrirChat={() => setChatE4('ouvert')}
            />
          )}
          {projet.etape === 5 && (
            <RestitutionDeck
              slug={slug}
              projet={projet}
              onSauver={sauver}
              onChange={onChange}
              onErreur={onErreur}
            />
          )}
          {projet.etape === 5 && (
            <CapitalisationRestitution
              slug={slug}
              projet={projet}
              onChange={onChange}
              onErreur={onErreur}
            />
          )}
          {projet.etape === 5 && <Restitution projet={projet} onSauver={sauver} />}
          <Pied projet={projet} onSauver={sauver} />
        </div>
        {projet.etape !== 2 && projet.etape !== 3 && projet.etape !== 4 && (
          <Assistant slug={slug} projet={projet} onChange={onChange} onErreur={onErreur} />
        )}
      </div>
      {/* Étape 4 : le chat est une fenêtre devant la page, qu'on réduit, ferme et rouvre. */}
      {projet.etape === 4 && (
        <>
          {chatE4 === 'ferme' && (
            <button className="btn go diag-flottant-ouvrir" onClick={() => setChatE4('ouvert')}>
              Ouvrir Claude
            </button>
          )}
          <div className={`diag-flottant ${chatE4}`}>
            <Assistant
              slug={slug}
              projet={projet}
              onChange={onChange}
              onErreur={onErreur}
              controles={
                <>
                  <button
                    className="btn"
                    aria-label={
                      chatE4 === 'reduit'
                        ? 'Agrandir la fenêtre Claude'
                        : 'Réduire la fenêtre Claude'
                    }
                    onClick={() => setChatE4(chatE4 === 'reduit' ? 'ouvert' : 'reduit')}
                  >
                    {chatE4 === 'reduit' ? '▢' : '−'}
                  </button>
                  <button
                    className="btn"
                    aria-label="Fermer la fenêtre Claude"
                    onClick={() => setChatE4('ferme')}
                  >
                    ×
                  </button>
                </>
              }
            />
          </div>
        </>
      )}
    </div>
  );
}

type Sauver = (patch: ProjetDiagPatch) => Promise<void>;

function Preparation({
  slug,
  projet,
  onSauver,
  onChange,
  onErreur,
}: {
  slug: string;
  projet: ProjetDiag;
  onSauver: Sauver;
  onChange: (p: ProjetDiag) => void;
  onErreur: (m: string) => void;
}) {
  const [nom, setNom] = useState(projet.nom);
  const [contexte, setContexte] = useState(projet.contexte);
  useEffect(() => setNom(projet.nom), [projet.nom]);
  useEffect(() => setContexte(projet.contexte), [projet.contexte]);
  // Un champ du formulaire de l'étape 1 déjà rempli est remplacé : le pilote le confirme d'abord.
  const dejaRempli = [projet.contexte, projet.ditParDirigeant, projet.hypotheses].some(
    (t) => t.trim() !== '',
  );
  const enCours = projet.demande === 'etape1_preparer' && projet.statutChat !== 'repos';
  const occupe = projet.statutChat !== 'repos' || projet.supportStatut === 'preparation';
  const preRemplir = async () => {
    if (
      dejaRempli &&
      !window.confirm(
        'Le contexte, ce que le dirigeant a dit et les hypothèses seront remplacés par la proposition de Claude. Continuer ?',
      )
    )
      return;
    try {
      onChange(await preRemplirPreparationDiag(slug, projet.id));
    } catch (err) {
      onErreur(messageErreur(err));
    }
  };
  return (
    <div className="panel">
      <div className="panel-h">
        <div className="diag-titre-baguette">
          <h2>Contexte de l’entreprise</h2>
          <button
            className="btn carre"
            type="button"
            title="Claude remplit le contexte, ce que le dirigeant a dit et les hypothèses, à partir de l’OS (rendez-vous, comptes rendus, Test de VMA) et du site de l’entreprise"
            disabled={occupe || projet.supportStatut === 'final'}
            onClick={() => void preRemplir()}
          >
            <Icon name="wand" />
            <span className="sr-only">Baguette magique</span>
          </button>
        </div>
        <span className="small muted">Enregistré à la sortie de chaque champ</span>
      </div>
      {enCours && (
        <div className="alert" role="status">
          Claude lit l’OS et le site de l’entreprise pour remplir l’étape 1. Comptez quelques
          minutes : les champs se remplissent à la fin, et son résumé arrivera dans l’assistant.
        </div>
      )}
      <div className="panel-b stack">
        <label className="field">
          <span>Nom de l’entreprise</span>
          <input
            value={nom}
            onChange={(e) => setNom(e.target.value)}
            onBlur={() => nom.trim() && nom !== projet.nom && void onSauver({ nom: nom.trim() })}
          />
        </label>
        <ChoixFiche
          slug={slug}
          kind="entreprise"
          label="Organisation"
          id={projet.entrepriseId ?? null}
          onChange={(id) => void onSauver({ entrepriseId: id })}
        />
        <ChoixFiche
          slug={slug}
          kind="contact"
          label="Contact"
          id={projet.contactId ?? null}
          entrepriseId={projet.entrepriseId}
          onChange={(id) => void onSauver({ contactId: id })}
        />
        <ChoixFiche
          slug={slug}
          kind="affaire"
          label="Affaire"
          id={projet.opportuniteId ?? null}
          onChange={(id) => void onSauver({ opportuniteId: id })}
        />
        <label className="field">
          <span>Activité</span>
          <select
            value={projet.activite}
            onChange={(e) => void onSauver({ activite: e.target.value })}
          >
            {ACTIVITES.map(([id, label]) => (
              <option key={id} value={id}>
                {label}
              </option>
            ))}
          </select>
        </label>
        <label className="field">
          <span>Contexte de l’entreprise</span>
          <textarea
            rows={5}
            value={contexte}
            placeholder="Activité, clients, marché, ce que vous savez de l’entreprise"
            onChange={(e) => setContexte(e.target.value)}
            onBlur={() => contexte !== projet.contexte && void onSauver({ contexte })}
          />
        </label>
      </div>
    </div>
  );
}

const lireBase64 = (fichier: File) =>
  new Promise<string>((resolve, reject) => {
    const lecteur = new FileReader();
    lecteur.onload = () =>
      resolve(typeof lecteur.result === 'string' ? (lecteur.result.split(',')[1] ?? '') : '');
    lecteur.onerror = () => reject(new Error('Logo illisible'));
    lecteur.readAsDataURL(fichier);
  });

// Support d'ouverture : formulaire lu par Claude, puis le deck du projet sur claude.ai.
const NOMS_FICHES_REGLES = {
  rapport: 'règles du rapport',
  communes: 'règles communes',
  support: 'règles du support',
  analyse: 'règles d’analyse',
  restitution: 'règles du deck de restitution',
} as const;

function Support({
  slug,
  projet,
  onSauver,
  onChange,
  onErreur,
}: {
  slug: string;
  projet: ProjetDiag;
  onSauver: Sauver;
  onChange: (p: ProjetDiag) => void;
  onErreur: (m: string) => void;
}) {
  const [date, setDate] = useState(projet.dateDiagnostic ?? '');
  const [dit, setDit] = useState(projet.ditParDirigeant);
  const [hypotheses, setHypotheses] = useState(projet.hypotheses);
  useEffect(() => setDate(projet.dateDiagnostic ?? ''), [projet.dateDiagnostic]);
  useEffect(() => setDit(projet.ditParDirigeant), [projet.ditParDirigeant]);
  useEffect(() => setHypotheses(projet.hypotheses), [projet.hypotheses]);

  const statut = projet.supportStatut;
  const occupe = projet.statutChat !== 'repos' || statut === 'preparation';
  // Réglage d'instance : actif par défaut, tant que le pilote ne l'a pas coupé.
  const [relireSupports, setRelireSupports] = useState(true);
  useEffect(() => {
    void Promise.resolve(reglagesDiagnostic(slug))
      .then((r) => r && setRelireSupports(r.relireSupports))
      .catch(() => undefined);
  }, [slug]);
  const changerRelire = async (valeur: boolean) => {
    try {
      setRelireSupports(
        (await majReglagesDiagnostic(slug, { relireSupports: valeur })).relireSupports,
      );
    } catch (err) {
      onErreur(messageErreur(err));
    }
  };
  const capitaliser = async () => {
    try {
      onChange(await capitaliserSupportDiag(slug, projet.id));
    } catch (err) {
      onErreur(messageErreur(err));
    }
  };
  // Le deck d'introduction envoyé au lecteur apparaît dans l'espace Supports une fois récupéré.
  const [introDansLeLecteur, setIntroDansLeLecteur] = useState(false);
  useEffect(() => {
    void Promise.resolve(fetchDecksCours(slug))
      .then((decks) => setIntroDansLeLecteur(decks.some((d) => d.id === projet.supportIntroId)))
      .catch(() => setIntroDansLeLecteur(false));
  }, [slug, projet.supportIntroId, projet.statutChat, projet.demande]);
  const demander = async (action: 'preparer' | 'final' | 'rouvrir' | 'envoyer') => {
    try {
      onChange(await demandeSupportDiag(slug, projet.id, action));
    } catch (err) {
      onErreur(messageErreur(err));
    }
  };
  const deposerLogo = async (fichier: File | undefined) => {
    if (!fichier) return;
    if (fichier.size > 500_000) return onErreur('Logo trop lourd (500 Ko au plus).');
    try {
      await onSauver({ logo: { nom: fichier.name, base64: await lireBase64(fichier) } });
    } catch (err) {
      onErreur(messageErreur(err));
    }
  };

  return (
    <div className="panel">
      <div className="panel-h">
        <h2>Support d’ouverture</h2>
        <span className="small muted">{STATUTS_SUPPORT[statut]}</span>
      </div>
      <div className="panel-b stack">
        <label className="field">
          <span>Date du diagnostic</span>
          <input
            type="date"
            value={date}
            disabled={statut === 'final'}
            onChange={(e) => setDate(e.target.value)}
            onBlur={() =>
              date !== (projet.dateDiagnostic ?? '') &&
              void onSauver({ dateDiagnostic: date || null })
            }
          />
        </label>
        <label className="field">
          <span>Ce que le dirigeant vous a dit</span>
          <textarea
            rows={4}
            value={dit}
            disabled={statut === 'final'}
            placeholder="Ses mots : ambition, enjeu, ce qui bloque. Repris dans « Ce que vous nous avez indiqué »."
            onChange={(e) => setDit(e.target.value)}
            onBlur={() => dit !== projet.ditParDirigeant && void onSauver({ ditParDirigeant: dit })}
          />
        </label>
        <label className="field">
          <span>Vos hypothèses, à confirmer en entretien</span>
          <textarea
            rows={3}
            value={hypotheses}
            disabled={statut === 'final'}
            placeholder="Votre lecture, jamais confirmée par le dirigeant"
            onChange={(e) => setHypotheses(e.target.value)}
            onBlur={() => hypotheses !== projet.hypotheses && void onSauver({ hypotheses })}
          />
        </label>
        <div className="field">
          <span>Logo de l’entreprise (PNG, JPEG ou WebP, 500 Ko au plus)</span>
          {projet.aLogo && (
            <div className="diag-logo">
              <img
                src={`${urlLogoDiag(slug, projet.id)}?v=${encodeURIComponent(projet.updatedAt)}`}
                alt={`Logo de ${projet.nom}`}
              />
              {statut !== 'final' && (
                <button
                  className="btn carre"
                  onClick={() => void onSauver({ logo: null })}
                  title="Retirer le logo"
                >
                  <Icon name="trash" />
                  <span className="sr-only">Retirer le logo</span>
                </button>
              )}
            </div>
          )}
          {statut !== 'final' && (
            <input
              type="file"
              accept="image/png,image/jpeg,image/webp"
              aria-label="Déposer le logo"
              onChange={(e) => void deposerLogo(e.target.files?.[0])}
            />
          )}
        </div>

        {statut === 'preparation' && (
          <div className="alert">
            Claude prépare le support : recherche du marché, copie du modèle, adaptation. Comptez
            quelques minutes. Sa réponse arrivera dans l’assistant.
          </div>
        )}
        <div className="diag-groupes">
          <div className="diag-groupe">
            <span className="diag-groupe-titre">Deck sur claude.ai</span>
            <div className="diag-groupe-boutons">
              {projet.supportLien && (
                <a
                  className="btn carre"
                  href={projet.supportLien}
                  target="_blank"
                  rel="noreferrer"
                  title="Ouvrir le deck"
                >
                  <Icon name="external" />
                  <span className="sr-only">Ouvrir le deck ↗</span>
                </a>
              )}
              {(statut === 'aucun' || statut === 'pret') && (
                <button
                  className="btn go carre"
                  disabled={occupe}
                  onClick={() => void demander('preparer')}

                  title={statut === 'aucun' ? 'Préparer le support' : 'Mettre à jour le deck'}
                >
                  <Icon name="file" />
                  <span className="sr-only">
                    {statut === 'aucun' ? 'Préparer le support' : 'Mettre à jour le deck'}
                  </span>
                </button>
              )}
              {statut === 'pret' && (
                <button
                  className="btn carre"
                  disabled={occupe}
                  onClick={() => void demander('final')}
                  title="Support final"
                >
                  <Icon name="flag" />
                  <span className="sr-only">Support final</span>
                </button>
              )}
              {statut === 'final' && (
                <button
                  className="btn carre"
                  disabled={occupe}
                  onClick={() => void demander('rouvrir')}
                  title="Modifier le support"
                >
                  <Icon name="edit" />
                  <span className="sr-only">Modifier le support</span>
                </button>
              )}
            </div>
          </div>
          {(!!projet.supportLien || !!projet.supportTexte?.length || introDansLeLecteur) && (
            <div className="diag-groupe">
              <span className="diag-groupe-titre">Lecteur de l’OS</span>
              <div className="diag-groupe-boutons">
                {!!projet.supportLien && statut !== 'preparation' && (
                  <button
                    className="btn carre"
                    disabled={occupe}
                    title={
                      introDansLeLecteur
                        ? 'Remplacer dans le lecteur : recharge le deck de claude.ai tel qu’il est maintenant et remplace la version déjà dans le lecteur'
                        : 'Envoyer au lecteur de l’OS'
                    }
                    onClick={() => void demander('envoyer')}
                  >
                    <Icon name="send" />
                    <span className="sr-only">
                      {introDansLeLecteur
                        ? 'Remplacer dans le lecteur'
                        : 'Envoyer au lecteur de l’OS'}
                    </span>
                  </button>
                )}
                {introDansLeLecteur && (
                  <a
                    className="btn go carre"
                    href={`#/${slug}/cours/deck/${projet.supportIntroId}`}
                    title="Présenter dans le lecteur"
                  >
                    <Icon name="screen" />
                    <span className="sr-only">Présenter dans le lecteur</span>
                  </a>
                )}
                {!!projet.supportTexte?.length && (
                  <a
                    className="btn carre"
                    href={`#/${slug}/diaporama/support/${projet.id}`}
                    title="Présenter dans l’OS"
                  >
                    <Icon name="panel" />
                    <span className="sr-only">Présenter dans l’OS</span>
                  </a>
                )}
              </div>
            </div>
          )}
          {statut === 'final' && (
            <div className="diag-groupe">
              <span className="diag-groupe-titre">Diagnostic</span>
              <div className="diag-groupe-boutons">
                <button
                  className="btn go carre"
                  onClick={() => void lancerDiagnostic(slug, projet.id, onErreur)}

                  title="Lancer le diagnostic"
                >
                  <Icon name="play" />
                  <span className="sr-only">Lancer le diagnostic</span>
                </button>
                <button
                  className="btn carre"
                  disabled={occupe}
                  onClick={() => void capitaliser()}
                  title="Capitaliser ce support"
                >
                  <Icon name="brain" />
                  <span className="sr-only">Capitaliser ce support</span>
                </button>
              </div>
            </div>
          )}
        </div>
        <label className="small">
          <input
            type="checkbox"
            checked={relireSupports}
            onChange={(e) => void changerRelire(e.target.checked)}
          />{' '}
          Relire les deux derniers supports finaux avant de préparer
        </label>
        {statut === 'pret' && (
          <div className="small muted">
            Corrigez le deck directement sur claude.ai, ou demandez à Claude dans l’assistant.
            Cliquez « Support final » une fois l’entretien passé : Claude relit le deck et
            l’archive.
          </div>
        )}
        {statut === 'final' && (
          <div className="small muted">
            Archivé le{' '}
            {projet.supportFinalLe
              ? new Date(projet.supportFinalLe).toLocaleDateString('fr-FR')
              : '—'}
            .
          </div>
        )}
      </div>
    </div>
  );
}

// L'onglet s'ouvre tout de suite (sinon le navigateur bloque la fenêtre) puis reçoit le lien du site.
async function lancerDiagnostic(slug: string, id: string, onErreur: (m: string) => void) {
  const fenetre = window.open('', '_blank');
  try {
    const { lien } = await lancerPassationDiag(slug, id);
    if (fenetre) fenetre.location.href = lien;
    else window.location.href = lien;
  } catch (err) {
    fenetre?.close();
    onErreur(messageErreur(err));
  }
}

const dureeLisible = (ms: number) => {
  const min = Math.round(ms / 60000);
  return min >= 60
    ? `${Math.floor(min / 60)} h ${String(min % 60).padStart(2, '0')}`
    : `${min} min`;
};

// Questions de la passation : celles de base, ou remodelées pour ce client (envoyées au site au prochain
// « Lancer le diagnostic », tant que la passation n'est pas terminée).
function QuestionsAdaptees({
  slug,
  projet,
  onSauver,
  onChange,
  onErreur,
}: {
  slug: string;
  projet: ProjetDiag;
  onSauver: Sauver;
  onChange: (p: ProjetDiag) => void;
  onErreur: (m: string) => void;
}) {
  const n = Object.keys(projet.questionsAdaptees ?? {}).length;
  const enCours = projet.demande === 'questions_adapter' && projet.statutChat !== 'repos';
  const occupe = projet.statutChat !== 'repos' || !!projet.passation;
  const adapter = async () => {
    if (
      n > 0 &&
      !window.confirm(
        'Claude va refaire les questions adaptées : elles remplaceront les actuelles. Continuer ?',
      )
    )
      return;
    try {
      onChange(await adapterQuestionsDiag(slug, projet.id));
    } catch (err) {
      onErreur(messageErreur(err));
    }
  };
  const retirer = () => {
    if (
      window.confirm(
        'Revenir aux questions de base ? Les questions adaptées à ce client seront retirées.',
      )
    )
      void onSauver({ questionsAdaptees: null });
  };
  return (
    <div className="stack">
      <div
        className="small"
        style={{ display: 'flex', gap: 12, alignItems: 'center', flexWrap: 'wrap' }}
      >
        <span>{n === 0 ? <>Questions de base</> : <b>{n} questions adaptées</b>}</span>
        <button
          className="btn carre"
          type="button"
          title="Claude remodèle les questions du diagnostic avec les mots du client, à partir de l’étape 1 : même notion, même calcul"
          disabled={occupe}
          onClick={() => void adapter()}
        >
          <Icon name="wand" />
          <span className="sr-only">Baguette magique</span>
        </button>
        {n > 0 && (
          <button
            className="btn carre"
            type="button"
            disabled={occupe}
            onClick={retirer}
            title="Revenir aux questions de base"
          >
            <Icon name="undo" />
            <span className="sr-only">Revenir aux questions de base</span>
          </button>
        )}
      </div>
      {enCours && (
        <div className="alert" role="status">
          Claude remodèle les questions à partir de l’étape 1. Comptez quelques minutes : son résumé
          arrivera dans l’assistant.
        </div>
      )}
    </div>
  );
}

function Resultat({
  slug,
  projet,
  onSauver,
  onChange,
  onErreur,
}: {
  slug: string;
  projet: ProjetDiag;
  onSauver: Sauver;
  onChange: (p: ProjetDiag) => void;
  onErreur: (m: string) => void;
}) {
  const [date, setDate] = useState(projet.dateDiagnostic ?? '');
  const [message, setMessage] = useState<string | null>(null);
  useEffect(() => setDate(projet.dateDiagnostic ?? ''), [projet.dateDiagnostic]);

  // Enregistrer vaut « l'entretien est fait et ses résultats sont calculés » : le statut passe à
  // « Rapport à rédiger » (sauf s'il est déjà « Restitué »), les notes viennent du PDF.
  const enregistrer = async () => {
    setMessage(null);
    await onSauver({
      statutDiagnostic: projet.statutDiagnostic ?? 'Rapport à rédiger',
      dateDiagnostic: date || null,
    });
    setMessage('Résultat enregistré. Vous pouvez passer à la revue des préconisations.');
  };

  return (
    <div className="panel">
      <div className="panel-h">
        <h2>Résultat de l’outil externe</h2>
        {projet.profil && <span className="badge green">Profil : {projet.profil}</span>}
      </div>
      <div className="panel-b stack">
        <div className="diag-actions">
          <button
            className="btn go carre"
            onClick={() => void lancerDiagnostic(slug, projet.id, onErreur)}

            title="Lancer le diagnostic"
          >
            <Icon name="play" />
            <span className="sr-only">Lancer le diagnostic</span>
          </button>
        </div>
        <QuestionsAdaptees
          slug={slug}
          projet={projet}
          onSauver={onSauver}
          onChange={onChange}
          onErreur={onErreur}
        />
        {projet.passation && (
          <p className="small muted" style={{ margin: 0 }}>
            Passation reçue du site le{' '}
            {new Date(projet.passation.recueLe).toLocaleDateString('fr-FR')} ·{' '}
            {dureeLisible(projet.passation.tempsMs)} ·{' '}
            {Object.keys(projet.passation.commentaires).length} commentaire(s).
          </p>
        )}
        {projet.dims ? (
          <div className="diag-notes" aria-label="Notes calculées">
            {DIMENSIONS.map(([id, label]) => (
              <div key={id} className={`diag-note ${projet.dims![id] >= SEUIL ? 'haute' : ''}`}>
                <span className="small muted">{label}</span>
                <b>{projet.dims![id].toFixed(1)} / 10</b>
              </div>
            ))}
          </div>
        ) : (
          <p className="small muted" style={{ margin: 0 }}>
            Les notes et le profil arrivent avec la passation du site : rien à saisir à la main.
          </p>
        )}
        <label className="field diag-date">
          <span>Date de l’entretien</span>
          <input type="date" value={date} onChange={(e) => setDate(e.target.value)} />
        </label>
        {message && <div className="ok-note">{message}</div>}
        <div className="diag-actions">
          <button
            className="btn go carre"
            disabled={!projet.dims}
            onClick={() => void enregistrer()}
            title="Enregistrer le résultat"
          >
            <Icon name="check" />
            <span className="sr-only">Enregistrer le résultat</span>
          </button>
        </div>
      </div>
    </div>
  );
}

function Revue({
  slug,
  projet,
  onSauver,
  onChange,
  onErreur,
}: {
  slug: string;
  projet: ProjetDiag;
  onSauver: Sauver;
  onChange: (p: ProjetDiag) => void;
  onErreur: (m: string) => void;
}) {
  const preparer = async () => {
    try {
      onChange(await preparerRevueDiag(slug, projet.id));
    } catch (err) {
      onErreur(messageErreur(err));
    }
  };
  const exporter = async () => {
    try {
      onChange(await exporterRevueDiag(slug, projet.id));
    } catch (err) {
      onErreur(messageErreur(err));
    }
  };
  const exportEnCours = projet.revueExportStatut === 'en_cours';
  const capitaliser = async () => {
    try {
      onChange(await capitaliserAnalyseDiag(slug, projet.id));
    } catch (err) {
      onErreur(messageErreur(err));
    }
  };
  if (!projet.dims) {
    return (
      <div className="panel empty">
        Pas encore de résultat. Saisissez-le à l’étape 2 pour analyser le diagnostic.
      </div>
    );
  }
  return (
    <div className="stack">
      <div className="panel">
        <div className="panel-h">
          <h2>Profil : {projet.profil}</h2>
          <span className="badge">{projet.statutDiagnostic ?? 'Statut à préciser'}</span>
        </div>
        <div className="panel-b stack">
          {DIMENSIONS.map(([id, label]) => {
            const note = projet.dims?.[id] ?? 0;
            return (
              <div key={id} className="row" style={{ gap: 12 }}>
                <span style={{ minWidth: 220 }}>{label}</span>
                <div
                  className="diag-barre"
                  style={{
                    width: `${note * 10}%`,
                    background: note >= SEUIL ? 'var(--teal)' : 'var(--ink-3)',
                  }}
                />
                <span className="mono">{note.toFixed(1)}</span>
              </div>
            );
          })}
        </div>
      </div>
      {projet.revue?.statut !== 'validée' && (
        <div className="panel">
          <div className="panel-b stack">
            <div className="row">
              <button
                className="btn go carre"
                disabled={projet.statutChat !== 'repos'}
                onClick={() => void preparer()}

                title="Préparer la revue avec Claude"
              >
                <Icon name="wand" />
                <span className="sr-only">Préparer la revue avec Claude</span>
              </button>
            </div>
            <p className="small muted" style={{ margin: 0 }}>
              Claude propose des textes d’après la bibliothèque, vos revues validées et les règles
              apprises ; vos choix et vos textes ne sont jamais modifiés.
            </p>
          </div>
        </div>
      )}
      {projet.revue ? (
        <>
          <div className="row">
            <button
              className="btn go carre"
              disabled={projet.revue.statut === 'validée'}
              onClick={() => void onSauver({ revue: { ...projet.revue, statut: 'validée' } })}

              title="Valider la revue"
            >
              <Icon name="check" />
              <span className="sr-only">Valider la revue</span>
            </button>
            {projet.revue.statut === 'validée' && (
              <button
                className="btn carre"
                disabled={projet.statutChat !== 'repos'}
                onClick={() => void capitaliser()}

                title="Capitaliser cette analyse"
              >
                <Icon name="brain" />
                <span className="sr-only">Capitaliser cette analyse</span>
              </button>
            )}
            {projet.revue.statut === 'validée' && !exportEnCours && projet.revueExportLien && (
              <a
                className="btn carre"
                href={projet.revueExportLien}
                target="_blank"
                rel="noreferrer"
                title="Ouvrir la revue pour Claude Chat"
              >
                <Icon name="external" />
                <span className="sr-only">Ouvrir la revue pour Claude Chat</span>
              </a>
            )}
            {projet.revue.statut === 'validée' && (
              <button
                className="btn carre"
                disabled={projet.statutChat !== 'repos' || exportEnCours}
                onClick={() => void exporter()}

                title={
                  projet.revueExportLien
                    ? 'Mettre à jour l’export'
                    : 'Exporter la revue pour Claude Chat'
                }
              >
                <Icon name="download" />
                <span className="sr-only">
                  {projet.revueExportLien
                    ? 'Mettre à jour l’export'
                    : 'Exporter la revue pour Claude Chat'}
                </span>
              </button>
            )}
          </div>
          {exportEnCours && (
            <p className="small muted" style={{ margin: 0 }}>
              Claude crée l’artefact de la revue… La page se mettra à jour dès qu’il sera prêt.
            </p>
          )}
          <EditeurRevue
            key={projet.id}
            slug={slug}
            revue={projet.revue}
            onChange={(revue) => void onSauver({ revue })}
          />
        </>
      ) : (
        <div className="panel empty">
          Pas encore de formulaire de revue. Faites-le préparer par Claude ci-dessus, ou
          saisissez-le ici comme dans l’artefact.
        </div>
      )}
    </div>
  );
}

// Pré-requis du rapport, repris de l'OS (le serveur reste l'autorité et refuse sinon) : le résultat de
// l'étape 2 suffit, la revue de l'étape 3 enrichit le rapport quand elle existe.
const WORD_MAX_OCTETS = 10 * 1024 * 1024;
const versionDuNom = (nom: string | null) => {
  const lu = nom ? /(?<![A-Za-z0-9])v(\d{1,3})(?:\s*\(\d+\))?\.docx$/i.exec(nom.trim()) : null;
  return lu ? Number(lu[1]) : 1;
};
const raisonRapport = (projet: ProjetDiag) =>
  projet.dims ? null : "Saisissez d'abord le résultat à l'étape 2.";

function Rapport({
  slug,
  projet,
  onChange,
  onErreur,
  onOuvrirChat,
}: {
  slug: string;
  projet: ProjetDiag;
  onChange: (p: ProjetDiag) => void;
  onErreur: (m: string) => void;
  onOuvrirChat: () => void;
}) {
  const enCours = projet.rapportLienStatut === 'en_cours';
  const raison = raisonRapport(projet);
  // Le numéro se lit dans le nom du Word (« … - v3.docx ») ; sans numéro, un Word importé est la v1.
  const prochaine =
    Math.max(
      projet.rapportVersions.at(-1)?.version ?? 0,
      projet.aRapport ? versionDuNom(projet.rapportNom) : 0,
      ...projet.rapportLiens.map((r) => r.version ?? 0),
    ) + 1;
  const importer = async (fichier: File | undefined) => {
    if (!fichier) return;
    if (fichier.size > WORD_MAX_OCTETS) return onErreur('Word trop lourd (10 Mo au plus).');
    if (
      projet.aRapport &&
      !window.confirm(
        'Votre Word devient le rapport affiché. Les versions précédentes restent téléchargeables. Continuer ?',
      )
    )
      return;
    try {
      const base64 = await lireBase64(fichier);
      onChange(await importerRapportDiag(slug, projet.id, { nom: fichier.name, base64 }));
    } catch (err) {
      onErreur(messageErreur(err));
    }
  };
  const demander = async () => {
    if (
      projet.aRapport &&
      !window.confirm(
        'Une nouvelle version du rapport va être produite à partir de vos modifications dans le chat. Les versions précédentes restent téléchargeables. Continuer ?',
      )
    )
      return;
    try {
      onChange(await demandeRapportDiag(slug, projet.id));
    } catch (err) {
      onErreur(messageErreur(err));
    }
  };
  const cadrer = async () => {
    onOuvrirChat();
    try {
      onChange(await cadrerRapportDiag(slug, projet.id));
    } catch (err) {
      onErreur(messageErreur(err));
    }
  };
  const preparerDossier = async () => {
    try {
      onChange(await preparerDossierRapportDiag(slug, projet.id));
    } catch (err) {
      onErreur(messageErreur(err));
    }
  };
  const dossierEnCours = projet.dossierExportStatut === 'en_cours';
  // Réglage d'instance : actif par défaut, tant que le pilote ne l'a pas coupé.
  const [relireFinaux, setRelireFinaux] = useState(true);
  useEffect(() => {
    void Promise.resolve(reglagesDiagnostic(slug))
      .then((r) => r && setRelireFinaux(r.relireFinaux))
      .catch(() => undefined);
  }, [slug]);
  const changerRelire = async (valeur: boolean) => {
    try {
      setRelireFinaux((await majReglagesDiagnostic(slug, { relireFinaux: valeur })).relireFinaux);
    } catch (err) {
      onErreur(messageErreur(err));
    }
  };
  // Règles de rédaction apprises : rechargées quand Claude a fini de répondre (statut du chat).
  const [journal, setJournal] = useState<EntreeReglesDiag[]>([]);
  useEffect(() => {
    void Promise.resolve(journalReglesDiag(slug))
      .then((r) => Array.isArray(r) && setJournal(r))
      .catch(() => undefined);
  }, [slug, projet.statutChat]);
  const capitaliser = async () => {
    try {
      onChange(await capitaliserRapportDiag(slug, projet.id));
    } catch (err) {
      onErreur(messageErreur(err));
    }
  };
  const annulerRegle = async (entree: string) => {
    try {
      onChange(await annulerRegleDiag(slug, projet.id, entree));
    } catch (err) {
      onErreur(messageErreur(err));
    }
  };
  const marquerFinale = async (cle: string, finale: boolean) => {
    try {
      onChange(await marquerRapportFinal(slug, projet.id, cle, finale));
    } catch (err) {
      onErreur(messageErreur(err));
    }
  };
  // Google Doc d'avant : son lien reste ouvrable tant que son Word n'est pas repris dans l'OS.
  const estDoc = (lien: string | null | undefined) =>
    !!lien && /docs\.google\.com\/document\//.test(lien);
  // Un Word plus récent que le Google Doc n'en est pas la copie.
  const surGoogle =
    estDoc(projet.rapportLien) &&
    !projet.rapportLiens.some(
      (r) =>
        r.lien === projet.rapportLien &&
        r.version !== undefined &&
        versionDuNom(projet.rapportNom) > r.version,
    );
  const provenance = {
    claude: 'rédigée par Claude',
    pilote: 'déposée par vous',
    google: 'reprise de Google Docs',
  };
  const versions = [
    ...projet.rapportLiens.map((r) => ({
      cle: r.fichier ?? r.lien ?? '',
      // Repris dans l'OS, le Word prime sur l'ancien lien.
      lien: r.fichier ? null : (r.lien ?? null),
      le: r.le,
      version: r.version,
      note: r.fichier
        ? r.origine && provenance[r.origine]
        : estDoc(r.lien)
          ? 'encore sur Google Docs'
          : undefined,
      finalisable: !!r.fichier || estDoc(r.lien),
      finale: r.finale === true,
      word: r.fichier
        ? { fichier: r.fichier }
        : projet.rapportVersions.some((w) => w.version === r.version) && r.version
          ? { version: r.version }
          : null,
      nom: r.nom,
    })),
    ...projet.rapportVersions
      // Un Word du pilote sous le même numéro ne masque pas celui de Claude.
      .filter(
        (w) =>
          !projet.rapportLiens.some(
            (r) =>
              r.version === w.version &&
              (!r.fichier || r.origine === 'claude' || r.origine === 'google'),
          ),
      )
      .map((w) => ({
        cle: `word-${w.version}`,
        lien: null,
        le: w.le,
        version: w.version,
        note: provenance.claude,
        finalisable: false,
        finale: false,
        word: { version: w.version },
        nom: undefined,
      })),
  ].sort((x, y) => y.le.localeCompare(x.le) || (y.version ?? 0) - (x.version ?? 0));
  return (
    <div className="panel">
      <div className="panel-h">
        <h2>Rapport remis au dirigeant</h2>
        {projet.profil && <span className="badge green">Profil : {projet.profil}</span>}
      </div>
      <div className="panel-b stack">
        {projet.aRapport && (
          <div className="diag-fichier">
            <span className="small muted">
              {surGoogle
                ? 'Copie de l’OS, sans les retouches faites dans Google Docs'
                : 'Rapport enregistré'}
            </span>
            <a href={urlRapportDiag(slug, projet.id)}>{projet.rapportNom}</a>
          </div>
        )}
        <p className="small muted" style={{ margin: 0 }}>
          Le parcours : préparez le dossier pour Claude Chat, rédigez et retouchez le rapport dans
          Claude Chat, puis importez ici le Word final. Il devient le rapport affiché et sert de
          base à la restitution ; chaque Word déposé reste dans la liste des versions. Faire rédiger
          le rapport par l’OS (« Produire le rapport ») et le cadrer avec Claude restent possibles
          dans « Plus d’actions ».
        </p>
        {dossierEnCours && (
          <p className="small muted" style={{ margin: 0 }}>
            Claude prépare le dossier de travail… La page se mettra à jour dès qu’il sera prêt.
          </p>
        )}
        {enCours && (
          <p className="small muted" style={{ margin: 0 }}>
            Claude rédige le rapport… La page se mettra à jour dès qu’il sera prêt.
          </p>
        )}
        <div className="diag-actions">
          {!dossierEnCours && projet.dossierExportLien && (
            <a
              className="btn go"
              href={projet.dossierExportLien}
              target="_blank"
              rel="noreferrer"
              title="Ouvrir le dossier pour Claude Chat"
            >
              <Icon name="external" />
              <span>Ouvrir le dossier pour Claude Chat</span>
            </a>
          )}
          <button
            className={`btn ${projet.dossierExportLien ? '' : 'go'}`}
            disabled={enCours || dossierEnCours || raison !== null || projet.statutChat !== 'repos'}
            onClick={() => void preparerDossier()}

            title={
              projet.dossierExportLien
                ? 'Mettre à jour le dossier'
                : 'Préparer le dossier pour Claude Chat'
            }
          >
            <Icon name="file" />
            <span>
              {projet.dossierExportLien
                ? 'Mettre à jour le dossier'
                : 'Préparer le dossier pour Claude Chat'}
            </span>
          </button>
          <label className={`btn ${enCours ? 'off' : ''}`} title="Importer ma version (.docx)">
            <Icon name="upload" />
            <span>Importer ma version (.docx)</span>
            <input
              type="file"
              hidden
              disabled={enCours}
              accept=".docx,application/vnd.openxmlformats-officedocument.wordprocessingml.document"
              aria-label="Importer ma version du rapport"
              onChange={(e) => {
                void importer(e.target.files?.[0]);
                e.target.value = '';
              }}
            />
          </label>
          {!enCours && projet.rapportLien && !estDoc(projet.rapportLien) && (
            <a
              className="btn"
              href={projet.rapportLien}
              target="_blank"
              rel="noreferrer"
              title="Ouvrir le rapport"
            >
              <Icon name="file" />
              <span>Ouvrir le rapport</span>
            </a>
          )}
          <details className="diag-plus">
            <summary className="btn">Plus d’actions</summary>
            <div className="diag-plus-liste">
              <button
                className="btn"
                disabled={enCours || raison !== null || projet.statutChat !== 'repos'}
                onClick={() => void cadrer()}

                title="Cadrer le rapport avec Claude"
              >
                <Icon name="list" />
                <span>Cadrer le rapport avec Claude</span>
              </button>
              <button
                className="btn"
                disabled={enCours || raison !== null}
                onClick={() => void demander()}
                title={`${projet.aRapport || projet.rapportLien ? `Produire la version ${prochaine}` : 'Produire le rapport'}`}
              >
                <Icon name="file" />
                <span>
                  {projet.aRapport || projet.rapportLien
                    ? `Produire la version ${prochaine}`
                    : 'Produire le rapport'}
                </span>
              </button>
            </div>
          </details>
        </div>
        {!enCours && raison && (
          <p className="small muted" style={{ margin: 0 }}>
            {raison}
          </p>
        )}
        <label className="small">
          <input
            type="checkbox"
            checked={relireFinaux}
            onChange={(e) => void changerRelire(e.target.checked)}
          />{' '}
          Relire les deux derniers rapports finaux avant de rédiger
        </label>
        {versions.length > 0 && (
          <div className="stack">
            <h3 style={{ margin: 0 }}>Versions du rapport</h3>
            <span className="small muted">
              Cochez la version finale : c’est elle qui servira de modèle pour rédiger les prochains
              rapports.
            </span>
            <ul className="small">
              {versions.map((v) => {
                const date = new Date(v.le).toLocaleDateString('fr-FR');
                const titre = v.version ? `Version ${v.version}` : 'Rapport';
                return (
                  <li key={v.cle}>
                    <label>
                      {v.finalisable && (
                        <input
                          type="checkbox"
                          checked={v.finale}
                          disabled={enCours}
                          aria-label={`Version finale : ${v.version ? `version ${v.version}` : 'rapport'} du ${date}`}
                          onChange={(e) => void marquerFinale(v.cle, e.target.checked)}
                        />
                      )}{' '}
                      {v.lien ? (
                        <a href={v.lien} target="_blank" rel="noreferrer">
                          {titre} du {date}
                        </a>
                      ) : (
                        <span>
                          {titre} du {date}
                        </span>
                      )}
                    </label>
                    {v.finale && <span className="badge green"> Version finale</span>}
                    {v.note && <span className="muted"> · {v.note}</span>}
                    {v.word && (
                      <>
                        {' · '}
                        <a
                          href={urlRapportDiag(slug, projet.id, v.word)}
                          title={v.nom}
                          aria-label={`Word de la ${v.version ? `version ${v.version}` : 'version'} du ${date}`}
                        >
                          Word
                        </a>
                      </>
                    )}
                  </li>
                );
              })}
            </ul>
          </div>
        )}
        {projet.rapportLiens.some((r) => r.finale) && (
          <div className="diag-actions">
            <button
              className="btn"
              disabled={enCours || projet.statutChat !== 'repos'}
              onClick={() => void capitaliser()}

              title="Capitaliser cette version"
            >
              <Icon name="brain" />
              <span>Capitaliser cette version</span>
            </button>
          </div>
        )}
        {journal.length > 0 && (
          <details>
            <summary className="small">Règles apprises ({journal.length})</summary>
            <ul className="small">
              {journal.map((e) => (
                <li key={e.id}>
                  <span className="muted">
                    {new Date(e.le).toLocaleDateString('fr-FR')} · {NOMS_FICHES_REGLES[e.fiche]} ·{' '}
                    {e.action}
                    {e.statut === 'annule' ? ' (annulée)' : ''} :{' '}
                  </span>
                  {e.libelle}
                  {e.motifRefus && (
                    <span className="muted"> — non annulée : {e.motifRefus}</span>
                  )}{' '}
                  {e.statut === 'actif' && ['ajoutée', 'durcie', 'modifiée'].includes(e.action) && (
                    <button
                      className="btn"
                      disabled={projet.statutChat !== 'repos'}
                      aria-label={`Annuler la règle : ${e.libelle}`}
                      onClick={() => void annulerRegle(e.id)}

                      title="Annuler"
                    >
                      <Icon name="x" />
                      <span>Annuler</span>
                    </button>
                  )}
                </li>
              ))}
            </ul>
          </details>
        )}
      </div>
    </div>
  );
}

type OptionForm = {
  id: string;
  libelle: string;
  description: string;
  mode: 'forfait' | 'mensuel';
  montant: string;
};

const montantDe = (v: string) => {
  const n = Number(v.trim().replace(',', '.'));
  return v.trim() === '' || Number.isNaN(n) ? null : n;
};

// Formule d'abonnement et options de la proposition : saisies ici, elles alimentent le deck (et le
// devis). Un montant laissé vide s'affiche « sur devis » : l'OS ne propose jamais de prix.
function PropositionForm({
  proposition,
  onSauver,
}: {
  proposition: Proposition | null;
  onSauver: Sauver;
}) {
  const [libelle, setLibelle] = useState('');
  const [mensualite, setMensualite] = useState('');
  const [engagement, setEngagement] = useState('12');
  const [tacite, setTacite] = useState(true);
  const [prestations, setPrestations] = useState('');
  const [options, setOptions] = useState<OptionForm[]>([]);
  useEffect(() => {
    setLibelle(proposition?.formule.libelle ?? '');
    setMensualite(proposition?.formule.mensualite?.toString() ?? '');
    setEngagement(String(proposition?.formule.engagementMois ?? 12));
    setTacite(proposition?.formule.tacite ?? true);
    setPrestations(proposition?.formule.prestations.join('\n') ?? '');
    setOptions(
      (proposition?.options ?? []).map((o) => ({
        id: o.id,
        libelle: o.libelle,
        description: o.description,
        mode: o.tarif.mode,
        montant: o.tarif.montant?.toString() ?? '',
      })),
    );
  }, [proposition]);
  const majOption = (i: number, patch: Partial<OptionForm>) =>
    setOptions((os) => os.map((o, j) => (j === i ? { ...o, ...patch } : o)));
  const enregistrer = () =>
    onSauver({
      proposition: {
        formule: {
          libelle: libelle.trim(),
          mensualite: montantDe(mensualite),
          engagementMois: Number(engagement) || 12,
          tacite,
          prestations: prestations
            .split('\n')
            .map((l) => l.trim())
            .filter(Boolean),
        },
        options: options
          .filter((o) => o.libelle.trim() !== '')
          .map((o) => ({
            id: o.id,
            libelle: o.libelle.trim(),
            description: o.description.trim(),
            tarif: { mode: o.mode, montant: montantDe(o.montant) },
          })),
      },
    });
  return (
    <div className="stack">
      <label className="field">
        <span>Formule d’abonnement</span>
        <input value={libelle} onChange={(e) => setLibelle(e.target.value)} />
      </label>
      <div className="row" style={{ gap: 12 }}>
        <label className="field">
          <span>Mensualité (€)</span>
          <input
            inputMode="decimal"
            placeholder="vide = sur devis"
            value={mensualite}
            onChange={(e) => setMensualite(e.target.value)}
          />
        </label>
        <label className="field">
          <span>Engagement (mois)</span>
          <input
            inputMode="numeric"
            value={engagement}
            onChange={(e) => setEngagement(e.target.value)}
          />
        </label>
      </div>
      <label className="row" style={{ gap: 8, alignItems: 'center' }}>
        <input type="checkbox" checked={tacite} onChange={(e) => setTacite(e.target.checked)} />
        <span>Reconduction tacite</span>
      </label>
      <label className="field">
        <span>Prestations incluses (une par ligne)</span>
        <textarea rows={3} value={prestations} onChange={(e) => setPrestations(e.target.value)} />
      </label>
      {options.map((o, i) => (
        <div key={o.id} className="stack">
          <label className="field">
            <span>Libellé de l’option {i + 1}</span>
            <input value={o.libelle} onChange={(e) => majOption(i, { libelle: e.target.value })} />
          </label>
          <label className="field">
            <span>Description de l’option {i + 1}</span>
            <input
              value={o.description}
              onChange={(e) => majOption(i, { description: e.target.value })}
            />
          </label>
          <div className="row" style={{ gap: 12 }}>
            <label className="field">
              <span>Tarif de l’option {i + 1}</span>
              <select
                value={o.mode}
                onChange={(e) => majOption(i, { mode: e.target.value as 'forfait' | 'mensuel' })}
              >
                <option value="forfait">Forfait</option>
                <option value="mensuel">Par mois</option>
              </select>
            </label>
            <label className="field">
              <span>Montant de l’option {i + 1} (€)</span>
              <input
                inputMode="decimal"
                placeholder="vide = sur devis"
                value={o.montant}
                onChange={(e) => majOption(i, { montant: e.target.value })}
              />
            </label>
            <button
              className="btn carre"
              onClick={() => setOptions((os) => os.filter((_, j) => j !== i))}

              title={`Retirer l’option ${i + 1}`}
            >
              <Icon name="trash" />
              <span className="sr-only">Retirer l’option {i + 1}</span>
            </button>
          </div>
        </div>
      ))}
      <div className="row">
        <button
          className="btn carre"
          title="Ajouter une option"
          onClick={() =>
            setOptions((os) => [
              ...os,
              {
                id: `o${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`,
                libelle: '',
                description: '',
                mode: 'forfait',
                montant: '',
              },
            ])
          }
        >
          <Icon name="plus" />
          <span className="sr-only">Ajouter une option</span>
        </button>
        <button
          className="btn go carre"
          disabled={libelle.trim() === ''}
          onClick={() => void enregistrer()}

          title="Enregistrer la proposition"
        >
          <Icon name="check" />
          <span className="sr-only">Enregistrer la proposition</span>
        </button>
        {proposition && (
          <button
            className="btn carre"
            onClick={() => void onSauver({ proposition: null })}
            title="Retirer la proposition"
          >
            <Icon name="trash" />
            <span className="sr-only">Retirer la proposition</span>
          </button>
        )}
      </div>
    </div>
  );
}

// Deck de restitution (étape 5) : présente le rapport en moins d'une heure ; la dernière diapositive
// est la proposition de collaboration, que le pilote peut exclure. Ses éléments (tarifs, mode de
// fonctionnement) se donnent dans le chat de l'étape.
function RestitutionDeck({
  slug,
  projet,
  onSauver,
  onChange,
  onErreur,
}: {
  slug: string;
  projet: ProjetDiag;
  onSauver: Sauver;
  onChange: (p: ProjetDiag) => void;
  onErreur: (m: string) => void;
}) {
  const enCours = projet.restitutionStatut === 'en_cours';
  const raison = projet.aRapport ? null : "Produisez d'abord le rapport à l'étape 4.";
  const demander = async () => {
    try {
      onChange(await demandeRestitutionDiag(slug, projet.id));
    } catch (err) {
      onErreur(messageErreur(err));
    }
  };
  const exportEnCours =
    (projet.demande === 'restitution_export' || projet.demande === 'restitution_support') &&
    projet.statutChat !== 'repos';
  const [lienImport, setLienImport] = useState('');
  // Le deck envoyé au lecteur apparaît dans l'espace Supports quand Claude a fini de le récupérer.
  const [dansLeLecteur, setDansLeLecteur] = useState(false);
  useEffect(() => {
    void Promise.resolve(fetchDecksCours(slug))
      .then((decks) => setDansLeLecteur(decks.some((d) => d.id === projet.supportId)))
      .catch(() => setDansLeLecteur(false));
  }, [slug, projet.supportId, projet.statutChat, projet.demande]);
  const envoyerAuLecteur = async () => {
    try {
      onChange(await importerDeckRestitutionDiag(slug, projet.id, lienImport, 'support'));
      setLienImport('');
    } catch (err) {
      onErreur(messageErreur(err));
    }
  };
  const importer = async () => {
    try {
      onChange(await importerDeckRestitutionDiag(slug, projet.id, lienImport));
      setLienImport('');
    } catch (err) {
      onErreur(messageErreur(err));
    }
  };
  const importerPdf = async (fichier: File | undefined) => {
    if (!fichier) return;
    if (fichier.size > 25_000_000) return onErreur('PDF trop lourd (25 Mo au plus).');
    try {
      const base64 = await lireBase64(fichier);
      onChange(await importerPdfDeckDiag(slug, projet.id, { nom: fichier.name, base64 }));
    } catch (err) {
      onErreur(messageErreur(err));
    }
  };
  const purger = async () => {
    try {
      onChange(await purgerPresentationRestitutionDiag(slug, projet.id));
    } catch (err) {
      onErreur(messageErreur(err));
    }
  };
  const exporter = async () => {
    try {
      onChange(await exporterRestitutionDiag(slug, projet.id));
    } catch (err) {
      onErreur(messageErreur(err));
    }
  };
  const precedents = projet.restitutionLiens.slice(1);
  const aDeckFinal = projet.restitutionLiens.some((l) => l.finale);
  const occupe = projet.statutChat !== 'repos' || enCours;
  // Réglage d'instance : actif par défaut, tant que le pilote ne l'a pas coupé.
  const [relireRestitutions, setRelireRestitutions] = useState(true);
  useEffect(() => {
    void Promise.resolve(reglagesDiagnostic(slug))
      .then((r) => r && setRelireRestitutions(r.relireRestitutions))
      .catch(() => undefined);
  }, [slug]);
  const changerRelire = async (valeur: boolean) => {
    try {
      setRelireRestitutions(
        (await majReglagesDiagnostic(slug, { relireRestitutions: valeur })).relireRestitutions,
      );
    } catch (err) {
      onErreur(messageErreur(err));
    }
  };
  const marquerFinal = async (lien: string, finale: boolean) => {
    try {
      onChange(await marquerDeckFinalDiag(slug, projet.id, lien, finale));
    } catch (err) {
      onErreur(messageErreur(err));
    }
  };
  const capitaliser = async () => {
    try {
      onChange(await capitaliserDeckDiag(slug, projet.id));
    } catch (err) {
      onErreur(messageErreur(err));
    }
  };
  const caseFinale = (r: { lien: string; le: string; finale?: boolean }, nom: string) => (
    <label className="small">
      <input
        type="checkbox"
        aria-label={`Version finale : ${nom}`}
        checked={r.finale === true}
        onChange={(e) => void marquerFinal(r.lien, e.target.checked)}
      />{' '}
      Version finale
    </label>
  );
  return (
    <div className="panel">
      <div className="panel-h">
        <h2>Deck de restitution</h2>
        {projet.profil && <span className="badge green">Profil : {projet.profil}</span>}
      </div>
      <div className="panel-b stack">
        <p className="small muted" style={{ margin: 0 }}>
          Le deck présente le score, son explication, l’essentiel des préconisations et le plan
          d’action, selon un déroulé de 60 minutes.
        </p>
        <label className="row" style={{ gap: 8, alignItems: 'center' }}>
          <input
            type="checkbox"
            checked={projet.restitutionAvecProposition}
            onChange={(e) => void onSauver({ restitutionAvecProposition: e.target.checked })}
          />
          <span>Terminer par ma proposition de collaboration (formule et options ci-dessous)</span>
        </label>
        {projet.restitutionAvecProposition && (
          <PropositionForm proposition={projet.proposition} onSauver={onSauver} />
        )}
        {enCours && (
          <p className="small muted" style={{ margin: 0 }}>
            Claude crée le deck… La page se mettra à jour dès qu’il sera prêt.
          </p>
        )}
        {exportEnCours && (
          <p className="small muted" style={{ margin: 0 }}>
            Export PowerPoint en cours… Claude relit le deck publié.
          </p>
        )}
        <div className="diag-actions">
          {!enCours && projet.restitutionLien ? (
            <a
              className="btn go"
              href={projet.restitutionLien}
              target="_blank"
              rel="noreferrer"
              title="Ouvrir le deck de restitution"
            >
              <Icon name="external" />
              <span>Ouvrir le deck de restitution</span>
            </a>
          ) : (
            !projet.restitutionLien && (
              <button
                className="btn go"
                disabled={enCours || raison !== null}
                onClick={() => void demander()}

                title="Produire le deck de restitution"
              >
                <Icon name="file" />
                <span>Produire le deck de restitution</span>
              </button>
            )
          )}
          {!exportEnCours && projet.aPptx && projet.restitutionExportLe && (
            <a
              className="btn"
              href={urlPptxRestitutionDiag(slug, projet.id)}
              download
              title="Télécharger le PowerPoint"
            >
              <Icon name="download" />
              <span>Télécharger le PowerPoint</span>
            </a>
          )}
          {!exportEnCours && projet.aPptx && (
            <a
              className="btn"
              href={`#/${slug}/diaporama/restitution/${projet.id}`}
              title="Présenter dans l’OS"
            >
              <Icon name="panel" />
              <span>Présenter dans l’OS</span>
            </a>
          )}
          {!exportEnCours && (projet.aPptx || projet.aPdfDeck) && (
            <button
              className="btn"
              onClick={() => void purger()}
              title="Supprimer la présentation de l’OS"
            >
              <Icon name="trash" />
              <span>Supprimer la présentation de l’OS</span>
            </button>
          )}
          {projet.restitutionLien && (
            <details className="diag-plus">
              <summary className="btn">Plus d’actions</summary>
              <div className="diag-plus-liste">
                <button
                  className="btn"
                  disabled={enCours || raison !== null}
                  onClick={() => void demander()}
                  title="Produire un nouveau deck"
                >
                  <Icon name="refresh" />
                  <span>Produire un nouveau deck</span>
                </button>
                <button
                  className="btn"
                  disabled={enCours || exportEnCours}
                  onClick={() => void exporter()}
                  title="Exporter en PowerPoint"
                >
                  <Icon name="download" />
                  <span>Exporter en PowerPoint</span>
                </button>
              </div>
            </details>
          )}
        </div>
        <details className="diag-plus">
          <summary className="btn">Présenter un deck déjà construit</summary>
          <div className="diag-plus-liste">
            <label className="small muted" htmlFor="lien-deck-import">
              Lien du deck (artifact claude.ai)
            </label>
            <input
              id="lien-deck-import"
              type="url"
              value={lienImport}
              placeholder="https://claude.ai/artifact/…"
              onChange={(e) => setLienImport(e.target.value)}
            />
            <button
              className="btn go"
              disabled={enCours || exportEnCours || lienImport.trim() === ''}
              onClick={() => void envoyerAuLecteur()}

              title="Envoyer au lecteur de l’OS"
            >
              <Icon name="send" />
              <span>Envoyer au lecteur de l’OS</span>
            </button>
            {dansLeLecteur && (
              <a
                className="btn go"
                href={`#/${slug}/cours/deck/${projet.supportId}`}
                title="Présenter dans le lecteur"
              >
                <Icon name="screen" />
                <span>Présenter dans le lecteur</span>
              </a>
            )}
            <p className="small muted" style={{ margin: 0 }}>
              Le lecteur affiche le deck à l’identique. Après la présentation, « Terminer et
              supprimer » le retire de l’OS ; le deck claude.ai reste l’archive.
            </p>
            <label className="small muted" htmlFor="pdf-deck-import">
              Autre voie : le PDF du deck (Partager › Exporter › PDF sur claude.ai)
            </label>
            <input
              id="pdf-deck-import"
              type="file"
              accept="application/pdf"
              onChange={(e) => void importerPdf(e.target.files?.[0])}
            />
            {projet.aPdfDeck && (
              <a
                className="btn"
                href={`#/${slug}/diaporama/deck/${projet.id}`}
                title="Présenter le deck"
              >
                <Icon name="screen" />
                <span>Présenter le deck</span>
              </a>
            )}
            <button
              className="btn"
              disabled={enCours || exportEnCours || lienImport.trim() === ''}
              onClick={() => void importer()}
            >
              Texte seul, mise en page simplifiée
            </button>
          </div>
        </details>
        <p className="small muted" style={{ margin: 0 }}>
          Le deck est un brouillon : retouchez-le sur claude.ai, puis exportez-le en PowerPoint
          quand il vous convient (le PowerPoint et la présentation dans l’OS reprennent le texte et
          les notes à cet instant ; après une retouche, exportez à nouveau).
          {projet.aPptx && projet.restitutionExportLe
            ? ` PowerPoint exporté le ${new Date(projet.restitutionExportLe).toLocaleDateString('fr-FR')}.`
            : ''}{' '}
          Si vous changez un tarif sur claude.ai, changez-le aussi ici : cette proposition est la
          source du futur devis.
        </p>
        {!enCours && raison && (
          <p className="small muted" style={{ margin: 0 }}>
            {raison}
          </p>
        )}
        {projet.restitutionLiens[0] && (
          <div className="row" style={{ gap: 12, alignItems: 'center' }}>
            {caseFinale(projet.restitutionLiens[0], 'deck affiché')}
            {aDeckFinal && (
              <button
                className="btn"
                disabled={occupe}
                onClick={() => void capitaliser()}
                title="Capitaliser ce deck"
              >
                <Icon name="brain" />
                <span>Capitaliser ce deck</span>
              </button>
            )}
          </div>
        )}
        <label className="small">
          <input
            type="checkbox"
            checked={relireRestitutions}
            onChange={(e) => void changerRelire(e.target.checked)}
          />{' '}
          Relire les deux derniers decks finaux avant de produire
        </label>
        {precedents.length > 0 && (
          <details>
            <summary className="small">Decks précédents ({precedents.length})</summary>
            <ul className="small">
              {precedents.map((r) => (
                <li key={r.lien}>
                  <a href={r.lien} target="_blank" rel="noreferrer">
                    Deck du {new Date(r.le).toLocaleDateString('fr-FR')}
                  </a>{' '}
                  {caseFinale(r, `deck du ${new Date(r.le).toLocaleDateString('fr-FR')}`)}
                </li>
              ))}
            </ul>
          </details>
        )}
      </div>
    </div>
  );
}

// Capitalisation de la restitution (étape 5) : Claude relit le compte rendu écrit sur le rendez-vous
// de la restitution et propose, dans la conversation, ce qu'il retient pour le second cerveau ; il
// ne l'écrit qu'une fois le pilote d'accord.
function CapitalisationRestitution({
  slug,
  projet,
  onChange,
  onErreur,
}: {
  slug: string;
  projet: ProjetDiag;
  onChange: (p: ProjetDiag) => void;
  onErreur: (m: string) => void;
}) {
  const [rdvs, setRdvs] = useState<RdvCapitalisation[]>([]);
  const [choix, setChoix] = useState('');
  useEffect(() => {
    let actif = true;
    void rendezVousCapitalisationDiag(slug, projet.id)
      .then((liste) => {
        if (!actif) return;
        setRdvs(liste ?? []);
        // Le plus récent d'abord : c'est la restitution qui vient d'avoir lieu.
        setChoix((courant) => courant || (liste?.[0]?.id ?? ''));
      })
      .catch((err) => actif && onErreur(messageErreur(err)));
    return () => {
      actif = false;
    };
    // Recharger quand le statut change : un compte rendu peut avoir été écrit entre-temps.
  }, [slug, projet.id, projet.capitalisationStatut]);
  const occupe =
    projet.capitalisationStatut === 'en_cours' ||
    (projet.demande === 'capitalisation_enregistrer' && projet.statutChat !== 'repos');
  const lancer = async (appel: () => Promise<ProjetDiag>) => {
    try {
      onChange(await appel());
    } catch (err) {
      onErreur(messageErreur(err));
    }
  };
  return (
    <div className="panel">
      <div className="panel-h">
        <h2>Capitaliser la restitution</h2>
      </div>
      <div className="panel-b stack">
        <p className="small muted" style={{ margin: 0 }}>
          Claude relit le compte rendu que vous avez écrit sur le rendez-vous de la restitution et
          propose, dans la conversation, ce qu’il retient pour les diagnostics suivants. Rien n’est
          écrit dans le second cerveau avant votre accord.
        </p>
        {rdvs.length === 0 ? (
          <p className="small muted" style={{ margin: 0 }}>
            Aucun compte rendu trouvé pour cette entreprise. Écrivez-le sur le rendez-vous de la
            restitution (Inbox ou fiche), puis revenez ici.
          </p>
        ) : (
          <label className="stack" style={{ gap: 4 }}>
            <span className="small">Rendez-vous de la restitution</span>
            <select value={choix} onChange={(e) => setChoix(e.target.value)} disabled={occupe}>
              {rdvs.map((r) => (
                <option key={r.id} value={r.id}>
                  {r.titre}
                  {r.debut ? ` — ${new Date(r.debut).toLocaleDateString('fr-FR')}` : ''}
                </option>
              ))}
            </select>
          </label>
        )}
        {projet.capitalisationStatut === 'en_cours' && (
          <p className="small muted" style={{ margin: 0 }}>
            Analyse du compte rendu en cours… Claude répondra dans la conversation.
          </p>
        )}
        {projet.capitalisationStatut === 'propose' && !occupe && (
          <p className="small muted" style={{ margin: 0 }}>
            Claude a fait sa proposition dans la conversation. Ajustez-la si besoin, puis
            enregistrez.
          </p>
        )}
        {projet.capitalisationStatut === 'enregistre' && (
          <p className="small muted" style={{ margin: 0 }}>
            Capitalisation enregistrée dans le second cerveau.
          </p>
        )}
        <div className="diag-actions">
          <button
            className="btn go carre"
            disabled={occupe || !choix}
            onClick={() => void lancer(() => proposerCapitalisationDiag(slug, projet.id, choix))}

            title="Capitaliser la restitution"
          >
            <Icon name="brain" />
            <span className="sr-only">Capitaliser la restitution</span>
          </button>
          {projet.capitalisationStatut === 'propose' && (
            <button
              className="btn go carre"
              disabled={occupe}
              onClick={() => void lancer(() => enregistrerCapitalisationDiag(slug, projet.id))}

              title="Enregistrer dans le second cerveau"
            >
              <Icon name="check" />
              <span className="sr-only">Enregistrer dans le second cerveau</span>
            </button>
          )}
        </div>
      </div>
    </div>
  );
}

function Restitution({ projet, onSauver }: { projet: ProjetDiag; onSauver: Sauver }) {
  const restitue = projet.statutDiagnostic === 'Restitué';
  return (
    <div className="panel">
      <div className="panel-h">
        <h2>Restitution et capitalisation</h2>
        <span className={`badge ${restitue ? 'green' : ''}`}>
          {projet.statutDiagnostic ?? 'Statut à préciser'}
        </span>
      </div>
      <div className="panel-b stack">
        <p className="small muted" style={{ margin: 0 }}>
          Une fois le rapport présenté au dirigeant, marquez le diagnostic comme restitué. Les
          préconisations validées alimenteront ensuite la bibliothèque.
        </p>
        <div className="row">
          {restitue ? (
            <button
              className="btn carre"
              onClick={() => void onSauver({ statutDiagnostic: 'Rapport à rédiger' })}

              title="Annuler la restitution"
            >
              <Icon name="undo" />
              <span className="sr-only">Annuler la restitution</span>
            </button>
          ) : (
            <button
              className="btn go carre"
              onClick={() => void onSauver({ statutDiagnostic: 'Restitué' })}

              title="Marquer comme restitué"
            >
              <Icon name="check" />
              <span className="sr-only">Marquer comme restitué</span>
            </button>
          )}
        </div>
      </div>
    </div>
  );
}

// Un élément du formulaire de revue : une préconisation, une action du plan, ou un champ libre.
type Entree = {
  chemin: string[];
  champ: string;
  titre: string;
  valeur: string;
  propose?: string;
  choix?: string;
};
const HORIZONS: [string, string][] = [
  ['court', 'Court terme'],
  ['moyen', 'Moyen terme'],
  ['long', 'Long terme'],
];
const CHOIX: [string, string][] = [
  ['garder', 'Garder (avec vos ajouts)'],
  ['remplacer', 'Remplacer par mon texte'],
  ['retirer', 'Retirer'],
];
const CHAMPS_TEXTE: [string, string][] = [
  ['indicateurs', 'Indicateurs de pilotage'],
  ['nonFait', 'Ce que l’entreprise ne fera pas'],
  ['preconisationAutre', 'Préconisation à ajouter'],
];

const objet = (v: unknown): Record<string, unknown> =>
  v && typeof v === 'object' ? (v as Record<string, unknown>) : {};
const texte = (v: unknown): string => (typeof v === 'string' ? v : '');

// Mise à jour immuable d'un champ du formulaire, à l'emplacement donné.
export function modifierRevue(
  revue: Record<string, unknown>,
  e: Pick<Entree, 'chemin' | 'champ'>,
  valeur: string,
): Record<string, unknown> {
  const copie = structuredClone(revue);
  let cible: Record<string, unknown> = copie;
  for (const cle of e.chemin) {
    const suivant = objet(cible[cle]);
    cible[cle] = suivant;
    cible = suivant;
  }
  cible[e.champ] = valeur;
  // Une revue modifiée après validation n'est plus validée : il faut la valider à nouveau.
  if (copie.statut === 'validée') copie.statut = 'brouillon';
  return copie;
}

export function entreesRevue(revue: Record<string, unknown>): Entree[] {
  const sorties: Entree[] = [];
  const avecChoix = (
    chemin: string[],
    titre: string,
    o: Record<string, unknown>,
    propose?: string,
  ) =>
    sorties.push({
      chemin,
      champ: 'detail',
      titre,
      valeur: texte(o.detail),
      propose: propose ?? (texte(o.texte) || undefined),
      choix: texte(o.choix) || undefined,
    });

  for (const [cle, v] of Object.entries(objet(revue.preconisations))) {
    const p = objet(v);
    avecChoix(['preconisations', cle], texte(p.titre) || `Préconisation ${cle}`, p);
  }
  for (const [horizon, libelle] of HORIZONS) {
    const h = objet(objet(revue.planAction)[horizon]);
    for (const [cle, v] of Object.entries(objet(h.blocs))) {
      const b = objet(v);
      avecChoix(['planAction', horizon, 'blocs', cle], `${libelle} · ${texte(b.bloc)}`, b);
    }
    sorties.push({
      chemin: ['planAction', horizon],
      champ: 'libre',
      titre: `${libelle} · commentaire libre`,
      valeur: texte(h.libre),
    });
  }
  const conclusion = objet(revue.conclusion);
  avecChoix(
    ['conclusion'],
    'Conclusion et prochaine étape',
    conclusion,
    texte(conclusion.proposition) || undefined,
  );
  for (const [champ, titre] of CHAMPS_TEXTE) {
    sorties.push({ chemin: [], champ, titre, valeur: texte(revue[champ]) });
  }
  return sorties;
}

// Le formulaire de revue de l'artefact, reproduit dans l'OS : choix et commentaire par entrée.
function EditeurRevue({
  slug,
  revue,
  onChange,
}: {
  slug: string;
  revue: Record<string, unknown>;
  onChange: (revue: Record<string, unknown>) => void;
}) {
  const entrees = entreesRevue(revue);
  return (
    <DicteeProvider key={slug} slug={slug}>
      <div className="panel">
        <div className="panel-h">
          <h2>Formulaire de revue</h2>
          <span className="badge amber">{texte(revue.statut) || 'brouillon'}</span>
        </div>
        <div className="panel-b stack">
          <p className="small muted" style={{ margin: 0 }}>
            Vos commentaires s’enregistrent à la sortie de chaque champ. Une proposition retirée
            n’alimente pas la bibliothèque.
          </p>
          {entrees.map((e) => (
            <EntreeRevue
              key={`${e.chemin.join('/')}/${e.champ}`}
              entree={e}
              onChange={(valeur, champ) =>
                onChange(
                  modifierRevue(revue, { chemin: e.chemin, champ: champ ?? e.champ }, valeur),
                )
              }
            />
          ))}
        </div>
      </div>
    </DicteeProvider>
  );
}

function EntreeRevue({
  entree,
  onChange,
}: {
  entree: Entree;
  onChange: (valeur: string, champ?: string) => void;
}) {
  const [valeur, setValeur] = useState(entree.valeur);
  useEffect(() => setValeur(entree.valeur), [entree.valeur]);
  const libre = entree.champ !== 'detail';
  return (
    <div className="diag-entree">
      <div className="row1">
        <b>{entree.titre}</b>
        {entree.choix !== undefined && (
          <select
            aria-label={`Choix · ${entree.titre}`}
            value={entree.choix}
            onChange={(e) => onChange(e.target.value, 'choix')}
          >
            {CHOIX.map(([v, l]) => (
              <option key={v} value={v}>
                {l}
              </option>
            ))}
          </select>
        )}
      </div>
      {entree.propose && <div className="diag-propose small muted">{entree.propose}</div>}
      <ChampDictee
        label={libre ? 'Commentaire' : 'Votre commentaire'}
        titre={entree.titre}
        valeur={valeur}
        onChange={setValeur}
        onBlur={() => valeur !== entree.valeur && onChange(valeur, entree.champ)}
        onDictee={(texte) => {
          setValeur(texte);
          onChange(texte, entree.champ);
        }}
      />
    </div>
  );
}

function Pied({ projet, onSauver }: { projet: ProjetDiag; onSauver: Sauver }) {
  return (
    <div className="diag-pied">
      {projet.etape > 1 ? (
        <button
          className="btn carre"
          onClick={() => void onSauver({ etape: projet.etape - 1 })}
          title="Étape précédente"
        >
          <Icon name="left" />
          <span className="sr-only">← Étape précédente</span>
        </button>
      ) : (
        <span />
      )}
      {projet.etape < ETAPES.length && (
        <button
          className="btn go carre"
          onClick={() => void onSauver({ etape: projet.etape + 1 })}
          title="Étape suivante"
        >
          <Icon name="right" />
          <span className="sr-only">Étape suivante →</span>
        </button>
      )}
    </div>
  );
}

// L'assistant de l'étape : conversation avec Claude (répondue par le runner de ce poste), modèle et lien.
function Assistant({
  slug,
  projet,
  onChange,
  onErreur,
  controles,
}: {
  slug: string;
  projet: ProjetDiag;
  onChange: (p: ProjetDiag) => void;
  onErreur: (m: string) => void;
  controles?: ReactNode;
}) {
  const etape = projet.etape;
  const chat: ChatEtape = { ...CHAT_DEFAUT[etape]!, ...projet.chats[String(etape)] };
  const [lien, setLien] = useState(chat.lien ?? '');
  const [erreurLien, setErreurLien] = useState<string | null>(null);
  const [texte, setTexte] = useState('');
  useEffect(() => setLien(chat.lien ?? ''), [chat.lien, etape]);

  const enAttente = projet.statutChat !== 'repos';
  const messages = projet.conversation.filter((m) => m.etape === etape);

  // Efface seulement les messages de cette étape ; le projet, son résultat et sa revue restent.
  const vider = async () => {
    if (!window.confirm('Vider la conversation de cette étape ? Les messages seront effacés.'))
      return;
    try {
      onChange(await viderConversationDiag(slug, projet.id, etape));
    } catch (err) {
      onErreur(messageErreur(err));
    }
  };

  const majChat = async (patch: Partial<ChatEtape>) => {
    try {
      onChange(
        await majProjetDiag(slug, projet.id, {
          chats: { ...projet.chats, [String(etape)]: { ...chat, ...patch } },
        }),
      );
    } catch (err) {
      onErreur(messageErreur(err));
    }
  };

  const envoyer = async () => {
    const message = texte.trim();
    if (!message) return;
    try {
      onChange(await envoyerMessageDiag(slug, projet.id, message));
      setTexte('');
    } catch (err) {
      onErreur(messageErreur(err));
    }
  };

  const validerLien = () => {
    const v = lien.trim();
    if (v !== '' && !/^https:\/\/claude\.ai\//.test(v)) {
      setErreurLien('Le lien doit pointer vers claude.ai.');
      return;
    }
    setErreurLien(null);
    if (v !== (chat.lien ?? '')) void majChat({ lien: v });
  };

  return (
    <aside
      className={`panel diag-chat diag-chat-e${etape}`}
      aria-label={`Assistant Claude, étape ${etape}`}
    >
      <div className="panel-h diag-chat-h">
        <Icon name="brain" />
        <div>
          <h2>{CHAT_TITRE[etape] ?? `Assistant · ${ETAPES[etape - 1]}`}</h2>
          <div className="small muted">
            {CHAT_AIDE[etape] ?? 'Claude répond ici, par le runner de ce poste'}
          </div>
        </div>
        <button
          className="btn diag-vider carre"
          disabled={enAttente || messages.length === 0}
          onClick={() => void vider()}

          title="Vider la conversation"
        >
          <Icon name="trash" />
          <span className="sr-only">Vider la conversation</span>
        </button>
        {controles}
      </div>
      <div className="panel-b stack">
        <div className="diag-cfg">
          <label>
            Modèle
            <select value={chat.modele} onChange={(e) => void majChat({ modele: e.target.value })}>
              {MODELES.map(([v, l]) => (
                <option key={v} value={v}>
                  {l}
                </option>
              ))}
            </select>
          </label>
          <label>
            Effort
            <select value={chat.effort} onChange={(e) => void majChat({ effort: e.target.value })}>
              {EFFORTS.map(([v, l]) => (
                <option key={v} value={v}>
                  {l}
                </option>
              ))}
            </select>
          </label>
        </div>
        <div className="diag-log" aria-live="polite">
          {messages.length === 0 && (
            <p className="small muted" style={{ margin: 0 }}>
              {CHAT_VIDE[etape] ??
                'Posez une question sur cette étape. Claude voit le contexte, le résultat et le formulaire de revue.'}
            </p>
          )}
          {messages.map((m, i) => (
            <div key={i} className={`diag-msg ${m.de}${m.erreur ? ' erreur' : ''}`}>
              <small>
                {m.de === 'pilote' ? 'Vous' : 'Claude'} · {new Date(m.at).toLocaleString('fr-FR')}
              </small>
              <p>{m.texte}</p>
            </div>
          ))}
          {enAttente && (
            <div className="diag-msg claude attente" role="status" aria-live="polite">
              <small>Claude · en cours</small>
              <p>
                <span className="diag-pulse">●</span>{' '}
                {projet.statutChat === 'en_cours'
                  ? 'Claude répond à votre message…'
                  : 'Message reçu. En attente du runner de ce poste, qui le traitera.'}
              </p>
            </div>
          )}
        </div>
        <div className="diag-saisie">
          <textarea
            rows={2}
            value={texte}
            placeholder="Votre message"
            onChange={(e) => setTexte(e.target.value)}
          />
          <button
            className="btn go carre"
            disabled={enAttente || !texte.trim()}
            onClick={() => void envoyer()}

            title={enAttente ? 'En cours…' : 'Envoyer'}
          >
            <Icon name="send" />
            <span className="sr-only">{enAttente ? 'En cours…' : 'Envoyer'}</span>
          </button>
        </div>
        <label className="field">
          <span>Lien du chat claude.ai (facultatif)</span>
          <input
            value={lien}
            placeholder="https://claude.ai/chat/…"
            onChange={(e) => setLien(e.target.value)}
            onBlur={validerLien}
          />
        </label>
        {erreurLien && <div className="alert amber">{erreurLien}</div>}
      </div>
    </aside>
  );
}
