export function insererDictee(valeur: string, debut: number, fin: number, dictee: string) {
  const texte = dictee.trim();
  const a = Math.max(0, Math.min(debut, valeur.length));
  const b = Math.max(a, Math.min(fin, valeur.length));
  if (!texte) return { valeur, curseur: a };
  const avant = valeur.slice(0, a);
  const apres = valeur.slice(b);
  const espaceAvant = avant && !/\s$/.test(avant) && !/^[,.;:!?)]/.test(texte) ? ' ' : '';
  const espaceApres = apres && !/^[\s,.;:!?)]/.test(apres) ? ' ' : '';
  const ajout = espaceAvant + texte;
  return { valeur: avant + ajout + espaceApres + apres, curseur: avant.length + ajout.length };
}
