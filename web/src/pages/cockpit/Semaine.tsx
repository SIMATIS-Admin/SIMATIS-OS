import { useCallback, useEffect, useRef, useState } from 'react';
import {
  annulerSemaine,
  changerSemaine,
  fetchSemaineCockpit,
  validerSemaine,
  type JourSemaine,
  type SemaineCockpit,
  type TacheSemaine,
} from '../../api.js';
import { jourParis } from '../taches/creneaux.js';
import { EnTete } from './EnTete.js';
import { nomCourt } from './journee.js';
import { Message } from './Message.js';
import { MessageACopier } from './MessageACopier.js';
import {
  arrondir,
  duree,
  heureLisible,
  insecable,
  jourEnLettres,
  pluriel,
  raisonDe,
} from './outils.js';

// Sans lundi, la semaine du prochain jour travaillé.
export const adresseSemaine = (slug: string, lundi = 'prochaine') =>
  `#/${slug}/cockpit/semaine/${lundi}`;

const decaler = (jour: string, n: number) => {
  const d = new Date(`${jour}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};
const s = (n: number) => (n > 1 ? 's' : '');
const jourCourt = (jour: string) => jourEnLettres(jour, { weekday: 'long', day: 'numeric' });
const majuscule = (texte: string) => texte.charAt(0).toUpperCase() + texte.slice(1);
const jourMois = (jour: string) => jourEnLettres(jour, { day: 'numeric', month: 'long' });

// « 4 au 8 janvier », « 28 décembre au 1er janvier ».
const etendue = (lundi: string) => {
  const vendredi = decaler(lundi, 4);
  const memeMois = lundi.slice(5, 7) === vendredi.slice(5, 7);
  return `${memeMois ? jourEnLettres(lundi, { day: 'numeric' }) : jourMois(lundi)} au ${jourMois(vendredi)}`;
};

const nomDuRdv = (titre: string) => {
  const { nom, motif } = nomCourt(titre);
  return [nom, motif].filter(Boolean).join(', ');
};

// Le message qui propose au client de décaler une action de son plan.
const messageDeReport = (titre: string, plan: NonNullable<TacheSemaine['plan']>, lundi: string) =>
  [
    'Bonjour,',
    '',
    `Je ne pourrai pas mener l’action « ${titre} » (réf. ${plan.ref}) la semaine du ${etendue(lundi)}.${
      plan.fin ? ` Elle était prévue pour le ${jourMois(plan.fin)} : je` : ' Je'
    } vous propose de la décaler à la semaine du ${jourMois(decaler(lundi, 7))}. Dites-moi si cela vous convient.`,
    '',
    'Bien cordialement',
  ].join('\n');

// Les durées proposées ; une durée hors de la liste reste sélectionnable.
const DUREES = [5, 15, 30, 45, 60, 90, 120, 180, 240, 360, 480];
const dureesAvec = (minutes: number) => [...new Set([...DUREES, minutes])].sort((a, b) => a - b);

function Carte({
  t,
  chezMoi,
  lundi,
  ouverts,
  occupe,
  onJour,
  onDuree,
}: {
  t: TacheSemaine & { jour: string };
  chezMoi: boolean;
  lundi: string;
  ouverts: JourSemaine[];
  occupe: boolean;
  onJour: (jour: string | null) => void;
  onDuree: (minutes: number) => void;
}) {
  const jours = ouverts.map((j) => j.jour);
  const detail = [
    chezMoi ? null : t.nom,
    t.heure ? `à ${heureLisible(t.heure)}` : null,
    t.retard ? 'en retard' : null,
    t.prevue && t.prevue !== t.jour
      ? t.prevue >= lundi
        ? `prévue ${jourEnLettres(t.prevue, { weekday: 'long' })}`
        : `prévue le ${jourMois(t.prevue)}`
      : null,
  ].filter(Boolean);
  return (
    <li data-tache={t.id}>
      {t.fiche ? (
        <a className="aj-titre" href={t.fiche}>
          {t.titre}
        </a>
      ) : (
        <span className="aj-titre">{t.titre}</span>
      )}
      {detail.length > 0 && <p>{insecable(detail.join(', '))}</p>}
      <div className="aj-reglages">
        <select
          aria-label={`Durée : ${t.titre}`}
          value={t.minutes}
          disabled={occupe}
          onChange={(e) => onDuree(Number(e.target.value))}
        >
          {dureesAvec(t.minutes).map((m) => (
            <option key={m} value={m}>
              {duree(m)}
            </option>
          ))}
        </select>
        <select
          data-jour
          aria-label={`Jour : ${t.titre}`}
          value={t.jour}
          disabled={occupe}
          onChange={(e) => onJour(e.target.value || null)}
        >
          {(jours.includes(t.jour) ? jours : [...jours, t.jour].sort()).map((j) => (
            <option key={j} value={j}>
              {jourCourt(j)}
            </option>
          ))}
          <option value="">Pas cette semaine</option>
        </select>
      </div>
    </li>
  );
}

const charge = ({ off, passe, libreMinutes: libre }: JourSemaine, prevu: number) => {
  if (off && prevu === 0) return 'Congé';
  if (passe && prevu === 0) return 'Passé';
  const libres = `${duree(libre)} libre${pluriel(libre)}`;
  if (prevu === 0) return libres;
  const trop = prevu > libre ? ', c’est trop' : '';
  return `${off ? 'Congé, ' : ''}${duree(prevu)} prévue${pluriel(prevu)} sur ${libres}${trop}`;
};

// La semaine en cinq colonnes. Avant la validation, déplacer ne change que l'écran ; ensuite, chaque
// déplacement s'écrit et s'annule.
export function Semaine({ slug, lundi }: { slug: string; lundi?: string }) {
  const [semaine, setSemaine] = useState<SemaineCockpit | null>(null);
  const [choix, setChoix] = useState<Record<string, string | null>>({});
  const [durees, setDurees] = useState<Record<string, number>>({});
  const [erreur, setErreur] = useState<string | null>(null);
  const [occupe, setOccupe] = useState(false);
  const [message, setMessage] = useState<{
    texte: string;
    annuler?: () => Promise<SemaineCockpit>;
  } | null>(null);
  const page = useRef<HTMLElement>(null);
  const repere = useRef<HTMLHeadingElement>(null);

  const recevoir = useCallback((lue: SemaineCockpit) => {
    setSemaine(lue);
    setChoix({});
    setDurees({});
  }, []);
  const charger = useCallback(() => {
    let actif = true;
    setErreur(null);
    fetchSemaineCockpit(slug, lundi).then(
      (lue) => actif && recevoir(lue),
      (e: unknown) => actif && setErreur(raisonDe(e)),
    );
    return () => {
      actif = false;
    };
  }, [slug, lundi, recevoir]);
  useEffect(charger, [charger]);

  // La carte a changé de colonne : le clavier la suit.
  const suivre = (id: string) =>
    setTimeout(() => {
      const cartes = page.current?.querySelectorAll<HTMLElement>('[data-tache]') ?? [];
      const carte = [...cartes].find((c) => c.dataset.tache === id);
      carte?.querySelector<HTMLElement>('[data-jour]')?.focus();
    }, 0);

  if (!semaine)
    return (
      <section className="aj" aria-label="Ma semaine">
        {erreur ? (
          <p className="alert amber" role="alert">
            {erreur}{' '}
            <button type="button" className="btn sm" onClick={charger}>
              Réessayer
            </button>
          </p>
        ) : (
          <p className="aj-vide" role="status">
            Chargement de votre semaine
          </p>
        )}
        <p>
          <a className="aj-lien" href={`#/${slug}/cockpit`}>
            Revenir au Cockpit
          </a>
        </p>
      </section>
    );

  const { jours } = semaine;
  const validee = semaine.statut === 'validee';
  const taches = semaine.taches.map((t) => ({
    ...t,
    jour: choix[t.id] === undefined ? t.jour : (choix[t.id] ?? null),
    minutes: durees[t.id] ?? t.minutes,
  }));
  const placees = taches.flatMap((t) => (t.jour === null ? [] : [{ ...t, jour: t.jour }]));
  const deCote = taches.filter((t) => t.jour === null);
  const ouverts = jours.filter((j) => !j.off && !j.passe);
  const dernier = ouverts.at(-1)?.jour;
  const precedente = decaler(semaine.lundi, -7);
  // Finie, une semaine n'a plus rien à dire.
  const enArriere = decaler(precedente, 6) >= jourParis(new Date().toISOString());

  const changer = async (t: TacheSemaine, c: { jour?: string | null; minutes?: number }) => {
    setMessage(null);
    if (!validee) {
      const { jour, minutes } = c;
      if (jour !== undefined) setChoix((avant) => ({ ...avant, [t.id]: jour }));
      if (minutes !== undefined) setDurees((avant) => ({ ...avant, [t.id]: minutes }));
      if (jour !== undefined) suivre(t.id);
      return;
    }
    setOccupe(true);
    setErreur(null);
    try {
      const r = await changerSemaine(slug, { lundi: semaine.lundi, id: t.id, ...c });
      recevoir(r.semaine);
      if (c.jour !== undefined)
        setMessage({
          texte: `${t.titre} : ${c.jour === null ? 'pas cette semaine' : jourCourt(c.jour)}.`,
          ...(r.avant.length > 0
            ? { annuler: () => annulerSemaine(slug, semaine.lundi, r.avant) }
            : {}),
        });
      suivre(t.id);
    } catch (e) {
      setErreur(raisonDe(e));
      // La tâche a pu être cochée ailleurs : l'écran se remet à jour.
      fetchSemaineCockpit(slug, semaine.lundi).then(recevoir, () => undefined);
    }
    setOccupe(false);
  };
  const annuler = async () => {
    const retour = message?.annuler;
    if (!retour) return;
    setMessage(null);
    setOccupe(true);
    setErreur(null);
    try {
      recevoir(await retour());
    } catch (e) {
      setErreur(raisonDe(e));
    }
    setOccupe(false);
    repere.current?.focus({ preventScroll: true });
  };
  const valider = async () => {
    setOccupe(true);
    setErreur(null);
    try {
      recevoir(
        await validerSemaine(
          slug,
          semaine.lundi,
          taches.map(({ id, jour }) => {
            const minutes = durees[id];
            return { id, jour, ...(minutes === undefined ? {} : { minutes }) };
          }),
        ),
      );
      repere.current?.focus();
    } catch (e) {
      setErreur(raisonDe(e));
    }
    setOccupe(false);
  };

  const n = placees.length;
  return (
    <section className="aj" aria-label="Ma semaine" ref={page}>
      <EnTete
        jour={`Du ${etendue(semaine.lundi)}`}
        titre={
          validee
            ? 'Votre semaine est fixée'
            : semaine.taches.length === 0
              ? 'Rien à placer cette semaine'
              : 'Votre semaine, en une minute'
        }
        sous={
          validee
            ? 'Chaque matin, le Cockpit reprend les tâches du jour. Vous pouvez encore en déplacer.'
            : semaine.taches.length === 0
              ? 'Ni tâche ni action de vos plans pour l’instant. Vous pouvez la valider ainsi, ou y revenir plus tard.'
              : `L’OS a placé ${n} tâche${s(n)} autour de vos rendez-vous. Déplacez ce qui ne va pas, puis validez.`
        }
        repere={repere}
      >
        {!validee && (
          <button
            type="button"
            className="btn go aj-grand"
            disabled={occupe}
            onClick={() => void valider()}
          >
            Valider la semaine
          </button>
        )}
        <a className="btn" href={`#/${slug}/cockpit`}>
          Revenir au Cockpit
        </a>
      </EnTete>
      {erreur && (
        <p className="alert amber" role="alert">
          {erreur}
        </p>
      )}
      {semaine.agenda !== 'ok' && (
        <p className="alert amber" role="status">
          {semaine.agenda === 'erreur'
            ? 'L’agenda n’a pas pu être lu : vos rendez-vous et vos congés manquent.'
            : 'L’agenda n’est pas encore connecté : vos rendez-vous et vos congés manquent.'}
        </p>
      )}

      <ol className="aj-jours" aria-busy={occupe}>
        {jours.map((j) => {
          const duJour = placees.filter((t) => t.jour === j.jour);
          const prevu = duJour.reduce((total, t) => total + t.minutes, j.mails.minutes);
          const nom = majuscule(jourCourt(j.jour));
          return (
            <li key={j.jour} className={j.off || j.passe ? 'ferme' : undefined} aria-label={nom}>
              <div>
                <h3>{nom}</h3>
                <p className={prevu > j.libreMinutes ? 'trop' : undefined}>
                  {insecable(charge(j, prevu))}
                </p>
                {j.espace !== slug && <p>Chez {j.espaceNom}</p>}
              </div>
              {j.rdv.length > 0 && (
                <ul className="aj-jour-rdv">
                  {j.rdv.map((r) => (
                    <li key={`${r.debut}${r.lien}`}>
                      <a href={r.lien}>
                        {insecable(heureLisible(r.debut))} {nomDuRdv(r.titre)}
                      </a>
                    </li>
                  ))}
                </ul>
              )}
              {(duJour.length > 0 || j.mails.n > 0) && (
                <ul className="aj-jour-taches">
                  {j.mails.n > 0 && (
                    <li className="mails">
                      {j.mails.n} mail{s(j.mails.n)}, environ{' '}
                      {insecable(duree(arrondir(j.mails.minutes)))}
                    </li>
                  )}
                  {duJour.map((t) => (
                    <Carte
                      key={t.id}
                      t={t}
                      chezMoi={t.espace === slug}
                      lundi={semaine.lundi}
                      ouverts={ouverts}
                      occupe={occupe}
                      onJour={(jour) => void changer(t, { jour })}
                      onDuree={(minutes) => void changer(t, { minutes })}
                    />
                  ))}
                </ul>
              )}
            </li>
          );
        })}
      </ol>

      {deCote.length > 0 && (
        <section className="aj-bloc" aria-labelledby="aj-cote">
          <header>
            <h3 id="aj-cote">Pas cette semaine</h3>
          </header>
          <p className="aj-cote-note">
            Rien n’est supprimé. Une tâche reste dans Tâches, sous « Sans échéance » ; une action
            reste dans son plan.
          </p>
          <ul className="aj-panneau">
            {deCote.map((t) => (
              <li key={t.id} className="aj-tri" data-tache={t.id}>
                <div>
                  <span className="aj-titre">{t.titre}</span>
                  <p>{[t.espace === slug ? 'Mon activité' : t.nom, duree(t.minutes)].join(', ')}</p>
                </div>
                {dernier && (
                  <button
                    type="button"
                    className="btn sm"
                    data-jour
                    disabled={occupe}
                    aria-label={`Remettre à ${jourEnLettres(dernier, { weekday: 'long' })} : ${t.titre}`}
                    onClick={() => void changer(t, { jour: dernier })}
                  >
                    Remettre à {jourEnLettres(dernier, { weekday: 'long' })}
                  </button>
                )}
                {t.plan?.actionId && (
                  <details className="aj-report">
                    <summary>Préparer un message de report au client</summary>
                    <MessageACopier
                      nom={`Message de report : ${t.titre}`}
                      depart={messageDeReport(t.titre, t.plan, semaine.lundi)}
                    />
                  </details>
                )}
              </li>
            ))}
          </ul>
        </section>
      )}

      <nav className="aj-autres-semaines" aria-label="Autres semaines">
        {enArriere && (
          <a className="aj-lien" href={adresseSemaine(slug, precedente)}>
            Semaine précédente
          </a>
        )}
        <a className="aj-lien" href={adresseSemaine(slug, decaler(semaine.lundi, 7))}>
          Semaine suivante
        </a>
      </nav>
      <Message message={message} onAnnuler={() => void annuler()} />
    </section>
  );
}
