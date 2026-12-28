import type { ReactNode } from 'react';
import { Icon } from '../../icons.js';

// D'un onglet à l'autre, pour le même client.
export const Pont = ({
  href,
  icone,
  children,
}: {
  href: string;
  icone: string;
  children: ReactNode;
}) => (
  <a className="messages-pont" href={href}>
    <Icon name={icone} />
    <span>{children}</span>
    <Icon name="right" />
  </a>
);
