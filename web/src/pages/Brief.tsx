import { useEffect, useState } from 'react';
import { fetchBrief, type Brief as BriefData, type Compte } from '../api.js';
import { Icon } from '../icons.js';
import { Tip } from './widgets.js';

const jourCourt = (jour: string) =>
  new Date(`${jour}T12:00:00`).toLocaleDateString('fr-FR', {
    weekday: 'long',
    day: 'numeric',
    month: 'short',
  });
const pluriel = (n: number, mot: string) => `${mot}${n > 1 ? 's' : ''}`;

function Periode({
  titre,
  sous,
  c,
  rdv,
}: {
  titre: string;
  sous: string;
  c: Compte;
  rdv: number | null;
}) {
  return (
    <div className="activ-row">
      <div>
        <b>{titre}</b>
        <div className="small muted">{sous}</div>
      </div>
      <div className="activ-n num">
        {c.total}
        <small>tâches</small>
      </div>
      <div className="activ-d">
        <span>
          <Icon name="send" />
          <b className="num">{c.email}</b> {pluriel(c.email, 'email')}
        </span>
        <span>
          <Icon name="phone" />
          <b className="num">{c.appel}</b> {pluriel(c.appel, 'appel')}
        </span>
        <span className="muted">
          <b className="num">{c.autre}</b> {pluriel(c.autre, 'action')}
        </span>
        {rdv !== null && (
          <span>
            <Icon name="cal" />
            <b className="num">{rdv}</b> {pluriel(rdv, 'RDV tenu')}
          </span>
        )}
      </div>
    </div>
  );
}

// L'activité récente (tâches faites par canal, rendez-vous tenus), sous « Plus » dans le cockpit.
export function ActiviteRecente({ slug }: { slug: string }) {
  const [data, setData] = useState<BriefData | null>(null);
  const [erreur, setErreur] = useState(false);
  useEffect(() => {
    let actif = true;
    fetchBrief(slug).then(
      (d) => actif && setData(d),
      () => actif && setErreur(true),
    );
    return () => {
      actif = false;
    };
  }, [slug]);

  if (!data)
    return (
      <p className="muted" role="status">
        {erreur ? 'Activité momentanément indisponible.' : 'Chargement de l’activité…'}
      </p>
    );
  const veille = data.realisees.veille;
  return (
    <div className="brief-historique">
      <div className="panel-h">
        <h3>
          Activité{' '}
          <Tip text="Tâches marquées faites, par canal, et rendez-vous tenus : terminés, avec au moins un invité, hors événements sur la journée entière. Jours comptés à l'heure de Paris." />
        </h3>
        {data.realisees.aujourdhui.total > 0 && (
          <span className="small muted">
            Aujourd'hui : <b className="num">{data.realisees.aujourdhui.total}</b>
          </span>
        )}
      </div>
      <div className="panel-b activ">
        <Periode
          titre="Dernier jour ouvré"
          sous={jourCourt(veille.jour)}
          c={veille}
          rdv={data.rdvTenus?.veille ?? null}
        />
        <Periode
          titre="7 derniers jours"
          sous="avec aujourd'hui"
          c={data.realisees.semaine}
          rdv={data.rdvTenus?.semaine ?? null}
        />
        <Periode
          titre="30 derniers jours"
          sous="avec aujourd'hui"
          c={data.realisees.mois}
          rdv={data.rdvTenus?.mois ?? null}
        />
      </div>
    </div>
  );
}
