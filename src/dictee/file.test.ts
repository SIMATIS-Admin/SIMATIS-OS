import { describe, expect, it } from 'vitest';
import { FileDictees, DUREE_VIE_MS } from './file.js';

describe('Dictées temporaires', () => {
  it('isole les instances et ne rend jamais le son au navigateur', () => {
    const file = new FileDictees();
    const id = file.ajouter('alpha', 'audio/webm', Buffer.from('son-fictif'));
    expect(file.lire('beta', id)).toBeNull();
    expect(file.lire('alpha', id)).toEqual({
      id,
      statut: 'attente',
      texte: null,
      texteBrut: null,
      erreur: null,
    });
    expect(file.supprimer('beta', id)).toBe(false);
  });

  it('réserve une seule fois, libère le son et refuse un résultat périmé', () => {
    const file = new FileDictees();
    const id = file.ajouter('alpha', 'audio/webm', Buffer.from('son-fictif'));
    const travail = file.prendre();
    expect(travail).toMatchObject({ id, audio: Buffer.from('son-fictif').toString('base64') });
    expect(file.prendre()).toBeNull();
    expect(file.finir(id, 'ancien-jeton', 'Faux')).toBe(false);
    expect(file.finir(id, travail!.jeton, 'Bonjour.')).toBe(true);
    expect(file.finir(id, travail!.jeton, 'Doublon.')).toBe(false);
    expect(file.lire('alpha', id)?.texte).toBe('Bonjour.');
  });

  it('une annulation rend le résultat tardif inutilisable', () => {
    const file = new FileDictees();
    const id = file.ajouter('alpha', 'audio/mp4', Buffer.from('son'));
    const travail = file.prendre()!;
    expect(file.supprimer('alpha', id)).toBe(true);
    expect(file.finir(id, travail.jeton, 'Trop tard')).toBe(false);
  });

  it('purge les sons expirés et borne les enregistrements par instance', () => {
    let temps = 0;
    const file = new FileDictees(() => temps);
    const id = file.ajouter('alpha', 'audio/webm', Buffer.from('son'));
    file.ajouter('alpha', 'audio/webm', Buffer.from('son'));
    expect(() => file.ajouter('alpha', 'audio/webm', Buffer.from('son'))).toThrow(/déjà/);
    temps = DUREE_VIE_MS + 1;
    file.purger();
    expect(file.lire('alpha', id)).toBeNull();
    expect(file.prendre()).toBeNull();
    expect(() => file.ajouter('alpha', 'audio/webm', Buffer.from('son'))).not.toThrow();
  });

  it('signale un exécuteur perdu et expire sa disponibilité', () => {
    let temps = 0;
    const file = new FileDictees(() => temps);
    file.signaler(true);
    expect(file.disponible()).toBe(true);
    const id = file.ajouter('alpha', 'audio/webm', Buffer.from('son'));
    const travail = file.prendre()!;
    temps = 181_000;
    expect(file.disponible()).toBe(false);
    expect(file.lire('alpha', id)).toMatchObject({ statut: 'erreur', texte: null });
    expect(file.finir(id, travail.jeton, 'Trop tard')).toBe(false);
  });
});

it('réserve une seule relecture et lui laisse son délai après une transcription longue', () => {
  let maintenant = 0;
  const file = new FileDictees(() => maintenant);
  const id = file.ajouter('demo', 'audio/mp4', Buffer.from('son fictif'));
  const travail = file.prendre()!;
  maintenant = 120_000;
  expect(file.prendreResultat(id, 'autre-jeton')).toBeNull();
  expect(file.prendreResultat(id, travail.jeton)).toBe('demo');
  expect(file.prendreResultat(id, travail.jeton)).toBeNull();
  maintenant = 210_000;
  expect(file.finir(id, travail.jeton, 'Texte relu.', undefined, 'Texte avant relecture.')).toBe(
    true,
  );
  expect(file.lire('demo', id)).toMatchObject({
    texte: 'Texte relu.',
    texteBrut: 'Texte avant relecture.',
  });
});
