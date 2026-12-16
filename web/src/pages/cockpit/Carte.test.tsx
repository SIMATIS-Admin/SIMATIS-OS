// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { Note, noteEnTexte } from './Carte.js';

afterEach(cleanup);

describe('note d’un mail sans contact', () => {
  it('garde une adresse entre chevrons et l’adresse d’un lien', () => {
    expect(noteEnTexte('Écrire à Accueil <accueil@exemple.test>, brouillon prêt')).toBe(
      'Écrire à Accueil <accueil@exemple.test>, brouillon prêt',
    );
    expect(noteEnTexte('<p>Brouillon : <a href="https://exemple.test/b">ici</a></p>')).toBe(
      'Brouillon : ici (https://exemple.test/b)',
    );
  });

  it('retire une balise coupée en fin de note', () => {
    expect(noteEnTexte('<p>Bonjour</p><a href="https://exemple.test/tres')).toBe('Bonjour');
  });

  it('une longue note se lit en entier à la demande', () => {
    render(<Note texte={`${'a'.repeat(450)} fin`} />);
    expect(screen.queryByText(/fin$/)).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Lire toute la note' }));
    expect(screen.getByText(/fin$/)).toBeTruthy();
  });
});
