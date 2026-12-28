import { useEffect, useMemo, useState } from 'react';
import {
  createTache,
  decider,
  envoyerMailRelanceProspection,
  fetchFiche,
  fetchMailsFiche,
  fetchProspection,
  marquerTacheFaite,
  updateTache,
  type Evenement,
  type FicheDetail,
  type KindFiche,
  type PropositionItem,
  type SignatureProspection,
} from '../api.js';
import {
  chronologie,
  decoderEntites,
  ficheAppel,
  htmlEnTexte,
  redigerMail,
  suitesProposees,
  tachesReglees,
  type ActionRelance,
} from '../aideRelance.js';
import { Chronologie, Faits } from './AideRelanceSituation.js';
import { Fenetre } from './Fenetre.js';

export const dansJours = (n: number) => {
  const d = new Date();
  d.setDate(d.getDate() + n);
  d.setHours(9, 0, 0, 0);
  return d;
};

const situer = (action: ActionRelance, sequence: EtapeSequence | undefined) =>
  [
    sequence ? `Action ${sequence.n} sur ${sequence.total}` : null,
    action.instance?.nom,
    action.contact,
    action.etape,
  ]
    .filter(Boolean)
    .join(' · ');

function Jauge({ n, total }: EtapeSequence) {
  return (
    <div
      className="aide-jauge"
      role="progressbar"
      aria-label="Avancement de la séquence"
      aria-valuemin={0}
      aria-valuemax={total}
      aria-valuenow={n - 1}
    >
      <span className="aide-jauge-barre">
        <span style={{ width: `${((n - 1) / total) * 100}%` }} />
      </span>
      <span className="aide-jauge-texte">
        {n - 1} traitée(s) sur {total}
      </span>
    </div>
  );
}

// Claude a étudié les échanges et conseille de ne pas écrire : un clic applique la suite qu'il
// propose, un autre ouvre le mail habituel.
function ConseilRelance({
  slug,
  action,
  conseil,
  sequence,
  onFermer,
  onRelancer,
  onFait,
}: {
  slug: string;
  action: ActionRelance;
  conseil: PropositionItem;
  sequence?: EtapeSequence | undefined;
  onFermer: () => void;
  onRelancer: () => void;
  onFait: (jours: number, simulation: boolean, ecartee: true) => void;
}) {
  const [enCours, setEnCours] = useState(false);
  // Un refus est définitif : le serveur ne rejoue pas une décision déjà prise.
  const [erreur, setErreur] = useState<string | null>(null);
  const { raison, suite } = conseil.contenu as {
    raison: string;
    suite: { action: 'reporter'; date: string } | { action: 'clore' };
  };
  const tacheIds = tachesReglees(action, conseil);
  const taches = tacheIds.length > 1 ? `les ${tacheIds.length} tâches` : 'la tâche';
  const date =
    suite.action === 'reporter'
      ? new Date(`${suite.date}T12:00:00Z`).toLocaleDateString('fr-FR', {
          weekday: 'long',
          day: 'numeric',
          month: 'long',
          timeZone: 'UTC',
        })
      : null;

  const accepter = async () => {
    setEnCours(true);
    setErreur(null);
    try {
      // Ce que montre la fenêtre : une tâche échue depuis le conseil suit, une tâche reportée non.
      const portees = conseil.contenu.tacheIds as string[];
      const autres =
        tacheIds.length !== portees.length || tacheIds.some((id) => !portees.includes(id));
      const r = await decider(
        action.instance?.slug ?? slug,
        conseil.id,
        'valider',
        autres ? { ...conseil.contenu, tacheIds } : undefined,
      );
      const resultat = r.resultat as { erreur?: string; simulation?: boolean } | null;
      if (r.statut === 'echec') throw new Error(resultat?.erreur ?? 'raison inconnue');
      const jours =
        suite.action === 'reporter'
          ? Math.ceil((Date.parse(suite.date) - Date.now()) / 86_400_000)
          : 0;
      onFait(jours, resultat?.simulation === true, true);
    } catch (e) {
      setErreur(
        `La suite n’a pas pu être appliquée : ${e instanceof Error ? e.message : String(e)}${sequence ? ' Passez à la suivante, ou relancez quand même.' : ''}`,
      );
      setEnCours(false);
    }
  };

  return (
    <Fenetre
      titre={action.entreprise}
      sousTitre={situer(action, sequence)}
      tiroir={!sequence}
      onFermer={onFermer}
      pied={
        <div className="aide-pied">
          <div className="aide-pied-principal">
            <button
              className="btn primary aide-grand"
              type="button"
              disabled={enCours || erreur !== null}
              onClick={() => void accepter()}
            >
              {date ? `Reporter au ${date}` : `Clore ${taches}`}
            </button>
          </div>
          <div className="aide-pied-ligne aide-pied-secondaire">
            <button className="btn sm" type="button" disabled={enCours} onClick={onRelancer}>
              Relancer quand même
            </button>
            {sequence && (
              <button
                className="btn sm ghost"
                type="button"
                disabled={enCours}
                onClick={sequence.onPasser}
              >
                Passer
              </button>
            )}
          </div>
        </div>
      }
    >
      {sequence && <Jauge {...sequence} />}
      <section className="aide-mission" aria-label="Le conseil de Claude">
        <span className="aide-mission-etiquette">Conseil de Claude</span>
        <p className="aide-mission-titre">Ne pas relancer {action.contact ?? action.entreprise}</p>
        <p className="aide-mission-pourquoi">{raison}</p>
      </section>
      {erreur && (
        <p className="aide-message" role="alert">
          {erreur}
        </p>
      )}
    </Fenetre>
  );
}

// Une action de relance : le conseil de Claude d'abord s'il y en a un, sinon le mail ou l'appel.
export function VoletRelance(props: Parameters<typeof VoletAction>[0]) {
  const [malgreTout, setMalgreTout] = useState(false);
  const { prepare } = props;
  if (prepare?.type === 'relance.ecartee' && !malgreTout)
    return (
      <ConseilRelance
        slug={props.slug}
        action={props.action}
        conseil={prepare}
        sequence={props.sequence}
        onFermer={props.onFermer}
        onRelancer={() => setMalgreTout(true)}
        onFait={props.onFait}
      />
    );
  return <VoletAction {...props} />;
}

// L'action ouverte : le mail préparé ou la fiche d'appel, avec ce qu'on peut en faire. Seul, c'est
// un tiroir ; dans la séquence, c'est une fenêtre qui avance d'une action à la suivante.
export type EtapeSequence = { n: number; total: number; onPasser: () => void };

function VoletAction({
  slug,
  action,
  prepare,
  sequence,
  ecarter = true,
  onFermer,
  onMasquer,
  onFait,
}: {
  slug: string;
  action: ActionRelance;
  // Brouillon déjà rédigé par la routine (créneaux libres compris), en attente de validation.
  prepare: PropositionItem | null;
  sequence?: EtapeSequence;
  ecarter?: boolean;
  onFermer: () => void;
  onMasquer: (jours: number, pourToujours: boolean) => void;
  // `simulation` : fait dans l'OS, mais HubSpot n'a pas été modifié. `ecartee` : relance reportée ou
  // close sur le conseil de Claude, sans qu'un mail soit parti.
  onFait: (jours: number, simulation?: boolean, ecartee?: boolean) => void;
}) {
  // Une action d'un autre mandat s'écrit dans ce mandat, jamais dans l'espace affiché.
  const espace = action.instance?.slug ?? slug;
  const brouillon = useMemo(() => redigerMail(action), [action]);
  const fiche = useMemo(() => ficheAppel(action), [action]);
  // Marc relance malgré le conseil : il n'y a pas de texte préparé, mais le conseil reste à clore.
  const redige = prepare?.type === 'email.brouillon' ? prepare : null;
  const objetPrepare = typeof redige?.contenu.objet === 'string' ? redige.contenu.objet : '';
  const textePrepare = useMemo(
    () => (typeof redige?.contenu.corps === 'string' ? htmlEnTexte(redige.contenu.corps) : ''),
    [redige],
  );
  const raison = typeof redige?.contenu.raison === 'string' ? redige.contenu.raison : null;
  const aVerifier = [redige?.contenu.controles]
    .flat()
    .filter((x): x is string => typeof x === 'string' && x.trim() !== '');
  const tacheIds = tachesReglees(action, prepare);
  // Le texte de la routine, quand il existe, est le point de départ : Marc peut le reprendre.
  const [objet, setObjet] = useState(redige ? objetPrepare : brouillon.objet);
  const [corps, setCorps] = useState(redige ? textePrepare : brouillon.corps);
  const [resultat, setResultat] = useState('joint');
  const [suites, setSuites] = useState<ReturnType<typeof suitesProposees> | null>(null);
  const [choix, setChoix] = useState(0);
  // Suite planifiée après un mail envoyé : la première par défaut, au choix de Marc.
  const [suiteMail, setSuiteMail] = useState(0);
  const [message, setMessage] = useState('');
  const [enCours, setEnCours] = useState(false);
  const [cree, setCree] = useState(false);
  // Le mail est parti : si la suite échoue, le bouton d'envoi ne doit pas le faire partir deux fois.
  const [parti, setParti] = useState(false);
  const [bloque, setBloque] = useState(false);
  const [signatures, setSignatures] = useState<SignatureProspection[]>([]);
  const [signatureId, setSignatureId] = useState('');
  const [historique, setHistorique] = useState<Evenement[] | 'chargement' | 'indisponible'>(
    'chargement',
  );
  const [detail, setDetail] = useState<
    { cible: FicheDetail | null; contact: FicheDetail | null } | 'chargement' | 'indisponible'
  >('chargement');
  const [complets, setComplets] = useState<Record<string, string>>({});
  const [canalChoisi, setCanalChoisi] = useState<'mail' | 'appel' | null>(null);

  const cible: { kind: KindFiche; id: string } | null = action.contactId
    ? { kind: 'contact', id: action.contactId }
    : action.opportuniteId
      ? { kind: 'affaire', id: action.opportuniteId }
      : action.entrepriseId
        ? { kind: 'entreprise', id: action.entrepriseId }
        : null;
  const ficheCle = cible ? `${cible.kind}:${cible.id}` : '';

  // La fiche du contact donne ce que la file ne porte pas toujours (numéro, adresse, notes, appels,
  // rendez-vous). Pour une affaire, le contact est celui qui lui est lié.
  useEffect(() => {
    if (!cible) {
      setDetail({ cible: null, contact: null });
      return;
    }
    let actif = true;
    setDetail('chargement');
    void (async () => {
      try {
        const f = (await fetchFiche(espace, cible.kind, cible.id)) ?? null;
        const idContact = cible.kind === 'contact' ? null : (f?.liens?.contact?.id ?? null);
        const contact =
          cible.kind === 'contact'
            ? f
            : idContact
              ? ((await fetchFiche(espace, 'contact', idContact).catch(() => null)) ?? null)
              : null;
        if (actif) setDetail({ cible: f, contact });
      } catch {
        if (actif) setDetail('indisponible');
      }
    })();
    return () => {
      actif = false;
    };
  }, [espace, ficheCle]);
  const fiches = typeof detail === 'object' ? detail : null;
  const champ = (cle: string) => {
    const v = fiches?.contact?.fiche[cle];
    return typeof v === 'string' && v.trim() ? v.trim() : null;
  };
  const destinataire = typeof redige?.contenu.to === 'string' ? redige.contenu.to : null;
  const email = action.email ?? destinataire ?? champ('email');
  const telephone = action.telephone ?? champ('telephone');
  // Sans numéro, l'appel est impossible : la relance se fait par mail d'office. Avec un numéro,
  // Marc choisit ; par défaut, le canal que l'OS propose.
  const canal: 'mail' | 'appel' = !telephone ? 'mail' : (canalChoisi ?? action.canal);
  const mail = canal === 'mail';
  const suitesMail = suitesProposees('mail', undefined, !!telephone);

  // Les signatures sont celles des campagnes ; la signature par défaut est déjà choisie.
  useEffect(() => {
    if (!mail) return;
    let actif = true;
    void (async () => {
      try {
        const v = await fetchProspection(espace);
        if (!actif) return;
        setSignatures(v.signatures);
        setSignatureId(v.signatures.find((x) => x.defaut)?.id ?? '');
      } catch {
        // Sans signature disponible, le mail part sans : le choix « Sans signature » reste valable.
      }
    })();
    return () => {
      actif = false;
    };
  }, [espace, mail]);

  // L'historique des échanges est lu dans la messagerie, à part : il peut prendre quelques secondes.
  useEffect(() => {
    if (!cible) {
      setHistorique([]);
      return;
    }
    let actif = true;
    setHistorique('chargement');
    void (async () => {
      try {
        const r = await fetchMailsFiche(espace, cible.kind, cible.id);
        if (actif) setHistorique(r.mails);
      } catch {
        if (actif) setHistorique('indisponible');
      }
    })();
    return () => {
      actif = false;
    };
  }, [espace, ficheCle]);
  const mails = Array.isArray(historique)
    ? historique
        .filter((m) => m.type === 'email' && m.mail)
        .sort((a, b) => b.at.localeCompare(a.at))
    : [];
  const dernierEnvoye = mails.find((m) => m.mail?.sens === 'envoye');
  const derniereReponse = mails.find(
    (m) => m.mail?.sens === 'recu' && (!dernierEnvoye || m.at > dernierEnvoye.at),
  );
  const fil = (dernierEnvoye ?? derniereReponse ?? mails[0])?.mail?.fil;
  // Tout le reste de l'historique (notes, appels, rendez-vous, mails plus anciens), sans répéter les
  // deux mails déjà mis en avant.
  const miseEnAvant = new Set([derniereReponse?.id, dernierEnvoye?.id]);
  const autres = chronologie(
    Array.isArray(historique) ? mails : null,
    fiches?.contact?.historique ?? fiches?.cible?.historique ?? [],
  ).filter((e) => !miseEnAvant.has(e.id));

  // L'aperçu d'un mail est tronqué : à l'ouverture, on va chercher le texte complet.
  const chargerComplet = async (m: Evenement) => {
    if (!cible || m.mail?.charge || complets[m.id] !== undefined) return;
    try {
      const r = await fetchMailsFiche(espace, cible.kind, cible.id, m.id);
      const texte = r?.mails?.find((x) => x.id === m.id)?.mail?.corps;
      if (texte) setComplets((c) => ({ ...c, [m.id]: texte }));
    } catch {
      // L'aperçu reste affiché : rien d'autre à faire.
    }
  };

  const objetFinal = objet;
  const corpsFinal = corps;

  // Un mail d'une action : brouillon ou envoi direct, avec la signature choisie. Le brouillon préparé
  // par la routine est écarté une fois le mail parti ou déposé, pour ne pas rester en double dans l'Inbox.
  const ecrireMail = async (mode: 'brouillon' | 'envoi') => {
    if (!email) return;
    setEnCours(true);
    setMessage('');
    try {
      const r = await envoyerMailRelanceProspection(espace, {
        to: email,
        objet,
        corps,
        signatureId: signatureId || null,
        mode,
        ...(fil ? { threadId: fil } : {}),
      });
      if (r.simulation) {
        setMessage(
          mode === 'envoi'
            ? 'Envoi simulé : les écritures réelles sont fermées, rien n’est parti. L’action reste à faire.'
            : 'Brouillon simulé : l’écriture réelle dans la messagerie est fermée.',
        );
        setEnCours(false);
        return;
      }
      if (prepare) await decider(espace, prepare.id, 'ecarter').catch(() => undefined);
      if (mode === 'brouillon') {
        setCree(true);
        setMessage('Brouillon créé dans votre messagerie : relisez-le et envoyez-le.');
        setEnCours(false);
        return;
      }
      // Envoyé : l'action est faite, la suite choisie est planifiée et on passe à la suivante.
      setParti(true);
      await cloturer(suitesMail[suiteMail], true);
    } catch (e) {
      const motif = e instanceof Error ? e.message : String(e);
      setMessage(
        mode === 'envoi'
          ? `L’envoi a échoué, rien n’a été clôturé. ${motif}`
          : `La création du brouillon a échoué. ${motif}`,
      );
      setEnCours(false);
    }
  };

  const copier = async () => {
    try {
      await navigator.clipboard.writeText(`${objetFinal}\n\n${corpsFinal}`);
      setMessage('Mail copié : collez-le dans votre messagerie.');
    } catch {
      setMessage('Copie impossible : sélectionnez le texte à la main.');
    }
  };

  // L'action est faite : tâches closes, suite planifiée dans l'OS (jamais dans le CRM).
  const cloturer = async (
    suite: ReturnType<typeof suitesProposees>[number] | undefined,
    mailParti = parti,
  ) => {
    if (!suite) return;
    setEnCours(true);
    let simulation = false;
    try {
      for (const id of tacheIds) {
        const r = await marquerTacheFaite(espace, id);
        if ((r as { simulation?: boolean } | null)?.simulation === true) simulation = true;
      }
      if (suite.canal)
        await createTache(espace, {
          titre: `${suite.canal === 'appel' ? 'Rappeler' : 'Relancer par mail'} ${action.entreprise}`,
          type: suite.canal,
          echeance: dansJours(suite.jours).toISOString(),
          contactId: action.contactId,
          entrepriseId: action.entrepriseId,
          opportuniteId: action.opportuniteId,
          hubspot: false,
        });
      // Écrit ailleurs ou appelé : le texte préparé ne doit pas revenir plus tard. Après un envoi,
      // il est déjà écarté.
      if (prepare && !mailParti)
        await decider(espace, prepare.id, 'ecarter').catch(() => undefined);
      onFait(suite.jours, simulation);
    } catch (e) {
      setBloque(mailParti);
      setMessage(
        mailParti
          ? `Le mail est bien parti, mais la suite n’a pas pu être enregistrée (${e instanceof Error ? e.message : String(e)}). Réessayez avec « Mail envoyé », ou continuez : la tâche reviendra dans 7 jours.`
          : "L'enregistrement a échoué. Réessayez.",
      );
      setEnCours(false);
    }
  };
  // Le CRM refuse de cocher la tâche, mais le mail est parti : on la décale dans l'OS seul, pour que
  // ce contact ne soit pas proposé de nouveau tout de suite.
  const continuer = async () => {
    setEnCours(true);
    try {
      for (const id of tacheIds)
        await updateTache(espace, id, {
          echeance: dansJours(7).toISOString(),
          localSeul: true,
        });
      onFait(7);
    } catch {
      setMessage('Le mail est bien parti, mais la tâche n’a pas pu être décalée. Réessayez.');
      setEnCours(false);
    }
  };
  const valider = () => cloturer(suites?.[choix]);

  // Le brouillon de la routine peut arriver après l'ouverture : il remplace alors le texte de départ.
  useEffect(() => {
    if (!redige) return;
    setObjet(objetPrepare);
    setCorps(textePrepare);
  }, [redige?.id]);

  const verbe = mail ? 'Écrire à' : 'Appeler';
  const cibleNom = action.contact ?? action.entreprise;

  const enveloppe = (
    <svg className="aide-avion" viewBox="0 0 24 24" width="18" height="18" aria-hidden="true">
      <path
        d="M21.5 3.5 2.8 10.7c-.7.3-.7 1.3 0 1.5l5.3 1.9 2 5.3c.3.7 1.2.7 1.5 0L21.5 3.5Z M8.1 14.1 21.5 3.5"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.8"
        strokeLinejoin="round"
        strokeLinecap="round"
      />
    </svg>
  );

  return (
    <Fenetre
      titre={action.entreprise}
      sousTitre={situer(action, sequence)}
      tiroir={!sequence}
      large={!!sequence}
      // Fermer pendant un envoi en perdrait le résultat : il faut d'abord savoir s'il est parti.
      onFermer={() => {
        if (enCours) setMessage('Envoi en cours, encore un instant…');
        else onFermer();
      }}
      pied={
        suites ? (
          <button
            className="btn primary aide-grand"
            type="button"
            onClick={() => void valider()}
            disabled={enCours}
          >
            {sequence ? 'Valider et passer à la suivante' : 'Valider et continuer'}
          </button>
        ) : (
          <div className="aide-pied">
            {mail && !email && (
              <p className="muted small" role="note">
                {action.contactId
                  ? "Aucune adresse mail pour ce contact : ajoutez-la sur sa fiche pour pouvoir envoyer d'ici."
                  : "Cette action n'est liée à aucun contact : rattachez-la à un contact pour pouvoir envoyer d'ici."}
              </p>
            )}
            <div className="aide-pied-principal">
              {mail ? (
                <>
                  <span className="aide-ensuite">
                    <label className="muted small" htmlFor="aide-suite-mail">
                      Ensuite :
                    </label>
                    <select
                      id="aide-suite-mail"
                      value={suiteMail}
                      onChange={(e) => setSuiteMail(Number(e.target.value))}
                    >
                      {suitesMail.map((x, i) => (
                        <option key={x.libelle} value={i}>
                          {x.libelle}
                        </option>
                      ))}
                    </select>
                  </span>
                  {email && (
                    <span className="aide-envoyer">
                      <select
                        aria-label="Signature"
                        value={signatureId}
                        onChange={(e) => setSignatureId(e.target.value)}
                      >
                        <option value="">Sans signature</option>
                        {signatures.map((x) => (
                          <option key={x.id} value={x.id}>
                            Signature : {x.nom}
                          </option>
                        ))}
                      </select>
                      <button
                        className="btn primary aide-grand"
                        type="button"
                        onClick={() => void ecrireMail('envoi')}
                        disabled={enCours || parti}
                        title={`Envoie ce mail à ${email}${signatureId ? ' avec la signature choisie' : ''}, clôt l'action et passe à la suivante.`}
                      >
                        {enveloppe}
                        Envoyer le mail
                      </button>
                    </span>
                  )}
                </>
              ) : (
                <button
                  className="btn primary aide-grand"
                  type="button"
                  onClick={() => setSuites(suitesProposees(canal, resultat, !!telephone))}
                >
                  Appel passé
                </button>
              )}
            </div>
            <div className="aide-pied-ligne aide-pied-secondaire">
              <span className="muted small">Reporter :</span>
              <button
                className="btn sm ghost"
                type="button"
                disabled={enCours}
                onClick={() => onMasquer(1, false)}
              >
                Demain
              </button>
              <button
                className="btn sm ghost"
                type="button"
                disabled={enCours}
                onClick={() => onMasquer(3, false)}
              >
                +3 jours
              </button>
              <button
                className="btn sm ghost"
                type="button"
                disabled={enCours}
                onClick={() => onMasquer(7, false)}
              >
                +7 jours
              </button>
              <span className="aide-ecart" />
              {mail && (
                <button
                  className="btn sm"
                  type="button"
                  disabled={enCours}
                  onClick={() => void cloturer(suitesMail[suiteMail])}
                  title="Vous l'avez déjà envoyé vous-même : l'action est clôturée et on passe à la suivante."
                >
                  Mail envoyé
                </button>
              )}
              {bloque && (
                <button
                  className="btn sm"
                  type="button"
                  disabled={enCours}
                  onClick={() => void continuer()}
                >
                  Continuer
                </button>
              )}
              {sequence && (
                <button
                  className="btn sm ghost"
                  type="button"
                  disabled={enCours}
                  onClick={sequence.onPasser}
                >
                  Passer
                </button>
              )}
              {ecarter && (
                <button
                  className="btn sm ghost danger"
                  type="button"
                  disabled={enCours}
                  onClick={() => onMasquer(0, true)}
                  title="Retire cette action de la liste pour toujours. La tâche et le CRM ne sont pas modifiés."
                >
                  Pas pertinent
                </button>
              )}
            </div>
          </div>
        )
      }
    >
      {sequence && <Jauge {...sequence} />}
      <section className="aide-mission" aria-label="L'action">
        <span className="aide-mission-etiquette">À faire</span>
        <p className="aide-mission-titre">
          {verbe} {cibleNom}
        </p>
        {raison && <p className="aide-mission-pourquoi">{raison}</p>}
        {aVerifier.length > 0 && (
          <ul className="aide-mission-verifier" aria-label="À vérifier avant d’envoyer">
            {aVerifier.map((x) => (
              <li key={x}>{x}</li>
            ))}
          </ul>
        )}
        <p className="aide-mission-raisons">
          {action.raisons.map((r, i) => (
            <span key={i}>{r.texte}</span>
          ))}
          {action.derniereActivite && (
            <span className="muted">
              Dernière activité : {new Date(action.derniereActivite).toLocaleDateString('fr-FR')}
            </span>
          )}
        </p>
      </section>
      <div className="aide-duo">
        <div className="aide-redaction">
          {!suites && telephone && (
            <div className="aide-canal" role="radiogroup" aria-label="Canal de la relance">
              <span className="muted small">Relancer par :</span>
              <span className="aide-segment">
                {(['mail', 'appel'] as const).map((c) => (
                  <button
                    key={c}
                    type="button"
                    role="radio"
                    aria-checked={canal === c}
                    className={canal === c ? 'on' : ''}
                    onClick={() => setCanalChoisi(c)}
                  >
                    {c === 'mail' ? 'Mail' : `Appel · ${telephone}`}
                  </button>
                ))}
              </span>
            </div>
          )}
          {!suites && !telephone && action.canal === 'appel' && fiches && (
            <p className="muted small" role="note">
              Aucun numéro pour ce contact : la relance se fait par mail.
            </p>
          )}
          {suites ? (
            <div className="aide-suite" role="radiogroup" aria-label="Suite proposée">
              <p>
                <b>Fait.</b> Que faut-il planifier ensuite ?
              </p>
              {suites.map((s, i) => (
                <label key={s.libelle}>
                  <input
                    type="radio"
                    name="suite"
                    checked={choix === i}
                    onChange={() => setChoix(i)}
                  />
                  <span>{s.libelle}</span>
                </label>
              ))}
            </div>
          ) : mail ? (
            <div className="aide-mail-carte">
              {email && (
                <p className="aide-dest">
                  <span className="muted">À</span> <b>{email}</b>
                </p>
              )}
              <div className="aide-champ aide-champ-objet">
                <label htmlFor="aide-objet">Objet</label>
                <input
                  id="aide-objet"
                  type="text"
                  value={objet}
                  onChange={(e) => setObjet(e.target.value)}
                />
              </div>
              <div className="aide-champ">
                <label htmlFor="aide-corps">
                  {redige
                    ? 'Mail préparé par Claude (modifiable, signature au choix à l’envoi)'
                    : 'Mail préparé (modifiable, signature au choix à l’envoi)'}
                </label>
                <textarea
                  id="aide-corps"
                  value={corps}
                  onChange={(e) => setCorps(e.target.value)}
                />
              </div>
              <div className="aide-outils">
                <span className="muted small">Autrement :</span>
                <button className="btn sm ghost" type="button" onClick={() => void copier()}>
                  Copier le mail
                </button>
                {email && (
                  <button
                    className="btn sm ghost"
                    type="button"
                    onClick={() => void ecrireMail('brouillon')}
                    disabled={enCours || cree}
                  >
                    Créer le brouillon Gmail
                  </button>
                )}
                {email && (
                  <a
                    className="btn sm ghost"
                    href={`mailto:${email}?subject=${encodeURIComponent(objetFinal)}&body=${encodeURIComponent(corpsFinal)}`}
                  >
                    Ouvrir dans ma messagerie
                  </a>
                )}
              </div>
            </div>
          ) : (
            <>
              <dl className="aide-fiche">
                <dt>Objectif de l'appel</dt>
                <dd>{fiche.objectif}</dd>
                <dt>Pour ouvrir</dt>
                <dd>« {fiche.ouverture} »</dd>
                <dt>Deux questions</dt>
                <dd>
                  <ul>
                    {fiche.questions.map((q) => (
                      <li key={q}>{q}</li>
                    ))}
                  </ul>
                </dd>
                {telephone && (
                  <>
                    <dt>Téléphone</dt>
                    <dd>
                      <a href={`tel:${telephone}`}>{telephone}</a>
                    </dd>
                  </>
                )}
              </dl>
              <div className="aide-champ">
                <label htmlFor="aide-resultat">Résultat de l'appel</label>
                <select
                  id="aide-resultat"
                  value={resultat}
                  onChange={(e) => setResultat(e.target.value)}
                >
                  <option value="joint">Joint, échange fait</option>
                  <option value="absent">Pas de réponse</option>
                  <option value="message">Message laissé</option>
                </select>
              </div>
            </>
          )}
          {message && (
            <p className="aide-message" role="status">
              {message}
            </p>
          )}
        </div>
        <section className="aide-contexte aide-histo" aria-label="Situation et historique">
          <b>Pour vous remettre dans le contexte</b>
          {fiches && (
            <Faits
              action={action}
              email={email}
              telephone={telephone}
              contact={fiches.contact}
              cible={fiches.cible}
            />
          )}
          {historique === 'chargement' ? (
            <p className="muted small">Lecture de la messagerie…</p>
          ) : historique === 'indisponible' ? (
            <p className="muted small">Historique indisponible pour le moment.</p>
          ) : mails.length === 0 ? (
            <p className="muted small">Aucun mail échangé avec ce contact.</p>
          ) : (
            <>
              <p className="muted small">
                {mails.length} mail(s) échangé(s)
                {derniereReponse ? ' · le contact a répondu depuis votre dernier mail' : ''}
              </p>
              {[derniereReponse, dernierEnvoye]
                .filter((m): m is Evenement => !!m)
                .map((m) => (
                  <details
                    key={m.id}
                    className="aide-mail"
                    open={m === derniereReponse}
                    onToggle={(e) => {
                      if (e.currentTarget.open) void chargerComplet(m);
                    }}
                  >
                    <summary>
                      <span className={`badge ${m.mail?.sens === 'recu' ? 'green' : 'blue'}`}>
                        {m.mail?.sens === 'recu' ? 'Réponse reçue' : 'Votre dernier mail'}
                      </span>{' '}
                      {new Date(m.at).toLocaleDateString('fr-FR')} · {m.mail?.objet}
                    </summary>
                    <pre>
                      {decoderEntites(complets[m.id] ?? m.mail?.corps ?? m.texte ?? '').slice(
                        0,
                        4000,
                      ) || '(contenu indisponible)'}
                    </pre>
                  </details>
                ))}
            </>
          )}
          {autres.length > 0 && (
            <details className="aide-plus">
              <summary>Voir les autres échanges ({autres.length})</summary>
              <Chronologie evenements={autres} />
            </details>
          )}
        </section>
      </div>
    </Fenetre>
  );
}
