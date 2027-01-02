import { useRef, useState, type ReactNode } from 'react';
import { Modal } from '../Overlay.js';
import { Annonce } from './Annonce.js';
import { AutresMuettes, Bandeaux, Parametres } from './Bandeaux.js';
import type { FiltreMails, VueMails } from '../../messages.js';
import { raccourcis } from './GestesMail.js';
import { Raccourcis } from './Raccourcis.js';
import type { Glisse } from './glisser.js';
import { useGestes } from './useGestes.js';
import { useSections } from './useSections.js';
import { Visio, type Inviter } from './Visio.js';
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
  // La seule boîte à montrer ; absente : toutes celles de l'espace.
  choisie?: string | undefined;
  conversation?: string | undefined;
  // L'espace dont la boîte a reçu la conversation ouverte, si ce n'est pas celui affiché.
  boiteDuMail?: string | undefined;
  // Vers les décisions du même client.
  pont?: ReactNode;
};

// Dans quelle boîte on règle, et quoi.
type Reglage = { boite: string } & (
  | { ecran: 'signatures' }
  | { ecran: 'libelles'; depart?: DepartLibelles; section?: string | undefined }
  // Pour cette adresse, s'il y en a une.
  | { ecran: 'filtre'; de: string }
);

export function Mails({
  slug,
  boite,
  vue,
  q,
  choisie,
  conversation,
  boiteDuMail = slug,
  pont,
}: Props) {
  const { etat } = boite;
  // Les libellés, les réglages et les nouveaux mails sont ceux d'une seule boîte à la fois.
  const courante = choisie ?? slug;
  const colonne = boite.de(courante)?.colonne ?? null;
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
  const demande = { ...liste, filtre, boite: choisie ?? (boite.autresMuettes ? slug : undefined) };
  const copiee = estCopiee(etat);
  const pages = usePages(slug, demande, copiee, boite.tour);
  const envois = useEnvois(slug, boite, copiee);
  const { actualiser } = boite;
  const inviter = useRef<Inviter>(null);
  const [invite, setInvite] = useState(false);
  const [annonces, setAnnonces] = useState<HTMLElement | null>(null);
  const gestes = useGestes(boite, pages.couvrir);
  const sections = useSections(courante, { ...boite, colonne }, gestes.annoncer);
  const [reglage, setReglage] = useState<Reglage | null>(null);
  const [aide, setAide] = useState(false);
  useTouches(copiee, (touche) => {
    if (touche === 'c') void envois.nouveau(courante);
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

  const plusieurs = boite.toutes.length > 1;
  const marque = (b: string) => (plusieurs ? boite.de(b) : undefined);
  const libellesDe = (b: string) => boite.de(b)?.colonne?.libelles ?? [];
  const libelles = libellesDe(courante);
  const possible = boite.de(courante)?.etat.classement.possible ?? false;
  const duMail = boite.de(boiteDuMail);
  const ecrite = envois.fenetre;
  const deLEcrite = ecrite && boite.de(ecrite.boite);
  const montrees = boite.toutes.filter((b) => !choisie || b.slug === choisie);
  const aussi = (cle: 'suivis' | 'attente' | 'brouillons' | 'nonLus') =>
    montrees.reduce((n, b) => n + (b.colonne?.[cle] ?? 0), 0);
  const reglages = (quoi: string) =>
    plusieurs && reglage ? `${quoi} : ${boite.de(reglage.boite)?.nom ?? ''}` : quoi;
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
        boites={boite.toutes}
        choisie={choisie}
        proprietaire={courante}
        // Le dossier ouvert le reste ; un libellé, lui, n'existe que dans sa boîte.
        versBoite={(b) =>
          adresseMails(slug, {
            ...liste,
            vue: liste.vue.startsWith('l:') ? 'boite' : liste.vue,
            boite: b,
          })
        }
        vue={liste.q ? null : liste.vue}
        colonne={
          colonne && {
            ...colonne,
            nonLus: aussi('nonLus'),
            suivis: aussi('suivis'),
            attente: aussi('attente'),
            brouillons: aussi('brouillons'),
          }
        }
        sections={sections}
        ouverte={colonneOuverte}
        glisse={glisse}
        onLacher={() => setGlisse(null)}
        onFermer={fermer}
        onEcrire={() => void envois.nouveau(courante)}
        onSignatures={() => setReglage({ boite: courante, ecran: 'signatures' })}
        onLibelles={
          possible
            ? (section) =>
                setReglage({
                  boite: courante,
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
        boite={boite}
        enCopie={montrees.some((b) => b.etat.etat === 'copie')}
        ecrits={envois.ecrits.filter((r) => !choisie || r.boite === choisie)}
        onReprendre={envois.reprendre}
        onEcrire={() => void envois.nouveau(courante)}
        gestes={gestes}
        onAide={() => setAide(true)}
        ouverte={conversation}
        bandeaux={
          <>
            {boite.autresMuettes && <AutresMuettes />}
            {montrees.map((b) => (
              <Bandeaux
                key={b.slug}
                slug={b.slug}
                nom={b.slug === slug ? undefined : b.nom}
                etat={b.etat}
                basculer={boite.basculer}
                onFiltres={() =>
                  setReglage({ boite: b.slug, ecran: 'libelles', depart: 'filtres' })
                }
              />
            ))}
            {pont}
          </>
        }
        boutonColonne={boutonColonne}
        colonneOuverte={colonneOuverte}
        onColonne={() => setColonneOuverte(true)}
        onFiltre={setFiltre}
        onGlisser={setGlisse}
      />
      {conversation && !duMail && (
        <section className="mails-lecture" aria-label="Conversation">
          <div className="messages-vide">
            <h2>Cette boîte ne se lit pas d’ici</h2>
            <p>Elle n’est plus copiée dans l’OS, ou le serveur n’a pas répondu.</p>
            <a className="btn" href={adresseMails(slug, { ...liste, boite: choisie })}>
              Revenir à la liste
            </a>
          </div>
        </section>
      )}
      {conversation && duMail && (
        <Lecture
          key={conversation}
          slug={duMail.slug}
          ici={slug}
          marque={marque(duMail.slug)}
          id={conversation}
          ordre={pages.ordre}
          encore={Boolean(pages.page?.suite)}
          moi={duMail.etat.adresse}
          envoisReels={duMail.etat.envoisReels}
          libelles={libellesDe(duMail.slug)}
          tour={boite.tour}
          retour={adresseMails(slug, { ...liste, boite: choisie })}
          envois={envois}
          gestes={gestes}
          possible={duMail.etat.classement.possible}
          onAide={() => setAide(true)}
          onFiltrer={(de) => setReglage({ boite: duMail.slug, ecran: 'filtre', de })}
          onSuivante={pages.suivante}
          onChange={() => void boite.actualiser()}
          onInviter={() => inviter.current?.({ fil: conversation })}
          invite={invite}
        />
      )}
      {ecrite && deLEcrite && (
        <Fenetre
          key={ecrite.id}
          slug={ecrite.boite}
          moi={deLEcrite.etat.adresse}
          pour={marque(ecrite.boite)}
          passage={plusieurs ? { ici: slug, boites: boite.toutes } : undefined}
          r={ecrite}
          envoisReels={deLEcrite.etat.envoisReels}
          envois={envois}
        />
      )}
      {reglage?.ecran === 'signatures' && (
        <Modal title={reglages('Signatures')} large onClose={() => setReglage(null)}>
          <Signatures
            slug={reglage.boite}
            onChange={(s) => envois.setSignatures(reglage.boite, s)}
          />
          <div className="signatures-fin">
            <button type="button" className="btn primary" onClick={() => setReglage(null)}>
              Terminé
            </button>
            Vos changements sont gardés au fur et à mesure.
          </div>
        </Modal>
      )}
      {reglage?.ecran === 'libelles' && (
        <Modal title={reglages('Libellés et filtres')} large onClose={() => setReglage(null)}>
          <Libelles
            slug={reglage.boite}
            libelles={libellesDe(reglage.boite)}
            sections={boite.de(reglage.boite)?.colonne?.sections ?? []}
            depart={reglage.depart}
            section={reglage.section}
            onChange={boite.actualiser}
            onFiltrer={() => setReglage({ boite: reglage.boite, ecran: 'filtre', de: '' })}
          />
          <div className="signatures-fin">
            <button type="button" className="btn primary" onClick={() => setReglage(null)}>
              Terminé
            </button>
          </div>
        </Modal>
      )}
      {reglage?.ecran === 'filtre' && (
        <Modal title={reglages('Nouveau filtre')} onClose={() => setReglage(null)}>
          <Filtre
            slug={reglage.boite}
            de={reglage.de}
            libelles={libellesDe(reglage.boite)}
            creer={(f) => gestes.filtrer(reglage.boite, f)}
            onFermer={() => setReglage(null)}
          />
        </Modal>
      )}
      {aide && <Raccourcis touches={raccourcis(possible)} onFermer={() => setAide(false)} />}
      {boite.toutes.map((b) => (
        <Visio
          key={b.slug}
          slug={b.slug}
          marque={marque(b.slug)}
          ici={conversation}
          zone={annonces}
          poignee={b.slug === boiteDuMail ? inviter : undefined}
          onFait={() => void actualiser()}
          onEnCours={setInvite}
        />
      ))}
      <div className="mails-annonces" ref={setAnnonces}>
        <Annonce fait={gestes.fait} onAnnuler={() => void gestes.revenir()} onFini={gestes.fini} />
        <Annonce fait={envois.fait} onAnnuler={envois.revenir} onFini={envois.fini} />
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
