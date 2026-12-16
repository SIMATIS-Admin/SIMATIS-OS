import { useCallback, useEffect, useState } from 'react';
import {
  brancherHubspot,
  brancherInfomaniak,
  demarrerGoogle,
  demarrerGoogleLecture,
  enregistrerSecretGoogle,
  fetchAgendas,
  fetchConnexions,
  type AgendasReponse,
  saveReglages,
  saveReglagesCrm,
  syncConnexion,
  testerMessagerie,
  type ApercuMessagerie,
  type ConnexionInfo,
  type ConnexionsReponse,
  type ReglagesCrm,
} from '../../api.js';
import { Icon } from '../../icons.js';
import { Tip } from '../widgets.js';

const FREQUENCES = [
  ['3h', 'Toutes les 3 heures'],
  ['1j', 'Une fois par jour'],
  ['manuel', 'À la demande seulement'],
] as const;

const OBJETS: Record<string, string> = {
  entreprises: 'Entreprises',
  contacts: 'Contacts',
  transactions: 'Transactions (pipeline)',
  taches: 'Tâches',
};

const MESSAGERIES = ['gmail', 'infomaniak'];

const KINDS = [
  ['crm', 'CRM'],
  ['messagerie', 'Messagerie'],
  ['agenda', 'Agenda'],
] as const;

const NOMS: Record<string, string> = { hubspot: 'HubSpot', infomaniak: 'Infomaniak' };

const depuis = (iso: string | null) => {
  if (!iso) return 'jamais';
  const minutes = Math.round((Date.now() - new Date(iso).getTime()) / 60_000);
  if (minutes < 1) return "à l'instant";
  if (minutes < 60) return `il y a ${minutes} min`;
  const heures = Math.round(minutes / 60);
  return heures < 24 ? `il y a ${heures} h` : `il y a ${Math.round(heures / 24)} j`;
};

function Etat({ c }: { c: ConnexionInfo | undefined }) {
  if (!c || c.etat === 'non_configuree') return <span className="badge amber">Non configuré</span>;
  if (c.etat === 'erreur') return <span className="badge red">Erreur</span>;
  return <span className="badge green">Connecté</span>;
}

const Verrou = ({ children }: { children: string }) => (
  <p className="small muted verrou">
    <Icon name="lock" />
    {children}
  </p>
);

function BrancherHubspot({ slug, onDone }: { slug: string; onDone: () => void }) {
  const [token, setToken] = useState('');
  const [degrade, setDegrade] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const submit = () => {
    setBusy(true);
    setError(null);
    brancherHubspot(slug, token, degrade ? 'degrade' : 'standard')
      .then(onDone, (e: unknown) => setError(e instanceof Error ? e.message : String(e)))
      .finally(() => setBusy(false));
  };
  return (
    <div className="stack" style={{ gap: 8 }}>
      <label className="check">
        <input
          type="checkbox"
          checked={degrade}
          onChange={(e) => {
            setDegrade(e.target.checked);
            setError(null);
          }}
        />
        <span>
          Connexion en mode dégradé{' '}
          <Tip text="Quand le client ne peut pas fournir de jeton d'application privée : l'OS utilise votre propre clé personnelle HubSpot. Il voit alors ce que vous voyez dans HubSpot, et ce qu'il y écrit apparaît à votre nom. Cette méthode passe par un accès non documenté de HubSpot, qui peut changer sans préavis." />
        </span>
      </label>
      <label className="field">
        <span>
          {degrade ? 'Votre clé personnelle HubSpot' : 'Jeton HubSpot du client'}{' '}
          <Tip
            text={
              degrade
                ? "Dans le HubSpot du client, ouvrez app.hubspot.com/personal-access-key (ou Paramètres > Intégrations > Clé d'accès personnelle). Générez la clé en cochant au moins l'accès CRM (contacts, entreprises, transactions, tâches), copiez-la et collez-la ici."
                : "Dans le HubSpot du client : Paramètres > Intégrations > Applications privées > Créer, avec la lecture et l'écriture des contacts, entreprises, transactions et tâches. Copiez le jeton (pat-…) et collez-le ici."
            }
          />
        </span>
        <input
          className="input"
          type="password"
          autoComplete="off"
          placeholder={degrade ? 'Clé personnelle…' : 'pat-eu1-…'}
          value={token}
          onChange={(e) => setToken(e.target.value)}
        />
      </label>
      <div>
        <button className="btn primary" disabled={busy || !token.trim()} onClick={submit}>
          {busy ? 'Vérification…' : 'Vérifier et brancher HubSpot'}
        </button>
      </div>
      {error && (
        <p className="small" style={{ color: 'var(--red)' }}>
          {error}
        </p>
      )}
      <Verrou>
        {degrade
          ? "La clé reste sur l'ordinateur de l'OS : elle n'est plus jamais affichée."
          : "Le jeton reste sur l'ordinateur de l'OS : il n'est plus jamais affiché."}
      </Verrou>
    </div>
  );
}

function BrancherInfomaniak({ slug, onDone }: { slug: string; onDone: () => void }) {
  const [email, setEmail] = useState('');
  const [motDePasse, setMotDePasse] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const submit = () => {
    setBusy(true);
    setError(null);
    brancherInfomaniak(slug, email, motDePasse)
      .then(onDone, (e: unknown) => setError(e instanceof Error ? e.message : String(e)))
      .finally(() => setBusy(false));
  };
  return (
    <div className="stack" style={{ gap: 8 }}>
      <div className="grid g2">
        <label className="field">
          <span>Adresse de la boîte Infomaniak</span>
          <input
            className="input"
            type="email"
            autoComplete="off"
            placeholder="prenom@exemple.fr"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
          />
        </label>
        <label className="field">
          <span>
            Mot de passe d'appareil{' '}
            <Tip text="Dans Mail Infomaniak : menu ⋮ de l'adresse > Paramètres > mot de passe > Ajouter un appareil > Générer un mot de passe. Copiez-le et collez-le ici : ce n'est pas le mot de passe de votre compte Infomaniak." />
          </span>
          <input
            className="input"
            type="password"
            autoComplete="off"
            value={motDePasse}
            onChange={(e) => setMotDePasse(e.target.value)}
          />
        </label>
      </div>
      <div>
        <button
          className="btn primary"
          disabled={busy || !email.trim() || !motDePasse.trim()}
          onClick={submit}
        >
          {busy ? 'Vérification…' : 'Vérifier et brancher la boîte Infomaniak'}
        </button>
      </div>
      {error && (
        <p className="small" style={{ color: 'var(--red)' }}>
          {error}
        </p>
      )}
      <Verrou>
        Le mot de passe reste sur l'ordinateur de l'OS : il n'est plus jamais affiché.
      </Verrou>
    </div>
  );
}

function SecretGoogle({ onDone }: { onDone: () => void }) {
  const [secret, setSecret] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const submit = () => {
    setBusy(true);
    setError(null);
    enregistrerSecretGoogle(secret)
      .then(onDone, (e: unknown) => setError(e instanceof Error ? e.message : String(e)))
      .finally(() => setBusy(false));
  };
  return (
    <div className="stack" style={{ gap: 8 }}>
      <label className="field">
        <span>
          Code secret Google de l'OS{' '}
          <Tip text="Transmis par l'administrateur de l'OS. À coller une seule fois : il sert ensuite à tous les mandats." />
        </span>
        <input
          className="input"
          type="password"
          autoComplete="off"
          placeholder="GOCSPX-…"
          value={secret}
          onChange={(e) => setSecret(e.target.value)}
        />
      </label>
      <div>
        <button className="btn primary" disabled={busy || !secret.trim()} onClick={submit}>
          {busy ? 'Vérification…' : 'Enregistrer'}
        </button>
      </div>
      {error && (
        <p className="small" style={{ color: 'var(--red)' }}>
          {error}
        </p>
      )}
    </div>
  );
}

function ConnecterGoogle({
  slug,
  clientDisponible,
  onChange,
  libelle = 'Connecter le compte Google',
}: {
  slug: string;
  clientDisponible: boolean;
  onChange: () => void;
  libelle?: string;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  if (!clientDisponible) return <SecretGoogle onDone={onChange} />;
  const go = () => {
    setBusy(true);
    setError(null);
    demarrerGoogle(slug).then(
      ({ url }) => location.assign(url),
      (e: unknown) => {
        setError(e instanceof Error ? e.message : String(e));
        setBusy(false);
      },
    );
  };
  return (
    <div className="stack" style={{ gap: 8 }}>
      <div>
        <button className="btn primary" disabled={busy} onClick={go}>
          {libelle}
        </button>
      </div>
      {error && (
        <p className="small" style={{ color: 'var(--red)' }}>
          {error}
        </p>
      )}
      <Verrou>
        Choisissez le compte Google utilisé pour ce mandat : Gmail (brouillons seulement) et Agenda
        sont branchés ensemble.
      </Verrou>
    </div>
  );
}

// A second Gmail account (a brand's own address) whose mails join the first one's on the cards.
function SecondeBoite({ slug, connectee }: { slug: string; connectee: boolean }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const go = () => {
    setBusy(true);
    setError(null);
    demarrerGoogleLecture(slug).then(
      ({ url }) => location.assign(url),
      (e: unknown) => {
        setError(e instanceof Error ? e.message : String(e));
        setBusy(false);
      },
    );
  };
  return (
    <div className="panel">
      <div className="panel-b stack">
        <p style={{ margin: 0 }}>
          <b>Seconde boîte Gmail (lecture seule)</b>
          {connectee ? ' : connectée.' : ' : non connectée.'} Pour une adresse d'une autre marque
          utilisée sur ce mandat : ses mails s'ajoutent à l'historique des fiches. L'OS n'y écrit
          rien.
        </p>
        <div>
          <button className="btn" disabled={busy} onClick={go}>
            {connectee ? 'Reconnecter la seconde boîte' : 'Connecter une seconde boîte Gmail'}
          </button>
        </div>
        {error && (
          <p className="small" style={{ color: 'var(--red)' }}>
            {error}
          </p>
        )}
      </div>
    </div>
  );
}

function DomainesExclus({
  domaines,
  onSave,
}: {
  domaines: string[];
  onSave: (domaines: string[]) => Promise<void>;
}) {
  const [texte, setTexte] = useState(domaines.join('\n'));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const submit = () => {
    setBusy(true);
    setError(null);
    const lignes = texte
      .split('\n')
      .map((l) => l.trim())
      .filter(Boolean);
    onSave(lignes)
      .catch((e: unknown) => setError(e instanceof Error ? e.message : String(e)))
      .finally(() => setBusy(false));
  };
  return (
    <div className="field">
      <label htmlFor="domaines-exclus">
        Domaines à écarter{' '}
        <Tip text="Un domaine par ligne (ex. ma-banque.fr). Les contacts dont l'email est sur ce domaine, et les entreprises de ce domaine, ne sont pas copiés dans l'OS. HubSpot n'est pas modifié." />
      </label>
      <textarea
        id="domaines-exclus"
        className="input"
        rows={4}
        placeholder={'ma-banque.fr\nmon-fournisseur.com'}
        value={texte}
        onChange={(e) => setTexte(e.target.value)}
      />
      <div>
        <button className="btn" disabled={busy} onClick={submit}>
          Enregistrer les domaines
        </button>
      </div>
      {error && (
        <p className="small" style={{ color: 'var(--red)' }}>
          {error}
        </p>
      )}
    </div>
  );
}

function CrmHubspot({
  slug,
  c,
  options,
  onChange,
}: {
  slug: string;
  c: ConnexionInfo;
  options: ConnexionsReponse['options'];
  onChange: () => void;
}) {
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [changerAcces, setChangerAcces] = useState(false);
  const r = c.reglages;
  const exclus = r.champsExclus ?? ['annualrevenue'];
  const objets = r.objets ?? options.objets;

  const save = (patch: ReglagesCrm) =>
    saveReglagesCrm(slug, patch).then(onChange, (e: unknown) => setMessage(String(e)));
  const toggle = (list: string[], v: string) =>
    list.includes(v) ? list.filter((x) => x !== v) : [...list, v];
  const changerObjet = (o: string) => {
    if (
      o === 'taches' &&
      objets.includes(o) &&
      !window.confirm(
        'Retirer les tâches HubSpot de cet espace ?\n\nElles disparaissent de l’OS, avec les dates choisies ici. Rien ne change dans HubSpot.',
      )
    )
      return;
    void save({ objets: toggle(objets, o) });
  };
  const sync = () => {
    setBusy(true);
    setMessage(null);
    syncConnexion(slug, 'crm')
      .then(
        (rep) =>
          setMessage(`Synchronisé : ${rep.lus} lus, ${rep.crees} créés, ${rep.maj} mis à jour.`),
        (e: unknown) => setMessage(e instanceof Error ? e.message : String(e)),
      )
      .finally(() => {
        setBusy(false);
        onChange();
      });
  };

  return (
    <div className="panel-b">
      {c.secret && !c.secret.present && (
        <div className="alert amber" style={{ marginBottom: 12, display: 'block' }}>
          <p style={{ marginTop: 0 }}>Jeton HubSpot absent : collez-le pour reprendre la copie.</p>
          <BrancherHubspot slug={slug} onDone={onChange} />
        </div>
      )}
      {c.degrade && (
        <div className="alert amber" style={{ marginBottom: 12 }}>
          <div>
            Connexion en mode dégradé : l'OS passe par votre clé personnelle HubSpot. Dès que le
            client fournit un jeton d'application privée, remplacez-la ci-dessous.
          </div>
        </div>
      )}
      <div className="grid g2">
        <label className="field">
          <span>Fréquence de synchronisation</span>
          <select
            className="input"
            value={r.frequence && ['1j', 'manuel'].includes(r.frequence) ? r.frequence : '3h'}
            onChange={(e) => void save({ frequence: e.target.value as ReglagesCrm['frequence'] })}
          >
            {FREQUENCES.map(([v, l]) => (
              <option key={v} value={v}>
                {l}
              </option>
            ))}
          </select>
        </label>
        <label className="field">
          <span>
            Sens{' '}
            <Tip text="Lecture seule d'abord : vérifiez la copie, puis autorisez l'écriture dans HubSpot." />
          </span>
          <select
            className="input"
            value={r.sens ?? 'lecture'}
            onChange={(e) => void save({ sens: e.target.value as ReglagesCrm['sens'] })}
          >
            <option value="lecture">De HubSpot vers l'OS (lecture seule)</option>
            <option value="deux_sens">Dans les deux sens</option>
          </select>
        </label>
      </div>
      <div className="field">
        <span>Objets synchronisés</span>
        <div className="checks-row">
          {options.objets.map((o) => (
            <label key={o} className="check">
              <input
                type="checkbox"
                checked={objets.includes(o)}
                onChange={() => changerObjet(o)}
              />
              <span>{OBJETS[o] ?? o}</span>
            </label>
          ))}
        </div>
      </div>
      <div className="field">
        <span>
          Champs synchronisés{' '}
          <Tip text="Décochez un champ pour l'exclure : l'OS ne le lit plus et ne l'écrit jamais dans HubSpot." />
        </span>
        <div className="checks-row">
          {options.champs.map((f) => (
            <label key={f.cle} className="check">
              <input
                type="checkbox"
                checked={!exclus.includes(f.cle)}
                onChange={() => void save({ champsExclus: toggle(exclus, f.cle) })}
              />
              <span>{f.libelle}</span>
            </label>
          ))}
        </div>
      </div>
      <DomainesExclus
        domaines={r.domainesExclus ?? []}
        onSave={(domainesExclus) => saveReglagesCrm(slug, { domainesExclus }).then(onChange)}
      />
      <Verrou>HubSpot fait foi en cas d'écart. Aucune suppression n'est jamais écrite.</Verrou>
      <div className="decision">
        <button className="btn" disabled={busy} onClick={sync}>
          {busy ? 'Synchronisation…' : 'Synchroniser maintenant'}
        </button>
        <span className="hint">Dernière synchronisation : {depuis(c.derniereSynchro)}.</span>
      </div>
      {c.derniereErreur && (
        <p className="small" style={{ color: 'var(--red)' }}>
          Dernière erreur : {c.derniereErreur}
        </p>
      )}
      {message && <p className="small muted">{message}</p>}
      {c.secret?.present &&
        (changerAcces ? (
          <BrancherHubspot
            slug={slug}
            onDone={() => {
              setChangerAcces(false);
              onChange();
            }}
          />
        ) : (
          <div>
            <button className="btn" onClick={() => setChangerAcces(true)}>
              Changer le jeton ou la clé HubSpot
            </button>
          </div>
        ))}
    </div>
  );
}

function useSave(slug: string, kind: 'messagerie' | 'agenda', onChange: () => void) {
  const [error, setError] = useState<string | null>(null);
  const save = (patch: Record<string, unknown>) =>
    saveReglages(slug, kind, patch).then(onChange, (e: unknown) =>
      setError(e instanceof Error ? e.message : String(e)),
    );
  return { save, error };
}

function Messagerie({
  slug,
  c,
  onChange,
}: {
  slug: string;
  c: ConnexionInfo;
  onChange: () => void;
}) {
  const { save, error } = useSave(slug, 'messagerie', onChange);
  const r = c.reglages as { historiqueMois?: number; contenu?: string };
  return (
    <div className="panel-b">
      <div className="grid g2">
        <label className="field">
          <span>Historique lu</span>
          <select
            className="input"
            value={r.historiqueMois ?? 12}
            onChange={(e) => void save({ historiqueMois: Number(e.target.value) })}
          >
            <option value={3}>3 mois</option>
            <option value={12}>12 mois</option>
            <option value={24}>24 mois</option>
          </select>
        </label>
        <label className="field">
          <span>Contenu lu</span>
          <select
            className="input"
            value={r.contenu ?? 'extraits'}
            onChange={(e) => void save({ contenu: e.target.value })}
          >
            <option value="extraits">Extraits seulement</option>
            <option value="complet">Corps complet</option>
          </select>
        </label>
      </div>
      {c.fournisseur === 'gmail' ? (
        <>
          <Verrou>Brouillons créés sans signature : Gmail ajoute la vôtre.</Verrou>
          <Verrou>Aucun envoi direct : vous envoyez depuis Gmail.</Verrou>
        </>
      ) : (
        <>
          <Verrou>Brouillons créés sans signature : ajoutez la vôtre avant d'envoyer.</Verrou>
          <Verrou>Aucun envoi direct : vous envoyez depuis votre messagerie Infomaniak.</Verrou>
        </>
      )}
      {c.derniereErreur && (
        <p className="small" style={{ color: 'var(--red)' }}>
          Dernière erreur : {c.derniereErreur}
        </p>
      )}
      {error && <p className="small muted">{error}</p>}
      <TesterLecture slug={slug} />
    </div>
  );
}

function TesterLecture({ slug }: { slug: string }) {
  const [busy, setBusy] = useState(false);
  const [apercu, setApercu] = useState<ApercuMessagerie | null>(null);
  const [error, setError] = useState<string | null>(null);
  const tester = () => {
    setBusy(true);
    setError(null);
    testerMessagerie(slug)
      .then(setApercu, (e: unknown) => {
        setApercu(null);
        setError(e instanceof Error ? e.message : String(e));
      })
      .finally(() => setBusy(false));
  };
  return (
    <div className="stack" style={{ gap: 8, marginTop: 12 }}>
      <div>
        <button className="btn" disabled={busy} onClick={tester}>
          {busy ? 'Lecture…' : 'Tester la lecture'}
        </button>
      </div>
      {apercu && (
        <>
          <p className="small" style={{ margin: 0 }}>
            Boîte {apercu.compte} : {apercu.fils} {apercu.fils > 1 ? 'fils reçus' : 'fil reçu'} sur{' '}
            {apercu.jours} jours, {apercu.brouillons}{' '}
            {apercu.brouillons > 1 ? 'brouillons' : 'brouillon'}.
          </p>
          {apercu.derniers.map((m, n) => (
            <p key={n} className="small muted" style={{ margin: 0 }}>
              {m.date ? `${new Date(m.date).toLocaleDateString('fr-FR')} · ` : ''}
              {m.de ?? 'Expéditeur inconnu'} · {m.objet ?? '(sans objet)'}
            </p>
          ))}
          <Verrou>Lecture seule : rien n'est copié ni modifié dans la boîte.</Verrou>
        </>
      )}
      {error && (
        <p className="small" style={{ color: 'var(--red)' }}>
          {error}
        </p>
      )}
    </div>
  );
}

function Agenda({ slug, c, onChange }: { slug: string; c: ConnexionInfo; onChange: () => void }) {
  const { save, error } = useSave(slug, 'agenda', onChange);
  const r = c.reglages as { calendriers?: string[]; tamponMin?: number };
  // The agendas read are chosen here; at least one stays chosen.
  const [choisis, setChoisis] = useState<string[]>(r.calendriers ?? ['primary']);
  const [disponibles, setDisponibles] = useState<AgendasReponse | null>(null);
  const [identifiant, setIdentifiant] = useState('');
  useEffect(() => {
    fetchAgendas(slug).then(setDisponibles, () =>
      setDisponibles({ etat: 'erreur', erreur: 'Liste des agendas indisponible', agendas: [] }),
    );
  }, [slug]);
  const enregistrer = (suivants: string[]) => {
    setChoisis(suivants);
    void save({ calendriers: suivants });
  };
  const basculer = (id: string, coche: boolean) => {
    const suivants = coche ? [...choisis, id] : choisis.filter((x) => x !== id);
    if (suivants.length > 0) enregistrer(suivants);
  };
  const ajouter = () => {
    const id = identifiant.trim();
    setIdentifiant('');
    if (id && !choisis.includes(id)) enregistrer([...choisis, id]);
  };
  return (
    <div className="panel-b">
      <div className="grid g2">
        <div className="field">
          <span>
            Agendas lus{' '}
            <Tip text="Tous les agendas auxquels ce compte Google a accès. Cochez ceux dont les rendez-vous doivent apparaître." />
          </span>
          {disponibles === null ? (
            <p className="small muted">Chargement des agendas…</p>
          ) : disponibles.etat === 'ok' && disponibles.agendas.length > 0 ? (
            <ul className="checks">
              {disponibles.agendas.map((a) => (
                <li key={a.id}>
                  <label className="check">
                    <input
                      type="checkbox"
                      checked={choisis.includes(a.id)}
                      onChange={(e) => basculer(a.id, e.target.checked)}
                    />
                    <span>
                      <b>{a.nom}</b>
                      {a.principal ? ' (principal)' : ''}
                      <small className="muted">
                        {' '}
                        · {a.role === 'reader' ? 'lecture' : 'accès complet'}
                      </small>
                    </span>
                  </label>
                </li>
              ))}
              {choisis
                .filter((id) => !disponibles.agendas.some((a) => a.id === id))
                .map((id) => (
                  <li key={id}>
                    <label className="check">
                      <input
                        type="checkbox"
                        checked
                        onChange={(e) => basculer(id, e.target.checked)}
                      />
                      <span>
                        <b>{id}</b>
                        <small className="muted"> · introuvable : à décocher</small>
                      </span>
                    </label>
                  </li>
                ))}
            </ul>
          ) : (
            <p className="small muted">
              {disponibles.etat === 'ok'
                ? 'Aucun agenda visible pour ce compte.'
                : disponibles.etat === 'erreur'
                  ? disponibles.erreur
                  : 'Agenda non branché.'}
            </p>
          )}
          <div className="row" style={{ gap: 8, marginTop: 8 }}>
            <input
              className="input"
              placeholder="Identifiant d'un autre agenda"
              aria-label="Identifiant d'un autre agenda"
              value={identifiant}
              onChange={(e) => setIdentifiant(e.target.value)}
            />
            <button className="btn sm" disabled={!identifiant.trim()} onClick={ajouter}>
              Ajouter
            </button>
          </div>
          <p className="small muted">
            Un agenda absent de la liste : ouvrez-le dans Google Agenda, puis collez son identifiant
            ici.
          </p>
        </div>
        <label className="field">
          <span>Marge autour des rendez-vous</span>
          <select
            className="input"
            value={r.tamponMin ?? 15}
            onChange={(e) => void save({ tamponMin: Number(e.target.value) })}
          >
            <option value={0}>Aucune</option>
            <option value={15}>15 minutes</option>
            <option value={30}>30 minutes</option>
          </select>
        </label>
      </div>
      <Verrou>L'OS ne lit que les plages occupées, pour proposer des créneaux libres.</Verrou>
      {error && <p className="small muted">{error}</p>}
    </div>
  );
}

function ChoixMessagerie({
  slug,
  clientDisponible,
  onChange,
}: {
  slug: string;
  clientDisponible: boolean;
  onChange: () => void;
}) {
  const [boite, setBoite] = useState<'google' | 'infomaniak'>('google');
  return (
    <>
      <div className="seg" style={{ alignSelf: 'flex-start' }}>
        <button className={boite === 'google' ? 'on' : ''} onClick={() => setBoite('google')}>
          Boîte Google
        </button>
        <button
          className={boite === 'infomaniak' ? 'on' : ''}
          onClick={() => setBoite('infomaniak')}
        >
          Boîte Infomaniak
        </button>
      </div>
      {boite === 'google' ? (
        <ConnecterGoogle slug={slug} clientDisponible={clientDisponible} onChange={onChange} />
      ) : (
        <BrancherInfomaniak slug={slug} onDone={onChange} />
      )}
    </>
  );
}

export function Connexions({ slug }: { slug: string }) {
  const [data, setData] = useState<ConnexionsReponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const load = useCallback(() => {
    fetchConnexions(slug).then(setData, (e: unknown) => setError(String(e)));
  }, [slug]);
  useEffect(load, [load]);

  if (error) return <div className="empty">{error}</div>;
  if (!data)
    return (
      <div className="empty" role="status" aria-live="polite">
        Chargement des connexions…
      </div>
    );
  return (
    <div className="stack">
      {location.hash.includes('google=ok') && (
        <div className="alert green">
          <div>Compte Google connecté : Gmail et Agenda sont branchés.</div>
        </div>
      )}
      {location.hash.includes('boite2=ok') && (
        <div className="alert green">
          <div>Seconde boîte connectée : ses mails apparaissent dans l’historique des fiches.</div>
        </div>
      )}
      {data.connexions.some((x) => x.kind === 'messagerie' && x.fournisseur === 'gmail') && (
        <SecondeBoite slug={slug} connectee={data.secondeBoite} />
      )}
      {data.googleDriveManquant && (
        <div className="panel">
          <div className="panel-b stack">
            <p style={{ margin: 0 }}>
              Google Drive n’est pas encore activé : reconnectez le compte Google pour que l’OS
              range les rapports du Diagnostic dans votre Drive.
            </p>
            <ConnecterGoogle
              slug={slug}
              clientDisponible={data.googleClientDisponible}
              onChange={load}
            />
          </div>
        </div>
      )}
      {!data.googleDriveManquant &&
        data.connexions.some(
          (x) => x.fournisseur === 'gmail' || x.fournisseur === 'google-agenda',
        ) && (
          <div className="panel">
            <div className="panel-b stack">
              <p style={{ margin: 0 }}>
                Le compte Google ne répond plus ou doit changer ? Reconnectez-le : la nouvelle
                autorisation remplace l'ancienne pour Gmail, Agenda et Drive.
              </p>
              <ConnecterGoogle
                slug={slug}
                clientDisponible={data.googleClientDisponible}
                onChange={load}
                libelle="Reconnecter le compte Google"
              />
            </div>
          </div>
        )}
      {!data.ecrituresReelles && (
        <div className="alert blue">
          <Icon name="lock" />
          <div>
            Écritures réelles désactivées : toute écriture vers un outil du client est simulée et
            notée au journal.
          </div>
        </div>
      )}
      {KINDS.map(([kind, label]) => {
        const c = data.connexions.find((x) => x.kind === kind);
        const infomaniak = data.connexions.some(
          (x) => x.kind === 'messagerie' && x.fournisseur === 'infomaniak',
        );
        return (
          <div key={kind} className="panel">
            <div className="panel-h">
              <div>
                <h2>{c ? (NOMS[c.fournisseur] ?? c.fournisseur) : label}</h2>
                <div className="small muted">{label}</div>
              </div>
              <Etat c={c} />
            </div>
            {kind !== 'crm' && c && (c.etat === 'erreur' || (c.secret && !c.secret.present)) && (
              <div className="panel-b">
                {c.fournisseur === 'infomaniak' ? (
                  <BrancherInfomaniak slug={slug} onDone={load} />
                ) : (
                  <ConnecterGoogle
                    slug={slug}
                    clientDisponible={data.googleClientDisponible}
                    onChange={load}
                  />
                )}
              </div>
            )}
            {kind === 'crm' && c?.fournisseur === 'hubspot' ? (
              <CrmHubspot slug={slug} c={c} options={data.options} onChange={load} />
            ) : kind === 'messagerie' && c && MESSAGERIES.includes(c.fournisseur) ? (
              <Messagerie slug={slug} c={c} onChange={load} />
            ) : kind === 'agenda' && c?.fournisseur === 'google-agenda' ? (
              <Agenda slug={slug} c={c} onChange={load} />
            ) : (
              <div className="panel-b stack">
                <p style={{ margin: 0 }}>
                  {c?.fournisseur === 'fake'
                    ? 'Données fictives de démonstration.'
                    : kind === 'crm'
                      ? "Le client utilise HubSpot ? Demandez à son administrateur HubSpot un jeton d'application privée (Paramètres > Intégrations > Applications privées) et collez-le ici. L'OS copie entreprises, contacts, transactions et tâches, sans rien modifier dans HubSpot tant que vous ne l'autorisez pas. S'il ne peut pas, cochez « Connexion en mode dégradé » pour utiliser votre propre clé personnelle HubSpot."
                      : kind === 'messagerie'
                        ? "Connectez la boîte mail utilisée pour ce mandat, chez Google ou chez Infomaniak : l'OS prépare vos emails en brouillon (vous les envoyez vous-même) et retrouve l'historique des échanges avec chaque contact."
                        : infomaniak
                          ? "La messagerie est chez Infomaniak : l'agenda se branche à part, avec un compte Google. L'OS lit vos rendez-vous pour le brief du jour et propose des créneaux libres."
                          : "L'agenda se branche en même temps que la messagerie, avec le même compte Google : l'OS lit vos rendez-vous pour le brief du jour et propose des créneaux libres."}
                </p>
                {c?.fournisseur === 'fake' ? null : kind === 'crm' ? (
                  <BrancherHubspot slug={slug} onDone={load} />
                ) : kind === 'messagerie' ? (
                  <ChoixMessagerie
                    slug={slug}
                    clientDisponible={data.googleClientDisponible}
                    onChange={load}
                  />
                ) : infomaniak ? (
                  <ConnecterGoogle
                    slug={slug}
                    clientDisponible={data.googleClientDisponible}
                    onChange={load}
                  />
                ) : null}
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}
