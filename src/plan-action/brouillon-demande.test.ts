import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { setupTestApp, type TestApp } from '../../test/database.js';
import { entreprises } from '../crm/schema.js';
import { withInstance } from '../db/context.js';
import { diagnosticProjets } from '../diagnostic/schema.js';
import type { Instance } from '../instances/schema.js';
import { createInstance, setModule } from '../instances/service.js';
import {
  annulerBrouillon,
  brouillonsAPreparer,
  demanderBrouillon,
  poserBrouillon,
} from './brouillon-demande.js';
import type { PropositionPlan } from './brouillon.js';
import { ajouterElement } from './elements.js';
import { createPlan, getPlanComplet, PlanInvalide, updatePlan } from './service.js';

describe("Plan d'action : premier jet demandé à Claude", () => {
  let t: TestApp;
  let simatis: Instance;
  let mandat: Instance;
  let entrepriseId: string;
  let sansDiagnostic: string;
  const db = () => t.app.db;

  beforeAll(async () => {
    t = await setupTestApp();
    await createInstance(t.owner.db, { slug: 'bd-a', nom: 'A', type: 'propre' });
    simatis = await setModule(t.owner.db, 'bd-a', 'plan-action', true);
    await createInstance(t.owner.db, { slug: 'bd-m', nom: 'M', type: 'mandat' });
    mandat = await setModule(t.owner.db, 'bd-m', 'plan-action', true);
    const ent = async (nom: string) =>
      (
        await t.owner.db
          .insert(entreprises)
          .values({ instanceId: simatis.id, nom })
          .returning({ id: entreprises.id })
      )[0]!.id;
    entrepriseId = await ent('Entreprise Fictive A');
    sansDiagnostic = await ent('Entreprise Fictive B');
    await t.owner.db.insert(diagnosticProjets).values({
      instanceId: simatis.id,
      entrepriseId,
      nom: 'Diagnostic fictif',
      activite: 'Bureau d’études fictif',
      contexte: 'Équipe commerciale de trois personnes, pipeline peu suivi.',
      revue: { conclusion: { proposition: 'Installer un rituel hebdomadaire' } },
    });
  });
  afterAll(async () => {
    await t.drop();
  });

  const commercial = (entreprise = entrepriseId) =>
    createPlan(db(), simatis, {
      titre: 'Plan commercial fictif',
      nature: 'commercial',
      entrepriseId: entreprise,
      demarrage: '2027-01-04',
    });
  const formel = () => createPlan(db(), mandat, { titre: 'Plan formel fictif', nature: 'formel' });
  const propose: PropositionPlan = {
    acteurs: [{ nom: 'Consultant', camp: 'simatis' }],
    chantiers: [
      {
        titre: 'Rituel',
        actions: [
          {
            titre: 'Point hebdomadaire',
            debutMois: 1,
            continue: true,
            responsables: [{ acteur: 'Consultant', role: 'R' }],
          },
        ],
      },
    ],
  };
  const etat = async (inst: Instance, id: string) =>
    (await getPlanComplet(db(), inst, id)).plan.brouillon;

  it('enregistre la demande depuis le diagnostic de l’entreprise', async () => {
    const p = await commercial();
    await demanderBrouillon(db(), simatis, p.id, {
      source: 'diagnostic',
      consigne: 'Plutôt sur un an',
    });
    expect(await etat(simatis, p.id)).toMatchObject({
      statut: 'demandee',
      source: 'diagnostic',
      consigne: 'Plutôt sur un an',
    });
  });

  it('refuse sans diagnostic, sans texte, hors commercial pour un diagnostic, plan non vide ou figé', async () => {
    const p = await commercial(sansDiagnostic);
    await expect(demanderBrouillon(db(), simatis, p.id, { source: 'diagnostic' })).rejects.toThrow(
      'Aucun diagnostic trouvé pour cette entreprise',
    );
    await expect(demanderBrouillon(db(), simatis, p.id, { source: 'notes' })).rejects.toThrow(
      'Collez les notes',
    );
    const f = await formel();
    await expect(demanderBrouillon(db(), mandat, f.id, { source: 'diagnostic' })).rejects.toThrow(
      'Le diagnostic se lit depuis le plan commercial',
    );
    await ajouterElement(db(), mandat, f.id, 'chantiers', { titre: 'Déjà là' });
    await expect(
      demanderBrouillon(db(), mandat, f.id, { source: 'notes', texte: 'Des notes de réunion.' }),
    ).rejects.toThrow('Le plan contient déjà du travail');
    const figee = await commercial();
    await updatePlan(db(), simatis, figee.id, { statut: 'valide' });
    await updatePlan(db(), simatis, figee.id, { statut: 'envoye' });
    await expect(
      demanderBrouillon(db(), simatis, figee.id, { source: 'notes', texte: 'Des notes.' }),
    ).rejects.toBeInstanceOf(PlanInvalide);
  });

  it('une demande déjà en cours n’est pas doublée ; on peut l’annuler', async () => {
    const f = await formel();
    await demanderBrouillon(db(), mandat, f.id, {
      source: 'notes',
      texte: 'Première version des notes.',
    });
    const avant = await etat(mandat, f.id);
    await demanderBrouillon(db(), mandat, f.id, { source: 'notes', texte: 'Autre texte ignoré.' });
    expect(await etat(mandat, f.id)).toEqual(avant);
    await annulerBrouillon(db(), mandat, f.id);
    expect(await etat(mandat, f.id)).toBeNull();
  });

  it('prépare le travail de Claude : contexte du diagnostic ou notes, jamais plus que demandé', async () => {
    const p = await commercial();
    await demanderBrouillon(db(), simatis, p.id, { source: 'diagnostic' });
    const f = await formel();
    await demanderBrouillon(db(), mandat, f.id, {
      source: 'notes',
      texte: 'Notes de visio fictives.',
    });
    const [attente, attenteMandat] = await Promise.all([
      withInstance(db(), simatis.id, (tx) => brouillonsAPreparer(tx)),
      withInstance(db(), mandat.id, (tx) => brouillonsAPreparer(tx)),
    ]);
    const a = attente.find((x) => x.id === p.id)!;
    expect(a).toMatchObject({
      titre: 'Plan commercial fictif',
      nature: 'commercial',
      source: 'diagnostic',
    });
    expect(a.contexte).toContain('trois personnes');
    expect(a.contexte).toContain('rituel hebdomadaire');
    const b = attenteMandat.find((x) => x.id === f.id)!;
    expect(b.contexte).toBe('Notes de visio fictives.');
    expect(attenteMandat.map((x) => x.id)).not.toContain(p.id);
  });

  it('un retour valide remplit le plan et efface la demande', async () => {
    const f = await formel();
    await demanderBrouillon(db(), mandat, f.id, { source: 'notes', texte: 'Notes fictives.' });
    const ok = await withInstance(db(), mandat.id, (tx) =>
      poserBrouillon(tx, mandat, f.id, { propose }),
    );
    expect(ok).toBe(true);
    const c = await getPlanComplet(db(), mandat, f.id);
    expect(c.plan.brouillon).toBeNull();
    expect(c.actions.map((a) => a.titre)).toEqual(['Point hebdomadaire']);
  });

  it('un retour sans demande en cours est ignoré', async () => {
    const f = await formel();
    const ok = await withInstance(db(), mandat.id, (tx) =>
      poserBrouillon(tx, mandat, f.id, { propose }),
    );
    expect(ok).toBe(false);
    expect((await getPlanComplet(db(), mandat, f.id)).actions).toEqual([]);
  });

  it('un échec garde son message ; une nouvelle demande le remplace', async () => {
    const f = await formel();
    await demanderBrouillon(db(), mandat, f.id, { source: 'notes', texte: 'Notes fictives.' });
    await withInstance(db(), mandat.id, (tx) =>
      poserBrouillon(tx, mandat, f.id, { erreur: 'Claude n’a pas pu rédiger le plan.' }),
    );
    expect(await etat(mandat, f.id)).toMatchObject({
      statut: 'echec',
      erreur: 'Claude n’a pas pu rédiger le plan.',
    });
    await demanderBrouillon(db(), mandat, f.id, { source: 'notes', texte: 'Nouvelles notes.' });
    expect(await etat(mandat, f.id)).toMatchObject({
      statut: 'demandee',
      texte: 'Nouvelles notes.',
    });
  });

  it('une proposition invalide, ou un plan devenu non vide, devient un échec sans rien écrire', async () => {
    const f = await formel();
    await demanderBrouillon(db(), mandat, f.id, { source: 'notes', texte: 'Notes fictives.' });
    const ok = await withInstance(db(), mandat.id, (tx) =>
      poserBrouillon(tx, mandat, f.id, {
        propose: { chantiers: [] } as unknown as PropositionPlan,
      }),
    );
    expect(ok).toBe(true);
    expect(await etat(mandat, f.id)).toMatchObject({ statut: 'echec' });
    expect((await getPlanComplet(db(), mandat, f.id)).chantiers).toEqual([]);

    const g = await formel();
    await demanderBrouillon(db(), mandat, g.id, { source: 'notes', texte: 'Notes fictives.' });
    await ajouterElement(db(), mandat, g.id, 'chantiers', { titre: 'Ajouté entre-temps' });
    await withInstance(db(), mandat.id, (tx) => poserBrouillon(tx, mandat, g.id, { propose }));
    expect(await etat(mandat, g.id)).toMatchObject({
      statut: 'echec',
      erreur: 'Le plan contient déjà du travail.',
    });
    expect((await getPlanComplet(db(), mandat, g.id)).chantiers.map((c) => c.titre)).toEqual([
      'Ajouté entre-temps',
    ]);
  });
});
