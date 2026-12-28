import { decoder } from './mime.js';

// Un mail entier, tel que reçu, découpé juste assez pour en tirer une pièce. Ses parties portent les
// numéros d'IMAP : la deuxième partie de la première s'appelle 1.2.

type Morceau = { enTetes: string[]; corps: string };

function lireMorceau(texte: string): Morceau {
  // Sans en-tête, une partie commence par la ligne vide.
  const vide = /^\r?\n/.exec(texte);
  const fin = vide ?? /\r?\n\r?\n/.exec(texte);
  if (!fin) return { enTetes: deplier(texte), corps: '' };
  return {
    enTetes: deplier(texte.slice(0, fin.index)),
    corps: texte.slice(fin.index + fin[0].length),
  };
}
const deplier = (enTetes: string) => enTetes.replace(/\r?\n[ \t]+/g, ' ').split(/\r?\n/);

const valeur = ({ enTetes }: Morceau, nom: string): string =>
  enTetes
    .find((l) => l.toLowerCase().startsWith(`${nom}:`))
    ?.slice(nom.length + 1)
    .trim() ?? '';

// null : ce morceau n'en contient pas d'autres.
function partiesDe(m: Morceau): string[] | null {
  const type = valeur(m, 'content-type');
  if (!/^multipart\//i.test(type)) return null;
  const limite = /boundary\s*=\s*(?:"([^"]+)"|([^\s;]+))/i.exec(type);
  const mot = limite?.[1] ?? limite?.[2];
  if (!mot) return [];
  const lignes = new RegExp(
    `(?:^|\\r?\\n)--${mot.replace(/[\\^$.*+?()[\]{}|/-]/g, '\\$&')}(--)?[ \\t]*(?:\\r?\\n|$)`,
    'g',
  );
  const parties: string[] = [];
  let debut: number | null = null;
  for (;;) {
    const t = lignes.exec(m.corps);
    if (debut !== null) parties.push(m.corps.slice(debut, t?.index));
    if (!t || t[1]) return parties;
    debut = t.index + t[0].length;
    // Une partie vide : sa fin de ligne sert aussi au séparateur suivant.
    if (t[0].endsWith('\n')) lignes.lastIndex = debut - (t[0].endsWith('\r\n') ? 2 : 1);
  }
}

function trouver(mail: Morceau, cle: string): Morceau | null {
  const numeros = cle.split('.').map(Number);
  if (numeros.some((n) => !Number.isInteger(n) || n < 1)) return null;
  let ici = mail;
  for (const [rang, n] of numeros.entries()) {
    const parties = partiesDe(ici);
    // Un mail d'une seule partie est sa propre partie 1.
    if (!parties) return rang === 0 && n === 1 && numeros.length === 1 ? ici : null;
    const suivante = parties[n - 1];
    if (suivante === undefined) return null;
    ici = lireMorceau(suivante);
  }
  return ici;
}

// Une pièce qui n'y est pas manque dans la réponse.
export function piecesDeLOriginal(brut: Buffer, cles: string[]): Map<string, Buffer> {
  const mail = lireMorceau(brut.toString('latin1'));
  return new Map(
    cles.flatMap((cle): [string, Buffer][] => {
      const m = trouver(mail, cle);
      return m
        ? [
            [
              cle,
              decoder(
                Buffer.from(m.corps, 'latin1'),
                valeur(m, 'content-transfer-encoding').split(/[\s;]/)[0],
              ),
            ],
          ]
        : [];
    }),
  );
}

// Gmail compte à partir de zéro, et ne numérote pas un mail d'une seule partie.
export const cleImap = (cleGmail: string): string =>
  cleGmail === ''
    ? '1'
    : cleGmail
        .split('.')
        .map((n) => Number(n) + 1)
        .join('.');
