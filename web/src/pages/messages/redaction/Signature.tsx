import { urlImageSignature, type SignatureProspection } from '../../../api.js';
import { Choix, Menu } from '../Menu.js';

// La signature qui partira avec le mail, et de quoi en prendre une autre.
export function Signature({
  slug,
  signatures,
  choisie,
  onChoisir,
}: {
  slug: string;
  signatures: SignatureProspection[];
  choisie: string | null;
  onChoisir: (id: string | null) => void;
}) {
  const signature = signatures.find((s) => s.id === choisie);
  return (
    <div className="mails-signature">
      {signature && (
        <img
          src={urlImageSignature(slug, signature.id)}
          alt={signature.alt || `Signature ${signature.nom}`}
          width={signature.largeur}
        />
      )}
      {signatures.length > 0 && (
        <Menu
          nom="Changer de signature"
          icone="signature"
          mot={signature ? 'Changer' : 'Sans signature'}
          classe="mails-lien"
        >
          {(fermer) => {
            const choisir = (id: string | null) => () => {
              onChoisir(id);
              fermer();
            };
            return (
              <>
                {signatures.map((s) => (
                  <Choix key={s.id} coche={s.id === choisie} onClick={choisir(s.id)}>
                    {s.nom}
                  </Choix>
                ))}
                <Choix coche={choisie === null} onClick={choisir(null)}>
                  Sans signature
                </Choix>
              </>
            );
          }}
        </Menu>
      )}
    </div>
  );
}
