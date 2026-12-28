import { useEffect, useState } from 'react';
import { fetchOptions, saveOptions, type Options } from '../api.js';
import claudeMark from '../assets/claude-mark.svg';

type Cle = 'claudeEngage';

const IA: { cle: Cle; nom: string; marque: string; classe: 'claude' }[] = [
  { cle: 'claudeEngage', nom: 'Claude', marque: claudeMark, classe: 'claude' },
];

// L'IA s'engage ou se met de côté (coupe la consommation quand le pilote est absent).
export function EngagementIA() {
  const [engage, setEngage] = useState<Record<Cle, boolean>>({
    claudeEngage: true,
  });
  useEffect(() => {
    void fetchOptions().then(
      (o: Options | undefined) =>
        o &&
        setEngage({
          claudeEngage: o.claudeEngage !== false,
        }),
      () => undefined,
    );
  }, []);
  // Le changement s'affiche tout de suite ; il revient en arrière si l'OS ne l'a pas enregistré.
  const basculer = (cle: Cle) => {
    const avant = engage[cle];
    setEngage((e) => ({ ...e, [cle]: !avant }));
    void saveOptions({ [cle]: !avant }).catch(() => setEngage((e) => ({ ...e, [cle]: avant })));
  };
  return (
    <div className="commutateur-moteur" role="group" aria-label="IA engagées">
      {IA.map((ia) => (
        <button
          key={ia.cle}
          type="button"
          aria-pressed={engage[ia.cle]}
          aria-label={ia.nom}
          title={`${ia.nom} ${engage[ia.cle] ? 'engagé' : 'non engagé'} : cliquer pour ${engage[ia.cle] ? 'le mettre de côté' : "l'engager"}`}
          className={`commutateur-moteur-option ${ia.classe} ${engage[ia.cle] ? 'actif' : ''}`}
          onClick={() => basculer(ia.cle)}
        >
          <span className="limite-ia-marque" aria-hidden="true">
            <img src={ia.marque} alt="" />
          </span>
        </button>
      ))}
    </div>
  );
}
