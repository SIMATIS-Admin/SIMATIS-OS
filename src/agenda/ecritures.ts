// Un relevé commencé avant un geste de Marc ne le connaît pas : rangé, il le déferait à l'écran.
const gestes = new Map<string, { numero: number; enCours: number }>();
const etatDe = (agendaId: string) => gestes.get(agendaId) ?? { numero: 0, enCours: 0 };

export async function pendantEcriture<T>(agendaId: string, geste: () => Promise<T>): Promise<T> {
  const etat = etatDe(agendaId);
  gestes.set(agendaId, etat);
  etat.numero += 1;
  etat.enCours += 1;
  try {
    return await geste();
  } finally {
    etat.enCours -= 1;
    etat.numero += 1;
  }
}

// À demander avant de lire ; la réponse dit ensuite si un geste est passé entre-temps.
export function surveiller(agendaId: string): () => boolean {
  const { numero } = etatDe(agendaId);
  return () => etatDe(agendaId).numero !== numero || etatDe(agendaId).enCours > 0;
}
