import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { collection, getDocs } from "firebase/firestore";
import { db } from "../firebase";
import {
  MINUTE, HEURE, jourMq, heureMq, heureChamp, instantMq, ajouterJours, libelleJour, libelleJourLong, fmtDuree,
  ecartHorlogeMin,
} from "../pointage/tempsMq";
import {
  LIEUX, DEPOTS, MOTIFS_DEROGATION, TEXTE_MAX, MOTIF_MAX, NATURES, ORDRE_NATURES, longueur, motifFacultatif, validerLieu, libelleLieu,
  labelMotif, lieuRequis, natureDe, libelleNature, estDebut, depuisFile, fusionner, analyser, etatPointage, boutonsJournee, finRequalifiee,
  oublisRecents, journeeDe, journeeEnCours, pointagesJournee, segmentsJour, dejaPointe, dejaDansJournee,
} from "../pointage/calcul";
import {
  abonner, ajouterFile, envoyer, garderJournal, lireCache, lireFile, lireJournal, lireRefus, nouvelId, retirerRefus,
  verifierFile,
} from "../pointage/file";
import {
  AIDE_IPHONE, DELAI_REGLAGE_MS, MENTION_ZONE, STATUTS_AIDE, TEXTE_VERIFICATION, candidatZone, controleActif, doitVerifier,
  noteValide, texteResultat, zoneDe,
} from "../pointage/zone";
import { suivrePage, verifierPosition } from "../pointage/position";
import { ajouterFileZone, envoyerZones, lireControle, lireFileZone, noteConnue, reglageConnu } from "../pointage/fileZone";

// Carte « Mon pointage » (PR 1 « Ma journée ») : visible seulement si la fiche users porte un
// champ salarie. Pas de photo ; pas de géolocalisation, sauf contrôle de zone activé (voir plus
// bas). Trois boutons toujours visibles : « Début de journée », « Pause » (« Fin de pause »
// pendant une pause) et « Fin de journée ». Au début et à la fin de journée, le lieu est demandé
// (Dépôt Kerlys, Dépôt Dillon 3000, ou « Je ne suis pas au dépôt » avec un motif) ; jamais pour
// une pause ou une fin de pause.
// Décision du 09/12/2026 : un seul début et une seule fin par journée. Une fois la fin pointée, la
// journée est terminée : plus de « Début de journée » jusqu'au lendemain (une erreur : le bureau).
// Décision du 09/12/2026 : le salarié ne voit que sa journée en cours (bloc « Aujourd'hui »), ni
// historique ni total de la semaine, et ne déclare un oubli que pour cette journée. Les jours
// passés se corrigent par l'admin : la carte dit seulement de prévenir le bureau.
// Contrôle de zone (décisions du 10/12/2026, désactivé par défaut) : seulement pour un compte au rôle
// « technicien » dont la fiche porte la date de remise de la note d'information (noteZoneLe), au
// pointage direct d'un début ou d'une fin de journée déclaré à un dépôt dont la zone est réglée
// (jamais pour une fin de journée appuyée pendant une pause). Le pointage est enregistré d'abord,
// comme sans contrôle ; le réglage et la fiche sont alors relus sur le serveur (3 s au plus : un
// contrôle désactivé ou une zone changée depuis l'ouverture de l'app sont pris en compte), puis un
// seul relevé de position, dont seul le statut est gardé (pointage/zone.js). Sinon, rien ne change.
// Relecture du 11/12/2026 : le relevé est celui du moment du pointage. App passée en arrière-plan
// entre l'appui et la fin du relevé, ou plus de 30 s écoulées depuis l'appui : « indisponible »,
// sans relevé.

const C = { vert: "#35B499", vertFonce: "#0e6b50", orange: "#E8845C", texte: "#1a1a1a", gris: "#777", bord: "#e0ddd8" };
const ORANGE = { background: "#f5e8d8", border: "0.5px solid #e8c9b8", color: "#6b4a31" };
const ROUGE = { background: "#fdecea", border: "0.5px solid #f5b7b1", color: "#c0392b" };
const encart = (ton) => ({ ...ton, borderRadius: 8, padding: "8px 10px", fontSize: 12, margin: "6px 0", lineHeight: 1.45 });
const gros = (fond) => ({ width: "100%", minHeight: 52, border: "none", borderRadius: 10, background: fond, color: "white",
  fontSize: 16, fontWeight: 700, cursor: "pointer", margin: "8px 0 4px" });
const second = { flex: 1, minHeight: 46, borderRadius: 10, border: `1px solid ${C.bord}`, background: "white", color: C.texte,
  fontSize: 14, cursor: "pointer" };
const lien = { background: "none", border: "none", padding: "6px 0", color: C.vert, fontSize: 13, fontWeight: 600,
  cursor: "pointer", textDecoration: "underline" };
const petitLien = { ...lien, fontSize: 12, padding: "2px 0", color: "inherit" };
const champ = { width: "100%", padding: "10px 12px", fontSize: 16, border: `1px solid ${C.bord}`, borderRadius: 8,
  boxSizing: "border-box", background: "white", color: C.texte, fontFamily: "inherit" };
const etiquette = { fontSize: 13, fontWeight: 600, color: C.texte, margin: "10px 0 6px" };
const pastille = { display: "inline-block", fontSize: 11, padding: "2px 8px", borderRadius: 20, margin: "2px 4px 2px 0", ...ORANGE };

// Couleur de chaque bouton quand il est actif
const COULEUR = { debut: C.vert, pause: C.orange, reprise: C.vert, fin: "#4a5a6a" };
// Bouton de pointage : actif en couleur, sinon visible mais grisé
const bouton = (actif, fond, choisi) => ({
  minHeight: 58, padding: "6px 4px", borderRadius: 10, fontSize: 15, fontWeight: 700, lineHeight: 1.15,
  ...(actif
    ? { background: fond, color: "white", border: "none", cursor: "pointer", boxShadow: choisi ? `0 0 0 3px ${fond}55` : "none" }
    : { background: "#f1efeb", color: "#8a847c", border: `1px solid ${C.bord}`, cursor: "default" }),
});

const LIEU_VIDE = { lieu: "", motifDerogation: "", motifDerogationTexte: "" };
const BADGE = { retard: "envoi en retard", declare: "heure déclarée", admin: "ajout de l'admin" };
const maj1 = (s) => s.charAt(0).toUpperCase() + s.slice(1);
const normNom = (s) => (s || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").trim().toLowerCase();
const SALARIE_OK = /^[A-Za-z0-9_-]{1,40}$/;

// Oubli déclaré : les règles refusent une heure de plus de 24 h ; 10 min de marge pour l'envoi
const DECLARATION_MAX_MS = 24 * HEURE - 10 * MINUTE;
// Anomalie d'un jour passé : ce qui manque, sans les heures (l'admin corrige)
const MANQUE = { "non-close": "une fin de journée", "sortie-sans-entree": "un début de journée", "pause-non-close": "une fin de pause" };
// Anomalie de la journée en cours, à côté du pointage concerné
const ANOMALIE = {
  "non-close": "pas de fin de journée pointée",
  "pause-non-close": "pas de fin de pause ni de fin de journée pointée",
  "sortie-sans-entree": "pas de début pointé",
  "entree-en-double": "déjà en poste, pas compté",
  doublon: "pointage en double, pas compté",
};
const nom = (p) => `${maj1(libelleNature(p))} ${heureMq(p.ms)}`;

// Heure HH:MM déclarée → instant. Pas de choix du jour : aujourd'hui. Pendant une nuit commencée
// la veille (jour), la veille si l'heure n'est pas encore passée aujourd'hui et tombe dans cette
// nuit (au plus 1 h avant son début, pour un début pointé en retard) ; sinon l'heure d'aujourd'hui,
// refusée ensuite (« pas encore passée »).
function instantDeclare(heure, jour, nowMs, debutNuitMs) {
  const auj = jourMq(nowMs);
  const ms = instantMq(auj, heure);
  if (ms == null || jour === auj || ms <= nowMs || debutNuitMs == null) return ms;
  const v = instantMq(jour, heure);
  return v >= debutNuitMs - HEURE ? v : ms;
}

// Précisions d'un pointage dans la liste du jour : lieu (début et fin de journée), journée arrêtée,
// badge, attente, annulation
function precisions(p, arretee) {
  if (p.annule) return ` (annulé${p.motifAnnulation ? ` : ${p.motifAnnulation}` : ""})`;
  const l = [estDebut(p) || natureDe(p) === "fin" ? libelleLieu(p) : ""];
  if (arretee.has(p.id)) l.push(`journée arrêtée à ${heureMq(arretee.get(p.id))}`);
  if (p.badge) l.push(BADGE[p.badge]);
  if (p.enAttente) l.push("en attente de réseau");
  const t = l.filter(Boolean);
  return t.length ? ` (${t.join(", ")})` : "";
}

// Bloc « Aujourd'hui » : pointages de la journée en cours, son total, ses anomalies et ses alertes
function Journee({ titre, j, pointages, anomalies }) {
  const periodes = j ? j.periodes : [];
  const arretee = new Map(periodes.filter((p) => p.requalifiee).map((p) => [p.requalifiee.id, p.finMs]));
  return (
    <div style={{ background: "#faf7f2", borderRadius: 10, padding: "8px 10px", margin: "8px 0 4px", fontSize: 13, lineHeight: 1.45, border: `0.5px solid ${C.bord}` }}>
      <div><b>{titre}</b> : <b>{fmtDuree(j ? j.minutes : 0)}</b></div>
      {pointages.length === 0
        ? <div style={{ color: C.gris }}>Aucun pointage.</div>
        : (
          <div>
            {pointages.map((p, i) => (
              <React.Fragment key={p.id}>
                {i > 0 && " · "}
                <span style={p.annule ? { textDecoration: "line-through", color: C.gris } : null}>{nom(p)}</span>
                {precisions(p, arretee)}
              </React.Fragment>
            ))}
          </div>
        )}
      {anomalies.map((a) => (
        <div key={`${a.type}-${a.ms}`} style={{ fontSize: 12, color: "#c0392b" }}>{nom(a.pointage)} : {ANOMALIE[a.type]}</div>
      ))}
      {j && j.alertes.length > 0 && <div style={{ marginTop: 4 }}>{j.alertes.map((a) => <span key={a} style={pastille}>{a}</span>)}</div>}
    </div>
  );
}

// Si la carte plante, elle s'efface sans emporter l'écran des bons
class Garde extends React.Component {
  state = { plante: false };
  static getDerivedStateFromError() { return { plante: true }; }
  componentDidCatch(e) { console.warn("Carte de pointage :", e); }
  render() {
    if (!this.state.plante) return this.props.children;
    return <div style={encart(ORANGE)}>Le pointage est momentanément indisponible : recharge l'app. Si ça continue, note tes heures sur la feuille papier.</div>;
  }
}

export default function PointageCarte(props) {
  const sid = props.profil?.salarie;
  if (!sid) return null;   // décision du 09/12 : sans champ salarie, rien de nouveau à l'écran
  if (typeof sid !== "string" || !SALARIE_OK.test(sid) || !props.user?.uid) {
    return <div style={encart(ORANGE)}>Ta fiche salarié est incomplète : préviens la direction.</div>;
  }
  return <Garde><Carte {...props} sid={sid} /></Garde>;
}

function Option({ actif, onClick, titre }) {
  return (
    <button type="button" onClick={onClick} style={{
      display: "block", width: "100%", textAlign: "left", minHeight: 44, padding: "8px 12px", margin: "0 0 6px",
      borderRadius: 10, cursor: "pointer", border: `${actif ? 2 : 1}px solid ${actif ? C.vert : C.bord}`,
      background: actif ? "#e1f5ee" : "white", color: C.texte, fontSize: 14, fontWeight: actif ? 700 : 500,
    }}>
      {actif ? "● " : "○ "}{titre}
    </button>
  );
}

// Lieu d'un début ou d'une fin de journée : deux grands choix (les dépôts) et, en dessous, un lien
// discret « Je ne suis pas au dépôt » qui ouvre la dérogation avec son motif (libellés de fin pour
// une fin de journée : « Fin sur un chantier »)
function ChoixLieu({ valeur, onChange, nature, question = "Où es-tu ?" }) {
  const maj = (k, v) => onChange({ ...valeur, [k]: v });
  const texte = valeur.motifDerogationTexte || "";
  const derogation = valeur.lieu === "derogation";
  return (
    <div>
      <p style={etiquette}>{question}</p>
      {DEPOTS.map((l) => {
        const actif = valeur.lieu === l.code;
        return (
          <button key={l.code} type="button" onClick={() => onChange({ ...LIEU_VIDE, lieu: l.code })} style={{
            display: "block", width: "100%", minHeight: 52, margin: "0 0 8px", borderRadius: 10, cursor: "pointer",
            border: `${actif ? 2 : 1}px solid ${actif ? C.vert : C.bord}`, background: actif ? "#e1f5ee" : "white",
            color: C.texte, fontSize: 16, fontWeight: 700,
          }}>{actif ? "✓ " : ""}{l.label}</button>
        );
      })}
      {!derogation && (
        <button type="button" style={{ ...petitLien, color: C.gris, padding: "12px 0", marginTop: 2 }} onClick={() => onChange({ ...LIEU_VIDE, lieu: "derogation" })}>
          Je ne suis pas au dépôt
        </button>
      )}
      {derogation && (
        <>
          <p style={etiquette}>Je ne suis pas au dépôt : pourquoi ?</p>
          {MOTIFS_DEROGATION.map((m) => <Option key={m.code} actif={valeur.motifDerogation === m.code} onClick={() => maj("motifDerogation", m.code)} titre={labelMotif(m, nature)} />)}
          {valeur.motifDerogation === "autre" && (
            <>
              <textarea value={texte} onChange={(e) => maj("motifDerogationTexte", e.target.value)} rows={2} maxLength={TEXTE_MAX * 2}
                placeholder="Précise en quelques mots (3 à 200 caractères)" style={{ ...champ, resize: "vertical" }} />
              <p style={{ fontSize: 11, color: C.gris, margin: "2px 0 0", textAlign: "right" }}>{longueur(texte.trim())}/{TEXTE_MAX}</p>
            </>
          )}
        </>
      )}
    </div>
  );
}

// « J'ai oublié de pointer » : journée en cours seulement, marqué « heure déclarée »
function Declaration({ valeur, onChange, portee, noteJour, finPause, erreur, onValider, onAnnuler }) {
  const maj = (k, v) => onChange({ ...valeur, [k]: v });
  return (
    <div style={{ borderTop: `0.5px solid ${C.bord}`, marginTop: 8, paddingTop: 8 }}>
      <p style={{ ...etiquette, marginTop: 0 }}>Déclarer une heure oubliée</p>
      <p style={{ fontSize: 12, color: C.gris, margin: "0 0 6px" }}>
        {portee} Le pointage sera marqué «&nbsp;heure déclarée&nbsp;» et vérifié par la direction. Pour un autre jour, préviens le bureau.
      </p>
      <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", columnGap: 6 }}>
        {ORDRE_NATURES.map((n) => <Option key={n} actif={valeur.nature === n} onClick={() => maj("nature", n)} titre={NATURES[n].label} />)}
      </div>
      <input type="time" value={valeur.heure} onChange={(e) => maj("heure", e.target.value)} style={champ} />
      {noteJour && <p style={{ fontSize: 12, color: C.gris, margin: "2px 0 0" }}>{noteJour}</p>}
      {finPause != null && (
        <p style={encart(ORANGE)}>
          Ta pause de {heureMq(finPause)} n'a pas de fin de pause : ta journée s'arrêtera à {heureMq(finPause)}.
          Si tu as repris, choisis d'abord «&nbsp;Fin de pause&nbsp;».
        </p>
      )}
      <input type="text" value={valeur.motif} onChange={(e) => maj("motif", e.target.value)} maxLength={MOTIF_MAX}
        placeholder="Pourquoi n'as-tu pas pointé ? (facultatif)" style={{ ...champ, marginTop: 6 }} />
      {lieuRequis(valeur.nature) && (
        <ChoixLieu nature={valeur.nature} question={valeur.nature === "fin" ? "Où as-tu fini ?" : "Où as-tu commencé ?"}
          valeur={valeur.choix} onChange={(c) => maj("choix", c)} />
      )}
      {erreur && <p style={encart(ROUGE)}>{erreur}</p>}
      <div style={{ display: "flex", gap: 8, marginTop: 8 }}>
        <button type="button" style={second} onClick={onAnnuler}>Annuler</button>
        <button type="button" style={{ ...gros(C.vert), flex: 1, margin: 0, minHeight: 46, fontSize: 14 }} onClick={onValider}>Enregistrer</button>
      </div>
    </div>
  );
}

// Ligne discrète du contrôle de zone, sous « C'est noté… »
function LigneZone({ statut, lieu }) {
  const hors = statut === "hors";
  return (
    <div style={{ fontSize: 12, margin: "0 0 4px", color: hors ? "#b5562f" : C.gris, lineHeight: 1.45 }}>
      {statut === "verif" ? TEXTE_VERIFICATION : texteResultat(statut, lieu)}
      {STATUTS_AIDE.includes(statut) && <div style={{ fontSize: 11 }}>{AIDE_IPHONE}</div>}
    </div>
  );
}

function Carte({ user, profil, sid, refreshTrigger = 0, bonsAujourdhui = 0 }) {
  const uid = user.uid;
  const mineur = profil.mineur === true;
  // Contrôle de zone : techniciens seulement (rôle lu dans la fiche users, comme les règles)
  const technicien = profil.role === "technicien";
  const prenom = String(profil.prenom || user.displayName || "").split(" ")[0];

  const [maintenant, setMaintenant] = useState(() => Date.now());
  // Dernier état connu (cache en mémoire de file.js) : la carte est démontée à l'ouverture d'un bon
  const [serveur, setServeur] = useState(() => lireCache(sid, uid).serveur);   // null : jamais lu
  const [etat, setEtat] = useState("chargement");   // chargement | ok | erreur
  const [patience, setPatience] = useState(false);
  const [file, setFile] = useState(() => lireFile(sid));
  const [confirmes, setConfirmes] = useState(() => lireCache(sid, uid).confirmes);   // confirmés, pas encore relus
  const [refus, setRefus] = useState(() => lireRefus(sid));
  const [action, setAction] = useState(null);       // { nature } : confirmation en cours
  const [choix, setChoix] = useState(LIEU_VIDE);
  const [erreur, setErreur] = useState("");
  const [info, setInfo] = useState(null);         // { texte, id } : « C'est noté… » du dernier pointage
  const [declaration, setDeclaration] = useState(null);
  const [ecartHorloge, setEcartHorloge] = useState(null);   // minutes, positif : le téléphone avance
  const [absent, setAbsent] = useState({ jour: null, valeur: null });   // absence dans indispos, pour ce jour-là
  const [reglage, setReglage] = useState(() => (technicien ? reglageConnu() : null));   // config/pointageZone
  // Date de remise de la note d'information : relue avec le réglage, sinon celle de la fiche du démarrage
  const [noteLu, setNoteLu] = useState(() => (technicien ? noteConnue(uid) : undefined));
  const noteLe = noteLu === undefined ? profil.noteZoneLe : noteLu;
  const [zone, setZone] = useState(null);   // { id, lieu, statut } : relevé du dernier pointage ('verif' en cours)
  const monte = useRef(true);
  useEffect(() => { monte.current = true; return () => { monte.current = false; }; }, []);

  // 10 jours relus : anomalies des 7 derniers jours (sans les heures) et repos depuis la veille
  const charger = useCallback(async () => {
    const auj = jourMq(Date.now());
    try {
      const docs = await lireJournal(db, sid, ajouterJours(auj, -9), ajouterJours(auj, 1));
      garderJournal(sid, uid, docs);
      setServeur(docs);
      setConfirmes(lireCache(sid, uid).confirmes);
      setEtat("ok");
    } catch (e) {
      console.warn("Pointage : lecture du journal impossible", e);
      setEtat("erreur");
    }
  }, [sid, uid]);

  // Démarrage et ↻ : la file est vérifiée, puis le journal relu
  useEffect(() => { verifierFile(db, sid, uid); charger(); }, [sid, uid, refreshTrigger, charger]);

  // Contrôle de zone (technicien seulement) : réglage et fiche relus au démarrage, sur ↻, au retour
  // au premier plan et au retour du réseau ; résultats en attente renvoyés
  const relireControle = useCallback(() => {
    if (!technicien) return;
    lireControle(db, uid).then((c) => {
      if (!monte.current) return;
      setReglage(c.config);
      setNoteLu(c.noteLe);
    });
    envoyerZones(db, sid, uid);
  }, [technicien, sid, uid]);
  useEffect(() => { relireControle(); }, [relireControle, refreshTrigger]);
  useEffect(() => {
    if (!technicien) return undefined;
    const auPremierPlan = () => { if (document.visibilityState === "visible") relireControle(); };
    document.addEventListener("visibilitychange", auPremierPlan);
    window.addEventListener("online", relireControle);
    return () => {
      document.removeEventListener("visibilitychange", auPremierPlan);
      window.removeEventListener("online", relireControle);
    };
  }, [technicien, relireControle]);

  useEffect(() => {
    const off = abonner((evt, s, item) => {
      if (s !== sid) return;
      setFile(lireFile(sid));
      setRefus(lireRefus(sid));
      if (evt === "confirme" && item) { setConfirmes(lireCache(sid, uid).confirmes); charger(); envoyerZones(db, sid, uid); }
      if (evt === "refus" && item) { setInfo(null); envoyerZones(db, sid, uid); }
    });
    const enLigne = () => { verifierFile(db, sid, uid); charger(); envoyerZones(db, sid, uid); };
    window.addEventListener("online", enLigne);
    return () => { off(); window.removeEventListener("online", enLigne); };
  }, [sid, uid, charger]);

  useEffect(() => {
    const t = setInterval(() => {
      setMaintenant(Date.now());
      if (lireFile(sid).length) verifierFile(db, sid, uid);
      if (lireFileZone(sid).length) envoyerZones(db, sid, uid);
    }, 30000);
    return () => clearInterval(t);
  }, [sid, uid]);

  // Pas de réponse du serveur : on laisse pointer quand même au bout de 6 s
  useEffect(() => { const t = setTimeout(() => setPatience(true), 6000); return () => clearTimeout(t); }, []);

  // Horloge du téléphone comparée à l'en-tête Date du site (même origine, aucune donnée envoyée).
  // Age n'entre pas en compte : sur Vercel, Date est l'heure de l'envoi, même depuis le cache.
  useEffect(() => {
    let fini = false;
    const t0 = Date.now();
    fetch(`/manifest.json?horloge=${t0}`, { method: "HEAD", cache: "no-store" })
      .then((r) => {
        const e = ecartHorlogeMin(t0, Date.now(), r.headers.get("Date"));
        if (!fini && e != null) setEcartHorloge(e);
      })
      .catch(() => {});
    return () => { fini = true; };
  }, []);
  // Correction à retirer de l'heure du téléphone pour retrouver l'heure du serveur (oubli, refus)
  const corrHorloge = ecartHorloge != null && Math.abs(ecartHorloge) > 2 ? ecartHorloge * MINUTE : 0;

  const docs = useMemo(() => fusionner(serveur || [], [
    ...confirmes.map((c) => ({ ...depuisFile(c), enAttente: false })),
    ...file.map(depuisFile),
  ]), [serveur, confirmes, file]);
  const analyse = useMemo(() => analyser(docs, { maintenantMs: maintenant, mineur }), [docs, maintenant, mineur]);

  const auj = jourMq(maintenant);
  const ep = etatPointage(analyse, maintenant);
  // Un seul début et une seule fin par journée : boutons grisés sinon (debutPris, finPrise)
  const actifs = boutonsJournee(analyse, ep, maintenant);
  // Journée en cours : la seule que le salarié voit (aujourd'hui, ou une nuit commencée la veille)
  const jc = journeeEnCours(analyse, ep, maintenant);
  // « C'est noté… » : affiché tant que son pointage appartient à la journée en cours (effacé après
  // minuit si l'app reste ouverte, ou à 6 h après une nuit)
  const pointageInfo = info ? analyse.pointages.find((p) => p.id === info.id) : null;
  const texteInfo = pointageInfo && journeeDe(analyse, pointageInfo) === jc ? info.texte : "";
  const jourJc = analyse.jours.get(jc) || null;
  const pointagesJc = pointagesJournee(analyse, jc);
  const anomaliesJc = analyse.anomalies.filter((a) => a.jour === jc);
  // Jours passés : ce qui manque, une fois par jour et par type, sans les heures
  const vus = new Set();
  const oublis = oublisRecents(analyse, maintenant)
    .filter((o) => o.jour !== jc && !vus.has(`${o.type}-${o.jour}`) && vus.add(`${o.type}-${o.jour}`))
    .slice(-3);
  const enAttente = file.filter((i) => maintenant - (i.ajouteLe || 0) > 10000).length;
  const pret = etat !== "chargement" || patience || serveur != null;

  // Carte orange : des bons aujourd'hui, pas encore commencé, pas absent dans indispos ce jour-là
  const doitCommencer = etat === "ok" && bonsAujourdhui > 0 && ep.etat === "hors-poste" && !ep.dejaCommence;
  useEffect(() => {
    if (!doitCommencer || absent.jour === auj) return;
    let fini = false;
    getDocs(collection(db, "indispos"))
      .then((s) => {
        if (fini) return;
        setAbsent({ jour: auj, valeur: s.docs.some((d) => {
          const i = d.data();
          return normNom(i.techNom) === normNom(prenom) && i.dateDebut <= auj && (i.dateFin || i.dateDebut) >= auj;
        }) });
      })
      .catch(() => { if (!fini) setAbsent({ jour: auj, valeur: false }); });
    return () => { fini = true; };
  }, [doitCommencer, absent.jour, auj, prenom]);
  const orange = doitCommencer && absent.jour === auj && absent.valeur === false;

  // État en une ligne ; le total est dans le bloc « Aujourd'hui »
  const quand = (ms) => (jourMq(ms) === auj ? heureMq(ms) : `${libelleJour(jourMq(ms))} ${heureMq(ms)}`);
  const finJc = jourJc ? jourJc.periodes.reduce((m, p) => Math.max(m, p.finMs), 0) : 0;
  let statut = "Pas encore commencé aujourd'hui";
  if (ep.etat === "en-poste") statut = `En poste depuis ${quand(analyse.enCours.debutMs)}`;
  else if (ep.etat === "en-pause") statut = `En pause depuis ${quand(ep.depuisMs)}`;
  else if (finJc) statut = jc === auj ? `Journée terminée à ${heureMq(finJc)}` : `Journée du ${libelleJour(jc)} terminée à ${heureMq(finJc)}`;
  // Aujourd'hui a déjà son début : journée terminée (sa fin est pointée), sinon cas rare (début sans
  // fin, hors poste) renvoyé au bureau. jc vaut alors aujourd'hui (il a des pointages).
  if (actifs.debutPris) {
    const finAuj = dejaPointe(analyse, auj, "fin");
    statut = finAuj
      ? `Journée terminée à ${heureMq(finJc || finAuj.ms)}. Une erreur ? Préviens le bureau.`
      : `Début de journée déjà pointé à ${heureMq(actifs.debutPris.ms)}. Une erreur ? Préviens le bureau.`;
  }

  const actualiser = () => {
    setMaintenant(Date.now());
    verifierFile(db, sid, uid);
    charger();
    relireControle();
  };

  // Confirmation en cours, seulement si le bouton est encore actif dans l'état actuel
  const aConfirmer = action && actifs[action.nature] ? action : null;
  const lieuDemande = !!aConfirmer && lieuRequis(aConfirmer.nature);   // début et fin de journée
  // « Fin de journée » pendant une pause : la journée s'arrête au début de la pause
  const finPause = aConfirmer && aConfirmer.nature === "fin" && ep.etat === "en-pause" ? ep.depuisMs : null;

  const ouvrir = (nature) => {
    if (!pret || !actifs[nature] || (aConfirmer && aConfirmer.nature === nature)) return;
    setMaintenant(Date.now());
    setAction({ nature });
    setChoix(LIEU_VIDE);
    setErreur("");
    setInfo(null);
    setDeclaration(null);
  };

  const confirmer = () => {
    if (!aConfirmer) { setAction(null); return; }
    const t = Date.now();
    const nature = aConfirmer.nature;
    let champs = {};
    if (lieuDemande) {
      const v = validerLieu(choix);
      if (!v.ok) { setErreur(v.erreur); return; }
      champs = v.champs;
    }
    const item = { id: nouvelId(db, sid), sid, source: "app", type: NATURES[nature].type, nature, heureTelMs: t, jour: jourMq(t),
      par: uid, ajouteLe: t, ...champs };
    ajouterFile(sid, item);
    envoyer(db, sid, uid, item);
    setAction(null);
    setMaintenant(t);
    // Contrôle de zone : après l'enregistrement, le réglage et la fiche sont relus (3 s au plus,
    // sinon les derniers connus), puis un seul relevé. Le statut seul est gardé et part quand le
    // pointage est confirmé par le serveur. Contrôle désactivé pendant le relevé : rien n'est gardé.
    // Relecture du 11/12/2026 : le relevé est celui du moment du pointage. La page est suivie dès
    // l'appui, avant la relecture : app passée en arrière-plan avant la fin du relevé (téléphone
    // verrouillé pendant la relecture…), ou relevé commencé ou reçu plus de 30 s après l'heure du
    // pointage (page suspendue), le résultat est « indisponible », sans relevé. Il est mis en file
    // comme les autres si le réglage et la fiche relus demandent un relevé (sans réponse du serveur
    // dans les 3 s : les derniers connus, comme avant). App fermée avant la fin de la relecture :
    // aucun résultat, comme avant (rien n'est signalé à tort). L'écoute est retirée dans tous les cas.
    // « Vérification de la position… » s'affiche dès l'appui si le dernier réglage connu et la note
    // demandent un relevé (le technicien voit qu'il faut garder l'app ouverte pendant la relecture),
    // et s'efface si la relecture dit non. Dernier réglage connu désactivé : rien ne s'affiche.
    setZone(null);
    if (technicien && finPause == null && candidatZone(item)) {
      const z = { id: item.id, lieu: item.lieu };
      const majZone = (statut) => { if (monte.current) setZone((x) => (x && x.id === z.id ? (statut ? { ...z, statut } : null) : x)); };
      const veille = suivrePage();
      if (doitVerifier({ config: reglageConnu(), role: profil.role, item, noteLe })) setZone({ ...z, statut: "verif" });
      lireControle(db, uid, { delaiMs: DELAI_REGLAGE_MS }).then((c) => {
        if (monte.current) { setReglage(c.config); setNoteLu(c.noteLe); }
        const note = c.noteLe === undefined ? profil.noteZoneLe : c.noteLe;
        if (!doitVerifier({ config: c.config, role: profil.role, item, noteLe: note })) { majZone(null); return; }
        if (monte.current) setZone({ ...z, statut: "verif" });
        return verifierPosition(() => zoneDe(reglageConnu(), item.lieu), undefined, undefined,
          { depuisMs: item.heureTelMs, masquee: veille.masquee }).then((statut) => {
          if (!controleActif(reglageConnu())) { majZone(null); return; }
          ajouterFileZone(sid, { ...z, statut, nature: item.nature, jour: item.jour, par: uid });
          envoyerZones(db, sid, uid);
          majZone(statut);
        });
      }).finally(() => veille.arreter());
    }
    const lieu = champs.lieu ? ` (${libelleLieu({ ...champs, type: NATURES[nature].type, nature })})` : "";
    setInfo({ id: item.id, texte: finPause != null
      ? `C'est noté : journée terminée à ${heureMq(finPause)}, au début de ta pause${lieu}.`
      : `C'est noté : ${NATURES[nature].label.toLowerCase()} à ${heureMq(t)}${lieu}.` });
  };

  const ouvrirDeclaration = (init = {}) => {
    setMaintenant(Date.now());
    setAction(null);
    setInfo(null);
    setErreur("");
    setDeclaration({ nature: null, heure: "", motif: "", choix: LIEU_VIDE, depuisRefus: null, ...init });
  };

  // Heure du serveur (estimée) : les règles refusent une déclaration de plus de 24 h
  const nowServeur = maintenant - corrHorloge;
  const aujServeur = jourMq(nowServeur);
  // Nuit commencée la veille : début du dernier segment de la journée en cours (une heure de la
  // veille d'avant n'est pas prise pour cette nuit)
  const segmentsJc = jourJc ? segmentsJour(jourJc.periodes) : [];
  const debutNuit = segmentsJc.length ? segmentsJc[segmentsJc.length - 1].debutMs : null;
  // Pointage (refusé) qu'on peut encore déclarer, dans les 24 h : aujourd'hui, ou la nuit en cours
  // commencée la veille (les mêmes heures que la déclaration accepte)
  const declarable = (ms) => Number.isFinite(ms) && ms >= nowServeur - DECLARATION_MAX_MS && (jourMq(ms) === aujServeur
    || (jourMq(ms) === jc && debutNuit != null && ms >= debutNuit - HEURE));
  const msDecl = declaration ? instantDeclare(declaration.heure, jc, nowServeur, debutNuit) : null;
  // Journée que compléterait le pointage déclaré (même calcul que l'affichage) : seulement la journée
  // en cours ou aujourd'hui. Une heure d'après minuit qui ferait la fin d'une pause ou d'une journée
  // de la veille est refusée : les jours passés, c'est le bureau qui corrige.
  let jourEssai = null;
  if (declaration && NATURES[declaration.nature] && msDecl != null) {
    const essai = { id: "essai-declaration", type: NATURES[declaration.nature].type, nature: declaration.nature, source: "oubli", heureMs: msDecl };
    const a = analyser([...docs, essai], { maintenantMs: maintenant, mineur });
    const p = a.pointages.find((x) => x.id === essai.id);
    jourEssai = p ? journeeDe(a, p) : null;
  }
  const autreJournee = jourEssai != null && jourEssai !== jc && jourEssai !== aujServeur;
  // Fin de journée déclarée après une pause sans fin de pause : la journée s'arrêtera au début de la pause
  const finPauseDecl = declaration && declaration.nature === "fin" && msDecl != null && !autreJournee
    ? finRequalifiee(docs, msDecl, maintenant) : null;

  const declarer = () => {
    const v = declaration;
    const t = Date.now();
    const tServeur = t - corrHorloge;   // les règles comparent à l'heure du serveur
    const motif = motifFacultatif(v.motif);   // facultatif (décision du 09/12/2026) : jamais d'erreur
    if (!NATURES[v.nature]) { setErreur("Choisis ce que tu as oublié de pointer."); return; }
    if (msDecl == null) { setErreur("Indique l'heure."); return; }
    if (msDecl > tServeur - MINUTE) {
      setErreur(jc === aujServeur ? "Cette heure n'est pas encore passée aujourd'hui. Pour hier, préviens le bureau." : "Cette heure n'est pas encore passée.");
      return;
    }
    if (msDecl < tServeur - DECLARATION_MAX_MS) { setErreur("Trop ancien pour être déclaré ici : préviens le bureau."); return; }
    if (autreJournee) { setErreur(`Ce pointage compléterait ta journée du ${libelleJourLong(jourEssai)} : préviens le bureau.`); return; }
    // Un seul début et une seule fin par journée (décision du 09/12/2026). Après une nuit, une heure
    // d'après minuit tomberait dans aujourd'hui : pas de 2e fin quand la journée en cours a déjà la
    // sienne, ni de début pendant un poste ou une pause qui continue la journée en cours.
    const finJc = dejaPointe(analyse, jc, "fin");
    if (lieuRequis(v.nature) && (dejaDansJournee(docs, v.nature, msDecl, { maintenantMs: maintenant, source: "oubli" })
      || (v.nature === "fin" && finJc)
      || (v.nature === "debut" && ep.etat !== "hors-poste" && jourEssai !== jc))) {
      setErreur(`Il y a déjà ${v.nature === "debut" ? "un début" : "une fin"} de journée ce jour-là : préviens le bureau.`);
      return;
    }
    // Journée terminée : pas de pause ni de fin de pause après sa fin (elles la rouvriraient). Avant
    // la fin (fin pointée pendant une pause), une fin de pause oubliée reste déclarable.
    if ((v.nature === "pause" || v.nature === "reprise") && finJc && msDecl > finJc.ms) {
      setErreur("Ta journée est déjà terminée : préviens le bureau.");
      return;
    }
    // Lieu obligatoire au début et à la fin de journée
    let champs = {};
    if (lieuRequis(v.nature)) {
      const r = validerLieu(v.choix);
      if (!r.ok) { setErreur(r.erreur); return; }
      champs = r.champs;
    }
    // Motif vide : pas de clé motif
    const item = { id: nouvelId(db, sid), sid, source: "oubli", type: NATURES[v.nature].type, nature: v.nature, heureMs: msDecl,
      jour: jourMq(msDecl), ...(motif ? { motif } : {}), par: uid, ajouteLe: t, ...champs };
    ajouterFile(sid, item);
    envoyer(db, sid, uid, item);
    if (v.depuisRefus) retirerRefus(sid, v.depuisRefus);
    setDeclaration(null);
    setErreur("");
    setMaintenant(t);
    setInfo({ id: item.id, texte: finPauseDecl != null
      ? `Heure déclarée : journée arrêtée à ${heureMq(finPauseDecl)}, au début de ta pause.`
      : `Heure déclarée : ${NATURES[v.nature].label.toLowerCase()} à ${heureMq(msDecl)}${item.jour !== jourMq(tServeur) ? ` (${libelleJourLong(item.jour)})` : ""}.` });
  };

  const hAction = heureMq(maintenant);
  const TITRE = {
    debut: `Début de journée à ${hAction} ?`,
    pause: `Pause à ${hAction} ?`,
    reprise: `Fin de pause à ${hAction} ?`,
    fin: finPause != null ? `Terminer ta journée ? Elle s'arrête au début de ta pause, ${heureMq(finPause)}.` : `Fin de journée à ${hAction} ?`,
  };
  const milieu = ep.etat === "en-pause" ? "reprise" : "pause";
  const boutons = [["debut", "Début de journée"], [milieu, NATURES[milieu].label], ["fin", "Fin de journée"]];

  return (
    <div style={{
      background: orange ? "#fdf1e7" : "white", border: orange ? `1px solid ${C.orange}` : `0.5px solid ${C.bord}`,
      borderRadius: 12, padding: "12px 14px", marginBottom: 14, color: C.texte,
    }}>
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8 }}>
        <span style={{ fontSize: 12, fontWeight: 700, color: C.vert, textTransform: "uppercase", letterSpacing: "1px" }}>Mon pointage</span>
        <span style={{ display: "flex", alignItems: "center", gap: 8 }}>
          <span style={{ fontSize: 13, fontWeight: 600 }}>{prenom}</span>
          <button type="button" onClick={actualiser} title="Actualiser" style={{ ...lien, padding: "0 4px", fontSize: 15, textDecoration: "none", color: C.gris }}>↻</button>
        </span>
      </div>

      <p style={{ fontSize: 14, margin: "8px 0 0" }}>{statut}</p>
      {orange && <p style={{ fontSize: 13, fontWeight: 600, color: "#b5562f", margin: "4px 0 0" }}>Tu as des bons aujourd'hui : pense à pointer ton début de journée.</p>}

      <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr 1fr", gap: 6, margin: "10px 0 4px" }}>
        {boutons.map(([nature, label]) => {
          const ok = pret && actifs[nature];
          return (
            <button key={nature} type="button" disabled={!ok} onClick={() => ouvrir(nature)}
              style={bouton(ok, COULEUR[nature], !!aConfirmer && aConfirmer.nature === nature)}>{label}</button>
          );
        })}
      </div>
      {!pret && <p style={{ fontSize: 12, color: C.gris, margin: "2px 0 0" }}>Chargement…</p>}
      {pret && !aConfirmer && ep.etat === "en-pause" && !actifs.finPrise && (
        <p style={{ fontSize: 12, color: C.gris, margin: "2px 0 0" }}>«&nbsp;Fin de journée&nbsp;» arrête ta journée au début de ta pause ({heureMq(ep.depuisMs)}).</p>
      )}
      {pret && actifs.finPrise && (
        <p style={{ fontSize: 12, color: "#b5562f", margin: "2px 0 0" }}>Fin de journée déjà pointée à {heureMq(actifs.finPrise.ms)}. Une erreur ? Préviens le bureau.</p>
      )}

      {aConfirmer && (
        <div style={{ background: "#faf7f2", borderRadius: 10, padding: "10px 12px", margin: "8px 0 4px", border: `0.5px solid ${C.bord}` }}>
          <p style={{ fontSize: 16, fontWeight: 700, margin: 0 }}>{TITRE[aConfirmer.nature]}</p>
          {finPause != null && (
            <p style={{ fontSize: 12, color: C.gris, margin: "4px 0 0" }}>Tu as repris le travail entre-temps ? Annule, puis «&nbsp;J'ai oublié de pointer&nbsp;»&nbsp;› «&nbsp;Fin de pause&nbsp;».</p>
          )}
          {lieuDemande && <ChoixLieu nature={aConfirmer.nature} valeur={choix} onChange={(c) => { setChoix(c); setErreur(""); }} />}
          {erreur && <p style={encart(ROUGE)}>{erreur}</p>}
          <div style={{ display: "flex", gap: 8, marginTop: 10 }}>
            <button type="button" style={second} onClick={() => { setAction(null); setErreur(""); }}>Annuler</button>
            <button type="button" onClick={confirmer}
              style={{ ...gros(COULEUR[aConfirmer.nature]), flex: 1, margin: 0, minHeight: 46, fontSize: 15 }}>Oui</button>
          </div>
        </div>
      )}

      {texteInfo && <p style={{ fontSize: 12, color: C.vertFonce, margin: "4px 0" }}>{texteInfo}</p>}
      {texteInfo && zone && zone.id === info.id && <LigneZone statut={zone.statut} lieu={zone.lieu} />}

      {pret && <Journee titre={jc === auj ? "Aujourd'hui" : `Journée du ${libelleJour(jc)}`} j={jourJc} pointages={pointagesJc} anomalies={anomaliesJc} />}

      {ecartHorloge != null && Math.abs(ecartHorloge) > 2 && (
        <p style={encart(ORANGE)}>L'heure de ton téléphone {ecartHorloge > 0 ? "avance" : "retarde"} de {Math.abs(ecartHorloge)} min : mets-la en automatique.</p>
      )}
      {oublis.map((o) => (
        <div key={`${o.type}-${o.jour}`} style={encart(ORANGE)}>Il manque {MANQUE[o.type]} le {libelleJourLong(o.jour)} : préviens le bureau.</div>
      ))}
      {refus.map((r) => {
        // Pointage direct : heure du téléphone ramenée à l'heure du serveur si l'horloge est fausse
        const t = r.heureMs ?? (r.heureTelMs - corrHorloge);
        if (!declarable(t)) {
          return (
            <div key={r.id} style={encart(ROUGE)}>
              {Number.isFinite(t) ? `Un pointage du ${libelleJourLong(jourMq(t))} n'est pas passé` : "Un pointage n'est pas passé"} : préviens le bureau.{" "}
              <button type="button" style={petitLien} onClick={() => retirerRefus(sid, r.id)}>J'ai prévenu</button>
            </div>
          );
        }
        const lieu = LIEUX.some((l) => l.code === r.lieu) ? r.lieu : "";
        return (
          <div key={r.id} style={encart(ROUGE)}>
            Pointage refusé : {libelleNature(r)} {jourMq(t) === aujServeur ? "" : `du ${libelleJour(jourMq(t))} `}à {heureMq(t)}.{" "}
            {ecartHorloge >= 55 && `L'heure de ton téléphone avance de ${ecartHorloge} min : mets-la en automatique, puis déclare l'heure. `}
            <button type="button" style={petitLien} onClick={() => ouvrirDeclaration({
              nature: natureDe(r), heure: heureChamp(t), motif: r.motif || "Pointage refusé à l'envoi", depuisRefus: r.id,
              choix: lieu ? { ...LIEU_VIDE, lieu, motifDerogation: r.motifDerogation || "", motifDerogationTexte: r.motifDerogationTexte || "" } : LIEU_VIDE,
            })}>Déclarer l'heure</button>{" · "}
            <button type="button" style={petitLien} onClick={() => retirerRefus(sid, r.id)}>Ignorer</button>
          </div>
        );
      })}
      {enAttente > 0 && <p style={{ fontSize: 12, color: "#b5562f", margin: "4px 0 0" }}>{enAttente} pointage{enAttente > 1 ? "s" : ""} en attente de réseau</p>}
      {etat === "erreur" && <p style={{ fontSize: 12, color: C.gris, margin: "4px 0 0" }}>Pas de réseau : ta journée n'est peut-être pas à jour. Tu peux pointer quand même.</p>}

      {declaration && (
        <Declaration valeur={declaration} onChange={(v) => { setDeclaration(v); setErreur(""); }} finPause={finPauseDecl}
          portee={jc === aujServeur ? "Pour aujourd'hui seulement." : `Pour ta journée en cours seulement (commencée ${libelleJourLong(jc)}).`}
          noteJour={msDecl != null && jourMq(msDecl) !== aujServeur ? `Heure du ${libelleJourLong(jourMq(msDecl))}.` : ""}
          erreur={erreur} onValider={declarer} onAnnuler={() => { setDeclaration(null); setErreur(""); }} />
      )}

      {!declaration && (
        <div style={{ marginTop: 4 }}>
          <button type="button" style={{ ...lien, color: C.gris }} onClick={() => ouvrirDeclaration()}>J'ai oublié de pointer</button>
        </div>
      )}
      {technicien && controleActif(reglage) && noteValide(noteLe, auj) && (
        <p style={{ fontSize: 11, color: C.gris, margin: "4px 0 0", lineHeight: 1.4 }}>{MENTION_ZONE}</p>
      )}
    </div>
  );
}
