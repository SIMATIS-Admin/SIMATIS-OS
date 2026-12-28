import type { SujetVue } from '../../../api.js';

let n = 0;
// Une entrée fictive pour les tests ; seul ce qui compte pour le test est à dire.
export function entree(x: Partial<SujetVue> = {}): SujetVue {
  n += 1;
  return {
    id: `e${n}`,
    type: 'autre',
    titre: `Entrée fictive ${n}`,
    resume: 'Quelques mots fictifs.',
    contenu: null,
    origine: 'os',
    messageALire: false,
    lien: null,
    echeance: null,
    priorite: 3,
    statut: 'a_traiter',
    tacheId: null,
    createdAt: '2027-01-05T08:00:00.000Z',
    recuLe: '2027-01-05T08:00:00.000Z',
    traiteAt: null,
    traitePar: null,
    issue: null,
    lot: null,
    suivi: false,
    jamaisOuverte: false,
    revientLe: null,
    brouillon: null,
    reponseCopieeLe: null,
    fil: null,
    tri: null,
    contact: null,
    entreprise: null,
    instance: { slug: 'simatis', nom: 'Mon activité', couleur: null },
    proposition: null,
    livreBlanc: null,
    partage: null,
    reponsePreparee: null,
    compteRenduPrepare: null,
    reunion: null,
    ...x,
  };
}

export type Appel = { methode: string; url: string; corps: Record<string, unknown> };
type Reponse = (appel: Appel) => unknown;

// Un serveur fictif, sous les vrais appels de l'écran : il tient la liste et retient ce qu'on lui
// demande. `refuser` nomme les entrées qu'il ne veut pas ranger.
export function serveur(entrees: SujetVue[]) {
  const s = {
    ouvertes: entrees,
    closes: [] as SujetVue[],
    appels: [] as Appel[],
    refuser: new Map<string, string>(),
    enPanne: false,
    // Réponses propres à un test, par morceau d'adresse.
    autres: new Map<string, Reponse>(),
    vers: (morceau: string) => s.appels.filter((a) => a.url.includes(morceau)),
  };
  const lot = (ids: string[]) => ({
    faits: ids.filter((id) => !s.refuser.has(id)),
    refuses: ids.flatMap((id) => {
      const raison = s.refuser.get(id);
      return raison ? [{ id, raison }] : [];
    }),
  });
  const change = (ids: string[], x: Partial<SujetVue>) => {
    s.ouvertes = s.ouvertes.map((e) => (ids.includes(e.id) ? { ...e, ...x } : e));
  };
  const repondre: Record<string, Reponse> = {
    '/inbox?': ({ url }) => (url.includes('closes') ? s.closes : s.ouvertes),
    '/inbox/attente': ({ corps }) => {
      const r = lot(corps.ids as string[]);
      change(r.faits, { revientLe: corps.jusqua as string | null });
      return r;
    },
    '/inbox/ranger': ({ corps }) => {
      const lignes = corps.lignes as { id: string; rangement: string; jusqua?: string }[];
      const r = lot(lignes.map((l) => l.id));
      for (const l of lignes.filter((x) => r.faits.includes(x.id))) {
        if (l.rangement === 'garder') change([l.id], { tri: null });
        else if (l.rangement === 'attente') change([l.id], { tri: null, revientLe: l.jusqua! });
        else {
          s.closes = [
            ...s.ouvertes.filter((e) => e.id === l.id).map((e) => ({ ...e, lot: 'lot-1' })),
            ...s.closes,
          ];
          s.ouvertes = s.ouvertes.filter((e) => e.id !== l.id);
        }
      }
      return { ...r, lot: 'lot-1' };
    },
    '/inbox/remettre': ({ corps }) => {
      const rendues = s.closes.filter((e) =>
        'lot' in corps ? e.lot === corps.lot : (corps.ids as string[]).includes(e.id),
      );
      s.closes = s.closes.filter((e) => !rendues.includes(e));
      s.ouvertes = [...s.ouvertes, ...rendues];
      return { faits: rendues.map((e) => e.id), refuses: [], tachesGardees: 0 };
    },
    '/corriger': ({ url, corps }) => {
      const id = /sujets\/([^/]+)/.exec(url)![1]!;
      const { ouverte, copiee, contactId, ...x } = corps;
      change([id], {
        ...x,
        ...(ouverte ? { jamaisOuverte: false } : {}),
        ...(copiee === undefined
          ? {}
          : { reponseCopieeLe: copiee ? new Date().toISOString() : null }),
        ...(typeof contactId === 'string' ? { contact: { id: contactId, nom: contactId } } : {}),
      });
      return s.ouvertes.find((e) => e.id === id);
    },
    '/inbox/assistant': () => ({ messages: [], enCours: null }),
    '/routines': () => [],
    '/prospection/reponses/': () => ({ reponse: null }),
    '/rendez-vous': () => [
      {
        eventId: 'r1',
        titre: 'Point fictif',
        debut: '2027-01-05T09:00:00.000Z',
        compteRendu: false,
        propose: true,
      },
    ],
  };
  const fetch = async (url: string, init?: RequestInit) => {
    const appel: Appel = {
      methode: init?.method ?? 'GET',
      url,
      corps: typeof init?.body === 'string' ? (JSON.parse(init.body) as Appel['corps']) : {},
    };
    s.appels.push(appel);
    const [, faire] =
      [...s.autres, ...Object.entries(repondre)].find(([morceau]) => url.includes(morceau)) ?? [];
    const rendu = faire && !s.enPanne ? await faire(appel) : undefined;
    return Response.json(rendu ?? { error: 'Le serveur ne répond pas.' }, {
      status: rendu === undefined ? 500 : 200,
    });
  };
  return Object.assign(s, { fetch });
}
