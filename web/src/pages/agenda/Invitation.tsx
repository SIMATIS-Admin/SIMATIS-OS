import {
  useEffect,
  useRef,
  useState,
  type FormEvent,
  type InputHTMLAttributes,
  type ReactNode,
} from 'react';
import { ACCORD, estConvenu, rythmeDit } from '../../../../src/visio/invitation.js';
import { fetchInvites, type MailInvitation, type Portee } from '../../agenda.js';
import {
  fetchSignatures,
  type AgendaOs,
  type SignatureProspection,
  type TacheVue,
} from '../../api.js';
import { Icon } from '../../icons.js';
import { Destinataires } from '../messages/redaction/Destinataires.js';
import { Signature } from '../messages/redaction/Signature.js';
import { valable } from '../messages/redaction/adresses.js';
import { Modal } from '../Overlay.js';
import {
  ChampAgenda,
  ChampDescription,
  ChampRappel,
  ChampsQuand,
  ChampsRepetition,
} from './Champs.js';
import { Disponibilite, type Journee } from './Disponibilite.js';
import { quandDe } from './evenements.js';
import {
  alertes,
  ecrireTexte,
  heureReprise,
  inviter,
  invitationDe,
  objetDuMail,
  RAPPEL,
  regler,
  reponseDe,
  texteDuMail,
  titreAuto,
  type Courrier,
} from './courrier.js';
import { agendasPossibles, versEvenement, type Saisie } from './saisie.js';
import type { Invite } from './useEdition.js';

type Props = {
  slug: string;
  // À qui est la boîte d'où part le mail, quand il faut le dire.
  pour?: ReactNode;
  depart: Saisie;
  // Une saisie laissée en plan, remise dans le formulaire.
  reprise: boolean;
  // Un rendez-vous que ses invités connaissent déjà.
  invite?: Invite | undefined;
  // Ce qui manque d'emblée pour inviter.
  manque?: string | null | undefined;
  etroit: boolean;
  agendas: AgendaOs[];
  jours: string[];
  lue: Journee;
  visible: (t: TacheVue) => boolean;
  maintenant: Date;
  onVider: () => void;
  onFermer: (saisie: Saisie) => void;
  // `mail` nul : personne n'est prévenu. Rend la raison d'un refus.
  onEnregistrer: (
    saisie: Saisie,
    portee: Portee,
    mail: MailInvitation | null,
  ) => Promise<string | null>;
};

// Le second clic d'un double clic ne vaut pas une réponse à ce qui vient de s'afficher.
const REPIT = 600;
const TITRES = {
  convertir: 'Convertir en rendez-vous OS',
  renvoyer: 'Renvoyer l’invitation',
};

// Une fenêtre, deux moitiés : les réglages, et le mail tel qu'il sera reçu.
export function Invitation(p: Props) {
  const { slug, etroit, agendas, maintenant, invite } = p;
  const renvoi = invite?.acte === 'renvoyer';
  const [s, setS] = useState(p.depart);
  // Une date à moitié tapée est vide : le mail garde la précédente.
  const [sansJour, setSansJour] = useState(false);
  const [volet, setVolet] = useState<'details' | 'mail'>(renvoi ? 'mail' : 'details');
  // Nulles tant qu'elles ne sont pas lues : le serveur mettra celle par défaut.
  const [signatures, setSignatures] = useState<SignatureProspection[] | null>(null);
  const [aide, setAide] = useState(false);
  const [erreur, setErreur] = useState<string | null>(null);
  const [manque, setManque] = useState(p.manque ?? null);
  // Ce qui a déjà retenu un envoi ne le retient pas deux fois.
  const [averti, setAverti] = useState('');
  const [enCours, setEnCours] = useState(false);
  const avec = useRef<HTMLDivElement>(null);
  const alerte = useRef<HTMLDivElement>(null);
  const message = useRef<HTMLTextAreaElement>(null);
  const affichee = useRef(-REPIT);

  const c = s.courrier!;
  const visio = c.nature === 'visio';
  const poser = (plus: Partial<Saisie>) => {
    if (plus.jour !== undefined) setSansJour(plus.jour === '');
    if (plus.jour !== '') setS((avant) => regler(avant, plus));
  };
  const ecrire = (courrier: Partial<Courrier>) => setS((avant) => regler(avant, {}, courrier));
  const montree = sansJour ? { ...s, jour: '' } : s;

  /* ---------- Ce que l'OS sait déjà ---------- */
  const adresses = s.invites
    .filter((i) => valable(i.adresse))
    .map((i) => i.adresse)
    .join(' ');
  useEffect(() => {
    let actuel = true;
    const poserConnus = (connus: Courrier['connus']) =>
      actuel && setS((avant) => regler(avant, {}, { connus }));
    fetchInvites(slug, adresses.split(' ').filter(Boolean)).then(poserConnus, () =>
      // Sans réponse, le nom et la formule de politesse s'écrivent à la main.
      poserConnus({ hote: '', gens: [], themes: [] }),
    );
    return () => {
      actuel = false;
    };
  }, [slug, adresses]);
  useEffect(() => {
    let actuel = true;
    fetchSignatures(slug).then(
      (lues) => actuel && setSignatures(lues),
      () => undefined,
    );
    return () => {
      actuel = false;
    };
  }, [slug]);
  const reponse = reponseDe(s);
  const parDefaut =
    signatures && (signatures.find((x) => (reponse ? x.defautReponse : x.defaut))?.id ?? null);
  const signature = c.signature === undefined ? parDefaut : c.signature;
  const signee = signatures !== null || c.signature !== undefined;

  /* ---------- Enregistrer, envoyer ---------- */
  const possibles = agendasPossibles(agendas);
  const choisi = agendas.find((a) => a.id === s.agendaId) ?? possibles[0];
  const seul = s.invites.length === 0;
  // Un rendez-vous pour soi n'a personne à qui écrire.
  const ecritAQuelquun = visio || !seul;
  const trouvees = alertes(s, maintenant);
  const cle = trouvees.map((a) => a.texte).join('\n');
  // Un créneau passé se lit déjà sous l'horaire.
  const montrees = trouvees.filter((a) => a.corrections.length > 0 || cle === averti);

  const versAvec = (texte: string) => {
    setManque(texte);
    setVolet('details');
    avec.current?.querySelector('input')?.focus();
  };
  const versMail = () => {
    setVolet('mail');
    affichee.current = performance.now();
  };
  const sinon = invite ? 'convertissez' : 'enregistrez';
  const enregistrer = async (envoyer: boolean) => {
    if (enCours || sansJour) return;
    setErreur(null);
    const fausse = s.invites.find((i) => !valable(i.adresse));
    if (fausse) return versAvec(`L’adresse ${fausse.adresse} n’est pas complète.`);
    if (envoyer && seul) return versAvec(`Choisissez qui inviter, ou ${sinon} sans envoyer.`);
    const lien = visio && s.lienVisio.trim();
    if (lien && !/^https:\/\/\S+$/.test(lien))
      return setErreur('Le lien de la visio doit commencer par https://.');
    if (envoyer && !texteDuMail(s).trim()) {
      setErreur(renvoi ? 'Écrivez le message.' : `Écrivez le message, ou ${sinon} sans envoyer.`);
      setVolet('mail');
      message.current?.focus();
      return;
    }
    if (envoyer && cle && cle !== averti) {
      setAverti(cle);
      versMail();
      return;
    }
    setEnCours(true);
    const refus = await p.onEnregistrer(
      { ...s, agendaId: choisi?.id ?? null },
      'une',
      envoyer
        ? {
            objet: objetDuMail(s),
            texte: texteDuMail(s).trim(),
            ...(signee ? { signatureId: signature } : {}),
            ...(reponse ? { enReponseA: reponse.messageId } : {}),
          }
        : null,
    );
    if (refus === null) return;
    setEnCours(false);
    setErreur(refus);
  };
  useEffect(() => {
    if (averti) alerte.current?.focus();
  }, [averti]);
  // Corrigé, puis contredit à nouveau : c'est un nouvel oubli.
  useEffect(() => {
    if (!cle) setAverti('');
  }, [cle]);
  const versLeMail = etroit && volet === 'details' && ecritAQuelquun;
  const soumettre = (e: FormEvent) => {
    e.preventDefault();
    if (performance.now() - affichee.current < REPIT) return;
    if (versLeMail && !seul) versMail();
    else void enregistrer(ecritAQuelquun);
  };

  const reprendre = sansJour ? null : heureReprise(s);
  const prenom = invitationDe(s).prenom;
  const qui = prenom ?? (s.invites.length > 1 ? 'vos invités' : 'votre invité');
  const { repetition: r } = s;
  const date =
    quandDe(versEvenement(s)).replace(/^./, (l) => l.toUpperCase()) +
    (r ? `, ${rythmeDit(r.rythme, r.jusquau)}` : '');
  const garder = invite ? 'Convertir' : 'Enregistrer';
  const principal = !ecritAQuelquun ? garder : versLeMail ? 'Voir le mail' : 'Envoyer';

  return (
    <>
      <Modal
        title={invite ? TITRES[invite.acte] : visio ? 'Nouvelle visio' : 'Nouveau rendez-vous'}
        onClose={() => p.onFermer(s)}
      >
        <form
          className={`agenda-form inviter${renvoi ? ' seul' : ''}`}
          onSubmit={soumettre}
          // Entrée dans un champ ferait partir un mail à un client.
          onKeyDown={(e) => {
            if (e.key === 'Enter' && e.target instanceof HTMLInputElement) e.preventDefault();
          }}
          noValidate
        >
          {p.pour}
          {p.reprise && (
            <p className="agenda-reprise">
              Votre saisie précédente est revenue.{' '}
              <button type="button" className="lien" onClick={p.onVider}>
                Repartir de zéro
              </button>
            </p>
          )}
          {invite && (
            <p className="agenda-reprise">
              {renvoi
                ? 'Rien ne change dans l’agenda. '
                : 'La nouvelle invitation prend la place de l’ancienne chez vos invités. '}
              {invite.serie && 'Toute la série est concernée.'}
              {invite.meet && visio && !s.lienVisio.trim() && (
                <> Une salle kMeet remplace Google Meet si vous envoyez l’invitation.</>
              )}
            </p>
          )}
          {etroit && !renvoi && (
            <Segment
              nom="Partie affichée"
              choix={[
                ['details', 'Détails'],
                ['mail', 'Mail'],
              ]}
              valeur={volet}
              onChoisir={setVolet}
            />
          )}
          <div className="inviter-details" hidden={renvoi || (etroit && volet !== 'details')}>
            <Segment
              nom="Comment"
              choix={[
                ['visio', 'En visio'],
                ['rdv', 'Sur place ou par téléphone'],
              ]}
              valeur={c.nature}
              onChoisir={(nature) => ecrire({ nature })}
            />
            <div className="field" ref={avec}>
              <Destinataires
                slug={slug}
                nom="Avec"
                gens={s.invites}
                auto={!etroit && seul}
                onChange={(invites) => {
                  setManque(null);
                  setS((avant) => inviter(avant, invites));
                }}
              />
              {manque && (
                <p role="alert" className="agenda-refus">
                  {manque}
                </p>
              )}
            </div>
            <div className="field">
              <label className="field">
                <span>
                  Thème <small aria-hidden="true">facultatif</small>
                </span>
                <input
                  className="input"
                  aria-label="Thème"
                  maxLength={200}
                  placeholder="Point d’étape, découverte, restitution"
                  value={c.theme}
                  onChange={(e) => ecrire({ theme: e.target.value })}
                />
              </label>
              {!c.theme && !seul && c.connus && c.connus.themes.length > 0 && (
                <div className="inviter-themes">
                  {c.connus.themes.map((theme) => (
                    <button
                      key={theme}
                      type="button"
                      className="btn"
                      onClick={() => ecrire({ theme })}
                    >
                      {theme}
                    </button>
                  ))}
                </div>
              )}
            </div>
            <div className="agenda-deux inviter-nom">
              <label className="field">
                <span>Nom dans l’agenda</span>
                <Suivi
                  className="input"
                  maxLength={300}
                  placeholder={visio ? `V - Client x ${c.connus?.hote || '…'}` : 'Rendez-vous'}
                  sien={s.titre}
                  auto={titreAuto(s)}
                  onEcrire={(titre) => poser({ titre })}
                />
              </label>
              {!invite && (
                <ChampAgenda
                  possibles={possibles}
                  choisi={choisi}
                  onChoisir={(agendaId) => poser({ agendaId })}
                />
              )}
            </div>
            <ChampsQuand s={montree} poser={poser} rappel={RAPPEL} sansJournee={visio} />
            {reprendre && (
              <p className="inviter-confirme" role="status">
                <span>{reprendre.texte}</span>
                <button type="button" className="btn" onClick={() => setS(reprendre.saisie)}>
                  {reprendre.nom}
                </button>
              </p>
            )}
            {!s.journee && (
              <Disponibilite
                slug={slug}
                saisie={montree}
                agendas={agendas}
                choisi={choisi}
                jours={p.jours}
                lue={p.lue}
                visible={p.visible}
                maintenant={maintenant}
                sauf={invite?.id ?? null}
                onHeure={(de) => poser({ de })}
              />
            )}
            {/* Une répétition que l'OS ne sait pas écrire se garde telle quelle. */}
            {!(invite?.serie && p.depart.repetition === null) && (
              <div className="agenda-deux">
                <ChampsRepetition s={s} poser={poser} />
              </div>
            )}
            {visio ? (
              <div>
                <label className="check">
                  <input
                    type="checkbox"
                    checked={c.accord}
                    onChange={(e) => ecrire({ accord: e.target.checked })}
                  />
                  <span>Demander l’accord pour enregistrer</span>
                </label>
                {!c.accord && (
                  <p className="agenda-aide">
                    Pensez à le demander à voix haute avant d’enregistrer.
                  </p>
                )}
              </div>
            ) : (
              <label className="field">
                <span>
                  Lieu <small aria-hidden="true">facultatif</small>
                </span>
                <input
                  className="input"
                  aria-label="Lieu"
                  maxLength={500}
                  placeholder="Adresse, ou « par téléphone »"
                  value={s.lieu}
                  onChange={(e) => poser({ lieu: e.target.value })}
                />
              </label>
            )}
            <details className="inviter-plus">
              <summary>Plus d’options</summary>
              <ChampRappel s={s} poser={poser} />
              {visio && (
                <label className="field">
                  <span>Lien de la visio</span>
                  <input
                    className="input"
                    type="url"
                    placeholder="https://"
                    value={s.lienVisio}
                    onChange={(e) => poser({ lienVisio: e.target.value })}
                  />
                  <small>
                    Vide : une salle kMeet est créée. Collez ici un lien Teams, Meet ou Zoom.
                  </small>
                </label>
              )}
              <ChampDescription s={s} poser={poser} />
            </details>
          </div>

          <section
            className="inviter-mail"
            aria-labelledby="inviter-mail"
            hidden={etroit && volet !== 'mail'}
          >
            <div className="inviter-tete">
              <h3 id="inviter-mail">
                Le mail que {qui} {s.invites.length > 1 ? 'recevront' : 'recevra'}
              </h3>
              {visio && (
                <button type="button" className="lien" onClick={() => setAide(true)}>
                  Ce qui se passe ensuite
                </button>
              )}
            </div>
            {!invite && (
              <div className="inviter-creneau">
                <span id="inviter-creneau">Ce créneau est</span>
                <Segment
                  nom="Ce créneau est"
                  choix={[
                    ['convenu', 'Déjà convenu'],
                    ['propose', 'Une proposition'],
                  ]}
                  valeur={estConvenu(invitationDe(s)) ? 'convenu' : 'propose'}
                  onChoisir={(v) => ecrire({ convenu: v === 'convenu' })}
                />
              </div>
            )}
            {montrees.length > 0 && (
              <div className="inviter-alerte" role="alert" tabIndex={-1} ref={alerte}>
                {montrees.map((a) => (
                  <p key={a.texte}>
                    <Icon name="alerte" />
                    <span>{a.texte}</span>
                    {a.corrections.map((k) => (
                      <button
                        key={k.nom}
                        type="button"
                        className="btn"
                        onClick={() => setS(k.saisie)}
                      >
                        {k.nom}
                      </button>
                    ))}
                  </p>
                ))}
              </div>
            )}
            <div className="inviter-feuille">
              <Suivi
                className="inviter-objet"
                aria-label="Objet"
                maxLength={300}
                sien={c.objet}
                auto={objetDuMail({ ...s, courrier: { ...c, objet: '' } })}
                onEcrire={(objet) => ecrire({ objet })}
              />
              <p className="inviter-a">
                à {seul ? 'choisir une personne' : s.invites.map((i) => i.adresse).join(', ')}
                {reponse && ', dans la même conversation'}
              </p>
              <div className="inviter-texte">
                <textarea
                  ref={message}
                  className="input"
                  aria-label="Message"
                  maxLength={20_000}
                  value={texteDuMail(s)}
                  onChange={(e) => setS(ecrireTexte(s, e.target.value))}
                />
                <small aria-hidden="true">
                  <Icon name="edit" />
                  Modifiable
                </small>
              </div>
              <p className="inviter-lien">
                {visio && <b>Rejoindre la visio</b>}
                <span>{date}</span>
              </p>
              <Signature
                slug={slug}
                signatures={signatures ?? []}
                choisie={signature}
                onChoisir={(id) => ecrire({ signature: id })}
              />
            </div>
          </section>

          {erreur && (
            <p role="alert" className="agenda-refus">
              <Icon name="alerte" />
              {erreur}
            </p>
          )}
          <footer>
            <button type="submit" className="btn primary" disabled={enCours || sansJour}>
              {principal === 'Envoyer' && <Icon name="send" />}
              {enCours
                ? renvoi
                  ? 'Envoi…'
                  : invite
                    ? 'Conversion…'
                    : 'Enregistrement…'
                : principal === 'Envoyer'
                  ? renvoi
                    ? 'Renvoyer l’invitation'
                    : 'Envoyer l’invitation'
                  : principal}
            </button>
            {ecritAQuelquun && !renvoi && !(etroit && volet === 'mail') && (
              <button
                type="button"
                className="btn"
                disabled={enCours || sansJour}
                onClick={() => void enregistrer(false)}
              >
                {garder} sans envoyer
              </button>
            )}
          </footer>
        </form>
      </Modal>
      {aide && (
        <Ensuite
          qui={prenom ?? 'votre invité'}
          accord={texteDuMail(s).includes(ACCORD)}
          onFermer={() => setAide(false)}
        />
      )}
    </>
  );
}

function Segment<V extends string>({
  nom,
  choix,
  valeur,
  onChoisir,
}: {
  nom: string;
  choix: [V, string][];
  valeur: V;
  onChoisir: (v: V) => void;
}) {
  return (
    <div className="inviter-choix" role="group" aria-label={nom}>
      {choix.map(([v, texte]) => (
        <button key={v} type="button" aria-pressed={v === valeur} onClick={() => onChoisir(v)}>
          {texte}
        </button>
      ))}
    </div>
  );
}

// Rempli par l'OS tant que Marc n'y a rien écrit ; vidé, il se remplit à nouveau.
function Suivi({
  sien,
  auto,
  onEcrire,
  ...reste
}: {
  sien: string;
  auto: string;
  onEcrire: (valeur: string) => void;
} & InputHTMLAttributes<HTMLInputElement>) {
  const [vide, setVide] = useState(false);
  return (
    <input
      {...reste}
      value={sien || (vide ? '' : auto)}
      onChange={(e) => {
        setVide(e.target.value === '');
        onEcrire(e.target.value);
      }}
      onBlur={() => setVide(false)}
    />
  );
}

function Ensuite({
  qui,
  accord,
  onFermer,
}: {
  qui: string;
  accord: boolean;
  onFermer: () => void;
}) {
  return (
    <Modal title={`Ce que fait ${qui}`} onClose={onFermer}>
      <ol className="inviter-ensuite">
        <li>
          <b>Clique sur le bouton du mail.</b>
          <span>Le rendez-vous s’ajoute aussi à son agenda.</span>
        </li>
        <li>
          <b>Écrit son nom, puis entre.</b>
          <span>La visio s’ouvre dans son navigateur, rien à installer sur ordinateur.</span>
        </li>
        <li>
          <b>Vous retrouve en visio.</b>
          <span>
            Ne voit ni vos notes, ni la fiche, ni le bouton d’enregistrement.
            {accord && ' L’invitation demande son accord avant d’enregistrer.'}
          </span>
        </li>
      </ol>
      <button type="button" className="btn primary" onClick={onFermer}>
        Compris
      </button>
    </Modal>
  );
}
