import { useEffect, useId, useState, type ReactNode } from 'react';
import {
  envoyerLivreBlanc,
  fetchReponseCampagne,
  lancerRoutine,
  redigerReponseCampagne,
  repondreSujet,
  type ReponseCampagne,
} from '../../../api.js';
import { corrigerSujet } from '../../../inbox.js';
import { Icon } from '../../../icons.js';
import { adresseMail } from '../onglets.js';
import { DejaFait, Dehors, lienWeb, Pied, Principal, useDecision, useEnvoi } from './Pied.js';
import { useBrouillon, type EtatBrouillon } from './useBrouillon.js';

const COPIE_REFUSEE = 'Copie impossible : sélectionnez le texte et copiez-le vous-même.';

// Le texte en cours, qui l'a écrit, et s'il est gardé.
export function Lettre({
  nom,
  prepare,
  texte,
  etat = 'intact',
  onChange,
  aide,
  children,
}: {
  nom: string;
  // Tel que Claude l'a écrit, pas encore retouché.
  prepare: boolean;
  texte: string;
  etat?: EtatBrouillon;
  // Absent : le texte se lit, il se change ailleurs.
  onChange?: ((t: string) => void) | undefined;
  aide?: string;
  children?: ReactNode;
}) {
  return (
    <div className={`inbox-lettre${prepare ? ' prete' : ''}`}>
      <p className="inbox-lettre-t">
        <b>{prepare ? 'Écrit par Claude, à relire' : nom}</b>
        <span role="status">
          {etat === 'echec'
            ? 'Texte pas encore gardé : le serveur ne répond pas, nouvel essai…'
            : etat === 'garde'
              ? 'Gardé'
              : aide}
        </span>
      </p>
      {children}
      <textarea
        aria-label={nom}
        className="inbox-texte"
        rows={5}
        readOnly={!onChange}
        value={texte}
        onChange={(e) => onChange?.(e.target.value)}
      />
    </div>
  );
}

const copier = async (texte: string) => navigator.clipboard.writeText(texte);

/* ---------- LinkedIn ---------- */

export function ReponseLinkedIn() {
  const { s, agir, decider, gestes } = useDecision();
  const { texte, ecrire, etat, modifie } = useBrouillon(s.reponsePreparee?.texte ?? '');
  const [alerte, setAlerte] = useState<string | null>(null);
  const [lancee, setLancee] = useState(false);
  const lien = lienWeb(s.lien);
  const copiee = s.reponseCopieeLe !== null;

  const noterCopie = (oui: boolean) =>
    void agir({
      montrer: (l) =>
        l.map((x) =>
          x.id === s.id ? { ...x, reponseCopieeLe: oui ? new Date().toISOString() : null } : x,
        ),
      faire: async () => void (await corrigerSujet(s, { copiee: oui })),
    });
  const partir = async () => {
    setAlerte(null);
    try {
      await copier(texte);
    } catch {
      return setAlerte(COPIE_REFUSEE);
    }
    if (lien) window.open(lien, '_blank', 'noopener');
    noterCopie(true);
  };
  const lire = () =>
    lancerRoutine(s.instance.slug, 'linkedin').then(
      () => setLancee(true),
      (e: unknown) => setAlerte(e instanceof Error ? e.message : String(e)),
    );

  return (
    <>
      {s.messageALire && (
        <p className="inbox-info">
          <span>
            {lancee
              ? 'Lecture lancée : le message entier arrive dans quelques minutes, Chrome ouvert sur votre Mac.'
              : 'Seul le début de ce message est connu.'}
          </span>
          {!lancee && (
            <button type="button" className="mails-lien" onClick={() => void lire()}>
              Lire la suite sur LinkedIn
            </button>
          )}
        </p>
      )}
      <Lettre
        nom="Votre réponse"
        prepare={s.reponsePreparee !== null && !modifie}
        texte={texte}
        etat={etat}
        aide="À coller dans LinkedIn"
        onChange={copiee ? undefined : ecrire}
      />
      {/* L'OS ne voit pas ce qui part de LinkedIn : la question attend sur l'entrée. */}
      {copiee ? (
        <Pied alerte={alerte} texte={{ lu: texte, ecrire }}>
          <p className="inbox-question" role="status">
            Réponse copiée. L’avez-vous envoyée ?
          </p>
          <Principal icone="check" onClick={() => decider(() => gestes.fait([s.id]))}>
            Oui, classer
          </Principal>
          <button type="button" className="btn" onClick={() => noterCopie(false)}>
            Pas encore
          </button>
        </Pied>
      ) : (
        <Pied alerte={alerte} texte={{ lu: texte, ecrire }}>
          {texte.trim() || !lien ? (
            <Principal icone="copier" disabled={!texte.trim()} onClick={() => void partir()}>
              Copier et ouvrir LinkedIn
            </Principal>
          ) : (
            <Dehors principal href={lien}>
              Ouvrir LinkedIn
            </Dehors>
          )}
          <DejaFait />
        </Pied>
      )}
    </>
  );
}

/* ---------- Espace partagé avec un partenaire ---------- */

const objetDeReponse = (titre: string) =>
  `Re : ${titre.replace(/^((Répondre à|Lire le message de) \S+|.+ demande) : /, '')}`;

export function ReponsePartenaire() {
  const { s, assistant } = useDecision();
  const { texte, ecrire, etat, modifie } = useBrouillon(s.reponsePreparee?.texte ?? '');
  const reecrit = assistant.enCours(s.id) === 'ici';
  const [objet, setObjet] = useState(s.reponsePreparee?.objet ?? objetDeReponse(s.titre));
  const envoyer = useEnvoi();
  const id = useId();
  return (
    <>
      <Lettre
        nom="Votre réponse"
        prepare={s.reponsePreparee !== null && !modifie}
        texte={texte}
        etat={etat}
        onChange={ecrire}
      >
        <label className="sr-only" htmlFor={id}>
          Objet
        </label>
        <input
          id={id}
          className="inbox-objet"
          placeholder="Objet"
          value={objet}
          onChange={(e) => setObjet(e.target.value)}
        />
      </Lettre>
      <p className="inbox-aide">
        L’espace est partagé : rien d’un autre client, ni de confidentiel. Une réponse envoyée ne se
        modifie plus.
      </p>
      <Pied texte={{ lu: texte, ecrire }}>
        <Principal
          icone="send"
          disabled={!texte.trim() || !objet.trim() || reecrit}
          onClick={() =>
            envoyer(
              () => repondreSujet(s.instance.slug, s.id, { sujet: objet.trim(), corps: texte }),
              'réponse envoyée.',
            )
          }
        >
          Envoyer la réponse
        </Principal>
        <DejaFait />
      </Pied>
    </>
  );
}

/* ---------- Mails ---------- */

// La réponse d'un contact à l'une de nos campagnes : elle se rédige dans la Prospection.
function useCampagne(): ReponseCampagne | null {
  const { s } = useDecision();
  const { slug } = s.instance;
  const [reponse, setReponse] = useState<ReponseCampagne | null>(null);
  useEffect(() => {
    let actuel = true;
    fetchReponseCampagne(slug, s.id).then(
      (r) => actuel && setReponse(r.reponse),
      () => undefined,
    );
    return () => {
      actuel = false;
    };
  }, [slug, s.id]);
  return reponse;
}

// L'entrée peut venir d'un autre espace, donc d'une autre boîte : son lien seul dit laquelle.
const BOITES: Record<string, string> = {
  'mail.google.com': 'Gmail',
  'mail.infomaniak.com': 'Infomaniak',
};
const nomDeLaBoite = (lien: string | null) =>
  BOITES[lien?.split('/')[2] ?? ''] ?? 'votre messagerie';

export function ReponseMail() {
  const { s, occupe } = useDecision();
  const prete = s.reponsePreparee;
  const brouillon = lienWeb(prete?.lienBrouillon ?? null);
  const { texte, ecrire, etat, modifie } = useBrouillon(prete?.texte ?? '');
  const [alerte, setAlerte] = useState<string | null>(null);
  const [copie, setCopie] = useState(false);
  const [redige, setRedige] = useState(false);
  const fil = s.conversation && adresseMail(s.instance.slug, s.conversation);
  const campagne = useCampagne();
  const lien = lienWeb(s.lien);
  const source =
    s.origine === 'messagerie' ? `Répondre dans ${nomDeLaBoite(lien)}` : 'Ouvrir la source';

  const prendre = async (ouvrir: string | null) => {
    setAlerte(null);
    try {
      await copier(brouillon ? prete!.texte : texte);
    } catch {
      return setAlerte(COPIE_REFUSEE);
    }
    setCopie(true);
    if (ouvrir) window.open(ouvrir, '_blank', 'noopener');
  };
  const rediger = () => {
    setRedige(true);
    redigerReponseCampagne(s.instance.slug, s.id).then(
      (r) => {
        location.hash = `#/${s.instance.slug}/prospection/ouvrir/${r.campagneId}`;
      },
      (e: unknown) => {
        setAlerte(e instanceof Error ? e.message : String(e));
        setRedige(false);
      },
    );
  };

  // Copiée dans l'OS, la conversation se répond d'ici.
  const versMails = (nom: string) => (
    <>
      <a className="btn primary" href={fil!}>
        <Icon name="repondre" />
        {nom}
      </a>
      <DejaFait />
    </>
  );
  let decision: ReactNode;
  if (fil && prete) decision = versMails('Relire et envoyer');
  else if (brouillon)
    decision = (
      <>
        <Dehors principal href={brouillon}>
          Ouvrir le brouillon
        </Dehors>
        <button type="button" className="btn" onClick={() => void prendre(null)}>
          {copie ? 'Réponse copiée' : 'Copier la réponse'}
        </button>
        <DejaFait />
      </>
    );
  else if (prete)
    decision = (
      <>
        <Principal icone="copier" disabled={!texte.trim()} onClick={() => void prendre(lien)}>
          {copie
            ? 'Réponse copiée'
            : lien
              ? `Copier et ouvrir ${nomDeLaBoite(lien)}`
              : 'Copier la réponse'}
        </Principal>
        <DejaFait />
      </>
    );
  else if (campagne)
    decision = (
      <>
        <Principal disabled={redige || occupe} onClick={rediger}>
          Rédiger la réponse
        </Principal>
        {lien && <Dehors href={lien}>{source}</Dehors>}
        <DejaFait />
      </>
    );
  else if (fil) decision = versMails('Répondre');
  else
    decision = lien ? (
      <>
        <Dehors principal href={lien}>
          {source}
        </Dehors>
        <DejaFait />
      </>
    ) : (
      <DejaFait principal />
    );

  return (
    <>
      {fil && campagne && !prete && (
        <a className="mails-lien inbox-fil" href={fil}>
          Lire la conversation dans vos mails
        </a>
      )}
      {campagne && (
        <p className="inbox-info">
          <span>
            Réponse à votre campagne « {campagne.theme} », message {campagne.touche}.
          </span>
        </p>
      )}
      {prete && (
        <Lettre
          nom="Votre réponse"
          prepare={!modifie}
          texte={brouillon && !fil ? prete.texte : texte}
          etat={etat}
          aide={
            fil
              ? 'Elle se corrige dans vos mails'
              : brouillon
                ? `Elle se corrige dans ${nomDeLaBoite(brouillon)}`
                : `À coller dans ${nomDeLaBoite(lien)}`
          }
          onChange={fil || brouillon ? undefined : ecrire}
        >
          {prete.objet && <p className="inbox-objet">{prete.objet}</p>}
        </Lettre>
      )}
      <Pied alerte={alerte} texte={{ lu: texte, ecrire }}>
        {decision}
      </Pied>
    </>
  );
}

/* ---------- Livre blanc demandé depuis le site ---------- */

const LIVRES_BLANCS = [
  [1, 'N° 1 : Le second cerveau'],
  [2, 'N° 2 : Vous avez essayé ChatGPT. Et après ?'],
] as const;

export function LivreBlanc({ email }: { email: string }) {
  const { s } = useDecision();
  const [numero, setNumero] = useState<1 | 2>(1);
  const [confirmer, setConfirmer] = useState(false);
  const envoyer = useEnvoi();
  const id = useId();
  return (
    <>
      <div className="inbox-champ">
        <label htmlFor={id}>Livre blanc</label>
        <select
          id={id}
          className="input"
          value={numero}
          onChange={(e) => {
            setNumero(e.target.value === '2' ? 2 : 1);
            setConfirmer(false);
          }}
        >
          {LIVRES_BLANCS.map(([n, titre]) => (
            <option key={n} value={n}>
              {titre}
            </option>
          ))}
        </select>
      </div>
      {confirmer ? (
        <Pied>
          <p className="inbox-question" role="status">
            Envoyer le n° {numero} à {email} ?
          </p>
          <Principal
            icone="send"
            onClick={() =>
              envoyer(
                () => envoyerLivreBlanc(s.instance.slug, s.id, numero),
                `livre blanc n° ${numero} envoyé.`,
              )
            }
          >
            Confirmer l’envoi
          </Principal>
          <button type="button" className="btn" onClick={() => setConfirmer(false)}>
            Annuler
          </button>
        </Pied>
      ) : (
        <Pied>
          <Principal icone="send" onClick={() => setConfirmer(true)}>
            Envoyer le livre blanc
          </Principal>
          <DejaFait />
        </Pied>
      )}
    </>
  );
}
