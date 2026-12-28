import type { BilanRoutines, CaseRoutine } from '../../api.js';
import { Icon } from '../../icons.js';
import { heureLisible } from '../cockpit/outils.js';

const COLONNES: [CaseRoutine['cle'], string][] = [
  ['inbox', 'Messages lus'],
  ['tri', 'Inbox triée'],
  ['quotidienne', 'Relances rédigées'],
  ['nettoyage', 'Tâches repérées'],
];

const PICTO: Partial<Record<CaseRoutine['etat'], string>> = {
  fait: 'check',
  echec: 'info',
  connexion: 'info',
  cours: 'clock',
  attente: 'clock',
};

function texte({ etat, heure, detail }: CaseRoutine): string {
  switch (etat) {
    case 'fait':
      return heure ? `Fait à ${heureLisible(heure)}` : 'Fait';
    case 'rien':
      return 'Rien à faire';
    case 'connexion':
      return 'Connexion à brancher';
    case 'cours':
      return 'En cours';
    case 'attente':
      return detail ?? 'En attente';
    case 'prevu':
      return heure ? `Prévu à ${heureLisible(heure)}` : 'Prévu ensuite';
    case 'echec':
      return 'Échec';
    case 'repos':
      return detail ?? 'Pas aujourd’hui';
    case 'pause':
      return 'En pause';
    case 'demande':
      return 'À la demande';
  }
}

// Où en est la préparation du jour, espace par espace. Les raisons des échecs suivent le tableau :
// elles sont trop longues pour une case, et concernent aussi les autres routines.
export function Matin({ bilan }: { bilan: BilanRoutines }) {
  return (
    <section className="panel rt-matin">
      <div className="panel-h">
        <h2 id="rt-matin">Ce matin</h2>
      </div>
      <table className="tbl" aria-labelledby="rt-matin">
        <thead>
          <tr>
            <th scope="col">Espace</th>
            {COLONNES.map(([cle, nom]) => (
              <th key={cle} scope="col">
                {nom}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {bilan.espaces.map((e) => (
            <tr key={e.slug}>
              <th scope="row">{e.nom}</th>
              {COLONNES.map(([cle, nom]) => {
                const c = e.cases.find((x) => x.cle === cle);
                const picto = c && PICTO[c.etat];
                return (
                  <td key={cle} data-colonne={nom}>
                    {c && (
                      <span className={`rt-case ${c.etat}`}>
                        {picto && <Icon name={picto} />}
                        <span>{texte(c)}</span>
                      </span>
                    )}
                  </td>
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>
      {bilan.echecs.length > 0 && (
        <ul className="rt-echecs">
          {bilan.echecs.map((x) => (
            <li key={`${x.slug} ${x.routine}`}>
              <b>
                {x.routine}, {x.espace}
              </b>
              <span>{x.detail ?? 'Raison inconnue.'}</span>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
