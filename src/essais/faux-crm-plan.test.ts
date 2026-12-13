import { creerClient, relaisSimule } from 'os-agents-relay';
import type { Client } from 'os-agents-relay';
import { beforeEach, describe, expect, it } from 'vitest';
import { messageRetrait, messagesInstantane, lireRetourRecu } from '../plan-action/miroir.js';
import { creerFauxCrm } from './faux-crm-plan.js';

// Tout est fictif : un « OS » et un « CRM client » reliés par le relais simulé du kit.
const PLAN = '00000000-0000-4000-8000-000000000500';
const ACTION = '00000000-0000-4000-8000-000000000001';
const action = (avancement: number) => ({
  id: ACTION,
  chantierId: 'c1',
  parentId: null,
  ref: '1.1',
  titre: 'Écrire l’offre',
  livrable: null,
  debut: '2027-03-01',
  fin: '2027-04-01',
  continue: false,
  statut: 'en_cours',
  avancement,
  roles: ['R'],
  signalable: true,
});
const contenu = (avancement: number, plus = 0) => ({
  plan: { titre: 'Plan fictif', statut: 'valide', demarrage: '2027-03-01' },
  personne: { libelle: 'Responsable', profil: 'membre' as const },
  chantiers: [{ id: 'c1', numero: 1, titre: 'Offre' }],
  actions: [
    ...Array.from({ length: plus }, (_, i) => ({
      ...action(avancement),
      id: `00000000-0000-4000-8000-0000000002${String(i).padStart(2, '0')}`,
      ref: `2.${i}`,
    })),
    {
      id: ACTION,
      chantierId: 'c1',
      parentId: null,
      ref: '1.1',
      titre: 'Écrire l’offre',
      livrable: null,
      debut: '2027-03-01',
      fin: '2027-04-01',
      continue: false,
      statut: 'en_cours',
      avancement,
      roles: ['R'],
      signalable: true,
    },
  ],
  responsabilites: [{ actionId: ACTION, acteur: 'Responsable', role: 'R' }],
  jalons: [],
  indicateurs: [],
  propositions: [],
});

describe('Faux CRM client du plan d’action (essai)', () => {
  let os: Client;
  let crm: ReturnType<typeof creerFauxCrm>;
  let connexion: string;

  beforeEach(async () => {
    const relais = relaisSimule({ url: 'https://relais.exemple', cle: 'cle-fictive' });
    const racine = creerClient({ url: relais.url, fetch: relais.fetch });
    const insc = await racine.inscrire({ nom: 'OS fictif', cle_inscription: 'cle-fictive' });
    os = creerClient({ url: relais.url, noeud: insc.id, secret: insc.secret, fetch: relais.fetch });
    const invitation = await os.inviter();
    const client = creerClient({ url: relais.url, fetch: relais.fetch });
    const rejoint = await client.rejoindre({ lien: invitation.lien, nom: 'CRM client fictif' });
    connexion = rejoint.connexion.id;
    crm = creerFauxCrm({ client, connexion });
  });

  const envoyer = async (corps: ReturnType<typeof messageRetrait>) =>
    os.envoyer({ connexion, type: 'message', corps });
  const publier = (avancement: number, publieLe: string, tailleMax?: number, plus = 0) =>
    messagesInstantane({
      planId: PLAN,
      refClient: 'u-1',
      publieLe,
      empreinte: `e${avancement}`.padEnd(64, '0'),
      contenu: contenu(avancement, plus),
      ...(tailleMax ? { tailleMax } : {}),
    });

  it('garde la copie reçue, et la remplace par la plus récente seulement', async () => {
    for (const m of publier(30, '2027-03-10T12:00:00.000Z')) await envoyer(m);
    expect(await crm.relever()).toBe(1);
    expect(crm.copie(PLAN, 'u-1')?.contenu.actions[0]?.avancement).toBe(30);

    for (const m of publier(60, '2027-03-11T12:00:00.000Z')) await envoyer(m);
    await crm.relever();
    expect(crm.copie(PLAN, 'u-1')?.contenu.actions[0]?.avancement).toBe(60);

    // Un instantané plus ancien arrivé en retard ne remplace rien.
    for (const m of publier(10, '2027-03-09T12:00:00.000Z')) await envoyer(m);
    await crm.relever();
    expect(crm.copie(PLAN, 'u-1')?.contenu.actions[0]?.avancement).toBe(60);
  });

  it('n’affiche rien tant que toutes les parties d’un instantané ne sont pas arrivées', async () => {
    const parties = publier(40, '2027-03-12T12:00:00.000Z', 900, 6);
    expect(parties.length).toBeGreaterThan(1);
    await envoyer(parties[0]!);
    await crm.relever();
    expect(crm.copie(PLAN, 'u-1')).toBeUndefined();
    for (const m of parties.slice(1)) await envoyer(m);
    await crm.relever();
    expect(crm.copie(PLAN, 'u-1')?.contenu.actions[0]?.avancement).toBe(40);
  });

  it('efface la copie quand l’OS retire l’accès', async () => {
    for (const m of publier(30, '2027-03-10T12:00:00.000Z')) await envoyer(m);
    await crm.relever();
    await envoyer(messageRetrait({ planId: PLAN, refClient: 'u-1' }));
    await crm.relever();
    expect(crm.copie(PLAN, 'u-1')).toBeUndefined();
    expect(crm.journal.some((l) => /retrait/i.test(l))).toBe(true);
  });

  it('envoie un avancement et une proposition dans le format que l’OS accepte', async () => {
    await crm.signalerAvancement({
      planId: PLAN,
      personne: 'u-1',
      actionId: ACTION,
      statut: 'en_cours',
      avancement: 55,
    });
    await crm.proposerDate({
      planId: PLAN,
      personne: 'u-1',
      actionId: ACTION,
      nouvelleFin: '2027-05-20',
      motif: 'Fournisseur en retard',
    });
    const { enveloppes } = await os.boite();
    const retours = enveloppes
      .filter((e) => e.type === 'message')
      .map((e) => lireRetourRecu(e.corps as Parameters<typeof lireRetourRecu>[0]));
    expect(retours).toHaveLength(2);
    expect(retours.every((r) => r.ok)).toBe(true);
    expect(retours.map((r) => (r.ok ? r.retour.type : null))).toEqual([
      'avancement',
      'proposition',
    ]);
  });
});
