import { Icon } from '../../icons.js';
import { Choix, Menu } from '../messages/Menu.js';
import { titrePeriode, type Vue } from './temps.js';

export const VUES: { vue: Vue; nom: string; touche: string }[] = [
  { vue: 'jour', nom: 'Jour', touche: 'D' },
  { vue: 'semaine', nom: 'Semaine', touche: 'W' },
  { vue: 'mois', nom: 'Mois', touche: 'M' },
];
const PAS: Record<Vue, [string, string]> = {
  jour: ['Jour précédent', 'Jour suivant'],
  semaine: ['Semaine précédente', 'Semaine suivante'],
  mois: ['Mois précédent', 'Mois suivant'],
};

type Props = {
  vue: Vue;
  jour: string;
  aujourdhui: string;
  // Sur un téléphone, une semaine ne se lit pas.
  etroit: boolean;
  colonneOuverte: boolean;
  aPlacer: number;
  tachesOuvertes: boolean;
  onVue: (vue: Vue) => void;
  onAvancer: (n: number) => void;
  onAujourdhui: () => void;
  onColonne: () => void;
  onTaches: () => void;
  onCreer: () => void;
};

export function Barre(p: Props) {
  const [avant, apres] = PAS[p.vue];
  const vues = p.etroit ? VUES.filter((v) => v.vue !== 'semaine') : VUES;
  // Au téléphone il passe sous les flèches : le clavier suit l'ordre de l'écran.
  const versAujourdhui = (
    <button
      type="button"
      className="btn agenda-ajd"
      title="Aujourd’hui (T)"
      onClick={p.onAujourdhui}
    >
      Aujourd’hui
    </button>
  );
  return (
    <div className="mails-outils agenda-barre">
      <button
        type="button"
        className="mails-bouton agenda-vers-colonne"
        aria-label="Agendas"
        title="Agendas"
        aria-expanded={p.colonneOuverte}
        aria-controls="agenda-colonne"
        onClick={p.onColonne}
      >
        <Icon name="cal" />
      </button>
      {!p.etroit && versAujourdhui}
      <span className="agenda-pas">
        <button
          type="button"
          className="mails-bouton"
          aria-label={avant}
          title={`${avant} (K)`}
          onClick={() => p.onAvancer(-1)}
        >
          <Icon name="left" />
        </button>
        <button
          type="button"
          className="mails-bouton"
          aria-label={apres}
          title={`${apres} (J)`}
          onClick={() => p.onAvancer(1)}
        >
          <Icon name="right" />
        </button>
      </span>
      {p.etroit && versAujourdhui}
      <h2 aria-live="polite">{titrePeriode(p.vue, p.jour, p.aujourdhui)}</h2>
      <span className="mails-pousse" />
      <Menu
        nom={`Affichage : ${VUES.find((v) => v.vue === p.vue)!.nom}`}
        droite
        classe="btn agenda-vue"
        contenu={
          <>
            {VUES.find((v) => v.vue === p.vue)!.nom}
            <Icon name="down" />
          </>
        }
      >
        {(fermer) =>
          vues.map((v) => (
            <Choix
              key={v.vue}
              coche={v.vue === p.vue}
              aide={p.etroit ? undefined : `Touche ${v.touche}`}
              onClick={() => {
                fermer();
                p.onVue(v.vue);
              }}
            >
              {v.nom}
            </Choix>
          ))
        }
      </Menu>
      <button
        type="button"
        className="btn agenda-vers-taches"
        aria-expanded={p.tachesOuvertes}
        aria-controls="agenda-taches"
        onClick={p.onTaches}
      >
        <Icon name="check" />
        <span className="agenda-large">Tâches à placer</span>
        {p.aPlacer > 0 && <span className="agenda-nombre">{p.aPlacer}</span>}
      </button>
      <button
        type="button"
        className="mails-bouton agenda-plus"
        aria-label="Nouveau rendez-vous"
        onClick={p.onCreer}
      >
        <Icon name="plus" />
      </button>
    </div>
  );
}
