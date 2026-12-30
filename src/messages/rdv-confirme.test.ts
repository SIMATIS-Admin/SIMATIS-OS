import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { setupTestApp, type TestApp } from '../../test/database.js';
import { messageFictif } from '../../test/message-fictif.js';
import { agendaEvenements, agendas } from '../agenda/schema.js';
import { configureConnexion } from '../connexions/service.js';
import { contacts } from '../crm/schema.js';
import { currentInstance } from '../db/columns.js';
import { withInstance } from '../db/context.js';
import type { Instance } from '../instances/schema.js';
import { createInstance } from '../instances/service.js';
import { rangerMessages, recalculer } from './copie.js';
import { heureDejaProposee } from './heure-proposee.js';
import { conversation, pageMails, sansReponse } from './lecture.js';
import { boiteDe, creerBoite } from './passage.js';
import { confirmationDe, type MailLu } from './rdv-confirme.js';
import { mailBoites, mailConversations, mailRedactions } from './schema.js';
import type { MessageLu } from './types.js';

const MOI = 'moi@exemple.example';
const INES = { nom: 'Inès Fictive', adresse: 'ines@acme.example' };
const MAINTENANT = new Date('2027-01-05T09:00:00Z');
const JEUDI = '2027-01-07T09:00:00.000Z';
const SALLE = 'https://kmeet.example/salle';

describe('Une heure confirmée dans une conversation', () => {
  let t: TestApp;
  let siege: Instance;
  let agendaId: string;
  const dans = <T>(fn: Parameters<typeof withInstance<T>>[2]) =>
    withInstance(t.app.db, siege.id, fn);
  const recu = (cle: string, texte: string, plus: Partial<MessageLu> = {}) =>
    messageFictif(cle, {
      cleFil: 'fil',
      de: INES,
      texte,
      recuLe: new Date('2027-01-04T15:00:00Z'),
      ...plus,
    });
  const envoye = (cle: string, texte: string, recuLe: string, plus: Partial<MessageLu> = {}) =>
    recu(cle, texte, {
      de: { nom: 'Moi', adresse: MOI },
      a: [INES],
      emplacements: ['envoyes'],
      recuLe: new Date(recuLe),
      ...plus,
    });
  const ranger = (...lus: MessageLu[]) =>
    dans(async (tx) => {
      const boite = (await boiteDe(tx))!;
      await recalculer(tx, boite, await rangerMessages(tx, boite, lus, MAINTENANT));
    });
  const id = () =>
    dans((tx) => tx.select({ id: mailConversations.id }).from(mailConversations)).then(
      (l) => l[0]!.id,
    );
  const vue = async (maintenant = MAINTENANT) => {
    const c = await id();
    const lue = await dans((tx) => conversation(tx, c, maintenant));
    return lue!.confirme;
  };
  const aCreer = (maintenant = MAINTENANT) =>
    dans((tx) => pageMails(tx, { vue: 'boite', filtre: 'tous' }, maintenant)).then(
      (p) => [...p.aRepondre, ...p.lignes][0]?.aCreer,
    );
  const poser = (plus: Partial<typeof agendaEvenements.$inferInsert> = {}) =>
    dans((tx) =>
      tx.insert(agendaEvenements).values({
        instanceId: currentInstance,
        agendaId,
        eventId: 'e',
        cle: 'e',
        uid: 'e',
        titre: 'Point Acme',
        debut: new Date(JEUDI),
        fin: new Date('2027-01-07T10:00:00Z'),
        version: '1',
        ...plus,
      }),
    );
  const avecElle = { invites: [{ ...INES, reponse: 'attente' as const }], lienVisio: SALLE };

  beforeAll(async () => {
    t = await setupTestApp();
    siege = await createInstance(t.owner.db, { slug: 'siege', nom: 'Siège', type: 'propre' });
    await creerBoite(t.app.db, siege, MOI);
    await dans(async (tx) => {
      const [a] = await tx
        .insert(agendas)
        .values({
          instanceId: currentInstance,
          fournisseur: 'infomaniak',
          cle: '/marc/',
          nom: 'Marc',
          sorte: 'moi',
          droits: 'modification',
          principal: true,
          suivi: true,
          releveLe: MAINTENANT,
        })
        .returning();
      agendaId = a!.id;
    });
  });
  afterAll(() => t.drop());
  beforeEach(async () => {
    for (const table of [agendaEvenements, mailRedactions, mailConversations])
      await t.owner.db.delete(table);
  });

  it('se dit dans la conversation et dans la liste, avec ce que Marc a déjà', async () => {
    await ranger(recu('m1', 'Jeudi à 10 h me convient.'));
    expect(await vue()).toEqual({
      debut: JEUDI,
      qui: 'Inès',
      pris: null,
      libre: true,
      cree: null,
    });
    expect(await aCreer()).toBe(JEUDI);
    await poser({ titre: 'Déjeuner fictif' });
    expect(await vue()).toMatchObject({ pris: 'Déjeuner fictif', libre: false, cree: null });
    expect(await aCreer()).toBe(JEUDI);
  });

  it('un des créneaux que Marc proposait suffit, et ses mots cités ne comptent pas', async () => {
    const propose = 'Je vous propose :\nMercredi 6 janvier à 14 h\nJeudi 7 janvier à 10 h';
    const cite = `Le lun. 4 janv. 2027 à 15:00, Moi <${MOI}> a écrit :\n> Mercredi 6 janvier à 14 h`;
    await ranger(
      envoye('m0', propose, '2027-01-04T14:00:00Z'),
      recu('m1', `Le 7 me va.\n\n${cite}`),
    );
    expect(await vue()).toMatchObject({ debut: JEUDI });
  });

  it('un mail sans texte simple se lit aussi', async () => {
    const html =
      '<p>Jeudi à 10&nbsp;h me convient.</p><blockquote>Vendredi à 9 h, parfait</blockquote>';
    await ranger(recu('m1', '', { texte: null, html }));
    expect(await vue()).toMatchObject({ debut: JEUDI });
  });

  it('un mot de plus la garde, un contretemps l’efface', async () => {
    const [un, deux] = ['2027-01-04T16:00:00Z', '2027-01-04T17:00:00Z'].map((d) => new Date(d));
    await ranger(
      recu('m1', 'Jeudi à 10 h me convient.'),
      recu('m2', 'Voici aussi le document.', { recuLe: un! }),
    );
    expect(await vue()).toMatchObject({ debut: JEUDI });
    await ranger(recu('m3', 'Finalement je ne pourrai pas.', { recuLe: deux! }));
    expect(await vue()).toBeNull();
    expect(await aCreer()).toBeNull();
  });

  it('ni un mail automatique, ni une heure passée, ni ce que Marc a écarté', async () => {
    await ranger(recu('m1', 'Jeudi à 10 h me convient.', { automatique: true }));
    expect(await vue()).toBeNull();
    await ranger(recu('m1', 'Jeudi à 10 h me convient.'));
    const apres = new Date('2027-01-07T09:01:00Z');
    expect(await vue(apres)).toBeNull();
    expect(await aCreer(apres)).toBeNull();
    const c = await id();
    await dans((tx) => sansReponse(tx, c, new Date('2027-01-04T15:00:00Z')));
    expect(await vue()).toBeNull();
    expect(await aCreer()).toBeNull();
  });

  it('Marc a répondu sans créer la visio : plus rien à proposer', async () => {
    await ranger(
      recu('m1', 'Jeudi à 10 h me convient.'),
      envoye('m2', 'Je préfère vendredi.', '2027-01-04T18:00:00Z'),
    );
    expect(await vue()).toBeNull();
  });

  it('créée : l’écran le dit, et si le lien est parti', async () => {
    await ranger(recu('m1', 'Jeudi à 10 h me convient.'));
    await poser(avecElle);
    const cree = { debut: JEUDI, visio: true, lien: 'non' };
    expect(await vue()).toMatchObject({ pris: null, cree });
    expect(await aCreer()).toBeNull();

    const c = await id();
    await dans(async (tx) =>
      tx.insert(mailRedactions).values({
        instanceId: currentInstance,
        boiteId: (await boiteDe(tx))!.id,
        mode: 'repondre',
        conversationId: c,
        corps: `<a href="${SALLE}">Rejoindre la visio</a>`,
        etat: 'a_envoyer',
      }),
    );
    expect(await vue()).toMatchObject({ cree: { ...cree, lien: 'part' } });
    await t.owner.db.update(mailRedactions).set({ etat: 'envoye' });
    expect(await vue()).toMatchObject({ cree: { ...cree, lien: 'envoye' } });
    await t.owner.db.update(mailRedactions).set({ etat: 'brouillon' });
    expect(await vue()).toMatchObject({ cree });
    await ranger(envoye('m2', `Voici le lien : ${SALLE}`, '2027-01-04T18:00:00Z'));
    expect(await vue()).toMatchObject({ cree: { ...cree, lien: 'envoye' } });
  });

  it('créée à une autre heure : le lien envoyé la désigne, pas un autre rendez-vous avec elle', async () => {
    await ranger(recu('m1', 'Jeudi à 10 h me convient.'));
    const onze = { debut: new Date('2027-01-07T10:00:00Z'), fin: new Date('2027-01-07T11:00:00Z') };
    // Copié après son mail, comme tout l'agenda le jour où il change de fournisseur.
    await poser({ ...avecElle, ...onze, createdAt: new Date('2027-01-04T16:00:00Z') });
    expect(await vue()).toMatchObject({ cree: null });
    expect(await aCreer()).toBe(JEUDI);
    await ranger(envoye('m2', `Plutôt 11 h : ${SALLE}`, '2027-01-04T18:00:00Z'));
    const cree = { debut: '2027-01-07T10:00:00.000Z', lien: 'envoye' };
    expect(await vue()).toMatchObject({ cree });
    await t.owner.db.update(agendaEvenements).set({ supprimeLe: MAINTENANT });
    expect(await vue()).toBeNull();
  });

  it('c’est elle qui a envoyé l’invitation : son bandeau suffit', async () => {
    await ranger(recu('m1', 'Jeudi à 10 h me convient.'));
    await poser({ ...avecElle, organisateur: INES.adresse });
    expect(await vue()).toBeNull();
    expect(await aCreer()).toBeNull();
  });

  describe('une routine lit la même heure', () => {
    const proposee = (debut = JEUDI, contactId: string | null = null) =>
      dans((tx) => heureDejaProposee(tx, new Date(debut), contactId, MAINTENANT));
    const contact = (email: string) =>
      dans(async (tx) => {
        const [c] = await tx
          .insert(contacts)
          .values({ instanceId: currentInstance, nom: 'Contact fictif', email })
          .returning({ id: contacts.id });
        return c!.id;
      });
    beforeEach(async () => {
      await dans((tx) => configureConnexion(tx, { kind: 'messagerie', fournisseur: 'gmail' }));
      await t.owner.db
        .update(mailBoites)
        .set({ copieFinieAt: MAINTENANT, releveAt: MAINTENANT, fournisseur: 'gmail' });
      await ranger(recu('m1', 'Jeudi à 10 h me convient.'));
    });

    it('la conversation la propose déjà ; une autre heure non', async () => {
      expect(await proposee()).toBe(true);
      expect(await proposee('2027-01-07T10:00:00.000Z')).toBe(false);
    });

    it('pour la même personne seulement, quand la routine dit de qui il s’agit', async () => {
      const elle = await contact(INES.adresse);
      expect(await proposee(JEUDI, elle)).toBe(true);
      expect(await proposee(JEUDI, await contact('autre@acme.example'))).toBe(false);
    });

    it('le rendez-vous est déjà dans l’agenda', async () => {
      await poser(avecElle);
      await ranger(envoye('m2', 'Parfait, à jeudi.', '2027-01-05T08:00:00Z'));
      expect(await proposee()).toBe(true);
    });

    it('Marc a répondu sans créer le rendez-vous : la routine peut le proposer', async () => {
      await ranger(envoye('m2', 'Parfait, à jeudi.', '2027-01-05T08:00:00Z'));
      expect(await proposee()).toBe(false);
    });

    it('sans copie à jour des mails, la routine propose comme avant', async () => {
      await t.owner.db.update(mailBoites).set({ copieFinieAt: null });
      expect(await proposee()).toBe(false);
    });
  });
});

describe('La confirmation, d’un mail à l’autre', () => {
  const mail = (texte: string | null, heure: number, plus: Partial<MailLu> = {}): MailLu => ({
    de: INES,
    recuLe: new Date(Date.UTC(2027, 0, 4, heure)),
    deMoi: false,
    automatique: false,
    texte,
    html: null,
    ...plus,
  });
  const moi = (texte: string) => mail(texte, 8, { deMoi: true });
  const lue = (...mails: MailLu[]) => confirmationDe(mails)?.debut.toISOString() ?? null;
  const PROPOSE = 'Bonjour Inès,\r\n\r\nJeudi 7 janvier à 10 h\r\n\r\nMarc';
  const CITE = `\r\n\r\nInès\r\n\r\nDe : Moi <${MOI}>\r\nEnvoyé : lundi 4 janvier 2027 09:00\r\nÀ : Inès\r\n\r\n${PROPOSE}`;

  it.each([
    'Merci, je regarde et je reviens vers vous.',
    'Désolée, je ne suis pas disponible jeudi.',
    'Vendredi à 11 h serait mieux.',
  ])('la proposition de Marc citée par Outlook n’est pas une réponse : « %s »', (texte) =>
    expect(lue(moi(PROPOSE), mail(texte + CITE, 10))).toBeNull(),
  );
  it('l’accord au-dessus de la citation, lui, compte', () =>
    expect(lue(moi(PROPOSE), mail(`Jeudi me convient.${CITE}`, 10))).toBe(JEUDI));

  const oui = mail('Jeudi 7 janvier à 10 h me convient.', 10);
  it.each([
    'J’ai un imprévu, on peut déplacer ?',
    'En fait plutôt vendredi, à 14 h ou 15 h ?',
    'Changement de programme : vendredi matin ?',
    'Je ne serai pas disponible jeudi',
    'Oubliez jeudi, je vous rappelle.',
    'Jeudi ne va plus, désolée.',
    'Jeudi ce n’est plus bon pour moi.',
    'Vendredi 8 à 11 h serait mieux.',
    'Je ne pourrai être présente.',
    'Paul préfère qu’on trouve une autre date.',
    'Plutôt 11 h ?',
  ])('elle est revenue dessus : « %s »', (texte) => expect(lue(oui, mail(texte, 15))).toBeNull());
  it.each([
    'Voici aussi le document.',
    'Merci, à jeudi !',
    'N’oubliez pas le plan.',
    'À jeudi 10 h.\n\nInès\nDu lundi au vendredi de 9h à 18h',
  ])('elle n’y est pas revenue : « %s »', (texte) => expect(lue(oui, mail(texte, 15))).toBe(JEUDI));

  it('un mail fabriqué pour ralentir l’OS se lit aussi vite qu’un autre', () => {
    const debut = performance.now();
    expect(lue(mail(null, 10, { html: '<a '.repeat(150_000) }))).toBeNull();
    expect(performance.now() - debut).toBeLessThan(2_000);
  });
});
