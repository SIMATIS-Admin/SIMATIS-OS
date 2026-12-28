import { useRef, useState } from 'react';
import { ApiError } from '../../../api.js';
import { Icon } from '../../../icons.js';
import { joindrePiece, retirerPiece, type RedactionMail } from '../../../messages.js';
import { taille } from '../textes.js';
import { estAilleurs, type Gardien } from './gardien.js';

// Même limite que le serveur : au-delà, les messageries refusent le mail.
const MAX = 20 * 1024 * 1024;
const TROP_LOURD = 'Les pièces jointes dépassent 20 Mo. Envoyez plutôt un lien.';

type Ajout = { cle: number; nom: string; taille: number };

export function usePieces(
  slug: string,
  r: RedactionMail,
  poser: (plus: Partial<RedactionMail>) => void,
  gardien: Gardien,
) {
  const [ajouts, setAjouts] = useState<Ajout[]>([]);
  const [erreur, setErreur] = useState('');
  const file = useRef(Promise.resolve());
  const compteur = useRef(0);
  const total = [...r.pieces, ...ajouts].reduce((somme, p) => somme + p.taille, 0);

  const noter = (e: unknown, sinon: string) => {
    if (estAilleurs(e)) gardien.dire('ailleurs');
    else setErreur(e instanceof ApiError ? e.message : sinon);
  };
  const recevoir = ({ pieces, modifieLe }: RedactionMail) => {
    poser({ pieces });
    gardien.voir(modifieLe);
  };
  const joindre = (fichiers: File[]) => {
    setErreur('');
    let somme = total;
    for (const f of fichiers) {
      somme += f.size;
      if (somme > MAX) return setErreur(TROP_LOURD);
      const ajout = { cle: ++compteur.current, nom: f.name, taille: f.size };
      setAjouts((a) => [...a, ajout]);
      // L'un après l'autre : chaque réponse porte la liste entière.
      file.current = file.current
        .then(async () => recevoir(await joindrePiece(slug, r.id, f, gardien.vu)))
        .catch((e: unknown) => noter(e, `« ${f.name} » n’a pas pu être joint. Réessayez.`))
        .finally(() => setAjouts((a) => a.filter((x) => x.cle !== ajout.cle)));
    }
  };
  const retirer = (id: string) => {
    setErreur('');
    file.current = file.current
      .then(async () => recevoir(await retirerPiece(slug, r.id, id, gardien.vu)))
      .catch((e: unknown) => noter(e, 'La pièce n’a pas été retirée. Réessayez.'));
  };
  return { ajouts, erreur, joindre, retirer };
}

export function Pieces({
  pieces,
  ajouts,
  erreur,
  retirer,
}: Pick<ReturnType<typeof usePieces>, 'ajouts' | 'erreur' | 'retirer'> & {
  pieces: RedactionMail['pieces'];
}) {
  return (
    <>
      {pieces.length + ajouts.length > 0 && (
        <ul className="mails-pieces" aria-label="Pièces jointes">
          {pieces.map((p) => (
            <li key={p.id} className="mails-piece">
              <Icon name="file" />
              <span title={p.nom}>{p.nom}</span> <small>{taille(p.taille)}</small>
              <button type="button" aria-label={`Retirer ${p.nom}`} onClick={() => retirer(p.id)}>
                <Icon name="x" />
              </button>
            </li>
          ))}
          {ajouts.map((a) => (
            <li key={a.cle} className="mails-piece" aria-busy="true">
              <Icon name="refresh" />
              <span>{a.nom}</span> <small>Ajout…</small>
            </li>
          ))}
        </ul>
      )}
      {erreur && (
        <p role="alert" className="mails-erreur">
          {erreur}
        </p>
      )}
    </>
  );
}
