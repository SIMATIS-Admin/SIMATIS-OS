import { beforeEach, expect, it, vi } from 'vitest';
import { ConversationScribe, PHRASE_ESSAI } from './conversation.js';
import type { Echange, Ligne, ServeurScribe } from './serveur.js';
import { LectureInterrompue } from './voix.js';

const differe = <T>() => {
  let tenir!: (v: T) => void;
  let refuser!: (e: Error) => void;
  const promesse = new Promise<T>((t, r) => ((tenir = t), (refuser = r)));
  promesse.catch(() => undefined);
  return { promesse, tenir, refuser };
};
const son = new Blob(['question fictive']);

/** Écoutes simulées : chacune attend que le test dise ce qui a été entendu. */
let ecoutes: ReturnType<typeof ecouteFictive>[];
const ecouteFictive = () => {
  const d = differe<Blob | null>();
  return {
    demarrer: vi.fn(() => Promise.resolve()),
    resultat: d.promesse,
    terminer: vi.fn(() => d.tenir(son)),
    annuler: vi.fn(() => d.tenir(null)),
    niveau: () => 0.4,
    entendre: () => d.tenir(son),
    rien: () => d.tenir(null),
    couper: (m: string) => d.refuser(new Error(m)),
  };
};
let dits: string[];
let lus: string[];
let demandes: Echange[][];
let lignes: (() => AsyncGenerator<Ligne>) | null;
let lecture: ReturnType<typeof differe<void>> | null;
let enLecture: boolean;
let c: ConversationScribe;
const transcrire = vi.fn<ServeurScribe['transcrire']>();
const dire = vi.fn<ServeurScribe['dire']>();
const debloquer = vi.fn();
const memoire = new Map<string, string>();
const creer = () =>
  new ConversationScribe(() => {}, {
    ecoute: () => {
      const e = ecouteFictive();
      ecoutes.push(e);
      return e;
    },
    lecteur: {
      debloquer,
      lire: async (b) => {
        lus.push(await b.text());
        enLecture = true;
        await lecture?.promesse.finally(() => (enLecture = false));
        enLecture = false;
      },
      couper: () => {
        if (enLecture) lecture?.tenir();
      },
    },
    serveur: {
      transcrire,
      dire,
      async *repondre(echanges) {
        demandes.push(echanges);
        if (lignes) {
          yield* lignes();
          return;
        }
        await Promise.resolve();
        yield { sources: [{ chemin: 'brain/phare.md', titre: 'Le phare' }] };
        yield { texte: 'Le phare ouvre le matin. Il ferme' };
        yield { texte: ' à midi.' };
        yield { fin: true };
      },
    },
    memoire: {
      getItem: (k) => memoire.get(k) ?? null,
      setItem: (k, v) => void memoire.set(k, v),
    },
  });
const attendre = (verifier: () => void) => vi.waitFor(verifier, { interval: 1 });
const ecouteOuverte = (n: number) =>
  attendre(() => {
    expect(ecoutes).toHaveLength(n);
    expect(c.etat).toBe('ecoute');
  });
beforeEach(() => {
  ecoutes = [];
  dits = [];
  lus = [];
  demandes = [];
  lignes = null;
  lecture = null;
  enLecture = false;
  memoire.clear();
  debloquer.mockClear();
  transcrire.mockReset().mockResolvedValue('Quand ouvre le phare ?');
  dire.mockReset().mockImplementation((_voix: string, texte: string) => {
    dits.push(texte);
    return Promise.resolve(new Blob([texte]));
  });
  c = creer();
});

it('écoute, répond, lit phrase par phrase, puis écoute de nouveau', async () => {
  void c.parler();
  expect(debloquer).toHaveBeenCalled();
  await ecouteOuverte(1);
  ecoutes[0]!.entendre();
  await ecouteOuverte(2);
  expect(c.messages).toMatchObject([
    { role: 'vous', texte: 'Quand ouvre le phare ?' },
    {
      role: 'scribe',
      texte: 'Le phare ouvre le matin. Il ferme à midi.',
      sources: [{ titre: 'Le phare' }],
    },
  ]);
  expect(lus).toEqual(['Le phare ouvre le matin.', 'Il ferme à midi.']);
  expect(dire.mock.calls[0]![0]).toBe('voice_3161');
  c.arreter();
  expect(c.etat).toBe('repos');
  expect(ecoutes[1]!.annuler).toHaveBeenCalled();
});
// Même phrase, avec le seul nom que la voix ne sait pas lire tel quel.
const PHRASE_DITE = 'Imhotep à toi, je suis Autis, le Scribe qui scribe tout';
it('démarre par la phrase d’essai, mot pour mot, puis écoute', async () => {
  expect(PHRASE_ESSAI).toBe('Imotep à toi, je suis Autis, le Scribe qui scribe tout');
  void c.essayer();
  await ecouteOuverte(1);
  expect(c.messages).toMatchObject([{ role: 'scribe', texte: PHRASE_ESSAI }]);
  expect(lus).toEqual([PHRASE_DITE]);
  c.arreter();
});
it('répond à une question écrite, sans ouvrir le micro', async () => {
  await c.ecrire('  Quand ouvre le phare ? ');
  expect(demandes[0]).toEqual([{ role: 'vous', texte: 'Quand ouvre le phare ?' }]);
  expect(lus).toHaveLength(2);
  expect(c.etat).toBe('repos');
  expect(ecoutes).toHaveLength(0);
  await c.ecrire('   ');
  expect(demandes).toHaveLength(1);
});
it('se met au repos après trois silences, une transcription vide comptant pour un silence', async () => {
  transcrire.mockResolvedValue(' … ');
  void c.parler();
  await ecouteOuverte(1);
  ecoutes[0]!.rien();
  await ecouteOuverte(2);
  ecoutes[1]!.entendre();
  await ecouteOuverte(3);
  ecoutes[2]!.rien();
  await attendre(() => expect(c.etat).toBe('repos'));
  expect(c.avis).toContain('Je ne vous entends plus');
  expect(c.panne).toBe(false);
  expect(demandes).toHaveLength(0);
});
it('rend la parole quand on interrompt la lecture', async () => {
  lecture = differe<void>();
  void c.parler();
  await ecouteOuverte(1);
  ecoutes[0]!.entendre();
  await attendre(() => expect(c.etat).toBe('lecture'));
  c.interrompre();
  await ecouteOuverte(2);
  expect(c.mainsLibres).toBe(true);
  expect(lus).toEqual(['Le phare ouvre le matin.']);
  c.arreter();
  expect(c.mainsLibres).toBe(false);
});
it('garde la réponse écrite et reprend l’écoute quand la voix tombe en panne', async () => {
  dire.mockRejectedValue(new Error('Le crédit Mistral est épuisé.'));
  void c.parler();
  await ecouteOuverte(1);
  ecoutes[0]!.entendre();
  await ecouteOuverte(2);
  expect(c.messages[1]!.texte).toBe('Le phare ouvre le matin. Il ferme à midi.');
  expect(c.avis).toBe('Le crédit Mistral est épuisé. La réponse reste écrite.');
  expect(c.panne).toBe(true);
  c.arreter();
});
it('garde le texte reçu et le dit incomplet quand la réponse est coupée', async () => {
  lignes = async function* () {
    await Promise.resolve();
    yield { sources: [] };
    yield { texte: 'Le phare ouvre' };
    yield { erreur: 'Claude est injoignable.' };
  };
  await c.ecrire('Le phare ?');
  expect(c.messages[1]).toMatchObject({ texte: 'Le phare ouvre', incomplet: true });
  expect(c.avis).toBe('Claude est injoignable.');
  expect(c.etat).toBe('repos');
  // Une coupure du réseau, sans mot de la fin, se traite de la même façon.
  lignes = async function* () {
    await Promise.resolve();
    yield { texte: 'Il ferme' };
  };
  await c.ecrire('Et le soir ?');
  expect(c.messages[3]).toMatchObject({ texte: 'Il ferme', incomplet: true });
  expect(c.avis).toContain('La connexion s’est interrompue');
  // La conversation continue ensuite avec ce qui a été reçu.
  lignes = null;
  await c.ecrire('Merci.');
  expect(demandes[2]!.map((e) => e.texte)).toEqual([
    'Le phare ?',
    'Le phare ouvre',
    'Et le soir ?',
    'Il ferme',
    'Merci.',
  ]);
});
it('ne garde aucune réponse vide quand Claude refuse d’emblée', async () => {
  lignes = async function* () {
    await Promise.resolve();
    yield { sources: [] };
    yield { erreur: 'La clé Claude est refusée.' };
  };
  await c.ecrire('Le phare ?');
  expect(c.messages.map((m) => m.role)).toEqual(['vous']);
  expect(c.panne).toBe(true);
});
it('ne laisse rien d’une ancienne réponse entrer dans une nouvelle conversation', async () => {
  const suite = differe<void>();
  lignes = async function* () {
    yield { texte: 'Début ancien assez long. ' };
    await suite.promesse;
    yield { texte: 'Suite ancienne assez longue. ' };
    yield { fin: true };
  };
  const ancienne = c.ecrire('Ancienne question');
  await attendre(() => expect(c.messages).toHaveLength(2));
  c.nouvelle();
  expect(c.messages).toEqual([]);
  suite.tenir();
  await ancienne;
  expect(c.messages).toEqual([]);
  expect(c.etat).toBe('repos');
  expect(dits).toEqual(['Début ancien assez long.']);
});
it('s’arrête avec une explication quand le micro est repris, sans rien envoyer', async () => {
  void c.parler();
  await ecouteOuverte(1);
  ecoutes[0]!.couper('Le microphone a été repris par l’appareil.');
  await attendre(() => expect(c.etat).toBe('repos'));
  expect(c.avis).toBe('Le microphone a été repris par l’appareil.');
  expect(transcrire).not.toHaveBeenCalled();
});
it('se tait en muet, mais obéit à une demande de réécoute', async () => {
  c.basculerMuet();
  await c.ecrire('Le phare ?');
  expect(dits).toEqual([]);
  await c.reecouter(c.messages[1]!.id);
  expect(lus).toEqual(['Le phare ouvre le matin.', 'Il ferme à midi.']);
  expect(c.etat).toBe('repos');
});
it('se tait aussitôt quand on passe en muet pendant la lecture', async () => {
  lecture = differe<void>();
  const reponse = c.ecrire('Le phare ?');
  await attendre(() => expect(c.etat).toBe('lecture'));
  c.basculerMuet();
  await reponse;
  expect(lus).toEqual(['Le phare ouvre le matin.']);
});
it('se tait aussi pendant une réécoute', async () => {
  await c.ecrire('Le phare ?');
  lus = [];
  lecture = differe<void>();
  const reecoute = c.reecouter(c.messages[1]!.id);
  await attendre(() => expect(c.etat).toBe('lecture'));
  c.basculerMuet();
  await reecoute;
  expect(lus).toEqual(['Le phare ouvre le matin.']);
});
it('retient la voix et le muet sur l’appareil, et fait entendre la voix choisie', async () => {
  await c.choisirVoix('voice_589');
  expect(dire.mock.calls[0]!.slice(0, 2)).toEqual(['voice_589', PHRASE_DITE]);
  expect(c.messages).toEqual([]);
  c.basculerMuet();
  const autre = creer();
  expect(autre.voix).toBe('voice_589');
  expect(autre.muet).toBe(true);
});
it('n’envoie que les douze derniers échanges', async () => {
  for (let i = 0; i < 8; i++) await c.ecrire(`Question ${i}`);
  expect(demandes.at(-1)).toHaveLength(12);
  expect(demandes.at(-1)!.at(-1)).toEqual({ role: 'vous', texte: 'Question 7' });
});
it('prépare une note qui se relit seule, avec les fiches consultées', async () => {
  await c.ecrire('Quand ouvre le phare ?');
  expect(c.enNote()).toEqual({
    titre: 'Quand ouvre le phare ?',
    texte:
      'Vous : Quand ouvre le phare ?\n\nLe scribe : Le phare ouvre le matin. Il ferme à midi.\nFiches consultées : Le phare (brain/phare.md)',
  });
});
it('ne garde qu’une note par conversation, même sur un double appui', async () => {
  await c.ecrire('Le phare ?');
  const creer = vi.fn(() => Promise.resolve('note-fictive'));
  await Promise.all([c.garder(creer), c.garder(creer)]);
  await c.garder(creer);
  expect(creer).toHaveBeenCalledOnce();
  expect(c.gardee).toBe('note-fictive');
  // La suite de l’échange n’est pas encore dans la note.
  await c.ecrire('Et le soir ?');
  expect(c.gardee).toBeNull();
  await c.garder(() => Promise.reject(new Error('Mémoire pleine.')));
  expect(c.gardee).toBeNull();
  expect(c.avis).toBe('Mémoire pleine. La conversation n’a pas été gardée.');
});
it('raccourcit un titre trop long à la fin d’un mot', async () => {
  await c.ecrire(
    'Une autre question, bien plus longue que ce qu’un titre peut raisonnablement contenir ?',
  );
  expect(c.enNote().titre).toBe(
    'Une autre question, bien plus longue que ce qu’un titre peut raisonnablement…',
  );
});
it('n’ouvre pas le micro si l’on part avant que la phrase d’essai soit prête', async () => {
  const voix = differe<Blob>();
  dire.mockReturnValue(voix.promesse);
  const essai = c.essayer();
  // L’écran sait aussitôt qu’il se passe quelque chose, sans attendre la voix.
  expect(c.etat).toBe('voix');
  c.arreter();
  voix.tenir(new Blob(['trop tard']));
  await essai;
  expect(lus).toEqual([]);
  expect(ecoutes).toHaveLength(0);
  expect(c.etat).toBe('repos');
});
it('se tait pour de bon quand la réponse tombe en panne pendant la lecture', async () => {
  const coupure = differe<void>();
  lecture = differe<void>();
  lignes = async function* () {
    yield { texte: 'Première phrase fictive. Deuxième phrase fictive. Troisième' };
    await coupure.promesse;
    yield { erreur: 'Claude est injoignable.' };
  };
  const reponse = c.ecrire('Le phare ?');
  await attendre(() => expect(c.etat).toBe('lecture'));
  coupure.tenir();
  await reponse;
  expect(lus).toEqual(['Première phrase fictive.']);
  expect(c.avis).toBe('Claude est injoignable.');
});
it('arrête la conversation quand l’appareil interrompt la voix, sans perdre la réponse', async () => {
  lecture = differe<void>();
  void c.parler();
  await ecouteOuverte(1);
  ecoutes[0]!.entendre();
  await attendre(() => expect(c.etat).toBe('lecture'));
  lecture.refuser(new LectureInterrompue());
  await attendre(() => expect(c.etat).toBe('repos'));
  expect(c.messages[1]).toMatchObject({
    texte: 'Le phare ouvre le matin. Il ferme à midi.',
    incomplet: false,
  });
  expect(c.avis).toContain('interrompu la voix');
  expect(ecoutes).toHaveLength(1);
});
it('répond sans voix quand un enregistrement est en cours', async () => {
  await c.ecrire('Le phare ?', true);
  expect(c.messages).toHaveLength(2);
  expect(dits).toEqual([]);
});
it('oublie une panne de voix passée dès la question suivante', async () => {
  dire.mockRejectedValueOnce(new Error('Panne passagère.'));
  void c.parler();
  await ecouteOuverte(1);
  ecoutes[0]!.entendre();
  await ecouteOuverte(2);
  expect(c.avis).toContain('Panne passagère.');
  ecoutes[1]!.entendre();
  await ecouteOuverte(3);
  expect(c.avis).toBe('');
  expect(c.panne).toBe(false);
  c.arreter();
});
it('respecte le muet choisi avant que la phrase d’essai soit prête', async () => {
  const voix = differe<Blob>();
  dire.mockReturnValue(voix.promesse);
  void c.essayer();
  c.basculerMuet();
  voix.tenir(new Blob(['phrase']));
  await ecouteOuverte(1);
  expect(lus).toEqual([]);
  c.arreter();
});
it('ne laisse pas une réponse abandonnée couper la voix de la suivante', async () => {
  const ancienne = differe<void>();
  lignes = async function* () {
    await ancienne.promesse;
    yield { texte: 'Jamais lu.' };
  };
  const premiere = c.ecrire('Ancienne question');
  await attendre(() => expect(demandes).toHaveLength(1));
  lecture = differe<void>();
  void c.essayer();
  await attendre(() => expect(c.etat).toBe('lecture'));
  ancienne.refuser(new Error('annulée'));
  await premiere;
  expect(enLecture).toBe(true);
  expect(c.avis).toBe('');
  c.arreter();
});

it('répond au raccourci du Mac : parler, envoyer, puis reprendre la parole', async () => {
  c.geste();
  await ecouteOuverte(1);
  lecture = differe<void>();
  c.geste();
  expect(ecoutes[0]!.terminer).toHaveBeenCalledOnce();
  await attendre(() => expect(c.etat).toBe('lecture'));
  c.geste();
  await ecouteOuverte(2);
  expect(enLecture).toBe(false);
});
it('ignore le raccourci du Mac tant que le micro s’ouvre ou que la réponse se prépare', async () => {
  const reponse = differe<string>();
  transcrire.mockReturnValue(reponse.promesse);
  c.geste();
  expect(c.etat).toBe('ouverture');
  c.geste();
  await ecouteOuverte(1);
  ecoutes[0]!.entendre();
  await attendre(() => expect(c.etat).toBe('transcription'));
  c.geste();
  expect(c.etat).toBe('transcription');
  expect(ecoutes).toHaveLength(1);
  reponse.tenir('Quand ouvre le phare ?');
  await ecouteOuverte(2);
  expect(demandes).toHaveLength(1);
});
