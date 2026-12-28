import type { Adresse } from './types.js';

function decoderMot(jeu: string, codage: string, contenu: string): string {
  const octets =
    codage.toLowerCase() === 'b'
      ? Buffer.from(contenu, 'base64')
      : Buffer.from(
          contenu
            .replace(/_/g, ' ')
            .replace(/=([0-9a-f]{2})/gi, (_, hex: string) =>
              String.fromCharCode(parseInt(hex, 16)),
            ),
          'latin1',
        );
  try {
    return new TextDecoder(jeu.split('*')[0]).decode(octets);
  } catch {
    return octets.toString('utf8');
  }
}

// « =?UTF-8?B?…?= » (RFC 2047). L'espace entre deux mots codés ne compte pas.
export const decoderEnTete = (valeur: string): string =>
  valeur
    .replace(/(=\?[^?\s]+\?[bq]\?[^?]*\?=)\s+(?==\?[^?\s]+\?[bq]\?)/gi, '$1')
    .replace(/=\?([^?\s]+)\?([bq])\?([^?]*)\?=/gi, (_, jeu: string, codage: string, c: string) =>
      decoderMot(jeu, codage, c),
    );

// « "Client, Paul" <paul@client.example>, lea@client.example » : la virgule d'un nom ne sépare pas.
// Les bornes évitent qu'un en-tête fabriqué exprès ne fasse chercher sans fin.
export function lireAdresses(valeur: string | null): Adresse[] {
  const morceaux = valeur?.match(/(?:"(?:\\.|[^"\\]){0,500}"|<[^<>]{0,500}>|[^,;"<]|["<])+/g) ?? [];
  return morceaux.flatMap((morceau) => {
    const brut = morceau.trim().slice(0, 1500);
    const ouvre = brut.lastIndexOf('<');
    const ferme = brut.indexOf('>', ouvre);
    const entre = ouvre >= 0 && ferme > ouvre;
    const adresse = /[^\s<>,;:"']+@[^\s<>,;:"']+/.exec(
      entre ? brut.slice(ouvre + 1, ferme) : brut,
    )?.[0];
    if (!adresse) return [];
    const nom = decoderEnTete(
      (entre ? brut.slice(0, ouvre) : '')
        .trim()
        .replace(/^"([\s\S]*)"$/, '$1')
        .replace(/\\(.)/g, '$1'),
    ).trim();
    return [{ nom: nom && nom !== adresse ? nom : null, adresse: adresse.toLowerCase() }];
  });
}
