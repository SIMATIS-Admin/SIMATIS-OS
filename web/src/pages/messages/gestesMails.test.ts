import { describe, expect, it } from 'vitest';
import type { FiltreMails, GesteMail, VueMails } from '../../messages.js';
import { ligneMail } from './essais.js';
import { actions, dansLaVue, dit, effet, gesteDe, gesteDuDepot, quitte } from './gestesMails.js';

const MAINTENANT = new Date('2026-12-28T09:00:00Z');
const DEMAIN = '2026-12-29T07:00:00.000Z';
const HIER = '2026-12-27T07:00:00.000Z';
const RANGER: GesteMail = { geste: 'libeller', ajouter: ['z'], retirer: [], horsBoite: true };
const vue = (v: VueMails, filtre: FiltreMails = 'tous') => ({ vue: v, filtre, q: '' });
const reste = (ligne: Parameters<typeof ligneMail>[1], geste: GesteMail, demande = vue('boite')) =>
  dansLaVue(effet(ligneMail('a', ligne), geste), demande, MAINTENANT);

describe('Gestes sur les mails', () => {
  it('montre tout de suite ce que le serveur va faire', () => {
    const l = ligneMail('a', { nonLu: true, attente: HIER, enBoite: false, libelles: ['x', 'y'] });
    expect(effet(l, { geste: 'archiver' })).toMatchObject({ enBoite: false, attente: null });
    expect(effet(l, { geste: 'boite' })).toMatchObject({ enBoite: true, attente: null });
    expect(effet(l, { geste: 'corbeille' })).toMatchObject({ corbeille: true, enBoite: false });
    expect(effet({ ...l, corbeille: true }, { geste: 'restaurer' }).corbeille).toBe(false);
    expect(effet(l, { geste: 'spam' })).toMatchObject({ spam: true, enBoite: false });
    expect(effet({ ...l, spam: true }, { geste: 'pas_spam' })).toMatchObject({
      spam: false,
      enBoite: true,
    });
    expect(effet(l, { geste: 'lu' }).nonLu).toBe(false);
    expect(effet({ ...l, nonLu: false }, { geste: 'non_lu' }).nonLu).toBe(true);
    expect(effet(l, { geste: 'suivre' }).suivi).toBe(true);
    expect(effet({ ...l, suivi: true }, { geste: 'ne_plus_suivre' }).suivi).toBe(false);
    expect(effet(l, { geste: 'libeller', ajouter: ['z', 'y'], retirer: ['x'] }).libelles).toEqual([
      'y',
      'z',
    ]);
    expect(effet({ ...l, enBoite: true }, RANGER)).toMatchObject({
      libelles: ['x', 'y', 'z'],
      enBoite: false,
      attente: null,
    });
    expect(effet(l, { geste: 'attente', jusqua: DEMAIN }).attente).toBe(DEMAIN);
  });

  it('retire de la vue ce qui n’y est plus, et garde le reste', () => {
    expect(reste({}, { geste: 'archiver' })).toBe(false);
    expect(reste({}, { geste: 'archiver' }, vue('tous'))).toBe(true);
    expect(reste({}, { geste: 'corbeille' }, vue('tous'))).toBe(false);
    expect(reste({}, { geste: 'spam' }, vue('tous'))).toBe(false);
    expect(reste({}, { geste: 'attente', jusqua: DEMAIN })).toBe(false);
    expect(reste({}, { geste: 'attente', jusqua: DEMAIN }, vue('attente'))).toBe(true);
    // Revenue : elle est dans la boîte même archivée, jusqu'à ce qu'on l'archive de nouveau.
    expect(reste({ enBoite: false, attente: HIER }, { geste: 'lu' })).toBe(true);
    expect(reste({ enBoite: false, attente: HIER }, { geste: 'archiver' })).toBe(false);
    expect(reste({ attente: DEMAIN }, { geste: 'boite' }, vue('attente'))).toBe(false);
    expect(reste({ suivi: true }, { geste: 'ne_plus_suivre' }, vue('suivis'))).toBe(false);
    expect(reste({ nonLu: true }, { geste: 'lu' }, vue('boite', 'nonlus'))).toBe(false);
    expect(reste({ pieces: true }, { geste: 'lu' }, vue('boite', 'pj'))).toBe(true);
    expect(reste({ spam: true }, { geste: 'pas_spam' }, vue('spam'))).toBe(false);
    expect(reste({ corbeille: true }, { geste: 'restaurer' }, vue('corbeille'))).toBe(false);
    const retirer: GesteMail = { geste: 'libeller', ajouter: [], retirer: ['x'] };
    expect(reste({ libelles: ['x'] }, retirer, vue('l:x'))).toBe(false);
    expect(reste({ libelles: ['x'] }, { geste: 'archiver' }, vue('l:x'))).toBe(true);
    // Une recherche cherche partout, sauf dans les indésirables et la corbeille.
    expect(reste({}, { geste: 'archiver' }, { ...vue('boite'), q: 'devis' })).toBe(true);
    expect(reste({}, { geste: 'corbeille' }, { ...vue('boite'), q: 'devis' })).toBe(false);
  });

  it('ne propose que ce qui a un sens ici', () => {
    const permis = (...lignes: Parameters<typeof ligneMail>[1][]) =>
      actions(
        lignes.map((l, i) => ligneMail(String(i), l)),
        true,
        MAINTENANT,
      );
    expect(permis({})).toEqual(['archiver', 'corbeille', 'non_lu', 'attente', 'libeller', 'spam']);
    expect(permis({ nonLu: true })).toContain('lu');
    expect(permis({ nonLu: true }, {})).toContain('lu');
    expect(permis({ enBoite: false })).toContain('boite');
    // Il y a encore quelque chose à archiver.
    expect(permis({ enBoite: false }, {})).toContain('archiver');
    expect(permis({ enBoite: false, attente: HIER })).toContain('archiver');
    // Mise en attente, elle se ramène, et se remet en attente à une autre date.
    expect(permis({ attente: DEMAIN })).toEqual(expect.arrayContaining(['boite', 'attente']));
    expect(permis({ attente: DEMAIN })).not.toContain('archiver');
    expect(permis({ spam: true })).toEqual(['pas_spam', 'corbeille']);
    expect(permis({ corbeille: true })).toEqual(['restaurer']);
    expect(permis()).toEqual([]);
  });

  it('sur Gmail, ne propose que la mise en attente et le retour', () => {
    const gmail = (l: Parameters<typeof ligneMail>[1]) =>
      actions([ligneMail('a', l)], false, MAINTENANT);
    expect(gmail({ nonLu: true })).toEqual(['attente']);
    expect(gmail({ attente: DEMAIN })).toEqual(['boite', 'attente']);
    expect(gmail({ spam: true })).toEqual([]);
    expect(gesteDe('boite', false)).toEqual({ geste: 'attente', jusqua: null });
    expect(gesteDe('boite', true)).toEqual({ geste: 'boite' });
  });

  it('un mail lâché se range là où on le lâche, et quitte l’endroit d’où il vient', () => {
    const depot = (
      vers: VueMails,
      ici: VueMails | null = 'boite',
      ...lignes: Parameters<typeof ligneMail>[1][]
    ) =>
      gesteDuDepot(
        vers,
        (lignes.length > 0 ? lignes : [{}]).map((l, i) => ligneMail(String(i), l)),
        ici,
        MAINTENANT,
      );
    expect(depot('l:z')).toEqual(RANGER);
    // Depuis un autre libellé, il en change. Depuis une recherche, il garde les siens.
    expect(depot('l:z', 'l:x')).toEqual({ ...RANGER, retirer: ['x'] });
    expect(depot('l:z', null)).toEqual(RANGER);
    expect(depot('corbeille')).toEqual({ geste: 'corbeille' });
    expect(depot('spam')).toEqual({ geste: 'spam' });
    expect(depot('tous')).toEqual({ geste: 'archiver' });
    expect(depot('suivis')).toEqual({ geste: 'suivre' });
    expect(depot('boite', 'l:x', { enBoite: false })).toEqual({ geste: 'boite' });
    expect(depot('boite', 'tous', { enBoite: false }, {})).toEqual({ geste: 'boite' });
    expect(depot('boite', 'corbeille', { corbeille: true })).toEqual({ geste: 'restaurer' });
    expect(depot('boite', 'spam', { spam: true })).toEqual({ geste: 'pas_spam' });
    // Rien à y faire : l'endroit n'accepte pas le mail.
    expect(depot('boite')).toBeNull();
    expect(depot('l:x', 'l:x')).toBeNull();
    expect(depot('boite', 'l:x', {})).toBeNull();
    expect(depot('suivis', 'boite', { suivi: true })).toBeNull();
    expect(depot('tous', 'l:x', { enBoite: false })).toBeNull();
    expect(depot('l:z', 'corbeille', { corbeille: true })).toBeNull();
    for (const v of ['attente', 'envoyes', 'brouillons'] as const) expect(depot(v), v).toBeNull();
  });

  it('dit ce qui vient d’être fait, au singulier et au pluriel', () => {
    const un = (g: GesteMail, n = 1) => dit(g, n, MAINTENANT);
    expect(un({ geste: 'archiver' })).toBe('Conversation archivée.');
    expect(un({ geste: 'archiver' }, 3)).toBe('3 conversations archivées.');
    expect(un({ geste: 'corbeille' })).toBe('Conversation mise à la corbeille.');
    expect(un({ geste: 'non_lu' }, 2)).toBe('2 conversations marquées comme non lues.');
    expect(un({ geste: 'attente', jusqua: DEMAIN })).toBe(
      'Conversation en attente, elle revient demain à 8\u00a0h.',
    );
    expect(un({ geste: 'attente', jusqua: DEMAIN }, 2)).toBe(
      '2 conversations en attente, elles reviennent demain à 8\u00a0h.',
    );
    expect(un({ geste: 'attente', jusqua: null })).toBe(
      'Conversation remise dans la boîte de réception.',
    );
    expect(un({ geste: 'libeller', ajouter: ['x'], retirer: [] })).toBe('Libellés changés.');
    expect(dit(RANGER, 1, MAINTENANT, 'Banque')).toBe('Conversation rangée dans « Banque ».');
    expect(dit(RANGER, 2, MAINTENANT, 'Banque')).toBe('2 conversations rangées dans « Banque ».');
    // L'étoile change sous les yeux : l'annoncer n'apprendrait rien.
    expect(un({ geste: 'suivre' })).toBe('');
  });

  it('passe à la suivante quand la conversation est réglée, pas quand elle reste ouverte', () => {
    expect(quitte({ geste: 'archiver' })).toBe(true);
    expect(quitte({ geste: 'attente', jusqua: DEMAIN })).toBe(true);
    expect(quitte({ geste: 'attente', jusqua: null })).toBe(false);
    expect(quitte({ geste: 'lu' })).toBe(false);
    expect(quitte({ geste: 'libeller', ajouter: ['x'], retirer: [] })).toBe(false);
    expect(quitte(RANGER)).toBe(true);
    expect(quitte({ geste: 'suivre' })).toBe(false);
  });
});
