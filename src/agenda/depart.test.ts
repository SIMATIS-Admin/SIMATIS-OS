import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { setupTestApp, type TestApp } from '../../test/database.js';
import { messageFictif } from '../../test/message-fictif.js';
import { contactEmails, contacts, entreprises, opportunites } from '../crm/schema.js';
import { currentInstance } from '../db/columns.js';
import { withInstance } from '../db/context.js';
import type { Instance } from '../instances/schema.js';
import { createInstance } from '../instances/service.js';
import { rangerMessages, recalculer } from '../messages/copie.js';
import { boiteDe, creerBoite } from '../messages/passage.js';
import { mailConversations, mailMessages } from '../messages/schema.js';
import type { MessageLu } from '../messages/types.js';
import { departDuContact, departDuFil } from './depart.js';

const MOI = 'moi@exemple.example';
const INES = { nom: 'Inès Fictive', adresse: 'ines@acme.example' };
const MAINTENANT = new Date('2027-01-05T09:00:00Z');

describe('D’où part une invitation', () => {
  let t: TestApp;
  let siege: Instance;
  const dans = <T>(fn: Parameters<typeof withInstance<T>>[2]) =>
    withInstance(t.app.db, siege.id, fn);
  const ranger = async (...lus: Partial<MessageLu>[]) => {
    await dans(async (tx) => {
      const boite = (await boiteDe(tx))!;
      const mails = lus.map((plus, i) =>
        messageFictif(`m${i}`, {
          cleFil: 'fil',
          de: INES,
          texte: 'Jeudi à 10 h me convient.',
          recuLe: new Date(`2027-01-04T1${i}:00:00Z`),
          ...plus,
        }),
      );
      await recalculer(tx, boite, await rangerMessages(tx, boite, mails, MAINTENANT));
    });
    const [c] = await dans((tx) => tx.select().from(mailConversations));
    return c!.id;
  };
  const idDe = (cle: string) =>
    dans((tx) => tx.select().from(mailMessages)).then((l) => l.find((m) => m.cle === cle)!.id);
  const duFil = (id: string) => dans((tx) => departDuFil(tx, id, MAINTENANT));

  beforeAll(async () => {
    t = await setupTestApp();
    siege = await createInstance(t.owner.db, { slug: 'siege', nom: 'Siège', type: 'propre' });
    await creerBoite(t.app.db, siege, MOI);
  });
  afterAll(() => t.drop());
  beforeEach(async () => {
    await t.owner.db.delete(mailConversations);
  });

  it('un mail : son auteur, l’heure qu’il a donnée, et une réponse dans le fil', async () => {
    const id = await ranger({});
    expect(await duFil(id)).toEqual({
      invites: [INES],
      confirme: '2027-01-07T09:00:00.000Z',
      reponse: { messageId: await idDe('m0'), objet: 'Re: Étude du site' },
      fiche: null,
    });
  });

  it('un formulaire de site : l’adresse à qui répondre ; mon dernier mail : ceux qui l’ont reçu', async () => {
    const demandeur = { nom: null, adresse: 'client@acme.example' };
    const id = await ranger({ repondreA: [demandeur], texte: 'Bonjour' });
    expect(await duFil(id)).toMatchObject({ invites: [demandeur], confirme: null });
    const paul = { nom: 'Paul Fictif', adresse: 'paul@acme.example' };
    await ranger(
      { repondreA: [demandeur], texte: 'Bonjour' },
      { de: { nom: 'Moi', adresse: MOI }, a: [INES, paul], emplacements: ['envoyes'] },
      { de: { nom: 'Moi', adresse: MOI }, a: [paul], emplacements: ['brouillons'] },
    );
    expect(await duFil(id)).toMatchObject({
      invites: [INES, paul],
      reponse: { messageId: await idDe('m1') },
    });
  });

  it('une conversation disparue : rien', async () => {
    expect(await duFil('00000000-0000-4000-8000-000000000001')).toBeNull();
  });

  it('une fiche : son adresse principale, ou rien si elle n’en a pas', async () => {
    const [acme] = await dans((tx) =>
      tx
        .insert(entreprises)
        .values({ instanceId: currentInstance, nom: 'Acme Fictive' })
        .returning(),
    );
    const [avec, sans] = await dans((tx) =>
      tx
        .insert(contacts)
        .values(
          ['Inès', 'Paul'].map((prenom) => ({
            instanceId: currentInstance,
            nom: `${prenom} Fictif`,
            prenom,
            nomFamille: 'Fictif',
            entrepriseId: acme!.id,
          })),
        )
        .returning(),
    );
    await dans((tx) =>
      tx.insert(contactEmails).values([
        { instanceId: currentInstance, contactId: avec!.id, email: 'autre@acme.example' },
        {
          instanceId: currentInstance,
          contactId: avec!.id,
          email: 'ines@acme.example',
          principal: true,
        },
      ]),
    );
    const [affaire] = await dans((tx) =>
      tx
        .insert(opportunites)
        .values({
          instanceId: currentInstance,
          titre: 'Affaire fictive',
          etape: 'Nouveau',
          entrepriseId: acme!.id,
        })
        .returning(),
    );
    const du = (id: string) => dans((tx) => departDuContact(tx, id));
    expect(await du(avec!.id)).toEqual({
      invites: [{ nom: 'Inès Fictif', adresse: 'ines@acme.example' }],
      confirme: null,
      reponse: null,
      fiche: null,
    });
    expect(await du(sans!.id)).toEqual({
      invites: [],
      confirme: null,
      reponse: null,
      fiche: {
        nom: 'Paul Fictif',
        liens: { contact: sans!.id, entreprise: acme!.id, affaire: affaire!.id },
      },
    });
    expect(await du('00000000-0000-4000-8000-000000000001')).toBeNull();
  });
});
