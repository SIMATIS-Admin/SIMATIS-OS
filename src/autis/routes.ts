import { fournisseurSchema, type ReglagesRelecture } from '../transcription/reglages.js';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { servirAudio } from './ecoute.js';
import type { LienOS } from './os.js';
import { empreinte, ErreurAutis, type NoteAutis, type NotesAutis } from './store.js';

const contenu = z.object({
  titre: z.string().max(200),
  texte: z.string().max(200_000),
  nature: z.enum(['idee', 'reunion', 'session']).optional(),
  revision: z.number().int().min(0),
});
const idParams = z.object({ id: z.string().uuid() });
const audioParams = idParams.extend({ rang: z.coerce.number().int().min(0).max(1_000_000) });
const ficheParams = z.object({ type: z.enum(['entreprise', 'contact']), id: z.string().uuid() });
const mimes = /^audio\/(mp4|webm|ogg|wav|x-wav|mpeg)(?:;.*)?$/i;
// La version couvre tout ce que l'appareil reçoit : la révision seule ne bouge ni pendant une
// transcription, ni au rangement, ni à l'archivage.
const voir = (n: NoteAutis) => {
  const vue = {
    ...n,
    envoi: n.envoi
      ? {
          etat: n.envoi.etat,
          revision: n.envoi.revision,
          empreinte: n.envoi.empreinte,
          chemin: n.envoi.chemin,
          erreur: n.envoi.erreur,
        }
      : null,
  };
  return { ...vue, version: empreinte(JSON.stringify(vue)).slice(0, 16) };
};
export function registerAutisRoutes(
  app: FastifyInstance,
  notes: NotesAutis,
  etat: () => { transcription: boolean; cerveau: boolean; relecture?: boolean; os?: string },
  cerveauDir?: string,
  reglages?: ReglagesRelecture | null,
  os?: LienOS | null,
) {
  const lienOS = () => {
    if (!os) throw new ErreurAutis('Ce carnet n’est pas relié à l’OS.', 503);
    return os;
  };
  void app.register(
    (a) => {
      a.addHook('onSend', (_r, reply, payload) => {
        reply.header('Cache-Control', 'no-store');
        return Promise.resolve(payload);
      });
      a.setErrorHandler((e, _r, reply) => {
        if (e instanceof ErreurAutis) return reply.code(e.statut).send({ error: e.message });
        if (e instanceof z.ZodError)
          return reply.code(400).send({ error: 'Le contenu de la note est invalide.' });
        const statut = typeof e === 'object' && e && 'statusCode' in e ? Number(e.statusCode) : 500;
        return reply.code(statut >= 400 && statut < 500 ? statut : 500).send({
          error: 'La note n’a pas pu être enregistrée. Elle reste sur cet appareil ; réessayez.',
        });
      });
      a.addContentTypeParser(
        mimes,
        { parseAs: 'buffer', bodyLimit: 12_000_000 },
        (_r, body, done) => done(null, body),
      );
      a.get('/etat', () => etat());
      a.get('/relecture', () => {
        if (!reglages) throw new ErreurAutis('Les réglages IA ne sont pas disponibles.', 503);
        return reglages.etat();
      });
      a.put('/relecture', { bodyLimit: 2048 }, (r) => {
        if (!reglages) throw new ErreurAutis('Les réglages IA ne sont pas disponibles.', 503);
        const c = z
          .object({
            revision: z.number().int().min(0),
            fournisseur: fournisseurSchema,
            cle: z.string().trim().min(20).max(500).optional(),
            automatique: z.boolean().optional(),
          })
          .strict()
          .safeParse(r.body);
        if (!c.success) throw new ErreurAutis('Vérifiez le fournisseur et la clé API saisie.');
        return reglages.sauver(c.data.revision, c.data.fournisseur, c.data.cle, c.data.automatique);
      });
      a.get('/dossiers', () => notes.dossiers());
      a.put('/dossiers/accueil', async (r) => {
        const c = z
          .object({ revision: z.number().int().min(0), nom: z.string().trim().min(1).max(100) })
          .parse(r.body);
        return notes.renommerAccueil(c.revision, c.nom);
      });
      a.delete('/dossiers/accueil', () => {
        throw new ErreurAutis(
          'Le dossier d’accueil reste toujours disponible et ne peut pas être supprimé.',
        );
      });
      a.put('/dossiers/:id', async (r) => {
        const c = z
          .object({
            revision: z.number().int().min(0),
            nom: z.string().trim().min(1).max(100),
            parentId: z.string().uuid().nullable(),
          })
          .parse(r.body);
        return notes.modifierDossier(c.revision, {
          id: idParams.parse(r.params).id,
          nom: c.nom,
          parentId: c.parentId,
        });
      });
      a.delete('/dossiers/:id', async (r) => {
        const c = z.object({ revision: z.number().int().min(0) }).parse(r.body);
        return notes.modifierDossier(c.revision, {
          id: idParams.parse(r.params).id,
          supprimer: true,
        });
      });
      a.post('/notes/:id/dossier', async (r) => {
        const c = z.object({ dossierId: z.string().uuid().nullable() }).parse(r.body);
        return voir(await notes.deplacer(idParams.parse(r.params).id, c.dossierId));
      });
      a.get<{ Querystring: { q?: string } }>('/fiches', (r) =>
        lienOS().chercher(z.string().max(200).catch('').parse(r.query.q)),
      );
      a.get('/fiches/:type/:id/notes', async (r) => {
        const { type, id } = ficheParams.parse(r.params);
        return (await notes.liste())
          .filter((n) => n.fiche?.type === type && n.fiche.id === id)
          .map((n) => ({
            id: n.id,
            titre: n.titre,
            creeLe: n.creeLe,
            synthese: n.synthese?.etat === 'prete',
          }));
      });
      a.post('/notes/:id/fiche', async (r) => {
        const { fiche } = z.object({ fiche: ficheParams.nullable() }).parse(r.body);
        const trouvee = fiche && (await lienOS().trouver(fiche));
        return voir(
          await notes.modifier(idParams.parse(r.params).id, (n) => {
            if (!n) throw new ErreurAutis('Note introuvable.', 404);
            return { ...n, fiche: trouvee, modifieLe: new Date().toISOString() };
          }),
        );
      });
      a.post('/notes/:id/taches', async (r) => {
        const c = z
          .object({
            action: z.string().trim().min(1).max(1000),
            titre: z.string().trim().min(1).max(300),
            echeance: z.iso.date().nullable(),
          })
          .parse(r.body);
        const lien = lienOS();
        return voir(
          // Sous le verrou de la note : un double appui attend, puis trouve la tâche déjà créée.
          await notes.modifier(idParams.parse(r.params).id, async (n) => {
            if (!n) throw new ErreurAutis('Note introuvable.', 404);
            if (n.taches?.some((t) => t.action === c.action)) return n;
            const id = await lien.creerTache({
              titre: c.titre,
              notes: `${c.action}\n\nDepuis la note Autis « ${n.titre || 'Sans titre'} ».`,
              echeance: c.echeance,
              fiche: n.fiche,
            });
            return {
              ...n,
              taches: [...(n.taches ?? []), { action: c.action, id, titre: c.titre }],
              modifieLe: new Date().toISOString(),
            };
          }),
        );
      });
      a.get('/notes', async () => (await notes.liste()).map(voir));
      a.get('/notes/versions', async () =>
        (await notes.liste()).map((n) => ({ id: n.id, version: voir(n).version })),
      );
      a.post('/notes/lire', async (r) => {
        const { ids } = z.object({ ids: z.array(z.string().uuid()).max(10_000) }).parse(r.body);
        return (await notes.lirePlusieurs(ids)).map(voir);
      });
      a.post<{ Params: { id: string } }>('/notes/:id/synthese', async (r) => {
        if (!etat().relecture)
          throw new ErreurAutis('Configurez la relecture IA avant de générer une synthèse.', 503);
        const { revision } = z.object({ revision: z.number().int().min(0) }).parse(r.body);
        return voir(
          await notes.modifier(idParams.parse(r.params).id, (n) => {
            if (!n) throw new ErreurAutis('Note introuvable.', 404);
            if (
              n.revision !== revision ||
              !n.termine ||
              n.morceaux.some((m) => m.etat !== 'pret') ||
              ['attente', 'en_cours'].includes(n.relecture?.etat ?? '') ||
              !n.texte.trim()
            )
              throw new ErreurAutis(
                'Attendez la transcription et sauvegardez le texte avant la synthèse.',
                409,
              );
            if (['attente', 'en_cours'].includes(n.synthese?.etat ?? '')) return n;
            return {
              ...n,
              synthese: { etat: 'attente', revision, texte: n.synthese?.texte ?? '' },
            };
          }),
        );
      });
      a.post('/notes/fusion', async (r) => {
        const c = z
          .object({
            id: z.string().uuid(),
            titre: z.string().trim().min(1).max(200),
            sources: z
              .array(z.object({ id: z.string().uuid(), revision: z.number().int().min(0) }))
              .min(2)
              .max(50),
          })
          .parse(r.body);
        return voir(await notes.fusionner(c.id, c.titre, c.sources));
      });
      a.post<{ Params: { id: string } }>('/notes/:id/titre', async (r) => {
        const c = z
          .object({ titre: z.string().trim().min(1).max(200), revision: z.number().int().min(0) })
          .parse(r.body);
        return voir(await notes.renommer(idParams.parse(r.params).id, c.titre, c.revision));
      });
      a.post<{ Params: { id: string } }>('/notes/:id/continuer', async (r) => {
        const c = z.object({ revision: z.number().int().min(0) }).parse(r.body);
        return voir(await notes.continuer(idParams.parse(r.params).id, c.revision));
      });
      a.delete<{ Params: { id: string } }>('/notes/:id', async (r) => {
        const c = z
          .object({ confirmer: z.literal(true), revision: z.number().int().min(0) })
          .parse(r.body);
        await notes.supprimer(idParams.parse(r.params).id, c.revision);
        return { supprime: true };
      });
      a.get<{ Params: { id: string; rang: string } }>(
        '/notes/:id/morceaux/:rang/audio',
        async (r, reply) => {
          const { id, rang } = audioParams.parse(r.params);
          const n = await notes.lire(id);
          const m = n.morceaux.find((m) => m.rang === rang);
          if (!m) throw new ErreurAutis('Morceau audio introuvable.', 404);
          return servirAudio(reply, notes.audio(id, rang), m.mime, r.headers.range);
        },
      );
      a.get<{ Params: { id: string } }>('/notes/:id/audio', async (r, reply) => {
        const { id } = idParams.parse(r.params);
        const n = await notes.lire(id);
        if (n.ecoute?.secondes == null || n.ecoute.nombre !== n.morceaux.length)
          throw new ErreurAutis('L’écoute de cet enregistrement se prépare.', 404);
        try {
          return await servirAudio(reply, notes.ecoute(id), 'audio/mp4', r.headers.range);
        } catch (e) {
          if ((e as NodeJS.ErrnoException).code !== 'ENOENT') throw e;
          // Sauvegarde restaurée : oublier l’ancien résultat suffit à le faire reconstruire.
          await notes.modifier(id, (a) => ({ ...a!, ecoute: undefined }));
          throw new ErreurAutis('L’écoute de cet enregistrement se prépare.', 404);
        }
      });
      a.get<{ Params: { id: string } }>('/notes/:id', async (r) =>
        voir(await notes.lire(idParams.parse(r.params).id)),
      );
      a.get<{ Params: { id: string } }>('/notes/:id/second-cerveau', async (r, reply) => {
        const n = await notes.lire(idParams.parse(r.params).id);
        if (
          !cerveauDir ||
          n.envoi?.etat !== 'envoye' ||
          !n.envoi.chemin ||
          !/^brain\/inbox\/[a-z0-9_-]+\.md$/.test(n.envoi.chemin)
        )
          throw new ErreurAutis('La note n’a pas encore été envoyée.', 404);
        const contenu = await readFile(path.join(cerveauDir, n.envoi.chemin), 'utf8');
        return reply
          .type('text/plain; charset=utf-8')
          .header('X-Content-Type-Options', 'nosniff')
          .send(contenu);
      });
      a.put<{ Params: { id: string } }>('/notes/:id', async (r) => {
        const { id } = idParams.parse(r.params);
        const corps = contenu.parse(r.body);
        return voir(await notes.sauver(id, corps.titre, corps.texte, corps.revision, corps.nature));
      });
      a.post<{ Params: { id: string; rang: string } }>(
        '/notes/:id/morceaux/:rang',
        { bodyLimit: 12_000_000 },
        async (r) => {
          const { id, rang } = audioParams.parse(r.params);
          if (!Buffer.isBuffer(r.body) || !r.body.length)
            throw new ErreurAutis('Le morceau audio est vide.');
          return voir(await notes.ajouterAudio(id, rang, r.headers['content-type']!, r.body));
        },
      );
      a.post<{ Params: { id: string } }>('/notes/:id/terminer', async (r) => {
        const { nombre } = z
          .object({ nombre: z.number().int().min(0).max(1_000_001) })
          .parse(r.body);
        return voir(await notes.terminer(idParams.parse(r.params).id, nombre));
      });
      a.post<{ Params: { id: string } }>('/notes/:id/envoi', async (r) => {
        if (!etat().cerveau)
          throw new ErreurAutis('L’envoi au second cerveau n’est pas activé sur ce serveur.', 503);
        const { revision } = z
          .object({ confirmer: z.literal(true), revision: z.number().int().min(0) })
          .parse(r.body);
        return voir(await notes.envoyer(idParams.parse(r.params).id, revision));
      });
      a.post<{ Params: { id: string } }>('/notes/:id/relecture', async (r) => {
        if (!etat().relecture) throw new ErreurAutis('La relecture IA n’est pas activée.', 503);
        const { revision } = z.object({ revision: z.number().int().min(0) }).parse(r.body);
        return voir(
          await notes.modifier(idParams.parse(r.params).id, (n) => {
            if (!n) throw new ErreurAutis('Note introuvable.', 404);
            if (
              n.revision !== revision ||
              !n.termine ||
              n.morceaux.some((m) => m.etat !== 'pret') ||
              n.envoi?.etat === 'attente' ||
              n.envoi?.etat === 'en_cours'
            )
              throw new ErreurAutis('Enregistrez la dernière version avant la relecture.', 409);
            if (n.relecture?.etat === 'attente' || n.relecture?.etat === 'en_cours') return n;
            return { ...n, relecture: { etat: 'attente', brut: n.relecture?.brut || n.texte } };
          }),
        );
      });
      a.post<{ Params: { id: string } }>('/notes/:id/reprendre', async (r) =>
        voir(
          await notes.modifier(idParams.parse(r.params).id, (n) => {
            if (!n) throw new ErreurAutis('Note introuvable.', 404);
            return {
              ...n,
              ...(n.relecture?.etat === 'echec'
                ? { relecture: { ...n.relecture, etat: 'attente' as const, erreur: undefined } }
                : {}),
              morceaux: n.morceaux.map((m) =>
                m.etat === 'echec' ? { ...m, etat: 'attente', erreur: undefined } : m,
              ),
              ...(n.envoi?.etat === 'echec'
                ? { envoi: { ...n.envoi, etat: 'attente', erreur: undefined } }
                : {}),
            };
          }),
        ),
      );
      a.post<{ Params: { id: string } }>('/notes/:id/archive', async (r) => {
        const { archive } = z.object({ archive: z.boolean() }).parse(r.body);
        return voir(
          await notes.modifier(idParams.parse(r.params).id, (n) => {
            if (!n) throw new ErreurAutis('Note introuvable.', 404);
            return { ...n, archive, modifieLe: new Date().toISOString() };
          }),
        );
      });
      return Promise.resolve();
    },
    { prefix: '/api/autis' },
  );
}
