import { useEffect, useState } from 'react';
import {
  creerAffaireContact,
  fetchRadar,
  type AffaireRadar,
  type EtatRadar,
  type ModeFacturation,
} from '../api.js';
import { FenetreMontant } from './montant.js';
import { useLibelles } from '../shell/essentiel.js';
import { adresseOnglet } from './messages/onglets.js';
import { libelleLecture, useLectureEchanges } from './radar/useLectureEchanges.js';

// `href` : la carte ouvre la fiche (les prospects du CRM en ont une, pas les fiches de la base).
type Carte = {
  id: string;
  titre: string;
  detail: string | null;
  href?: string;
  // Étiquettes ICP de la fiche : l'ICP d'où elle vient.
  icp?: string[];
  // Action sur la carte (créer l'affaire d'un prospect qui n'en a pas encore).
  action?: { libelle: string; fait: () => void };
};

// « · relance possible » quand le délai est écoulé, sinon « · relance le 17 nov. ».
const relance = (iso: string | null) => {
  if (!iso) return '';
  const date = new Date(iso);
  return date.getTime() <= Date.now()
    ? ' · relance possible'
    : ` · relance le ${date.toLocaleDateString('fr-FR', { day: 'numeric', month: 'short', timeZone: 'Europe/Paris' })}`;
};

const etiquettesIcp = (tags: string[]) => tags.filter((t) => t.startsWith('icp '));

// Une affaire du Pipeline rangée au Radar par la messagerie : sa carte ouvre la fiche de l'affaire.
const carteAffaire =
  (slug: string) =>
  (a: AffaireRadar): Carte => ({
    id: a.id,
    titre: a.contact ?? a.titre,
    detail: [a.entreprise, `affaire ${a.titre}`].filter(Boolean).join(' · '),
    href: `#/${slug}/fiche/affaire/${a.id}`,
  });
const dontAffaires = (n: number) => `${n} affaire${n > 1 ? 's' : ''} du Pipeline sans rendez-vous`;

const etapes = (
  slug: string,
  radar: EtatRadar,
  creerAffaire: (contactId: string) => void,
  deBoite: string,
) => [
  {
    id: 'a-enrichir',
    titre: 'À enrichir',
    aide: 'Dans la base, sans personne à contacter',
    total: radar.aEnrichir.total,
    cartes: radar.aEnrichir.fiches.map((f): Carte => ({
      id: f.id,
      titre: f.entreprise,
      detail: f.nom || 'Contact à trouver',
      icp: etiquettesIcp(f.tags),
    })),
    lien: {
      href: `#/${slug}/bases/ouvrir/a-enrichir`,
      libelle: `Enrichir les ${radar.aEnrichir.total}`,
    },
  },
  {
    id: 'prets',
    titre: 'Prêts à contacter',
    aide: 'Jamais sollicités, joignables',
    total: radar.prets.total,
    cartes: radar.prets.fiches.map((f): Carte => ({
      id: f.id,
      titre: f.nom,
      detail: f.entreprise,
      icp: etiquettesIcp(f.tags),
    })),
    lien: {
      href: `#/${slug}/prospection/ouvrir/froid`,
      libelle: `Écrire aux ${radar.prets.total}`,
    },
  },
  {
    id: 'contactes',
    titre: 'Contactés',
    aide:
      radar.reprise.contactes.total > 0
        ? `Touches envoyées, dont ${dontAffaires(radar.reprise.contactes.total)} approchées sans réponse`
        : 'Une ou plusieurs touches envoyées',
    total: radar.contactes.total + radar.reprise.contactes.total,
    // Les affaires du Pipeline d'abord : ce sont des personnes déjà approchées, avec une fiche.
    cartes: [
      ...radar.reprise.contactes.fiches.slice(0, 3).map(carteAffaire(slug)),
      ...radar.contactes.fiches.map((f): Carte => ({
        id: f.id,
        titre: f.nom,
        detail: `${f.entreprise} · ${f.nbContacts} touche${f.nbContacts > 1 ? 's' : ''}${relance(f.prochaineRelanceLe)}`,
        icp: etiquettesIcp(f.tags),
      })),
    ].slice(0, 5),
    lien: { href: `#/${slug}/prospection/ouvrir/froid`, libelle: 'Relancer' },
  },
  {
    id: 'ont-repondu',
    titre: 'Ont répondu',
    aide:
      radar.reprise.ontRepondu.total > 0
        ? `À répondre depuis ${deBoite}, dont ${dontAffaires(radar.reprise.ontRepondu.total)}`
        : `À répondre depuis ${deBoite}`,
    total: radar.ontRepondu.total + radar.reprise.ontRepondu.total,
    cartes: [
      ...radar.reprise.ontRepondu.fiches.slice(0, 3).map(carteAffaire(slug)),
      ...radar.ontRepondu.fiches.map((f): Carte => ({
        id: f.id,
        titre: f.nom,
        detail: f.entreprise,
        icp: etiquettesIcp(f.tags),
      })),
    ].slice(0, 5),
    lien: { href: adresseOnglet(slug, 'inbox'), libelle: `Répondre depuis ${deBoite}` },
  },
  {
    id: 'rdv-accepte',
    titre: 'RDV accepté',
    aide: 'Ils passent dans le Pipeline',
    total: radar.rdvAccepte.total,
    cartes: radar.rdvAccepte.fiches.map((f): Carte => ({
      id: f.id,
      titre: f.nom,
      detail: f.entreprise,
      href: `#/${slug}/fiche/contact/${f.id}`,
      action:
        f.oppsOuvertes === 0
          ? { libelle: 'Créer l’affaire', fait: () => creerAffaire(f.id) }
          : undefined,
    })),
    lien: { href: `#/${slug}/pipeline`, libelle: 'Ouvrir le Pipeline' },
  },
];

// Le pipe de détection : des suspects jusqu'au rendez-vous. Les quatre premières étapes sont lues
// dans la base vivante, la dernière est la liste des prospects du CRM. Les recherches, les campagnes
// et la base ont leurs propres écrans, dans la même section Détecter.
export function Radar({ slug }: { slug: string }) {
  const { deBoite } = useLibelles();
  const [radar, setRadar] = useState<EtatRadar | null>(null);
  const [erreur, setErreur] = useState<string | null>(null);
  const [info, setInfo] = useState<string | null>(null);
  // Le montant est estimé par l'OS puis validé ou modifié par le pilote avant la création.
  const [aCreer, setACreer] = useState<string | null>(null);
  const creerAffaire = (contactId: string) => {
    setInfo(null);
    setACreer(contactId);
  };
  const valider = (
    contactId: string,
    saisie: { montant: number; modeFacturation: ModeFacturation },
  ) =>
    creerAffaireContact(slug, contactId, saisie).then(
      (r) => {
        setACreer(null);
        setInfo(
          r.simulation
            ? (r.message ?? 'Simulation : l’écriture réelle est fermée, aucune affaire créée.')
            : 'Affaire créée à la première étape du Pipeline.',
        );
        void recharger();
      },
      (e: unknown) => {
        setACreer(null);
        setInfo(e instanceof Error ? e.message : String(e));
      },
    );
  const recharger = () =>
    fetchRadar(slug).then(
      (r) => setRadar(r),
      (e: unknown) => setErreur(e instanceof Error ? e.message : String(e)),
    );
  const { lecture, relire } = useLectureEchanges(slug, () => void recharger());
  useEffect(() => {
    let actif = true;
    fetchRadar(slug).then(
      (r) => actif && setRadar(r),
      (e: unknown) => actif && setErreur(e instanceof Error ? e.message : String(e)),
    );
    return () => {
      actif = false;
    };
  }, [slug]);

  if (erreur) return <p className="empty">{erreur}</p>;
  if (!radar)
    return (
      <div className="empty" role="status">
        Le Radar se prépare…
      </div>
    );
  return (
    <section className="radar">
      <p className="muted radar-intro">
        Du suspect au rendez-vous : chaque colonne est une étape. Un rendez-vous accepté fait passer
        le contact dans le Pipeline.{' '}
        <a className="link" href={`#/${slug}/bases`}>
          Voir la base
        </a>
      </p>
      <p className="small muted">
        Les affaires du Pipeline sans rendez-vous y sont rangées d’après la messagerie et les tâches
        faites (LinkedIn compris) : approchées sans réponse dans « Contactés », avec une réponse
        dans « Ont répondu ». {libelleLecture(lecture)}
        {lecture && lecture.etat !== 'en_cours' && (
          <>
            {' · '}
            <button className="lien" onClick={() => void relire()}>
              Relire la messagerie
            </button>
          </>
        )}
      </p>
      {info && (
        <p className="small" role="status">
          {info}
        </p>
      )}
      {aCreer && (
        <FenetreMontant
          slug={slug}
          titre="Créer l’affaire"
          onValider={(saisie) => valider(aCreer, saisie)}
          onClose={() => setACreer(null)}
        />
      )}
      <div className="radar-colonnes">
        {etapes(slug, radar, creerAffaire, deBoite).map((e) => (
          <section key={e.id} className="radar-colonne" aria-label={e.titre}>
            <header>
              <h2>{e.titre}</h2>
              <span className="radar-total num">{e.total}</span>
            </header>
            <p className="small muted">{e.aide}</p>
            {e.cartes.map((c) => {
              const contenu = (
                <>
                  <b>{c.titre}</b>
                  {c.detail && <span className="small muted">{c.detail}</span>}
                  {c.icp?.map((t) => (
                    <span key={t} className="radar-icp">
                      {t.toUpperCase()}
                    </span>
                  ))}
                </>
              );
              return c.href && c.action ? (
                <div key={c.id} className="radar-carte">
                  <a className="radar-carte-lien" href={c.href}>
                    {contenu}
                  </a>
                  <button className="btn sm" onClick={c.action.fait}>
                    {c.action.libelle}
                  </button>
                </div>
              ) : c.href ? (
                <a key={c.id} className="radar-carte radar-carte-lien" href={c.href}>
                  {contenu}
                </a>
              ) : (
                <div key={c.id} className="radar-carte">
                  {contenu}
                </div>
              );
            })}
            {e.total === 0 && <p className="small muted">Personne à cette étape.</p>}
            {e.total > e.cartes.length && (
              <p className="small muted">+ {e.total - e.cartes.length} autres</p>
            )}
            <a className="link" href={e.lien.href}>
              {e.lien.libelle}
            </a>
          </section>
        ))}
      </div>
    </section>
  );
}
