import { ApiError } from '../../../api.js';
import { modifierRedaction, retirerSiVide, type RetoucheMail } from '../../../messages.js';

const PAUSE = 800;
const ENCORE = 4_000;
// Le temps de voir si l'écran quitté est aussitôt rouvert.
const DEPART = 300;

// `ferme` : le mail est parti ou supprimé, plus rien ne s'y change. `ailleurs` : un autre écran y a
// écrit, celui-ci n'écrase rien tant qu'il n'a pas montré la dernière version.
export type EtatGarde = 'garde' | 'en_cours' | 'echec' | 'ferme' | 'ailleurs';
export const estAilleurs = (e: unknown) => e instanceof ApiError && e.corps.ailleurs === true;

// Garde un brouillon au fil de la frappe. Il vit hors de l'écran : fermer la réponse pendant une
// coupure ne perd ni le texte, ni les essais suivants.
export class Gardien {
  // Ce que le serveur n'a pas encore.
  attend: RetoucheMail = {};
  etat: EtatGarde = 'garde';
  // Date de la version montrée ici.
  vu = '';
  private file: Promise<boolean> = Promise.resolve(true);
  private minuteur: ReturnType<typeof setTimeout> | undefined;
  private depart: ReturnType<typeof setTimeout> | undefined;
  private ecoute: ((e: EtatGarde) => void) | null = null;

  constructor(
    private readonly slug: string,
    private readonly id: string,
  ) {}

  suivre(ecoute: (e: EtatGarde) => void): () => void {
    clearTimeout(this.depart);
    this.ecoute = ecoute;
    return () => {
      if (this.ecoute === ecoute) this.ecoute = null;
    };
  }

  dire(etat: EtatGarde) {
    this.etat = etat;
    this.ecoute?.(etat);
  }

  get arrete() {
    return this.etat === 'ferme' || this.etat === 'ailleurs';
  }

  // Un texte pas encore gardé repose sur la version d'avant : il ne passe pas pour l'avoir vue.
  voir(modifieLe: string) {
    if (Object.keys(this.attend).length === 0 && modifieLe > this.vu) this.vu = modifieLe;
  }

  private plusTard(delai: number) {
    clearTimeout(this.minuteur);
    this.minuteur = setTimeout(() => void this.garder(), delai);
  }

  noter(retouche: RetoucheMail) {
    if (this.arrete) return;
    this.attend = { ...this.attend, ...retouche };
    if (this.etat !== 'echec') this.dire('en_cours');
    this.plusTard(PAUSE);
  }

  // Vrai quand le serveur a tout. Un enregistrement à la fois : le plus récent ne se fait jamais
  // doubler par un plus ancien.
  garder(): Promise<boolean> {
    clearTimeout(this.minuteur);
    this.file = this.file.then(() => this.envoyer());
    return this.file;
  }

  private async envoyer(): Promise<boolean> {
    if (this.arrete) return false;
    const envoi = this.attend;
    if (Object.keys(envoi).length === 0) return true;
    this.attend = {};
    try {
      this.vu = (await modifierRedaction(this.slug, this.id, envoi, this.vu)).modifieLe;
      if (Object.keys(this.attend).length === 0) this.dire('garde');
      return true;
    } catch (e) {
      // Une frappe plus récente l'emporte.
      this.attend = { ...envoi, ...this.attend };
      if (estAilleurs(e)) this.dire('ailleurs');
      else if (e instanceof ApiError && (e.status === 404 || e.status === 409)) this.dire('ferme');
      else {
        this.dire('echec');
        this.plusTard(ENCORE);
      }
      return false;
    }
  }

  // L'écran se ferme. `vide` : rien n'a été écrit, le brouillon ne vaut pas la peine d'être gardé.
  quitter(vide: boolean) {
    if (!vide) return void this.garder();
    clearTimeout(this.minuteur);
    this.depart = setTimeout(() => {
      this.oublier();
      retirerSiVide(this.slug, this.id).catch(() => undefined);
    }, DEPART);
  }

  // Parti ou supprimé : ce qui restait à garder ne doit plus l'être.
  oublier() {
    clearTimeout(this.minuteur);
    clearTimeout(this.depart);
    this.attend = {};
    this.etat = 'ferme';
    const cle = `${this.slug}/${this.id}`;
    // Le mail a pu être rouvert depuis, avec un autre gardien.
    if (gardiens.get(cle) === this) gardiens.delete(cle);
  }
}

const gardiens = new Map<string, Gardien>();
export function gardienDe(slug: string, id: string): Gardien {
  const cle = `${slug}/${id}`;
  const connu = gardiens.get(cle) ?? new Gardien(slug, id);
  gardiens.set(cle, connu);
  return connu;
}
