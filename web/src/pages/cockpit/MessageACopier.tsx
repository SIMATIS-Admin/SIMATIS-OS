import { useState } from 'react';

// Un message prêt, à relire et à copier. L'OS ne l'envoie jamais.
export function MessageACopier({ nom, depart }: { nom: string; depart: string }) {
  const [texte, setTexte] = useState(depart);
  const [copie, setCopie] = useState(false);
  return (
    <div className="aj-copier">
      <textarea
        className="input"
        aria-label={nom}
        value={texte}
        rows={7}
        onChange={(e) => {
          setTexte(e.target.value);
          setCopie(false);
        }}
      />
      <div>
        <span>L’OS n’envoie rien : copiez ce message dans votre messagerie.</span>
        <button
          type="button"
          className="btn sm"
          onClick={() =>
            void navigator.clipboard.writeText(texte).then(
              () => setCopie(true),
              () => setCopie(false),
            )
          }
        >
          {copie ? 'Copié' : 'Copier'}
        </button>
      </div>
    </div>
  );
}
