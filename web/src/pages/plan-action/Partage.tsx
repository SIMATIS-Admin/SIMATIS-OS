import { useCallback, useEffect, useState } from 'react';
import { PartiesOuvertes } from './PartiesOuvertes.js';
import {
  fetchPartagePlan,
  ouvrirAccesPartage,
  publierPartagePlan,
  renouvelerAccesPartage,
  revoquerAccesPartage,
  type AccesPartage,
  type CampPlan,
  type NouvelAcces,
  type PartagePlan,
  type StatutPlan,
} from '../../api.js';

const messageErreur = (e: unknown) => (e instanceof Error ? e.message : String(e));
const jour = (iso: string) => iso.slice(0, 10).split('-').reverse().join('/');

type ActeurPartageable = {
  id: string;
  libelle: string;
  camp: CampPlan;
  profil: 'dirigeant' | 'membre' | null;
};

const BANDEAU: Record<PartagePlan['mode'], string> = {
  non_configure:
    "Le site n'est pas relié : l'OS ne peut rien y déposer (SITE_CONTACT_URL et SITE_PLAN_TOKEN, voir l'exploitation).",
  a_blanc:
    "Mode à blanc : rien n'est envoyé au site. Les pages se préparent, mais ne partent que lorsque le verrou du serveur et l'interrupteur d'écritures réelles de cet espace sont ouverts.",
  reel: 'Les pages sont publiées sur le site, mises à jour toutes les 5 minutes.',
};

// Le plan dans le CRM du client relié : mêmes états que sur le site, dits autrement.
function bandeau(etat: PartagePlan): string {
  if (etat.canal !== 'relais') return BANDEAU[etat.mode];
  const crm = `le CRM de « ${etat.connexion ?? 'votre client'} »`;
  return etat.mode === 'reel'
    ? `Le plan est envoyé dans ${crm}, mis à jour toutes les 5 minutes.`
    : `Mode à blanc : rien n'est envoyé au CRM du client. Les copies se préparent, mais ne partent que lorsque le verrou du serveur et l'interrupteur d'écritures réelles de cet espace sont ouverts.`;
}

function etatAcces(a: AccesPartage): string {
  if (a.revoqueLe) return `Révoqué le ${jour(a.revoqueLe)}`;
  if (a.expire) return `Expiré le ${jour(a.expireLe)}`;
  if (a.etat === 'publie' && a.publieLe) {
    return a.canal === 'relais'
      ? `Envoyé au CRM du client depuis le ${jour(a.publieLe)}`
      : `En ligne depuis le ${jour(a.publieLe)}`;
  }
  if (a.etat === 'a_blanc') return 'Prêt, non envoyé (à blanc)';
  return 'Pas encore publié';
}

const RESULTAT = {
  applique: 'pris en compte',
  en_attente: "à valider dans l'Inbox",
  refuse: 'refusé',
  accepte: 'acceptée, la date est changée',
  ecarte: 'écartée',
} as const;

// Mode dégradé : pour un client sans CRM branché, une page privée du plan publiée sur le site, un lien
// par personne. Le jeton du lien n'est montré qu'une fois, au moment de l'ouvrir ou de le renouveler.
export function Partage({
  slug,
  id,
  statut,
  acteurs,
  chantiers = [],
  actions = [],
  onErreur,
}: {
  slug: string;
  id: string;
  statut: StatutPlan;
  acteurs: ActeurPartageable[];
  chantiers?: { id: string; numero: number; titre: string }[];
  actions?: { id: string; ref: string; titre: string }[];
  onErreur: (message: string) => void;
}) {
  const [etat, setEtat] = useState<PartagePlan | null>(null);
  const [choix, setChoix] = useState('');
  const [refClient, setRefClient] = useState('');
  const [nouveau, setNouveau] = useState<(NouvelAcces & { personne: string }) | null>(null);
  // Par le relais, il n'y a rien à transmettre : on dit seulement que le plan va partir.
  const [confirmation, setConfirmation] = useState<string | null>(null);
  const partageable = statut === 'valide' || statut === 'actif';

  const charger = useCallback(
    () =>
      fetchPartagePlan(slug, id)
        .then(setEtat)
        .catch((e: unknown) => onErreur(messageErreur(e))),
    [slug, id, onErreur],
  );
  useEffect(() => {
    void charger();
  }, [charger]);

  const agir = async (appel: () => Promise<unknown>) => {
    try {
      await appel();
      await charger();
    } catch (e) {
      onErreur(messageErreur(e));
    }
  };
  const montrer = (a: NouvelAcces, personne: string) => {
    if (a.jeton === null) {
      setNouveau(null);
      setConfirmation(
        `${personne} : le plan part dans le CRM du client à la prochaine passe (5 minutes).`,
      );
      return;
    }
    setConfirmation(null);
    setNouveau({ ...a, personne });
  };

  if (!partageable) {
    return (
      <p className="small muted">
        Validez le plan avant de le partager avec le client : seule une version validée se publie.
      </p>
    );
  }
  if (!etat) return <p className="small muted">Chargement…</p>;

  const dejaAcces = new Set(etat.acces.filter((a) => !a.revoqueLe).map((a) => a.acteurId));
  const candidats = acteurs.filter((a) => a.camp === 'client' && a.profil && !dejaAcces.has(a.id));
  const relais = etat.canal === 'relais';

  return (
    <div className="plan-partage">
      <p className={`plan-partage-bandeau ${etat.mode}`}>{bandeau(etat)}</p>

      <div className="panel plan-bloc">
        <h4>Donner l’accès à une personne du client</h4>
        <p className="small muted">
          {relais
            ? 'Le plan de cette personne est envoyé dans le CRM de votre client, où elle le retrouve avec son compte. Le dirigeant voit tout le plan ; un membre, seulement les actions où il a un rôle. Aucune note privée ne part.'
            : 'Chaque personne a son lien privé. Le dirigeant voit tout le plan ; un membre, seulement les actions où il a un rôle. Aucune note privée ne part.'}
        </p>
        <div className="plan-partage-ligne">
          <label className="small">
            Personne du client
            <select className="input" value={choix} onChange={(e) => setChoix(e.target.value)}>
              <option value="">Choisir…</option>
              {candidats.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.libelle} ({a.profil})
                </option>
              ))}
            </select>
          </label>
          {relais && (
            <label className="small">
              Identifiant de la personne dans le CRM du client
              <input
                className="input"
                value={refClient}
                onChange={(e) => setRefClient(e.target.value)}
              />
            </label>
          )}
          <button
            type="button"
            className="btn"
            disabled={!choix || (relais && !refClient.trim())}
            onClick={() => {
              const a = candidats.find((c) => c.id === choix);
              if (!a) return;
              void agir(async () => {
                montrer(
                  relais
                    ? await ouvrirAccesPartage(slug, id, a.id, refClient.trim())
                    : await ouvrirAccesPartage(slug, id, a.id),
                  a.libelle,
                );
                setChoix('');
                setRefClient('');
              });
            }}
          >
            Donner l’accès
          </button>
        </div>

        {confirmation && (
          <p className="small" role="status">
            {confirmation}
          </p>
        )}
        {nouveau && (
          <div className="plan-partage-lien" role="status">
            <p className="small">
              <strong>{nouveau.personne}</strong> : lien à lui transmettre. Il n’est montré qu’une
              seule fois ; au besoin, renouvelez-le.
            </p>
            {nouveau.lien ? (
              <div className="plan-partage-ligne">
                <input
                  className="input"
                  readOnly
                  aria-label="Lien à transmettre"
                  value={nouveau.lien}
                  onFocus={(e) => e.currentTarget.select()}
                />
                <button
                  type="button"
                  className="btn"
                  onClick={() => void navigator.clipboard?.writeText(nouveau.lien ?? '')}
                >
                  Copier
                </button>
              </div>
            ) : (
              <>
                <p className="small">
                  Pas de lien tant que le site n’est pas relié. Jeton (à garder pour l’instant) :
                </p>
                <input
                  className="input"
                  readOnly
                  aria-label="Jeton"
                  value={nouveau.jeton ?? ''}
                  onFocus={(e) => e.currentTarget.select()}
                />
              </>
            )}
            <button type="button" className="btn-lien" onClick={() => setNouveau(null)}>
              Masquer
            </button>
          </div>
        )}
      </div>

      {etat.acces.map((a) => {
        const actif = !a.revoqueLe && !a.expire;
        return (
          <div key={a.id} className="panel plan-bloc" role="group" aria-label={a.personne}>
            <div className="plan-ind-tete">
              <h4>{a.personne}</h4>
              <span className="small muted">{a.profil}</span>
            </div>
            <p className="small">{etatAcces(a)}</p>
            {a.canal === 'relais' && a.refClient && (
              <p className="small muted">Identifiant chez le client : {a.refClient}</p>
            )}
            {!a.revoqueLe && (
              <p className="small muted">
                {a.canal === 'relais' ? 'Accès valable' : 'Lien valable'} jusqu’au{' '}
                {jour(a.expireLe)}
              </p>
            )}
            {a.erreur && <p className="small plan-partage-erreur">{a.erreur}</p>}
            <div className="plan-partage-ligne">
              {!a.revoqueLe && (
                <button
                  type="button"
                  className="btn"
                  onClick={() =>
                    void agir(async () =>
                      montrer(await renouvelerAccesPartage(slug, id, a.id), a.personne),
                    )
                  }
                >
                  {a.canal === 'relais' ? 'Prolonger' : 'Renouveler'}
                </button>
              )}
              {actif && (
                <button
                  type="button"
                  className="btn"
                  onClick={() => void agir(() => revoquerAccesPartage(slug, id, a.id))}
                >
                  Révoquer
                </button>
              )}
            </div>
          </div>
        );
      })}

      <button
        type="button"
        className="btn"
        disabled={etat.acces.length === 0}
        onClick={() =>
          void agir(async () => {
            setEtat(await publierPartagePlan(slug, id));
          })
        }
      >
        Publier maintenant
      </button>

      <PartiesOuvertes
        slug={slug}
        id={id}
        ouvertures={etat.ouvertures}
        membres={acteurs.filter((a) => a.camp === 'client' && a.profil === 'membre')}
        chantiers={chantiers}
        actions={actions}
        onChange={setEtat}
        onErreur={onErreur}
      />

      <div className="panel plan-bloc">
        <h4>Retours du client</h4>
        {etat.retours.length === 0 ? (
          <p className="small muted">Rien reçu pour le moment.</p>
        ) : (
          <ul className="plan-partage-retours">
            {etat.retours.map((r, i) => (
              <li key={i}>
                <span className="small muted">
                  {jour(r.recuLe)} · {r.personne}
                </span>
                <span>{r.resume}</span>
                <span className={`small plan-partage-resultat ${r.resultat}`}>
                  {RESULTAT[r.resultat]}
                </span>
                {r.detail && <span className="small muted">{r.detail}</span>}
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}
