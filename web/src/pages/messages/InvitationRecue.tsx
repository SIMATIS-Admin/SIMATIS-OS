import { useCallback, useEffect, useRef, useState } from 'react';
import {
  annulerGesteAgenda,
  fetchInvitation,
  repondreInvitation,
  supprimerEvenement,
  type InvitationMail,
  type MaReponse,
} from '../../agenda.js';
import { ApiError } from '../../api.js';
import { Icon } from '../../icons.js';
import { joursCouverts } from '../agenda/evenements.js';
import { heureDite, jourDit, minutesDe } from '../agenda/temps.js';
import { jourParis } from '../taches/creneaux.js';

const CHOIX: [MaReponse, string][] = [
  ['oui', 'Oui'],
  ['peut_etre', 'Peut-être'],
  ['non', 'Non'],
];
const DITE: Record<MaReponse, string> = {
  oui: 'Vous avez accepté.',
  peut_etre: 'Vous avez répondu « peut-être ».',
  non: 'Vous avez refusé.',
};
const FERMEE = {
  passee: 'Ce rendez-vous est passé.',
  remplacee: 'Un mail plus récent remplace cette invitation.',
  etrangere:
    'Ce mail ne vient pas de l’organisateur du rendez-vous que vous avez dans l’agenda. Méfiez-vous.',
};

type Horaire = Pick<InvitationMail, 'debut' | 'fin' | 'journee'>;
const instant = (iso: string) => `${jourDit(jourParis(iso))}, ${heureDite(minutesDe(iso))}`;
function quand(e: Horaire): string {
  if (e.journee) {
    const jours = joursCouverts(e).map(jourDit);
    return jours.length > 1 ? `${jours[0]} au ${jours.at(-1)}` : jours[0]!;
  }
  const memeJour = jourParis(e.debut) === jourParis(e.fin);
  return memeJour
    ? `${instant(e.debut)} à ${heureDite(minutesDe(e.fin))}`
    : `${instant(e.debut)} au ${instant(e.fin)}`;
}
const debutDit = (iso: string, journee: boolean) => (journee ? jourDit(iso) : instant(iso));

type Fait = { jeton: string; texte: string; envoyerLe?: string };

// Ce que le mail demande, avec de quoi y répondre sans quitter la lecture.
export function InvitationRecue({ slug, messageId }: { slug: string; messageId: string }) {
  const [vue, setVue] = useState<InvitationMail | null | 'attente' | 'echec'>('attente');
  const [fait, setFait] = useState<Fait | null>(null);
  const [enCours, setEnCours] = useState<string | null>(null);
  const [refus, setRefus] = useState<string | null>(null);
  const [, setTic] = useState(0);
  const present = useRef(true);
  useEffect(() => {
    present.current = true;
    return () => {
      present.current = false;
    };
  }, []);

  const lire = useCallback(async () => {
    try {
      const { invitation } = await fetchInvitation(slug, messageId);
      if (present.current) setVue(invitation);
    } catch {
      // Déjà affichée, elle vaut mieux qu'une panne.
      if (present.current) setVue((v) => (v === 'attente' ? 'echec' : v));
    }
  }, [slug, messageId]);
  useEffect(() => void lire(), [lire]);

  const reste = fait?.envoyerLe ? Math.ceil((Date.parse(fait.envoyerLe) - Date.now()) / 1000) : 0;
  const compte = reste > 0;
  useEffect(() => {
    if (!compte) return;
    const minuteur = window.setInterval(() => setTic((n) => n + 1), 1000);
    return () => window.clearInterval(minuteur);
  }, [compte]);

  if (vue === 'attente') return <p className="mails-images">Lecture de l’invitation…</p>;
  if (vue === 'echec')
    return (
      <p className="mails-images">
        <span role="alert">L’invitation de ce mail n’a pas pu être lue.</span>
        <button type="button" className="mails-lien" onClick={() => void lire()}>
          Réessayer
        </button>
      </p>
    );
  if (!vue) return null;

  // L'écran ne montre que ce que le serveur a gardé.
  const faire = async (quoi: string, geste: () => Promise<Fait | null>) => {
    if (enCours) return;
    setEnCours(quoi);
    setRefus(null);
    try {
      const suite = await geste();
      await lire();
      if (present.current) setFait(suite);
    } catch (erreur) {
      if (!present.current) return;
      setRefus(
        erreur instanceof ApiError
          ? erreur.message
          : 'Le serveur de l’OS n’a pas répondu. Réessayez dans un instant.',
      );
      await lire();
    } finally {
      if (present.current) setEnCours(null);
    }
  };
  const { agenda, organisateur, maReponse } = vue;
  const qui = organisateur ? (organisateur.nom ?? organisateur.adresse) : 'L’expéditeur';
  const repondre = (reponse: MaReponse) => {
    if (reponse === maReponse && !agenda?.change) return;
    void faire(reponse, async () => {
      const r = await repondreInvitation(slug, messageId, reponse);
      const texte = r.dansLOs ? ' Aucun agenda n’est branché : il est rangé dans l’OS.' : '';
      return { jeton: r.jeton, envoyerLe: r.envoyerLe, texte: `${DITE[reponse]}${texte}` };
    });
  };
  const retirer = () =>
    agenda &&
    void faire('retirer', async () => {
      const { version, portee } = agenda;
      const { jeton } = await supprimerEvenement(slug, agenda.id, { version, portee });
      return { jeton, texte: 'Retiré de votre agenda.' };
    });
  const annuler = () =>
    fait &&
    void faire('annuler', async () => {
      await annulerGesteAgenda(slug, fait.jeton);
      return null;
    });

  const ouverte = vue.etat === 'ouverte';
  const annulee = vue.methode === 'CANCEL';
  const etat = !ouverte
    ? FERMEE[vue.etat as keyof typeof FERMEE]
    : annulee
      ? agenda || fait
        ? null
        : 'Il n’est pas dans votre agenda : rien à faire.'
      : maReponse && !fait
        ? DITE[maReponse]
        : null;

  return (
    <div
      className="mails-invitation"
      role="group"
      aria-label={vue.titre ? `Invitation : ${vue.titre}` : 'Invitation'}
      aria-busy={enCours !== null}
    >
      <Icon name="cal" />
      <div>
        <p className="mails-invitation-qui">
          {annulee ? `${qui} a annulé ce rendez-vous` : `${qui} vous invite`}
        </p>
        {vue.envoyePar && organisateur && (
          <p className="mails-invitation-note">
            Envoyé par{' '}
            {vue.envoyePar.nom
              ? `${vue.envoyePar.nom} (${vue.envoyePar.adresse})`
              : vue.envoyePar.adresse}
            , au nom de {qui}.
          </p>
        )}
        <p className="mails-invitation-titre">{vue.titre || 'Rendez-vous sans titre'}</p>
        <p>{vue.serie ? `Plusieurs dates, à partir du ${quand(vue)}` : quand(vue)}</p>
        {(vue.lieu || vue.lienVisio) && (
          <p className="mails-invitation-ou">
            {vue.lieu && <span>{vue.lieu}</span>}
            {vue.lienVisio && (
              <a href={vue.lienVisio} target="_blank" rel="noreferrer">
                Lien de la visio
              </a>
            )}
          </p>
        )}
        {ouverte && !annulee && agenda?.change === 'horaire' && (
          <p className="mails-invitation-note">
            Déplacé : c’était le {debutDit(agenda.debut, vue.journee)}.
          </p>
        )}
        {ouverte && !annulee && agenda?.change === 'lieu' && (
          <p className="mails-invitation-note">
            Le lieu ou le lien a changé : répondez pour mettre votre agenda à jour.
          </p>
        )}
        {vue.conflit && !fait && (
          <p className="mails-invitation-note gene">
            <Icon name="alerte" />
            <span>
              En même temps que « {vue.conflit} »{vue.serie && ', pour la prochaine date'}.
            </span>
          </p>
        )}
        {vue.libre && !maReponse && !fait && (
          <p className="mails-invitation-note">
            {vue.serie ? 'Vous êtes libre pour la prochaine date.' : 'Vous êtes libre.'}
          </p>
        )}
        {etat && <p className="mails-invitation-note">{etat}</p>}
        {ouverte && !annulee && (
          <div className="mails-invitation-choix">
            {CHOIX.map(([reponse, nom]) => (
              <button
                key={reponse}
                type="button"
                className="btn sm"
                aria-pressed={maReponse === reponse}
                disabled={enCours !== null}
                onClick={() => repondre(reponse)}
              >
                {maReponse === reponse && <Icon name="check" />}
                {nom}
              </button>
            ))}
          </div>
        )}
        {ouverte && annulee && agenda && (
          <div className="mails-invitation-choix">
            <button
              type="button"
              className="btn sm"
              disabled={enCours !== null}
              onClick={() => void retirer()}
            >
              Retirer de l’agenda
            </button>
          </div>
        )}
        <div className="mails-invitation-suite">
          <span role="status">
            {fait &&
              (fait.envoyerLe && !compte ? `${fait.texte} La réponse part à ${qui}.` : fait.texte)}
          </span>
          {compte && <span aria-hidden="true">{`${qui} le saura dans ${reste} s.`}</span>}
          {fait && (compte || !fait.envoyerLe) && (
            <button
              type="button"
              className="mails-lien"
              disabled={enCours !== null}
              onClick={() => void annuler()}
            >
              Annuler
            </button>
          )}
        </div>
        {refus && (
          <p role="alert" className="mails-erreur">
            {refus}
          </p>
        )}
      </div>
    </div>
  );
}
