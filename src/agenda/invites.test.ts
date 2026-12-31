import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { setupTestApp, type TestApp } from '../../test/database.js';
import { messageFictif } from '../../test/message-fictif.js';
import { contacts, entreprises } from '../crm/schema.js';
import type { Tx } from '../db.js';
import { withInstance } from '../db/context.js';
import type { Instance } from '../instances/schema.js';
import { createInstance } from '../instances/service.js';
import { rangerMessages, recalculer } from '../messages/copie.js';
import { boiteDe, creerBoite } from '../messages/passage.js';
import { evenementFictif } from '../../test/evenement-fictif.js';
import { decrireInvites } from './invites.js';
import { agendaEvenements, agendas } from './schema.js';

const CLAIRE = 'claire@boreal.example';

describe('Ce que l’OS sait des personnes à inviter', () => {
  let t: TestApp;
  let siege: Instance;
  const tx = <T>(fn: (x: Tx) => Promise<T>) => withInstance(t.app.db, siege.id, fn);
  const decrire = (...adresses: string[]) => tx((x) => decrireInvites(x, adresses));

  beforeAll(async () => {
    t = await setupTestApp();
    siege = await createInstance(t.owner.db, { slug: 'siege', nom: 'Siège', type: 'propre' });
    await creerBoite(t.app.db, siege, 'moi@exemple.example');
    await tx(async (x) => {
      const [e] = await x
        .insert(entreprises)
        .values({ instanceId: siege.id, nom: 'Boréal Fictive' })
        .returning();
      await x.insert(contacts).values({
        instanceId: siege.id,
        nom: 'DUMONT Claire',
        prenom: 'Claire',
        nomFamille: 'Dumont',
        email: CLAIRE,
        entrepriseId: e!.id,
      });
      const boite = (await boiteDe(x))!;
      const de = { nom: 'Claire Dumont', adresse: CLAIRE };
      const autre = { nom: 'FICTIF Hugo', adresse: 'hugo@verdance.example' };
      const mails = [
        messageFictif('a', { de, objet: 'Liste des clients', recuLe: new Date('2026-12-01') }),
        messageFictif('b', {
          de,
          objet: 'RE: Re : Date de la réunion',
          recuLe: new Date('2026-12-02'),
        }),
        messageFictif('c', { de, objet: 'Fwd: liste des clients', recuLe: new Date('2026-12-03') }),
        ...[
          'Accepté : Point fictif',
          'Acceptée : Point fictif',
          'Évènement accepté : Point fictif',
          'claire@boreal.example a accepté l’invitation : Point fictif',
        ].map((objet, n) => messageFictif(`d${n}`, { de, objet, recuLe: new Date('2026-12-04') })),
        messageFictif('e', { de, objet: '', recuLe: new Date('2026-12-05') }),
        messageFictif('f', { de: autre, objet: 'Autre sujet', recuLe: new Date('2026-12-06') }),
      ];
      await recalculer(x, boite, await rangerMessages(x, boite, mails, new Date()));
    });
  });
  afterAll(() => t.drop());

  it('le prénom et l’entreprise de la fiche, les sujets en cours', async () => {
    expect(await decrire('CLAIRE@boreal.example')).toEqual({
      gens: [
        { adresse: CLAIRE, nom: 'Claire Dumont', prenom: 'Claire', entreprise: 'Boréal Fictive' },
      ],
      themes: ['liste des clients', 'Date de la réunion'],
    });
  });

  it('l’entreprise comme Marc l’écrit dans son dernier titre', async () => {
    await tx(async (x) => {
      const [a] = await x
        .insert(agendas)
        .values({
          instanceId: siege.id,
          sorte: 'moi',
          fournisseur: 'infomaniak',
          cle: 'marc',
          nom: 'Marc',
          droits: 'modification',
        })
        .returning();
      const titres = ['P - boreal fictive x SIMATIS', 'V - BORÉAL Fictive x SIMATIS - Bilan'];
      await x.insert(agendaEvenements).values(
        [...titres, 'V - Boréalis x SIMATIS'].map((titre, n) => ({
          ...evenementFictif(`e${n}`, { titre, debut: new Date(`2027-01-1${n}T09:00:00Z`) }),
          instanceId: siege.id,
          agendaId: a!.id,
          eventId: `e${n}`,
        })),
      );
    });
    expect((await decrire(CLAIRE)).gens[0]!.entreprise).toBe('BORÉAL Fictive');
    await tx((x) => x.delete(agendas));
  });

  it('sans fiche : le nom vu dans les mails ; inconnue : rien d’inventé', async () => {
    expect(await decrire('hugo@verdance.example', 'inconnu@ailleurs.example')).toEqual({
      gens: [
        { adresse: 'hugo@verdance.example', nom: 'FICTIF Hugo', prenom: 'Hugo', entreprise: null },
        { adresse: 'inconnu@ailleurs.example', nom: null, prenom: null, entreprise: null },
      ],
      themes: ['Autre sujet'],
    });
    expect(await decrire()).toEqual({ gens: [], themes: [] });
  });
});
