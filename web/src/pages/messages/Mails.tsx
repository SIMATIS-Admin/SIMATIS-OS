import { useRef, useState, type ReactNode } from 'react';
import { Modal } from '../Overlay.js';
import { useInviter } from '../agenda/useInviter.js';
import { Annonce } from './Annonce.js';
import { Bandeaux, Parametres } from './Bandeaux.js';
import type { FiltreMails, VueMails } from '../../messages.js';
import { raccourcis } from './GestesMail.js';
import { Raccourcis } from './Raccourcis.js';
import type { Glisse } from './glisser.js';
import { useGestes } from './useGestes.js';
import { useSections } from './useSections.js';
import { Colonne, dernierSegment, DOSSIERS } from './Colonne.js';
import { Lecture } from './Lecture.js';
import { Liste, Silhouettes } from './Liste.js';
import { adresseMails } from './onglets.js';
import { estCopiee } from './copie.js';
import { Fenetre } from './redaction/Fenetre.js';
import { useEnvois } from './redaction/useEnvois.js';
import { Filtre } from './Filtres.js';
import { Libelles, type DepartLibelles } from './Libelles.js';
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
  | { ecran: 'libelles'; depart?: DepartLibelles; section?: string | undefined }
  // Pour cette adresse, s'il y en a une.
  | { ecran: 'filtre'; de: string };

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
  const [glisse, setGlisse] = useState<Glisse | null>(null);
  const boutonColonne = useRef<HTMLButtonElement>(null);
  const demande = { ...liste, filtre };
  const copiee = estCopiee(etat);
  const pages = usePages(slug, demande, copiee, boite.tour);
  const envois = useEnvois(slug, boite, copiee);
  const { actualiser } = boite;
  const visio = useInviter(slug, () => void actualiser(), conversation);
  const gestes = useGestes(slug, boite, pages.couvrir);
  const sections = useSections(slug, boite, gestes.annoncer);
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
    return etat.raison === 'refus' ? (
      <div className="messages-vide">
        <h2>La boîte de cet espace ne s’ouvre pas</h2>
        <p>{etat.detail}</p>
        <Parametres slug={slug} />
      </div>
    ) : etat.raison === 'connexion' ? (
      <div className="messages-vide">
        <h2>Aucune boîte n’est branchée sur cet espace</h2>
        <p>Branchez-la dans les paramètres pour lire vos mails ici.</p>
        <Parametres slug={slug} />
      </div>
    ) : (
      <div className="messages-vide">
        <h2>Les mails de cet espace ne sont pas copiés ici</h2>
      </div>
    );
  if (etat.etat === 'a_copier') return <ACopier {...etat} copier={boite.copier} />;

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
        sections={sections}
        ouverte={colonneOuverte}
        glisse={glisse}
        onLacher={() => setGlisse(null)}
        onFermer={fermer}
        onEcrire={() => void envois.nouveau()}
        onSignatures={() => setReglage({ ecran: 'signatures' })}
        onLibelles={
          possible
            ? (section) =>
                setReglage({
                  ecran: 'libelles',
                  depart: section ? 'nouveau' : undefined,
                  section,
                })
            : undefined
        }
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
            <Bandeaux
              slug={slug}
              etat={etat}
              basculer={boite.basculer}
              onFiltres={() => setReglage({ ecran: 'libelles', depart: 'filtres' })}
            />
            {pont}
          </>
        }
        boutonColonne={boutonColonne}
        colonneOuverte={colonneOuverte}
        onColonne={() => setColonneOuverte(true)}
        onFiltre={setFiltre}
        onGlisser={setGlisse}
      />
      {conversation && (
        <Lecture
          key={conversation}
          slug={slug}
          id={conversation}
          ordre={pages.ordre}
          encore={Boolean(pages.page?.suite)}
          moi={etat.adresse}
          envoisReels={etat.envoisReels}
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
          onInviter={() => visio.inviter({ fil: conversation })}
          invite={visio.enCours}
        />
      )}
      {envois.fenetre && (
        <Fenetre
          key={envois.fenetre.id}
          slug={slug}
          moi={etat.adresse}
          r={envois.fenetre}
          envoisReels={etat.envoisReels}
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
            sections={sections.liste}
            depart={reglage.depart}
            section={reglage.section}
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
      {visio.fenetre}
      <div className="mails-annonces">
        <Annonce fait={gestes.fait} onAnnuler={() => void gestes.revenir()} onFini={gestes.fini} />
        <Annonce fait={envois.fait} onAnnuler={envois.revenir} onFini={envois.fini} />
        {visio.annonces}
      </div>
    </div>
  );
}

function ACopier({
  adresse,
  accord,
  copier,
}: {
  adresse: string | null;
  // Celui du client, à confirmer avant de copier sa boîte.
  accord: boolean;
  copier: Boite['copier'];
}) {
  const [confirme, setConfirme] = useState(false);
  const [enCours, setEnCours] = useState(false);
  const [erreur, setErreur] = useState('');
  const demander = async () => {
    setEnCours(true);
    setErreur('');
    try {
      await copier(confirme);
    } catch (e) {
      setErreur(e instanceof Error ? e.message : 'La copie n’a pas pu commencer.');
      setEnCours(false);
    }
  };
  return (
    <div className="messages-vide">
      <h2>{accord ? 'Cette' : 'Votre'} boîte n’est pas encore dans l’OS</h2>
      <p>
        {accord
          ? 'L’OS en garde une copie dans l’espace de ce client. Rien ne change dans la boîte.'
          : 'L’OS en garde une copie, reliée à vos clients. Rien ne change dans votre boîte.'}
        {adresse && (
          <>
            <br />
            Boîte branchée : {adresse}
          </>
        )}
      </p>
      {accord && (
        <label className="mails-accord">
          <input
            type="checkbox"
            checked={confirme}
            onChange={(e) => setConfirme(e.target.checked)}
          />
          J’ai l’accord de ce client pour garder une copie de cette boîte dans l’OS
        </label>
      )}
      <button
        type="button"
        className="btn primary"
        disabled={enCours || (accord && !confirme)}
        onClick={() => void demander()}
      >
        {enCours ? 'La copie commence…' : accord ? 'Copier cette boîte' : 'Copier ma boîte'}
      </button>
      {erreur && (
        <p role="alert" className="mails-erreur">
          {erreur}
        </p>
      )}
    </div>
  );
}
