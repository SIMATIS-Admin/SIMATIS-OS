export type Reponse = 'oui' | 'non' | 'peut_etre' | 'attente';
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
