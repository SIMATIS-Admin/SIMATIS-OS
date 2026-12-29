import type { Rythme } from '../../agenda.js';
import type { AgendaOs } from '../../api.js';
import { rappelDit } from './Fiche.js';
import type { Saisie } from './saisie.js';
import { dureeDite, horloge } from './temps.js';

// Les champs que le formulaire et l'invitation ont en commun.
type Champ = { s: Saisie; poser: (plus: Partial<Saisie>) => void };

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

export function ChampsQuand({
  s,
  poser,
  rappel,
  sansJournee = false,
}: Champ & {
  // Le rappel à retrouver quand le rendez-vous reprend une heure.
  rappel: number | null;
  sansJournee?: boolean;
}) {
  const cocherJournee = (journee: boolean) => {
    // Une journée commence à minuit : trente minutes avant, c'est la veille à 23 h 30.
    const jours = s.rappelMin !== null && s.rappelMin > 0 && s.rappelMin % LA_VEILLE === 0;
    poser({ journee, rappelMin: journee ? (jours ? s.rappelMin : null) : (s.rappelMin ?? rappel) });
  };
  return (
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
      {!sansJournee && (
        <label className="check">
          <input
            type="checkbox"
            checked={s.journee}
            onChange={(e) => cocherJournee(e.target.checked)}
          />
          <span>Toute la journée</span>
        </label>
      )}
    </div>
  );
}

export function ChampAgenda({
  possibles,
  choisi,
  onChoisir,
}: {
  possibles: AgendaOs[];
  choisi: AgendaOs | undefined;
  onChoisir: (id: string) => void;
}) {
  if (possibles.length < 2) return null;
  return (
    <label className="field">
      <span>Agenda</span>
      <select
        className="input"
        value={choisi?.id ?? ''}
        onChange={(e) => onChoisir(e.target.value)}
      >
        {possibles.map((a) => (
          <option key={a.id} value={a.id}>
            {a.nom}
          </option>
        ))}
      </select>
    </label>
  );
}

export function ChampsRepetition({ s, poser }: Champ) {
  return (
    <>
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
    </>
  );
}

export function ChampRappel({ s, poser }: Champ) {
  return (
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
  );
}

export function ChampDescription({ s, poser }: Champ) {
  return (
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
  );
}
