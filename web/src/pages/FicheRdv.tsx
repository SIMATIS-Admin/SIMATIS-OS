import { useCallback, useEffect, useRef, useState } from 'react';
import { reunirNotes } from '../../../src/visio/reunir.js';
import {
  ApiError,
  createContact,
  enregistrerCompteRenduRdv,
  fetchRdv,
  lierRdv,
  marquerCompteRenduRelu,
  trierRdv,
  type KindFiche,
  type RdvFiche,
  type StatutRdv,
} from '../api.js';
import { Icon } from '../icons.js';
import { EnregistrementVisio } from '../visio/EnregistrementVisio.js';
import { PastilleInstance } from './transfert/PastilleInstance.js';
import { Rejoindre } from './agenda/Rejoindre.js';
import { NouveauContact } from './Contacts.js';
import { NouvelleEntreprise } from './Entreprises.js';
import { LierExistant } from './liens/CarteLiens.js';
import { OutilsConnexes } from './commercial/OutilsConnexes.js';
import { CompteRenduRendu } from './messages/inbox/CompteRenduRendu.js';
import { PreparationPanel, quand } from './RendezVous.js';
import { useLibelles } from '../shell/essentiel.js';

// A calendar block treated as a client meeting: sorted by the pilot, linked to companies, contacts
// and deals, with its compte rendu. Same layout as the other records (links left, content right).

// Pendant que Claude écrit le compte rendu.
const RELECTURE = 10_000;
const erreurDe = (e: unknown) => (e instanceof Error ? e.message : String(e));
const lien = (slug: string, kind: KindFiche, id: string) => `#/${slug}/fiche/${kind}/${id}`;

type Groupe = { kind: KindFiche; titre: string; vide: string };
const GROUPES: Groupe[] = [
  { kind: 'entreprise', titre: 'Organisation', vide: 'Aucune organisation liée.' },
  { kind: 'contact', titre: 'Contacts', vide: 'Aucun contact lié.' },
  { kind: 'affaire', titre: 'Affaire', vide: 'Aucune affaire liée.' },
];

function Groupe({
  slug,
  rdvId,
  groupe,
  lignes,
  onChange,
  onMessage,
}: {
  slug: string;
  rdvId: string;
  groupe: Groupe;
  lignes: { id: string; nom: string; detail?: string | null }[];
  onChange: () => void;
  onMessage: (m: string | null) => void;
}) {
  const [ajout, setAjout] = useState(false);
  const [creation, setCreation] = useState(false);
  // The person is created without leaving the meeting, then linked to it at once. No id: the
  // creation was only simulated, nothing to link.
  const apresCreation = (id: string, message?: string) => {
    setCreation(false);
    if (!id) return onMessage(message ?? null);
    void lierRdv(slug, rdvId, { kind: groupe.kind, id }, false).then(
      () => {
        setAjout(false);
        onMessage(message ?? null);
        onChange();
      },
      (e: unknown) => onMessage(erreurDe(e)),
    );
  };
  const agir = (id: string, retirer: boolean) =>
    lierRdv(slug, rdvId, { kind: groupe.kind, id }, retirer).then(
      () => {
        setAjout(false);
        onMessage(null);
        onChange();
      },
      (e: unknown) => onMessage(erreurDe(e)),
    );
  return (
    <section className="panel">
      <div className="panel-h">
        <h2>{groupe.titre}</h2>
        <button className="btn sm" onClick={() => setAjout(!ajout)}>
          + Ajouter
        </button>
      </div>
      {ajout && (
        <>
          {groupe.kind !== 'affaire' && (
            <div className="fi-menu">
              <button className="btn ghost sm" onClick={() => setCreation(true)}>
                {groupe.kind === 'contact' ? 'Créer un contact' : 'Créer une organisation'}
              </button>
            </div>
          )}
          <LierExistant
            slug={slug}
            kind={groupe.kind}
            exclus={lignes.map((l) => l.id)}
            onChoix={(id) => void agir(id, false)}
          />
        </>
      )}
      {creation && groupe.kind === 'contact' && (
        <NouveauContact slug={slug} onClose={() => setCreation(false)} onCreated={apresCreation} />
      )}
      {creation && groupe.kind === 'entreprise' && (
        <NouvelleEntreprise
          slug={slug}
          onClose={() => setCreation(false)}
          onCreated={apresCreation}
        />
      )}
      <ul className="panel-b fi-liste">
        {lignes.length === 0 && <li className="muted small">{groupe.vide}</li>}
        {lignes.map((l) => (
          <li key={l.id} className="fi-ligne">
            <span className="fi-ident">
              <span
                className={`fi-av ${groupe.kind === 'contact' ? '' : 'carre'}`}
                aria-hidden="true"
              >
                {l.nom.slice(0, 2).toUpperCase()}
              </span>
              <span>
                <a href={lien(slug, groupe.kind, l.id)}>{l.nom}</a>
                {l.detail && <span className="small muted"> {l.detail}</span>}
              </span>
            </span>
            <button
              className="btn ghost sm"
              aria-label={`Délier ${l.nom}`}
              title="Délier"
              onClick={() => void agir(l.id, true)}
            >
              <Icon name="x" />
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}

// « jean.dupont@exemple.test » gives « Jean Dupont »: a name to correct afterwards, never an empty one.
export const nomDepuisEmail = (email: string) =>
  (email.split('@')[0] ?? email)
    .split(/[._-]+/)
    .filter(Boolean)
    .map((m) => m.charAt(0).toUpperCase() + m.slice(1))
    .join(' ');

// The guests of the meeting: a known one links to its contact, an unknown one can become a contact
// in one click (in the meeting's organisation when it has one), linked to the meeting at once.
function Participants({
  slug,
  rdv,
  onChange,
  onMessage,
}: {
  slug: string;
  rdv: RdvFiche;
  onChange: () => void;
  onMessage: (m: string | null) => void;
}) {
  if (rdv.participants.length === 0) return null;
  const creer = (email: string) =>
    createContact(slug, {
      nom: nomDepuisEmail(email),
      email,
      entrepriseId: rdv.entreprises[0]?.id ?? null,
    })
      .then(async (r) => {
        if (!r.id) return onMessage(r.message ?? 'Contact non créé.');
        await lierRdv(slug, rdv.id, { kind: 'contact', id: r.id });
        onMessage(r.avertissement ?? null);
        onChange();
      })
      .catch((e: unknown) => onMessage(erreurDe(e)));
  return (
    <section className="panel">
      <div className="panel-h">
        <h2>Participants</h2>
      </div>
      <ul className="panel-b fi-liste">
        {rdv.participants.map((p) => (
          <li key={p.email} className="fi-ligne">
            {p.contact ? (
              <a href={lien(slug, 'contact', p.contact.id)}>{p.contact.nom}</a>
            ) : (
              <>
                <span className="small">{p.email}</span>
                <button
                  className="btn sm"
                  aria-label={`Créer le contact ${p.email}`}
                  onClick={() => void creer(p.email)}
                >
                  Créer le contact
                </button>
              </>
            )}
          </li>
        ))}
      </ul>
    </section>
  );
}

function CompteRendu({
  slug,
  rdv,
  onDone,
  onMessage,
}: {
  slug: string;
  rdv: RdvFiche;
  // Relit la fiche ; null si l'OS n'a pas répondu.
  onDone: () => Promise<RdvFiche | null>;
  onMessage: (m: string | null) => void;
}) {
  const { deBoite, dansBoite } = useLibelles();
  const garde = rdv.compteRendu;
  // Null tant que rien n'est écrit ici : le compte rendu que Claude range entre-temps s'affiche.
  const [saisie, setSaisie] = useState<string | null>(null);
  const texte = saisie ?? garde?.texte ?? '';
  const edition = !garde || saisie !== null;
  const [tache, setTache] = useState(!garde);
  const [cerveau, setCerveau] = useState(true);
  const [busy, setBusy] = useState(false);
  const modifier = useRef<HTMLButtonElement>(null);
  const courante = useRef(saisie);
  courante.current = saisie;
  // Le compte rendu que Marc avait sous les yeux en commençant à écrire.
  const vu = useRef<{ textes: string[]; version: string | null }>({ textes: [''], version: null });
  const ecrire = (t: string) => {
    if (saisie === null)
      vu.current = { textes: [garde?.texte ?? ''], version: garde?.version ?? null };
    setSaisie(t);
  };
  const change = (e: unknown) => e instanceof ApiError && e.status === 409;

  const envoyer = async (envoye: string): Promise<void> => {
    try {
      await enregistrerCompteRenduRdv(slug, rdv, envoye, {
        proposerTache: tache,
        versCerveau: cerveau,
        vu: vu.current.version,
      });
    } catch (e) {
      if (!change(e)) throw e;
      const lu = await onDone();
      if (!lu) throw e;
      const serveur = lu.compteRendu?.texte ?? '';
      const reuni = reunirNotes(vu.current.textes, serveur, courante.current ?? envoye);
      vu.current = { textes: [serveur], version: lu.compteRendu?.version ?? null };
      // Le texte du serveur était déjà le sien, enregistré juste avant.
      if (reuni === envoye) return envoyer(envoye);
      setSaisie(reuni);
      return onMessage(
        'Ce compte rendu a été complété pendant que vous écriviez. Les deux textes sont réunis : relisez, puis enregistrez.',
      );
    }
    const lu = await onDone();
    vu.current = {
      textes: [envoye, ...vu.current.textes],
      version: lu ? (lu.compteRendu?.version ?? null) : vu.current.version,
    };
    // Continué pendant l'envoi, ou pas encore relu du serveur : le texte reste à l'écran.
    if (lu) setSaisie((t) => (t === envoye ? null : t));
    onMessage(
      cerveau
        ? `Compte rendu enregistré. Une note pour le second cerveau attend ${dansBoite}.`
        : 'Compte rendu enregistré.',
    );
  };
  const agir = (geste: Promise<void>) => {
    setBusy(true);
    geste.catch((e: unknown) => onMessage(erreurDe(e))).finally(() => setBusy(false));
  };
  const relu = async (version: string) => {
    try {
      await marquerCompteRenduRelu(slug, rdv.id, version);
    } catch (e) {
      if (!change(e) || !(await onDone())) throw e;
      return onMessage('Ce compte rendu vient d’être complété. Relisez-le.');
    }
    await onDone();
    // Le bouton disparaît : le clavier reprend sur celui d'à côté.
    modifier.current?.focus();
  };
  return (
    <section className="panel">
      <div className="panel-h">
        <h2>Compte rendu</h2>
        {garde && !edition && (
          <button
            ref={modifier}
            className="btn sm"
            onClick={() => {
              ecrire(garde.texte);
              setTache(false);
            }}
          >
            Modifier
          </button>
        )}
      </div>
      <div className="panel-b stack">
        <div role="status">
          {rdv.enRedaction && saisie === null && (
            <p className="small muted">
              {garde
                ? 'Claude complète ce compte rendu avec le dernier enregistrement.'
                : 'Claude écrit le compte rendu de l’enregistrement. Il s’affichera ici.'}
            </p>
          )}
        </div>
        {edition ? (
          <>
            <textarea
              className="input"
              rows={garde ? 18 : 8}
              aria-label="Compte rendu"
              placeholder="Besoin, interlocuteurs, décisions, échéances…"
              value={texte}
              onChange={(e) => ecrire(e.target.value)}
            />
            <label className="check">
              <input type="checkbox" checked={tache} onChange={(e) => setTache(e.target.checked)} />
              <span>Proposer une tâche « prochaine étape »</span>
            </label>
            <label className="check">
              <input
                type="checkbox"
                checked={cerveau}
                onChange={(e) => setCerveau(e.target.checked)}
              />
              <span>Envoyer aussi vers le second cerveau (via {deBoite})</span>
            </label>
            <div className="fi-note-actions">
              <button
                className="btn primary"
                disabled={busy || !texte.trim()}
                onClick={() => agir(envoyer(texte))}
              >
                Enregistrer le compte rendu
              </button>
              {garde && (
                <button className="btn" onClick={() => setSaisie(null)}>
                  Annuler
                </button>
              )}
            </div>
          </>
        ) : (
          <>
            {garde.nonRelu && <p className="small muted">Rédigé par Claude, non relu</p>}
            <CompteRenduRendu texte={garde.texte} />
            {garde.nonRelu && (
              <div>
                <button
                  className="btn go"
                  disabled={busy}
                  onClick={() => agir(relu(garde.version))}
                >
                  Marquer comme relu
                </button>
              </div>
            )}
          </>
        )}
      </div>
    </section>
  );
}

export function FicheRdv({ slug, id }: { slug: string; id: string }) {
  const [rdv, setRdv] = useState<RdvFiche | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [rubrique, setRubrique] = useState('compte-rendu');
  // `seule` : la page se relit d'elle-même. Une coupure ne la dérange pas.
  const relire = useCallback(
    (seule = false) =>
      fetchRdv(slug, id).then(
        (lu) => {
          setRdv(lu);
          return lu;
        },
        (e: unknown) => {
          if (!seule) setMessage(erreurDe(e));
          return null;
        },
      ),
    [slug, id],
  );
  const load = useCallback(() => void relire(), [relire]);
  useEffect(load, [load]);
  const enRedaction = rdv?.enRedaction ?? false;
  useEffect(() => {
    const siVisible = () => {
      if (document.visibilityState === 'visible') void relire(true);
    };
    document.addEventListener('visibilitychange', siVisible);
    const minuteur = enRedaction ? window.setInterval(siVisible, RELECTURE) : undefined;
    return () => {
      document.removeEventListener('visibilitychange', siVisible);
      window.clearInterval(minuteur);
    };
  }, [relire, enRedaction]);

  if (!rdv)
    return (
      <div className="empty" role="status" aria-live="polite">
        {message ?? 'Chargement du rendez-vous…'}
      </div>
    );
  const trier = (statut: StatutRdv) =>
    void trierRdv(slug, id, statut).then(load, (e: unknown) => setMessage(erreurDe(e)));
  return (
    <section className="commercial-fiche commercial-rdv" data-rubrique={rubrique}>
      <div className="fi-entete">
        <div>
          <a
            className="small fi-retour"
            href="#"
            onClick={(e) => (e.preventDefault(), history.back())}
          >
            ‹ Retour
          </a>
          <h1>{rdv.titre || 'Rendez-vous'}</h1>
          <div className="small muted fi-sous">
            <PastilleInstance
              slug={slug}
              instance={{ slug }}
              objet={{ type: 'rdv', id }}
              onTransfere={(cible) => {
                location.hash = `#/${cible}/rendez-vous`;
              }}
            />
            {rdv.debut && <span>{quand(rdv.debut)}</span>}
            {rdv.lieu && <span>{rdv.lieu}</span>}
            {rdv.lienVisio && <Rejoindre discret slug={slug} rdvId={id} lien={rdv.lienVisio} />}
            {rdv.compteRendu?.nonRelu ? (
              <span className="badge amber">Compte rendu à relire</span>
            ) : rdv.compteRendu ? (
              <span className="badge green">Compte rendu fait</span>
            ) : rdv.statut === 'ignore' ? (
              <span className="badge">Pas un RDV</span>
            ) : rdv.statut === 'a_trier' ? (
              <span className="badge amber">À trier</span>
            ) : null}
          </div>
        </div>
        <div className="decision">
          {rdv.statut === 'ignore' ? (
            <button className="btn" onClick={() => trier('a_trier')}>
              Remettre dans les RDV à trier
            </button>
          ) : (
            <>
              {rdv.statut === 'a_trier' && (
                <button className="btn go" onClick={() => trier('rdv')}>
                  C’est un RDV
                </button>
              )}
              <button className="btn" onClick={() => trier('ignore')}>
                Pas un RDV
              </button>
            </>
          )}
        </div>
      </div>
      {message && (
        <div className="alert amber" style={{ marginBottom: 12 }}>
          <div>{message}</div>
        </div>
      )}
      <nav className="com-onglets" aria-label="Rubriques du rendez-vous">
        {(
          [
            ['compte-rendu', 'Compte rendu'],
            ['preparation', 'Préparation'],
            ['enregistrement', 'Enregistrement'],
            ['liens', 'Liens'],
          ] as const
        ).map(([cle, label]) => (
          <button key={cle} aria-pressed={rubrique === cle} onClick={() => setRubrique(cle)}>
            {label}
          </button>
        ))}
      </nav>
      <div className="fi-corps">
        <div className="fi-gauche">
          <Groupe
            slug={slug}
            rdvId={id}
            groupe={GROUPES[0] as Groupe}
            lignes={rdv.entreprises}
            onChange={load}
            onMessage={setMessage}
          />
          <Groupe
            slug={slug}
            rdvId={id}
            groupe={GROUPES[1] as Groupe}
            lignes={rdv.contacts}
            onChange={load}
            onMessage={setMessage}
          />
          <Groupe
            slug={slug}
            rdvId={id}
            groupe={GROUPES[2] as Groupe}
            lignes={rdv.affaires}
            onChange={load}
            onMessage={setMessage}
          />
          <Participants slug={slug} rdv={rdv} onChange={load} onMessage={setMessage} />
          <OutilsConnexes
            slug={slug}
            references={[
              ...rdv.entreprises.map((e) => ({ kind: 'entreprise' as const, id: e.id })),
              ...rdv.contacts.map((c) => ({ kind: 'contact' as const, id: c.id })),
              ...rdv.affaires.map((a) => ({ kind: 'affaire' as const, id: a.id })),
            ]}
          />
        </div>
        <div className="fi-droite">
          {rubrique === 'enregistrement' && (
            <EnregistrementVisio slug={slug} rdvId={id} titre={rdv.titre || 'Visio'} />
          )}
          {rubrique === 'preparation' && (
            <section className="panel">
              <div className="panel-h">
                <h2>Préparer l’échange</h2>
              </div>
              <div className="panel-b">
                <PreparationPanel
                  slug={slug}
                  rdv={{
                    opportunite: rdv.affaires[0]
                      ? { id: rdv.affaires[0].id, titre: rdv.affaires[0].nom }
                      : null,
                  }}
                />
              </div>
            </section>
          )}
          <div hidden={rubrique === 'preparation'}>
            <CompteRendu slug={slug} rdv={rdv} onDone={relire} onMessage={setMessage} />
            {rdv.notes?.trim() && (
              <section className="panel">
                <div className="panel-h">
                  <h2>Vos notes</h2>
                </div>
                <div className="panel-b">
                  <p className="fi-cr">{rdv.notes}</p>
                </div>
              </section>
            )}
            {rdv.transcript && (
              <section className="panel" aria-label="Transcript du rendez-vous">
                <div className="panel-h">
                  <h2>Transcript</h2>
                </div>
                <div className="panel-b">
                  <pre className="fi-cr">{rdv.transcript.texte}</pre>
                </div>
              </section>
            )}
          </div>
        </div>
      </div>
    </section>
  );
}
