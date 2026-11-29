import { useCallback, useEffect, useRef, useState } from 'react';
import {
  fetchMarketing,
  importerPublication,
  preparerMarketing,
  type VueMarketing,
} from '../../api.js';
import { decaler, jourCourt, jourLong } from '../../marketing.js';
import { Fenetre } from '../Fenetre.js';
import { Apercu } from './Apercu.js';
import { dessin, ETATS } from './commun.js';
import { Etat } from './Etat.js';
import { Image } from './Image.js';
import { Liste } from './Liste.js';

const SUIVI_MS = 5000;
type Mode = 'liste' | 'apercu';
const CLE = 'simatis-marketing-vue';

// Préférence de ce navigateur ; une mémoire indisponible ne bloque rien.
const modeMemorise = (): Mode => {
  try {
    return localStorage.getItem(CLE) === 'apercu' ? 'apercu' : 'liste';
  } catch {
    return 'liste';
  }
};

export function Publications({ slug, marque }: { slug: string; marque: string }) {
  const [mode, setMode] = useState(modeMemorise);
  const [semaine, setSemaine] = useState<string>();
  const [vue, setVue] = useState<VueMarketing>();
  const [choisi, setChoisi] = useState<string>();
  const [erreur, setErreur] = useState('');
  const [importe, setImporte] = useState<{ jour: string; texte: string } | null>(null);
  // Les écritures passent l'une après l'autre : le texte quitté est enregistré avant la retouche.
  const file = useRef(Promise.resolve());

  const charger = useCallback(
    () =>
      fetchMarketing(slug, semaine).then(setVue, (e: Error) => {
        setErreur(e.message);
      }),
    [slug, semaine],
  );
  useEffect(() => void charger(), [charger]);

  const attend =
    !!vue && (vue.enPreparation || vue.publications.some((p) => p.retouche?.statut === 'demandee'));
  useEffect(() => {
    if (!attend) return;
    const minuterie = setInterval(() => void charger(), SUIVI_MS);
    return () => clearInterval(minuterie);
  }, [attend, charger]);

  // Une semaine à venir encore vide se prépare seule ; le serveur ne l'accepte qu'une fois.
  const tentees = useRef(new Set<string>());
  const aLancer =
    vue &&
    !vue.enPreparation &&
    vue.publications.length === 0 &&
    decaler(vue.semaine, 4) >= vue.aujourdhui
      ? vue.semaine
      : null;
  useEffect(() => {
    if (!aLancer || tentees.current.has(aLancer)) return;
    tentees.current.add(aLancer);
    preparerMarketing(slug, { semaine: aLancer, auto: true }).then(charger, (e: Error) =>
      setErreur(e.message),
    );
  }, [aLancer, slug, charger]);

  const agir = (action: () => Promise<unknown>) => {
    file.current = file.current.then(async () => {
      setErreur('');
      try {
        await action();
      } catch (e) {
        setErreur((e as Error).message);
      }
      await charger();
    });
  };

  if (!vue) return <p className="empty">{erreur || 'Chargement…'}</p>;

  const jours = [0, 1, 2, 3, 4].map((n) => decaler(vue.semaine, n));
  const jour =
    choisi && jours.includes(choisi)
      ? choisi
      : jours.includes(vue.aujourdhui)
        ? vue.aujourdhui
        : vue.semaine;
  const de = (j: string) => vue.publications.find((p) => p.jour === j);
  const publication = de(jour);
  const aPreparer = jours.some((j) => j >= vue.aujourdhui && !de(j));
  const preparer = () => preparerMarketing(slug, { semaine: vue.semaine });
  const validees = vue.publications.filter(
    (p) => p.etat === 'validee' || p.etat === 'publiee',
  ).length;
  const choisirMode = (m: Mode) => {
    setMode(m);
    try {
      localStorage.setItem(CLE, m);
    } catch {
      // Le choix vaudra pour cette visite.
    }
  };
  const importer = (j: string) => setImporte({ jour: j, texte: '' });
  const cible = importe ? de(importe.jour) : undefined;

  return (
    <div className="mkt">
      <div className="mkt-tete">
        <h2>Semaine du {jourLong(vue.semaine).toLowerCase()}</h2>
        <div className="mkt-actions">
          <button className="btn sm" onClick={() => setSemaine(decaler(vue.semaine, -7))}>
            Semaine précédente
          </button>
          <button className="btn sm" onClick={() => setSemaine(decaler(vue.semaine, 7))}>
            Semaine suivante
          </button>
        </div>
      </div>
      <div className="mkt-tete">
        <div className="mkt-choix" role="group" aria-label="Présentation">
          {(
            [
              ['liste', 'Liste'],
              ['apercu', 'Aperçu'],
            ] as const
          ).map(([m, libelle]) => (
            <button
              key={m}
              aria-pressed={mode === m}
              className={mode === m ? 'actif' : ''}
              onClick={() => choisirMode(m)}
            >
              {libelle}
            </button>
          ))}
        </div>
        {vue.publications.length > 0 && (
          <b>
            {validees} validée{validees > 1 ? 's' : ''} sur {vue.publications.length}
          </b>
        )}
      </div>

      {erreur && (
        <p className="mkt-erreur" role="alert">
          {erreur}
        </p>
      )}
      <Etat slug={slug} enPreparation={vue.enPreparation} agir={agir} preparer={preparer} />
      {vue.enPreparation && (
        <p className="mkt-info">
          Claude prépare {vue.plan ? 'les publications' : 'votre plan puis la semaine'}… L’écran se
          met à jour seul.
        </p>
      )}
      {vue.planARelire && (
        <p className="mkt-bandeau">
          Plan proposé par Claude :{' '}
          <a href={`#/${slug}/publications/onglet/plan`}>Relire le plan</a>
        </p>
      )}
      {aPreparer && !vue.enPreparation && (
        <button className="btn go mkt-preparer" onClick={() => agir(preparer)}>
          Préparer la semaine
        </button>
      )}

      {mode === 'liste' ? (
        <Liste
          slug={slug}
          marque={marque}
          jours={jours}
          publications={vue.publications}
          agir={agir}
          onModifier={(j) => {
            setChoisi(j);
            choisirMode('apercu');
          }}
          onImporter={importer}
        />
      ) : (
        <>
          <div className="mkt-semaine">
            {jours.map((j) => {
              const p = de(j);
              return (
                <button
                  key={j}
                  className={`mkt-jour ${j === jour ? 'actif' : ''}`}
                  aria-pressed={j === jour}
                  onClick={() => setChoisi(j)}
                >
                  <span>{jourCourt(j)}</span>
                  {p ? (
                    <Image ops={dessin(slug, marque, p).pages[0] ?? []} />
                  ) : (
                    <span className="mkt-vignette vide" />
                  )}
                  <span>{p ? ETATS[p.etat] : 'Vide'}</span>
                </button>
              );
            })}
          </div>
          <div className="mkt-actions">
            <button className="btn sm" onClick={() => importer(jour)}>
              Importer ma publication
            </button>
          </div>
          {publication ? (
            <Apercu
              key={publication.id}
              slug={slug}
              marque={marque}
              publication={publication}
              agir={agir}
            />
          ) : (
            <p className="empty">Aucune proposition ce jour-là.</p>
          )}
        </>
      )}

      {importe && (
        <Fenetre
          titre="Importer ma publication"
          sousTitre={jourLong(importe.jour)}
          onFermer={() => setImporte(null)}
          pied={
            <button
              className="btn primary"
              disabled={!importe.texte.trim() || cible?.etat === 'publiee'}
              onClick={() => {
                const { jour: j, texte } = importe;
                const corps = { texte, ...(cible ? { remplacer: true } : {}) };
                setImporte(null);
                agir(() => importerPublication(slug, j, corps));
              }}
            >
              {cible ? 'Remplacer la publication du jour' : 'Importer'}
            </button>
          }
        >
          {cible?.etat === 'publiee' && <p>Ce jour a déjà une publication publiée.</p>}
          <label className="mkt-champ">
            Ma publication
            <textarea
              rows={12}
              maxLength={3000}
              value={importe.texte}
              onChange={(e) => setImporte({ ...importe, texte: e.target.value })}
            />
          </label>
        </Fenetre>
      )}
    </div>
  );
}
