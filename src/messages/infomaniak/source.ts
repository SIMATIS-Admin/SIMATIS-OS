import { and, eq, inArray, sql } from 'drizzle-orm';
import type { FetchMessageObject, ImapFlow, MessageStructureObject } from 'imapflow';
import { estAutomatique } from '../../connecteurs/envoi-automatique.js';
import { avecBoite, entetes, ImapError } from '../../connecteurs/infomaniak/imap.js';
import type { SyncCtx } from '../../connexions/types.js';
import type { Database } from '../../db.js';
import { currentInstance } from '../../db/columns.js';
import { withInstance } from '../../db/context.js';
import { enTexte } from '../../mail/en-texte.js';
import { decoderEnTete, lireAdresses } from '../en-tetes.js';
import {
  corpsDe,
  decoder,
  decoderTexte,
  nettoyerExtrait,
  piecesDe,
  piecesLues,
  textesDe,
  type Partie,
} from '../mime.js';
import { relierTardifs, retrouver } from '../bascule.js';
import { boiteDe } from '../passage.js';
import { mailDossiers, mailExemplaires, type Boite } from '../schema.js';
import { SourceIndisponible, type EtatLu, type MessageLu, type SourceMail } from '../types.js';
import { etatDe, type Exemplaire } from './etat.js';
import { cleDe, dateDe, relever, type Dans } from './miroir.js';
import { pousser } from './pousser.js';

const PAR_PAGE = 100;
const DEBUT = 'debut';
// Un corps plus long est coupé, et l'écran le dit.
const MAX_TEXTE = 2 * 1024 * 1024;

// La forme d'un mail telle que le serveur la décrit, sans rien télécharger.
const partie = (n: MessageStructureObject): Partie => {
  const type = n.type.toLowerCase();
  const nom = n.dispositionParameters?.filename ?? n.parameters?.name ?? '';
  const jointe = n.disposition?.toLowerCase() === 'attachment';
  const transfere = type === 'message/rfc822';
  return {
    cle: n.part ?? '1',
    type,
    nom:
      nom ||
      (transfere ? `${n.envelope?.subject?.trim() || 'Mail transféré'}.eml` : '') ||
      (jointe ? 'piece-jointe' : ''),
    cid: n.id?.replace(/^<|>$/g, '') || null,
    // Annoncée encodée en base64, donc un tiers plus lourde.
    taille: n.encoding === 'base64' ? Math.round((n.size ?? 0) * 0.73) : (n.size ?? 0),
    parties: transfere ? [] : (n.childNodes ?? []).map(partie),
  };
};

const feuilles = (n: MessageStructureObject): MessageStructureObject[] => [
  n,
  ...(n.childNodes ?? []).flatMap(feuilles),
];

// Le contenu de plusieurs parties en une seule demande, décodé d'après ce que le serveur en a dit.
async function contenusDe(
  client: ImapFlow,
  uid: number,
  structure: MessageStructureObject,
  parties: Partie[],
  maximum?: number,
): Promise<Map<string, { octets: Buffer; jeu: string | undefined; coupe: boolean }>> {
  if (parties.length === 0) return new Map();
  const m = await client.fetchOne(
    String(uid),
    {
      uid: true,
      bodyParts: parties.map(({ cle }) =>
        maximum ? { key: cle, start: 0, maxLength: maximum } : cle,
      ),
    },
    { uid: true },
  );
  const noeuds = new Map(feuilles(structure).map((n) => [n.part ?? '1', n]));
  return new Map(
    parties.map(({ cle }) => {
      const brut = (m && m.bodyParts?.get(cle)) || Buffer.alloc(0);
      const n = noeuds.get(cle);
      return [
        cle,
        {
          octets: decoder(brut, n?.encoding),
          jeu: n?.parameters?.charset,
          coupe: maximum !== undefined && brut.length >= maximum,
        },
      ];
    }),
  );
}

async function convertir(
  client: ImapFlow,
  m: FetchMessageObject,
  etat: EtatLu,
): Promise<MessageLu> {
  const h = entetes(m);
  const enTete = (nom: string) => h.find((e) => e.name.toLowerCase() === nom)?.value.trim() || null;
  const recuLe = dateDe(m);
  if (!recuLe || !m.bodyStructure) throw new Error('Mail illisible');
  const mail = partie(m.bodyStructure);
  const textes = await contenusDe(client, m.uid, m.bodyStructure, textesDe(mail), MAX_TEXTE);
  const corps = await corpsDe(mail, ({ cle }) => {
    const t = textes.get(cle);
    return Promise.resolve(t ? decoderTexte(t.octets, t.jeu) : '');
  });
  const de = enTete('from');
  return {
    ...etat,
    cleFil: null,
    messageId: enTete('message-id'),
    enReponseA: enTete('in-reply-to')?.match(/<[^<>\s]+>/)?.[0] ?? null,
    references: enTete('references')?.match(/<[^<>\s]+>/g) ?? [],
    de: lireAdresses(de)[0] ?? null,
    a: lireAdresses(enTete('to')),
    cc: lireAdresses(enTete('cc')),
    repondreA: lireAdresses(enTete('reply-to')),
    objet: decoderEnTete(enTete('subject') ?? '').trim() || null,
    recuLe,
    extrait: nettoyerExtrait(
      (corps.texte ?? enTexte((corps.html ?? '').slice(0, 100_000))).slice(0, 2000),
    ).slice(0, 200),
    ...corps,
    tronque: [...textes.values()].some((t) => t.coupe),
    automatique: estAutomatique(h, de),
    pieces: piecesLues(mail, corps.html),
  };
}

// Une erreur de l'OS lui-même passe telle quelle : la dire « panne d'Infomaniak » la cacherait.
function indisponible(erreur: unknown): unknown {
  if (erreur instanceof SourceIndisponible || !(erreur instanceof Error)) return erreur;
  if (erreur instanceof ImapError && erreur.aReconnecter)
    return new SourceIndisponible(
      'Infomaniak refuse le mot de passe enregistré. Changez-le dans Paramètres > Connexions.',
      true,
    );
  return erreur instanceof ImapError || 'code' in erreur || 'responseStatus' in erreur
    ? new SourceIndisponible('Infomaniak ne répond pas.', false)
    : erreur;
}

export function sourceInfomaniak(
  ctx: Pick<SyncCtx, 'secrets' | 'instance'>,
  db: Database,
  {
    maximum = 10_000,
    paquet = 500,
    maintenant = () => new Date(),
  }: { maximum?: number; paquet?: number; maintenant?: () => Date } = {},
): SourceMail {
  const dans: Dans = (fn) => withInstance(db, ctx.instance.id, fn);
  const avec = async <T>(fn: (client: ImapFlow, compte: string) => Promise<T>): Promise<T> => {
    try {
      return await avecBoite(ctx.secrets, ctx.instance.nom, fn);
    } catch (erreur) {
      throw indisponible(erreur);
    }
  };
  const maBoite = async (): Promise<Boite> => {
    const boite = await dans(boiteDe);
    if (!boite) throw new SourceIndisponible('Votre boîte n’est pas encore copiée.', false);
    return boite;
  };
  const adresse = (ctx.secrets.IMAP_USER ?? '').toLowerCase();
  // Le relevé de ce passage est-il allé au bout ?
  let complet: boolean | null = null;

  async function exemplaires(boite: Boite, cles: string[]): Promise<Map<string, Exemplaire[]>> {
    const lignes =
      cles.length === 0
        ? []
        : await dans((tx) =>
            tx
              .select({
                uid: sql<number>`coalesce(${mailExemplaires.uid}, 0)::int`,
                chemin: mailDossiers.chemin,
                usage: mailDossiers.usage,
                cle: mailExemplaires.cle,
                lu: mailExemplaires.lu,
                suivi: mailExemplaires.suivi,
                version: mailExemplaires.version,
                disparu: mailExemplaires.disparu,
              })
              .from(mailExemplaires)
              .innerJoin(mailDossiers, eq(mailDossiers.id, mailExemplaires.dossierId))
              .where(
                and(
                  eq(mailExemplaires.instanceId, currentInstance),
                  eq(mailExemplaires.boiteId, boite.id),
                  inArray(mailExemplaires.cle, cles),
                ),
              ),
          );
    return Map.groupBy(lignes, (l) => l.cle);
  }

  // Chaque dossier ne s'ouvre qu'une fois, quel que soit le nombre de mails demandés.
  async function parDossier(
    client: ImapFlow,
    voulus: Exemplaire[],
    faire: (exemplaires: Exemplaire[]) => Promise<void>,
    { passerLesRefus = false } = {},
  ): Promise<void> {
    for (const [chemin, liste] of Map.groupBy(voulus, (e) => e.chemin)) {
      const verrou = await client
        .getMailboxLock(chemin, { readOnly: true })
        .catch((erreur: unknown) => {
          if (!passerLesRefus || !client.usable) throw erreur;
          return null;
        });
      if (!verrou) continue;
      try {
        await faire(liste);
      } finally {
        verrou.release();
      }
    }
  }

  const releverUneFois = async () => {
    if (complet !== null) return complet;
    const boite = await maBoite();
    const releve = await avec((client) =>
      relever(client, { boite, dans, maintenant: maintenant(), maximum, paquet }),
    );
    const [refuse] = releve.refuses;
    // Relier les mails sans connaître un dossier en ferait des doublons, ou les rangerait de travers.
    if (releve.complet && refuse && boite.basculeAt)
      throw new SourceIndisponible(`Infomaniak n’ouvre pas le dossier « ${refuse} ».`, false);
    // Avant tout le reste : sinon, les mails déjà copiés de Gmail passeraient pour nouveaux.
    if (releve.complet && !refuse)
      await dans((tx) => (boite.basculeAt ? retrouver : relierTardifs)(tx, boite, maintenant()));
    return (complet = releve.complet);
  };

  return {
    fournisseur: 'infomaniak',
    adresse,
    // Aucune limite par minute ici : seul compte le temps que prend un passage.
    lot: 200,

    async profil() {
      const boite = await dans(boiteDe);
      if (!boite) return avec(() => Promise.resolve({ adresse, total: 0, repere: '0' }));
      await releverUneFois();
      const [bilan] = await dans((tx) =>
        tx
          .select({
            total: sql<number>`(count(distinct cle) filter (where not disparu))::int`,
            version: sql<number>`coalesce(max(version), 0)::int`,
          })
          .from(mailExemplaires)
          .where(
            and(
              eq(mailExemplaires.instanceId, currentInstance),
              eq(mailExemplaires.boiteId, boite.id),
            ),
          ),
      );
      return {
        adresse,
        total: bilan?.total ?? 0,
        repere: String(Math.max(bilan?.version ?? 0, Number(boite.repere ?? 0))),
      };
    },

    alias: () => Promise.resolve(null),

    async libelles() {
      const boite = await maBoite();
      const dossiers = await dans((tx) =>
        tx
          .select({ cle: mailDossiers.chemin, nom: mailDossiers.nom })
          .from(mailDossiers)
          .where(
            and(
              eq(mailDossiers.instanceId, currentInstance),
              eq(mailDossiers.boiteId, boite.id),
              eq(mailDossiers.usage, 'libelle'),
            ),
          ),
      );
      return dossiers.map((d) => ({ ...d, fond: null, encre: null }));
    },

    async lister(curseur) {
      // Tant que tous les dossiers ne sont pas connus, les plus récents ne le sont pas non plus.
      if (!(await releverUneFois())) return { cles: [], suivant: curseur ?? DEBUT };
      const boite = await maBoite();
      const apres =
        curseur && curseur !== DEBUT
          ? (JSON.parse(curseur) as { recu: string; cle: string })
          : null;
      const { rows } = await dans((tx) =>
        tx.execute<{ cle: string; recu: string }>(sql`
          select cle, to_char(max(recu_le) at time zone 'utc', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') recu
          from mail_exemplaires
          where boite_id = ${boite.id} and not disparu
          group by cle
          ${apres ? sql`having (max(recu_le), cle) < (${apres.recu}::timestamptz, ${apres.cle})` : sql``}
          order by max(recu_le) desc, cle desc
          limit ${PAR_PAGE}`),
      );
      const dernier = rows.at(-1);
      return {
        cles: rows.map((r) => r.cle),
        suivant: rows.length === PAR_PAGE && dernier ? JSON.stringify(dernier) : null,
      };
    },

    async lire(cles) {
      const trouves = await exemplaires(await maBoite(), cles);
      const etats = new Map([...trouves].map(([cle, tous]) => [cle, etatDe(cle, tous)]));
      const voulus = cles.flatMap(
        (cle) => (trouves.get(cle) ?? []).find((e) => !e.disparu && e.uid > 0) ?? [],
      );
      const lus: MessageLu[] = [];
      const illisibles: string[] = [];
      if (voulus.length > 0)
        await avec((client) =>
          parDossier(client, voulus, async (liste) => {
            const recus = await client.fetchAll(
              liste.map((e) => e.uid),
              { uid: true, headers: true, bodyStructure: true, internalDate: true, envelope: true },
              { uid: true },
            );
            const parUid = new Map(recus.map((m) => [m.uid, m]));
            for (const e of liste) {
              const m = parUid.get(e.uid);
              try {
                // Parti pendant la lecture : le relevé suivant dira où.
                if (!m) throw new Error('Mail parti');
                lus.push(await convertir(client, m, etats.get(e.cle)!));
              } catch (erreur) {
                if (!client.usable) throw erreur;
                illisibles.push(e.cle);
              }
            }
          }),
        );
      const vus = new Set(voulus.map((e) => e.cle));
      // Renuméroté, ou sorti de son dossier sans qu'on sache encore où : seul le relevé le dira parti.
      const incertains = cles.filter((c) => !vus.has(c) && trouves.has(c));
      return {
        lus,
        illisibles: [...illisibles, ...incertains],
        absents: cles.filter((c) => !trouves.has(c)),
      };
    },

    etats: async (cles) => {
      const trouves = await exemplaires(await maBoite(), cles);
      return [...trouves].flatMap(([cle, tous]) =>
        tous.some((e) => !e.disparu) ? [etatDe(cle, tous)] : [],
      );
    },

    async changements(repere) {
      if (!(await releverUneFois())) return { touches: [], supprimes: [], repere };
      const boite = await maBoite();
      const depuis = Number(repere);
      const { rows } = await dans((tx) =>
        tx.execute<{ cle: string; la: boolean; version: number }>(sql`
          select cle, bool_or(not disparu) la, max(version)::int as version
          from mail_exemplaires
          where boite_id = ${boite.id}
          group by cle
          having max(version) > ${depuis} or not bool_or(not disparu)
          order by max(recu_le) desc`),
      );
      return {
        touches: rows.filter((r) => r.la).map((r) => r.cle),
        // Nulle part au relevé précédent non plus : un mail déplacé pendant le relevé peut avoir
        // quitté un dossier déjà vu pour un dossier pas encore lu.
        supprimes: rows.filter((r) => !r.la && r.version <= depuis).map((r) => r.cle),
        repere: String(Math.max(depuis, ...rows.map((r) => r.version))),
      };
    },

    pousser: async (avant, sauf) => pousser(avec, { boite: await maBoite(), dans, avant, sauf }),

    async pieces(cleMessage, cles) {
      const trouves = await exemplaires(await maBoite(), [cleMessage]);
      const e = (trouves.get(cleMessage) ?? []).find((x) => !x.disparu && x.uid > 0);
      const contenus = new Map<string, Buffer>();
      if (!e) return contenus;
      await avec((client) =>
        parDossier(client, [e], async () => {
          const m = await client.fetchOne(
            String(e.uid),
            { uid: true, bodyStructure: true },
            { uid: true },
          );
          if (!m || !m.bodyStructure) return;
          const voulues = piecesDe(partie(m.bodyStructure)).filter((p) => cles.includes(p.cle));
          const lues = await contenusDe(client, e.uid, m.bodyStructure, voulues);
          for (const [cle, { octets }] of lues) contenus.set(cle, octets);
        }),
      );
      return contenus;
    },

    async lireOriginaux(cles, garder) {
      const trouves = await exemplaires(await maBoite(), cles);
      const voulus = cles.flatMap(
        (cle) => (trouves.get(cle) ?? []).find((e) => !e.disparu && e.uid > 0) ?? [],
      );
      if (voulus.length > 0)
        await avec((client) =>
          parDossier(
            client,
            voulus,
            async (liste) => {
              for (const e of liste) {
                const m = await client
                  .fetchOne(
                    String(e.uid),
                    { uid: true, source: true, envelope: true, size: true },
                    { uid: true },
                  )
                  .catch((erreur: unknown) => {
                    // Refusé, celui-là seulement : les autres se gardent quand même.
                    if (!client.usable) throw erreur;
                    return false as const;
                  });
                // Le dossier a pu être renuméroté depuis le relevé : ce serait le mail d'un autre.
                if (m && m.source && cleDe(m) === e.cle) await garder(e.cle, m.source);
              }
            },
            { passerLesRefus: true },
          ),
        );
    },
  };
}
