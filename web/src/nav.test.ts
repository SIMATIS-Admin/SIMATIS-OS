import { describe, expect, it } from 'vitest';
import {
  allItems,
  allowed,
  groupInstances,
  isBuilt,
  libelleType,
  NAV,
  vueCanonique,
  reorderFavoris,
  toggleFavori,
  type InstanceSummary,
} from './nav.js';

const inst = (
  slug: string,
  type: InstanceSummary['type'],
  phase: InstanceSummary['phase'] = type === 'mandat' ? 'en_cours' : null,
): InstanceSummary => ({
  slug,
  nom: slug,
  sous: '',
  type,
  phase,
  couleur: '#000',
  modules: [],
});

describe('nav', () => {
  it('range dans Ma journée le Cockpit, Messages (Mails et Inbox) et l’Agenda', () => {
    const pilotage = NAV.find((g) => g.title === 'Ma journée');
    expect(pilotage?.items.map((i) => i.id)).toEqual(['cockpit', 'messages', 'agenda']);
    expect(pilotage?.items[1]).toMatchObject({ label: 'Messages', icon: 'mail' });
    expect(isBuilt('messages')).toBe(true);
    expect(pilotage?.items.find((i) => i.id === 'cockpit')).toMatchObject({
      label: 'Cockpit',
      icon: 'sun',
    });
    expect(allItems().some((i) => i.id === 'brief' || i.id === 'inbox')).toBe(false);
    expect(allItems().some((i) => i.id === 'validations' || i.label === 'À valider')).toBe(false);
    expect(isBuilt('cockpit')).toBe(true);
  });

  it('redirects the former Brief and tasks screens', () => {
    expect(vueCanonique('brief')).toBe('cockpit');
    expect(vueCanonique('taches')).toBe('agenda');
    expect(vueCanonique('rendez-vous')).toBe('rendez-vous');
  });

  it('garde une seule entrée (Outils) et redirige les anciennes adresses', () => {
    const entrees = allItems().filter((i) =>
      ['diagnostic', 'diagnostics', 'tests-vma'].includes(i.id),
    );
    expect(entrees.map((i) => i.id)).toEqual(['diagnostics']);
    expect(entrees[0]?.label).toBe('Outils et diagnostics');
    expect(isBuilt('diagnostics')).toBe(true);
    expect(vueCanonique('diagnostic')).toBe('diagnostics');
    expect(vueCanonique('tests-vma')).toBe('diagnostics');
    // Les trois présentations sont devenues des supports permanents.
    expect(vueCanonique('presentation-simatis')).toBe('cours');
    expect(vueCanonique('presentation-diagnostic')).toBe('cours');
    expect(vueCanonique('presentation-vma')).toBe('cours');
  });

  it("range Mon espace en rubriques : Détecter (Radar, Recherches, ICP, Campagnes, Base des suspects), Vendre, Ma base, Piloter l'activité", () => {
    const ids = (titre: string) => NAV.find((g) => g.title === titre)?.items.map((i) => i.id);
    expect(ids('Détecter')).toEqual(['radar', 'recherches', 'icp', 'prospection', 'bases']);
    expect(ids('Vendre')).toEqual(['pipeline', 'rendez-vous', 'devis', 'diagnostics', 'relais']);
    expect(ids('Ma base')).toEqual(['entreprises', 'contacts']);
    expect(ids("Piloter l'activité")).toEqual([
      'atelier',
      'plan-action',
      'tableau',
      'cerveau',
      'demarrage',
    ]);
    expect(ids('Marketing')).toEqual(['publications', 'cours', 'siteweb']);
    expect(ids('Plus')).toEqual(['parametres']);
    expect(NAV.map((g) => g.title).indexOf('Marketing')).toBe(
      NAV.map((g) => g.title).indexOf('Vendre') + 1,
    );
    const marketing = NAV.find((g) => g.title === 'Marketing')?.items ?? [];
    // Sans le module, la rubrique ne garde que Supports.
    expect(marketing.filter((i) => allowed(i, [])).map((i) => i.id)).toEqual(['cours']);
    expect(marketing.filter((i) => allowed(i, ['marketing'])).map((i) => i.id)).toEqual([
      'publications',
      'cours',
    ]);
    expect(isBuilt('publications')).toBe(true);
    // Rubriques retirées : Automatismes, Plan d'action, Détection, Autonomie, Journal d'audit.
    for (const ancien of ['routines', 'plan', 'detection', 'autonomie', 'journal'])
      expect(vueCanonique(ancien)).toBe('parametres');
    expect(allItems().find((i) => i.id === 'diagnostics')?.icon).toBe('tools');
    // Plus aucun écran caché du menu : chaque entrée est visible.
    expect(allItems().every((i) => !('masque' in i))).toBe(true);
  });

  it('a une entrée Atelier stratégique dans Piloter l’activité, bêta, liée au module atelier', () => {
    const piloter = NAV.find((g) => g.title === "Piloter l'activité");
    const entree = piloter?.items.find((i) => i.id === 'atelier');
    expect(entree).toMatchObject({ label: 'Atelier stratégique', beta: true, module: 'atelier' });
    expect(isBuilt('atelier')).toBe(true);
    expect(allowed(entree!, [])).toBe(false);
    expect(allowed(entree!, ['atelier'])).toBe(true);
  });

  it("a une entrée Plan d'action dans Piloter l'activité, bêta, liée au module plan-action", () => {
    const piloter = NAV.find((g) => g.title === "Piloter l'activité");
    const entree = piloter?.items.find((i) => i.id === 'plan-action');
    expect(entree).toMatchObject({ label: "Plan d'action", beta: true, module: 'plan-action' });
    expect(isBuilt('plan-action')).toBe(true);
    expect(allowed(entree!, [])).toBe(false);
    expect(allowed(entree!, ['plan-action'])).toBe(true);
  });

  it('groups instances by type and keeps their order', () => {
    const groups = groupInstances([
      inst('b', 'mandat'),
      inst('s', 'propre'),
      inst('a', 'mandat'),
      inst('d', 'prospect'),
    ]);
    expect(groups.map((g) => [g.type, g.instances.map((i) => i.slug)])).toEqual([
      ['propre', ['s']],
      ['en_cours', ['b', 'a']],
      ['prospect', ['d']],
    ]);
  });

  it('groups mandates by phase and labels demos', () => {
    const groups = groupInstances([
      inst('c', 'mandat', 'closing'),
      inst('d', 'prospect'),
      inst('b', 'mandat', 'en_cours'),
      inst('s', 'propre'),
    ]);
    expect(groups.map((g) => [g.label, g.instances.map((i) => i.slug)])).toEqual([
      ['Mon activité', ['s']],
      ['Mandats en cours', ['b']],
      ['Mandats en Closing', ['c']],
      ['Démos', ['d']],
    ]);
    expect(libelleType(inst('c', 'mandat', 'closing'))).toBe('Mandat en Closing');
    expect(libelleType(inst('b', 'mandat'))).toBe('Mandat en cours');
    expect(libelleType(inst('d', 'prospect'))).toBe('Démo');
    expect(libelleType(inst('s', 'propre'))).toBe('Mon activité');
  });

  it('hides module screens (Devis) from instances without the module', () => {
    const devis = allItems().find((i) => i.id === 'devis');
    if (!devis) throw new Error('Devis missing from NAV');
    expect(allowed(devis, ['relais'])).toBe(false);
    expect(allowed(devis, ['devis'])).toBe(true);
    const site = allItems().find((i) => i.id === 'siteweb');
    expect(site && allowed(site, ['devis'])).toBe(false);
    expect(site && allowed(site, ['site-web'])).toBe(true);
  });

  it('marks only built screens as built', () => {
    expect(isBuilt('entreprises')).toBe(true);
    expect(isBuilt('contacts')).toBe(true);
    expect(isBuilt('agenda')).toBe(true);
    expect(isBuilt('pipeline')).toBe(true);
    expect(isBuilt('cockpit')).toBe(true);
    expect(isBuilt('tableau')).toBe(true);
    expect(isBuilt('devis')).toBe(true);
    expect(isBuilt('prospection')).toBe(true);
    expect(isBuilt('relais')).toBe(false);
  });

  it('reorders favourites before or after a target', () => {
    const f = ['pipeline', 'brief', 'prospection'];
    expect(reorderFavoris(f, 'prospection', 'pipeline', false)).toEqual([
      'prospection',
      'pipeline',
      'brief',
    ]);
    expect(reorderFavoris(f, 'pipeline', 'brief', true)).toEqual([
      'brief',
      'pipeline',
      'prospection',
    ]);
    expect(reorderFavoris(f, 'brief', 'brief', true)).toBe(f);
    expect(reorderFavoris(f, 'absent', 'brief', true)).toBe(f);
    expect(reorderFavoris(f, 'brief', 'absent', false)).toBe(f);
  });

  it('adds or removes a favourite', () => {
    expect(toggleFavori(['brief'], 'pipeline')).toEqual(['brief', 'pipeline']);
    expect(toggleFavori(['brief', 'pipeline'], 'brief')).toEqual(['pipeline']);
  });
});
