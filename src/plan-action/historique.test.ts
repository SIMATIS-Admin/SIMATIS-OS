import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { setupTestApp, type TestApp } from '../../test/database.js';
import type { Instance } from '../instances/schema.js';
import { createInstance, setModule } from '../instances/service.js';
import { appliquerOperations } from './conversation-ops.js';
import { decalerPlan } from './decalage.js';
import { ajouterElement, modifierElement, supprimerElement } from './elements.js';
import { listerHistorique } from './historique.js';
import { createPlan, PlanIntrouvable, updatePlan } from './service.js';
import { figerVersion } from './versions.js';

describe("Plan d'action : historique des modifications", () => {
  let t: TestApp;
  let mandat: Instance;
  let autre: Instance;
  const db = () => t.app.db;

  beforeAll(async () => {
    t = await setupTestApp();
    await createInstance(t.owner.db, { slug: 'hi-m', nom: 'M', type: 'mandat' });
    mandat = await setModule(t.owner.db, 'hi-m', 'plan-action', true);
    await createInstance(t.owner.db, { slug: 'hi-n', nom: 'N', type: 'mandat' });
    autre = await setModule(t.owner.db, 'hi-n', 'plan-action', true);
  });
  afterAll(async () => {
    await t.drop();
  });

  // Un plan formel avec un chantier et une action ; `valide` le fait passer en validé (version 1).
  const plan = async (valide: boolean) => {
    const p = await createPlan(db(), mandat, {
      titre: 'Plan formel fictif',
      nature: 'formel',
      demarrage: '2027-01-04',
    });
    const chantier = (await ajouterElement(db(), mandat, p.id, 'chantiers', { titre: 'Méthode' }))
      .id;
    const action = (
      await ajouterElement(db(), mandat, p.id, 'actions', {
        chantierId: chantier,
        titre: 'Grille',
        debut: '2027-01-04',
        fin: '2027-02-01',
      })
    ).id;
    if (valide) await updatePlan(db(), mandat, p.id, { statut: 'valide' });
    return { id: p.id, chantier, action };
  };
  const resumes = async (id: string) =>
    (await listerHistorique(db(), mandat, id)).map((e) => e.resume);

  it('un brouillon se modifie sans laisser de trace', async () => {
    const p = await plan(false);
    await modifierElement(db(), mandat, p.id, 'actions', p.action, { fin: '2027-03-01' });
    expect(await resumes(p.id)).toEqual([]);
  });

  it('le passage en validé est tracé, avec la version figée', async () => {
    const p = await plan(true);
    expect(await resumes(p.id)).toEqual([
      'Plan validé : version 1 figée',
      'Statut du plan : brouillon → validé',
    ]);
  });

  it('modifier une action validée dit ce qui a changé, en dates lisibles', async () => {
    const p = await plan(true);
    await modifierElement(db(), mandat, p.id, 'actions', p.action, {
      fin: '2027-03-01',
      statut: 'en_cours',
    });
    const [dernier] = await resumes(p.id);
    expect(dernier).toBe(
      'Action 1.1 « Grille » : fin 01/02/2027 → 01/03/2027 ; statut à venir → en cours',
    );
  });

  it('une modification sans effet ne laisse rien', async () => {
    const p = await plan(true);
    const avant = await resumes(p.id);
    await modifierElement(db(), mandat, p.id, 'actions', p.action, { fin: '2027-02-01' });
    expect(await resumes(p.id)).toEqual(avant);
  });

  it('une note privée ne laisse aucune trace ni ne fuit dans le résumé', async () => {
    const p = await plan(true);
    const avant = await resumes(p.id);
    await modifierElement(db(), mandat, p.id, 'actions', p.action, { notePrivee: 'SECRET' });
    expect(await resumes(p.id)).toEqual(avant);
    await modifierElement(db(), mandat, p.id, 'actions', p.action, {
      notePrivee: 'SECRET 2',
      fin: '2027-02-15',
    });
    const tout = (await resumes(p.id)).join(' ');
    expect(tout).toContain('fin 01/02/2027 → 15/02/2027');
    expect(tout).not.toContain('SECRET');
  });

  it('ajouter et supprimer un élément sont tracés', async () => {
    const p = await plan(true);
    const a = await ajouterElement(db(), mandat, p.id, 'actions', {
      chantierId: p.chantier,
      titre: 'Revue',
    });
    await supprimerElement(db(), mandat, p.id, 'actions', a.id);
    const r = await resumes(p.id);
    expect(r[1]).toBe('Action ajoutée : 1.2 « Revue »');
    expect(r[0]).toBe('Action supprimée : 1.2 « Revue »');
  });

  it('cocher un jalon atteint, puis le décocher', async () => {
    const p = await plan(true);
    const j = await ajouterElement(db(), mandat, p.id, 'jalons', {
      libelle: 'Bilan',
      date: '2027-03-01',
    });
    await modifierElement(db(), mandat, p.id, 'jalons', j.id, { atteintLe: '2027-03-02' });
    await modifierElement(db(), mandat, p.id, 'jalons', j.id, { atteintLe: null });
    const r = await resumes(p.id);
    expect(r[1]).toBe('Jalon « Bilan » : atteint le 02/03/2027');
    expect(r[0]).toBe('Jalon « Bilan » : plus atteint');
  });

  it('un décalage de démarrage et une version figée à la main sont tracés', async () => {
    const p = await plan(true);
    await decalerPlan(db(), mandat, p.id, '2027-01-18');
    await figerVersion(db(), mandat, p.id, 'Après la revue');
    const r = await resumes(p.id);
    expect(r[1]).toBe('Démarrage décalé de 14 jours : du 04/01/2027 au 18/01/2027');
    expect(r[0]).toBe('Version 2 figée : Après la revue');
  });

  it('les changements demandés à Claude gardent la demande de Marc comme raison', async () => {
    const p = await plan(true);
    await appliquerOperations(
      db(),
      mandat,
      p.id,
      [{ op: 'ajouter_chantier', titre: 'Ventes' }],
      'Ajoute un chantier ventes',
    );
    const [e] = await listerHistorique(db(), mandat, p.id);
    expect(e?.resume).toBe('Chantier ajouté : 2 « Ventes »');
    expect(e?.raison).toBe('Ajoute un chantier ventes');
    expect(e?.acteur).toBe('marc');
  });

  it('une raison longue est abrégée dans l’historique', async () => {
    const p = await plan(true);
    await ajouterElement(
      db(),
      mandat,
      p.id,
      'chantiers',
      { titre: 'Ventes' },
      { raison: 'a'.repeat(500) },
    );
    const [e] = await listerHistorique(db(), mandat, p.id);
    expect(e?.raison).toHaveLength(200);
    expect(e?.raison?.endsWith('…')).toBe(true);
  });

  it("l'historique d'un plan n'est lisible que dans son espace", async () => {
    const p = await plan(true);
    await expect(listerHistorique(db(), autre, p.id)).rejects.toBeInstanceOf(PlanIntrouvable);
  });
});
