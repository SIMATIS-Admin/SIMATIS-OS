import { useRef, useState, type ReactNode } from 'react';
import { Icon } from '../../icons.js';
import { Modal } from '../Overlay.js';
import { Annonce } from './Annonce.js';
import type { BoiteCopiee, FiltreMails, VueMails } from '../../messages.js';
import { raccourcis } from './GestesMail.js';
import { Raccourcis } from './Raccourcis.js';
import { useGestes } from './useGestes.js';
import { Colonne, dernierSegment, DOSSIERS } from './Colonne.js';
import { Lecture } from './Lecture.js';
import { Liste, Silhouettes } from './Liste.js';
import { adresseMails } from './onglets.js';
import { nombre, pluriel, quandLong } from './textes.js';
import { estCopiee } from './copie.js';
import { Fenetre } from './redaction/Fenetre.js';
import { useEnvois } from './redaction/useEnvois.js';
import { Filtre } from './Filtres.js';
import { Libelles } from './Libelles.js';
import { Signatures } from './Signatures.js';
import type { Boite } from './useBoite.js';
import { usePages } from './usePages.js';
import { useTouches } from './useTouches.js';

type Props = {
  slug: string;
  boite: Boite;
  vue: VueMails;
  q: string;
  conversation?: string;
  // Vers les décisions du même client.
  pont?: ReactNode;
};

type Reglage =
  | { ecran: 'signatures' }
  | { ecran: 'libelles'; nouveau: boolean }
  // Pour cette adresse, s'il y en a une.
  | { ecran: 'filtre'; de: string };

const CLE_CLASSER = 'simatis.mails.classer-dans-gmail';
function dejaVu(): boolean {
  try {
    return localStorage.getItem(CLE_CLASSER) !== null;
  } catch {
    return true;
  }
}

const Parametres = ({ slug }: { slug: string }) => (
  <a className="btn" href={`#/${slug}/parametres`}>
    Ouvrir les paramètres
  </a>
);

export function Mails({ slug, boite, vue, q, conversation, pont }: Props) {
  const { etat, colonne } = boite;
  // Une conversation ouverte garde derrière elle la liste d'où elle vient.
  const [liste, setListe] = useState({ vue, q });
  const [filtre, setFiltre] = useState<FiltreMails>('tous');
  if (!conversation && (liste.vue !== vue || liste.q !== q)) {
    setListe({ vue, q });
    setFiltre('tous');
  }
  const [colonneOuverte, setColonneOuverte] = useState(false);
  const boutonColonne = useRef<HTMLButtonElement>(null);
  const demande = { ...liste, filtre };
  const copiee = estCopiee(etat);
  const pages = usePages(slug, demande, copiee, boite.tour);
  const envois = useEnvois(slug, boite, copiee);
  const gestes = useGestes(slug, boite, pages.couvrir);
  const [reglage, setReglage] = useState<Reglage | null>(null);
  const [aide, setAide] = useState(false);
  useTouches(copiee, (touche) => {
    if (touche === 'c') void envois.nouveau();
    else if (touche === '?') setAide(true);
    else if (touche !== 'z') return false;
    else if (
      gestes.fait?.annuler &&
      (!envois.fait?.annuler || gestes.le.current > envois.le.current)
    )
      void gestes.revenir();
    else envois.revenir();
    return true;
  });

  if (!etat)
    return boite.echec ? (
      <div className="messages-vide">
        <h2>Vos mails ne se chargent pas</h2>
        <p>Le serveur de l’OS n’a pas répondu.</p>
        <button type="button" className="btn" onClick={() => void boite.actualiser()}>
          Réessayer
        </button>
      </div>
    ) : (
      <Silhouettes />
    );
  if (etat.etat === 'indisponible')
    return etat.raison === 'connexion' ? (
      <div className="messages-vide">
        <h2>Aucune boîte n’est branchée sur cet espace</h2>
        <p>Connectez votre compte Google pour lire vos mails ici.</p>
        <Parametres slug={slug} />
      </div>
    ) : (
      <div className="messages-vide">
        <h2>Les mails de cet espace ne sont pas copiés ici</h2>
      </div>
    );
  if (etat.etat === 'a_copier') return <ACopier adresse={etat.adresse} copier={boite.copier} />;

  const libelles = colonne?.libelles ?? [];
  const { possible } = etat.classement;
  const titre = liste.q
    ? `Recherche : ${liste.q}`
    : liste.vue.startsWith('l:')
      ? dernierSegment(libelles.find((l) => `l:${l.id}` === liste.vue)?.nom ?? 'Libellé')
      : (DOSSIERS.find((d) => d.vue === liste.vue)?.nom ?? '');
  const fermer = () => {
    if (!colonneOuverte) return;
    setColonneOuverte(false);
    boutonColonne.current?.focus();
  };

  return (
    <div className="mails">
      <Colonne
        slug={slug}
        vue={liste.q ? null : liste.vue}
        colonne={colonne}
        ouverte={colonneOuverte}
        onFermer={fermer}
        onEcrire={() => void envois.nouveau()}
        onSignatures={() => setReglage({ ecran: 'signatures' })}
        onLibelles={possible ? (nouveau) => setReglage({ ecran: 'libelles', nouveau }) : undefined}
      />
      {colonneOuverte && (
        <button
          type="button"
          className="mails-voile"
          aria-label="Fermer les dossiers"
          onClick={fermer}
        />
      )}
      <Liste
        slug={slug}
        titre={titre}
        demande={demande}
        pages={pages}
        libelles={libelles}
        enCopie={etat.etat === 'copie'}
        ecrits={envois.ecrits}
        onReprendre={envois.reprendre}
        onEcrire={() => void envois.nouveau()}
        gestes={gestes}
        possible={possible}
        onAide={() => setAide(true)}
        ouverte={conversation}
        bandeaux={
          <>
            <Bandeaux slug={slug} etat={etat} />
            {pont}
          </>
        }
        boutonColonne={boutonColonne}
        colonneOuverte={colonneOuverte}
        onColonne={() => setColonneOuverte(true)}
        onFiltre={setFiltre}
      />
      {conversation && (
        <Lecture
          key={conversation}
          slug={slug}
          id={conversation}
          ordre={pages.ordre}
          encore={Boolean(pages.page?.suite)}
          moi={etat.adresse}
          libelles={libelles}
          tour={boite.tour}
          retour={adresseMails(slug, liste)}
          envois={envois}
          gestes={gestes}
          possible={possible}
          onAide={() => setAide(true)}
          onFiltrer={(de) => setReglage({ ecran: 'filtre', de })}
          onSuivante={pages.suivante}
          onChange={() => void boite.actualiser()}
        />
      )}
      {envois.fenetre && (
        <Fenetre
          key={envois.fenetre.id}
          slug={slug}
          moi={etat.adresse}
          r={envois.fenetre}
          envois={envois}
        />
      )}
      {reglage?.ecran === 'signatures' && (
        <Modal title="Signatures" large onClose={() => setReglage(null)}>
          <Signatures slug={slug} onChange={envois.setSignatures} />
          <div className="signatures-fin">
            <button type="button" className="btn primary" onClick={() => setReglage(null)}>
              Terminé
            </button>
            Vos changements sont gardés au fur et à mesure.
          </div>
        </Modal>
      )}
      {reglage?.ecran === 'libelles' && (
        <Modal title="Libellés et filtres" large onClose={() => setReglage(null)}>
          <Libelles
            slug={slug}
            libelles={libelles}
            nouveau={reglage.nouveau}
            onChange={boite.actualiser}
            onFiltrer={() => setReglage({ ecran: 'filtre', de: '' })}
          />
          <div className="signatures-fin">
            <button type="button" className="btn primary" onClick={() => setReglage(null)}>
              Terminé
            </button>
          </div>
        </Modal>
      )}
      {reglage?.ecran === 'filtre' && (
        <Modal title="Nouveau filtre" onClose={() => setReglage(null)}>
          <Filtre
            slug={slug}
            de={reglage.de}
            libelles={libelles}
            creer={gestes.filtrer}
            onFermer={() => setReglage(null)}
          />
        </Modal>
      )}
      {aide && <Raccourcis touches={raccourcis(possible)} onFermer={() => setAide(false)} />}
      <div className="mails-annonces">
        <Annonce fait={gestes.fait} onAnnuler={() => void gestes.revenir()} onFini={gestes.fini} />
        <Annonce fait={envois.fait} onAnnuler={envois.revenir} onFini={envois.fini} />
      </div>
    </div>
  );
}

function ACopier({ adresse, copier }: { adresse: string | null; copier: Boite['copier'] }) {
  const [enCours, setEnCours] = useState(false);
  const [erreur, setErreur] = useState('');
  const demander = async () => {
    setEnCours(true);
    setErreur('');
    try {
      await copier();
    } catch (e) {
      setErreur(e instanceof Error ? e.message : 'La copie n’a pas pu commencer.');
      setEnCours(false);
    }
  };
  return (
    <div className="messages-vide">
      <h2>Votre boîte n’est pas encore dans l’OS</h2>
      <p>
        L’OS en garde une copie, reliée à vos clients. Rien ne change dans votre boîte.
        {adresse && (
          <>
            <br />
            Boîte branchée : {adresse}
          </>
        )}
      </p>
      <button
        type="button"
        className="btn primary"
        disabled={enCours}
        onClick={() => void demander()}
      >
        {enCours ? 'La copie commence…' : 'Copier ma boîte'}
      </button>
      {erreur && (
        <p role="alert" className="mails-erreur">
          {erreur}
        </p>
      )}
    </div>
  );
}

const Bandeau = ({
  genre = '',
  icone = 'info',
  titre,
  children,
  action,
}: {
  genre?: string;
  icone?: string;
  titre?: string;
  children: ReactNode;
  action?: ReactNode;
}) => (
  <div className={`mails-bandeau ${genre}`}>
    <Icon name={icone} />
    <div>
      {titre && <b>{titre}</b>}
      <p>{children}</p>
    </div>
    {action}
  </div>
);

function Bandeaux({ slug, etat }: { slug: string; etat: BoiteCopiee }) {
  const [vu, setVu] = useState(dejaVu);
  const compris = () => {
    try {
      localStorage.setItem(CLE_CLASSER, 'vu');
    } catch {
      // Fenêtre privée : le rappel reviendra à la prochaine visite.
    }
    setVu(true);
  };
  const panne = etat.erreur !== null || etat.aReconnecter;
  const { possible, raison, enAttente } = etat.classement;
  return (
    <>
      {!possible && !vu && (
        <Bandeau
          action={
            <button type="button" className="btn sm" onClick={compris}>
              Compris
            </button>
          }
        >
          Vous écrivez, répondez et mettez en attente d’ici. Archiver, supprimer et classer arrivent
          avec Infomaniak : en attendant, cela se fait dans Gmail.
        </Bandeau>
      )}
      {possible && raison && <Bandeau>{raison}</Bandeau>}
      {possible && !raison && enAttente > 0 && !panne && (
        <Bandeau>
          {pluriel(enAttente, 'mail classé', 'mails classés')} ici{' '}
          {enAttente > 1 ? 'ne le sont' : 'ne l’est'} pas encore dans votre boîte. L’OS réessaie
          tout seul.
        </Bandeau>
      )}
      {panne && (
        <Bandeau
          genre="attention"
          icone="alerte"
          titre={(etat.erreur ?? 'Aucune boîte n’est branchée sur cet espace').replace(/\.$/, '')}
          action={etat.aReconnecter && <Parametres slug={slug} />}
        >
          {etat.copies === 0
            ? 'L’OS réessaie tout seul.'
            : `Vous lisez la copie de l’OS${etat.releveLe ? `, à jour ${quandLong(etat.releveLe).replace(/^(\d)/, 'le $1')}` : ''}.`}
        </Bandeau>
      )}
      {!panne && etat.etat === 'copie' && etat.copies < etat.total && (
        <Bandeau
          titre={`Première copie de votre boîte : ${nombre(etat.copies)} mail${etat.copies > 1 ? 's' : ''} sur ${nombre(etat.total)}`}
          action={
            <progress value={etat.copies} max={etat.total} aria-label="Avancement de la copie" />
          }
        >
          Les plus récents arrivent d’abord. Vous pouvez déjà lire.
        </Bandeau>
      )}
    </>
  );
}
