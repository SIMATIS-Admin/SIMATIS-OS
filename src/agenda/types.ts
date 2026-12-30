export type MaReponse = 'oui' | 'non' | 'peut_etre';
export type Reponse = MaReponse | 'attente';
export type Invite = { adresse: string; nom: string | null; reponse: Reponse };

// Une occurrence telle que le fournisseur la donne. Un événement répété en a une par date.
export type EvenementLu = {
  // Clé de l'événement chez le fournisseur : son identifiant Google, ou son adresse CalDAV.
  cle: string;
  // Identifiant universel : le même chez tous les fournisseurs.
  uid: string;
  // '' hors série ; sinon l'heure prévue par la série (ou sa date), qui ne bouge pas quand on déplace
  // une seule occurrence.
  occurrence: string;
  titre: string;
  description: string | null;
  lieu: string | null;
  debut: Date;
  // Exclue. Une journée entière va de minuit à minuit, heure de Paris.
  fin: Date;
  journee: boolean;
  // Faux : l'événement laisse libre.
  occupe: boolean;
  organisateur: string | null;
  // Sans Marc.
  invites: Invite[];
  maReponse: Reponse | null;
  lienVisio: string | null;
  // La page de l'événement chez le fournisseur.
  lien: string | null;
  couleur: string | null;
  // Règle iCalendar de la série, sans « RRULE: ».
  regle: string | null;
  rappelMin: number | null;
  // Identifiant `os:` d'un rendez-vous créé dans l'OS.
  idOs: string | null;
  // Ce que le fournisseur demande de présenter pour ne pas écraser une modification faite ailleurs.
  version: string;
};

export type Repetition = { rythme: 'semaine' | 'quinzaine' | 'mois'; jusquau: string | null };

export type SaisieEvenement = {
  titre: string;
  description: string | null;
  lieu: string | null;
  // Instants ISO ; pour une journée entière, des dates (AAAA-MM-JJ), la fin étant exclue.
  debut: string;
  fin: string;
  journee: boolean;
  repetition: Repetition | null;
  invites: { adresse: string; nom: string | null }[];
  rappelMin: number | null;
  occupe: boolean;
  lienVisio: string | null;
};

// Une seule occurrence (sa date prévue) ou tout l'événement.
export type Portee = { occurrence: string } | 'tout';

export class IcsIllisible extends Error {
  constructor() {
    super('Agenda illisible');
  }
}
// La demande ne peut pas s'appliquer à cet événement ; le message est écrit pour Marc.
export class GesteImpossible extends Error {}
export class ModifieAilleurs extends Error {
  constructor() {
    super('Ce rendez-vous a changé ailleurs. Le voici à jour.');
  }
}

export type Droits = 'modification' | 'lecture' | 'occupe';
export type AgendaLu = {
  cle: string;
  nom: string;
  couleur: string | null;
  droits: Droits;
  // L'agenda où vont les rendez-vous créés sans rien préciser.
  principal: boolean;
  aMoi: boolean;
  genre: 'simple' | 'feries';
};
export type ObjetLu = { cle: string; version: string; ics: string };
export type Periode = { du: Date; au: Date };

// Google déplie les séries lui-même. Les autres rendent les fichiers, que la copie déplie.
export type LectureAgenda =
  // `partiel` : quelques événements seulement, l'absence des autres ne veut rien dire. `retires` :
  // les clés de ceux qui n'existent plus.
  | { evenements: EvenementLu[]; partiel?: boolean; retires?: string[] }
  | {
      objets: ObjetLu[];
      // Toutes les clés de l'agenda, ou null quand seuls les changements ont été lus.
      presents: string[] | null;
      retires: string[];
      repere: string | null;
      partiel?: boolean;
    };

export type SourceAgenda = {
  fournisseur: 'google' | 'infomaniak';
  // Les adresses par lesquelles ce compte est invité.
  adresses(): Promise<string[]>;
  agendas(): Promise<AgendaLu[]>;
  // `connus` : ce que l'OS a déjà, clé et version, pour ne relire que le reste.
  lire(
    agenda: string,
    depuis: { repere: string | null; connus: Map<string, string> },
    periode: Periode,
  ): Promise<LectureAgenda>;
  // La règle d'une série, quand ses dates ne la portent pas (Google).
  regle?(agenda: string, cle: string): Promise<string | null>;
};

// L'événement à changer, tel que Marc l'a sous les yeux.
export type Cible = Pick<
  EvenementLu,
  'cle' | 'uid' | 'occurrence' | 'titre' | 'description' | 'lieu' | 'debut' | 'fin' | 'journee'
> &
  Partial<Pick<EvenementLu, 'invites' | 'lienVisio' | 'rappelMin'>> & {
    // Les adresses de Marc, qui ne compte pas parmi les invités.
    moi?: string[];
  };
export type Personne = { adresse: string; nom: string | null };
export type Methode = 'REQUEST' | 'CANCEL';
// `uid` : l'identité que les invités connaissent, si l'agenda en a une autre. `aRepondre` : leur
// messagerie leur demande à nouveau s'ils viennent.
export type Envoi = { uid?: string | undefined; aRepondre?: boolean | undefined };
// `source` : ce que perd, ou retrouve, l'agenda d'où vient un événement repris.
export type Ecriture = LectureAgenda & { source?: LectureAgenda };
export type Fait = {
  uid: string;
  // Ce que la copie doit retenir. « relire » : une série a bougé, seul le fournisseur sait comment.
  lecture: Ecriture | 'relire';
  // L'invitation à joindre au mail, quand Marc choisit de prévenir.
  invitation: (
    methode: Methode,
    organisateur: Personne,
    invites: Personne[],
    envoi?: Envoi,
  ) => string;
  defaire: () => Promise<Ecriture | 'relire'>;
};
// Écrit chez le fournisseur, sans jamais prévenir personne. L'événement est relu juste avant :
// `ModifieAilleurs` plutôt que d'écraser un changement que Marc n'a pas vu.
export type EcrivainAgenda = {
  // `id` : choisi par l'écran. Le même formulaire envoyé deux fois donne un seul événement.
  creer(
    agenda: string,
    saisie: SaisieEvenement,
    o: { id: string; idOs: string | null; organisateur: Personne | null },
  ): Promise<Fait>;
  modifier(
    agenda: string,
    cible: Cible,
    portee: Portee,
    saisie: Partial<SaisieEvenement>,
  ): Promise<Fait>;
  supprimer(agenda: string, cible: Cible, portee: Portee): Promise<Fait>;
  // De quoi renvoyer l'invitation de l'événement ou de toute sa série, sans rien y changer.
  relire(agenda: string, cible: Cible): Promise<Fait>;
  // Prend l'événement, ou toute sa série, dans un autre agenda du même compte.
  adopter?(
    agenda: string,
    cible: Cible,
    o: {
      uid: string;
      organisateur: Personne | null;
      invites: Invite[];
      saisie: Partial<Omit<SaisieEvenement, 'invites'>>;
    },
  ): Promise<Fait>;
  // Garde l'événement d'un autre organisateur, avec la réponse de Marc. `ics` : l'invitation reçue ;
  // `cle` : l'événement, si l'agenda l'a déjà ; `id` : le nom à lui donner sinon.
  repondre(
    agenda: string,
    o: { ics: string; cle: string | null; id: string; moi: string[]; reponse: MaReponse },
  ): Promise<Fait>;
};
export type AgendaOuvert = SourceAgenda & EcrivainAgenda;
