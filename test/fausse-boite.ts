import { SourceIndisponible, type MessageLu, type SourceMail } from '../src/messages/types.js';

// Boîte mail en mémoire pour les tests : ce que Gmail répondrait, avec ses pannes.
export class FausseBoite implements SourceMail {
  fournisseur: SourceMail['fournisseur'] = 'gmail';
  adresse = 'moi@exemple.example';
  messages = new Map<string, MessageLu>();
  libellesDeLaBoite: Awaited<ReturnType<SourceMail['libelles']>> = [];
  illisibles = new Set<string>();
  panne: SourceIndisponible | null = null;
  repereExpire = false;
  lectures: string[][] = [];
  // Contenu des pièces, par « message/pièce », et ce qui en a été demandé.
  contenus = new Map<string, Buffer>();
  demandes: string[][] = [];
  // Mails entiers, par clé.
  originaux = new Map<string, Buffer>();
  avantLecture: () => Promise<void> = () => Promise.resolve();
  private journal: { cle: string; supprime: boolean }[] = [];

  constructor(private readonly parPage = 100) {}

  recevoir(m: MessageLu): void {
    this.messages.set(m.cle, m);
    this.journal.push({ cle: m.cle, supprime: false });
  }
  supprimer(cle: string): void {
    this.messages.delete(cle);
    this.journal.push({ cle, supprime: true });
  }
  private verifier(): void {
    if (this.panne) throw this.panne;
  }
  profil() {
    return this.repondre(() => ({
      adresse: this.adresse,
      total: this.messages.size,
      repere: String(this.journal.length),
    }));
  }
  alias() {
    return this.repondre(() => ['contact@exemple.example']);
  }
  libelles() {
    return this.repondre(() => this.libellesDeLaBoite);
  }
  lister(curseur: string | null) {
    return this.repondre(() => {
      const debut = Number(curseur ?? 0);
      const cles = [...this.messages.values()]
        .sort((a, b) => b.recuLe.getTime() - a.recuLe.getTime())
        .map((m) => m.cle);
      const fin = debut + this.parPage;
      return { cles: cles.slice(debut, fin), suivant: fin < cles.length ? String(fin) : null };
    });
  }
  async lire(cles: string[]) {
    await this.avantLecture();
    this.verifier();
    this.lectures.push(cles);
    const lisibles = cles.filter((c) => !this.illisibles.has(c));
    return {
      lus: lisibles.flatMap((c) => this.messages.get(c) ?? []),
      absents: lisibles.filter((c) => !this.messages.has(c)),
      illisibles: cles.filter((c) => this.illisibles.has(c)),
    };
  }
  changements(repere: string) {
    return this.repondre(() => {
      if (this.repereExpire) {
        this.repereExpire = false;
        return null;
      }
      const depuis = this.journal.slice(Number(repere));
      const supprimes = new Set(depuis.filter((j) => j.supprime).map((j) => j.cle));
      return {
        touches: [...new Set(depuis.map((j) => j.cle))].filter((c) => !supprimes.has(c)),
        supprimes: [...supprimes],
        repere: String(this.journal.length),
      };
    });
  }
  pieces(cleMessage: string, cles: string[]) {
    return this.repondre(() => {
      this.demandes.push(cles);
      return new Map(
        cles.flatMap((cle): [string, Buffer][] => {
          const octets = this.contenus.get(`${cleMessage}/${cle}`);
          return octets ? [[cle, octets]] : [];
        }),
      );
    });
  }
  private repondre<T>(fn: () => T): Promise<T> {
    return new Promise((ok) => {
      this.verifier();
      ok(fn());
    });
  }
  async lireOriginaux(cles: string[], garder: (cle: string, brut: Buffer) => Promise<void>) {
    await this.avantLecture();
    this.verifier();
    for (const cle of cles) {
      const brut = this.originaux.get(cle);
      if (brut) await garder(cle, brut);
    }
  }
}
