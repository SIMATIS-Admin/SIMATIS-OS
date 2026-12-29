import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import {
  annulerTri,
  deciderTri,
  fetchTri,
  marquerTacheFaite,
  updateTache,
  type TacheATrier,
  type TriCockpit,
} from '../../api.js';
import { Icon } from '../../icons.js';
import { jourParis } from '../taches/creneaux.js';
import { EnTete } from './EnTete.js';
import { jourEnLettres, raisonDe, simulee, verifier } from './outils.js';

const adresseTri = (slug: string) => `#/${slug}/cockpit/trier/anciennes`;

// Un geste accompli : ce qu'il a fait, et de quoi revenir en arrière.
type Fait = { texte: string; annuler: (() => Promise<TriCockpit>) | null };
type Geste = () => Promise<{ tri: TriCockpit; fait: Fait }>;

const s = (n: number) => (n > 1 ? 's' : '');
const NOMBRES = ['', 'une', 'deux', 'trois'];
const enToutesLettres = (jour: string) =>
  jourEnLettres(jour, { weekday: 'long', day: 'numeric', month: 'long' });
const cleDe = (t: TacheATrier) => `${t.slug}:${t.id}`;
// Une seule ligne tient toute la décision : les espaces s'y additionnent.
const total = (tri: TriCockpit) => tri.contacts.reduce((n, c) => n + c.n, 0);
const fin = (tri: TriCockpit) =>
  tri.contacts
    .map((c) => c.jusquAu)
    .sort()
    .at(-1) ?? tri.jour;

function Ligne({
  cle,
  fait,
  occupe,
  onAnnuler,
  titre,
  children,
}: {
  cle: string;
  fait: Fait | undefined;
  occupe: boolean;
  onAnnuler: () => void;
  // Ce que l'on annule, pour qui ne voit pas la ligne.
  titre: string;
  children: ReactNode;
}) {
  return (
    <li className={`aj-tri${fait ? ' fait' : ''}`} data-cle={cle} tabIndex={-1} aria-busy={occupe}>
      {children}
      {fait?.annuler && (
        <button
          type="button"
          className="aj-lien"
          aria-label={`Annuler : ${titre}`}
          onClick={onAnnuler}
        >
          Annuler
        </button>
      )}
    </li>
  );
}

// Ce qui s'est accumulé, en trois décisions au plus. Chacune s'annule tant que la page est ouverte.
export function Anciennes({ slug }: { slug: string }) {
  const [tri, setTri] = useState<TriCockpit | null>(null);
  // Les tâches passées en revue gardent leur ligne : elles sont relues, puis annulées si besoin.
  const [revue, setRevue] = useState<TacheATrier[]>([]);
  const [ouverte, setOuverte] = useState(false);
  const [faits, setFaits] = useState<Record<string, Fait>>({});
  const [erreur, setErreur] = useState<string | null>(null);
  const [occupe, setOccupe] = useState<string | null>(null);
  const verrou = useRef(false);
  const page = useRef<HTMLElement>(null);
  const repere = useRef<HTMLHeadingElement>(null);

  const recevoir = useCallback((lu: TriCockpit) => {
    setTri(lu);
    setRevue((avant) => {
      const connues = new Set(avant.map(cleDe));
      return [...avant, ...lu.aRegarder.filter((t) => !connues.has(cleDe(t)))];
    });
  }, []);
  const charger = useCallback(() => {
    let actif = true;
    setErreur(null);
    fetchTri(slug).then(
      (lu) => actif && recevoir(lu),
      (e: unknown) => actif && setErreur(raisonDe(e)),
    );
    return () => {
      actif = false;
    };
  }, [slug, recevoir]);
  useEffect(charger, [charger]);

  // Un geste à la fois : le serveur refait le tri à chacun, et deux clics n'en font qu'un.
  const agir = async (cle: string, action: () => Promise<{ tri: TriCockpit; fait?: Fait }>) => {
    if (verrou.current) return;
    verrou.current = true;
    setOccupe(cle);
    setErreur(null);
    try {
      const { tri: lu, fait } = await action();
      recevoir(lu);
      setFaits((avant) => {
        const autres = Object.fromEntries(Object.entries(avant).filter(([k]) => k !== cle));
        return fait ? { ...autres, [cle]: fait } : autres;
      });
      // Le bouton du clavier a disparu : il reprend sur la ligne, pas sur « Annuler ».
      setTimeout(() => {
        if (document.activeElement !== document.body) return;
        const lignes = page.current?.querySelectorAll<HTMLElement>('[data-cle]') ?? [];
        const ligne = [...lignes].find((l) => l.dataset.cle === cle);
        (ligne ?? repere.current)?.focus({ preventScroll: true });
      }, 0);
    } catch (e) {
      setErreur(raisonDe(e));
    }
    verrou.current = false;
    setOccupe(null);
  };
  const decider = (cle: string, geste: Geste) => () => void agir(cle, geste);
  const annuler = (cle: string) => () => {
    const retour = faits[cle]?.annuler;
    if (retour) void agir(cle, async () => ({ tri: await retour() }));
  };

  const trier =
    (decision: Parameters<typeof deciderTri>[1], texte: string): Geste =>
    async () => {
      const r = await deciderTri(slug, decision);
      return {
        tri: r.tri,
        fait: { texte, annuler: r.avant.length > 0 ? () => annulerTri(slug, r.avant) : null },
      };
    };
  const terminer =
    (t: TacheATrier): Geste =>
    async () => {
      const r = await marquerTacheFaite(t.slug, t.id);
      return {
        tri: await fetchTri(slug),
        // La rouvrir passerait par HubSpot, donc serait refusé : pas d'« Annuler ».
        fait: simulee(r)
          ? { texte: 'Terminée dans l’OS seulement, HubSpot n’a pas été modifié', annuler: null }
          : {
              texte: 'Terminée',
              annuler: async () => {
                verifier(await updateTache(t.slug, t.id, { fait: false }));
                return fetchTri(slug);
              },
            },
      };
    };

  const alerte = erreur && (
    <p className="alert amber" role="alert">
      {erreur}{' '}
      {!tri && (
        <button type="button" className="btn sm" onClick={charger}>
          Réessayer
        </button>
      )}
    </p>
  );
  if (!tri)
    return (
      <section className="aj aj-etroit" aria-label="Tâches anciennes">
        {alerte ?? (
          <p className="aj-vide" role="status">
            Chargement des tâches anciennes
          </p>
        )}
        <p>
          <a className="aj-lien" href={`#/${slug}/cockpit`}>
            Revenir au Cockpit
          </a>
        </p>
      </section>
    );

  const contacts = total(tri);
  const restantes = revue.filter((t) => !faits[cleDe(t)]);
  const reste = tri.froides + contacts + tri.aRegarder.length;
  const decisions = [tri.froides, contacts, tri.aRegarder.length].filter((n) => n > 0).length;
  const conge = tri.jour !== jourParis(new Date().toISOString());
  const garder = enToutesLettres(tri.garderPour).split(' ')[0] ?? '';
  const premiere = tri.froides > 0 ? 'campagne' : contacts > 0 ? 'etaler' : 'revue';
  const plein = (cle: string) => `btn${cle === premiere ? ' go' : ''}`;
  const nomEspace = (espace: string, nom: string) => (espace === slug ? 'Mon activité' : nom);
  const jours = Math.max(0, ...tri.contacts.map((c) => c.jours));

  const cadre = (cle: string, titre: string) => ({
    cle,
    titre,
    fait: faits[cle],
    occupe: occupe === cle,
    onAnnuler: annuler(cle),
  });
  const faite = (fait: Fait) => (
    <p className="aj-tri-fait">
      <Icon name="check" />
      {fait.texte}
    </p>
  );

  return (
    <section className="aj aj-etroit" aria-label="Tâches anciennes" ref={page}>
      <EnTete
        jour={`Tâches anciennes${conge ? `, pour le ${enToutesLettres(tri.jour)}` : ''}`}
        titre={
          reste === 0
            ? 'Plus aucune tâche ancienne'
            : `${reste} tâche${s(reste)} en ${NOMBRES[decisions]} décision${s(decisions)}`
        }
        sous={
          reste === 0
            ? 'Le Cockpit ne montre plus que ce qui vous attend ce jour-là.'
            : 'Aucune n’est supprimée. Chacune va là où elle sera vraiment traitée.'
        }
        repere={repere}
      >
        <a className={`btn${reste === 0 ? ' go aj-grand' : ''}`} href={`#/${slug}/cockpit`}>
          Revenir au Cockpit
        </a>
      </EnTete>
      {alerte}
      <p className="sr-only" role="status">
        {reste === 0 ? 'Tout est trié.' : `Il reste ${reste} tâche${s(reste)} à trier.`}
      </p>

      {(tri.froides > 0 || faits.campagne || contacts > 0 || faits.etaler || revue.length > 0) && (
        <ul className="aj-panneau">
          {faits.campagne ? (
            <Ligne {...cadre('campagne', 'relances rendues')}>{faite(faits.campagne)}</Ligne>
          ) : (
            tri.froides > 0 && (
              <Ligne {...cadre('campagne', '')}>
                <div>
                  <h3>
                    <b>{tri.froides}</b> relance{s(tri.froides)} à froid
                  </h3>
                  <p>
                    La prospection à froid garde les mails et sait quand les envoyer. Ces rappels
                    n’ont plus besoin d’être dans votre journée.
                  </p>
                </div>
                <button
                  type="button"
                  className={plein('campagne')}
                  onClick={decider(
                    'campagne',
                    trier(
                      { decision: 'campagne' },
                      `${tri.froides} relance${s(tri.froides)} rendue${s(tri.froides)} à la campagne`,
                    ),
                  )}
                >
                  Rendre à la campagne
                </button>
              </Ligne>
            )
          )}

          {faits.etaler ? (
            <Ligne {...cadre('etaler', 'contacts étalés')}>{faite(faits.etaler)}</Ligne>
          ) : (
            contacts > 0 && (
              <Ligne {...cadre('etaler', '')}>
                <div>
                  <h3>
                    <b>{contacts}</b> contact{s(contacts)} à relancer
                  </h3>
                  {tri.contacts.map((c) => (
                    <p key={c.espace}>
                      {tri.contacts.length > 1 &&
                        `${nomEspace(c.espace, c.nom)}, ${c.n} contact${s(c.n)} : `}
                      {c.claude
                        ? `Claude en prépare ${c.parJour} par jour.`
                        : `Au-delà de ${c.parJour} par jour, la journée n’y suffit pas.`}{' '}
                      Étalés, ils tiennent sur {c.jours} jour{s(c.jours)}, jusqu’au{' '}
                      {enToutesLettres(c.jusquAu)}, les affaires avancées d’abord.
                    </p>
                  ))}
                </div>
                <button
                  type="button"
                  className={plein('etaler')}
                  onClick={decider(
                    'etaler',
                    trier(
                      { decision: 'etaler' },
                      `${contacts} contact${s(contacts)} étalé${s(contacts)} jusqu’au ${enToutesLettres(fin(tri))}`,
                    ),
                  )}
                >
                  Étaler sur {jours} jour{s(jours)}
                </button>
              </Ligne>
            )
          )}

          {revue.length > 0 && (
            <li className={`aj-tri${restantes.length === 0 ? ' fait' : ''}`}>
              {restantes.length === 0 ? (
                faite({
                  texte: `${revue.length} tâche${s(revue.length)} passée${s(revue.length)} en revue`,
                  annuler: null,
                })
              ) : (
                <>
                  <div>
                    <h3>
                      <b>{restantes.length}</b> tâche{s(restantes.length)} à regarder
                    </h3>
                    <p>
                      Dépassée{s(restantes.length)} depuis plus d’une semaine, ou déjà repoussée
                      {s(restantes.length)}. À garder, à terminer, ou à mettre de côté.
                    </p>
                  </div>
                  {!ouverte && (
                    <button
                      type="button"
                      className={plein('revue')}
                      onClick={() => setOuverte(true)}
                    >
                      {revue.length > 1 ? 'Les passer en revue' : 'La regarder'}
                    </button>
                  )}
                </>
              )}
              {ouverte && (
                <ul className="aj-revue">
                  {revue.map((t) => {
                    const cle = cleDe(t);
                    const fait = faits[cle];
                    const tache = { slug: t.slug, id: t.id };
                    const boutons: [string, Geste][] = [
                      [
                        `Garder pour ${garder}`,
                        trier({ decision: 'garder', tache }, `Gardée pour ${garder}`),
                      ],
                      ['C’est fait', terminer(t)],
                      [
                        'Mettre de côté',
                        trier(
                          { decision: 'cote', tache },
                          'Mise de côté, dans Tâches, sous « Sans échéance »',
                        ),
                      ],
                    ];
                    return (
                      <Ligne key={cle} {...cadre(cle, t.titre)}>
                        <div>
                          {t.fiche ? (
                            <a className="aj-titre" href={t.fiche}>
                              {t.titre}
                            </a>
                          ) : (
                            <span className="aj-titre">{t.titre}</span>
                          )}
                          <p>
                            {fait
                              ? fait.texte
                              : `${nomEspace(t.slug, t.nom)}, notée le ${jourEnLettres(jourParis(t.creeeLe), { day: 'numeric', month: 'long' })}`}
                          </p>
                        </div>
                        {!fait && (
                          <div className="aj-tri-gestes">
                            {boutons.map(([libelle, geste]) => (
                              <button
                                key={libelle}
                                type="button"
                                className="btn sm"
                                aria-label={`${libelle} : ${t.titre}`}
                                onClick={decider(cle, geste)}
                              >
                                {libelle}
                              </button>
                            ))}
                          </div>
                        )}
                      </Ligne>
                    );
                  })}
                </ul>
              )}
            </li>
          )}
        </ul>
      )}
    </section>
  );
}

// Dans le Cockpit : une seule ligne, et seulement quand il y a de quoi trier.
const SEUIL = 5;
export function InvitationTri({ slug, n }: { slug: string; n: number }) {
  if (n < SEUIL) return null;
  return (
    <p className="aj-invite">
      <span>{n} tâches anciennes attendent encore. </span>
      <a className="aj-lien" href={adresseTri(slug)}>
        Les trier en une fois
      </a>
    </p>
  );
}
export const ouvrirTri = (slug: string) => {
  location.hash = adresseTri(slug);
};
