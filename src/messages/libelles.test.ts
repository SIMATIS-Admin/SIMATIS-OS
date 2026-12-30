import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { setupTestApp, type TestApp } from '../../test/database.js';
import { fabrique } from '../../test/transfert.js';
import { messageFictif } from '../../test/message-fictif.js';
import { withInstance } from '../db/context.js';
import type { Instance } from '../instances/schema.js';
import { createInstance } from '../instances/service.js';
import { rangerLibelles, rangerMessages, recalculer } from './copie.js';
import { colonne } from './lecture.js';
import { creerLibelle, modifierLibelle, NomRefuse, supprimerLibelle } from './libelles.js';
import { boiteDe, creerBoite } from './passage.js';
import { mailDossiers, mailLibelles } from './schema.js';

const MOI = 'moi@exemple.example';

describe('Libellés', () => {
  let t: TestApp;
  let siege: Instance;
  const dans = <T>(fn: Parameters<typeof withInstance<T>>[2]) =>
    withInstance(t.app.db, siege.id, fn);
  const creer = (nom: string, fond: string | null = null) =>
    dans((tx) => creerLibelle(tx, { nom, fond }));
  const affaireAvec = (entreprise: string) =>
    fabrique(t).insere(siege, 'opportunites', 'titre, etape, entreprise_id', [
      'Affaire fictive',
      'qualification',
      entreprise,
    ]);
  const vus = async () => (await dans((tx) => colonne(tx))).libelles;
  const noms = async () => (await vus()).map((l) => l.nom);
  // Ce que rend la boîte Infomaniak : un libellé par dossier.
  const relire = (...dossiers: string[]) =>
    dans(async (tx) =>
      rangerLibelles(
        tx,
        (await boiteDe(tx))!,
        dossiers.map((cle) => ({ cle, nom: cle, fond: null, encre: null })),
      ),
    );

  beforeAll(async () => {
    t = await setupTestApp();
    siege = await createInstance(t.owner.db, { slug: 'siege', nom: 'Siège', type: 'propre' });
  });
  beforeEach(async () => {
    await t.owner.pool.query('delete from mail_boites');
    await creerBoite(t.app.db, siege, MOI, 'infomaniak');
  });
  afterAll(() => t.drop());

  it('crée un libellé, relié d’office à l’entreprise du même nom', async () => {
    const acme = await fabrique(t).entreprise(siege, 'Acmé');
    await affaireAvec(acme);
    const { id } = await creer('  Clients /  Acme ', '#3f7cac');
    expect(await vus()).toMatchObject([
      { id, nom: 'Clients/Acme', fond: '#3f7cac', entreprise: { id: acme }, conversations: 0 },
    ]);
  });

  it('ne prend pas pour un client une entreprise sans affaire', async () => {
    await fabrique(t).entreprise(siege, 'Caisse fictive');
    await creer('Caisse fictive');
    await relire('Caisse fictive', 'Clients/Caisse fictive');
    expect((await vus()).map((l) => l.entreprise)).toEqual([null, null]);
  });

  it('refuse un nom vide, déjà pris, réservé, ou que la boîte ne saurait pas écrire', async () => {
    await creer('Presse');
    for (const nom of [
      ' / ',
      'presse',
      'INBOX',
      'Archives',
      'Corbeille',
      'Clients/Spam',
      'a*b',
      'a\\b',
      'x'.repeat(121),
    ])
      await expect(creer(nom), nom).rejects.toThrow(NomRefuse);
    expect(await noms()).toEqual(['Presse']);
  });

  it('renomme un libellé et ceux rangés dessous, sans toucher aux noms voisins', async () => {
    for (const nom of ['Clients', 'Clients/Acme', 'Clients anciens', 'Presse']) await creer(nom);
    const { id } = (await vus())[0]!;
    const renommer = (nom: string) => dans((tx) => modifierLibelle(tx, id, { nom }));
    expect(await renommer('Comptes')).toBe(true);
    expect(await noms()).toEqual(['Clients anciens', 'Comptes', 'Comptes/Acme', 'Presse']);
    await expect(renommer('presse')).rejects.toThrow(NomRefuse);
    await expect(renommer('Comptes/Tous')).rejects.toThrow(NomRefuse);
    // Changer seulement une majuscule n'est pas prendre le nom d'un autre.
    expect(await renommer('comptes')).toBe(true);
    expect(await noms()).toEqual(['Clients anciens', 'comptes', 'comptes/Acme', 'Presse']);
  });

  it('colore et relie sans renommer', async () => {
    const acme = await fabrique(t).entreprise(siege, 'Autre fictive');
    const { id } = await creer('Presse');
    await dans((tx) => modifierLibelle(tx, id, { fond: '#a4502f', entrepriseId: acme }));
    expect(await vus()).toMatchObject([{ fond: '#a4502f', entreprise: { id: acme } }]);
    await dans((tx) => modifierLibelle(tx, id, { entrepriseId: null }));
    expect(await vus()).toMatchObject([{ fond: '#a4502f', entreprise: null }]);
    const lignes = await dans((tx) => tx.select().from(mailLibelles));
    expect(lignes.map((l) => l.aPousserAt)).toEqual([null]);
  });

  it('supprime un libellé, garde ses mails, et ne le voit pas revenir du téléphone', async () => {
    await relire('Presse');
    await dans(async (tx) => {
      const boite = (await boiteDe(tx))!;
      await tx.insert(mailDossiers).values({
        instanceId: siege.id,
        boiteId: boite.id,
        chemin: 'Presse',
        nom: 'Presse',
        usage: 'libelle',
      });
      const lus = [messageFictif('a', { libelles: ['Presse'] })];
      await recalculer(tx, boite, await rangerMessages(tx, boite, lus, new Date()));
    });
    const l = (await vus())[0]!;
    expect(l.conversations).toBe(1);
    expect(await dans((tx) => supprimerLibelle(tx, l.id))).toBe(true);
    await relire('Presse');
    expect(await noms()).toEqual([]);
    expect(await t.owner.pool.query('select 1 from mail_messages')).toMatchObject({ rowCount: 1 });
    // Recréé, il reprend son dossier.
    await creer('Presse');
    expect(await dans((tx) => tx.select().from(mailLibelles))).toMatchObject([
      { nom: 'Presse', cle: 'Presse' },
    ]);
  });

  it('adopte le dossier du même nom apparu au téléphone, au lieu d’un second libellé', async () => {
    const { id } = await creer('Presse', '#3f7cac');
    await relire('presse');
    expect(await vus()).toMatchObject([{ id, nom: 'Presse', fond: '#3f7cac' }]);
  });
});
