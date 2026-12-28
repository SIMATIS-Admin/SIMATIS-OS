import { useEffect, useRef, useState } from 'react';
import type { SujetVue } from '../../../api.js';
import { Icon } from '../../../icons.js';
import { corrigerSujet } from '../../../inbox.js';
import { PastilleInstance } from '../../transfert/PastilleInstance.js';
import { Bouton, sansDouble } from '../Boutons.js';
import { Choix, Menu } from '../Menu.js';
import { quandLong } from '../textes.js';
import { useFiche, useVolet } from '../useFiche.js';
import { useTouches } from '../useTouches.js';
import { aUnRetard, Volet } from '../Volet.js';
import { Contenu, Origine } from './Contenu.js';
import { Corriger } from './Corriger.js';
import type { Gestes } from './gestes.js';
import { MenuAttente, MenuEcheance, MenuTache } from './MenusInbox.js';
import { Decider, lienWeb, type Decision } from './Pied.js';
import {
  apresPromesse,
  ecart,
  enAttente,
  genre,
  jourDit,
  proposition,
  provenance,
  quandRevient,
} from './regles.js';
import type { Assistant } from './useAssistant.js';
import type { Entrees } from './useEntrees.js';

type Props = {
  slug: string;
  s: SujetVue;
  source: Entrees;
  gestes: Gestes;
  maintenant: Date;
  retour: string;
  // Sa place : dans la liste, ou dans la revue en cours.
  place: { rang: number; total: number } | null;
  revue: { faites: number; total: number } | null;
  precedente: SujetVue | undefined;
  suivante: SujetVue | undefined;
  aller: (s: SujetVue) => void;
  // En revue, passer la dernière mène au bilan.
  passer: () => void;
  assistant: Assistant;
  // Préparée à l'instant par Claude : ce qu'il a compris se corrige d'abord.
  aCorriger: boolean;
  decider: Decision['decider'];
  occupe: boolean;
};

export function Entree({
  slug,
  s,
  source,
  gestes,
  maintenant,
  retour,
  place,
  revue,
  precedente,
  suivante,
  aller,
  passer,
  assistant,
  aCorriger,
  decider,
  occupe,
}: Props) {
  const { agir, noter, relire, annuler, tour } = source;
  const titre = useRef<HTMLHeadingElement>(null);
  const outils = useRef<HTMLDivElement>(null);
  const article = useRef<HTMLElement>(null);
  const boutonFiche = useRef<HTMLButtonElement>(null);
  const [corriger, setCorriger] = useState(aCorriger);
  const [volet, setVolet] = useVolet();
  const [demandee, setDemandee] = useState(false);
  const espace = s.instance.slug;
  const fiche = useFiche(espace, s.contact?.id ?? null, tour);
  const enRetard = aUnRetard(fiche.fiche);
  const montrer = (ouvert: boolean) => {
    setDemandee(ouvert);
    setVolet(ouvert);
    if (!ouvert) boutonFiche.current?.focus();
  };

  useEffect(() => titre.current?.focus({ preventScroll: true }), []);
  const nouvelle = useRef(s.jamaisOuverte);
  useEffect(() => {
    if (!nouvelle.current) return;
    nouvelle.current = false;
    corrigerSujet(s, { ouverte: true }).then(
      () => noter(s.id, { jamaisOuverte: false }),
      () => undefined,
    );
    // Une fois, à l'ouverture.
  }, []);

  const presser = (nom: RegExp) => {
    const boutons = outils.current?.querySelectorAll('button') ?? [];
    const b = [...boutons].find((x) => nom.test(x.getAttribute('aria-label') ?? ''));
    b?.click();
    return b !== undefined;
  };
  const principal = () =>
    article.current?.querySelector<HTMLElement>('.inbox-pied .btn.primary:not(:disabled)')?.click();
  const suivre = () => (revue ? passer() : suivante && aller(suivante));
  useTouches(true, (touche) => {
    const faire: Record<string, () => boolean | void> = {
      j: () => void suivre(),
      k: () => void (precedente && aller(precedente)),
      u: () => void (location.hash = retour),
      e: () => presser(/^Classer sans suite/),
      b: () => presser(/^Mettre en attente/),
      t: () => presser(/^En faire/),
      s: () => void gestes.suivre(s),
      z: annuler,
      Escape: () => {
        // Ouverte par-dessus l'entrée, la fiche se ferme d'abord.
        if (volet && demandee) montrer(false);
        else location.hash = retour;
      },
    };
    const f = Object.hasOwn(faire, touche) ? faire[touche] : undefined;
    return f ? f() !== false : false;
  });

  // Ce que Claude propose entre-temps attend la prochaine ouverture : rien ne bouge sous la frappe.
  const offerte = useRef(proposition(s) !== null);
  const offre = offerte.current ? proposition(s) : null;
  const rangeable = s.type !== 'a_valider';
  const g = genre(s);
  const attend = enAttente(s, maintenant);
  const n = s.echeance ? ecart(s.echeance, maintenant) : null;
  const dite =
    s.echeance === null || n === null
      ? 'Ajouter une échéance'
      : `Échéance : ${n < 0 ? `${-n} jour${n < -1 ? 's' : ''} de retard` : jourDit(s.echeance, maintenant)}`;
  const lien = lienWeb(s.lien);
  const decision: Decision = {
    slug,
    s,
    suivante,
    offre,
    gestes,
    assistant,
    agir,
    noter,
    relire,
    decider,
    occupe,
    maintenant,
  };

  return (
    <Decider value={decision}>
      <section
        className="mails-lecture inbox-entree"
        aria-label={s.titre}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
            e.preventDefault();
            if (e.repeat || !(e.target instanceof Element)) return;
            // Dans un formulaire ou un menu, c'est lui qu'on valide, pas l'entrée.
            const formulaire = e.target.closest('form');
            if (formulaire) formulaire.requestSubmit();
            else if (!e.target.closest('.mails-menu')) principal();
          } else if (
            e.key === 'Escape' &&
            !e.defaultPrevented &&
            e.target instanceof Element &&
            e.target.matches('input, textarea, select')
          )
            titre.current?.focus({ preventScroll: true });
        }}
      >
        <div className="mails-outils">
          <a
            className="mails-bouton"
            href={retour}
            aria-label="Retour à la liste"
            title="Retour à la liste (U)"
          >
            <Icon name="left" />
          </a>
          <div className="inbox-outils" ref={outils} onClickCapture={sansDouble}>
            {rangeable && (
              <>
                <Bouton
                  icone="archive"
                  nom="Classer sans suite"
                  mot="Sans suite"
                  touche="E"
                  onClick={() => decider(() => gestes.sansSuite([s.id]))}
                />
                <MenuAttente
                  mot="En attente"
                  touche="B"
                  promise={s.echeance}
                  onChoix={(quand) => decider(() => gestes.attendre([s.id], quand, maintenant))}
                />
                <MenuTache
                  mot="Tâche"
                  touche="T"
                  s={s}
                  onCreer={(t, date) => decider(() => gestes.enTache(s.id, t, date, maintenant))}
                />
              </>
            )}
            {(rangeable || lien) && (
              <Menu nom="Autres actions" icone="points">
                {(fermer) => (
                  <>
                    {rangeable && (
                      <>
                        <Choix
                          icone="check"
                          onClick={() => {
                            fermer();
                            decider(() => gestes.fait([s.id]));
                          }}
                        >
                          Noter comme déjà faite
                        </Choix>
                        <Choix
                          icone="edit"
                          onClick={() => {
                            fermer();
                            setCorriger(true);
                          }}
                        >
                          Corriger le titre, la nature ou le client
                        </Choix>
                      </>
                    )}
                    {lien && (
                      <a
                        className="mails-item"
                        href={lien}
                        target="_blank"
                        rel="noopener noreferrer"
                        onClick={fermer}
                      >
                        <Icon name="external" />
                        <span>
                          Voir d’où elle vient <span className="sr-only">(nouvel onglet)</span>
                        </span>
                      </a>
                    )}
                  </>
                )}
              </Menu>
            )}
          </div>
          <span className="mails-pousse" />
          {revue ? (
            <span className="mails-rang">
              {revue.faites} faite{revue.faites > 1 ? 's' : ''}, {revue.total - revue.faites}{' '}
              restante{revue.total - revue.faites > 1 ? 's' : ''}
            </span>
          ) : (
            place && (
              <span className="mails-rang">
                {place.rang} sur {place.total}
              </span>
            )
          )}
          <button
            type="button"
            className="mails-bouton"
            aria-label="Entrée précédente"
            title="Entrée précédente (K)"
            disabled={!precedente}
            onClick={() => precedente && aller(precedente)}
          >
            <Icon name="avant" />
          </button>
          <button
            type="button"
            className="mails-bouton"
            aria-label={revue ? 'Passer cette entrée' : 'Entrée suivante'}
            title={revue ? 'Passer cette entrée (J)' : 'Entrée suivante (J)'}
            disabled={!revue && !suivante}
            onClick={suivre}
          >
            <Icon name="apres" />
          </button>
          <button
            ref={boutonFiche}
            type="button"
            className="mails-fiche"
            aria-expanded={volet}
            aria-label={enRetard ? 'Fiche, une tâche est en retard' : 'Fiche'}
            title={enRetard ? 'Une tâche est en retard' : undefined}
            onClick={() => montrer(!volet)}
          >
            <Icon name="personne" />
            <span>Fiche</span>
            {enRetard && <i aria-hidden="true" />}
          </button>
          {revue && (
            <progress
              className="inbox-avance"
              aria-label="Avancement de la revue"
              max={revue.total}
              value={revue.faites}
            />
          )}
        </div>
        <div className="mails-defile">
          <article className="inbox-page" ref={article}>
            <header>
              <p className="inbox-genre">
                <Icon name={g.icone} />
                <b>{g.nom}</b>
                <span>
                  {provenance(s)}, {quandLong(s.recuLe, maintenant)}
                </span>
                <PastilleInstance
                  slug={slug}
                  instance={s.instance}
                  objet={{ type: 'sujet', id: s.id }}
                  onTransfere={() => void relire()}
                />
              </p>
              <h2 ref={titre} tabIndex={-1}>
                {s.titre}
              </h2>
              <button
                type="button"
                className="mails-bouton inbox-etoile"
                aria-pressed={s.suivi}
                aria-label="Suivre cette entrée"
                title="Suivre cette entrée (S)"
                onClick={() => void gestes.suivre(s)}
              >
                <Icon name="star" />
              </button>
              <p className="inbox-reperes">
                {(s.contact ?? s.entreprise) && (
                  <b>{[s.contact?.nom, s.entreprise?.nom].filter(Boolean).join(', ')}</b>
                )}
                {rangeable && (
                  <MenuEcheance
                    echeance={s.echeance}
                    nom={dite}
                    contenu={dite}
                    classe={`inbox-puce${n !== null && n < 0 ? ' retard' : ''}`}
                    onChoix={(date) => void gestes.dater([s.id], date, maintenant)}
                  />
                )}
              </p>
            </header>
            {attend && (
              <p className="inbox-info">
                <Icon name="clock" />
                <span>
                  Revient {quandRevient(s.revientLe!, maintenant)}
                  {apresPromesse(s.revientLe!, s.echeance) &&
                    `, après la date promise (${jourDit(s.echeance!, maintenant)})`}
                  .
                </span>
                <button
                  type="button"
                  className="mails-lien"
                  onClick={() => void gestes.reprendre(s)}
                >
                  Remettre à décider
                </button>
              </p>
            )}
            {corriger && (
              <Corriger
                s={s}
                agir={agir}
                onFini={() => {
                  setCorriger(false);
                  titre.current?.focus({ preventScroll: true });
                }}
              />
            )}
            {/* Le dossier d'un rendez-vous reprend le résumé en entier. */}
            {s.resume && !s.compteRenduPrepare?.dossier && (
              <p className="inbox-resume">{s.resume}</p>
            )}
            <Origine />
            <Contenu key={`${s.type}${offre ?? ''}`} />
          </article>
        </div>
      </section>
      {volet && (
        <Volet
          slug={espace}
          contact={s.contact ? { etat: 'connu', ...s.contact, choisi: false } : { etat: 'aucun' }}
          objet="entrée"
          fiche={fiche}
          demandee={demandee}
          onFermer={() => montrer(false)}
          choisir={(contactId) => corrigerSujet(s, { contactId })}
          relire={async () => {
            await relire();
            return null;
          }}
        />
      )}
    </Decider>
  );
}
