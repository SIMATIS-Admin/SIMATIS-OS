import { useState, type FormEvent } from 'react';
import type { Portee, Rythme } from '../../agenda.js';
import type { AgendaOs, TacheVue } from '../../api.js';
import { Icon } from '../../icons.js';
import { Destinataires } from '../messages/redaction/Destinataires.js';
import { valable } from '../messages/redaction/adresses.js';
import { Modal } from '../Overlay.js';
import { Disponibilite, type Journee } from './Disponibilite.js';
import { rappelDit } from './Fiche.js';
import { agendasPossibles, estCommencee, retouches, type Saisie } from './saisie.js';
import { dureeDite, horloge } from './temps.js';

const DUREES = [15, 30, 45, 60, 90, 120, 180, 240];
const LA_VEILLE = 1440;
const RAPPELS = [0, 10, 30, 60, 120, LA_VEILLE];
const RYTHMES: [Rythme, string][] = [
  ['semaine', 'Chaque semaine'],
  ['quinzaine', 'Tous les quinze jours'],
  ['mois', 'Chaque mois'],
];

const avec = (liste: number[], valeur: number | null) =>
  valeur === null || liste.includes(valeur) ? liste : [...liste, valeur].sort((x, y) => x - y);

type Props = {
  slug: string;
  depart: Saisie;
  // Ce dont les changements partent : le rendez-vous tel qu'il est, ou une saisie vide.
  base: Saisie;
  // En modification : le rendez-vous, et s'il fait partie d'une série.
  modifie?: { id: string; serie: boolean } | undefined;
  // Une saisie laissée en plan, remise dans le formulaire.
  reprise?: boolean | undefined;
  agendas: AgendaOs[];
  // Ce qui est déjà lu : au-delà, le jour choisi se lit à part.
  jours: string[];
  lue: Journee;
  visible: (t: TacheVue) => boolean;
  maintenant: Date;
  onVider: () => void;
  onFermer: (saisie: Saisie) => void;
  // Rend la raison d'un refus.
  onEnregistrer: (saisie: Saisie, portee: Portee) => Promise<string | null>;
};

export function Formulaire(p: Props) {
  const { slug, base, modifie, agendas } = p;
  const [s, setS] = useState(p.depart);
  const [portee, setPortee] = useState<Portee>('une');
  const [erreur, setErreur] = useState<string | null>(null);
  const [enCours, setEnCours] = useState(false);
  const poser = (plus: Partial<Saisie>) => setS((avant) => ({ ...avant, ...plus }));
  const creneau = s.genre === 'creneau';

  const possibles = agendasPossibles(agendas);
  const choisi = agendas.find((a) => a.id === s.agendaId) ?? (modifie ? undefined : possibles[0]);

  // Une répétition se change pour toute la série, jamais pour une seule date.
  const regleChangee = JSON.stringify(s.repetition) !== JSON.stringify(base.repetition);
  const effective: Portee = regleChangee ? 'tout' : portee;
  const envoyer = async (e: FormEvent) => {
    e.preventDefault();
    const fausse = s.invites.find((i) => !valable(i.adresse));
    if (fausse) return setErreur(`L’adresse ${fausse.adresse} n’est pas complète.`);
    if (s.lienVisio.trim() && !/^https:\/\/\S+$/.test(s.lienVisio.trim()))
      return setErreur('Le lien de la visio doit commencer par https://.');
    setEnCours(true);
    setErreur(null);
    const refus = await p.onEnregistrer({ ...s, agendaId: choisi?.id ?? null }, effective);
    if (refus === null) return;
    setEnCours(false);
    setErreur(refus);
  };
  const cocherJournee = (journee: boolean) => {
    // Une journée commence à minuit : trente minutes avant, c'est la veille à 23 h 30.
    const jours = s.rappelMin !== null && s.rappelMin > 0 && s.rappelMin % LA_VEILLE === 0;
    const rappelMin = journee ? (jours ? s.rappelMin : null) : (s.rappelMin ?? base.rappelMin);
    poser({ journee, rappelMin });
  };
  const change = modifie ? Object.keys(retouches(base, s)).length > 0 : estCommencee(s);
  const nom = creneau ? 'créneau réservé' : 'rendez-vous';

  return (
    <Modal
      title={
        modifie ? `Modifier le ${nom}` : creneau ? 'Nouveau créneau réservé' : 'Nouveau rendez-vous'
      }
      onClose={() => p.onFermer(s)}
    >
      <form className="agenda-form" onSubmit={(e) => void envoyer(e)} noValidate>
        {p.reprise && (
          <p className="agenda-reprise">
            {modifie
              ? 'Vos changements précédents sont revenus.'
              : 'Votre saisie précédente est revenue.'}{' '}
            <button type="button" className="lien" onClick={p.onVider}>
              {modifie ? 'Les abandonner' : 'Repartir de zéro'}
            </button>
          </p>
        )}
        <label className="field">
          <span>Titre</span>
          <input
            className="input"
            autoFocus
            maxLength={300}
            placeholder={creneau ? 'Production, prospection…' : undefined}
            value={s.titre}
            onChange={(e) => poser({ titre: e.target.value })}
          />
        </label>
        {!creneau && (
          <div className="field">
            <Destinataires
              slug={slug}
              nom="Avec"
              gens={s.invites}
              onChange={(invites) => poser({ invites })}
            />
          </div>
        )}
        <div className="agenda-quand">
          <label className="field">
            <span>{s.journee ? 'Du' : 'Jour'}</span>
            <input
              className="input"
              type="date"
              required
              value={s.jour}
              onChange={(e) => poser({ jour: e.target.value })}
            />
          </label>
          {s.journee ? (
            <label className="field">
              <span>Au</span>
              <input
                className="input"
                type="date"
                min={s.jour}
                value={s.jourFin < s.jour ? s.jour : s.jourFin}
                onChange={(e) => poser({ jourFin: e.target.value })}
              />
            </label>
          ) : (
            <>
              <label className="field">
                <span>Heure</span>
                <input
                  className="input"
                  type="time"
                  step={900}
                  value={horloge(s.de)}
                  onChange={(e) => {
                    const [h, m] = e.target.value.split(':').map(Number);
                    if (h !== undefined && m !== undefined) poser({ de: h * 60 + m });
                  }}
                />
              </label>
              <label className="field">
                <span>Durée</span>
                <select
                  className="input"
                  value={s.duree}
                  onChange={(e) => poser({ duree: Number(e.target.value) })}
                >
                  {avec(DUREES, s.duree).map((m) => (
                    <option key={m} value={m}>
                      {dureeDite(m)}
                    </option>
                  ))}
                </select>
              </label>
            </>
          )}
          <label className="check">
            <input
              type="checkbox"
              checked={s.journee}
              onChange={(e) => cocherJournee(e.target.checked)}
            />
            <span>Toute la journée</span>
          </label>
        </div>
        {!s.journee && (
          <Disponibilite
            slug={slug}
            saisie={s}
            agendas={agendas}
            choisi={choisi}
            jours={p.jours}
            lue={p.lue}
            visible={p.visible}
            maintenant={p.maintenant}
            sauf={modifie?.id ?? null}
            onHeure={(de) => poser({ de })}
          />
        )}
        <div className="agenda-deux">
          {!creneau && (
            <label className="field">
              <span>Lieu</span>
              <input
                className="input"
                maxLength={500}
                value={s.lieu}
                onChange={(e) => poser({ lieu: e.target.value })}
              />
            </label>
          )}
          {!modifie && possibles.length > 1 && (
            <label className="field">
              <span>Agenda</span>
              <select
                className="input"
                value={choisi?.id ?? ''}
                onChange={(e) => poser({ agendaId: e.target.value })}
              >
                {possibles.map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.nom}
                  </option>
                ))}
              </select>
            </label>
          )}
          <label className="field">
            <span>Répétition</span>
            <select
              className="input"
              value={s.repetition?.rythme ?? ''}
              onChange={(e) =>
                poser({
                  repetition: e.target.value
                    ? {
                        rythme: e.target.value as Rythme,
                        jusquau: s.repetition?.jusquau ?? null,
                      }
                    : null,
                })
              }
            >
              <option value="">Ne se répète pas</option>
              {RYTHMES.map(([r, n]) => (
                <option key={r} value={r}>
                  {n}
                </option>
              ))}
            </select>
          </label>
          {s.repetition && (
            <label className="field">
              <span>Jusqu’au (facultatif)</span>
              <input
                className="input"
                type="date"
                min={s.jour}
                value={s.repetition.jusquau ?? ''}
                onChange={(e) =>
                  poser({ repetition: { ...s.repetition!, jusquau: e.target.value || null } })
                }
              />
            </label>
          )}
          <label className="field">
            <span>Rappel</span>
            <select
              className="input"
              value={s.rappelMin ?? ''}
              onChange={(e) =>
                poser({ rappelMin: e.target.value === '' ? null : Number(e.target.value) })
              }
            >
              <option value="">Aucun</option>
              {avec(s.journee ? [LA_VEILLE] : RAPPELS, s.rappelMin).map((m) => (
                <option key={m} value={m}>
                  {m === 0 ? 'À l’heure dite' : `${rappelDit(m)} avant`}
                </option>
              ))}
            </select>
          </label>
        </div>
        {!creneau && (
          <label className="field">
            <span>Lien de visio (facultatif)</span>
            <input
              className="input"
              type="url"
              placeholder="https://"
              value={s.lienVisio}
              onChange={(e) => poser({ lienVisio: e.target.value })}
            />
          </label>
        )}
        <label className="field">
          <span>Description</span>
          <textarea
            className="input"
            rows={3}
            maxLength={8000}
            value={s.description}
            onChange={(e) => poser({ description: e.target.value })}
          />
          {s.invites.length > 0 && <small>Les invités peuvent la lire.</small>}
        </label>
        {modifie?.serie && (
          <fieldset className="agenda-portee">
            <legend>Changer</legend>
            {(
              [
                ['une', 'Ce rendez-vous seulement'],
                ['tout', 'Toute la série'],
              ] as const
            ).map(([v, texte]) => (
              <label key={v} className="check">
                <input
                  type="radio"
                  name="agenda-portee"
                  checked={effective === v}
                  disabled={regleChangee && v === 'une'}
                  onChange={() => setPortee(v)}
                />
                <span>{texte}</span>
              </label>
            ))}
          </fieldset>
        )}
        {erreur && (
          <p role="alert" className="agenda-refus">
            <Icon name="alerte" />
            {erreur}
          </p>
        )}
        <footer>
          <button type="button" className="btn" onClick={() => p.onFermer(s)}>
            {change ? 'Fermer' : 'Annuler'}
          </button>
          <button type="submit" className="btn primary" disabled={enCours || s.jour === ''}>
            {enCours ? 'Enregistrement…' : 'Enregistrer'}
          </button>
        </footer>
      </form>
    </Modal>
  );
}
