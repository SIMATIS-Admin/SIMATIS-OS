import { eq } from 'drizzle-orm';
import Fastify from 'fastify';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { setupTestApp, type TestApp } from '../../test/database.js';
import { agendaFictif, fausseSource } from '../../test/evenement-fictif.js';
import { messageFictif } from '../../test/message-fictif.js';
import { configureConnexion } from '../connexions/service.js';
import { connexions } from '../connexions/schema.js';
import { contacts } from '../crm/schema.js';
import type { Tx } from '../db.js';
import { withInstance } from '../db/context.js';
import { instances, type Instance } from '../instances/schema.js';
import { createInstance } from '../instances/service.js';
import { rangerMessages, recalculer } from '../messages/copie.js';
import { boiteDe, creerBoite } from '../messages/passage.js';
import { mailMessages, mailRedactionPieces, mailRedactions } from '../messages/schema.js';
import { agendaAJour } from './acces.js';
import { creerGestes, type Gestes } from './gestes.js';
import { lireInvitation } from './ical.js';
import { vueInvitation } from './invitations.js';
import { registerAgendaRoutes } from './routes.js';
import { agendaEvenements, agendaInvitations, agendas } from './schema.js';
import { ModifieAilleurs } from './types.js';

const MOI = 'moi@exemple.example';
const CLAIRE = 'claire@boreal.example';
const H = 3_600_000;
const DEBUT = new Date(Math.ceil(Date.now() / H) * H + 7 * 24 * H);
const dans = (heures: number) => new Date(DEBUT.getTime() + heures * H);
const utc = (d: Date) => d.toISOString().replace(/[-:]|\.\d+/g, '');
const fichier = (methode: string, heures = 0, plus: string[] = []) =>
  [
    'BEGIN:VCALENDAR',
    `METHOD:${methode}`,
    'BEGIN:VEVENT',
    'UID:recu@boreal.example',
    `DTSTART:${utc(dans(heures))}`,
    `DTEND:${utc(dans(heures + 1))}`,
    'SUMMARY:Point reçu',
    'LOCATION:3 rue Fictive',
    `ORGANIZER;CN=Claire Fictive:mailto:${CLAIRE}`,
    `ATTENDEE;PARTSTAT=NEEDS-ACTION:mailto:${MOI}`,
    ...plus,
    'END:VEVENT',
    'END:VCALENDAR',
    '',
  ].join('\r\n');

describe('Répondre à une invitation reçue par mail', () => {
  let t: TestApp;
  let siege: Instance;
  let f: ReturnType<typeof fausseSource>;
  let g: Gestes;
  let numero = 0;

  const tx = <T>(fn: (x: Tx) => Promise<T>) => withInstance(t.app.db, siege.id, fn);
  const acces = () => ({ secretsDir: '/inexistant', ouvrir: () => Promise.resolve(f.source) });
  const gestes = (realWrites = true) => creerGestes({ db: t.app.db, realWrites, ...acces() });
  // Un mail reçu et son invitation, telle que le passage des mails la range.
  async function recevoir(ics: string, le = new Date(), adresse = CLAIRE): Promise<string> {
    const cle = `m${(numero += 1)}`;
    return tx(async (x) => {
      const boite = (await boiteDe(x))!;
      const m = messageFictif(cle, { de: { nom: 'Claire', adresse }, recuLe: le });
      await recalculer(x, boite, await rangerMessages(x, boite, [m], le));
      const [lu] = await x.select().from(mailMessages).where(eq(mailMessages.cle, cle));
      const i = lireInvitation(ics, [])!;
      await x.insert(agendaInvitations).values({
        instanceId: siege.id,
        messageId: lu!.id,
        le,
        methode: i.methode,
        uid: i.uid,
        occurrence: i.occurrence,
        debut: i.debut,
        ics,
      });
      return lu!.id;
    });
  }
  const vue = (id: string) => tx((x) => vueInvitation(x, id, new Date()));
  const lignes = () =>
    tx((x) => x.select().from(agendaEvenements)).then((l) => l.filter((e) => !e.supprimeLe));
  const mails = () => tx((x) => x.select().from(mailRedactions).orderBy(mailRedactions.createdAt));

  beforeAll(async () => {
    t = await setupTestApp();
    siege = await createInstance(t.owner.db, { slug: 'siege', nom: 'Siège', type: 'propre' });
    siege = { ...siege, config: { ...siege.config, ecrituresReelles: true } };
    await tx((x) =>
      x.insert(contacts).values({
        instanceId: siege.id,
        nom: 'Claire Fictive',
        prenom: 'Claire',
        nomFamille: 'Fictive',
        email: CLAIRE,
      }),
    );
  });
  afterAll(() => t.drop());
  beforeEach(async () => {
    await t.owner.pool.query(
      'delete from agenda_invitations; delete from mail_boites; delete from agendas',
    );
    await t.owner.db.delete(connexions);
    await creerBoite(t.app.db, siege, MOI);
    f = fausseSource('infomaniak');
    f.etat.agendas = [
      agendaFictif('/cal/marc/', { principal: true, nom: 'Marc' }),
      agendaFictif('/cal/pierre/', { nom: 'Pierre', aMoi: false, droits: 'lecture' }),
    ];
    const vide = { objets: [], presents: null, retires: [], repere: 'r1' };
    f.contenu.set('/cal/marc/', vide).set('/cal/pierre/', vide);
    await tx((x) =>
      configureConnexion(x, { kind: 'agenda', fournisseur: 'infomaniak-agenda', reglages: {} }),
    );
    await agendaAJour(t.app.db, siege, acces());
    g = gestes();
  });

  it('montre l’invitation : quand, où, de qui, et ce qui la gêne', async () => {
    await tx(async (x) => {
      const [marc] = await x.select().from(agendas).where(eq(agendas.nom, 'Marc'));
      await x.insert(agendaEvenements).values({
        instanceId: siege.id,
        agendaId: marc!.id,
        cle: 'autre',
        uid: 'autre',
        eventId: 'autre',
        version: '1',
        titre: 'Point banque',
        debut: dans(0.5),
        fin: dans(1.5),
        journee: false,
      });
    });
    const id = await recevoir(fichier('REQUEST'));
    expect(await vue(id)).toEqual({
      methode: 'REQUEST',
      etat: 'ouverte',
      titre: 'Point reçu',
      debut: DEBUT.toISOString(),
      fin: dans(1).toISOString(),
      journee: false,
      serie: false,
      lieu: '3 rue Fictive',
      lienVisio: null,
      organisateur: { nom: 'Claire Fictive', adresse: CLAIRE },
      envoyePar: null,
      maReponse: null,
      agenda: null,
      conflit: 'Point banque',
      libre: false,
    });
    // Une journée entière gênerait tout ce qu'elle contient.
    const jour = (d: Date) => utc(d).slice(0, 8);
    const entiere = fichier('REQUEST')
      .replace(/DTSTART:.*/, `DTSTART;VALUE=DATE:${jour(DEBUT)}`)
      .replace(/DTEND:.*/, `DTEND;VALUE=DATE:${jour(dans(24))}`);
    expect(await vue(await recevoir(entiere))).toMatchObject({
      journee: true,
      debut: DEBUT.toISOString().slice(0, 10),
      conflit: null,
      libre: false,
    });
  });

  it('oui : dans l’agenda, et la réponse part à l’organisateur dans la conversation', async () => {
    const id = await recevoir(fichier('REQUEST'));
    const r = await g.repondre(siege, id, 'oui');
    expect(await lignes()).toMatchObject([
      { titre: 'Point reçu', maReponse: 'oui', organisateur: CLAIRE },
    ]);
    expect(await vue(id)).toMatchObject({
      maReponse: 'oui',
      agenda: { id: r.id, portee: 'tout', change: null },
      conflit: null,
    });
    const [mail] = await mails();
    expect(mail).toMatchObject({
      id: r.mail.id,
      mode: 'repondre',
      etat: 'a_envoyer',
      a: [{ adresse: CLAIRE, nom: 'Claire Fictive' }],
      objet: 'Accepté : Point reçu',
      corps: expect.stringMatching(
        /^<p>Bonjour Claire,<\/p><p>C’est noté pour le .+ à \d+ h\.<\/p><p>Bien à vous,<\/p>$/,
      ) as string,
    });
    const [piece] = await tx((x) => x.select().from(mailRedactionPieces));
    expect(piece!.type).toContain('method=REPLY');
    expect(lireInvitation(piece!.contenu!.toString(), [])).toMatchObject({
      reponse: { adresse: MOI, reponse: 'oui' },
    });
    // Annulé dans les dix secondes : ni agenda, ni mail, ni réponse.
    await g.annuler(siege, r.jeton);
    expect(await lignes()).toEqual([]);
    expect(await mails()).toEqual([]);
    expect(await vue(id)).toMatchObject({ maReponse: null, agenda: null });
  });

  it('non : l’agenda n’en garde rien, l’OS si', async () => {
    const id = await recevoir(fichier('REQUEST'));
    const r = await g.repondre(siege, id, 'non');
    expect(r.id).toBeNull();
    expect(await lignes()).toEqual([]);
    expect(f.fichiers.size).toBe(0);
    expect(await vue(id)).toMatchObject({ maReponse: 'non' });
    expect((await mails())[0]).toMatchObject({
      objet: 'Refusé : Point reçu',
      corps: expect.stringContaining('Je ne serai malheureusement pas disponible le') as string,
    });
  });

  it('changer d’avis avant l’envoi : une seule réponse part, la dernière ; un double clic aussi', async () => {
    const id = await recevoir(fichier('REQUEST'));
    const [un, deux] = await Promise.all([
      g.repondre(siege, id, 'oui'),
      g.repondre(siege, id, 'oui'),
    ]);
    expect(deux.mail.id).toBe(un.mail.id);
    const non = await g.repondre(siege, id, 'non');
    expect(await mails()).toMatchObject([{ id: non.mail.id, objet: 'Refusé : Point reçu' }]);
    expect(await lignes()).toEqual([]);
    // Une fois parti, l'avis suivant fait un nouveau mail.
    await tx((x) => x.update(mailRedactions).set({ etat: 'envoye' }));
    await expect(g.annuler(siege, non.jeton)).rejects.toThrow('Votre réponse est déjà partie');
    const peut = await g.repondre(siege, id, 'peut_etre');
    expect(await mails()).toHaveLength(2);
    expect((await mails())[1]).toMatchObject({
      objet: 'À confirmer : Point reçu',
      corps: expect.stringContaining('Je ne sais pas encore si je serai disponible') as string,
    });
    expect(await lignes()).toMatchObject([{ id: peut.id, maReponse: 'peut_etre' }]);
  });

  it('déplacée par l’organisateur : la question revient, et le oui prend le nouvel horaire', async () => {
    const premier = await recevoir(fichier('REQUEST', 0, ['SEQUENCE:1']), dans(-24 * 8));
    await g.repondre(siege, premier, 'oui');
    const second = await recevoir(fichier('REQUEST', 26, ['SEQUENCE:2']));
    expect(await vue(premier)).toMatchObject({ etat: 'remplacee' });
    expect(await vue(second)).toMatchObject({
      etat: 'ouverte',
      maReponse: null,
      debut: dans(26).toISOString(),
      agenda: { change: 'horaire', debut: DEBUT.toISOString() },
      libre: true,
    });
    await expect(g.repondre(siege, premier, 'non')).rejects.toThrow(/plus récent/);
    await g.repondre(siege, second, 'oui');
    expect(await lignes()).toMatchObject([{ debut: dans(26), maReponse: 'oui' }]);
    expect(f.fichiers.size).toBe(1);
    // Même heure, autre lieu : la réponse tient, l'agenda n'a pas encore le lieu.
    const ailleurs = fichier('REQUEST', 26, ['SEQUENCE:3']).replace('3 rue', '9 rue');
    const troisieme = await recevoir(ailleurs, dans(-24));
    expect(await vue(troisieme)).toMatchObject({ maReponse: 'oui', agenda: { change: 'lieu' } });
    await g.repondre(siege, troisieme, 'oui');
    expect(await lignes()).toMatchObject([{ lieu: '9 rue Fictive', maReponse: 'oui' }]);
    expect(await vue(troisieme)).toMatchObject({ agenda: { change: null } });
  });

  it('annulée par l’organisateur, ou par quelqu’un d’autre : seul le premier compte', async () => {
    const id = await recevoir(fichier('REQUEST'), dans(-24 * 8));
    await g.repondre(siege, id, 'oui');
    const faux = await recevoir(
      fichier('CANCEL').replace(`mailto:${CLAIRE}`, 'mailto:pirate@ailleurs.example'),
      dans(-24 * 8 + 1),
    );
    expect(await vue(faux)).toMatchObject({ methode: 'CANCEL', etat: 'etrangere' });
    const vrai = await recevoir(fichier('CANCEL'));
    expect(await vue(vrai)).toMatchObject({
      methode: 'CANCEL',
      etat: 'ouverte',
      agenda: { version: expect.any(String) as string },
    });
    await expect(g.repondre(siege, vrai, 'oui')).rejects.toThrow(/annulé/);
    await expect(g.repondre(siege, faux, 'oui')).rejects.toThrow();
  });

  it('envoyée par quelqu’un d’autre que l’organisateur : c’est dit', async () => {
    const id = await recevoir(fichier('REQUEST'), new Date(), 'secretariat@boreal.example');
    expect(await vue(id)).toMatchObject({
      etat: 'ouverte',
      organisateur: { adresse: CLAIRE },
      envoyePar: { nom: 'Claire', adresse: 'secretariat@boreal.example' },
    });
  });

  it('passée, la mienne, ou sans rien d’utile', async () => {
    const vieille = await recevoir(fichier('REQUEST', -24 * 9));
    expect(await vue(vieille)).toMatchObject({ etat: 'passee' });
    await expect(g.repondre(siege, vieille, 'oui')).rejects.toThrow(/passé/);
    const mienne = await recevoir(fichier('REQUEST').replace(`mailto:${CLAIRE}`, `mailto:${MOI}`));
    expect(await vue(mienne)).toBeNull();
    expect(await vue('00000000-0000-4000-8000-000000000000')).toBeNull();
  });

  it('par l’écran : la question, la réponse, et des refus en français', async () => {
    await t.owner.db.update(instances).set({ config: siege.config });
    const app = Fastify();
    registerAgendaRoutes(app, { db: t.app.db, realWrites: true, ...acces() });
    const appel = async (id: string, payload?: object) => {
      const r = await app.inject({
        method: payload ? 'POST' : 'GET',
        url: `/api/i/siege/agenda/invitations/${id}`,
        ...(payload ? { payload } : {}),
      });
      return { code: r.statusCode, corps: r.json<Record<string, unknown>>() };
    };
    const id = await recevoir(fichier('REQUEST'));
    expect(await appel(id)).toMatchObject({
      code: 200,
      corps: { invitation: { titre: 'Point reçu', maReponse: null } },
    });
    expect(await appel(id, { reponse: 'peut-etre' })).toEqual({
      code: 400,
      corps: { error: 'Réponse incomplète ou invalide.' },
    });
    const { code, corps } = await appel(id, { reponse: 'oui' });
    expect(code).toBe(200);
    expect(corps).toEqual({
      jeton: expect.any(String) as string,
      envoyerLe: expect.any(String) as string,
      dansLOs: false,
    });
    expect(await appel(id)).toMatchObject({ corps: { invitation: { maReponse: 'oui' } } });
    const inconnu = '00000000-0000-4000-8000-000000000000';
    expect(await appel(inconnu)).toEqual({ code: 200, corps: { invitation: null } });
    expect(await appel(inconnu, { reponse: 'oui' })).toEqual({
      code: 400,
      corps: { error: 'Ce mail ne contient plus d’invitation.' },
    });
    expect((await appel('abc')).code).toBe(404);
    await app.close();
  });

  it('refus de l’agenda ou écritures coupées : aucun mail ne part, et c’est dit', async () => {
    const id = await recevoir(fichier('REQUEST'));
    await expect(gestes(false).repondre(siege, id, 'oui')).rejects.toThrow(/écritures réelles/);
    f.source.repondre = () => Promise.reject(new ModifieAilleurs());
    await expect(g.repondre(siege, id, 'oui')).rejects.toThrow();
    expect(await mails()).toEqual([]);
    expect(await vue(id)).toMatchObject({ maReponse: null });
  });
});
