import { Fragment, useCallback, useEffect, useMemo, useState, type ReactNode } from 'react';
import {
  fetchSemaineCockpit,
  recalculerSemaine,
  validerSemaine,
  type JourSemaine,
  type SemaineCockpit,
  type TacheSemaine,
} from '../../api.js';
import { Icon } from '../../icons.js';
import { Fenetre } from '../Fenetre.js';

const duree = (minutes: number) => {
  if (minutes < 60) return `${minutes} min`;
  const reste = minutes % 60;
  return `${Math.floor(minutes / 60)} h${reste ? ` ${String(reste).padStart(2, '0')}` : ''}`;
};
const message = (e: unknown) => (e instanceof Error ? e.message : String(e));

// Les jours sont des dates sans heure : on les lit à midi UTC pour que le fuseau du navigateur ne
// les décale jamais.
const formater = (jour: string, options: Intl.DateTimeFormatOptions) =>
  new Date(`${jour}T12:00:00Z`).toLocaleDateString('fr-FR', { timeZone: 'UTC', ...options });
const jourLong = (jour: string) =>
  formater(jour, { weekday: 'long', day: 'numeric', month: 'long' });

function titreSemaine(jours: JourSemaine[]) {
  const [premier, dernier] = [jours[0], jours[jours.length - 1]];
  if (!premier || !dernier) return 'Semaine';
  const debut = formater(premier.jour, {
    day: 'numeric',
    ...(premier.jour.slice(5, 7) === dernier.jour.slice(5, 7) ? {} : { month: 'long' }),
  });
  return `Semaine du ${debut} au ${formater(dernier.jour, { day: 'numeric', month: 'long' })}`;
}

const decaler = (jour: string, n: number) => {
  const d = new Date(`${jour}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};

// Le message qui propose au client de décaler une action de son plan. L'OS ne l'envoie jamais :
// Marc le relit, l'ajuste et l'envoie lui-même.
function messageDeReport(t: TacheSemaine, lundi: string) {
  const vendredi = decaler(lundi, 4);
  const memeMois = lundi.slice(5, 7) === vendredi.slice(5, 7);
  const cette = `${formater(lundi, memeMois ? { day: 'numeric' } : { day: 'numeric', month: 'long' })} au ${formater(vendredi, { day: 'numeric', month: 'long' })}`;
  const prevue = t.fin
    ? ` Elle était prévue pour le ${formater(t.fin, { day: 'numeric', month: 'long' })} : je`
    : ' Je';
  return [
    'Bonjour,',
    '',
    `Je ne pourrai pas mener l’action « ${t.titre} » (réf. ${t.ref}) la semaine du ${cette}.${prevue} vous propose de la décaler à la semaine du ${formater(decaler(lundi, 7), { day: 'numeric', month: 'long' })}. Dites-moi si cela vous convient.`,
    '',
    'Bien cordialement',
  ].join('\n');
}

function ReportClient({ tache, lundi }: { tache: TacheSemaine; lundi: string }) {
  const [texte, setTexte] = useState(() => messageDeReport(tache, lundi));
  const [copie, setCopie] = useState(false);
  return (
    <details className="sem-report">
      <summary>Préparer un message de report au client</summary>
      <textarea
        aria-label={`Message de report : ${tache.titre}`}
        value={texte}
        rows={7}
        onChange={(e) => setTexte(e.target.value)}
      />
      <div className="sem-report-pied">
        <span className="muted">L’OS n’envoie rien : copiez ce message dans votre messagerie.</span>
        <button
          type="button"
          className="btn sm"
          onClick={() =>
            void navigator.clipboard.writeText(texte).then(
              () => setCopie(true),
              () => setCopie(false),
            )
          }
        >
          {copie ? 'Copié' : 'Copier'}
        </button>
      </div>
    </details>
  );
}

// Les durées proposées au choix ; une durée hors liste (celle de la proposition) reste sélectionnable.
const DUREES = [15, 30, 45, 60, 90, 120, 180, 240, 360, 480];

const LIBELLE_NON_PLACE = 'Laisser de côté';

// Le choix de chaque tâche : son jour dans la semaine, ou null (laissée de côté). Il part de la
// proposition et c'est lui qui est envoyé à la validation.
type Choix = Record<string, string | null>;
const choixInitial = (s: SemaineCockpit): Choix =>
  Object.fromEntries(s.proposition.taches.map((t) => [t.id, t.jour]));

function LigneTache({
  tache,
  jours,
  valeur,
  minutes,
  lecture,
  plusieursMandats,
  onChange,
  onDuree,
}: {
  tache: TacheSemaine;
  jours: JourSemaine[];
  valeur: string | null;
  minutes: number;
  lecture: boolean;
  plusieursMandats: boolean;
  onChange: (jour: string | null) => void;
  onDuree: (minutes: number) => void;
}) {
  return (
    <li className="sem-tache">
      <span className="sem-tache-texte">
        <span className="sem-tache-titre">
          <span className="muted">{tache.ref}</span> {tache.titre}
        </span>
        <span className="muted sem-tache-meta">
          {[plusieursMandats ? tache.mandatNom : null, lecture ? duree(minutes) : null]
            .filter(Boolean)
            .join(' · ')}
          {tache.retard && (
            <span className="sem-retard">{plusieursMandats || lecture ? ' · ' : ''}en retard</span>
          )}
        </span>
      </span>
      {lecture ? (
        <span className="muted">{tache.tacheId ? 'Tâche créée' : 'Laissée de côté'}</span>
      ) : (
        <span className="sem-tache-controles">
          <select
            aria-label={`Durée de la tâche : ${tache.titre}`}
            value={minutes}
            onChange={(e) => onDuree(Number(e.target.value))}
          >
            {(DUREES.includes(minutes) ? DUREES : [...DUREES, minutes].sort((x, y) => x - y)).map(
              (d) => (
                <option key={d} value={d}>
                  {duree(d)}
                </option>
              ),
            )}
          </select>
          <select
            aria-label={`Jour de la tâche : ${tache.titre}`}
            value={valeur ?? ''}
            onChange={(e) => onChange(e.target.value || null)}
          >
            {jours.map((j) => (
              <option key={j.jour} value={j.jour}>
                {formater(j.jour, { weekday: 'long', day: 'numeric' })}
              </option>
            ))}
            <option value="">{LIBELLE_NON_PLACE}</option>
          </select>
        </span>
      )}
    </li>
  );
}

// Valider la semaine suivante : l'OS propose les tâches des plans d'action et leurs jours, le pilote
// déplace ce qu'il veut, puis valide. Rien n'existe avant la validation.
export function Semaine({
  slug,
  lundi,
  onValide,
  onFermer,
}: {
  slug: string;
  // Sans lundi, la semaine qui suit celle d'aujourd'hui.
  lundi?: string;
  onValide?: () => void;
  onFermer: () => void;
}) {
  const [semaine, setSemaine] = useState<SemaineCockpit | null>(null);
  const [choix, setChoix] = useState<Choix>({});
  // Les durées changées par le pilote ; les autres gardent celle de la proposition.
  const [durees, setDurees] = useState<Record<string, number>>({});
  const [erreur, setErreur] = useState<string | null>(null);
  const [occupe, setOccupe] = useState(false);

  const afficher = useCallback((s: SemaineCockpit) => {
    setSemaine(s);
    setChoix(choixInitial(s));
    setDurees({});
  }, []);

  useEffect(() => {
    let actif = true;
    fetchSemaineCockpit(slug, lundi).then(
      (s) => actif && afficher(s),
      (e: unknown) => actif && setErreur(message(e)),
    );
    return () => {
      actif = false;
    };
  }, [slug, lundi, afficher]);

  const taches = semaine?.proposition.taches;
  const jours = semaine?.proposition.jours;
  const lecture = semaine?.statut === 'validee';
  const plusieursMandats = new Set(taches?.map((t) => t.mandat)).size > 1;

  // Ce que la semaine contient d'après les choix en cours, jour par jour.
  const parJour = useMemo(() => {
    const m = new Map<string, TacheSemaine[]>();
    for (const t of taches ?? []) {
      const j = choix[t.id] ?? null;
      if (j) m.set(j, [...(m.get(j) ?? []), t]);
    }
    return m;
  }, [taches, choix]);
  const minutesDe = (t: TacheSemaine) => durees[t.id] ?? t.minutes;

  const enveloppe = (contenu: ReactNode, pied?: ReactNode) => (
    <Fenetre
      titre="Planifier la semaine"
      sousTitre={jours ? titreSemaine(jours) : undefined}
      large
      onFermer={onFermer}
      pied={pied}
    >
      {contenu}
    </Fenetre>
  );
  if (erreur && !semaine)
    return enveloppe(
      <p className="sem-erreur" role="alert">
        {erreur}
      </p>,
    );
  if (!semaine || !taches || !jours) return enveloppe(<p className="muted">Chargement en cours</p>);

  const deCote = taches.filter((t) => (choix[t.id] ?? null) === null);
  const aCreer = taches.length - deCote.length;
  const agir = async (action: () => Promise<SemaineCockpit>, apres?: () => void) => {
    setOccupe(true);
    setErreur(null);
    try {
      afficher(await action());
      apres?.();
    } catch (e) {
      setErreur(message(e));
    } finally {
      setOccupe(false);
    }
  };

  return enveloppe(
    <div className="sem">
      {semaine.agenda === 'erreur' && (
        <p className="sem-avis" role="status">
          L’agenda n’a pas pu être lu : les rendez-vous ne sont pas pris en compte et cette
          proposition n’est pas enregistrée.
        </p>
      )}
      {semaine.agenda === 'non_configure' && !lecture && (
        <p className="sem-avis" role="status">
          Agenda non connecté : les jours chez un mandat et les rendez-vous ne sont pas connus.
        </p>
      )}
      {lecture && (
        <p className="sem-valide" role="status">
          <Icon name="check" /> Semaine validée
          {semaine.valideeLe && (
            <> le {formater(semaine.valideeLe.slice(0, 10), { day: 'numeric', month: 'long' })}</>
          )}{' '}
          : les tâches sont dans le programme de chaque jour.
        </p>
      )}
      {taches.length === 0 && (
        <p className="muted">
          Aucune action de plan à placer cette semaine : toutes sont faites, déjà portées par une
          tâche, ou pas encore commencées.
        </p>
      )}
      <ol className="sem-jours">
        {jours.map((j) => {
          const dujour = parJour.get(j.jour) ?? [];
          const prevu = dujour.reduce((s, t) => s + minutesDe(t), 0);
          const trop = prevu > j.capaciteMinutes;
          const part =
            j.capaciteMinutes > 0
              ? Math.min(100, (prevu / j.capaciteMinutes) * 100)
              : prevu > 0
                ? 100
                : 0;
          return (
            <li key={j.jour} className="sem-jour">
              <header className="sem-jour-tete">
                <h3>{jourLong(j.jour)}</h3>
                <span className="muted">{j.espaceNom}</span>
                <span className={`sem-charge${trop ? ' trop' : ''}`}>
                  {duree(prevu)} sur {duree(j.capaciteMinutes)}
                  {trop && ' · trop chargé'}
                </span>
              </header>
              <div
                className="sem-barre"
                role="img"
                aria-label={`${jourLong(j.jour)} : ${duree(prevu)} sur ${duree(j.capaciteMinutes)} disponibles`}
              >
                <span className={trop ? 'trop' : ''} style={{ width: `${part}%` }} />
              </div>
              {dujour.length > 0 ? (
                <ul className="sem-taches">
                  {dujour.map((t) => (
                    <LigneTache
                      key={t.id}
                      tache={t}
                      jours={jours}
                      valeur={choix[t.id] ?? null}
                      minutes={minutesDe(t)}
                      lecture={!!lecture}
                      plusieursMandats={plusieursMandats}
                      onChange={(v) => setChoix((c) => ({ ...c, [t.id]: v }))}
                      onDuree={(m) => setDurees((d) => ({ ...d, [t.id]: m }))}
                    />
                  ))}
                </ul>
              ) : (
                <p className="muted sem-vide">Rien de prévu pour les plans ce jour-là.</p>
              )}
            </li>
          );
        })}
      </ol>
      {deCote.length > 0 && (
        <section className="sem-hors" aria-label="Hors de la semaine">
          <h3>{lecture ? 'Laissées de côté' : 'Hors de la semaine'}</h3>
          {!lecture && (
            <p className="muted">
              {deCote.length === 1 ? 'Cette tâche ne tient' : 'Ces tâches ne tiennent'} pas dans la
              semaine. Choisissez un jour pour l’ajouter, sinon elle ne sera pas créée.
            </p>
          )}
          <ul className="sem-taches">
            {deCote.map((t) => (
              <Fragment key={t.id}>
                <LigneTache
                  tache={t}
                  jours={jours}
                  valeur={null}
                  minutes={minutesDe(t)}
                  lecture={!!lecture}
                  plusieursMandats={plusieursMandats}
                  onChange={(v) => setChoix((c) => ({ ...c, [t.id]: v }))}
                  onDuree={(m) => setDurees((d) => ({ ...d, [t.id]: m }))}
                />
                {/* Un point de pilotage ou une mission n'est pas une action du plan : rien à reporter. */}
                {t.actionId && (
                  <li className="sem-tache-report">
                    <ReportClient tache={t} lundi={semaine.lundi} />
                  </li>
                )}
              </Fragment>
            ))}
          </ul>
        </section>
      )}
      {erreur && (
        <p className="sem-erreur" role="alert">
          {erreur}
        </p>
      )}
    </div>,
    <>
      {lecture ? (
        <button className="btn" onClick={onFermer}>
          Fermer
        </button>
      ) : (
        <>
          <button
            className="btn"
            disabled={occupe}
            onClick={() => void agir(() => recalculerSemaine(slug, semaine.lundi))}
          >
            Recalculer
          </button>
          <button
            className="btn primary"
            disabled={occupe}
            onClick={() =>
              void agir(
                () =>
                  validerSemaine(
                    slug,
                    semaine.lundi,
                    taches.map((t) => ({
                      id: t.id,
                      jour: choix[t.id] ?? null,
                      ...(durees[t.id] ? { minutes: durees[t.id] } : {}),
                    })),
                  ),
                onValide,
              )
            }
          >
            Valider la semaine ({aCreer} {aCreer > 1 ? 'tâches' : 'tâche'})
          </button>
        </>
      )}
    </>,
  );
}

// Le bandeau du cockpit et la fenêtre de validation de la semaine suivante.
export function PlanifierSemaine({ slug, onValide }: { slug: string; onValide?: () => void }) {
  const [ouvert, setOuvert] = useState(false);
  return (
    <>
      <section className="cockpit-bandeau" aria-label="Semaine à planifier">
        <span className="cockpit-bandeau-icone">
          <Icon name="cal" />
        </span>
        <span className="cockpit-bandeau-texte">
          <strong>Semaine suivante</strong>
          <span>Placer les tâches des plans d’action</span>
        </span>
        <button className="btn sm" onClick={() => setOuvert(true)}>
          Planifier
        </button>
      </section>
      {ouvert && (
        <Semaine
          slug={slug}
          {...(onValide ? { onValide } : {})}
          onFermer={() => setOuvert(false)}
        />
      )}
    </>
  );
}
