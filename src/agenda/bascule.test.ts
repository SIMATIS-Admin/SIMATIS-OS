import { and, eq, isNull } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { setupTestApp, type TestApp } from '../../test/database.js';
import { agendaFictif, evenementFictif, fausseSource } from '../../test/evenement-fictif.js';
import { rendezVous } from '../crm/schema.js';
import { withInstance } from '../db/context.js';
import type { Instance } from '../instances/schema.js';
import { createInstance } from '../instances/service.js';
import { manquants } from './bascule.js';
import { passageAgenda } from './copie.js';
import { lireEvenements, listerAgendas } from './lecture.js';
import { agendas } from './schema.js';
import type { EvenementLu } from './types.js';

const MAINTENANT = new Date('2027-01-10T08:00:00Z');
const plusTard = (minutes: number) => new Date(MAINTENANT.getTime() + minutes * 60_000);
const jour = (n: number, heure = 9) => new Date(Date.UTC(2027, 0, n, heure));
const [PRINCIPAL, COPIE, PERSO] = ['/c/AB1/un/', '/c/AB1/copie/', '/c/AB1/perso/'];

describe('Passer de Google à Infomaniak', () => {
  let t: TestApp;
  let siege: Instance;
  let mandat: Instance;
  let g: ReturnType<typeof fausseSource>;
  let k: ReturnType<typeof fausseSource>;

  const dans = <T>(fn: Parameters<typeof withInstance<T>>[2], i = siege) =>
    withInstance(t.app.db, i.id, fn);
  const passer = (f: typeof g, quand = MAINTENANT, i = siege, suivis = ['moi@exemple.example']) =>
    passageAgenda(t.app.db, i, f.source, { maintenant: quand, suivis });
  const lire = (i = siege) =>
    dans(
      (tx) =>
        lireEvenements(tx, { du: jour(1, 0), au: jour(31, 0), agendas: 'suivis', pilote: true }),
      i,
    );
  const vus = (i = siege) => dans(listerAgendas, i);
  const chezGoogle = (...e: EvenementLu[]) =>
    g.contenu.set('moi@exemple.example', { evenements: e });
  // L'import n'emporte ni les invités, ni la réponse, ni la marque de l'OS.
  const importe = (e: EvenementLu, plus: Partial<EvenementLu> = {}): EvenementLu => ({
    ...e,
    cle: `${COPIE}${e.cle}.ics`,
    organisateur: null,
    invites: [],
    maReponse: null,
    idOs: null,
    lien: null,
    ...plus,
  });

  const reunion = evenementFictif('g1', {
    organisateur: 'zoe@acme.example',
    invites: [{ adresse: 'zoe@acme.example', nom: 'Zoé', reponse: 'oui' }],
    maReponse: 'oui',
  });
  const refusee = evenementFictif('g2', { debut: jour(13), maReponse: 'non' });
  const occurrence = evenementFictif('g3', {
    debut: jour(14),
    uid: 'serie@acme.example',
    occurrence: '2027-01-14T09:00:00.000Z',
  });
  const deLOs = evenementFictif('g4', { debut: jour(15), idOs: 'os:1' });

  beforeAll(async () => {
    t = await setupTestApp();
    siege = await createInstance(t.owner.db, { slug: 'siege', nom: 'Siège', type: 'propre' });
    mandat = await createInstance(t.owner.db, { slug: 'mandat', nom: 'Mandat', type: 'mandat' });
  });
  afterAll(() => t.drop());
  beforeEach(async () => {
    await t.owner.db.delete(agendas);
    await t.owner.db.delete(rendezVous);
    g = fausseSource();
    g.etat.agendas = [
      agendaFictif('moi@exemple.example', { nom: 'Marc', principal: true }),
      agendaFictif('equipe', { nom: 'Équipe' }),
      agendaFictif('perso', { nom: 'Perso' }),
    ];
    chezGoogle(reunion, refusee, occurrence, deLOs);
    k = fausseSource('infomaniak');
    k.etat.agendas = [
      agendaFictif(PRINCIPAL, { nom: 'Mon agenda', principal: true }),
      agendaFictif(COPIE, { nom: 'Copie Google' }),
      agendaFictif(PERSO, { nom: 'Perso' }),
    ];
    k.contenu.set(COPIE, {
      evenements: [reunion, refusee, occurrence, deLOs].map((e) => importe(e)),
    });
  });

  it('chaque rendez-vous garde son identifiant, ses invités et la réponse de Marc', async () => {
    await passer(g);
    const avant = await lire();
    expect(avant.map((e) => e.id)).toEqual(['g1', 'g3', 'os:1']);
    await passer(k, plusTard(5));
    // Et les relevés suivants n'y reviennent pas.
    for (const minutes of [5, 10]) {
      await passer(k, plusTard(minutes));
      const apres = await lire();
      expect(apres.map((e) => e.id)).toEqual(['g1', 'g3', 'os:1']);
      expect(apres[0]?.participants).toEqual(['zoe@acme.example']);
    }
  });

  it('identifiant changé par l’import : même titre et mêmes heures suffisent', async () => {
    const double = [
      evenementFictif('d1', { debut: jour(16), titre: 'Deux fois' }),
      evenementFictif('d2', { debut: jour(16), titre: 'Deux fois' }),
    ];
    chezGoogle(reunion, deLOs, ...double);
    await passer(g);
    k.contenu.set(COPIE, {
      evenements: [
        importe(reunion, { uid: 'neuf-1' }),
        importe(deLOs, { uid: 'neuf-2' }),
        importe(double[0]!, { uid: 'neuf-3' }),
        importe(double[1]!, { uid: 'neuf-4' }),
      ],
    });
    await passer(k, plusTard(5));
    const apres = await lire();
    expect(apres.slice(0, 2).map((e) => e.id)).toEqual(['g1', 'os:1']);
    expect(apres[0]?.participants).toEqual(['zoe@acme.example']);
    // Deux événements jumeaux ne prennent pas le même identifiant.
    expect(new Set(apres.map((e) => e.id)).size).toBe(4);
    // Déplacé ensuite sur le téléphone, il garde l'identifiant repris.
    k.contenu.set(COPIE, { evenements: [importe(reunion, { uid: 'neuf-1', debut: jour(20) })] });
    await passer(k, plusTard(10));
    expect((await lire()).map((e) => [e.id, e.debut])).toEqual([['g1', jour(20)]]);
  });

  it('les agendas : le principal compte, celui qui porte les rendez-vous aussi, les choix suivent', async () => {
    await passer(g);
    await dans((tx) =>
      tx
        .update(agendas)
        .set({ affiche: false, couleurChoisie: '#c0392b', nomChoisi: 'À moi' })
        .where(and(eq(agendas.instanceId, siege.id), eq(agendas.cle, 'perso'))),
    );
    await passer(k, plusTard(5));
    expect((await vus()).map((a) => [a.nom, a.suivi, a.affiche, a.couleur])).toEqual([
      ['Mon agenda', true, true, '#1f3a68'],
      ['À moi', false, false, '#c0392b'],
      ['Copie Google', true, true, '#1f3a68'],
    ]);
    // Marc décoche la copie : le relevé suivant ne la recoche pas.
    await dans((tx) => tx.update(agendas).set({ suivi: false }).where(eq(agendas.cle, COPIE)));
    await passer(k, plusTard(10));
    expect((await vus()).filter((a) => a.suivi).map((a) => a.nom)).toEqual(['Mon agenda']);
  });

  it('coupure au milieu : Google sert encore, le passage suivant finit', async () => {
    await passer(g);
    k.contenu.set(PERSO, new Error('Infomaniak 503'));
    await passer(k, plusTard(5));
    expect((await lire()).map((e) => e.id)).toEqual(['g1', 'g3', 'os:1']);
    const restants = async () =>
      (
        await dans((tx) =>
          tx
            .select({ fournisseur: agendas.fournisseur })
            .from(agendas)
            .where(and(eq(agendas.instanceId, siege.id), isNull(agendas.supprimeLe))),
        )
      ).map((a) => a.fournisseur);
    expect(await restants()).toContain('google');
    k.contenu.set(PERSO, { evenements: [] });
    await passer(k, plusTard(10));
    expect(new Set(await restants())).toEqual(new Set(['infomaniak']));
    expect((await lire()).map((e) => e.id)).toEqual(['g1', 'g3', 'os:1']);
  });

  it('ce qui n’a pas été recopié est annoncé, et sa fiche reste', async () => {
    const oublie = evenementFictif('g5', { debut: jour(21), titre: 'Ajouté depuis' });
    const passe = evenementFictif('g6', { debut: jour(5), titre: 'Déjà passé' });
    chezGoogle(reunion, oublie, passe);
    await passer(g);
    expect(await dans((tx) => manquants(tx, MAINTENANT))).toEqual({ n: 0, premiers: [] });
    await dans((tx) =>
      tx.insert(rendezVous).values({
        instanceId: siege.id,
        eventId: 'g5',
        titre: 'Ajouté depuis',
        debut: jour(21),
        fin: jour(21, 10),
        statut: 'rdv',
      }),
    );
    k.contenu.set(COPIE, { evenements: [importe(reunion)] });
    await passer(k, plusTard(5));
    expect(await dans((tx) => manquants(tx, MAINTENANT))).toEqual({
      n: 1,
      premiers: [{ titre: 'Ajouté depuis', debut: jour(21) }],
    });
    expect(await t.owner.db.$count(rendezVous)).toBe(1);
    // Recopié, puis supprimé exprès chez Infomaniak : il ne manque plus.
    k.contenu.set(COPIE, { evenements: [importe(reunion), importe(oublie)] });
    await passer(k, plusTard(10));
    k.contenu.set(COPIE, { evenements: [importe(reunion)] });
    await passer(k, plusTard(15));
    expect((await dans((tx) => manquants(tx, MAINTENANT))).n).toBe(0);
  });

  it('un rendez-vous de l’OS supprimé ensuite sur le téléphone est bien retiré', async () => {
    await dans((tx) =>
      tx.insert(rendezVous).values({
        instanceId: siege.id,
        eventId: 'os:1',
        titre: 'Point g4',
        debut: jour(15),
        fin: jour(15, 10),
        statut: 'rdv',
      }),
    );
    await passer(g);
    await passer(k, plusTard(5));
    k.contenu.set(COPIE, { evenements: [importe(reunion)] });
    await passer(k, plusTard(10));
    expect((await t.owner.db.select().from(rendezVous))[0]?.statut).toBe('ignore');
  });

  it('retour à Google : ses agendas, ses choix et ses identifiants', async () => {
    await passer(g);
    await passer(k, plusTard(5));
    chezGoogle(reunion, occurrence);
    await passer(g, plusTard(10));
    expect((await vus()).map((a) => [a.nom, a.suivi])).toEqual([
      ['Marc', true],
      ['Équipe', false],
      ['Perso', false],
    ]);
    expect((await lire()).map((e) => e.id)).toEqual(['g1', 'g3']);
  });

  it('mandat : seul l’agenda principal est copié, les autres attendent un choix', async () => {
    await passer(g, MAINTENANT, mandat);
    k.contenu.set(PRINCIPAL, { evenements: [importe(reunion)] });
    await passer(k, plusTard(5), mandat);
    expect((await vus(mandat)).filter((a) => a.suivi).map((a) => a.nom)).toEqual(['Mon agenda']);
    expect((await lire(mandat)).map((e) => e.id)).toEqual(['g1']);
    expect(k.demandes.map((d) => d.agenda)).toEqual([PRINCIPAL]);
  });
});
