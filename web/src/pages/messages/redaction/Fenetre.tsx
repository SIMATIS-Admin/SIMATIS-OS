import { Icon } from '../../../icons.js';
import type { RedactionMail } from '../../../messages.js';
import { Ecrit } from './Ecrit.js';
import { Redaction } from './Redaction.js';
import { seModifie, type Envois } from './useEnvois.js';

// Un nouveau mail par-dessus la liste, comme dans Gmail : on peut lire un autre mail pendant ce temps.
export function Fenetre({
  slug,
  moi,
  r,
  envoisReels,
  envois,
}: {
  slug: string;
  moi: string;
  r: RedactionMail;
  envoisReels: boolean;
  envois: Envois;
}) {
  const { taille, setTaille } = envois;
  const titre = r.mode === 'nouveau' ? 'Nouveau mail' : 'Votre mail';
  const bouton = (nom: string, icone: string, faire: () => void) => (
    <button type="button" aria-label={nom} title={nom} onClick={faire}>
      <Icon name={icone} />
    </button>
  );
  const entete = (fermer: () => void) => (
    <header>
      <h2>{titre}</h2>
      {taille === 'reduite'
        ? bouton('Rouvrir la fenêtre', 'monter', () => setTaille('normale'))
        : bouton('Réduire', 'reduire', () => setTaille('reduite'))}
      {bouton(taille === 'grande' ? 'Taille normale' : 'Agrandir', 'agrandir', () =>
        setTaille(taille === 'grande' ? 'normale' : 'grande'),
      )}
      {bouton('Garder et fermer', 'x', fermer)}
    </header>
  );
  return (
    <section className={`mails-fenetre ${taille}`} aria-label={titre}>
      {seModifie(r) ? (
        <Redaction
          slug={slug}
          depart={r}
          forme="fenetre"
          moi={moi}
          envoisReels={envoisReels}
          signatures={envois.signatures}
          entete={entete}
          onPartie={envois.partie}
          onJeter={envois.jeter}
          onFermer={envois.fermerFenetre}
        />
      ) : (
        <>
          {entete(() => envois.fermerFenetre(r))}
          <Ecrit
            slug={slug}
            r={r}
            onModifier={(x) => void envois.annuler(x)}
            onChange={(x) => (seModifie(x) ? envois.reprendre(x) : envois.fermerFenetre(x))}
          />
        </>
      )}
    </section>
  );
}
