import { eq } from 'drizzle-orm';
import { connexions } from '../src/connexions/schema.js';
import type { Database } from '../src/db.js';

const COMPTE = 'moi@example.fr';

// Répond comme Google Agenda au compte « moi@example.fr ». `events` : ce que contient son agenda.
export const fauxAgendaGoogle =
  (
    events: () => unknown[],
    agendas: object[] = [{ id: COMPTE, primary: true, accessRole: 'owner' }],
  ) =>
  (url: string): Promise<Response> => {
    const { hostname, pathname } = new URL(url);
    if (hostname.startsWith('oauth2')) return Promise.resolve(Response.json({ access_token: 'a' }));
    if (pathname.endsWith('/calendarList'))
      return Promise.resolve(Response.json({ items: agendas }));
    if (pathname.endsWith('/calendars/primary'))
      return Promise.resolve(Response.json({ id: COMPTE }));
    if (pathname.endsWith('/events')) return Promise.resolve(Response.json({ items: events() }));
    return Promise.resolve(Response.json({ error: { message: 'Not Found' } }, { status: 404 }));
  };

// La prochaine lecture repasse par le fournisseur, comme après dix minutes.
export const oublierReleves = (db: Database) =>
  db
    .update(connexions)
    .set({ derniereSynchro: null, derniereTentative: null })
    .where(eq(connexions.kind, 'agenda'));
