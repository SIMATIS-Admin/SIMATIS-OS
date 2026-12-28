import { useEffect, useMemo, useState } from 'react';
import {
  decider,
  envoyerMailRelanceProspection,
  fetchFiche,
  fetchMailsFiche,
  fetchProspection,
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
  pointsAVerifier,
  redigerMail,
  suitesProposees,
  tachesReglees,
  type ActionRelance,
  type Suite,
} from '../aideRelance.js';
import {
  A_VERIFIER,
  cloreRelance,
  decalerRelance,
  envoyerRelance,
  type Relance,
} from '../envoiRelance.js';
import { Chronologie, Faits } from './AideRelanceSituation.js';
import { Fenetre } from './Fenetre.js';

const situer = (action: ActionRelance, sequence: EtapeSequence | undefined) =>
  [
    sequence ? `Action ${sequence.n} sur ${sequence.total}` : null,
    action.instance?.nom,
    action.contact,
    action.etape,
  ]
    .filter(Boolean)
    .join(' · ');

// Une fenêtre s'annonce par l'entreprise et la place dans la file ; la page montre déjà la file, son
// titre dit le geste.
const entete = (
  action: ActionRelance,
  sequence: EtapeSequence | undefined,
  geste: string,
  page: boolean,
) =>
  page
    ? {
        titre: geste,
        sousTitre: [action.contact ? action.entreprise : null, action.instance?.nom, action.etape]
          .filter(Boolean)
          .join(' · '),
      }
    : { titre: action.entreprise, sousTitre: situer(action, sequence) };

// Dans la page, la ligne d'envoi porte aussi le nom du destinataire : la suite s'y dit en peu de mots.
const suiteCourte = ({ canal, jours, libelle }: Suite) =>
  canal ? `${canal === 'appel' ? 'appel' : 'mail'} dans ${jours} jours` : libelle;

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
  cadre: Cadre = Fenetre,
  verrou = false,
  onFermer,
  onRelancer,
  onFait,
}: {
  slug: string;
  action: ActionRelance;
  conseil: PropositionItem;
  sequence?: EtapeSequence | undefined;
  cadre?: typeof Fenetre | undefined;
  verrou?: boolean | undefined;
  onFermer: () => void;
  onRelancer: () => void;
  onFait: (jours: number, simulation: boolean, ecartee: true) => void;
}) {
  const page = Cadre !== Fenetre;
  const geste = `Ne pas relancer ${action.contact ?? action.entreprise}`;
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
    <Cadre
      {...entete(action, sequence, geste, page)}
      tiroir={!sequence}
      onFermer={onFermer}
      pied={
        <div className="aide-pied">
          <div className="aide-pied-principal">
            <button
              className="btn primary aide-grand"
              type="button"
              disabled={enCours || erreur !== null || verrou}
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
      {sequence && !page && <Jauge {...sequence} />}
      <section className="aide-mission" aria-label="Le conseil de Claude">
        <span className="aide-mission-etiquette">Conseil de Claude</span>
        {!page && <p className="aide-mission-titre">{geste}</p>}
        <p className="aide-mission-pourquoi">{raison}</p>
      </section>
      {erreur && (
        <p className="aide-message" role="alert">
          {erreur}
        </p>
      )}
    </Cadre>
  );
}

// Le temps de voir que la feuille a changé, avant de pouvoir agir dessus.
export const VERROU = 1_000;

// Une action de relance : le conseil de Claude d'abord s'il y en a un, sinon le mail ou l'appel.
export function VoletRelance(props: Parameters<typeof VoletAction>[0]) {
  // Un texte déjà commencé : le pilote avait choisi d'écrire quand même.
  const [malgreTout, setMalgreTout] = useState(props.saisie !== undefined);
  // La feuille change sans changer de personne : l'écran qui la verrouille ne le voit pas.
  const [neuve, setNeuve] = useState(false);
  useEffect(() => {
    if (!neuve) return;
    const id = setTimeout(() => setNeuve(false), VERROU);
    return () => clearTimeout(id);
  }, [neuve]);
  const { prepare } = props;
  if (prepare?.type === 'relance.ecartee' && !malgreTout)
    return (
      <ConseilRelance
        slug={props.slug}
        action={props.action}
        conseil={prepare}
        sequence={props.sequence}
        cadre={props.cadre}
        verrou={props.verrou}
        onFermer={props.onFermer}
        onRelancer={() => {
          setMalgreTout(true);
          setNeuve(props.cadre !== undefined);
        }}
        onFait={props.onFait}
      />
    );
  return <VoletAction {...props} verrou={props.verrou || neuve} />;
}

// L'action ouverte : le mail préparé ou la fiche d'appel, avec ce qu'on peut en faire. Seul, c'est
// un tiroir ; dans la séquence, c'est une fenêtre qui avance d'une action à la suivante.
export type EtapeSequence = { n: number; total: number; onPasser: () => void };
// Ce que le pilote a tapé ou choisi : l'écran qui ouvre la feuille peut le garder pour plus tard.
export type Saisie = {
  // null : le texte préparé, tel quel.
  objet: string | null;
  corps: string | null;
  suite: Suite | null;
  signature: string | null;
  canal: 'mail' | 'appel' | null;
};

function VoletAction({
  slug,
  action,
  prepare,
  sequence,
  ecarter = true,
  cadre: Cadre = Fenetre,
  saisie,
  avis = '',
  occupe = false,
  verrou = false,
  onSaisie,
  onEnvoyer,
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
  // Ce qui entoure la feuille : une fenêtre, ou la page qui l'accueille.
  cadre?: typeof Fenetre;
  saisie?: Saisie | undefined;
  // Pourquoi la feuille revient, après un envoi refusé.
  avis?: string;
  // Un geste de l'écran est en route.
  occupe?: boolean;
  // Les gestes restent fermés un instant quand la feuille change : un double-clic ne touche pas la
  // personne suivante.
  verrou?: boolean;
  // null : la feuille est restée telle que l'OS ou Claude l'a préparée.
  onSaisie?: (s: Saisie | null) => void;
  // L'écran se charge du départ ; sans lui, la feuille envoie tout de suite.
  onEnvoyer?: (r: Relance) => void;
  onFermer: () => void;
  onMasquer: (jours: number, pourToujours: boolean) => void;
  // `simulation` : fait dans l'OS, mais HubSpot n'a pas été modifié. `ecartee` : relance reportée ou
  // close sur le conseil de Claude, sans qu'un mail soit parti.
  onFait: (jours: number, simulation?: boolean, ecartee?: boolean) => void;
}) {
  // Une action d'un autre mandat s'écrit dans ce mandat, jamais dans l'espace affiché.
  const espace = action.instance?.slug ?? slug;
  const page = Cadre !== Fenetre;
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
  const conseil =
    page && prepare?.type === 'relance.ecartee' ? (prepare.contenu.raison as string) : null;
  const aVerifier = pointsAVerifier(prepare);
  const tacheIds = tachesReglees(action, prepare);
  // Le texte de la routine, quand il existe, est le point de départ : Marc peut le reprendre.
  const depart = redige ? { objet: objetPrepare, corps: textePrepare } : brouillon;
  const [objet, setObjet] = useState(saisie?.objet ?? depart.objet);
  const [corps, setCorps] = useState(saisie?.corps ?? depart.corps);
  const [resultat, setResultat] = useState('joint');
  const [suites, setSuites] = useState<ReturnType<typeof suitesProposees> | null>(null);
  const [choix, setChoix] = useState(0);
  // Suite planifiée après un mail envoyé : la première par défaut, au choix de Marc.
  const [suiteChoisie, setSuiteChoisie] = useState(saisie?.suite ?? null);
  const [message, setMessage] = useState(avis);
  const [envoiEnCours, setEnCours] = useState(false);
  const enCours = envoiEnCours || occupe;
  const [cree, setCree] = useState(false);
  // Le mail est parti : si la suite échoue, le bouton d'envoi ne doit pas le faire partir deux fois.
  const [parti, setParti] = useState(false);
  const [bloque, setBloque] = useState(false);
  const [signatures, setSignatures] = useState<SignatureProspection[]>([]);
  // Sans choix du pilote, la signature par défaut.
  const [signature, setSignature] = useState(saisie?.signature ?? null);
  const signatureId = signature ?? signatures.find((x) => x.defaut)?.id ?? '';
  const [historique, setHistorique] = useState<Evenement[] | 'chargement' | 'indisponible'>(
    'chargement',
  );
  const [detail, setDetail] = useState<
    { cible: FicheDetail | null; contact: FicheDetail | null } | 'chargement' | 'indisponible'
  >('chargement');
  const [complets, setComplets] = useState<Record<string, string>>({});
  const [canalChoisi, setCanalChoisi] = useState<'mail' | 'appel' | null>(saisie?.canal ?? null);
  useEffect(() => {
    const intacte =
      objet === depart.objet &&
      corps === depart.corps &&
      suiteChoisie === null &&
      signature === null &&
      canalChoisi === null;
    onSaisie?.(
      intacte
        ? null
        : {
            objet: objet === depart.objet ? null : objet,
            corps: corps === depart.corps ? null : corps,
            suite: suiteChoisie,
            signature,
            canal: canalChoisi,
          },
    );
  }, [objet, corps, suiteChoisie, signature, canalChoisi]);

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
  // Un appel déjà choisi reste au choix, même si la fiche et son numéro tardent.
  const suitesMail = suitesProposees(
    'mail',
    undefined,
    !!telephone || suiteChoisie?.canal === 'appel',
  );
  const suiteMail = suitesMail.find((x) => x.libelle === suiteChoisie?.libelle) ?? suitesMail[0];

  // Les signatures sont celles des campagnes ; la signature par défaut est déjà choisie.
  useEffect(() => {
    if (!mail) return;
    let actif = true;
    void (async () => {
      try {
        const v = await fetchProspection(espace);
        if (!actif) return;
        setSignatures(v.signatures);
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

  const relance: Relance = {
    espace,
    to: email ?? '',
    objet,
    corps,
    signatureId: signatureId || null,
    fil: fil ?? null,
    propositionId: prepare?.id ?? null,
    tacheIds,
    suite: suiteMail ?? { libelle: 'Aucune suite', canal: null, jours: 0 },
    action,
  };
  // Envoyé : l'action est faite, la suite choisie est planifiée et on passe à la suivante.
  const envoyer = async () => {
    setEnCours(true);
    setMessage('');
    const r = await envoyerRelance(relance);
    if (r.etat === 'parti') return onFait(relance.suite.jours, r.simulation);
    if (r.etat === 'ferme')
      setMessage(
        'Envoi simulé : les écritures réelles sont fermées, rien n’est parti. L’action reste à faire.',
      );
    if (r.etat === 'refuse') setMessage(`L’envoi a échoué, rien n’a été clôturé. ${r.motif}`);
    if (r.etat === 'incertain') setMessage(A_VERIFIER);
    if (r.etat === 'sans_suite') {
      setParti(true);
      signalerSansSuite(r.motif);
    }
    setEnCours(false);
  };
  // Le brouillon préparé par la routine est écarté une fois le mail déposé dans la messagerie, pour
  // ne pas rester en double dans l'Inbox.
  const deposer = async () => {
    setEnCours(true);
    setMessage('');
    try {
      const r = await envoyerMailRelanceProspection(espace, {
        to: relance.to,
        objet,
        corps,
        signatureId: relance.signatureId,
        mode: 'brouillon',
        ...(fil ? { threadId: fil } : {}),
      });
      if (r.simulation)
        setMessage('Brouillon simulé : l’écriture réelle dans la messagerie est fermée.');
      else {
        if (prepare) await decider(espace, prepare.id, 'ecarter').catch(() => undefined);
        setCree(true);
        setMessage('Brouillon créé dans votre messagerie : relisez-le et envoyez-le.');
      }
    } catch (e) {
      setMessage(
        `La création du brouillon a échoué. ${e instanceof Error ? e.message : String(e)}`,
      );
    }
    setEnCours(false);
  };

  const copier = async () => {
    try {
      await navigator.clipboard.writeText(`${objetFinal}\n\n${corpsFinal}`);
      setMessage('Mail copié : collez-le dans votre messagerie.');
    } catch {
      setMessage('Copie impossible : sélectionnez le texte à la main.');
    }
  };

  const signalerSansSuite = (motif: string) => {
    setBloque(true);
    setMessage(
      `Le mail est bien parti, mais la suite n’a pas pu être enregistrée (${motif}). Réessayez avec « Mail envoyé », ou continuez : la tâche reviendra dans 7 jours.`,
    );
  };
  const cloturer = async (suite: Suite | undefined) => {
    if (!suite) return;
    setEnCours(true);
    try {
      const { simulation } = await cloreRelance({ ...relance, suite }, { mailParti: parti });
      onFait(suite.jours, simulation);
    } catch (e) {
      if (parti) signalerSansSuite(e instanceof Error ? e.message : String(e));
      else setMessage("L'enregistrement a échoué. Réessayez.");
      setEnCours(false);
    }
  };
  const continuer = async () => {
    setEnCours(true);
    try {
      await decalerRelance(relance);
      onFait(7);
    } catch {
      setMessage('Le mail est bien parti, mais la tâche n’a pas pu être décalée. Réessayez.');
      setEnCours(false);
    }
  };
  const valider = () => cloturer(suites?.[choix]);

  // Le brouillon de la routine peut arriver après l'ouverture : il remplace alors le texte de départ.
  useEffect(() => {
    if (!redige || saisie) return;
    setObjet(objetPrepare);
    setCorps(textePrepare);
  }, [redige?.id]);

  const nom = action.contact ?? action.entreprise;
  const geste = `${mail ? 'Écrire à' : 'Appeler'} ${nom}`;
  // Le départ est différé : un mail vide se signale maintenant, pas trente secondes plus tard.
  const programmer = () => {
    if (!objet.trim()) setMessage("L'objet du mail est vide.");
    else if (!corps.trim()) setMessage('Le texte du mail est vide.');
    else onEnvoyer?.(relance);
  };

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
    <Cadre
      {...entete(action, sequence, geste, page)}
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
                      value={suiteMail?.libelle}
                      onChange={(e) =>
                        setSuiteChoisie(
                          suitesMail.find((x) => x.libelle === e.target.value) ?? null,
                        )
                      }
                    >
                      {suitesMail.map((x) => (
                        <option key={x.libelle} value={x.libelle}>
                          {page ? suiteCourte(x) : x.libelle}
                        </option>
                      ))}
                    </select>
                  </span>
                  {email && (
                    <span className="aide-envoyer">
                      <select
                        aria-label="Signature"
                        value={signatureId}
                        onChange={(e) => setSignature(e.target.value)}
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
                        onClick={() => (onEnvoyer ? programmer() : void envoyer())}
                        disabled={enCours || parti || verrou}
                        title={`Envoie ce mail à ${email}${signatureId ? ' avec la signature choisie' : ''}, clôt l'action et passe à la suivante.`}
                      >
                        {enveloppe}
                        {page ? `Envoyer à ${nom}` : 'Envoyer le mail'}
                      </button>
                    </span>
                  )}
                </>
              ) : (
                <button
                  className="btn primary aide-grand"
                  type="button"
                  disabled={verrou}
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
                disabled={enCours || verrou}
                onClick={() => onMasquer(1, false)}
              >
                Demain
              </button>
              <button
                className="btn sm ghost"
                type="button"
                disabled={enCours || verrou}
                onClick={() => onMasquer(3, false)}
              >
                +3 jours
              </button>
              <button
                className="btn sm ghost"
                type="button"
                disabled={enCours || verrou}
                onClick={() => onMasquer(7, false)}
              >
                +7 jours
              </button>
              <span className="aide-ecart" />
              {mail && (
                <button
                  className={page ? 'btn sm ghost' : 'btn sm'}
                  type="button"
                  disabled={enCours || verrou}
                  onClick={() => void cloturer(suiteMail)}
                  title="Vous l'avez déjà envoyé vous-même : l'action est clôturée et on passe à la suivante."
                >
                  {page ? 'Déjà envoyé' : 'Mail envoyé'}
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
                  className={page ? 'btn sm' : 'btn sm ghost'}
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
      {sequence && !page && <Jauge {...sequence} />}
      <section className="aide-mission" aria-label="L'action">
        {!page && (
          <>
            <span className="aide-mission-etiquette">À faire</span>
            <p className="aide-mission-titre">{geste}</p>
          </>
        )}
        {raison && <p className="aide-mission-pourquoi">{raison}</p>}
        {conseil && (
          <p className="aide-mission-pourquoi">Claude conseille de ne pas relancer. {conseil}</p>
        )}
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
                    onClick={() => void deposer()}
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
    </Cadre>
  );
}
