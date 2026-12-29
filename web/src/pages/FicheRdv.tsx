import { useCallback, useEffect, useRef, useState } from 'react';
import {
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
import { NouveauContact } from './Contacts.js';
import { NouvelleEntreprise } from './Entreprises.js';
import { LierExistant } from './liens/CarteLiens.js';
import { OutilsConnexes } from './commercial/OutilsConnexes.js';
import { CompteRenduRendu } from './messages/inbox/CompteRenduRendu.js';
import { PreparationPanel, quand } from './RendezVous.js';
import { useLibelles } from '../shell/essentiel.js';

// A calendar block treated as a client meeting: sorted by the pilot, linked to companies, contacts
// and deals, with its compte rendu. Same layout as the other records (links left, content right).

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
  onDone: () => Promise<void>;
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
  const agir = (geste: Promise<unknown>, apres: () => void) => {
    setBusy(true);
    geste
      .then(async () => {
        await onDone();
        apres();
      })
      .catch((e: unknown) => onMessage(erreurDe(e)))
      .finally(() => setBusy(false));
  };
  const enregistrer = () =>
    agir(
      enregistrerCompteRenduRdv(slug, rdv, texte, { proposerTache: tache, versCerveau: cerveau }),
      () => {
        setSaisie(null);
        onMessage(
          cerveau
            ? `Compte rendu enregistré. Une note pour le second cerveau attend ${dansBoite}.`
            : 'Compte rendu enregistré.',
        );
      },
    );
  // Le bouton disparaît : le clavier reprend sur celui d'à côté.
  const relu = () => agir(marquerCompteRenduRelu(slug, rdv.id), () => modifier.current?.focus());
  return (
    <section className="panel">
      <div className="panel-h">
        <h2>Compte rendu</h2>
        {garde && !edition && (
          <button
            ref={modifier}
            className="btn sm"
            onClick={() => {
              setSaisie(garde.texte);
              setTache(false);
            }}
          >
            Modifier
          </button>
        )}
      </div>
      <div className="panel-b stack">
        {edition ? (
          <>
            <textarea
              className="input"
              rows={garde ? 18 : 8}
              aria-label="Compte rendu"
              placeholder="Besoin, interlocuteurs, décisions, échéances…"
              value={texte}
              onChange={(e) => setSaisie(e.target.value)}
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
            <div className="row">
              <button
                className="btn primary"
                disabled={busy || !texte.trim()}
                onClick={enregistrer}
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
            {garde.nonRelu && (
              <p className="small muted">
                <Icon name="spark" /> Rédigé par Claude, non relu
              </p>
            )}
            <CompteRenduRendu texte={garde.texte} />
            {garde.nonRelu && (
              <div>
                <button className="btn go" disabled={busy} onClick={relu}>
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
  const relire = useCallback(
    () => fetchRdv(slug, id).then(setRdv, (e: unknown) => setMessage(erreurDe(e))),
    [slug, id],
  );
  const load = useCallback(() => void relire(), [relire]);
  useEffect(load, [load]);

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
            {rdv.lienVisio && (
              <a href={rdv.lienVisio} target="_blank" rel="noreferrer">
                Lien de la visio
              </a>
            )}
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
            <CompteRendu
              slug={slug}
              rdv={rdv}
              onDone={relire}
              onMessage={setMessage}
            />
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
