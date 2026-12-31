import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { setupTestApp, type TestApp } from '../../test/database.js';
import { fabrique } from '../../test/transfert.js';
import { withInstance } from '../db/context.js';
import type { Instance } from '../instances/schema.js';
import { createInstance } from '../instances/service.js';
import { rangerLibelles } from './copie.js';
import { colonne } from './lecture.js';
import { creerLibelle, modifierLibelle, NomRefuse } from './libelles.js';
import { boiteDe, creerBoite } from './passage.js';
import { creerSection, modifierSection, ordonnerSections, supprimerSection } from './sections.js';

describe('Sections de la colonne', () => {
  let t: TestApp;
  let siege: Instance;
  let autre: Instance;
  const dans = <T>(fn: Parameters<typeof withInstance<T>>[2], instance = siege) =>
    withInstance(t.app.db, instance.id, fn);
  const lue = () => dans((tx) => colonne(tx));
  // Chaque section, et ce qu'elle contient.
  const rangement = async () => {
    const { sections, libelles } = await lue();
    return sections.map((s) => [
      s.nom,
      ...libelles.filter((l) => l.sectionId === s.id).map((l) => l.nom),
    ]);
  };
  const section = async (nom: string) => (await lue()).sections.find((s) => s.nom === nom)!.id;
  const libelle = (nom: string, sectionId?: string) =>
    dans((tx) => creerLibelle(tx, { nom, fond: null, sectionId }));
  const ajouter = (nom: string, apres?: string) => dans((tx) => creerSection(tx, { nom, apres }));

  beforeAll(async () => {
    t = await setupTestApp();
    siege = await createInstance(t.owner.db, { slug: 'siege', nom: 'Siège', type: 'propre' });
    autre = await createInstance(t.owner.db, { slug: 'autre', nom: 'Autre', type: 'propre' });
    const acme = await fabrique(t).entreprise(siege, 'Acme');
    await fabrique(t).insere(siege, 'opportunites', 'titre, etape, entreprise_id', [
      'Affaire fictive',
      'qualification',
      acme,
    ]);
  });
  beforeEach(async () => {
    await t.owner.pool.query('delete from mail_boites');
    await creerBoite(t.app.db, siege, 'moi@exemple.example', 'infomaniak');
  });
  afterAll(() => t.drop());

  it('ouvre une boîte neuve avec Clients, Autres, et Archives pliée', async () => {
    expect((await lue()).sections).toMatchObject([
      { nom: 'Clients', role: 'clients', pliee: false },
      { nom: 'Autres', role: 'autres', pliee: false },
      { nom: 'Archives', role: 'archives', pliee: true },
    ]);
    // Rebrancher la même boîte ne rend pas une section supprimée.
    await dans(async (tx) => supprimerSection(tx, (await colonne(tx)).sections[2]!.id));
    await creerBoite(t.app.db, siege, 'moi@exemple.example', 'infomaniak');
    expect(await rangement()).toEqual([['Clients'], ['Autres']]);
  });

  it('range d’office un client sous « Clients », le reste sous « Autres »', async () => {
    await libelle('Acme');
    await libelle('Presse');
    await dans(async (tx) =>
      rangerLibelles(
        tx,
        (await boiteDe(tx))!,
        ['Clients/Acme', 'Banque'].map((cle) => ({ cle, nom: cle, fond: null, encre: null })),
      ),
    );
    expect(await rangement()).toEqual([
      ['Clients', 'Acme', 'Clients/Acme'],
      ['Autres', 'Banque', 'Presse'],
      ['Archives'],
    ]);
  });

  it('déplace un libellé sans défaire son lien au client', async () => {
    const { id } = await libelle('Acme');
    const deplacer = async (sectionId: string) =>
      dans((tx) => modifierLibelle(tx, id, { sectionId }));
    expect(await deplacer(await section('Archives'))).toBe(true);
    expect(await rangement()).toEqual([['Clients'], ['Autres'], ['Archives', 'Acme']]);
    expect((await lue()).libelles[0]!.entreprise).toMatchObject({ nom: 'Acme' });
    // Un nouveau relevé de la boîte le laisse où il est.
    await dans(async (tx) =>
      rangerLibelles(tx, (await boiteDe(tx))!, [
        { cle: 'Acme', nom: 'Acme', fond: null, encre: null },
      ]),
    );
    expect(await rangement()).toEqual([['Clients'], ['Autres'], ['Archives', 'Acme']]);
    expect(await deplacer('00000000-0000-4000-8000-000000000000')).toBe(false);
  });

  it('crée une section sous une autre, ou tout en bas, et la renomme', async () => {
    const { id } = await ajouter('Fournisseurs', await section('Clients'));
    await ajouter('  Plus   tard ');
    expect((await rangement()).flat()).toEqual([
      'Clients',
      'Fournisseurs',
      'Autres',
      'Archives',
      'Plus tard',
    ]);
    await libelle('Presse', id);
    await dans((tx) => modifierSection(tx, id, { nom: 'Prestataires', pliee: true }));
    expect((await rangement())[1]).toEqual(['Prestataires', 'Presse']);
    expect((await lue()).sections[1]).toMatchObject({ pliee: true, role: null });
    // Changer seulement une majuscule n'est pas prendre le nom d'une autre.
    await dans((tx) => modifierSection(tx, id, { nom: 'prestataires' }));
    for (const nom of [' ', 'clients', 'x'.repeat(61)])
      await expect(ajouter(nom), nom).rejects.toThrow(NomRefuse);
    await expect(dans((tx) => modifierSection(tx, id, { nom: 'AUTRES' }))).rejects.toThrow(
      NomRefuse,
    );
  });

  it('réordonne, en gardant une section que l’écran ne connaissait pas encore', async () => {
    const [clients, autres, archives] = (await lue()).sections.map((s) => s.id);
    await ajouter('Venue d’ailleurs');
    await dans((tx) => ordonnerSections(tx, [archives!, autres!, clients!]));
    expect((await rangement()).flat()).toEqual([
      'Archives',
      'Autres',
      'Clients',
      'Venue d’ailleurs',
    ]);
  });

  it('supprime une section en rendant ses libellés à « Autres », qui reste', async () => {
    await libelle('Acme');
    const clients = await section('Clients');
    expect(await dans((tx) => supprimerSection(tx, clients))).toBe(true);
    expect(await dans((tx) => supprimerSection(tx, clients))).toBe(false);
    expect(await rangement()).toEqual([['Autres', 'Acme'], ['Archives']]);
    const autres = await section('Autres');
    expect(await dans((tx) => supprimerSection(tx, autres))).toBe(false);
    // Sans section des clients, un client neuf va aussi sous « Autres ».
    await libelle('Clients/Acme');
    expect(await rangement()).toEqual([['Autres', 'Acme', 'Clients/Acme'], ['Archives']]);
  });

  it('ne touche pas aux sections d’un autre espace', async () => {
    const id = await section('Clients');
    const { id: presse } = await libelle('Presse');
    await creerBoite(t.app.db, autre, 'autre@exemple.example', 'infomaniak');
    const la = await dans((tx) => colonne(tx), autre);
    expect(await dans((tx) => modifierSection(tx, id, { nom: 'Pris' }), autre)).toBe(false);
    expect(await dans((tx) => supprimerSection(tx, id), autre)).toBe(false);
    expect(await dans((tx) => modifierLibelle(tx, presse, { sectionId: la.sections[0]!.id }))).toBe(
      false,
    );
    expect((await rangement()).flat()).toEqual(['Clients', 'Autres', 'Presse', 'Archives']);
  });
});
