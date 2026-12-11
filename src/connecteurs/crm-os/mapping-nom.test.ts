import { describe, expect, it } from 'vitest';
import type { FicheCrmOs } from './client.js';
import { mapContact } from './mapping.js';

const fiche = (champs: Record<string, unknown>): FicheCrmOs =>
  ({ id: 'c1', objet: 'contact', champs, liens: {} }) as unknown as FicheCrmOs;

// Un CRM compatible peut envoyer le prénom et le nom de famille à part (champs maison).
describe('crm-os : prénom et nom de famille d’un contact', () => {
  it('lit x_prenom et x_nom_famille quand le CRM les envoie', () => {
    const m = mapContact(fiche({ nom: 'Ignoré', x_prenom: 'Alice', x_nom_famille: 'Fictive' }));
    expect(m?.values).toMatchObject({ prenom: 'Alice', nomFamille: 'Fictive' });
  });

  it('sépare un nom complet seul quand l’ordre est « prénom NOM »', () => {
    expect(mapContact(fiche({ nom: 'Bruno FICTIF' }))?.values).toMatchObject({
      nom: 'Bruno FICTIF',
      prenom: 'Bruno',
      nomFamille: 'FICTIF',
    });
  });

  it('sépare aussi « Prénom Nom » sans majuscules', () => {
    expect(mapContact(fiche({ nom: 'Chloé Fictive' }))?.values).toMatchObject({
      nom: 'Chloé Fictive',
      prenom: 'Chloé',
      nomFamille: 'Fictive',
    });
  });

  it('laisse sans séparation un nom douteux', () => {
    expect(mapContact(fiche({ nom: 'Chloé' }))?.values).toMatchObject({
      nom: 'Chloé',
      prenom: null,
      nomFamille: null,
    });
  });
});
