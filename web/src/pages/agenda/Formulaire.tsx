import { useState, type FormEvent } from 'react';
import type { Portee } from '../../agenda.js';
import type { AgendaOs, TacheVue } from '../../api.js';
import { Icon } from '../../icons.js';
import { Destinataires } from '../messages/redaction/Destinataires.js';
import { valable } from '../messages/redaction/adresses.js';
import { Modal } from '../Overlay.js';
import {
  ChampAgenda,
  ChampDescription,
  ChampRappel,
  ChampsQuand,
  ChampsRepetition,
} from './Champs.js';
import { Disponibilite, type Journee } from './Disponibilite.js';
import { agendasPossibles, estCommencee, retouches, type Saisie } from './saisie.js';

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
        <ChampsQuand s={s} poser={poser} rappel={base.rappelMin} />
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
          {!modifie && (
            <ChampAgenda
              possibles={possibles}
              choisi={choisi}
              onChoisir={(agendaId) => poser({ agendaId })}
            />
          )}
          <ChampsRepetition s={s} poser={poser} />
          <ChampRappel s={s} poser={poser} />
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
        <ChampDescription s={s} poser={poser} />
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
