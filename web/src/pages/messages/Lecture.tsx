import type { LibelleMail, LigneMail } from '../../messages.js';

type Props = {
  slug: string;
  id: string;
  ordre: LigneMail[];
  libelles: LibelleMail[];
  tour: number;
  retour: string;
  onSuivante: () => void;
};
export function Lecture({ id }: Props) {
  return <section>{id}</section>;
}
