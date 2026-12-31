import type { ReactNode } from 'react';

export type IconeNom =
  | 'micro'
  | 'stop'
  | 'plus'
  | 'chercher'
  | 'copier'
  | 'partager'
  | 'inbox'
  | 'archive'
  | 'retour'
  | 'note'
  | 'aide'
  | 'fermer'
  | 'reprise'
  | 'reglages'
  | 'reunion'
  | 'dossier'
  | 'crayon'
  | 'menu'
  | 'check'
  | 'contact'
  | 'entreprise'
  | 'scribe'
  | 'son'
  | 'muet';
export function Icone({ nom }: { nom: IconeNom }) {
  const traits: Record<IconeNom, ReactNode> = {
    micro: (
      <>
        <rect x="9" y="2" width="6" height="12" rx="3" />
        <path d="M5 10v2a7 7 0 0 0 14 0v-2M12 19v3M8 22h8" />
      </>
    ),
    stop: <rect x="6" y="6" width="12" height="12" rx="2" />,
    plus: <path d="M12 5v14M5 12h14" />,
    chercher: (
      <>
        <circle cx="10.5" cy="10.5" r="6.5" />
        <path d="m16 16 5 5" />
      </>
    ),
    copier: (
      <>
        <rect x="8" y="8" width="12" height="13" rx="2" />
        <path d="M16 8V5a2 2 0 0 0-2-2H5a2 2 0 0 0-2 2v10a2 2 0 0 0 2 2h3" />
      </>
    ),
    partager: (
      <>
        <path d="M12 15V3m-4 4 4-4 4 4M7 10H5v11h14V10h-2" />
      </>
    ),
    inbox: (
      <>
        <path d="m4 4-2 10v6h20v-6L20 4H4ZM2 14h6l2 3h4l2-3h6" />
      </>
    ),
    archive: (
      <>
        <rect x="3" y="3" width="18" height="4" rx="1" />
        <path d="M5 7v14h14V7M9 11h6" />
      </>
    ),
    retour: <path d="m14 5-7 7 7 7" />,
    note: (
      <>
        <path d="M14 3H5v18h14V8l-5-5v5h5M8 12h8M8 16h6" />
      </>
    ),
    aide: (
      <>
        <circle cx="12" cy="12" r="9" />
        <path d="M9.5 9a2.5 2.5 0 1 1 4.2 1.8c-1.2.7-1.7 1.2-1.7 2.7M12 17v.1" />
      </>
    ),
    fermer: <path d="m6 6 12 12M18 6 6 18" />,
    reprise: (
      <>
        <path d="M3 9a9 9 0 1 1 1 9M3 3v6h6" />
      </>
    ),
    reglages: (
      <>
        <path d="m9 3-1 3-3 1v4l3 1 1 3h4l1-3 3-1V7l-3-1-1-3Z" />
        <circle cx="11" cy="9" r="2" />
      </>
    ),
    reunion: (
      <>
        <circle cx="9" cy="7" r="3" />
        <path d="M3 21v-3a6 6 0 0 1 12 0v3M17 4a3 3 0 0 1 0 6M21 21v-3a6 6 0 0 0-3-5" />
      </>
    ),
    dossier: <path d="M3 6h7l2 3h9v11H3Z" />,
    crayon: <path d="m4 16 12-12 4 4L8 20H4Z" />,
    menu: <path d="M5 12h.01M12 12h.01M19 12h.01" strokeWidth="3" />,
    check: <path d="m5 12 4 4L19 6" />,
    contact: (
      <>
        <circle cx="12" cy="8" r="4" />
        <path d="M4 21v-1a8 8 0 0 1 16 0v1" />
      </>
    ),
    scribe: (
      <>
        <path d="M4 21c1-6 3-10 7-13s7-4 9-4c0 4-1 8-4 10-3 3-6 3-9 3M4 21c3-5 6-8 10-11" />
      </>
    ),
    son: (
      <>
        <path d="M4 9v6h4l5 4V5L8 9ZM16.5 9a4 4 0 0 1 0 6M19 6.5a8 8 0 0 1 0 11" />
      </>
    ),
    muet: (
      <>
        <path d="M4 9v6h4l5 4V5L8 9ZM17 10l4 4M21 10l-4 4" />
      </>
    ),
    entreprise: (
      <>
        <path d="M4 21V4h10v17M14 9h6v12M2 21h20M8 8h2M8 12h2M8 16h2M17 13h.01M17 17h.01" />
      </>
    ),
  };
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.7"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      {traits[nom]}
    </svg>
  );
}
