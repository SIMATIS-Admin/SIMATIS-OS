import { useEffect, useRef, useState } from 'react';
import { ApiError } from '../../api.js';
import { creerFiltre, fetchFiltresProposes, type FiltrePropose } from '../../messages.js';
import { phraseFiltre } from './Filtres.js';
import { nombre, pluriel } from './textes.js';

// Les filtres qui rangeraient les prochains mails là où sont déjà les anciens.
export function FiltresProposes({
  slug,
  attendus,
  onCree,
}: {
  slug: string;
  // On est venu pour eux : la fenêtre s'ouvre là, même s'il n'y en a pas.
  attendus: boolean;
  onCree: () => void;
}) {
  const [proposes, setProposes] = useState<FiltrePropose[]>([]);
  const [aucun, setAucun] = useState(false);
  const titre = useRef<HTMLElement>(null);
  const [refuses, setRefuses] = useState<Set<string>>(new Set());
  const [enCours, setEnCours] = useState(false);
  const [crees, setCrees] = useState(0);
  const [erreur, setErreur] = useState('');
  useEffect(() => {
    let actuel = true;
    // En panne, rien n'est proposé : la fenêtre sert sans cela.
    fetchFiltresProposes(slug).then(
      (f) => {
        if (!actuel) return;
        setProposes(f);
        setAucun(f.length === 0);
      },
      () => undefined,
    );
    return () => {
      actuel = false;
    };
  }, [slug]);

  const la = proposes.length > 0 || aucun;
  useEffect(() => {
    if (!attendus || !la) return;
    const attente = window.setTimeout(() => {
      titre.current?.scrollIntoView({ block: 'start' });
      titre.current?.focus({ preventScroll: true });
    });
    return () => window.clearTimeout(attente);
  }, [attendus, la]);

  const choisis = proposes.filter((f) => !refuses.has(f.de));
  const creer = async () => {
    setEnCours(true);
    setErreur('');
    setCrees(0);
    const faits = new Set<string>();
    for (const { de, libelle, horsBoite } of choisis)
      try {
        await creerFiltre(slug, {
          de,
          objet: null,
          libelleId: libelle.id,
          horsBoite,
          dejaRecus: false,
        });
        faits.add(de);
      } catch (e) {
        setErreur(
          e instanceof ApiError
            ? e.message
            : 'Le reste n’a pas été créé. Réessayez dans un instant.',
        );
        break;
      }
    setProposes((tous) => tous.filter((f) => !faits.has(f.de)));
    setCrees(faits.size);
    setEnCours(false);
    if (faits.size > 0) onCree();
  };

  return (
    <>
      <p role="status" className={crees > 0 ? 'libelles-aide' : 'sr-only'}>
        {crees > 0 && `${pluriel(crees, 'filtre créé', 'filtres créés')}.`}
      </p>
      {attendus && aucun && (
        <p
          className="libelles-aide"
          tabIndex={-1}
          ref={(e) => {
            titre.current = e;
          }}
        >
          Aucun filtre à proposer pour l’instant. L’OS en propose quand les mails d’un expéditeur
          vont toujours dans le même libellé.
        </p>
      )}
      {proposes.length > 0 && (
        <fieldset className="libelles-proposes">
          <legend
            tabIndex={-1}
            ref={(e) => {
              titre.current = e;
            }}
          >
            Proposés d’après vos libellés
          </legend>
          {proposes.map((f) => (
            <label key={f.de} className="libelles-case">
              <input
                type="checkbox"
                checked={!refuses.has(f.de)}
                onChange={(e) => {
                  const suite = new Set(refuses);
                  if (e.target.checked) suite.delete(f.de);
                  else suite.add(f.de);
                  setRefuses(suite);
                }}
              />
              <span>
                {phraseFiltre({ ...f, objet: null })}{' '}
                <small>{pluriel(f.mails, 'mail reçu', 'mails reçus')}</small>
              </span>
            </label>
          ))}
          {erreur && (
            <p role="alert" className="signatures-erreur">
              {erreur}
            </p>
          )}
          <button
            type="button"
            className="btn"
            disabled={enCours || choisis.length === 0}
            onClick={() => void creer()}
          >
            {enCours
              ? 'Création…'
              : choisis.length === 0
                ? 'Créer les filtres cochés'
                : choisis.length === 1
                  ? 'Créer le filtre'
                  : `Créer les ${nombre(choisis.length)} filtres`}
          </button>
        </fieldset>
      )}
    </>
  );
}
