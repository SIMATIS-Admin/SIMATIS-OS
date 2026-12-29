import { useMemo, useState, type FormEvent } from 'react';
import { fetchPeriode, type EvenementVu, type Portee, type Rythme } from '../../agenda.js';
import type { AgendaOs, TacheVue } from '../../api.js';
import { Icon } from '../../icons.js';
import { Destinataires } from '../messages/redaction/Destinataires.js';
import { valable } from '../messages/redaction/adresses.js';
import { Modal } from '../Overlay.js';
import { jourParis } from '../taches/creneaux.js';
import { estAutrui } from './evenements.js';
import { chevauche, creneauxLibres, occupations } from './libre.js';
import { rappelDit } from './Fiche.js';
import { agendasPossibles, estCommencee, type Saisie } from './saisie.js';
import { dureeDite, heureDite, horloge, instantDe, jourDit, minutesDe } from './temps.js';
import { useRelu } from './useRelu.js';

const DUREES = [15, 30, 45, 60, 90, 120, 180, 240];
const RAPPELS = [0, 10, 30, 60, 120, 1440];
const RYTHMES: [Rythme, string][] = [
  ['semaine', 'Chaque semaine'],
  ['quinzaine', 'Tous les quinze jours'],
  ['mois', 'Chaque mois'],
];
const [FRISE_DE, FRISE_A] = [8 * 60, 20 * 60];

const avec = (liste: number[], valeur: number | null) =>
  valeur === null || liste.includes(valeur) ? liste : [...liste, valeur].sort((x, y) => x - y);

type Props = {
  slug: string;
  depart: Saisie;
  // En modification : le rendez-vous, et s'il fait partie d'une série.
  modifie?: { id: string; serie: boolean } | undefined;
  // Une saisie laissée en plan, remise dans le formulaire.
  reprise?: boolean | undefined;
  agendas: AgendaOs[];
  // Ce qui est déjà lu : au-delà, le jour choisi se relit.
  jours: string[];
  evenements: EvenementVu[];
  taches: TacheVue[];
  maintenant: Date;
  onVider: () => void;
  onFermer: (saisie: Saisie) => void;
  // Rend la raison d'un refus.
  onEnregistrer: (saisie: Saisie, portee: Portee) => Promise<string | null>;
};

export function Formulaire(p: Props) {
  const { slug, depart, modifie, agendas } = p;
  const [s, setS] = useState(depart);
  const [portee, setPortee] = useState<Portee>('une');
  const [erreur, setErreur] = useState<string | null>(null);
  const [enCours, setEnCours] = useState(false);
  const poser = (plus: Partial<Saisie>) => setS((avant) => ({ ...avant, ...plus }));
  const creneau = s.genre === 'creneau';

  const possibles = agendasPossibles(agendas);
  const choisi = agendas.find((a) => a.id === s.agendaId) ?? (modifie ? undefined : possibles[0]);
  const autre = estAutrui(choisi) ? choisi : undefined;

  /* ---------- La journée choisie ---------- */
  const connue = p.jours.includes(s.jour);
  const { lu, echec } = useRelu(
    s.jour,
    () => fetchPeriode(slug, s.jour, s.jour),
    !connue && s.jour !== '',
  );
  const evenements = connue ? p.evenements : lu?.evenements;
  const occupees = useMemo(
    () =>
      evenements ? occupations(s.jour, evenements, agendas, autre ? [] : p.taches, autre) : null,
    [evenements, agendas, p.taches, s.jour, autre],
  );
  const gene = occupees && !s.journee ? chevauche(occupees, s.de, s.de + s.duree, modifie?.id) : [];
  const instant = p.maintenant.toISOString();
  const passe = !s.journee && s.jour !== '' && instantDe(s.jour, s.de) < instant;
  const libres =
    occupees && !s.journee
      ? creneauxLibres(occupees, s.duree, {
          n: 4,
          sauf: modifie?.id ?? null,
          depuis: s.jour === jourParis(instant) ? minutesDe(instant) : 0,
        })
          .filter((de) => de !== s.de)
          .slice(0, 3)
      : [];
  // L'OS ne sait rien d'un agenda qu'il n'affiche pas.
  const cache = autre
    ? !autre.affiche
    : agendas.some((a) => a.sorte === 'moi' && a.suivi && !a.affiche);

  const dispo = () => {
    if (s.journee || s.jour === '') return null;
    if (!occupees) return echec ? 'La journée n’a pas pu être relue.' : 'Lecture de la journée…';
    const quand = `${jourDit(s.jour)} à ${heureDite(s.de)}`;
    if (gene.length > 0) {
      const [x] = gene;
      const suite =
        gene.length > 1 ? `, et ${gene.length - 1} autre${gene.length > 2 ? 's' : ''}` : '';
      const quoi = `${x!.nom}, ${heureDite(x!.de)} – ${heureDite(x!.a)}${suite}`;
      return autre ? `${autre.nom} est déjà pris : ${quoi}.` : `En même temps que ${quoi}.`;
    }
    if (autre)
      return cache
        ? `${autre.nom} n’est pas affiché : l’OS ne sait pas s’il est libre.`
        : `${autre.nom} est libre ${quand}.`;
    return `Vous êtes libre ${quand}${cache ? ', d’après les agendas affichés' : ''}.`;
  };
  const texteDispo = dispo();

  // Une répétition se change pour toute la série, jamais pour une seule date.
  const regleChangee = JSON.stringify(s.repetition) !== JSON.stringify(depart.repetition);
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
  const place = (de: number, a: number) => {
    const [x, y] = [Math.max(de, FRISE_DE), Math.min(a, FRISE_A)];
    if (y <= x) return { display: 'none' };
    const large = FRISE_A - FRISE_DE;
    return { left: `${((x - FRISE_DE) / large) * 100}%`, width: `${((y - x) / large) * 100}%` };
  };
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
            Votre saisie précédente est revenue.{' '}
            <button type="button" className="lien" onClick={p.onVider}>
              Repartir de zéro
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
              onChange={(e) => poser({ journee: e.target.checked })}
            />
            <span>Toute la journée</span>
          </label>
        </div>
        {!s.journee && (
          <div className="agenda-dispo">
            <div className="agenda-frise" aria-hidden="true">
              {occupees?.map(
                (o) => o.id !== modifie?.id && <i key={o.id} style={place(o.de, o.a)} />,
              )}
              <b
                className={gene.length > 0 ? 'gene' : undefined}
                style={place(s.de, s.de + s.duree)}
              />
              {[8, 10, 12, 14, 16, 18, 20].map((h) => (
                <span
                  key={h}
                  style={{ left: `${((h * 60 - FRISE_DE) / (FRISE_A - FRISE_DE)) * 100}%` }}
                >
                  {h}
                </span>
              ))}
            </div>
            <p role="status" className={gene.length > 0 ? 'gene' : undefined}>
              {texteDispo}
              {passe && ' Cette heure est passée.'}
            </p>
            {libres.length > 0 && (
              <p className="agenda-aussi">
                {gene.length > 0 ? 'Libre :' : 'Aussi libre :'}
                {libres.map((de) => (
                  <button key={de} type="button" className="btn" onClick={() => poser({ de })}>
                    {heureDite(de)}
                  </button>
                ))}
              </p>
            )}
          </div>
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
              {avec(RAPPELS, s.rappelMin).map((m) => (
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
            {modifie || !estCommencee(s) ? 'Annuler' : 'Fermer'}
          </button>
          <button type="submit" className="btn primary" disabled={enCours || s.jour === ''}>
            {enCours ? 'Enregistrement…' : 'Enregistrer'}
          </button>
        </footer>
      </form>
    </Modal>
  );
}
