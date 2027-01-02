import { EcouteScribe } from './ecoute.js';
import { decouper, pourLaVoix } from './phrases.js';
import { serveurScribe, type Echange, type ServeurScribe, type Source } from './serveur.js';
import { LecteurVoix, LectureInterrompue } from './voix.js';

export const PHRASE_ESSAI = 'Imotep à toi, je suis Autis, le Scribe qui scribe tout';
export type EtatScribe =
  'repos' | 'voix' | 'ouverture' | 'ecoute' | 'transcription' | 'reflexion' | 'lecture';
export type MessageScribe = {
  id: string;
  role: 'vous' | 'scribe';
  texte: string;
  sources?: Source[];
  /** La réponse s’est arrêtée avant sa fin : panne, ou interruption voulue. */
  incomplet?: boolean;
};

const VOIX_DEFAUT = 'voice_3161';
const CLE_VOIX = 'autis-scribe-voix';
const CLE_MUET = 'autis-scribe-muet';
const SILENCES_MAX = 3;
const ECHANGES_MAX = 12;
const TITRE_MAX = 80;

type Outils = {
  ecoute: () => Pick<EcouteScribe, 'demarrer' | 'resultat' | 'terminer' | 'annuler' | 'niveau'>;
  lecteur: Pick<LecteurVoix, 'debloquer' | 'lire' | 'couper'>;
  serveur: ServeurScribe;
  memoire: Pick<Storage, 'getItem' | 'setItem'>;
};
const outilsReels = (): Outils => ({
  ecoute: () => new EcouteScribe(),
  lecteur: new LecteurVoix(),
  serveur: serveurScribe,
  memoire: localStorage,
});
const motif = (e: unknown) =>
  e instanceof Error ? e.message : 'Le scribe a rencontré un problème. Réessayez.';

/**
 * Une conversation avec le scribe, indépendante de l’écran : elle survit au changement de rubrique.
 * Chaque geste ouvre un nouveau passage et annule le précédent, dont plus rien ne doit arriver.
 */
export class ConversationScribe {
  etat: EtatScribe = 'repos';
  messages: MessageScribe[] = [];
  avis = '';
  panne = false;
  /** Note qui contient déjà toute la conversation. */
  gardee: string | null = null;
  private gardeEnCours = false;
  /** L’écoute reprend après chaque réponse. */
  mainsLibres = false;
  muet: boolean;
  voix: string;
  private passage = new AbortController();
  private ecoute: ReturnType<Outils['ecoute']> | null = null;
  private outils: Outils;
  constructor(
    private notifier: () => void,
    outils?: Outils,
  ) {
    this.outils = outils ?? outilsReels();
    this.voix = this.outils.memoire.getItem(CLE_VOIX) ?? VOIX_DEFAUT;
    this.muet = this.outils.memoire.getItem(CLE_MUET) === 'oui';
  }
  readonly niveau = () => this.ecoute?.niveau() ?? null;

  /** À appeler pendant l’appui, sans rien attendre avant : c’est ce qui autorise le son. */
  private ouvrir(): AbortSignal {
    this.fermer();
    this.outils.lecteur.debloquer();
    return this.passage.signal;
  }
  private fermer() {
    this.passage.abort();
    this.passage = new AbortController();
    this.ecoute?.annuler();
    this.ecoute = null;
    this.outils.lecteur.couper();
    this.avis = '';
    this.panne = false;
    this.mainsLibres = false;
  }
  private passer(etat: EtatScribe) {
    this.etat = etat;
    this.notifier();
  }
  private ajouter(message: Omit<MessageScribe, 'id'>) {
    const m = { id: crypto.randomUUID(), ...message };
    this.messages.push(m);
    this.gardee = null;
    this.notifier();
    return m;
  }

  /** Conversation mains libres : écoute, réponse, lecture, puis de nouveau écoute. */
  async parler() {
    await this.boucle(this.ouvrir());
  }
  /** Le scribe se présente à voix haute, puis écoute. */
  async essayer() {
    const signal = this.ouvrir();
    this.ajouter({ role: 'scribe', texte: PHRASE_ESSAI });
    if (!this.muet) {
      this.passer('voix');
      await this.dire([PHRASE_ESSAI], signal, () => this.muet);
    }
    if (!signal.aborted) await this.boucle(signal);
  }
  /** `sansVoix` : un enregistrement est en cours, et la voix du scribe y entrerait. */
  async ecrire(texte: string, sansVoix = false) {
    if (!texte.trim()) return;
    const signal = this.ouvrir();
    await this.repondre(texte.trim(), signal, sansVoix);
    if (!signal.aborted) this.passer('repos');
  }
  /** Envoie la question sans attendre le silence. */
  envoyer() {
    this.ecoute?.terminer();
  }
  interrompre() {
    void this.parler();
  }
  /** Le raccourci du Mac : une seule commande, qui fait ce que le moment demande. */
  geste() {
    if (this.etat === 'ecoute') this.envoyer();
    else if (this.etat === 'repos' || this.etat === 'lecture') void this.parler();
  }
  arreter(avis = '', panne = false) {
    this.fermer();
    this.avis = avis;
    this.panne = panne;
    this.passer('repos');
  }
  nouvelle() {
    this.messages = [];
    this.gardee = null;
    this.arreter();
  }
  async reecouter(id: string) {
    const m = this.messages.find((m) => m.id === id);
    if (!m) return;
    const signal = this.ouvrir();
    this.passer('voix');
    // Demander à réécouter prime sur le muet, sauf s’il est choisi pendant la lecture.
    const muetAvant = this.muet;
    await this.dire(decouper(m.texte, true).phrases, signal, () => this.muet && !muetAvant);
    if (!signal.aborted) this.passer('repos');
  }
  /** Retient la voix et la fait entendre : son nom seul ne dit rien. */
  async choisirVoix(id: string) {
    this.voix = id;
    this.outils.memoire.setItem(CLE_VOIX, id);
    const signal = this.ouvrir();
    this.passer('voix');
    await this.dire([PHRASE_ESSAI], signal);
    if (!signal.aborted) this.passer('repos');
  }
  basculerMuet() {
    this.muet = !this.muet;
    this.outils.memoire.setItem(CLE_MUET, this.muet ? 'oui' : 'non');
    if (this.muet) this.outils.lecteur.couper();
    this.notifier();
  }
  /** La note a été supprimée depuis : la conversation peut être gardée de nouveau. */
  oublierNote() {
    this.gardee = null;
  }
  /** Garde la conversation en note ; un second appui pendant l’écriture n’en crée pas une autre. */
  async garder(creer: (note: { titre: string; texte: string }) => Promise<string>) {
    if (this.gardee || this.gardeEnCours) return;
    const dernier = this.messages.at(-1);
    this.gardeEnCours = true;
    try {
      const id = await creer(this.enNote());
      // Un échange ajouté entre-temps n’est pas dans la note.
      if (this.messages.at(-1) === dernier) this.gardee = id;
    } catch (e) {
      this.avis = `${motif(e)} La conversation n’a pas été gardée.`;
      this.panne = true;
    } finally {
      this.gardeEnCours = false;
      this.notifier();
    }
  }
  enNote() {
    const question = this.messages.find((m) => m.role === 'vous')?.texte ?? 'Le scribe';
    return {
      titre:
        question.length <= TITRE_MAX
          ? question
          : `${question.slice(0, TITRE_MAX).replace(/\s+\S*$/, '')}…`,
      texte: this.messages
        .map((m) =>
          [
            `${m.role === 'vous' ? 'Vous' : 'Le scribe'} : ${m.texte}${m.incomplet ? ' […]' : ''}`,
            m.sources?.length &&
              `Fiches consultées : ${m.sources.map((s) => `${s.titre} (${s.chemin})`).join(', ')}`,
          ]
            .filter(Boolean)
            .join('\n'),
        )
        .join('\n\n'),
    };
  }

  private async boucle(signal: AbortSignal) {
    this.mainsLibres = true;
    let silences = 0;
    while (!signal.aborted) {
      let question: string | null;
      try {
        question = await this.entendre(signal);
      } catch (e) {
        if (!signal.aborted) this.arreter(motif(e), true);
        return;
      }
      if (signal.aborted) return;
      if (!question) {
        if (++silences < SILENCES_MAX) continue;
        return this.arreter('Je ne vous entends plus. Touchez « Parler » pour reprendre.');
      }
      silences = 0;
      const complete = await this.repondre(question, signal);
      if (signal.aborted) return;
      if (!complete) {
        this.mainsLibres = false;
        return this.passer('repos');
      }
    }
  }
  /** Question entendue, ou null pour un silence. */
  private async entendre(signal: AbortSignal): Promise<string | null> {
    this.passer('ouverture');
    const ecoute = this.outils.ecoute();
    this.ecoute = ecoute;
    await ecoute.demarrer();
    if (signal.aborted) return null;
    this.passer('ecoute');
    const son = await ecoute.resultat;
    if (signal.aborted) return null;
    this.ecoute = null;
    if (!son) return null;
    this.passer('transcription');
    const texte = (await this.outils.serveur.transcrire(son, signal)).trim();
    // Un bruit sans parole se transcrit parfois par une ponctuation seule.
    return /[\p{L}\p{N}]/u.test(texte) ? texte : null;
  }
  /** Rend vrai si la réponse est arrivée entière, même quand la voix a manqué. */
  private async repondre(
    question: string,
    signal: AbortSignal,
    sansVoix = false,
  ): Promise<boolean> {
    this.avis = '';
    this.panne = false;
    this.ajouter({ role: 'vous', texte: question });
    this.passer('reflexion');
    const echanges: Echange[] = this.messages
      .slice(-ECHANGES_MAX)
      .map(({ role, texte }) => ({ role, texte }));
    const phrases = new FilePhrases();
    let coupee = false;
    const voix =
      this.muet || sansVoix
        ? Promise.resolve()
        : this.dire(phrases, signal, () => coupee || this.muet, ' La réponse reste écrite.');
    let reponse: MessageScribe | null = null;
    let sources: Source[] = [];
    let attente = '';
    let complete = false;
    try {
      for await (const ligne of this.outils.serveur.repondre(echanges, signal)) {
        if (signal.aborted) break;
        if (ligne.sources) sources = ligne.sources;
        if (ligne.erreur) throw new Error(ligne.erreur);
        if (ligne.fin) complete = true;
        if (!ligne.texte) continue;
        reponse ??= this.ajouter({ role: 'scribe', texte: '', sources, incomplet: true });
        reponse.texte += ligne.texte;
        this.notifier();
        const d = decouper(attente + ligne.texte);
        attente = d.reste;
        phrases.ajouter(d.phrases);
      }
      if (!complete && !signal.aborted)
        throw new Error('La connexion s’est interrompue avant la fin de la réponse.');
      if (complete && reponse) {
        reponse.incomplet = false;
        phrases.ajouter(decouper(attente, true).phrases);
        this.notifier();
      }
    } catch (e) {
      if (!signal.aborted) {
        this.avis = motif(e);
        this.panne = true;
        coupee = true;
        this.outils.lecteur.couper();
      }
    }
    phrases.fermer();
    await voix;
    return complete;
  }
  /** Dit les phrases dans l’ordre ; chacune est préparée pendant que la précédente se lit. */
  private async dire(
    phrases: Iterable<string> | AsyncIterable<string>,
    signal: AbortSignal,
    seTaire = () => false,
    precision = '',
  ) {
    let suite = Promise.resolve();
    let echec: unknown = null;
    const inutile = () => signal.aborted || echec !== null || seTaire();
    for await (const phrase of phrases) {
      const texte = pourLaVoix(phrase);
      if (!texte || inutile()) continue;
      const son = this.outils.serveur.dire(this.voix, texte, signal);
      son.catch(() => undefined);
      suite = suite
        .then(async () => {
          if (inutile()) return;
          const blob = await son;
          if (inutile()) return;
          this.passer('lecture');
          await this.outils.lecteur.lire(blob);
        })
        .catch((e: unknown) => {
          echec ??= e;
        });
    }
    await suite;
    if (!echec || signal.aborted) return;
    // Poursuivre rouvrirait le micro en plein appel.
    if (echec instanceof LectureInterrompue) return this.arreter(echec.message);
    this.avis = motif(echec) + precision;
    this.panne = true;
    this.notifier();
  }
}

/** Phrases livrées à la voix à mesure que la réponse s’écrit. */
class FilePhrases implements AsyncIterable<string> {
  private phrases: string[] = [];
  private fermee = false;
  private reveiller = () => {};
  ajouter(phrases: string[]) {
    this.phrases.push(...phrases);
    this.reveiller();
  }
  fermer() {
    this.fermee = true;
    this.reveiller();
  }
  async *[Symbol.asyncIterator]() {
    for (;;) {
      while (this.phrases.length) yield this.phrases.shift()!;
      if (this.fermee) return;
      await new Promise<void>((r) => (this.reveiller = r));
    }
  }
}
