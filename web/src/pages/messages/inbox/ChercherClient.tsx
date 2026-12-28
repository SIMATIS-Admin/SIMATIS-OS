import { useEffect, useId, useState } from 'react';
import { fetchContacts, fetchEntreprises, type SujetVue } from '../../../api.js';
import { Icon } from '../../../icons.js';

// Un contact, ou une entreprise quand la personne n'est pas connue.
export type ChoixClient = { genre: 'contact' | 'entreprise'; id: string; nom: string } | null;
export const clientDe = (s: SujetVue): ChoixClient =>
  s.contact
    ? { genre: 'contact', ...s.contact }
    : s.entreprise
      ? { genre: 'entreprise', ...s.entreprise }
      : null;

const MAX = 6;
type Trouve = NonNullable<ChoixClient> & { sous: string | null };

export function ChercherClient({
  slug,
  nom,
  choix,
  onChoix,
}: {
  slug: string;
  nom: string;
  choix: ChoixClient;
  onChoix: (c: ChoixClient) => void;
}) {
  const [q, setQ] = useState('');
  const [trouves, setTrouves] = useState<Trouve[] | null>(null);
  const id = useId();
  const cherche = q.trim();
  useEffect(() => {
    if (cherche.length < 2) return setTrouves(null);
    let actuel = true;
    const minuteur = window.setTimeout(() => {
      Promise.all([fetchContacts(slug, cherche), fetchEntreprises(slug, cherche)]).then(
        ([contacts, entreprises]) =>
          actuel &&
          setTrouves([
            ...contacts
              .slice(0, MAX)
              .map((c): Trouve => ({ genre: 'contact', id: c.id, nom: c.nom, sous: c.entreprise })),
            ...entreprises.slice(0, MAX).map((e): Trouve => ({
              genre: 'entreprise',
              id: e.id,
              nom: e.nom,
              sous: 'Entreprise',
            })),
          ]),
        () => actuel && setTrouves([]),
      );
    }, 200);
    return () => {
      actuel = false;
      window.clearTimeout(minuteur);
    };
  }, [slug, cherche]);

  return (
    <div className="inbox-champ">
      <label htmlFor={id}>{nom}</label>
      {choix ? (
        <p className="inbox-choisi">
          <b>{choix.nom}</b>
          <button
            id={id}
            type="button"
            className="mails-bouton"
            aria-label={`Retirer ${choix.nom}`}
            title="Retirer"
            onClick={() => onChoix(null)}
          >
            <Icon name="x" />
          </button>
        </p>
      ) : (
        <>
          <input
            id={id}
            className="input"
            type="search"
            autoComplete="off"
            placeholder="Nom ou entreprise"
            value={q}
            onChange={(e) => setQ(e.target.value)}
          />
          <ul className="mails-choix" aria-live="polite">
            {trouves?.map((t) => (
              <li key={`${t.genre}${t.id}`}>
                <button
                  type="button"
                  onClick={() => {
                    setQ('');
                    onChoix({ genre: t.genre, id: t.id, nom: t.nom });
                  }}
                >
                  <b>{t.nom}</b> {t.sous && <small>{t.sous}</small>}
                </button>
              </li>
            ))}
            {trouves?.length === 0 && <li>Aucune fiche ne correspond.</li>}
          </ul>
        </>
      )}
    </div>
  );
}
