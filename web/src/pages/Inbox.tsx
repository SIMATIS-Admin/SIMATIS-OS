import { useCallback, useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  ajouterDepuisEchange,
  ajouterSujet,
  attribuerReunionSujet,
  compteRenduSujet,
  modifierSujet,
  annulerEchange,
  decider,
  envoyerLivreBlanc,
  fetchContacts,
  fetchEchange,
  fetchEntreprises,
  fetchExecution,
  actualiserLinkedin,
  fetchInbox,
  fetchRoutines,
  lancerRoutine,
  lotInbox,
  marquerSujetTraite,
  ouvrirEchange,
  remettreSujet,
  repondreSujet,
  repondreEchange,
  sujetEnTache,
  type EchangeAjout,
  type Execution,
  type LotAction,
  type RoutineInfo,
  type CorpsAcquittement,
  type SujetVue,
  type TypeSujet,
} from '../api.js';
import { Icon } from '../icons.js';
import { PastilleInstance } from './transfert/PastilleInstance.js';
import { PropositionDetail } from './inbox/Proposition.js';
import { Assistant } from './inbox/Assistant.js';
import { BarreLot } from './inbox/BarreLot.js';
import { PaquetsTri } from './inbox/Tri.js';
import { CompteRendu } from './inbox/CompteRendu.js';
import { DossierRendezVous } from './inbox/DossierRendezVous.js';
import { ReponseCampagneCarte } from './inbox/ReponseCampagne.js';
import { ReponsePreparee } from './inbox/ReponsePreparee.js';
import { EditionTache } from './taches/Edition.js';
import { MessagePartage } from './NoteCerveau.js';
import { useLibelles } from '../shell/essentiel.js';

// Priority of a new entry, from 1 (low) to 5 (high); mirrors the server default.
const PRIORITE_DEFAUT = 3;

// Same rule as the Routines screen: an execution is open until the server says it ended.
const OUVERTE = new Set(['demandee', 'en_cours']);
// L'exécuteur relève les demandes toutes les 30 secondes.
const ATTENTE_NORMALE_MS = 2 * 60_000;
// The runner polls every 30 s: a request still untouched after this long means it is not running.
const SANS_REPONSE_MS = 2 * 60_000;

const FILTRES = [
  ['tout', 'Tout'],
  ['mails', 'Mails'],
  ['devis', 'Devis'],
  ['diagnostics', 'Diagnostics'],
  ['comptes_rendus', 'Comptes rendus'],
  ['a_valider', 'À valider'],
  ['traites', 'Traités'],
  ['sans_suite', 'Sans suite'],
] as const;
type Filtre = (typeof FILTRES)[number][0];

const TYPES: Record<TypeSujet, [string, string]> = {
  mail_a_repondre: ['send', 'Mail à répondre'],
  brouillon_non_envoye: ['edit', 'Brouillon non envoyé'],
  devis: ['file', 'Devis'],
  diagnostic: ['radar', 'Diagnostic'],
  compte_rendu: ['cal', 'Compte rendu'],
  a_valider: ['flag', 'À valider'],
  autre: ['info', 'Autre'],
};

const date = (iso: string) =>
  new Date(iso).toLocaleDateString('fr-FR', { timeZone: 'Europe/Paris' });
const depassee = (s: SujetVue) => s.echeance !== null && Date.parse(s.echeance) < Date.now();
// The server only stores web addresses; checked again here because the link is clickable.
const lienWeb = (lien: string | null) => (lien && /^https?:\/\//i.test(lien) ? lien : null);
const qui = (s: SujetVue) => s.contact?.nom ?? s.entreprise?.nom ?? '';

// Ways to order the entries of the list; the treated ones keep their own order.
type Tri = 'priorite' | 'arrivee';
const TRIS: [Tri, string][] = [
  ['priorite', 'Priorité puis échéance'],
  ['arrivee', 'Plus récentes d’abord'],
];
const parEcheance = (a: SujetVue, b: SujetVue) => {
  if (a.echeance && b.echeance) return a.echeance.localeCompare(b.echeance);
  if (a.echeance) return -1;
  if (b.echeance) return 1;
  return b.createdAt.localeCompare(a.createdAt);
};
const parPriorite = (a: SujetVue, b: SujetVue) => b.priorite - a.priorite;
const TRIS_COMPARATEURS: Record<Tri, (a: SujetVue, b: SujetVue) => number> = {
  priorite: (a, b) => parPriorite(a, b) || parEcheance(a, b),
  arrivee: (a, b) => b.createdAt.localeCompare(a.createdAt),
};

// Urgency sections, by day in Paris: what is late, due today, due this week, later, or undated.
type Secteur = 'retard' | 'aujourdhui' | 'semaine' | 'plus_tard' | 'sans_echeance';
const SECTEURS: [Secteur, string][] = [
  ['retard', 'En retard'],
  ['aujourdhui', 'Aujourd’hui'],
  ['semaine', 'Cette semaine'],
  ['plus_tard', 'Plus tard'],
  ['sans_echeance', 'Sans échéance'],
];
const jourParis = (d: Date) => d.toLocaleDateString('en-CA', { timeZone: 'Europe/Paris' });
const secteurDe = (s: SujetVue, aujourdhui: string, fin: string): Secteur => {
  if (!s.echeance) return 'sans_echeance';
  const jour = jourParis(new Date(s.echeance));
  if (jour < aujourdhui) return 'retard';
  if (jour === aujourdhui) return 'aujourdhui';
  return jour <= fin ? 'semaine' : 'plus_tard';
};

// D'où vient l'entrée, dit en clair : plusieurs routines déposent des entrées sur une même réunion.
const PROVENANCES: Record<string, string> = {
  messagerie: 'Mail',
  agenda: 'Agenda',
  cerveau: 'Second cerveau',
  os: 'OS',
  site: 'Site web',
  'test-vma': 'Test de VMA',
  wispr: 'Wispr Flow',
  partenaire: 'Partenaire',
  linkedin: 'LinkedIn',
};
const provenance = (s: SujetVue): string => {
  if (s.type === 'compte_rendu' && s.origine === 'os') return 'Visio enregistrée';
  if (s.type === 'compte_rendu' && s.origine === 'agenda') return 'Réunion de l’agenda';
  return PROVENANCES[s.origine] ?? s.origine;
};

// What a batch did, as the pilot reads it: « 3 entrées classées sans suite. »
const BILANS: Record<LotAction['action'], [string, string]> = {
  sans_suite: ['classée sans suite', 'classées sans suite'],
  traite: ['traitée', 'traitées'],
  a_traiter: ['remise à traiter', 'remises à traiter'],
  modifier: ['modifiée', 'modifiées'],
};
const bilanLot = (n: number, action: LotAction['action']) =>
  n === 0
    ? 'Aucune entrée modifiée.'
    : `${n} ${n > 1 ? 'entrées' : 'entrée'} ${BILANS[action][n > 1 ? 1 : 0]}.`;

function Ligne({
  s,
  slug,
  on,
  coche,
  onOuvrir,
  onCocher,
}: {
  s: SujetVue;
  slug: string;
  on: boolean;
  // null : l'entrée ne se sélectionne pas (proposition à décider, entrée déjà close).
  coche: boolean | null;
  onOuvrir: () => void;
  onCocher: () => void;
}) {
  const [ico, libelle] = TYPES[s.type];
  return (
    <div className={`vq-item inbox-item ${on ? 'on' : ''}`}>
      {coche !== null ? (
        <input
          type="checkbox"
          aria-label={`Sélectionner : ${s.titre}`}
          checked={coche}
          onChange={onCocher}
        />
      ) : (
        <span className="inbox-case" />
      )}
      <button type="button" className="inbox-ouvrir" onClick={onOuvrir}>
        <div className="row1">
          <span className="inbox-type" title={libelle} aria-label={libelle}>
            <Icon name={ico} />
          </span>
          <b className="vq-titre">{s.titre}</b>
        </div>
        <div className="row1 inbox-badges">
          <span className="badge">{provenance(s)}</span>
          {s.type === 'compte_rendu' && s.compteRenduPrepare && (
            <span className="badge green">Compte rendu prêt à relire</span>
          )}
          {s.instance.slug !== slug && (
            <span
              className="badge badge-instance"
              style={{ borderColor: s.instance.couleur ?? undefined }}
            >
              {s.instance.nom}
            </span>
          )}
          <Jauge niveau={s.priorite} />
        </div>
        <small className="inbox-meta">
          {qui(s) && <span className="inbox-qui">{qui(s)}</span>}
          <span className="inbox-quand">
            {s.echeance && (
              <span className={`echeance ${depassee(s) ? 'red' : ''}`}>
                Échéance {date(s.echeance)} ·{' '}
              </span>
            )}
            arrivé le {date(s.createdAt)}
          </span>
        </small>
      </button>
    </div>
  );
}

// Gauge of the priority: five segments from green (1, not urgent) to red (5, urgent); the lit ones
// are the priority, the others stay grey.
function Jauge({ niveau }: { niveau: number }) {
  return (
    <span
      className="inbox-jauge"
      role="img"
      aria-label={`Priorité ${niveau} sur 5`}
      title={`Priorité ${niveau} sur 5`}
    >
      {[1, 2, 3, 4, 5].map((n) => (
        <span
          key={n}
          className="inbox-jauge-case"
          style={n <= niveau ? { background: `hsl(${120 - (n - 1) * 30} 60% 42%)` } : undefined}
        />
      ))}
    </span>
  );
}

// Priority and due date of an entry: shown as they are, changed through the pencil only.
function Reglages({
  s,
  onModifier,
}: {
  s: SujetVue;
  onModifier: (modif: { echeance?: string | null; priorite?: number }) => void;
}) {
  const [ouvert, setOuvert] = useState(false);
  const [jour, setJour] = useState(s.echeance ? jourParis(new Date(s.echeance)) : '');
  return (
    <div className="inbox-reglages">
      <div className="row" style={{ gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
        <span className="small muted">Priorité</span>
        <Jauge niveau={s.priorite} />
        <button
          className="btn sm"
          aria-expanded={ouvert}
          aria-label="Modifier l’échéance et la priorité"
          title="Modifier l’échéance et la priorité"
          onClick={() => setOuvert(!ouvert)}
        >
          <Icon name="edit" />
        </button>
      </div>
      {ouvert && (
        <div className="row" style={{ gap: 8, flexWrap: 'wrap', marginTop: 8 }}>
          <label className="field">
            <span>Échéance</span>
            <input
              className="input"
              type="date"
              value={jour}
              onChange={(e) => {
                setJour(e.target.value);
                // Noon, local time: the day stays the same wherever the server runs.
                onModifier({
                  echeance: e.target.value
                    ? new Date(`${e.target.value}T12:00:00`).toISOString()
                    : null,
                });
              }}
            />
          </label>
          <label className="field">
            <span>Priorité (5 = la plus haute)</span>
            <select
              className="input"
              value={s.priorite}
              onChange={(e) => onModifier({ priorite: Number(e.target.value) })}
            >
              {[1, 2, 3, 4, 5].map((n) => (
                <option key={n} value={n}>
                  {n}
                </option>
              ))}
            </select>
          </label>
        </div>
      )}
    </div>
  );
}

// Livres blancs proposés, dans l'ordre de la série (mêmes numéros que le serveur).
const LIVRES_BLANCS = [
  [1, 'n° 1 · Le second cerveau'],
  [2, 'n° 2 · Vous avez essayé ChatGPT. Et après ?'],
] as const;

// Envoi direct au demandeur : un premier clic prépare, le second confirme (rien ne part avant).
function EnvoiLivreBlanc({
  destinataire,
  onEnvoyer,
}: {
  destinataire: string;
  onEnvoyer: (numero: 1 | 2) => void;
}) {
  const [numero, setNumero] = useState<1 | 2>(1);
  const [confirmer, setConfirmer] = useState(false);
  return (
    <div className="decision" style={{ marginBottom: 12 }}>
      <select
        className="input"
        aria-label="Livre blanc à envoyer"
        value={numero}
        onChange={(e) => {
          setNumero(Number(e.target.value) === 2 ? 2 : 1);
          setConfirmer(false);
        }}
      >
        {LIVRES_BLANCS.map(([n, titre]) => (
          <option key={n} value={n}>
            {titre}
          </option>
        ))}
      </select>
      {confirmer ? (
        <>
          <span className="small">
            Envoyer le livre blanc n° {numero} à {destinataire} ?
          </span>
          <button
            className="btn go"
            onClick={() => {
              setConfirmer(false);
              onEnvoyer(numero);
            }}
          >
            <Icon name="send" />
            Confirmer l’envoi
          </button>
          <button className="btn" onClick={() => setConfirmer(false)}>
            Annuler
          </button>
        </>
      ) : (
        <button className="btn" onClick={() => setConfirmer(true)}>
          <Icon name="send" />
          Envoyer le livre blanc
        </button>
      )}
    </div>
  );
}

function AttributionReunion({
  slug,
  s,
  onAttribuer,
  onClore,
}: {
  slug: string;
  s: SujetVue;
  onAttribuer: (corps: {
    contactId: string | null;
    entrepriseId: string | null;
    critique: boolean;
  }) => void;
  onClore: () => void;
}) {
  const reunion = s.reunion;
  const [q, setQ] = useState('');
  const [trouves, setTrouves] = useState<{ cle: string; libelle: string }[]>([]);
  const [choix, setChoix] = useState(
    s.contact ? `contact:${s.contact.id}` : s.entreprise ? `entreprise:${s.entreprise.id}` : '',
  );
  const [critique, setCritique] = useState(reunion?.critique ?? false);
  useEffect(() => {
    const terme = q.trim();
    if (terme.length < 2) return;
    let actuel = true;
    void Promise.all([fetchContacts(slug, terme), fetchEntreprises(slug, terme)]).then(
      ([contacts, entreprises]) => {
        if (!actuel) return;
        setTrouves([
          ...contacts.map((c) => ({ cle: `contact:${c.id}`, libelle: `Contact : ${c.nom}` })),
          ...entreprises.map((e) => ({
            cle: `entreprise:${e.id}`,
            libelle: `Entreprise : ${e.nom}`,
          })),
        ]);
      },
      () => undefined,
    );
    return () => {
      actuel = false;
    };
  }, [q, slug]);
  if (!reunion) return null;
  const actuel = s.contact
    ? [{ cle: `contact:${s.contact.id}`, libelle: `Contact : ${s.contact.nom}` }]
    : s.entreprise
      ? [{ cle: `entreprise:${s.entreprise.id}`, libelle: `Entreprise : ${s.entreprise.nom}` }]
      : [];
  const options = [...actuel, ...trouves.filter((t) => !actuel.some((a) => a.cle === t.cle))];
  const valider = () => {
    const [genre, id] = choix.split(':');
    onAttribuer({
      contactId: genre === 'contact' && id ? id : null,
      entrepriseId: genre === 'entreprise' && id ? id : null,
      critique,
    });
  };
  return (
    <div className="stack" style={{ marginBottom: 12 }}>
      {reunion.dejaRelie && (
        <div className="alert">
          Compte rendu trouvé dans Wispr Flow : cette entrée n’est peut-être plus nécessaire.{' '}
          <button className="btn" onClick={onClore}>
            Clore
          </button>
        </div>
      )}
      {reunion.participants.length > 0 && (
        <div className="small muted">Participants : {reunion.participants.join(', ')}</div>
      )}
      <div className="decision">
        <input
          className="input"
          aria-label="Rechercher un contact ou une entreprise"
          placeholder="Rechercher un contact ou une entreprise"
          value={q}
          onChange={(e) => setQ(e.target.value)}
        />
        <select
          className="input"
          aria-label="Rattacher à"
          value={choix}
          onChange={(e) => setChoix(e.target.value)}
        >
          <option value="">Aucun rattachement</option>
          {options.map((o) => (
            <option key={o.cle} value={o.cle}>
              {o.libelle}
            </option>
          ))}
        </select>
      </div>
      <label className="small">
        <input type="checkbox" checked={critique} onChange={(e) => setCritique(e.target.checked)} />{' '}
        Réunion critique : garder le transcript complet
        {reunion.transcriptStocke && ' (déjà conservé)'}
      </label>
      <div>
        <button className="btn go" onClick={valider}>
          Enregistrer le rattachement
        </button>
      </div>
    </div>
  );
}

function Detail({
  slug,
  s,
  onTraite,
  onSansSuite,
  onRemettre,
  onTache,
  onModifier,
  onLivreBlanc,
  onRepondre,
  onTransfere,
  onReunion,
  onCompteRendu,
}: {
  slug: string;
  s: SujetVue;
  onCompteRendu: (
    corps: CorpsAcquittement | { eventId?: string; texte: string },
  ) => void | Promise<unknown>;
  onReunion: (corps: {
    contactId: string | null;
    entrepriseId: string | null;
    critique: boolean;
  }) => void;
  onTraite: () => void;
  onSansSuite: () => void;
  onRemettre: () => void;
  onTache: () => void;
  onModifier: (modif: { echeance?: string | null; priorite?: number }) => void;
  onLivreBlanc: (numero: 1 | 2) => void;
  onRepondre: (reponse: { sujet: string; corps: string }) => Promise<unknown>;
  onTransfere: (cibleSlug: string) => void;
}) {
  const [reponse, setReponse] = useState(false);
  return (
    <div className="panel inbox-detail">
      <div className="panel-h">
        <h2>{s.titre}</h2>
        <span className="badge">{TYPES[s.type][1]}</span>
        <span className="badge">{provenance(s)}</span>
        <PastilleInstance
          slug={slug}
          instance={s.instance}
          objet={{ type: 'sujet', id: s.id }}
          onTransfere={(cible) => onTransfere(cible)}
        />
      </div>
      <div className="panel-b">
        <div className="meta-row" style={{ marginBottom: 12 }}>
          {qui(s) && (
            <span>
              {s.contact ? 'Contact' : 'Entreprise'} : <b>{qui(s)}</b>
            </span>
          )}
          {s.echeance && (
            <span className={depassee(s) ? 'red' : ''}>
              Échéance : <b>{date(s.echeance)}</b>
            </span>
          )}
          <span>
            Arrivé le <b>{date(s.createdAt)}</b>
          </span>
        </div>
        {/* Le dossier d'un rendez-vous reprend le résumé en entier : l'extrait tronqué ferait doublon. */}
        {s.resume && !s.compteRenduPrepare?.dossier && (
          <p style={{ whiteSpace: 'pre-line' }}>{s.resume}</p>
        )}
        {s.contenu && (
          <details className="inbox-contenu">
            <summary>Lire le message entier</summary>
            <pre className="reponse-texte">{s.contenu}</pre>
          </details>
        )}
        {s.statut === 'a_traiter' && s.reunion && (
          <AttributionReunion
            key={`reunion-${s.id}`}
            slug={s.instance.slug}
            s={s}
            onAttribuer={onReunion}
            onClore={onTraite}
          />
        )}
        {s.statut === 'a_traiter' &&
          s.type === 'compte_rendu' &&
          (s.compteRenduPrepare?.dossier ? (
            <DossierRendezVous
              key={`dossier-${s.id}`}
              slug={s.instance.slug}
              s={s}
              onAcquitter={onCompteRendu}
            />
          ) : (
            <CompteRendu
              key={`compte-rendu-${s.id}`}
              slug={s.instance.slug}
              s={s}
              onEnregistrer={(corps) => void onCompteRendu(corps)}
            />
          ))}
        {s.statut === 'a_traiter' && s.type !== 'a_valider' && (
          <Reglages key={`reglages-${s.id}`} s={s} onModifier={onModifier} />
        )}
        {s.statut === 'a_traiter' && s.livreBlanc && (
          <EnvoiLivreBlanc
            key={`livre-blanc-${s.id}`}
            destinataire={s.livreBlanc.email}
            onEnvoyer={onLivreBlanc}
          />
        )}
        {s.statut === 'a_traiter' && s.reponsePreparee && (
          <ReponsePreparee
            key={`reponse-preparee-${s.id}`}
            reponse={s.reponsePreparee}
            partage={s.partage !== null}
          />
        )}
        {s.statut === 'a_traiter' && s.type === 'mail_a_repondre' && (
          <ReponseCampagneCarte key={`reponse-${s.id}`} slug={s.instance.slug} sujetId={s.id} />
        )}
        {s.statut === 'a_traiter' && s.partage && reponse && (
          <MessagePartage
            key={`reponse-partage-${s.id}`}
            slug={s.instance.slug}
            enReponseA={s.partage.chemin}
            sujetInitial={
              s.reponsePreparee?.objet ??
              `Re : ${s.titre.replace(/^((Répondre à|Lire le message de) Christophe|.+ demande) : /, '')}`
            }
            corpsInitial={s.reponsePreparee?.texte ?? ''}
            deposer={onRepondre}
            onDepose={() => undefined}
            onFerme={() => setReponse(false)}
          />
        )}
        <div className="decision">
          {lienWeb(s.lien) && (
            <a className="btn" href={lienWeb(s.lien) ?? undefined} target="_blank" rel="noreferrer">
              <Icon name="search" />
              Ouvrir la source
            </a>
          )}
          {s.statut === 'a_traiter' ? (
            <>
              <button className="btn go" onClick={onTache}>
                <Icon name="check" />
                Transformer en tâche
              </button>
              {s.partage && (
                <button className="btn" onClick={() => setReponse(true)}>
                  Répondre
                </button>
              )}
              <button className="btn" onClick={onTraite}>
                Marquer comme traité
              </button>
              <button className="btn" onClick={onSansSuite}>
                Classer sans suite
              </button>
            </>
          ) : (
            <>
              {s.tacheId && (
                <a className="btn" href={`#/${s.instance.slug}/taches`}>
                  Voir la tâche
                </a>
              )}
              {s.type !== 'a_valider' && (
                <button className="btn" onClick={onRemettre}>
                  Remettre à traiter
                </button>
              )}
            </>
          )}
        </div>
      </div>
    </div>
  );
}

// Runs the Inbox routine on demand and follows it until it ends. Only one run at a time: the
// button stays off while an execution is open, including one started from the Routines screen.
function MiseAJour({
  slug,
  routine,
  onFini,
}: {
  slug: string;
  routine: RoutineInfo;
  onFini: (e: Execution) => void;
}) {
  const [execution, setExecution] = useState<Execution | null>(routine.derniere);
  const [error, setError] = useState<string | null>(null);
  const idOuverte = execution && OUVERTE.has(execution.statut) ? execution.id : null;

  useEffect(() => {
    if (!idOuverte) return;
    const timer = setInterval(() => {
      fetchExecution(slug, idOuverte).then(
        (e) => {
          setExecution(e);
          if (!OUVERTE.has(e.statut)) {
            clearInterval(timer);
            onFini(e);
          }
        },
        (e: unknown) => {
          clearInterval(timer);
          setError(e instanceof Error ? e.message : String(e));
        },
      );
    }, 2000);
    return () => clearInterval(timer);
  }, [slug, idOuverte, onFini]);

  const lancer = () => {
    setError(null);
    lancerRoutine(slug, routine.cle).then(setExecution, (e: unknown) =>
      setError(e instanceof Error ? e.message : String(e)),
    );
  };
  const enCours = idOuverte !== null;
  // Le Mac dort ou Claude est déconnecté : la demande peut attendre des heures.
  const attend =
    execution?.statut === 'demandee' &&
    Date.now() - Date.parse(execution.createdAt) > ATTENTE_NORMALE_MS;
  const { deBoite } = useLibelles();
  const nom = attend
    ? 'En attente du Mac ou de Claude : la mise à jour partira toute seule.'
    : enCours
      ? 'Mise à jour en cours…'
      : `Mettre à jour ${deBoite}`;

  return (
    <>
      <button
        className={`btn carre ${enCours && !attend ? 'tourne' : ''}`}
        aria-label={nom}
        title={nom}
        disabled={!routine.actif || enCours}
        onClick={lancer}
      >
        <Icon name="refresh" />
      </button>
      {!routine.actif && <span className="hint">Routine en pause</span>}
      {error && (
        <span className="small" style={{ color: 'var(--red)' }}>
          {error}
        </span>
      )}
    </>
  );
}

// Entry typed by hand.
function Formulaire({
  slug,
  onFermer,
  onAjoute,
}: {
  slug: string;
  onFermer: () => void;
  onAjoute: () => void;
}) {
  const { aBoite } = useLibelles();
  const [titre, setTitre] = useState('');
  const [resume, setResume] = useState('');
  const [jour, setJour] = useState('');
  const [priorite, setPriorite] = useState(PRIORITE_DEFAUT);
  const [error, setError] = useState<string | null>(null);

  const fermer = () => {
    onFermer();
    setTitre('');
    setResume('');
    setJour('');
    setPriorite(PRIORITE_DEFAUT);
    setError(null);
  };
  const envoyer = () => {
    setError(null);
    ajouterSujet(slug, {
      titre: titre.trim(),
      resume: resume.trim() || undefined,
      // Noon, local time: the day stays the same wherever the server runs.
      echeance: jour ? new Date(`${jour}T12:00:00`).toISOString() : undefined,
      priorite,
    }).then(
      () => {
        fermer();
        onAjoute();
      },
      (e: unknown) => setError(e instanceof Error ? e.message : String(e)),
    );
  };

  return (
    <>
      <label className="field">
        <span>Sujet</span>
        <input className="input" value={titre} onChange={(e) => setTitre(e.target.value)} />
      </label>
      <label className="field">
        <span>Détail (facultatif)</span>
        <textarea
          className="input"
          rows={3}
          value={resume}
          onChange={(e) => setResume(e.target.value)}
        />
      </label>
      <label className="field">
        <span>Échéance (facultatif)</span>
        <input
          className="input"
          type="date"
          value={jour}
          onChange={(e) => setJour(e.target.value)}
        />
      </label>
      <label className="field">
        <span>Priorité (5 = la plus haute)</span>
        <select
          className="input"
          value={priorite}
          onChange={(e) => setPriorite(Number(e.target.value))}
        >
          {[1, 2, 3, 4, 5].map((n) => (
            <option key={n} value={n}>
              {n}
            </option>
          ))}
        </select>
      </label>
      {error && (
        <span className="small" style={{ color: 'var(--red)' }}>
          {error}
        </span>
      )}
      <div className="row" style={{ gap: 8 }}>
        <button className="btn sm primary" disabled={!titre.trim()} onClick={envoyer}>
          Ajouter {aBoite}
        </button>
        <button className="btn sm" onClick={fermer}>
          Annuler
        </button>
      </div>
    </>
  );
}

const EN_ATTENTE = new Set(['attente_claude', 'en_cours']);

// Entry prepared with Claude: the pilot says it in their own words, the workstation's runner has
// Claude answer (a question and/or the prepared entry), and nothing is added before the pilot's
// click.
function AvecClaude({
  slug,
  onFermer,
  onAjoute,
}: {
  slug: string;
  onFermer: () => void;
  onAjoute: () => void;
}) {
  const { aBoite } = useLibelles();
  const [echange, setEchange] = useState<EchangeAjout | null>(null);
  const [texte, setTexte] = useState('');
  const [error, setError] = useState<string | null>(null);
  const erreur = (e: unknown) => setError(e instanceof Error ? e.message : String(e));
  const idAttente = echange && EN_ATTENTE.has(echange.statut) ? echange.id : null;

  useEffect(() => {
    if (!idAttente) return;
    const timer = setInterval(() => {
      fetchEchange(slug, idAttente).then(setEchange, (e: unknown) => {
        clearInterval(timer);
        erreur(e);
      });
    }, 2000);
    return () => clearInterval(timer);
  }, [slug, idAttente]);

  const envoyer = () => {
    const t = texte.trim();
    if (!t) return;
    setError(null);
    (echange ? repondreEchange(slug, echange.id, t) : ouvrirEchange(slug, t)).then((e) => {
      setEchange(e);
      setTexte('');
    }, erreur);
  };
  const ajouter = () => {
    if (!echange) return;
    setError(null);
    ajouterDepuisEchange(slug, echange.id).then(onAjoute, erreur);
  };
  const annuler = () => {
    if (echange && (EN_ATTENTE.has(echange.statut) || echange.statut === 'attente_pilote')) {
      void annulerEchange(slug, echange.id).catch(() => undefined);
    }
    onFermer();
  };

  const attente = idAttente !== null;
  const sansReponse =
    echange?.statut === 'attente_claude' &&
    Date.now() - new Date(echange.demandeAt).getTime() > SANS_REPONSE_MS;
  const b = echange?.brouillon;
  return (
    <>
      {echange && (
        <div className="chat-ajout" aria-live="polite">
          {echange.messages.map((m) => (
            <p key={m.at + m.de} className={`chat-msg ${m.de}`}>
              {m.texte}
            </p>
          ))}
          {attente && (
            <p className="chat-msg claude muted">
              {echange.statut === 'en_cours' ? 'Claude réfléchit…' : 'Transmis à Claude…'}
            </p>
          )}
        </div>
      )}
      {b && (
        <div className="chat-brouillon">
          <span className="small muted">Entrée préparée</span>
          <div className="row1">
            <span className="inbox-type" title={TYPES[b.type][1]}>
              <Icon name={TYPES[b.type][0]} />
            </span>
            <b>{b.titre}</b>
            <span className="badge">{TYPES[b.type][1]}</span>
          </div>
          {b.echeance && <small>Échéance {date(b.echeance)}</small>}
          {b.resume && <p style={{ whiteSpace: 'pre-line', margin: 0 }}>{b.resume}</p>}
        </div>
      )}
      {sansReponse && (
        <span className="small" style={{ color: 'var(--red)' }}>
          L'exécuteur ne répond pas : vérifiez qu'il tourne sur l'ordinateur, ou passez par le
          formulaire.
        </span>
      )}
      {(error ?? echange?.erreur) && (
        <span className="small" style={{ color: 'var(--red)' }}>
          {error ?? echange?.erreur}
        </span>
      )}
      <label className="field">
        <span>{echange ? 'Votre réponse' : 'Que faut-il ajouter ?'}</span>
        <textarea
          className="input"
          rows={2}
          value={texte}
          disabled={attente}
          placeholder={echange ? '' : 'Ex. : faire le devis pour la société X avant jeudi'}
          onChange={(e) => setTexte(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.shiftKey) {
              e.preventDefault();
              envoyer();
            }
          }}
        />
      </label>
      <div className="row" style={{ gap: 8 }}>
        <button className="btn sm" disabled={attente || !texte.trim()} onClick={envoyer}>
          Envoyer à Claude
        </button>
        <button
          className="btn sm primary"
          disabled={!b || echange?.statut !== 'attente_pilote'}
          onClick={ajouter}
        >
          Ajouter {aBoite}
        </button>
        <button className="btn sm" onClick={annuler}>
          Annuler
        </button>
      </div>
    </>
  );
}

// Adding an entry: each time, the pilot picks Claude (said in their own words) or the form. It lands
// in this instance's Inbox; the Inbox routine notes it in the second brain at its next run.
function Ajout({
  slug,
  ouvert,
  onFermer,
  onAjoute,
}: {
  slug: string;
  ouvert: boolean;
  onFermer: () => void;
  onAjoute: () => void;
}) {
  const [mode, setMode] = useState<'claude' | 'formulaire'>('claude');
  if (!ouvert) return null;
  const fermer = () => {
    setMode('claude');
    onFermer();
  };
  const ajoute = () => {
    fermer();
    onAjoute();
  };
  return (
    <div className="panel stack" style={{ gap: 8, flexBasis: '100%' }}>
      <div className="row" role="group" aria-label="Mode d'ajout" style={{ gap: 6 }}>
        <button
          className={`chip ${mode === 'claude' ? 'on' : ''}`}
          aria-pressed={mode === 'claude'}
          onClick={() => setMode('claude')}
        >
          Avec Claude
        </button>
        <button
          className={`chip ${mode === 'formulaire' ? 'on' : ''}`}
          aria-pressed={mode === 'formulaire'}
          onClick={() => setMode('formulaire')}
        >
          Formulaire
        </button>
      </div>
      {mode === 'claude' ? (
        <AvecClaude slug={slug} onFermer={fermer} onAjoute={ajoute} />
      ) : (
        <Formulaire slug={slug} onFermer={fermer} onAjoute={() => onAjoute()} />
      )}
    </div>
  );
}

// The Inbox: what to handle, per instance. In Mon activité it also gathers the active mandates;
// every action goes to the subject's own instance.
export function Inbox({
  slug,
  onChange,
  ajoutOuvert = false,
  onAjoutFerme = () => undefined,
  pasAPas = false,
  entete,
  linkedin = false,
}: {
  slug: string;
  onChange?: () => void;
  ajoutOuvert?: boolean;
  onAjoutFerme?: () => void;
  // Subject by subject mode, started by the button beside the « + » of the header.
  pasAPas?: boolean;
  // Slots of the page header, where the update button and the mandate filter are shown.
  entete?: { droite: HTMLElement | null };
  // Mon activité : bouton qui lit les messages LinkedIn reçus (notifications rangées dans Gmail).
  linkedin?: boolean;
}) {
  const { essentiel } = useLibelles();
  const [filtre, setFiltre] = useState<Filtre>('tout');
  const [list, setList] = useState<SujetVue[] | null>(null);
  const [sel, setSel] = useState<string | null>(null);
  const [mandat, setMandat] = useState('');
  const [secteur, setSecteur] = useState<Secteur | null>(null);
  const [tri, setTri] = useState<Tri>('priorite');
  const [message, setMessage] = useState<string | null>(null);
  const [edition, setEdition] = useState<SujetVue | null>(null);
  const [selection, setSelection] = useState<ReadonlySet<string>>(new Set());
  // Entries the last batch closed: what « Annuler » puts back to handle.
  const [annulable, setAnnulable] = useState<string[] | null>(null);
  const [lotEnCours, setLotEnCours] = useState(false);
  // No button when the instance has no Inbox routine (or the routines cannot be read).
  const [routine, setRoutine] = useState<RoutineInfo | null>(null);

  const load = useCallback(() => {
    fetchInbox(slug, filtre).then(setList, (e: unknown) => setMessage(String(e)));
  }, [slug, filtre]);
  useEffect(load, [load]);
  useEffect(() => {
    fetchRoutines(slug).then(
      (rs) => setRoutine(rs.find((r) => r.cle === 'inbox') ?? null),
      () => setRoutine(null),
    );
  }, [slug]);

  const fini = useCallback(() => {
    load();
    onChange?.();
  }, [load, onChange]);

  const instances = [...new Map((list ?? []).map((s) => [s.instance.slug, s.instance])).values()];
  const ensemble = instances.some((i) => i.slug !== slug);
  const maintenant = Date.now();
  const aujourdhui = jourParis(new Date(maintenant));
  const fin = jourParis(new Date(maintenant + 6 * 86_400_000));
  // Closed entries (handled or filed away) keep the server order and are not selected.
  const clos = filtre === 'traites' || filtre === 'sans_suite';
  const parMandat = (list ?? [])
    .filter((s) => !mandat || s.instance.slug === mandat)
    .sort(clos ? () => 0 : TRIS_COMPARATEURS[tri]);
  const compteurs = Object.fromEntries(
    SECTEURS.map(([k]) => [k, parMandat.filter((s) => secteurDe(s, aujourdhui, fin) === k).length]),
  ) as Record<Secteur, number>;
  // Treated subjects keep their order, as a single list.
  const visibles =
    secteur && !clos
      ? parMandat.filter((s) => secteurDe(s, aujourdhui, fin) === secteur)
      : parMandat;
  const groupes = clos
    ? [{ cle: null, titre: null, items: visibles }]
    : SECTEURS.map(([cle, titre]) => ({
        cle,
        titre,
        items: visibles.filter((s) => secteurDe(s, aujourdhui, fin) === cle),
      })).filter((g) => g.items.length > 0);
  const choisi = visibles.find((s) => s.id === sel) ?? visibles[0];
  const position = Math.max(
    0,
    visibles.findIndex((s) => s.id === choisi?.id),
  );

  const apres = (texte: string | null) => {
    setAnnulable(null);
    setMessage(texte);
    load();
    onChange?.();
  };
  const erreur = (e: unknown) => setMessage(e instanceof Error ? e.message : String(e));
  const agir = (p: Promise<unknown>, texte: string) => p.then(() => apres(texte), erreur);

  const selectionnables = clos ? [] : visibles.filter((s) => s.type !== 'a_valider');
  // What is hidden by a filter is never acted on, even if it was ticked before.
  const choisis = selectionnables.filter((s) => selection.has(s.id)).map((s) => s.id);
  const basculer = (id: string) => {
    const suite = new Set(selection);
    if (!suite.delete(id)) suite.add(id);
    setSelection(suite);
  };
  const lot = (ids: string[], action: LotAction) => {
    setLotEnCours(true);
    void lotInbox(slug, ids, action)
      .then((r) => {
        const refus = r.refuses.length
          ? ` ${r.refuses.length} non modifiée${r.refuses.length > 1 ? 's' : ''} : ${r.refuses[0]?.raison ?? ''}`
          : '';
        apres(`${bilanLot(r.faits.length, action.action)}${refus}`);
        setSelection(new Set());
        const annule = action.action === 'traite' || action.action === 'sans_suite';
        setAnnulable(annule && r.faits.length ? r.faits : null);
      }, erreur)
      .finally(() => setLotEnCours(false));
  };

  const detail = () => {
    if (!choisi) return null;
    const s = choisi;
    // Pending or decided, a proposal shows its own content and decision.
    if (s.type === 'a_valider' && s.proposition) {
      return (
        <PropositionDetail
          p={s.proposition}
          onDecide={(d, contenu) =>
            void decider(s.instance.slug, s.proposition?.id ?? '', d, contenu).then(
              (p) =>
                apres(
                  p.statut === 'echec'
                    ? `Échec : ${(p.resultat as { erreur?: string } | null)?.erreur ?? ''}`
                    : d === 'ecarter'
                      ? 'Écarté.'
                      : 'Validé.',
                ),
              erreur,
            )
          }
        />
      );
    }
    return (
      <Detail
        slug={slug}
        s={s}
        onTransfere={(cible) => apres(`Entrée transférée vers ${cible}.`)}
        onTraite={() => void agir(marquerSujetTraite(s.instance.slug, s.id), 'Traité.')}
        onSansSuite={() => lot([s.id], { action: 'sans_suite' })}
        onRemettre={() => void agir(remettreSujet(s.instance.slug, s.id), 'Remis à traiter.')}
        onTache={() => setEdition(s)}
        onLivreBlanc={(numero) =>
          void envoyerLivreBlanc(s.instance.slug, s.id, numero).then(
            (r) =>
              apres(
                'simulation' in r
                  ? r.message
                  : `Livre blanc n° ${numero} envoyé à ${s.livreBlanc?.email ?? ''}.`,
              ),
            erreur,
          )
        }
        onRepondre={(r) =>
          repondreSujet(s.instance.slug, s.id, r).then(() => apres('Réponse déposée à Christophe.'))
        }
        onModifier={(modif) =>
          void agir(modifierSujet(s.instance.slug, s.id, modif), 'Entrée modifiée.')
        }
        onCompteRendu={(corps) =>
          agir(
            compteRenduSujet(s.instance.slug, s.id, corps),
            'Compte rendu enregistré dans le rendez-vous.',
          )
        }
        onReunion={(corps) =>
          void agir(attribuerReunionSujet(s.instance.slug, s.id, corps), 'Réunion rattachée.')
        }
      />
    );
  };

  return (
    <div className="vq">
      <div className="panel">
        <div className="vq-filter inbox-filtres">
          <select
            className="input inbox-type"
            aria-label="Type d'entrée"
            value={filtre}
            onChange={(e) => {
              setFiltre(e.target.value as Filtre);
              setSelection(new Set());
              setAnnulable(null);
              setSecteur(null);
              setSel(null);
            }}
          >
            {FILTRES.map(([f, l]) => (
              <option key={f} value={f}>
                {l}
              </option>
            ))}
          </select>
          <Ajout
            slug={slug}
            ouvert={ajoutOuvert}
            onFermer={onAjoutFerme}
            onAjoute={() =>
              apres(
                `Entrée ajoutée. Elle sera notée dans le second cerveau à la prochaine mise à jour ${essentiel ? 'de « À traiter »' : 'de l’Inbox'}.`,
              )
            }
          />
          {routine && <MiseAJour slug={slug} routine={routine} onFini={fini} />}
          {linkedin && (
            <button
              className="btn sm"
              title="Lire les nouveaux messages LinkedIn"
              onClick={() => {
                void actualiserLinkedin(slug).then(
                  (r) =>
                    apres(
                      r.nouveaux
                        ? `${r.nouveaux} nouveau${r.nouveaux > 1 ? 'x' : ''} message${r.nouveaux > 1 ? 's' : ''} LinkedIn ajouté${r.nouveaux > 1 ? 's' : ''}.`
                        : 'Aucun nouveau message LinkedIn.',
                    ),
                  erreur,
                );
              }}
            >
              Messages LinkedIn
            </button>
          )}
          {linkedin && (list ?? []).some((s) => s.messageALire) && (
            <button
              className="btn sm"
              title="Ouvrir LinkedIn dans votre Chrome et lire le texte des messages reçus"
              onClick={() => {
                void lancerRoutine(slug, 'linkedin').then(
                  () =>
                    apres(
                      'Lecture lancée : le texte des messages sera ajouté dans quelques minutes, Chrome doit être ouvert sur votre Mac.',
                    ),
                  erreur,
                );
              }}
            >
              Lire sur LinkedIn
            </button>
          )}
        </div>
        {/* The mandate filter sits in the page header, beside the title. */}
        {entete?.droite &&
          ensemble &&
          createPortal(
            <select
              className="input inbox-mandat"
              aria-label="Mandat"
              value={mandat}
              onChange={(e) => setMandat(e.target.value)}
            >
              <option value="">Tous</option>
              {instances.map((i) => (
                <option key={i.slug} value={i.slug}>
                  {i.nom}
                </option>
              ))}
            </select>,
            entete.droite,
          )}
        {!clos && !pasAPas && (
          <PaquetsTri
            slug={slug}
            recharge={list}
            onChange={fini}
            onOuvrir={(id) => {
              setSecteur(null);
              setSel(id);
            }}
          />
        )}
        {!clos && (
          <div className="inbox-compteurs" role="group" aria-label="Urgences">
            {SECTEURS.map(([k, libelle]) => (
              <button
                key={k}
                className={`chip ${secteur === k ? 'on' : ''} ${k === 'retard' && compteurs[k] ? 'alerte' : ''} ${compteurs[k] ? '' : 'vide'}`}
                aria-pressed={secteur === k}
                onClick={() => {
                  setSecteur(secteur === k ? null : k);
                  setSel(null);
                }}
              >
                {libelle} <b>{compteurs[k]}</b>
              </button>
            ))}
            <select
              className="input inbox-tri"
              aria-label="Trier les entrées"
              value={tri}
              onChange={(e) => setTri(e.target.value as Tri)}
            >
              {TRIS.map(([k, libelle]) => (
                <option key={k} value={k}>
                  {libelle}
                </option>
              ))}
            </select>
          </div>
        )}
        {choisis.length > 0 && !pasAPas && (
          <BarreLot
            nombre={choisis.length}
            total={selectionnables.length}
            occupe={lotEnCours}
            onAction={(action) => lot(choisis, action)}
            onToutSelectionner={() => setSelection(new Set(selectionnables.map((s) => s.id)))}
            onVider={() => setSelection(new Set())}
          />
        )}
        <div className="vq-list">
          {visibles.length && !clos && pasAPas ? (
            <div className="inbox-pas">
              <button
                className="btn sm"
                disabled={position <= 0}
                onClick={() => setSel(visibles[position - 1]?.id ?? null)}
              >
                ‹ Précédent
              </button>
              <span className="small muted">
                {position + 1} / {visibles.length}
              </span>
              <button
                className="btn sm"
                disabled={position >= visibles.length - 1}
                onClick={() => setSel(visibles[position + 1]?.id ?? null)}
              >
                Suivant ›
              </button>
            </div>
          ) : null}
          {visibles.length ? (
            !clos && pasAPas ? null : (
              groupes.map((g) => (
                <section key={g.cle ?? 'liste'} className="inbox-groupe">
                  {g.titre && (
                    <h3 className="inbox-section">
                      {g.titre} <span className="muted">{g.items.length}</span>
                    </h3>
                  )}
                  {g.items.map((s) => (
                    <Ligne
                      key={s.id}
                      s={s}
                      slug={slug}
                      on={s.id === choisi?.id}
                      coche={
                        clos || s.type === 'a_valider' || s.statut !== 'a_traiter'
                          ? null
                          : selection.has(s.id)
                      }
                      onOuvrir={() => setSel(s.id)}
                      onCocher={() => basculer(s.id)}
                    />
                  ))}
                </section>
              ))
            )
          ) : (
            <div className="empty">
              {list === null ? (
                ''
              ) : filtre === 'traites' ? (
                'Aucun sujet traité pour l’instant.'
              ) : filtre === 'sans_suite' ? (
                'Aucune entrée classée sans suite.'
              ) : list.length > 0 || filtre !== 'tout' || mandat || secteur ? (
                'Aucun sujet dans cette sélection. Essaie un autre filtre.'
              ) : (
                <div className="inbox-sereine">
                  <Icon name="check" />
                  <h2>Tout est à jour.</h2>
                  <p>Rien à traiter. La prochaine routine déposera les nouveaux sujets.</p>
                  <a className="btn primary" href={`#/${slug}/prospection`}>
                    Prospecter
                  </a>
                </div>
              )}
            </div>
          )}
        </div>
      </div>
      <div>
        {message && (
          <p className="small muted inbox-message">
            {message}
            {annulable && (
              <button
                className="btn sm"
                disabled={lotEnCours}
                onClick={() => lot(annulable, { action: 'a_traiter' })}
              >
                Annuler
              </button>
            )}
          </p>
        )}
        {!pasAPas && (
          <Assistant
            slug={slug}
            ids={
              choisis.length
                ? choisis
                : visibles.flatMap((s) => (s.type === 'a_valider' ? [] : s.id))
            }
            selection={choisis.length > 0}
            entree={
              choisi && choisi.type !== 'a_valider' ? { id: choisi.id, titre: choisi.titre } : null
            }
            onApplique={(bilan, defaire) => {
              apres(bilan);
              setSelection(new Set());
              setAnnulable(defaire.length ? defaire : null);
            }}
          />
        )}
        {detail()}
      </div>
      {edition && (
        <EditionTache
          tache={null}
          hubspot={false}
          slug={edition.instance.slug}
          initial={{ titre: edition.titre, echeance: edition.echeance, contact: edition.contact }}
          onClose={() => setEdition(null)}
          onSave={async (saisie) => {
            // Where the task goes is the server's rule (HubSpot when connected), not a choice
            // here: an undefined field is left out of the request.
            const champs = { ...saisie, hubspot: undefined };
            const r = await sujetEnTache(edition.instance.slug, edition.id, champs);
            setEdition(null);
            apres('simulation' in r ? r.message : 'Tâche créée.');
          }}
        />
      )}
    </div>
  );
}
