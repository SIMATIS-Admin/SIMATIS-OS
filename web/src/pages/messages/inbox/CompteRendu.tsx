import { useEffect, useId, useState, type ReactNode } from 'react';
import {
  compteRenduSujet,
  fetchCandidatsRdv,
  type CandidatRdv,
  type CorpsAcquittement,
  type DossierRdv,
  type LigneSuite,
} from '../../../api.js';
import { Icon } from '../../../icons.js';
import { CompteRenduRendu } from './CompteRenduRendu.js';
import { quandLong } from '../textes.js';
import { DejaFait, Pied, Principal, useDecision, useEnvoi } from './Pied.js';
import { jourDit } from './regles.js';
import { Lettre } from './Reponse.js';
import { useBrouillon } from './useBrouillon.js';

const NOUVEAU = '';
type Rdv = { eventId: string; titre: string; debut: string | null };
const dit = (r: Rdv) => (r.debut ? `${r.titre}, ${quandLong(r.debut)}` : r.titre);

export function Champ({ nom, children }: { nom: string; children: (id: string) => ReactNode }) {
  const id = useId();
  return (
    <div className="inbox-champ">
      <label htmlFor={id}>{nom}</label>
      {children(id)}
    </div>
  );
}

function ChoixRdv({
  liste,
  choix,
  onChoix,
}: {
  liste: Rdv[];
  choix: string;
  onChoix: (eventId: string) => void;
}) {
  return (
    <Champ nom="Rendez-vous">
      {(id) => (
        <select id={id} className="input" value={choix} onChange={(e) => onChoix(e.target.value)}>
          {liste.map((r) => (
            <option key={r.eventId} value={r.eventId}>
              {dit(r)}
            </option>
          ))}
          <option value={NOUVEAU}>Un rendez-vous absent de l’agenda</option>
        </select>
      )}
    </Champ>
  );
}

// Compte rendu à écrire ou à relire, rangé sur son rendez-vous.
export function CompteRendu() {
  const { s } = useDecision();
  const envoyer = useEnvoi();
  const { slug } = s.instance;
  const depart = s.compteRenduPrepare?.texte ?? s.reunion?.resume ?? '';
  const { texte, ecrire, etat, modifie } = useBrouillon(depart);
  const [candidats, setCandidats] = useState<CandidatRdv[] | null>(null);
  const [choix, setChoix] = useState(NOUVEAU);
  const [vide, setVide] = useState(false);
  useEffect(() => {
    let actuel = true;
    fetchCandidatsRdv(slug, s.id).then(
      (c) => {
        if (!actuel) return;
        setCandidats(c);
        setChoix(c.find((x) => x.propose)?.eventId ?? NOUVEAU);
      },
      () => actuel && setCandidats([]),
    );
    return () => {
      actuel = false;
    };
  }, [slug, s.id]);
  const dejaEcrit = candidats?.find((c) => c.eventId === choix)?.compteRendu;
  return (
    <>
      <ChoixRdv liste={candidats ?? []} choix={choix} onChoix={setChoix} />
      {dejaEcrit && (
        <p className="inbox-info">
          <span>Ce rendez-vous a déjà un compte rendu : il sera remplacé.</span>
        </p>
      )}
      <Lettre
        nom="Compte rendu"
        prepare={depart !== '' && !modifie}
        texte={texte}
        etat={etat}
        aide={
          depart
            ? s.compteRenduPrepare
              ? 'D’après la réunion'
              : 'Résumé repris de Wispr Flow'
            : 'Ce que vous retenez, ce qui a été décidé'
        }
        onChange={(t) => {
          setVide(false);
          ecrire(t);
        }}
      />
      <Pied alerte={vide ? 'Écrivez au moins une phrase avant de ranger.' : null}>
        <Principal
          icone="check"
          disabled={!candidats}
          onClick={() =>
            texte.trim()
              ? envoyer(
                  () =>
                    compteRenduSujet(slug, s.id, { ...(choix ? { eventId: choix } : {}), texte }),
                  'compte rendu rangé.',
                )
              : setVide(true)
          }
        >
          Ranger le compte rendu
        </Principal>
        <DejaFait />
      </Pied>
    </>
  );
}

/* ---------- Suite d'une visio ---------- */

// Le champ date-heure du navigateur travaille en heure locale, l'OS en UTC.
const versLocal = (iso: string) => {
  const d = new Date(iso);
  return new Date(d.getTime() - d.getTimezoneOffset() * 60_000).toISOString().slice(0, 16);
};
const complete = (l: LigneSuite) =>
  l.genre === 'diagnostic'
    ? l.nom.trim() !== ''
    : l.titre.trim() !== '' && (l.genre === 'rdv' ? l.debut : l.echeance) !== '';
const aFaire = (l: LigneSuite) =>
  l.genre === 'diagnostic' ? !l.existant : l.genre !== 'rdv' || !l.dejaAgenda;

function phrase(l: LigneSuite, maintenant: Date): [titre: string, detail: string] {
  if (l.genre === 'diagnostic') return [`Créer le diagnostic « ${l.nom} »`, 'Dans les diagnostics'];
  if (l.genre === 'rdv')
    return [
      `Ajouter le rendez-vous « ${l.titre} »`,
      l.debut ? `${quandLong(l.debut)}, dans l’agenda de l’OS` : 'Choisissez une date',
    ];
  return [
    `Créer la tâche « ${l.titre} »`,
    l.echeance
      ? `À faire pour ${jourDit(`${l.echeance}T12:00:00Z`, maintenant)}`
      : 'Choisissez une date',
  ];
}

export function SuiteVisio({ dossier }: { dossier: DossierRdv }) {
  const { s, maintenant } = useDecision();
  const envoyer = useEnvoi();
  const { slug } = s.instance;
  const depart = s.compteRenduPrepare?.texte ?? '';
  const range = dossier.range === true;
  const { deMarc = false, prepareeLe: vu } = s.compteRenduPrepare ?? {};
  // Un second enregistrement complète le compte rendu, même quand Marc le corrige.
  const { texte, ecrire, etat, modifie } = useBrouillon(depart, { completer: range && !deMarc });
  const [ouvertSur] = useState(vu);
  const complement = vu !== ouvertSur;
  const [edition, setEdition] = useState(false);
  const [eventId, setEventId] = useState(dossier.rdv?.eventId ?? NOUVEAU);
  const [candidats, setCandidats] = useState<Rdv[] | null>(null);
  const [contactId, setContactId] = useState(
    dossier.interlocuteurs.find((i) => i.principal)?.contactId ?? s.contact?.id ?? '',
  );
  const [cerveau, setCerveau] = useState(true);
  const [suite, setSuite] = useState(dossier.suite ?? []);
  const [edite, setEdite] = useState<LigneSuite['genre'] | null>(null);

  const changer = (l: LigneSuite) => setSuite((x) => x.map((y) => (y.genre === l.genre ? l : y)));
  const retenues = suite.filter((l) => l.coche && aFaire(l) && complete(l));
  const n = retenues.length + (cerveau ? 1 : 0);
  const choisirRdv = candidats !== null || !dossier.rdvCertain;
  const liste = candidats ?? dossier.candidats;
  const connus =
    dossier.rdv && !liste.some((r) => r.eventId === dossier.rdv!.eventId)
      ? [dossier.rdv, ...liste]
      : liste;

  const valider = () => {
    // Seules les lignes cochées partent, telles que le pilote les a laissées.
    const parts: NonNullable<CorpsAcquittement['suite']> = {};
    for (const l of retenues) {
      if (l.genre === 'diagnostic') parts.diagnostic = { nom: l.nom };
      else if (l.genre === 'rdv')
        parts.rdv = { titre: l.titre, debut: new Date(l.debut).toISOString() };
      else parts.relance = { titre: l.titre, echeance: l.echeance };
    }
    const corps: CorpsAcquittement = {
      // Déjà rangé : son rendez-vous est connu, et son texte ne repart que corrigé.
      ...(eventId && !range ? { eventId } : {}),
      ...(range && !modifie ? {} : { texte }),
      cerveau,
      contactId: contactId || null,
      ...(vu ? { vu } : {}),
      ...(retenues.length > 0 ? { suite: parts } : {}),
    };
    const cree = [
      !range ? 'compte rendu rangé' : modifie && 'compte rendu corrigé',
      parts.diagnostic && 'diagnostic créé',
      parts.rdv && 'rendez-vous ajouté',
      parts.relance && 'tâche créée',
    ].filter(Boolean);
    envoyer(
      () => compteRenduSujet(slug, s.id, corps),
      `${cree.join(', ') || (cerveau ? 'écrit dans le second cerveau' : 'rien d’ajouté')}.`,
    );
  };

  return (
    <>
      {range ? (
        <p className="inbox-info">
          <Icon name="check" />
          <span>Compte rendu rangé{dossier.rdv && ` sur ${dit(dossier.rdv)}`}</span>
        </p>
      ) : choisirRdv ? (
        <ChoixRdv liste={connus} choix={eventId} onChoix={setEventId} />
      ) : (
        <p className="inbox-info">
          <Icon name="cal" />
          <span>{dossier.rdv && dit(dossier.rdv)}</span>
          <button
            type="button"
            className="mails-lien"
            onClick={() => {
              setCandidats(dossier.candidats);
              fetchCandidatsRdv(slug, s.id).then(setCandidats, () => undefined);
            }}
          >
            Changer de rendez-vous
          </button>
        </p>
      )}
      {dossier.interlocuteurs.length > 0 && (
        <Champ nom="Interlocuteur">
          {(id) => (
            <select
              id={id}
              className="input"
              value={contactId}
              onChange={(e) => setContactId(e.target.value)}
            >
              {dossier.interlocuteurs.map((i) => (
                <option key={i.contactId} value={i.contactId}>
                  {i.entreprise ? `${i.nom}, ${i.entreprise}` : i.nom}
                </option>
              ))}
              <option value="">Personne</option>
            </select>
          )}
        </Champ>
      )}

      <div role="status">
        {complement && (
          <p className="inbox-info">
            <Icon name="alerte" />
            <span>Ce compte rendu vient d’être complété. Relisez-le avant de valider.</span>
          </p>
        )}
      </div>
      {edition ? (
        <>
          <Lettre nom="Compte rendu" prepare={false} texte={texte} etat={etat} onChange={ecrire} />
          <button type="button" className="mails-lien" onClick={() => setEdition(false)}>
            Terminer la modification
          </button>
        </>
      ) : (
        <details className="inbox-cr" open={complement}>
          <summary>
            <b>Compte rendu complet</b>{' '}
            <small>{deMarc ? 'Écrit par vous' : 'Rédigé par Claude, à relire'}</small>
          </summary>
          <CompteRenduRendu texte={texte} />
          <button type="button" className="btn sm" onClick={() => setEdition(true)}>
            <Icon name="edit" />
            Modifier le texte
          </button>
        </details>
      )}

      <h3>Claude propose</h3>
      <ul className="inbox-suites">
        <li>
          <label>
            <input type="checkbox" checked={cerveau} onChange={() => setCerveau(!cerveau)} />
            <span>
              <b>Écrire dans le second cerveau</b>
              <small>Le compte rendu y est ajouté à la fiche du client</small>
            </span>
          </label>
        </li>
        {suite.map((l) => {
          if (!aFaire(l)) return <DejaLa key={l.genre} l={l} />;
          const [titre, detail] = phrase(l, maintenant);
          return (
            <li key={l.genre}>
              <label>
                <input
                  type="checkbox"
                  checked={l.coche}
                  onChange={() => changer({ ...l, coche: !l.coche })}
                />
                <span>
                  <b>{titre}</b>
                  <small>{detail}</small>
                </span>
              </label>
              <button
                type="button"
                className="mails-bouton"
                aria-label={`Modifier : ${titre}`}
                title="Modifier"
                aria-expanded={edite === l.genre}
                onClick={() => setEdite(edite === l.genre ? null : l.genre)}
              >
                <Icon name="edit" />
              </button>
              {edite === l.genre && (
                <ModifierSuite l={l} onChange={changer} onFini={() => setEdite(null)} />
              )}
            </li>
          );
        })}
      </ul>
      <Pied alerte={texte.trim() ? null : 'Le compte rendu est vide.'}>
        <Principal icone="check" disabled={!texte.trim()} onClick={valider}>
          {n > 1
            ? `Valider ces ${n} choix`
            : n
              ? 'Valider ce choix'
              : !range
                ? 'Ranger le compte rendu'
                : modifie
                  ? 'Ranger la correction'
                  : 'Ne rien ajouter'}
        </Principal>
        <DejaFait />
      </Pied>
    </>
  );
}

function DejaLa({ l }: { l: LigneSuite }) {
  const texte =
    l.genre === 'diagnostic' && l.existant
      ? `Diagnostic déjà créé : ${l.existant.nom}`
      : l.genre === 'rdv' && l.dejaAgenda
        ? `Prochain rendez-vous déjà dans l’agenda : ${dit(l.dejaAgenda)}`
        : '';
  return (
    <li className="fait">
      <Icon name="check" />
      {texte}
    </li>
  );
}

function ModifierSuite({
  l,
  onChange,
  onFini,
}: {
  l: LigneSuite;
  onChange: (l: LigneSuite) => void;
  onFini: () => void;
}) {
  const nom = { diagnostic: 'Diagnostic', rdv: 'Rendez-vous', relance: 'Tâche' }[l.genre];
  return (
    <div className="inbox-modifier">
      <Champ nom={nom}>
        {(id) => (
          <input
            id={id}
            className="input"
            autoFocus
            value={l.genre === 'diagnostic' ? l.nom : l.titre}
            onChange={(e) =>
              onChange({
                ...(l.genre === 'diagnostic'
                  ? { ...l, nom: e.target.value }
                  : { ...l, titre: e.target.value }),
                coche: true,
              })
            }
          />
        )}
      </Champ>
      {l.genre === 'relance' && (
        <Champ nom="Pour quand">
          {(id) => (
            <input
              id={id}
              className="input"
              type="date"
              value={l.echeance}
              onChange={(e) => onChange({ ...l, echeance: e.target.value, coche: true })}
            />
          )}
        </Champ>
      )}
      {l.genre === 'rdv' && (
        <Champ nom="Date et heure">
          {(id) => (
            <input
              id={id}
              className="input"
              type="datetime-local"
              value={l.debut && versLocal(l.debut)}
              onChange={(e) =>
                onChange({
                  ...l,
                  debut: e.target.value && new Date(e.target.value).toISOString(),
                  coche: true,
                })
              }
            />
          )}
        </Champ>
      )}
      <button type="button" className="btn sm" onClick={onFini}>
        <Icon name="check" />
        C’est bon
      </button>
    </div>
  );
}
