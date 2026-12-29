// Le message d'une erreur de base cite les valeurs écrites, donc du contenu de mail : on n'en garde
// que le type et le code.
export function technique(erreur: unknown): string {
  const e = erreur as { name?: string; code?: unknown; cause?: { code?: unknown } } | null;
  const code = e?.code ?? e?.cause?.code;
  return `${e?.name ?? 'Erreur'}${typeof code === 'string' ? ` ${code}` : ''}`;
}
