import { and, asc, eq, inArray, sql } from 'drizzle-orm';
import type { Tx } from '../db.js';
import { currentInstance } from '../db/columns.js';
import { normaliser, recalculer } from './copie.js';
import { lire, poser, verrouiller, type Avant, type Etat } from './gestes.js';
import { mailBoites, mailFiltres, mailLibelles, mailMessages, type Boite } from './schema.js';
import type { Adresse } from './types.js';

export type Critere = { de: string | null; objet: string | null };
export type NouveauFiltre = Critere & { libelleId: string | null; horsBoite: boolean };
export type FiltreVue = Critere & {
  id: string;
  libelle: { id: string; nom: string } | null;
  horsBoite: boolean;
};

const deLaBoite = (boite: Boite) =>
  and(eq(mailMessages.instanceId, currentInstance), eq(mailMessages.boiteId, boite.id));
const recu = sql`not (${mailMessages.emplacements} && array['envoyes','brouillons','spam','corbeille'])`;

function correspond(c: Critere, m: { de: Adresse | null; objet: string | null }): boolean {
  const adresse = m.de?.adresse ?? '';
  if (c.de && !(c.de.startsWith('@') ? adresse.endsWith(c.de) : adresse === c.de)) return false;
  return !c.objet || normaliser(m.objet ?? '').includes(normaliser(c.objet));
}

async function trouver(tx: Tx, boite: Boite, c: Critere) {
  const lignes = await tx
    .select({
      id: mailMessages.id,
      conversationId: mailMessages.conversationId,
      de: mailMessages.de,
      objet: mailMessages.objet,
    })
    .from(mailMessages)
    .where(
      and(
        deLaBoite(boite),
        recu,
        c.de && !c.de.startsWith('@') ? sql`${mailMessages.de}->>'adresse' = ${c.de}` : undefined,
      ),
    );
  return lignes.filter((m) => correspond(c, m));
}

// Combien de conversations déjà reçues répondent à ce critère.
export async function concernees(tx: Tx, c: Critere): Promise<number> {
  const [boite] = await tx
    .select()
    .from(mailBoites)
    .where(eq(mailBoites.instanceId, currentInstance));
  if (!boite) return 0;
  return new Set((await trouver(tx, boite, c)).map((m) => m.conversationId)).size;
}

export async function listerFiltres(tx: Tx): Promise<FiltreVue[]> {
  const lignes = await tx
    .select({
      id: mailFiltres.id,
      de: mailFiltres.de,
      objet: mailFiltres.objet,
      libelleId: mailLibelles.id,
      nom: mailLibelles.nom,
      horsBoite: mailFiltres.horsBoite,
    })
    .from(mailFiltres)
    .leftJoin(mailLibelles, eq(mailLibelles.id, mailFiltres.libelleId))
    .where(eq(mailFiltres.instanceId, currentInstance))
    .orderBy(asc(mailFiltres.createdAt), asc(mailFiltres.id));
  return lignes.map(({ libelleId, nom, ...f }) => ({
    ...f,
    libelle: libelleId && nom ? { id: libelleId, nom } : null,
  }));
}

// Rend null si le libellé n'existe pas ici.
export async function creerFiltre(tx: Tx, f: NouveauFiltre): Promise<{ id: string } | null> {
  const boite = await verrouiller(tx);
  if (!boite) return null;
  if (f.libelleId) {
    const [connu] = await tx
      .select({ id: mailLibelles.id })
      .from(mailLibelles)
      .where(and(eq(mailLibelles.instanceId, currentInstance), eq(mailLibelles.id, f.libelleId)));
    if (!connu) return null;
  }
  const [cree] = await tx
    .insert(mailFiltres)
    .values({ instanceId: currentInstance, boiteId: boite.id, ...f })
    .returning({ id: mailFiltres.id });
  return cree!;
}

export async function supprimerFiltre(tx: Tx, id: string): Promise<boolean> {
  const retires = await tx
    .delete(mailFiltres)
    .where(and(eq(mailFiltres.instanceId, currentInstance), eq(mailFiltres.id, id)))
    .returning({ id: mailFiltres.id });
  return retires.length > 0;
}

type Filtre = typeof mailFiltres.$inferSelect;

const filtrer = (m: Etat, filtres: Filtre[]): Etat => ({
  ...m,
  emplacements: filtres.some((f) => f.horsBoite)
    ? m.emplacements.filter((e) => e !== 'boite')
    : m.emplacements,
  libelles: [
    ...new Set([...m.libelles, ...filtres.flatMap((f) => (f.libelleId ? [f.libelleId] : []))]),
  ].sort(),
});

async function classer(
  tx: Tx,
  boite: Boite,
  voulus: Map<string, Filtre[]>,
  maintenant: Date,
): Promise<{ avant: Avant; touchees: string[] }> {
  const la =
    voulus.size > 0 ? await lire(tx, boite, inArray(mailMessages.id, [...voulus.keys()])) : [];
  const changes = la.flatMap((m) => {
    const apres = filtrer(m, voulus.get(m.id)!);
    const pareil =
      apres.emplacements.length === m.emplacements.length &&
      apres.libelles.length === m.libelles.length;
    return pareil ? [] : [{ id: m.id, avant: m, apres }];
  });
  await poser(tx, changes, maintenant);
  const changees = new Set(changes.map((c) => c.id));
  return {
    avant: {
      messages: changes.map(({ id, avant: { lu, suivi, emplacements, libelles } }) => ({
        id,
        lu,
        suivi,
        emplacements,
        libelles,
      })),
      conversations: [],
    },
    touchees: [...new Set(la.filter((m) => changees.has(m.id)).map((m) => m.conversationId))],
  };
}

// À l'arrivée d'un mail : `cles` sont ceux que la copie ne connaissait pas. Un mail plus vieux que le
// filtre, ou déjà rangé depuis le téléphone, garde sa place.
export async function filtrerArrivees(
  tx: Tx,
  boite: Boite,
  cles: string[],
  maintenant: Date,
): Promise<void> {
  if (cles.length === 0 || boite.fournisseur === 'gmail') return;
  const filtres = await tx
    .select()
    .from(mailFiltres)
    .where(and(eq(mailFiltres.instanceId, currentInstance), eq(mailFiltres.boiteId, boite.id)));
  if (filtres.length === 0) return;
  const arrives = await tx
    .select({
      id: mailMessages.id,
      de: mailMessages.de,
      objet: mailMessages.objet,
      recuLe: mailMessages.recuLe,
    })
    .from(mailMessages)
    .where(
      and(
        deLaBoite(boite),
        recu,
        sql`'boite' = any(${mailMessages.emplacements})`,
        inArray(mailMessages.cle, cles),
      ),
    );
  const voulus = new Map(
    arrives.flatMap((m): [string, Filtre[]][] => {
      const siens = filtres.filter((f) => f.createdAt <= m.recuLe && correspond(f, m));
      return siens.length > 0 ? [[m.id, siens]] : [];
    }),
  );
  await classer(tx, boite, voulus, maintenant);
}

// Applique un filtre à ce qui est déjà là. Rend de quoi annuler.
export async function classerDejaRecus(
  tx: Tx,
  id: string,
  maintenant: Date,
): Promise<{ avant: Avant; conversations: number }> {
  const boite = await verrouiller(tx);
  const [filtre] = await tx
    .select()
    .from(mailFiltres)
    .where(and(eq(mailFiltres.instanceId, currentInstance), eq(mailFiltres.id, id)));
  if (!boite || !filtre) return { avant: { messages: [], conversations: [] }, conversations: 0 };
  const trouves = await trouver(tx, boite, filtre);
  const { avant, touchees } = await classer(
    tx,
    boite,
    new Map(trouves.map((m) => [m.id, [filtre]])),
    maintenant,
  );
  await recalculer(tx, boite, touchees);
  return { avant, conversations: touchees.length };
}
