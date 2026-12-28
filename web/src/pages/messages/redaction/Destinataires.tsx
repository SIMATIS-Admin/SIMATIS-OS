import { useEffect, useId, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import { Icon } from '../../../icons.js';
import { chercherPersonnes, type Adresse, type PersonneMail } from '../../../messages.js';
import { nomDe } from '../textes.js';
import { lireSaisie, valable } from './adresses.js';

const PAUSE = 150;

type Props = {
  slug: string;
  // « À », « Cc », « Cci ».
  nom: string;
  gens: Adresse[];
  auto?: boolean;
  // À droite du champ.
  suite?: ReactNode;
  onChange: (gens: Adresse[]) => void;
};

// Des pastilles, comme dans Gmail : une adresse se choisit, se tape ou se colle, et se corrige d'un clic.
export function Destinataires({ slug, nom, gens, auto = false, suite, onChange }: Props) {
  const [texte, setTexte] = useState('');
  const [trouves, setTrouves] = useState<PersonneMail[]>([]);
  const [actif, setActif] = useState(0);
  const champ = useRef<HTMLInputElement>(null);
  const id = useId();
  const cherche = texte.trim();
  useEffect(() => {
    if (cherche.length < 2 || valable(cherche)) return setTrouves([]);
    let actuel = true;
    const minuteur = window.setTimeout(() => {
      chercherPersonnes(slug, cherche).then(
        (personnes) => {
          if (!actuel) return;
          setTrouves(personnes);
          setActif(0);
        },
        // Sans proposition, l'adresse se tape en entier.
        () => actuel && setTrouves([]),
      );
    }, PAUSE);
    return () => {
      actuel = false;
      window.clearTimeout(minuteur);
    };
  }, [slug, cherche]);

  const deja = new Set(gens.map((g) => g.adresse.toLowerCase()));
  const propositions = trouves.filter((p) => !deja.has(p.adresse.toLowerCase()));
  const ajouter = (nouveaux: Adresse[]) => {
    const connus = new Set(deja);
    const gardes = nouveaux.filter(({ adresse }) => {
      if (connus.has(adresse)) return false;
      connus.add(adresse);
      return true;
    });
    if (gardes.length > 0) onChange([...gens, ...gardes]);
    setTexte('');
    setTrouves([]);
  };
  const choisir = ({ nom: n, adresse }: PersonneMail) => {
    ajouter([{ nom: n, adresse }]);
    champ.current?.focus();
  };
  const retirer = (g: Adresse) => {
    onChange(gens.filter((x) => x !== g));
    champ.current?.focus();
  };

  const touche = (e: KeyboardEvent) => {
    const { key } = e;
    const choisie = propositions[actif];
    if (choisie && (key === 'ArrowDown' || key === 'ArrowUp')) {
      e.preventDefault();
      const pas = key === 'ArrowDown' ? 1 : -1;
      setActif((actif + pas + propositions.length) % propositions.length);
    } else if (choisie && key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      setTrouves([]);
    } else if (key === 'Enter' && (e.metaKey || e.ctrlKey)) {
      // L'adresse en cours part avec le reste.
      if (cherche) ajouter(lireSaisie(texte));
    } else if (choisie && (key === 'Enter' || key === 'Tab')) {
      e.preventDefault();
      choisir(choisie);
    } else if (cherche && (key === 'Enter' || key === ',' || key === ';')) {
      e.preventDefault();
      ajouter(lireSaisie(texte));
    } else if (key === ' ' && valable(cherche)) {
      e.preventDefault();
      ajouter(lireSaisie(texte));
    } else if (key === 'Enter') e.preventDefault();
    else if (key === 'Backspace' && texte === '' && gens.length > 0) {
      e.preventDefault();
      onChange(gens.slice(0, -1));
    }
  };

  return (
    <div className="mails-dest">
      <label htmlFor={`${id}-champ`}>{nom}</label>
      <div className="mails-dest-champ">
        {gens.map((g) => {
          const juste = valable(g.adresse);
          return (
            <span key={g.adresse} className={`mails-dest-un${juste ? '' : ' fausse'}`}>
              <button
                type="button"
                title={juste ? g.adresse : 'Adresse incomplète'}
                aria-label={`Corriger ${nomDe(g)}${juste ? '' : ', adresse incomplète'}`}
                onClick={() => {
                  retirer(g);
                  setTexte(g.adresse);
                }}
              >
                {!juste && <Icon name="alerte" />}
                {nomDe(g)}
              </button>
              <button type="button" aria-label={`Retirer ${nomDe(g)}`} onClick={() => retirer(g)}>
                <Icon name="x" />
              </button>
            </span>
          );
        })}
        <input
          ref={champ}
          id={`${id}-champ`}
          value={texte}
          autoFocus={auto}
          autoComplete="off"
          autoCapitalize="none"
          spellCheck={false}
          inputMode="email"
          role="combobox"
          aria-autocomplete="list"
          aria-expanded={propositions.length > 0}
          aria-controls={`${id}-liste`}
          aria-activedescendant={propositions[actif] ? `${id}-${actif}` : undefined}
          placeholder={gens.length === 0 ? 'Nom, entreprise ou adresse' : undefined}
          onChange={(e) => setTexte(e.target.value)}
          onKeyDown={touche}
          onPaste={(e) => {
            const lus = lireSaisie(e.clipboardData.getData('text/plain'));
            if (texte || !lus.some((l) => valable(l.adresse))) return;
            e.preventDefault();
            ajouter(lus);
          }}
          onBlur={() => {
            if (cherche) ajouter(lireSaisie(texte));
          }}
        />
        <ul id={`${id}-liste`} role="listbox" aria-label="Propositions" hidden={!propositions[0]}>
          {propositions.map((p, i) => (
            <li
              key={p.adresse}
              id={`${id}-${i}`}
              role="option"
              aria-selected={i === actif}
              // Garde le clavier dans le champ.
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => choisir(p)}
            >
              <b>{nomDe(p)}</b>
              <small>{[p.nom && p.adresse, p.entreprise].filter(Boolean).join(' · ')}</small>
            </li>
          ))}
        </ul>
      </div>
      {suite}
    </div>
  );
}
