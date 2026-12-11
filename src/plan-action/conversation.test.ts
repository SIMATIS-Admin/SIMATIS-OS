import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { setupTestApp, type TestApp } from '../../test/database.js';
import { entreprises } from '../crm/schema.js';
import { withInstance } from '../db/context.js';
import type { Instance } from '../instances/schema.js';
import { createInstance, setModule } from '../instances/service.js';
import { remplirPlan, type PropositionPlan } from './brouillon.js';
import {
  ajouterQuestion,
  annulerDemande,
  appliquerMessage,
  conversationsAPreparer,
  ecarterMessage,
  poserReponse,
} from './conversation.js';
import { createPlan, getPlanComplet, PlanInvalide, updatePlan } from './service.js';

describe('Plan d’action : conversation de modification', () => {
  let t: TestApp;
  let mandat: Instance;
  let simatis: Instance;
  const db = () => t.app.db;

  const sujet: PropositionPlan = {
    acteurs: [{ nom: 'Consultant', camp: 'simatis' }],
    chantiers: [
      {
        titre: 'Rituel',
        actions: [
          { titre: 'Grille', debutMois: 1, dureeMois: 2 },
          { titre: 'Point', debutMois: 1, continue: true },
        ],
      },
    ],
  };

  beforeAll(async () => {
    t = await setupTestApp();
    await createInstance(t.owner.db, { slug: 'cv-m', nom: 'M', type: 'mandat' });
    mandat = await setModule(t.owner.db, 'cv-m', 'plan-action', true);
    await createInstance(t.owner.db, { slug: 'cv-s', nom: 'S', type: 'propre' });
    simatis = await setModule(t.owner.db, 'cv-s', 'plan-action', true);
  });
  afterAll(async () => {
    await t.drop();
  });

  const planRempli = async () => {
    const p = await createPlan(db(), mandat, {
      titre: 'Plan fictif',
      nature: 'formel',
      demarrage: '2027-01-04',
    });
    await remplirPlan(db(), mandat, p.id, sujet);
    return p.id;
  };
  const conv = async (id: string) => (await getPlanComplet(db(), mandat, id)).plan.conversation;
  const reponse = (id: string, r: { texte: string; operations?: unknown[] } | { erreur: string }) =>
    withInstance(db(), mandat.id, (tx) =>
      poserReponse(tx, mandat, id, 'erreur' in r ? r : { reponse: r as never }),
    );

  it('enregistre la demande de Marc et attend Claude', async () => {
    const id = await planRempli();
    await ajouterQuestion(db(), mandat, id, '  Décale la grille d’un mois  ');
    const c = (await conv(id))!;
    expect(c.messages).toHaveLength(1);
    expect(c.messages[0]).toMatchObject({ de: 'marc', texte: 'Décale la grille d’un mois' });
    expect(c.enCours).not.toBeNull();
  });

  it('refuse : texte vide, plan vide, demande déjà en cours, plan figé', async () => {
    const id = await planRempli();
    await expect(ajouterQuestion(db(), mandat, id, '   ')).rejects.toThrow(
      'Écrivez la modification',
    );
    const vide = await createPlan(db(), mandat, { titre: 'Vide', nature: 'formel' });
    await expect(ajouterQuestion(db(), mandat, vide.id, 'Ajoute un chantier')).rejects.toThrow(
      'Le plan est vide',
    );
    await ajouterQuestion(db(), mandat, id, 'Première demande');
    await expect(ajouterQuestion(db(), mandat, id, 'Seconde demande')).rejects.toThrow(
      'Claude répond encore',
    );
    await createInstance(t.owner.db, { slug: 'cv-z', nom: 'Z', type: 'propre' });
    const z = await setModule(t.owner.db, 'cv-z', 'plan-action', true);
    const [e] = await t.owner.db
      .insert(entreprises)
      .values({ instanceId: z.id, nom: 'Entreprise Fictive' })
      .returning({ id: entreprises.id });
    const c = await createPlan(db(), z, { titre: 'C', nature: 'commercial', entrepriseId: e!.id });
    await remplirPlan(db(), z, c.id, sujet);
    await updatePlan(db(), z, c.id, { statut: 'valide' });
    await updatePlan(db(), z, c.id, { statut: 'envoye' });
    await expect(ajouterQuestion(db(), z, c.id, 'Change tout')).rejects.toBeInstanceOf(
      PlanInvalide,
    );
  });

  it('annuler la demande libère la conversation', async () => {
    const id = await planRempli();
    await ajouterQuestion(db(), mandat, id, 'Une demande');
    await annulerDemande(db(), mandat, id);
    expect((await conv(id))!.enCours).toBeNull();
    await ajouterQuestion(db(), mandat, id, 'Une autre');
    expect((await conv(id))!.messages).toHaveLength(2);
  });

  it('prépare le travail de Claude : plan en texte et fil récent', async () => {
    // Un espace à part : l'exécuteur ne prend que quelques demandes par passage.
    await createInstance(t.owner.db, { slug: 'cv-p', nom: 'P', type: 'mandat' });
    const seul = await setModule(t.owner.db, 'cv-p', 'plan-action', true);
    const p = await createPlan(db(), seul, {
      titre: 'Plan fictif',
      nature: 'formel',
      demarrage: '2027-01-04',
    });
    await remplirPlan(db(), seul, p.id, sujet);
    await ajouterQuestion(db(), seul, p.id, 'Décale la grille');
    const [a, b] = await Promise.all([
      withInstance(db(), seul.id, (tx) => conversationsAPreparer(tx, seul.id)),
      withInstance(db(), simatis.id, (tx) => conversationsAPreparer(tx, simatis.id)),
    ]);
    expect(a).toHaveLength(1);
    expect(a[0]!.plan).toContain('Chantier 1 — Rituel');
    expect(a[0]!.plan).toMatch(/1\.1 \| Grille/);
    expect(a[0]!.messages).toEqual([{ de: 'marc', texte: 'Décale la grille' }]);
    expect(b).toEqual([]);
  });

  it('une réponse valide ajoute le message de Claude avec ses changements lisibles', async () => {
    const id = await planRempli();
    await ajouterQuestion(db(), mandat, id, 'Décale la grille d’un mois');
    const ok = await reponse(id, {
      texte: 'Voici le décalage.',
      operations: [{ op: 'decaler', action: '1.1', mois: 1 }],
    });
    expect(ok).toBe(true);
    const c = (await conv(id))!;
    expect(c.enCours).toBeNull();
    const m = c.messages[1]!;
    expect(m).toMatchObject({ de: 'claude', texte: 'Voici le décalage.', statut: 'en_attente' });
    expect(m.changements![0]!.resume).toBe('Décaler l’action 1.1 « Grille » de 1 mois plus tard');
  });

  it('une réponse sans changement n’attend aucun clic', async () => {
    const id = await planRempli();
    await ajouterQuestion(db(), mandat, id, 'Que penses-tu du plan ?');
    await reponse(id, { texte: 'Il tient la route.', operations: [] });
    const m = (await conv(id))!.messages[1]!;
    expect(m.changements).toBeUndefined();
    expect(m.statut).toBeUndefined();
  });

  it('une réponse sans demande en cours est ignorée', async () => {
    const id = await planRempli();
    expect(await reponse(id, { texte: 'Spontané', operations: [] })).toBe(false);
    expect((await conv(id)) ?? null).toBeNull();
  });

  it('une référence inconnue, un changement hors jeu ou une erreur deviennent un échec sans message', async () => {
    const id = await planRempli();
    await ajouterQuestion(db(), mandat, id, 'Décale 9.9');
    expect(
      await reponse(id, { texte: 'Ok', operations: [{ op: 'decaler', action: '9.9', mois: 1 }] }),
    ).toBe(true);
    let c = (await conv(id))!;
    expect(c.erreur).toMatch(/action 9\.9/);
    expect(c.enCours).toBeNull();
    expect(c.messages).toHaveLength(1);
    await ajouterQuestion(db(), mandat, id, 'Supprime tout');
    await reponse(id, { texte: 'Ok', operations: [{ op: 'vider_le_plan' }] });
    c = (await conv(id))!;
    expect(c.erreur).toMatch(/inutilisable/);
    await ajouterQuestion(db(), mandat, id, 'Encore');
    await reponse(id, { erreur: 'Claude n’a pas pu répondre. Réessayez.' });
    expect((await conv(id))!.erreur).toBe('Claude n’a pas pu répondre. Réessayez.');
    await ajouterQuestion(db(), mandat, id, 'Et encore');
    expect((await conv(id))!.erreur).toBeUndefined();
  });

  it('appliquer exécute les changements, en tout ou en partie, et le consigne', async () => {
    const id = await planRempli();
    await ajouterQuestion(db(), mandat, id, 'Deux changements');
    await reponse(id, {
      texte: 'Deux propositions.',
      operations: [
        { op: 'ajouter_chantier', titre: 'Suivi' },
        { op: 'ajouter_chantier', titre: 'Bilan' },
      ],
    });
    const m = (await conv(id))!.messages[1]!;
    await appliquerMessage(db(), mandat, id, m.id, [1]);
    expect((await getPlanComplet(db(), mandat, id)).chantiers.map((c) => c.titre)).toEqual([
      'Rituel',
      'Bilan',
    ]);
    expect((await conv(id))!.messages[1]).toMatchObject({ statut: 'appliquee', appliquees: [1] });
    await expect(appliquerMessage(db(), mandat, id, m.id)).rejects.toThrow('déjà traité');
  });

  it('appliquer tout par défaut ; un échec n’applique rien et laisse le message en attente', async () => {
    const id = await planRempli();
    await ajouterQuestion(db(), mandat, id, 'Changements');
    await reponse(id, {
      texte: 'Voici.',
      operations: [
        { op: 'ajouter_chantier', titre: 'Ne doit pas rester' },
        { op: 'supprimer_action', ref: '1.1' },
      ],
    });
    const m = (await conv(id))!.messages[1]!;
    // Entre-temps, l'action 1.1 disparaît : le changement n'est plus applicable.
    const { supprimerElement } = await import('./elements.js');
    const c = await getPlanComplet(db(), mandat, id);
    await supprimerElement(db(), mandat, id, 'actions', c.actions.find((a) => a.ref === '1.1')!.id);
    await expect(appliquerMessage(db(), mandat, id, m.id)).rejects.toThrow(
      /Action 1\.1 introuvable/,
    );
    expect((await getPlanComplet(db(), mandat, id)).chantiers).toHaveLength(1);
    expect((await conv(id))!.messages[1]!.statut).toBe('en_attente');
  });

  it('écarter marque le message sans toucher au plan ; des indices hors limites sont refusés', async () => {
    const id = await planRempli();
    await ajouterQuestion(db(), mandat, id, 'Un changement');
    await reponse(id, {
      texte: 'Voici.',
      operations: [{ op: 'ajouter_chantier', titre: 'Suivi' }],
    });
    const m = (await conv(id))!.messages[1]!;
    await expect(appliquerMessage(db(), mandat, id, m.id, [3])).rejects.toThrow(
      'Changement inconnu',
    );
    await expect(appliquerMessage(db(), mandat, id, m.id, [])).rejects.toThrow('Choisissez');
    await ecarterMessage(db(), mandat, id, m.id);
    expect((await conv(id))!.messages[1]!.statut).toBe('ecartee');
    expect((await getPlanComplet(db(), mandat, id)).chantiers).toHaveLength(1);
    await expect(
      appliquerMessage(db(), mandat, id, '00000000-0000-4000-8000-000000000000'),
    ).rejects.toThrow('Message introuvable');
  });

  it('garde les 30 derniers messages', async () => {
    const id = await planRempli();
    for (let i = 0; i < 18; i++) {
      await ajouterQuestion(db(), mandat, id, `Demande ${i}`);
      await reponse(id, { texte: `Réponse ${i}`, operations: [] });
    }
    const c = (await conv(id))!;
    expect(c.messages).toHaveLength(30);
    expect(c.messages.at(-1)!.texte).toBe('Réponse 17');
  });
});
