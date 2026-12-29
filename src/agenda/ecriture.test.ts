import { describe, expect, it } from 'vitest';
import { ecrivainIcs, type Depot } from './ecriture.js';
import { lireIcs } from './ical.js';
import {
  GesteImpossible,
  ModifieAilleurs,
  type Cible,
  type LectureAgenda,
  type SaisieEvenement,
} from './types.js';

// Un serveur d'agenda en mémoire, qui refuse une version périmée comme un vrai.
function memoire() {
  const fichiers = new Map<string, { version: string; ics: string }>();
  let n = 0;
  const depot: Depot = {
    lire: (cle) => {
      const f = fichiers.get(cle);
      return Promise.resolve(f ? { cle, ...f } : null);
    },
    poser: (cle, ics, version) => {
      if ((fichiers.get(cle)?.version ?? null) !== version)
        return Promise.reject(new ModifieAilleurs());
      n += 1;
      fichiers.set(cle, { version: `v${n}`, ics });
      return Promise.resolve({ cle, version: `v${n}`, ics });
    },
    retirer: (cle, version) => {
      if (fichiers.get(cle)?.version !== version) return Promise.reject(new ModifieAilleurs());
      fichiers.delete(cle);
      return Promise.resolve();
    },
  };
  return { depot, fichiers, ecrivain: ecrivainIcs(depot) };
}
const SAISIE: SaisieEvenement = {
  titre: 'Point fictif',
  description: null,
  lieu: null,
  debut: '2027-01-12T09:00:00.000Z',
  fin: '2027-01-12T10:00:00.000Z',
  journee: false,
  repetition: null,
  invites: [],
  rappelMin: null,
  occupe: true,
  lienVisio: null,
};
const ID = '0b9a5a8e-8a0e-4a51-9a51-0c6f7a1c2d3e';
const CLE = `/marc/perso/${ID}.ics`;
const QUI = { id: ID, idOs: null, organisateur: { adresse: 'marc@pilote.example', nom: 'Marc' } };
const lire = (ics: string) =>
  lireIcs(ics, {
    du: new Date('2027-01-01T00:00:00Z'),
    au: new Date('2027-02-28T00:00:00Z'),
    moi: [],
    cle: CLE,
    version: '',
  });
const objets = (l: LectureAgenda | 'relire') => {
  if (l === 'relire' || !('objets' in l)) throw new Error('des fichiers étaient attendus');
  return l;
};
const debuts = (l: LectureAgenda | 'relire') =>
  objets(l)
    .objets.flatMap((o) => lire(o.ics))
    .slice(0, 3)
    .map((e) => e.debut.toISOString());

describe('Écrire un événement dans son fichier', () => {
  const creer = async (plus: Partial<SaisieEvenement> = {}) => {
    const m = memoire();
    const fait = await m.ecrivain.creer('/marc/perso/', { ...SAISIE, ...plus }, QUI);
    const vu = lire(m.fichiers.get(CLE)!.ics);
    return { ...m, fait, vu };
  };

  it('crée, puis annule', async () => {
    const { fait, fichiers } = await creer();
    expect(fait.uid).toBe(ID);
    expect(fait.lecture).toMatchObject({
      objets: [{ cle: CLE, version: 'v1' }],
      presents: null,
      retires: [],
      partiel: true,
    });
    expect(await fait.defaire()).toMatchObject({ objets: [], retires: [CLE], partiel: true });
    expect(fichiers.size).toBe(0);
  });

  it('le même formulaire deux fois : un seul événement, et la dernière saisie l’emporte', async () => {
    const { ecrivain, fichiers } = await creer();
    await ecrivain.creer('/marc/perso', SAISIE, QUI);
    expect(fichiers.get(CLE)?.version).toBe('v1');
    const encore = await ecrivain.creer('/marc/perso', { ...SAISIE, titre: 'Corrigé' }, QUI);
    expect(fichiers.size).toBe(1);
    expect(lire(objets(encore.lecture).objets[0]!.ics)[0]?.titre).toBe('Corrigé');
  });

  it('déplace, puis remet', async () => {
    const { ecrivain, vu } = await creer();
    const fait = await ecrivain.modifier('/marc/perso/', vu[0]!, 'tout', {
      debut: '2027-01-13T09:00:00.000Z',
      fin: '2027-01-13T10:00:00.000Z',
    });
    expect(debuts(fait.lecture)).toEqual(['2027-01-13T09:00:00.000Z']);
    expect(debuts(await fait.defaire())).toEqual(['2027-01-12T09:00:00.000Z']);
  });

  it('une date d’une série, puis toutes, comme l’occurrence déplacée', async () => {
    const { ecrivain, vu } = await creer({ repetition: { rythme: 'semaine', jusquau: null } });
    const deux = vu[1]!;
    const seule = await ecrivain.modifier(
      '/marc/perso/',
      deux,
      { occurrence: deux.occurrence },
      { debut: '2027-01-20T14:00:00.000Z', fin: '2027-01-20T15:00:00.000Z' },
    );
    expect(debuts(seule.lecture)).toEqual([
      '2027-01-12T09:00:00.000Z',
      '2027-01-20T14:00:00.000Z',
      '2027-01-26T09:00:00.000Z',
    ]);
    expect(seule.invitation('REQUEST', QUI.organisateur, [])).toContain('RECURRENCE-ID');
    const trois = lire(objets(seule.lecture).objets[0]!.ics)[2]!;
    const toutes = await ecrivain.modifier('/marc/perso/', trois, 'tout', {
      debut: '2027-01-26T10:00:00.000Z',
      fin: '2027-01-26T11:00:00.000Z',
    });
    expect(debuts(toutes.lecture)).toEqual([
      '2027-01-12T10:00:00.000Z',
      '2027-01-20T14:00:00.000Z',
      '2027-01-26T10:00:00.000Z',
    ]);
  });

  it('supprime tout ou une date, puis remet', async () => {
    const { ecrivain, vu, fichiers } = await creer({
      repetition: { rythme: 'semaine', jusquau: '2027-01-20' },
    });
    const { occurrence } = vu[0]!;
    const une = await ecrivain.supprimer('/marc/perso/', vu[0]!, { occurrence });
    expect(debuts(une.lecture)).toEqual(['2027-01-19T09:00:00.000Z']);
    expect(une.invitation('CANCEL', QUI.organisateur, [])).toContain('RECURRENCE-ID');
    await une.defaire();
    const tout = await ecrivain.supprimer('/marc/perso/', vu[0]!, 'tout');
    expect(tout.lecture).toMatchObject({ retires: [CLE] });
    expect(fichiers.size).toBe(0);
    expect(tout.invitation('CANCEL', QUI.organisateur, [])).toContain('RRULE');
    expect(debuts(await tout.defaire())).toHaveLength(2);
  });

  it('changé ailleurs, dans ce que Marc voyait : rien n’est écrit', async () => {
    const { ecrivain, vu, depot, fichiers } = await creer();
    const cible: Cible = vu[0]!;
    const ailleurs = fichiers
      .get(CLE)!
      .ics.replace('SUMMARY:Point fictif', 'SUMMARY:Changé au téléphone');
    await depot.poser(CLE, ailleurs, 'v1');
    for (const geste of [
      () => ecrivain.modifier('/marc/perso/', cible, 'tout', { lieu: 'Annecy' }),
      () => ecrivain.supprimer('/marc/perso/', cible, 'tout'),
    ])
      await expect(geste()).rejects.toBeInstanceOf(ModifieAilleurs);
    expect(fichiers.get(CLE)).toEqual({ version: 'v2', ics: ailleurs });
  });

  it('une réponse d’invité arrivée entre-temps n’empêche rien, et reste', async () => {
    const { ecrivain, vu, depot, fichiers } = await creer({
      invites: [{ adresse: 'zoe@acme.example', nom: null }],
    });
    await depot.poser(CLE, fichiers.get(CLE)!.ics.replace('NEEDS-ACTION', 'ACCEPTED'), 'v1');
    const fait = await ecrivain.modifier('/marc/perso/', vu[0]!, 'tout', { lieu: 'Annecy' });
    const [e] = objets(fait.lecture).objets.flatMap((o) => lire(o.ics));
    expect(e).toMatchObject({ lieu: 'Annecy' });
    expect(fichiers.get(CLE)!.ics).toContain('ACCEPTED');
  });

  it('deux changements s’annulent l’un après l’autre, mais pas par-dessus un troisième', async () => {
    const { ecrivain, vu, depot, fichiers, fait: cree } = await creer();
    const un = await ecrivain.modifier('/marc/perso/', vu[0]!, 'tout', { titre: 'Un' });
    const deux = await ecrivain.modifier('/marc/perso/', lire(fichiers.get(CLE)!.ics)[0]!, 'tout', {
      titre: 'Deux',
    });
    await expect(un.defaire()).rejects.toBeInstanceOf(ModifieAilleurs);
    await deux.defaire();
    await un.defaire();
    expect(lire(fichiers.get(CLE)!.ics)[0]?.titre).toBe('Point fictif');
    const { ics, version } = fichiers.get(CLE)!;
    const change = await depot.poser(CLE, ics.replace('Point fictif', 'Au téléphone'), version);
    await expect(cree.defaire()).rejects.toBeInstanceOf(ModifieAilleurs);
    await depot.poser(CLE, ics, change.version);
    await cree.defaire();
    expect(fichiers.size).toBe(0);
  });

  it('un invité, une visio ou un rappel ajoutés ailleurs : pas effacés sans le dire', async () => {
    const zoe = { adresse: 'zoe@acme.example', nom: null };
    const { ecrivain, vu, depot, fichiers } = await creer({ invites: [zoe], rappelMin: 10 });
    const avec = fichiers
      .get(CLE)!
      .ics.replace('ATTENDEE', 'ATTENDEE:mailto:paul@acme.example\r\nATTENDEE')
      .replace('TRIGGER:-PT10M', 'TRIGGER:-PT1H')
      .replace('SUMMARY', 'LOCATION:https://meet.example/x\r\nSUMMARY');
    await depot.poser(CLE, avec, 'v1');
    const cible: Cible = { ...vu[0]!, lieu: 'https://meet.example/x' };
    for (const saisie of [{ invites: [zoe] }, { rappelMin: 5 }])
      await expect(ecrivain.modifier('/marc/perso/', cible, 'tout', saisie)).rejects.toBeInstanceOf(
        ModifieAilleurs,
      );
    // Un changement qui n'y touche pas passe, et les garde.
    await ecrivain.modifier('/marc/perso/', cible, 'tout', { titre: 'Neuf' });
    expect(fichiers.get(CLE)!.ics).toContain('paul@acme.example');
  });

  it('supprimé ailleurs : à changer, c’est trop tard ; à supprimer, c’est déjà fait', async () => {
    const { ecrivain, vu, fichiers } = await creer();
    fichiers.clear();
    await expect(
      ecrivain.modifier('/marc/perso/', vu[0]!, 'tout', { titre: 'X' }),
    ).rejects.toBeInstanceOf(ModifieAilleurs);
    const fait = await ecrivain.supprimer('/marc/perso/', vu[0]!, 'tout');
    expect(fait.lecture).toMatchObject({ retires: [CLE] });
    await expect(fait.defaire()).rejects.toBeInstanceOf(ModifieAilleurs);
  });

  it('une saisie impossible n’écrit rien', async () => {
    const { ecrivain, vu, fichiers } = await creer();
    await expect(
      ecrivain.modifier('/marc/perso/', vu[0]!, 'tout', {
        debut: '2027-01-13T09:00:00.000Z',
        fin: '2027-01-13T08:00:00.000Z',
      }),
    ).rejects.toBeInstanceOf(GesteImpossible);
    expect(fichiers.get(CLE)?.version).toBe('v1');
  });

  describe('répondre à une invitation reçue', () => {
    const recue = (jour: string) =>
      [
        'BEGIN:VCALENDAR',
        'METHOD:REQUEST',
        'BEGIN:VEVENT',
        'UID:recu@boreal.example',
        `DTSTART:202701${jour}T090000Z`,
        `DTEND:202701${jour}T100000Z`,
        'SUMMARY:Point reçu',
        'ORGANIZER:mailto:claire@boreal.example',
        'ATTENDEE;PARTSTAT=NEEDS-ACTION:mailto:marc@pilote.example',
        'END:VEVENT',
        'END:VCALENDAR',
        '',
      ].join('\r\n');
    const o = { cle: null, id: ID, moi: ['marc@pilote.example'] };
    const vu = (ics: string) =>
      lireIcs(ics, {
        du: new Date('2027-01-01T00:00:00Z'),
        au: new Date('2027-02-28T00:00:00Z'),
        moi: o.moi,
        cle: CLE,
        version: '',
      }).map((e) => [e.debut.getUTCDate(), e.maReponse]);

    it('ajoute l’événement, change de réponse, puis remet chaque fois', async () => {
      const { ecrivain, fichiers } = memoire();
      const oui = await ecrivain.repondre('/marc/perso/', {
        ...o,
        ics: recue('12'),
        reponse: 'oui',
      });
      expect(oui.uid).toBe('recu@boreal.example');
      expect(vu(fichiers.get(CLE)!.ics)).toEqual([[12, 'oui']]);
      // Le même clic deux fois, ou un autre choix : un seul événement.
      const non = await ecrivain.repondre('/marc/perso/', {
        ...o,
        ics: recue('12'),
        reponse: 'non',
      });
      expect(fichiers.size).toBe(1);
      expect(vu(fichiers.get(CLE)!.ics)).toEqual([[12, 'non']]);
      await non.defaire();
      expect(vu(fichiers.get(CLE)!.ics)).toEqual([[12, 'oui']]);
      await oui.defaire();
      expect(fichiers.size).toBe(0);
    });

    it('déjà dans l’agenda sous un autre nom de fichier : c’est lui qui change', async () => {
      const { ecrivain, fichiers } = memoire();
      fichiers.set('/marc/perso/tel.ics', { version: 'v0', ics: recue('12') });
      const fait = await ecrivain.repondre('/marc/perso/', {
        ...o,
        cle: '/marc/perso/tel.ics',
        ics: recue('13'),
        reponse: 'oui',
      });
      expect([...fichiers.keys()]).toEqual(['/marc/perso/tel.ics']);
      expect(vu(fichiers.get('/marc/perso/tel.ics')!.ics)).toEqual([[13, 'oui']]);
      await fait.defaire();
      expect(vu(fichiers.get('/marc/perso/tel.ics')!.ics)).toEqual([[12, 'attente']]);
    });
  });
});
