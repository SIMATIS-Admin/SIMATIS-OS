import { useEffect, useRef, useState, type ReactNode } from 'react';
import {
  ajouterEmailContact,
  ApiError,
  createTache,
  fetchContacts,
  type FicheDetail,
  type TacheVue,
} from '../../api.js';
import { Icon } from '../../icons.js';
import type { ContactConversation, LigneMail } from '../../messages.js';
import { NouveauContact } from '../Contacts.js';
import { Modal } from '../Overlay.js';
import { EditionTache } from '../taches/Edition.js';
import { adresseMail } from './onglets.js';
import { enTete, initiales, objetDe, pluriel, quandCourt, quandLong } from './textes.js';
import { affairesOuvertes, type FicheContact } from './useFiche.js';

type Props = {
  slug: string;
  // L'espace affiché, s'il montre la boîte d'un autre.
  ici?: string;
  contact: ContactConversation;
  // Ce que la fiche accompagne.
  objet: 'échange' | 'entrée';
  autres?: LigneMail[];
  // Entreprise proposée à la création du contact.
  entreprise?: string | undefined;
  // Le mail auquel répondre plus tard : sans lui, la fiche ne propose pas de tâche.
  mail?: string;
  fiche: FicheContact;
  // Ouverte d'un clic : le clavier la suit, car elle peut couvrir ce qui l'a ouverte.
  demandee: boolean;
  onFermer: () => void;
  // null : revenir au choix automatique.
  choisir: (id: string | null) => Promise<unknown>;
  // Relit le contact après un changement.
  relire: () => Promise<ContactConversation | null>;
};

const TACHES = 4;
const TITRE_MAX = 300;
const minuit = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
const joursDeRetard = (t: TacheVue) =>
  t.echeance ? Math.round((minuit(new Date()) - minuit(new Date(t.echeance))) / 86_400_000) : 0;
export const aUnRetard = (fiche: FicheDetail | null) =>
  fiche?.aVenir.some((t) => joursDeRetard(t) > 0) ?? false;

function echeance(t: TacheVue): string {
  if (!t.echeance) return 'Sans date';
  const retard = joursDeRetard(t);
  if (retard > 0) return `En retard de ${pluriel(retard, 'jour', 'jours')}`;
  const quand = quandLong(t.echeance);
  return enTete(t.avecHeure ? quand : quand.replace(/ à .*$/, ''));
}
const parEcheance = (a: TacheVue, b: TacheVue) =>
  (a.echeance ?? '9999').localeCompare(b.echeance ?? '9999');
const texte = (valeur: unknown) => (typeof valeur === 'string' ? valeur.trim() : '');

export function Volet({
  slug,
  ici = slug,
  contact,
  objet,
  autres = [],
  entreprise,
  mail,
  fiche,
  demandee,
  onFermer,
  choisir: enregistrer,
  relire,
}: Props) {
  const [fenetre, setFenetre] = useState<'creer' | 'adresse' | 'choisir' | 'tache' | null>(null);
  const [message, setMessage] = useState('');
  const [refus, setRefus] = useState(false);
  const fermer = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (demandee) fermer.current?.focus();
  }, [demandee]);

  // Ce qui a été cliqué disparaît avec le changement : le clavier reste dans la fiche.
  const faire = async (action: () => Promise<string | void>) => {
    setFenetre(null);
    setRefus(false);
    setMessage('');
    try {
      const dit = await action();
      await relire();
      setMessage(dit ?? '');
      fermer.current?.focus();
    } catch {
      setRefus(true);
    }
  };
  const choisir = (id: string | null) => void faire(async () => void (await enregistrer(id)));
  const relier = (id: string) =>
    void faire(async () => {
      if (contact.etat !== 'inconnu') return void (await enregistrer(id));
      try {
        await ajouterEmailContact(slug, id, contact.adresse);
      } catch (e) {
        if (!(e instanceof ApiError) || e.status >= 500) throw e;
        await enregistrer(id);
        return `${e.message} Seul cet échange est relié.`;
      }
    });
  const cree = (id: string, dit?: string) =>
    void faire(async () => {
      // Une autre adresse a été saisie : l'échange ne se relierait pas tout seul.
      const relue = await relire();
      if (relue?.etat === 'inconnu') await enregistrer(id);
      return dit;
    });

  return (
    <>
      <aside className="mails-volet" aria-label="Fiche">
        <header>
          <h2>Fiche</h2>
          <button
            ref={fermer}
            type="button"
            className="mails-bouton"
            aria-label="Masquer la fiche"
            title="Masquer la fiche"
            onClick={onFermer}
          >
            <Icon name="x" />
          </button>
        </header>
        {message && (
          <p role="status" className="mails-volet-note">
            {message}
          </p>
        )}
        {refus && (
          <p role="alert" className="mails-erreur">
            Votre choix n’a pas été enregistré. Réessayez dans un instant.
          </p>
        )}
        {contact.etat === 'aucun' && (
          <>
            <p>
              {objet === 'entrée'
                ? 'Cette entrée n’est reliée à personne.'
                : 'Cet échange n’est relié à personne.'}
            </p>
            <button type="button" className="btn" onClick={() => setFenetre('choisir')}>
              Choisir un contact
            </button>
          </>
        )}
        {contact.etat === 'inconnu' && (
          <>
            <Personne nom={contact.nom ?? contact.adresse}>
              {contact.nom && <small>{contact.adresse}</small>}
            </Personne>
            <p>
              Cette adresse n’est pas dans votre base. Ses mails ne sont donc reliés à aucune fiche.
            </p>
            <button type="button" className="btn primary" onClick={() => setFenetre('creer')}>
              Créer le contact
            </button>
            <button type="button" className="btn ghost" onClick={() => setFenetre('adresse')}>
              Relier à une fiche existante
            </button>
          </>
        )}
        {contact.etat === 'plusieurs' && (
          <>
            <p>Plusieurs fiches ont cette adresse. De qui est cet échange ?</p>
            <ul className="mails-choix">
              {contact.candidats.map((c) => (
                <li key={c.id}>
                  <Candidat {...c} onClick={() => choisir(c.id)} />
                </li>
              ))}
            </ul>
          </>
        )}
        {contact.etat === 'connu' && (
          <>
            <Connu
              slug={slug}
              ici={ici}
              id={contact.id}
              nom={contact.nom}
              lue={fiche}
              autres={autres}
              {...(mail === undefined ? {} : { onTache: () => setFenetre('tache') })}
            />
            <footer>
              <button type="button" className="mails-lien" onClick={() => setFenetre('choisir')}>
                Ce n’est pas la bonne personne
              </button>
              {contact.choisi && (
                <button type="button" className="mails-lien" onClick={() => choisir(null)}>
                  Revenir au choix automatique
                </button>
              )}
            </footer>
          </>
        )}
      </aside>
      {fenetre === 'creer' && contact.etat === 'inconnu' && (
        <NouveauContact
          slug={slug}
          depart={{ prenom: contact.prenom, nom: contact.nomFamille, email: contact.adresse }}
          {...(entreprise ? { entrepriseParDefaut: entreprise } : {})}
          onClose={() => setFenetre(null)}
          onCreated={cree}
        />
      )}
      {fenetre === 'tache' && contact.etat === 'connu' && (
        <EditionTache
          tache={null}
          hubspot={false}
          slug={slug}
          initial={{
            titre: `Répondre à ${contact.nom} : ${mail ?? ''}`.slice(0, TITRE_MAX),
            echeance: null,
            contact: { id: contact.id, nom: contact.nom },
          }}
          onClose={() => setFenetre(null)}
          onSave={async (saisie) => {
            const r = await createTache(slug, saisie);
            setFenetre(null);
            setRefus(false);
            setMessage('simulation' in r ? r.message : 'Tâche ajoutée.');
            fiche.recharger();
          }}
        />
      )}
      {(fenetre === 'choisir' || fenetre === 'adresse') && (
        <ChoisirContact slug={slug} onClose={() => setFenetre(null)} onChoix={relier} />
      )}
    </>
  );
}

const Personne = ({ nom, lien, children }: { nom: string; lien?: string; children: ReactNode }) => (
  <div className="mails-personne">
    <span className="mails-avatar" aria-hidden="true">
      {initiales(nom) || <Icon name="personne" />}
    </span>
    <div>
      <b>{lien ? <a href={lien}>{nom}</a> : nom}</b>
      {children}
    </div>
  </div>
);

const Candidat = ({
  nom,
  entreprise,
  onClick,
}: {
  nom: string;
  entreprise: string | null;
  onClick: () => void;
}) => (
  <button type="button" onClick={onClick}>
    <b>{nom}</b> {entreprise && <small>{entreprise}</small>}
  </button>
);

function Connu({
  slug,
  ici,
  id,
  nom,
  lue,
  autres,
  onTache,
}: {
  slug: string;
  ici: string;
  id: string;
  nom: string;
  lue: FicheContact;
  autres: LigneMail[];
  onTache?: () => void;
}) {
  const { fiche, etapes, echec, recharger } = lue;
  const adresse = (kind: string, cle: string) =>
    `#/${slug}/fiche/${kind}/${encodeURIComponent(cle)}`;
  const fonction = texte(fiche?.fiche.fonction);
  const telephone = texte(fiche?.fiche.telephone);
  const entreprise = fiche?.liens.entreprise;
  return (
    <>
      <Personne nom={nom} lien={adresse('contact', id)}>
        {fonction && <small>{fonction}</small>}
        {entreprise && (
          <small>
            <a href={adresse('entreprise', entreprise.id)}>{entreprise.nom}</a>
          </small>
        )}
      </Personne>
      {telephone && (
        <a className="btn" href={`tel:${telephone.replace(/[^\d+]/g, '')}`}>
          <Icon name="phone" />
          Appeler
        </a>
      )}
      {!fiche && !echec && <p role="status">Chargement de la fiche…</p>}
      {!fiche && echec && (
        <>
          <p>La fiche ne se charge pas.</p>
          <button type="button" className="btn" onClick={recharger}>
            Réessayer
          </button>
        </>
      )}
      {fiche && (
        <Suivi
          fiche={fiche}
          etapes={etapes}
          adresse={adresse}
          complete={adresse('contact', id)}
          {...(onTache ? { onTache } : {})}
        />
      )}
      {autres.length > 0 && (
        <Rubrique titre="Autres mails">
          <ul>
            {autres.map((l) => (
              <li key={l.id}>
                <a href={adresseMail(ici, l.id, l.boite)}>
                  <b>{objetDe(l)}</b> <small>{quandCourt(l.dernierLe)}</small>
                </a>
              </li>
            ))}
          </ul>
        </Rubrique>
      )}
    </>
  );
}

const Rubrique = ({ titre, children }: { titre: string; children: ReactNode }) => (
  <section>
    <h3>{titre}</h3>
    {children}
  </section>
);

function Suivi({
  fiche,
  etapes,
  adresse,
  complete,
  onTache,
}: {
  fiche: FicheDetail;
  etapes: Record<string, string>;
  adresse: (kind: string, cle: string) => string;
  complete: string;
  onTache?: () => void;
}) {
  const affaires = affairesOuvertes(fiche);
  const maintenant = new Date().toISOString();
  const prochain = fiche.rendezVous
    .filter((r) => r.debut && new Date(r.debut).toISOString() > maintenant)
    .sort((a, b) => (a.debut ?? '').localeCompare(b.debut ?? ''))[0];
  const taches = [...fiche.aVenir].sort(parEcheance);
  const cachees = taches.length - TACHES;
  return (
    <>
      <Rubrique titre={affaires.length > 1 ? 'Affaires' : 'Affaire'}>
        {affaires.length === 0 && <p>Aucune affaire ouverte</p>}
        {affaires.map((a) => (
          <a key={a.id} href={adresse('affaire', a.id)}>
            <b>{a.titre}</b> {etapes[a.id] && <small>{etapes[a.id]}</small>}
          </a>
        ))}
      </Rubrique>
      <Rubrique titre="Prochain rendez-vous">
        {prochain?.debut ? (
          <a href={adresse('rdv', prochain.id)}>
            <b>{enTete(quandLong(prochain.debut))}</b> <small>{prochain.titre}</small>
          </a>
        ) : (
          <p>Rien de prévu</p>
        )}
      </Rubrique>
      <Rubrique titre="À faire">
        {taches.length === 0 && <p>Aucune tâche</p>}
        {taches.length > 0 && (
          <ul>
            {taches.slice(0, TACHES).map((t) => (
              <li key={t.id}>
                <b>{t.titre}</b>{' '}
                <small className={joursDeRetard(t) > 0 ? 'retard' : undefined}>{echeance(t)}</small>
              </li>
            ))}
          </ul>
        )}
        {cachees > 0 && (
          <a className="mails-lien" href={complete}>
            et {pluriel(cachees, 'autre', 'autres')}
          </a>
        )}
        {onTache && (
          <button type="button" className="mails-lien" onClick={onTache}>
            Ajouter une tâche
          </button>
        )}
      </Rubrique>
    </>
  );
}

function ChoisirContact({
  slug,
  onClose,
  onChoix,
}: {
  slug: string;
  onClose: () => void;
  onChoix: (id: string) => void;
}) {
  const [q, setQ] = useState('');
  const [trouves, setTrouves] = useState<Awaited<ReturnType<typeof fetchContacts>> | null>(null);
  const cherche = q.trim();
  useEffect(() => {
    if (cherche.length < 2) return setTrouves(null);
    let actuel = true;
    const attente = setTimeout(() => {
      fetchContacts(slug, cherche).then(
        (c) => actuel && setTrouves(c.slice(0, 8)),
        () => actuel && setTrouves([]),
      );
    }, 200);
    return () => {
      actuel = false;
      clearTimeout(attente);
    };
  }, [slug, cherche]);
  return (
    <Modal title="Choisir un contact" onClose={onClose}>
      <label className="field">
        <span>Nom, entreprise ou adresse</span>
        <input className="input" autoFocus value={q} onChange={(e) => setQ(e.target.value)} />
      </label>
      <ul className="mails-choix" aria-live="polite">
        {trouves?.map((c) => (
          <li key={c.id}>
            <Candidat nom={c.nom} entreprise={c.entreprise} onClick={() => onChoix(c.id)} />
          </li>
        ))}
        {trouves?.length === 0 && <li>Aucune fiche ne correspond.</li>}
      </ul>
    </Modal>
  );
}
