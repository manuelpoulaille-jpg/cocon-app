import React, { useCallback, useEffect, useMemo, useState } from "react";
import {
  collection, deleteField, doc, getDoc, getDocs, getDocsFromServer, limit, orderBy, query, serverTimestamp, setDoc, Timestamp,
  updateDoc, where, writeBatch,
} from "firebase/firestore";
import { db } from "../firebase";
import { lireJournal } from "../pointage/file";
import {
  jourMq, heureMq, heureChamp, ajouterJours, ajouterMois, libelleJour, libelleJourLong, libelleMois, fmtDuree,
} from "../pointage/tempsMq";
import { NATURES, ORDRE_NATURES, LIEUX, MOTIFS_DEROGATION, TEXTE_MAX, labelMotif, lieuRequis } from "../pointage/calcul";
import {
  listeSalaries, plageMois, plageLecture, decompteMois, jourDuDecompte, etatDuJour, lignesDetail, libellePlages,
  libelleBons, nomPointage, joursTravailles, BADGES, ANOMALIES, MOTIF_ADMIN_MIN, MOTIF_MAX, motifAdminOk,
  validerAjoutAdmin, erreurUniciteAdmin, natureParDefaut, documentAjout, documentAnnulation, documentsCorrection, idAnnulation, csvMois,
  nomFichierCsv, premierJourPointe,
} from "../pointage/decompte";
import {
  preparerAbsences, occupationDuJour, jourOuvre, documentAbsence, documentAnnulationAbsence, idPlanning, versPlanning,
  documentPlanning, libelleTotaux, libellePartie,
} from "../pointage/absences";
import { FENETRE_RESULTAT_J, aPurger, documentConfig, zonesParId, zonesPropres } from "../pointage/zone";
import PointageCarte from "./PointageCarte";
import { CSS_ABSENCES, BadgeAbsence, BlocAbsences, AbsencesDuJour } from "./PointageAbsences";
import ControleZone, { BadgeZone, CSS_ZONE } from "./PointageZone";

// Écran admin « Pointage » (PR 2) : qui est en poste aujourd'hui, décompte du mois par salarié,
// « À vérifier », détail d'un jour, corrections tracées (ajout, annulation, correction = les deux
// dans un seul batch) et export CSV. Ni modification des bons.
// Le journal est en ajout seul (règles) : rien n'est jamais modifié ni supprimé. Un pointage
// annulé reste visible, barré, avec le motif de l'annulation. Le motif d'un ajout ou d'une
// correction est facultatif (décision du 09/12/2026) ; celui d'une dérogation reste obligatoire.
// Un seul début et une seule fin de journée par journée : « Ajouter » refuse un 2e, « Corriger »
// remplace l'original. Le lieu est obligatoire sur chaque début et chaque fin ajoutés ou corrigés.
// Absences (congés, arrêt maladie, absence justifiée ou injustifiée) : notées et lues par l'admin
// seul (PointageAbsences.js), en ajout seul elles aussi ; le planning ne reçoit, pour un technicien,
// qu'une copie au motif « Absent ».
// Contrôle de zone (10/12/2026, PointageZone.js) : réglage et activation ; résultats des techniciens
// (au dépôt, hors zone…) en badge dans le détail du jour et dans « À vérifier », jamais de carte ni
// de coordonnées, pas dans le CSV. Résultats de plus de 2 mois supprimés à l'ouverture de l'écran.
// Relecture du 10/12/2026 : date de remise de la note de chaque technicien (users/{uid}.noteZoneLe),
// liste et suppression de ses résultats, dans le panneau « Contrôle de zone ».

// ── Lectures, gardées tant que l'app reste ouverte (l'écran est démonté quand on change de menu) ──
// Le journal n'est jamais modifié : une relecture n'apporte que des pointages nouveaux.
// bons : un seul exemplaire par bon (id → bon), la lecture la plus récente l'emporte ; moisBons :
// mois dont les bons ont été lus
// absences : sid → documents de pointages/{sid}/absences (toute la sous-collection) ;
// erreurAbsences : sid dont la lecture a été refusée (règles pas encore publiées ?)
// zones : sid → résultats du contrôle de zone (pointages/{sid}/zones, 2 mois au plus)
const cache = {
  uid: null, journaux: new Map(), premiers: new Map(), bons: new Map(), moisBons: new Set(),
  absences: new Map(), erreurAbsences: new Set(), zones: new Map(),
};
function cachePour(uid) {
  if (cache.uid !== uid) {
    cache.uid = uid;
    cache.journaux.clear();
    cache.premiers.clear();
    cache.bons.clear();
    cache.moisBons.clear();
    cache.absences.clear();
    cache.erreurAbsences.clear();
    cache.zones.clear();
  }
}
// Plage gardée d'un seul tenant : étendue seulement si la nouvelle la touche
function garder(sid, du, au, docs) {
  const c = cache.journaux.get(sid);
  if (!c) { cache.journaux.set(sid, { du, au, docs: new Map(docs.map((d) => [d.id, d])) }); return; }
  docs.forEach((d) => c.docs.set(d.id, d));
  if (du <= ajouterJours(c.au, 1) && au >= ajouterJours(c.du, -1)) {
    if (du < c.du) c.du = du;
    if (au > c.au) c.au = au;
  }
}
// Lit seulement ce qui manque de [du, au]
async function couvrir(sid, du, au) {
  const c = cache.journaux.get(sid);
  if (!c) { garder(sid, du, au, await lireJournal(db, sid, du, au)); return; }
  const lectures = [];
  if (du < c.du) lectures.push([du, ajouterJours(c.du, -1)]);
  if (au > c.au) lectures.push([ajouterJours(c.au, 1), au]);
  await Promise.all(lectures.map(async ([a, b]) => garder(sid, a, b, await lireJournal(db, sid, a, b))));
}
// Relit [du, au] (↻, après une écriture)
async function relire(sid, du, au) { garder(sid, du, au, await lireJournal(db, sid, du, au)); }
// Jour du 1er pointage non annulé (moyenne sur 12 semaines seulement si elles sont pointées ; jours
// sans pointage signalés à partir de ce jour) : un essai annulé avant le début ne compte pas. Lu par
// lots dans l'ordre des jours, tant que les premiers jours ne sont faits que de pointages annulés.
const LOT_PREMIER = 20;
async function lirePremier(sid) {
  let depuis = null;
  for (let tour = 0; tour < 5; tour++) {
    const contraintes = depuis ? [where("jour", ">=", depuis), orderBy("jour"), limit(LOT_PREMIER)] : [orderBy("jour"), limit(LOT_PREMIER)];
    const s = await getDocsFromServer(query(collection(db, "pointages", sid, "journal"), ...contraintes));
    const r = premierJourPointe(s.docs.map((d) => ({ id: d.id, ...d.data() })), s.docs.length < LOT_PREMIER);
    // Trouvé, journal fini, ou un seul jour plus long qu'un lot : on s'arrête (au pire un peu tôt)
    if (r.jour || !r.suite || r.suite === depuis) { cache.premiers.set(sid, r.jour || r.suite); return; }
    depuis = r.suite;
  }
  cache.premiers.set(sid, depuis);
}
// Bons des semaines du mois, un jour de marge (rapprochement indicatif : rien n'y est écrit).
// La plage relue remplace tout ce que le cache avait dans cette plage : un bon modifié prend sa
// dernière version, un bon supprimé ou déplacé ailleurs disparaît.
async function lireBons(mois) {
  const { du, au } = plageMois(mois);
  const [a, b] = [ajouterJours(du, -1), ajouterJours(au, 1)];
  const s = await getDocs(query(collection(db, "bons"), where("datePrevue", ">=", a), where("datePrevue", "<=", b)));
  cache.bons.forEach((x, id) => { if (typeof x.datePrevue === "string" && x.datePrevue >= a && x.datePrevue <= b) cache.bons.delete(id); });
  s.docs.forEach((d) => cache.bons.set(d.id, { id: d.id, ...d.data() }));
  cache.moisBons.add(mois);
}
// Absences d'un salarié : toute la sous-collection (quelques dizaines de documents par an, sans
// index). Une lecture refusée est notée sans faire échouer le reste de l'écran.
async function lireAbsences(sid) {
  try {
    const s = await getDocsFromServer(collection(db, "pointages", sid, "absences"));
    cache.absences.set(sid, s.docs.map((d) => ({ id: d.id, ...d.data() })));
    cache.erreurAbsences.delete(sid);
  } catch (e) {
    cache.erreurAbsences.add(sid);
    console.warn("Absences : lecture impossible", e);
  }
}
// Résultats du contrôle de zone d'un salarié (pointages/{sid}/zones, 2 mois au plus). 1re lecture
// depuis l'ouverture de l'app : toute la sous-collection ; ensuite (réouverture de l'écran, ↻)
// seulement les 7 derniers jours, les seuls où un résultat peut encore arriver (règles). Une seule
// lecture à la fois par salarié. Après chaque lecture, les résultats de plus de 2 mois (jour <
// aujourd'hui − 62 jours) sont supprimés sans rien afficher. Lecture refusée (règles pas encore
// publiées) : aucun résultat, sans message.
const PURGE_LOT = 400;
const zonesEnCours = new Map();   // sid → lecture en cours
function lireZones(sid) {
  if (!zonesEnCours.has(sid)) zonesEnCours.set(sid, lireZonesServeur(sid).finally(() => zonesEnCours.delete(sid)));
  return zonesEnCours.get(sid);
}
const versZone = (d) => ({ id: d.id, ...d.data() });
async function lireZonesServeur(sid) {
  const col = collection(db, "pointages", sid, "zones");
  const avant = cache.zones.get(sid);
  try {
    if (avant) {
      const depuis = ajouterJours(jourMq(Date.now()), -FENETRE_RESULTAT_J);
      const s = await getDocsFromServer(query(col, where("jour", ">=", depuis)));
      const anciens = avant.filter((d) => !(typeof d.jour === "string" && d.jour >= depuis));
      cache.zones.set(sid, [...anciens, ...s.docs.map(versZone)]);
    } else {
      const s = await getDocsFromServer(col);
      cache.zones.set(sid, s.docs.map(versZone));
    }
  } catch (e) {
    if (!cache.zones.has(sid)) cache.zones.set(sid, []);
    if (e?.code !== "permission-denied") console.warn("Contrôle de zone : lecture impossible", e?.code || "");
    return;
  }
  await purgerZones(sid);
}
// Conservation 2 mois : suppression des résultats trop vieux connus du cache (qui les a tous lus)
async function purgerZones(sid) {
  const vieux = aPurger(cache.zones.get(sid) || [], Date.now());
  try {
    for (let i = 0; i < vieux.length; i += PURGE_LOT) {
      const lot = vieux.slice(i, i + PURGE_LOT);
      const b = writeBatch(db);
      lot.forEach((d) => b.delete(doc(db, "pointages", sid, "zones", d.id)));
      await b.commit();
      const ids = new Set(lot.map((d) => d.id));
      cache.zones.set(sid, (cache.zones.get(sid) || []).filter((d) => !ids.has(d.id)));
    }
  } catch (e) {
    console.warn("Contrôle de zone : purge impossible", e?.code || "");
  }
}
// Réglage config/pointageZone : { etat: 'ok' | 'erreur' | 'refuse', config (null : jamais réglé) }
async function lireReglageZone() {
  try {
    const s = await getDoc(doc(db, "config", "pointageZone"));
    return { etat: "ok", config: s.exists() ? s.data() : null };
  } catch (e) {
    return { etat: e?.code === "permission-denied" ? "refuse" : "erreur", config: null };
  }
}
// Copie figée du cache pour le rendu
function photo() {
  const journaux = new Map();
  cache.journaux.forEach((c, sid) => journaux.set(sid, { du: c.du, docs: [...c.docs.values()] }));
  const absences = new Map();
  cache.absences.forEach((docs, sid) => absences.set(sid, preparerAbsences(docs)));
  return {
    journaux, premiers: new Map(cache.premiers), bons: [...cache.bons.values()], moisBons: new Set(cache.moisBons),
    absences, erreurAbsences: new Set(cache.erreurAbsences), zones: new Map(cache.zones),
  };
}
const SANS_ABSENCE = { toutes: [], actives: [] };
const absencesDe = (src, sid) => src.absences.get(sid) || SANS_ABSENCE;
const zonesDe = (src, sid) => src.zones.get(sid) || [];

function calculer(s, mois, src, maintenantMs, indispos) {
  const c = src.journaux.get(s.sid);
  if (!c) return null;
  return decompteMois({
    docs: c.docs, mois, maintenantMs, mineur: s.mineur, heuresHebdo: s.heuresHebdo, bons: src.bons, indispos,
    prenom: s.prenom, uid: s.uid, equipe: s.role === "technicien", historiqueDu: c.du, premierJour: src.premiers.has(s.sid) ? src.premiers.get(s.sid) : null,
    dateSortie: s.dateSortie, absences: absencesDe(src, s.sid).actives, zones: zonesDe(src, s.sid),
  });
}

function telecharger(nom, texte) {
  const url = URL.createObjectURL(new Blob([texte], { type: "text/csv;charset=utf-8" }));
  const a = document.createElement("a");
  a.href = url;
  a.download = nom;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

const FB = { depuisMs: (ms) => Timestamp.fromMillis(ms), serveur: () => serverTimestamp() };
const messageErreur = (e) => (e?.code === "permission-denied"
  ? "Refusé par les règles Firestore (pointage déjà annulé ?). Actualise avec ↻ puis réessaie."
  : `Écriture impossible (${e?.code || "réseau"}) : vérifie le réseau, puis réessaie.`);
const messageErreurAbsence = (e) => (e?.code === "permission-denied"
  ? "Refusé par les règles Firestore (absence déjà annulée, ou règles pas encore publiées ?). Actualise avec ↻ puis réessaie."
  : messageErreur(e));
// Export refusé plutôt qu'un CSV sans les absences (le cabinet de paie ne le verrait pas)
const messageAbsencesIllisibles = (liste) =>
  `Absences illisibles pour ${liste.map((s) => s.prenom).join(", ")} : export annulé. Réessaie avec ↻ (règles Firestore ?).`;
const messageErreurZone = (e) => (e?.code === "permission-denied"
  ? "Refusé par les règles Firestore : publie d'abord les règles du contrôle de zone (firestore-regles-zone.rules)."
  : `Écriture impossible (${e?.code || "réseau"}) : vérifie le réseau, puis réessaie.`);

// ── Présentation ─────────────────────────────────────────────────────────────

const CSS = `
.pa{padding:16px;max-width:1120px;margin:0 auto;color:#1a1a1a;font-size:13px;line-height:1.4}
.pa-panel{background:white;border:0.5px solid #e0ddd8;border-radius:10px;margin:0 0 14px;overflow:hidden}
.pa-tete{display:flex;align-items:center;gap:8px;flex-wrap:wrap;padding:10px 14px;border-bottom:0.5px solid #e8e5e0}
.pa-titre{font-size:12px;font-weight:700;margin:0;text-transform:uppercase;letter-spacing:.8px;color:#0e6b50}
.pa-sous{font-size:12px;color:#888;margin:0}
.pa-droite{margin-left:auto;display:flex;gap:6px;flex-wrap:wrap;align-items:center}
.pa-btn{font-size:12px;padding:7px 12px;border-radius:8px;border:0.5px solid #ccc;background:white;color:#333;cursor:pointer;line-height:1.1;min-height:34px;font-family:inherit}
.pa-btn.vert{background:#35B499;color:white;border-color:#35B499;font-weight:600}
.pa-btn.rouge{color:#c0392b;border-color:#f5b7b1}
.pa-btn:disabled{opacity:.5;cursor:default}
.pa-select{font-size:13px;padding:7px 10px;border-radius:8px;border:0.5px solid #ccc;background:white;color:#1a1a1a;min-height:34px;font-family:inherit}
.pa-corps{padding:10px 14px}
.pa-gris{color:#888}
.pa-petit{font-size:11px}
.pa-rouge{color:#c0392b;font-size:11px}
.pa-orange{color:#b5562f;font-weight:700}
.pa-ligne{display:grid;gap:3px 12px;align-items:start;padding:8px 14px;border-bottom:0.5px solid #f0ede8}
.pa-clic{cursor:pointer}
.pa-clic:hover,.pa-clic:focus{background:#fafaf8;outline:none}
.pa-ent{font-size:9.5px;color:#888;text-transform:uppercase;letter-spacing:.8px;font-weight:500;padding-top:6px;padding-bottom:6px}
.pa-auj{grid-template-columns:minmax(80px,1fr) minmax(170px,2fr) minmax(140px,1.7fr) 72px 110px;grid-template-areas:"nom etat lieu h ver";align-items:center}
.pa-jour{grid-template-columns:84px 64px minmax(110px,1.3fr) minmax(80px,1fr) minmax(110px,1.3fr) minmax(110px,1.3fr) minmax(100px,1fr);grid-template-areas:"date h plage pauses lieu badges bons" "al al al al al al al";font-size:12px;padding:7px 14px}
.pa-jour.hors{opacity:.45}
.pa-jour.dim{background:#faf8f5}
.a-nom{grid-area:nom;font-weight:700}.a-etat{grid-area:etat}.a-lieu{grid-area:lieu}.a-h{grid-area:h;font-weight:700}.a-ver{grid-area:ver}
.j-date{grid-area:date;font-weight:600}.j-h{grid-area:h;font-weight:700}.j-plage{grid-area:plage}.j-pauses{grid-area:pauses}
.j-lieu{grid-area:lieu}.j-badges{grid-area:badges}.j-bons{grid-area:bons;color:#999;font-size:11px}.j-al{grid-area:al}
.pa-jour > :empty,.pa-auj > :empty{display:none}
.pa-badge{display:inline-block;font-size:10px;font-weight:600;padding:2px 8px;border-radius:20px;margin:1px 4px 1px 0;white-space:nowrap}
.pa-b-derogation{background:#E8845C;color:white}
.pa-b-declare{background:#ece6fb;color:#5c35b4;border:0.5px solid #c9b8f2}
.pa-b-admin{background:#e3edfb;color:#2E6FD8;border:0.5px solid #b5cdf3}
.pa-b-retard{background:#fff4cc;color:#8a6d00;border:0.5px solid #ecd77a}
.pa-b-annule{background:#eee;color:#777;text-decoration:line-through}
.pa-b-nuit{background:#e6e8f2;color:#33406b;border:0.5px solid #c3c8de}
.pa-b-sanslieu,.pa-b-alerte{background:#fdecea;color:#c0392b;border:0.5px solid #f5b7b1}
.pa-pied{padding:8px 14px;font-size:12px;background:#faf7f2;display:flex;flex-wrap:wrap;gap:4px 16px;align-items:baseline}
.pa-ver{display:flex;gap:10px;align-items:baseline;width:100%;text-align:left;background:white;border:none;border-bottom:0.5px solid #f0ede8;padding:8px 14px;cursor:pointer;font-size:12px;color:#1a1a1a;font-family:inherit}
.pa-ver:hover{background:#fafaf8}
.pa-point{width:7px;height:7px;border-radius:50%;flex-shrink:0;align-self:center}
.pa-voile{position:fixed;inset:0;background:rgba(0,0,0,.45);z-index:300;display:flex;justify-content:center;align-items:flex-start;overflow-y:auto;padding:24px 12px}
.pa-fiche{background:white;border-radius:12px;width:100%;max-width:680px;padding:16px;box-shadow:0 8px 30px rgba(0,0,0,.2);font-size:13px;line-height:1.45}
.pa-pt{border:0.5px solid #e0ddd8;border-radius:8px;padding:8px 10px;margin:0 0 8px;font-size:12px;line-height:1.5}
.pa-pt.annule{background:#f6f6f6}
.pa-form{background:#faf7f2;border:0.5px solid #e0ddd8;border-radius:8px;padding:10px;margin:8px 0 4px}
.pa-champ{width:100%;padding:9px 10px;font-size:14px;border:1px solid #e0ddd8;border-radius:8px;background:white;color:#1a1a1a;font-family:inherit;box-sizing:border-box}
.pa-etiq{display:block;font-size:11px;color:#666;font-weight:600;margin:8px 0 3px}
.pa-g2{display:grid;grid-template-columns:1fr 1fr;gap:0 8px}
.pa-erreur{background:#fdecea;border:0.5px solid #f5b7b1;color:#c0392b;border-radius:8px;padding:7px 10px;font-size:12px;margin:8px 0 0}
.pa-ok{background:#e1f5ee;border:0.5px solid #a0dece;color:#0e6b50;border-radius:8px;padding:7px 10px;font-size:12px;margin:0 0 8px}
@media (max-width:720px){
  .pa{padding:10px}
  .pa-auj{grid-template-columns:1fr auto;grid-template-areas:"nom h" "etat etat" "lieu ver"}
  .pa-jour{grid-template-columns:1fr auto;grid-template-areas:"date h" "plage plage" "pauses pauses" "lieu lieu" "badges badges" "bons bons" "al al"}
  .pa-ent{display:none}
  .pa-g2{grid-template-columns:1fr}
  .pa-voile{padding:0}
  .pa-fiche{border-radius:0;min-height:100%;max-width:none}
}
`;

const cliquable = (fn) => ({
  role: "button", tabIndex: 0, onClick: fn,
  onKeyDown: (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); fn(); } },
});
const Badge = ({ code, texte }) => <span className={`pa-badge pa-b-${code}`}>{texte || BADGES[code]}</span>;
const COULEUR_ETAT = { "en-poste": "#0e6b50", "en-pause": "#b5562f", terminee: "#555", "pas-commence": "#888", absent: "#2E6FD8" };
const POINT = {
  lieu: "#E8845C", anomalie: "#c0392b", retard: "#d4a017", oubli: "#5c35b4", alerte: "#c0392b", bons: "#999",
  absence: "#2E6FD8", planning: "#888", manque: "#c0392b", zone: "#d35400",
};

function Lieu({ d }) {
  if (d.sansLieu) return <Badge code="sanslieu" texte="sans lieu" />;
  if (!d.lieu) return null;
  return <span className={d.derogation ? "pa-orange" : ""}>{d.lieu}</span>;
}
// Lieu de la fin de journée (grille et détail)
const LieuFin = ({ d }) => (d.lieuFin ? <span className={d.derogationFin ? "pa-orange" : ""}>{d.lieuFin}</span> : null);

// ── Écran ────────────────────────────────────────────────────────────────────

export default function PointageAdmin({ user }) {
  const uid = user?.uid || "";
  const [maintenant, setMaintenant] = useState(() => Date.now());
  const [donnees, setDonnees] = useState(() => { cachePour(uid); return photo(); });
  const [base, setBase] = useState({ etat: "chargement", salaries: [], indispos: [], profilAdmin: null });
  const [etatJour, setEtatJour] = useState("chargement");
  const [tour, setTour] = useState(0);   // ↻ de « Aujourd'hui »
  const [choix, setChoix] = useState("");
  const [mois, setMois] = useState(() => jourMq(Date.now()).slice(0, 7));
  const [etatDecompte, setEtatDecompte] = useState("chargement");
  const [exportEnCours, setExportEnCours] = useState(false);
  const [msgExport, setMsgExport] = useState("");
  const [detail, setDetail] = useState(null);   // { sid, jour, types } (types : les 4 boutons d'absence ouverts)
  // Écriture d'absence en cours (batch et relecture) : rien ne se ferme, rien d'autre ne s'enregistre,
  // ni salarié ni mois ne changent, sinon le message serait perdu ou la relecture en retard
  const [envoiAbsence, setEnvoiAbsence] = useState(false);
  const [reglageZone, setReglageZone] = useState({ etat: "chargement", config: null });   // config/pointageZone

  const maj = useCallback(() => { setDonnees(photo()); setMaintenant(Date.now()); }, []);

  // « Aujourd'hui » : fiches, absences, bons du mois et journaux du mois en cours (au 1er passage),
  // puis seulement les derniers jours (envois en retard compris) à chaque ↻
  useEffect(() => {
    let fini = false;
    setEtatJour("chargement");
    (async () => {
      cachePour(uid);
      // Réglage du contrôle de zone lu à part : le panneau sort de « Chargement… » même hors connexion
      lireReglageZone().then((rz) => { if (!fini) setReglageZone(rz); });
      try {
        const [u, i] = await Promise.all([getDocs(collection(db, "users")), getDocs(collection(db, "indispos"))]);
        if (fini) return;
        const users = u.docs.map((d) => ({ id: d.id, ...d.data() }));
        const salaries = listeSalaries(users);
        setBase({ etat: "ok", salaries, indispos: i.docs.map((d) => ({ id: d.id, ...d.data() })), profilAdmin: users.find((x) => x.id === uid) || null });
        setChoix((c) => (salaries.some((s) => s.sid === c && s.valide) ? c : (salaries.find((s) => s.valide)?.sid || "")));
        const auj = jourMq(Date.now());
        const moisCourant = auj.slice(0, 7);
        const p = plageLecture(moisCourant);
        await Promise.all([
          lireBons(moisCourant),
          ...salaries.filter((s) => s.valide).map(async (s) => {
            const deja = cache.journaux.has(s.sid);
            await Promise.all([
              (async () => {
                await couvrir(s.sid, p.du, p.au);
                if (deja) await relire(s.sid, ajouterJours(auj, -4), ajouterJours(auj, 1));
              })(),
              // 1er pointage : « À vérifier (n) » compte les jours sans pointage ni absence, comme le décompte
              cache.premiers.has(s.sid) ? null : lirePremier(s.sid),
              lireAbsences(s.sid),
              // Contrôle de zone : résultats, et suppression de ceux de plus de 2 mois
              lireZones(s.sid),
            ]);
          }),
        ]);
        if (!fini) setEtatJour("ok");
      } catch (e) {
        console.warn("Pointage admin : lecture impossible", e);
        if (!fini) {
          setEtatJour("erreur");
          setBase((b) => (b.etat === "chargement" ? { ...b, etat: "erreur" } : b));
        }
      }
      if (!fini) maj();
    })();
    return () => { fini = true; };
  }, [uid, tour, maj]);

  useEffect(() => { const t = setInterval(() => setMaintenant(Date.now()), 60000); return () => clearInterval(t); }, []);

  const salarie = base.salaries.find((s) => s.sid === choix && s.valide) || null;
  const sidChoisi = salarie ? salarie.sid : "";

  // « Décompte » : 12 semaines lues (moyenne de 44 h), 1er pointage du salarié, bons du mois
  useEffect(() => {
    if (!sidChoisi) return undefined;
    let fini = false;
    setEtatDecompte("chargement");
    const p = plageLecture(mois, true);
    Promise.all([
      couvrir(sidChoisi, p.du, p.au),
      cache.premiers.has(sidChoisi) ? null : lirePremier(sidChoisi),
      cache.moisBons.has(mois) ? null : lireBons(mois),
      cache.absences.has(sidChoisi) ? null : lireAbsences(sidChoisi),
      cache.zones.has(sidChoisi) ? null : lireZones(sidChoisi),
    ])
      .then(() => { if (!fini) { setEtatDecompte("ok"); maj(); } })
      .catch((e) => { console.warn("Pointage admin : décompte illisible", e); if (!fini) setEtatDecompte("erreur"); });
    return () => { fini = true; };
  }, [sidChoisi, mois, maj]);

  const rafraichirDecompte = async () => {
    if (!sidChoisi) return;
    setEtatDecompte("chargement");
    try {
      const p = plageLecture(mois, true);
      await Promise.all([relire(sidChoisi, p.du, p.au), lirePremier(sidChoisi), lireBons(mois), lireAbsences(sidChoisi), lireZones(sidChoisi)]);
      setEtatDecompte("ok");
    } catch (e) {
      console.warn("Pointage admin : décompte illisible", e);
      setEtatDecompte("erreur");
    }
    maj();
  };

  const auj = jourMq(maintenant);
  const moisCourant = auj.slice(0, 7);

  const lignesAujourdhui = useMemo(() => base.salaries.map((s) => {
    if (!s.valide) return { s };
    const d = calculer(s, moisCourant, donnees, maintenant, base.indispos);
    const occupation = occupationDuJour(absencesDe(donnees, s.sid).actives, jourMq(maintenant));
    return d ? { s, d, etat: etatDuJour(d.analyse, maintenant, occupation) } : { s };
  }), [base, donnees, maintenant, moisCourant]);

  const decompte = useMemo(
    () => (salarie ? calculer(salarie, mois, donnees, maintenant, base.indispos) : null),
    [salarie, mois, donnees, maintenant, base.indispos],
  );

  const vue = useMemo(() => {
    if (!detail) return null;
    const s = base.salaries.find((x) => x.sid === detail.sid);
    const c = donnees.journaux.get(detail.sid);
    const d = s ? calculer(s, detail.jour.slice(0, 7), donnees, maintenant, base.indispos) : null;
    if (!d) return null;
    return {
      s, d, docs: c.docs, j: jourDuDecompte(d, detail.jour), lignes: lignesDetail(c.docs, d.analyse, detail.jour, base.salaries),
      zones: zonesParId(zonesDe(donnees, detail.sid)),
    };
  }, [detail, base, donnees, maintenant]);

  // ── Absences : écritures en un seul batch (absence, copie au planning), puis relecture ──
  const relireIndispos = useCallback(async () => {
    const i = await getDocs(collection(db, "indispos"));
    setBase((b) => ({ ...b, indispos: i.docs.map((d) => ({ id: d.id, ...d.data() })) }));
  }, []);
  const colAbsences = (sid) => collection(db, "pointages", sid, "absences");
  const ecrireAbsence = async (s, remplir) => {
    setEnvoiAbsence(true);
    try {
      const b = writeBatch(db);
      remplir(b);
      await b.commit();
      try { await Promise.all([lireAbsences(s.sid), relireIndispos()]); } catch (e) { console.warn("Absences : relecture impossible", e); }
      maj();
    } finally {
      setEnvoiAbsence(false);
    }
  };
  // Bons des mois d'une absence pas encore lus (congés posés à l'avance : avertissement « bons prévus »)
  const lireBonsMois = useCallback(async (liste) => {
    await Promise.all(liste.filter((m) => !cache.moisBons.has(m)).map(lireBons));
    maj();
  }, [maj]);
  const actionsAbsence = {
    // Noter, et Prolonger
    noter: (s, v) => ecrireAbsence(s, (b) => {
      const ref = doc(colAbsences(s.sid));
      b.set(ref, documentAbsence(v, uid, FB));
      if (versPlanning(s, v.champs)) b.set(doc(db, "indispos", idPlanning(ref.id)), documentPlanning(s.prenom, v.champs));
    }),
    // Annuler : l'absence reste, barrée ; la copie au planning est retirée
    annuler: (s, a, motif) => ecrireAbsence(s, (b) => {
      b.set(doc(db, "pointages", s.sid, "absences", idAnnulation(a.id)), documentAnnulationAbsence(a, motif, uid, FB));
      b.delete(doc(db, "indispos", idPlanning(a.id)));
    }),
    // Corriger = annuler + noter avec remplace, dans un seul batch (la règle de l'ajout l'exige)
    corriger: (s, a, v, motif) => ecrireAbsence(s, (b) => {
      b.set(doc(db, "pointages", s.sid, "absences", idAnnulation(a.id)), documentAnnulationAbsence(a, motif, uid, FB));
      b.delete(doc(db, "indispos", idPlanning(a.id)));
      const ref = doc(colAbsences(s.sid));
      b.set(ref, documentAbsence(v, uid, FB, a.id));
      if (versPlanning(s, v.champs)) b.set(doc(db, "indispos", idPlanning(ref.id)), documentPlanning(s.prenom, v.champs));
    }),
  };
  const ctxAbsences = (s, analyse) => {
    const a = absencesDe(donnees, s.sid);
    return {
      s, toutes: a.toutes, actives: a.actives, indispos: base.indispos, salaries: base.salaries, bons: donnees.bons,
      moisBons: donnees.moisBons, lireBons: lireBonsMois, analyse, actions: actionsAbsence, messageErreur: messageErreurAbsence,
      erreurLecture: donnees.erreurAbsences.has(s.sid), envoi: envoiAbsence,
    };
  };

  // ── Écritures de l'admin (cas 3 et 4 des règles), puis relecture des jours touchés ──
  const ecrire = async (s, operation, jours) => {
    await operation();
    const tri = jours.filter(Boolean).sort();
    try {
      await Promise.all([relire(s.sid, ajouterJours(tri[0], -1), ajouterJours(tri[tri.length - 1], 1)), lirePremier(s.sid)]);
    } catch (e) { console.warn("Pointage admin : relecture impossible", e); }
    maj();
  };
  // Un seul début et une seule fin par journée, vérifié juste avant d'écrire sur le journal relu autour
  // des jours touchés : l'écran peut dater (le salarié a pointé depuis), ou la date saisie être hors
  // de la période lue. Refus : son message (rien n'est écrit, l'écran est mis à jour), sinon "".
  const uniciteRelue = async (s, v, corrige, jours) => {
    if (!lieuRequis(v.champs.nature)) return "";
    const tri = jours.filter(Boolean).sort();
    await relire(s.sid, ajouterJours(tri[0], -1), ajouterJours(tri[tri.length - 1], 1));
    const c = cache.journaux.get(s.sid);
    const refus = erreurUniciteAdmin(c ? [...c.docs.values()] : [], v, { corrige, maintenantMs: Date.now() });
    if (refus) maj();
    return refus;
  };
  const journal = (sid) => collection(db, "pointages", sid, "journal");
  const ajouter = async (s, v) => {
    const refus = await uniciteRelue(s, v, null, [v.champs.jour]);
    if (refus) return refus;
    return ecrire(s, () => setDoc(doc(journal(s.sid)), documentAjout(v, uid, FB)), [v.champs.jour]);
  };
  const annuler = (s, p, motif) => ecrire(s,
    () => setDoc(doc(db, "pointages", s.sid, "journal", idAnnulation(p.id)), documentAnnulation(p, motif, uid, FB)),
    [p.jour, p.jourRetenu]);
  // Corriger = annuler + ajouter avec remplace, dans un seul batch (la règle de l'ajout l'exige).
  // Sans motif saisi, l'annulation porte « Corrigé par l'administrateur » ; avec un motif de moins de
  // 5 caractères (refusé par le cas 4), « Corrigé par l'administrateur : <motif> ».
  const corriger = async (s, p, v) => {
    const jours = [p.jour, p.jourRetenu, v.champs.jour];
    const refus = await uniciteRelue(s, v, p, jours);
    if (refus) return refus;
    return ecrire(s, () => {
      const b = writeBatch(db);
      const { annulation, ajout } = documentsCorrection(p, v, uid, FB);
      b.set(doc(db, "pointages", s.sid, "journal", idAnnulation(p.id)), annulation);
      b.set(doc(journal(s.sid)), ajout);
      return b.commit();
    }, jours);
  };

  // Jamais de CSV sans les absences : si celles d'un salarié sont illisibles, l'export est annulé
  const exporter = async (tous) => {
    setMsgExport("");
    if (!tous) {
      if (!decompte || !salarie) return;
      if (donnees.erreurAbsences.has(salarie.sid)) { setMsgExport(messageAbsencesIllisibles([salarie])); return; }
      telecharger(nomFichierCsv(mois, salarie.sid), csvMois([{ prenom: salarie.prenom, decompte }]));
      return;
    }
    setExportEnCours(true);
    try {
      const p = plageLecture(mois, true);
      const valides = base.salaries.filter((s) => s.valide);
      await Promise.all([
        cache.moisBons.has(mois) ? null : lireBons(mois),
        ...valides.map(async (s) => { await couvrir(s.sid, p.du, p.au); if (!cache.premiers.has(s.sid)) await lirePremier(s.sid); }),
        // Absences pas encore lues, ou dont la dernière lecture a échoué : relues
        ...valides.filter((s) => !cache.absences.has(s.sid) || cache.erreurAbsences.has(s.sid)).map((s) => lireAbsences(s.sid)),
      ]);
      const src = photo();
      const illisibles = valides.filter((s) => src.erreurAbsences.has(s.sid));
      if (illisibles.length) setMsgExport(messageAbsencesIllisibles(illisibles));
      else {
        const now = Date.now();
        telecharger(nomFichierCsv(mois), csvMois(valides.map((s) => ({ prenom: s.prenom, decompte: calculer(s, mois, src, now, base.indispos) }))));
      }
    } catch (e) {
      console.warn("Pointage admin : export impossible", e);
      setMsgExport("Export impossible : lecture refusée ou pas de réseau. Réessaie.");
    }
    setExportEnCours(false);
    maj();
  };

  // Contrôle de zone : réglage écrit en entier (config/pointageZone), puis gardé tel qu'écrit
  const enregistrerReglageZone = async (v) => {
    await setDoc(doc(db, "config", "pointageZone"), documentConfig(v, uid, FB));
    setReglageZone({ etat: "ok", config: { actif: v.actif === true, zones: zonesPropres(v.zones) } });
  };
  // Date de remise de la note d'information d'un technicien (users/{uid}.noteZoneLe), ou effacée
  const enregistrerNoteZone = async (s, jour) => {
    await updateDoc(doc(db, "users", s.uid), { noteZoneLe: jour || deleteField() });
    setBase((b) => ({ ...b, salaries: b.salaries.map((x) => (x.uid === s.uid ? { ...x, noteZoneLe: jour || null } : x)) }));
  };
  // Un résultat de zone supprimé par l'admin (rectification, effacement demandé)
  const supprimerResultatZone = async (sid, id) => {
    const b = writeBatch(db);
    b.delete(doc(db, "pointages", sid, "zones", id));
    await b.commit();
    cache.zones.set(sid, (cache.zones.get(sid) || []).filter((d) => d.id !== id));
    maj();
  };

  const voirDecompte = (sid) => {
    if (envoiAbsence) return;
    setChoix(sid);
    setMois(moisCourant);
    const el = document.getElementById("pa-decompte");
    if (el && el.scrollIntoView) el.scrollIntoView({ behavior: "smooth", block: "start" });
  };

  const valides = base.salaries.filter((s) => s.valide);

  return (
    <div className="pa">
      <style>{CSS + CSS_ABSENCES + CSS_ZONE}</style>

      {base.profilAdmin?.salarie && (
        <div style={{ maxWidth: 520 }}><PointageCarte user={user} profil={base.profilAdmin} /></div>
      )}

      {/* ── 1. Aujourd'hui ── */}
      <div className="pa-panel">
        <div className="pa-tete">
          <p className="pa-titre">Aujourd'hui</p>
          <p className="pa-sous">{libelleJourLong(auj)}</p>
          <div className="pa-droite">
            {etatJour === "chargement" && <span className="pa-gris pa-petit">Chargement…</span>}
            <button type="button" className="pa-btn" title="Actualiser" disabled={envoiAbsence} onClick={() => setTour((t) => t + 1)}>↻</button>
          </div>
        </div>
        {etatJour === "erreur" && <div className="pa-corps pa-rouge">Lecture impossible : vérifie le réseau, puis ↻.</div>}
        {base.etat === "ok" && base.salaries.length === 0 && (
          <div className="pa-corps pa-gris">Aucun salarié : ajoute un champ salarie (s01, s02…) aux fiches users de ceux qui pointent.</div>
        )}
        {base.salaries.length > 0 && (
          <div className="pa-ligne pa-auj pa-ent">
            <span className="a-nom">Salarié</span><span className="a-etat">État</span><span className="a-lieu">Lieu du début</span>
            <span className="a-h">Heures</span><span className="a-ver">À vérifier (mois)</span>
          </div>
        )}
        {lignesAujourdhui.map(({ s, d, etat }) => {
          if (!s.valide) {
            return (
              <div key={`${s.uid}-${s.sid}`} className="pa-ligne pa-auj">
                <span className="a-nom">{s.prenom}</span>
                <span className="a-etat pa-rouge">Fiche salarié incomplète : identifiant salarie invalide.</span>
              </div>
            );
          }
          if (!etat) {
            return (
              <div key={s.sid} className="pa-ligne pa-auj">
                <span className="a-nom">{s.prenom}</span><span className="a-etat pa-gris">{etatJour === "erreur" ? "Pas lu" : "Chargement…"}</span>
              </div>
            );
          }
          const n = d.aVerifier.length;
          const absent = etat.etat === "absent";
          return (
            <div key={s.sid} className="pa-ligne pa-auj pa-clic" {...cliquable(() => setDetail({ sid: s.sid, jour: etat.jour }))}>
              <span className="a-nom">{s.prenom}</span>
              <span className="a-etat" style={{ color: COULEUR_ETAT[etat.etat] }}>{etat.texte}</span>
              <span className="a-lieu">{absent ? "" : <><Lieu d={etat} />{etat.absenceNotee && <> <Badge code="absence" texte="absence notée" /></>}</>}</span>
              <span className="a-h">{absent ? "—" : fmtDuree(etat.minutes)}</span>
              <span className="a-ver">
                {n > 0
                  ? <button type="button" className="pa-btn rouge" onClick={(e) => { e.stopPropagation(); voirDecompte(s.sid); }}>À vérifier ({n})</button>
                  : <span className="pa-gris">—</span>}
              </span>
            </div>
          );
        })}
      </div>

      {/* ── 2. Décompte ── */}
      <div className="pa-panel" id="pa-decompte">
        <div className="pa-tete">
          <p className="pa-titre">Décompte</p>
          <select className="pa-select" value={choix} onChange={(e) => setChoix(e.target.value)} aria-label="Salarié" disabled={envoiAbsence}>
            {valides.length === 0 && <option value="">Aucun salarié</option>}
            {valides.map((s) => <option key={s.sid} value={s.sid}>{s.prenom}{s.nom ? ` ${s.nom}` : ""} ({s.sid})</option>)}
          </select>
          <span style={{ display: "flex", alignItems: "center", gap: 4 }}>
            <button type="button" className="pa-btn" disabled={envoiAbsence} onClick={() => setMois((m) => ajouterMois(m, -1))} aria-label="Mois précédent">◀</button>
            <b style={{ minWidth: 120, textAlign: "center" }}>{libelleMois(mois)}</b>
            <button type="button" className="pa-btn" disabled={mois >= moisCourant || envoiAbsence} onClick={() => setMois((m) => ajouterMois(m, 1))} aria-label="Mois suivant">▶</button>
          </span>
          <button type="button" className="pa-btn" title="Relire le mois" onClick={rafraichirDecompte} disabled={!sidChoisi || envoiAbsence}>↻</button>
          <div className="pa-droite">
            <button type="button" className="pa-btn vert" disabled={!decompte || etatDecompte !== "ok"} onClick={() => exporter(false)}>Exporter le mois (CSV)</button>
            <button type="button" className="pa-btn" disabled={exportEnCours || valides.length === 0} onClick={() => exporter(true)}>{exportEnCours ? "Export…" : "Tous les salariés (CSV)"}</button>
          </div>
        </div>
        {msgExport && <div className="pa-corps pa-rouge">{msgExport}</div>}
        {etatDecompte === "erreur" && <div className="pa-corps pa-rouge">Lecture du mois impossible : vérifie le réseau, puis ↻.</div>}
        {salarie && decompte && (
          <Decompte s={salarie} d={decompte} chargement={etatDecompte === "chargement"} auj={auj} ctx={ctxAbsences(salarie, decompte.analyse)}
            onJour={(jour, types = false) => setDetail({ sid: salarie.sid, jour, types })} />
        )}
      </div>

      {/* ── 3. Contrôle de zone ── */}
      <ControleZone reglage={reglageZone} onEnregistrer={enregistrerReglageZone} messageErreur={messageErreurZone}
        techniciens={base.salaries.filter((s) => s.valide && s.role === "technicien")} resultatsDe={(sid) => zonesDe(donnees, sid)}
        auj={auj} onNote={enregistrerNoteZone} onSupprimerResultat={supprimerResultatZone} />

      {vue && (
        <DetailJour vue={vue} jour={detail.jour} typesOuverts={!!detail.types} ctx={ctxAbsences(vue.s, vue.d.analyse)} onFermer={() => setDetail(null)}
          onAjouter={(v) => ajouter(vue.s, v)} onAnnuler={(p, motif) => annuler(vue.s, p, motif)} onCorriger={(p, v) => corriger(vue.s, p, v)} />
      )}
    </div>
  );
}

// ── Décompte du mois : résumé, « À vérifier », grille par semaine ────────────

function Decompte({ s, d, chargement, onJour, ctx, auj }) {
  const absences = libelleTotaux(d.absencesMois);
  return (
    <>
      <div className="pa-corps">
        <div>
          Total du mois : <b>{fmtDuree(d.minutesMois)}</b> · {joursTravailles(d.joursTravailles)}
          {absences && <> · Absences : {absences} (jours ouvrés)</>} · Contrat : {d.heuresHebdo} h par semaine
          {s.mineur && <> · <b>mineur</b> (seuils plus stricts)</>}
          {chargement && <span className="pa-gris pa-petit"> · chargement…</span>}
        </div>
        <div className="pa-gris pa-petit">
          Heures au-delà du contrat, alertes et colonne « bons » : indicatif. Le cabinet de paie décide. Une semaine à cheval sur deux mois compte dans le mois de son dimanche.
          {" "}Les absences ne sont pas du temps de travail. Exception : depuis Cass. soc. 10/09/2025, les congés payés comptent pour le seuil des heures sup ; le cabinet l'applique à partir des congés de la semaine (« Au-delà » ne les compte pas).
          {" "}Moyenne sur 12 semaines : les semaines d'absence n'y comptent pas.
        </div>
      </div>

      <div style={{ borderTop: "0.5px solid #e8e5e0" }}>
        <div className="pa-tete" style={{ borderBottom: d.aVerifier.length ? undefined : "none" }}>
          <p className="pa-titre" style={{ color: d.aVerifier.length ? "#c0392b" : "#0e6b50" }}>À vérifier ({d.aVerifier.length})</p>
          {d.aVerifier.length === 0 && <p className="pa-sous">Rien à vérifier pour ce mois.</p>}
        </div>
        {d.aVerifier.map((a, i) => (
          <button type="button" key={`${a.jour}-${a.code}-${i}`} className="pa-ver" onClick={() => onJour(a.jour, a.code === "manque")}>
            <span className="pa-point" style={{ background: POINT[a.code] }} />
            <span style={{ minWidth: 72, fontWeight: 600 }}>{libelleJour(a.jour)}</span>
            <span style={{ flex: 1 }}>{a.texte}</span>
            <span className="pa-gris">›</span>
          </button>
        ))}
      </div>

      <BlocAbsences ctx={ctx} d={d} auj={auj} />

      {d.semaines.map((sem) => <Semaine key={sem.lundi} sem={sem} onJour={onJour} />)}
    </>
  );
}

function Semaine({ sem, onJour }) {
  const entiere = sem.jours.some((j) => !j.dansMois);
  return (
    <div style={{ borderTop: "0.5px solid #e0ddd8" }}>
      <div className="pa-tete" style={{ background: "#fcfbf9" }}>
        <b>Semaine du {libelleJour(sem.lundi)} au {libelleJour(sem.dimanche)}</b>
      </div>
      <div className="pa-ligne pa-jour pa-ent">
        <span className="j-date">Jour</span><span className="j-h">Heures</span><span className="j-plage">Début–fin</span>
        <span className="j-pauses">Pauses</span><span className="j-lieu">Lieu début / fin</span><span className="j-badges">Badges</span>
        <span className="j-bons">Bons (indicatif)</span>
      </div>
      {sem.jours.map((j) => <LigneJour key={j.jour} j={j} onJour={onJour} />)}
      <div className="pa-pied">
        <span>Total{entiere ? " (semaine entière)" : ""} : <b>{fmtDuree(sem.minutes)}</b></span>
        <span>
          Au-delà de {sem.contratMinutes / 60} h : <b>{fmtDuree(sem.auDela)}</b>{" "}
          <span className="pa-gris">({sem.compteDansMois ? "indicatif" : `indicatif, compté en ${libelleMois(sem.compteEn)}`})</span>
        </span>
        {sem.moyenne12 != null && (
          <span className="pa-gris">Moyenne sur 12 semaines : {fmtDuree(sem.moyenne12)}{sem.moyenneSemaines < 12 ? " (absences mises à part)" : ""}</span>
        )}
        {sem.absences.total > 0 && <span className="pa-gris">Absences : {libelleTotaux(sem.absences)}</span>}
        {sem.supConges && (
          <span className="pa-orange" style={{ fontSize: 12 }}>Congés payés cette semaine : heures sup possibles (Cass. soc. 10/09/2025), le cabinet calcule</span>
        )}
        {sem.alertes.map((a) => <span key={a} className="pa-rouge" style={{ fontSize: 12, fontWeight: 600 }}>{a}</span>)}
      </div>
    </div>
  );
}

function LigneJour({ j, onJour }) {
  // Absence RH : un badge par type ; sinon, la note grise du planning (« Congé (planning) »)
  const notes = [j.ferie, j.absencesRh.length ? "" : j.absence].filter(Boolean).join(" · ");
  const alertes = [
    ...j.anomalies.filter((a) => a.type !== "doublon").map((a) => `${nomPointage(a.pointage)} : ${ANOMALIES[a.type]}`),
    ...j.alertes,
  ];
  const cls = `pa-ligne pa-jour pa-clic${j.dansMois ? "" : " hors"}${j.dimanche || j.ferie ? " dim" : ""}${j.couvert === "journee" ? " abs" : ""}`;
  return (
    <div className={cls} {...cliquable(() => onJour(j.jour))}>
      <span className="j-date">
        {libelleJour(j.jour)}
        {j.absencesRh.length > 0 && (
          <span style={{ display: "block", fontWeight: 400 }}>
            {j.absencesRh.map((e) => <BadgeAbsence key={e.a.id} nature={e.a.nature} partie={libellePartie(e)} />)}
          </span>
        )}
        {notes && <span className="pa-gris pa-petit" style={{ display: "block", fontWeight: 400 }}>{notes}</span>}
      </span>
      <span className="j-h">{j.minutes > 0 || j.enCours ? fmtDuree(j.minutes) : <span className="pa-gris">—</span>}</span>
      <span className="j-plage">{libellePlages(j.segments)}</span>
      <span className="j-pauses">{j.pauses.length ? `Pause ${j.pauses.map((p) => `${heureMq(p.debutMs)}–${heureMq(p.finMs)}`).join(", ")}` : ""}</span>
      <span className="j-lieu">
        {(j.lieu || j.sansLieu) ? <Lieu d={j} /> : ""}
        {j.lieuFin && <span style={{ display: "block" }}>Fin : <LieuFin d={j} /></span>}
      </span>
      <span className="j-badges">{j.badges.length ? j.badges.map((b) => <Badge key={b} code={b} />) : ""}</span>
      <span className="j-bons">{libelleBons(j.bons)}</span>
      <span className="j-al">{alertes.length ? alertes.map((a) => <span key={a} className="pa-rouge" style={{ marginRight: 10 }}>{a}</span>) : ""}</span>
    </div>
  );
}

// ── Détail du jour et corrections ────────────────────────────────────────────

const SAISIE_VIDE = { nature: "", date: "", heure: "", motif: "", lieu: "", motifDerogation: "", motifDerogationTexte: "" };

// Lieu obligatoire pour un début ou une fin de journée (plus d'option « Pas de lieu ») ; en passant à
// une pause ou une fin de pause, le lieu est vidé
const SANS_LIEU = { lieu: "", motifDerogation: "", motifDerogationTexte: "" };
function FormPointage({ valeur, onChange }) {
  const maj = (k, v) => onChange({ ...valeur, [k]: v });
  return (
    <>
      <label className="pa-etiq" htmlFor="pa-nature">Nature</label>
      <select id="pa-nature" className="pa-champ" value={valeur.nature}
        onChange={(e) => onChange({ ...valeur, nature: e.target.value, ...(lieuRequis(e.target.value) ? {} : SANS_LIEU) })}>
        <option value="">— Choisir —</option>
        {ORDRE_NATURES.map((n) => <option key={n} value={n}>{NATURES[n].label}</option>)}
      </select>
      <div className="pa-g2">
        <div>
          <label className="pa-etiq" htmlFor="pa-date">Date</label>
          <input id="pa-date" type="date" className="pa-champ" value={valeur.date} onChange={(e) => maj("date", e.target.value)} />
        </div>
        <div>
          <label className="pa-etiq" htmlFor="pa-heure">Heure (Martinique)</label>
          <input id="pa-heure" type="time" className="pa-champ" value={valeur.heure} onChange={(e) => maj("heure", e.target.value)} />
        </div>
      </div>
      {lieuRequis(valeur.nature) && (
        <>
          <label className="pa-etiq" htmlFor="pa-lieu">Lieu (obligatoire)</label>
          <select id="pa-lieu" className="pa-champ" value={valeur.lieu}
            onChange={(e) => onChange({ ...valeur, lieu: e.target.value, motifDerogation: "", motifDerogationTexte: "" })}>
            <option value="">— Choisir le lieu —</option>
            {LIEUX.map((l) => <option key={l.code} value={l.code}>{l.label}</option>)}
          </select>
          {valeur.lieu === "derogation" && (
            <>
              <label className="pa-etiq" htmlFor="pa-motif-derog">Motif de la dérogation (obligatoire)</label>
              <select id="pa-motif-derog" className="pa-champ" value={valeur.motifDerogation}
                onChange={(e) => onChange({ ...valeur, motifDerogation: e.target.value, motifDerogationTexte: "" })}>
                <option value="">— Choisir —</option>
                {MOTIFS_DEROGATION.map((m) => <option key={m.code} value={m.code}>{labelMotif(m, valeur.nature)}</option>)}
              </select>
              {valeur.motifDerogation === "autre" && (
                <input type="text" className="pa-champ" style={{ marginTop: 6 }} maxLength={TEXTE_MAX * 2} value={valeur.motifDerogationTexte}
                  placeholder="Précise (3 à 200 caractères)" onChange={(e) => maj("motifDerogationTexte", e.target.value)} />
              )}
            </>
          )}
        </>
      )}
      <label className="pa-etiq" htmlFor="pa-motif">Motif (facultatif)</label>
      <input id="pa-motif" type="text" className="pa-champ" maxLength={MOTIF_MAX} value={valeur.motif}
        placeholder="Facultatif. Ex. : feuille papier signée, oubli signalé par téléphone…" onChange={(e) => maj("motif", e.target.value)} />
    </>
  );
}

function DetailJour({ vue, jour, typesOuverts, ctx, onFermer, onAjouter, onAnnuler, onCorriger }) {
  const { s, docs, j, lignes, zones } = vue;   // docs : journal du salarié ; zones : id du pointage → résultat de zone
  const [mode, setMode] = useState(null);   // { type: 'ajout' | 'corriger' | 'annuler', p }
  // Absences : null, { type: 'types' } (les 4 boutons) ou { type: 'form', ouvert } (un formulaire)
  const [absence, setAbsence] = useState(() => (typesOuverts ? { type: "types" } : null));
  const [saisie, setSaisie] = useState(SAISIE_VIDE);
  const [motifAnnul, setMotifAnnul] = useState("");
  const [erreur, setErreur] = useState("");
  const [info, setInfo] = useState("");
  const [envoi, setEnvoi] = useState(false);
  const [lent, setLent] = useState(false);

  useEffect(() => { setMode(null); setErreur(""); setInfo(""); }, [jour, s.sid]);
  useEffect(() => { setAbsence(typesOuverts ? { type: "types" } : null); }, [jour, s.sid, typesOuverts]);
  useEffect(() => {
    if (!envoi) { setLent(false); return undefined; }
    const t = setTimeout(() => setLent(true), 15000);
    return () => clearTimeout(t);
  }, [envoi]);

  const ouvrir = (type, p = null) => {
    setErreur("");
    setInfo("");
    setMotifAnnul("");
    setAbsence(null);
    if (type === "ajout") setSaisie({ ...SAISIE_VIDE, date: jour });
    if (type === "corriger") {
      setSaisie({
        ...SAISIE_VIDE, nature: natureParDefaut(p), date: jourMq(p.ms), heure: heureChamp(p.ms),
        lieu: p.lieu || "", motifDerogation: p.motifDerogation || "", motifDerogationTexte: p.motifDerogationTexte || "",
      });
    }
    setMode({ type, p });
  };

  // op renvoie un message si l'écriture est refusée avant d'écrire (journal relu : 2e début ou 2e fin)
  const executer = async (op, ok) => {
    setEnvoi(true);
    setErreur("");
    try {
      const refus = await op();
      if (refus) setErreur(refus);
      else {
        setMode(null);
        setInfo(ok);
      }
    } catch (e) {
      console.warn("Pointage admin : écriture refusée", e);
      setErreur(messageErreur(e));
    }
    setEnvoi(false);
  };

  const enregistrer = () => {
    const maintenantMs = Date.now();
    const v = validerAjoutAdmin(saisie, maintenantMs);
    if (!v.ok) { setErreur(v.erreur); return; }
    // Un seul début et une seule fin par journée ; « Corriger » remplace l'original. Vérifié ici sur
    // l'écran (réponse immédiate), puis de nouveau sur le journal relu juste avant d'écrire (onAjouter,
    // onCorriger)
    const doublon = erreurUniciteAdmin(docs, v, { corrige: mode.type === "corriger" ? mode.p : null, maintenantMs });
    if (doublon) { setErreur(doublon); return; }
    const nouveau = `${NATURES[v.champs.nature].label} ${heureMq(v.ms)}${v.champs.jour !== jour ? ` (${libelleJour(v.champs.jour)})` : ""}`;
    if (mode.type === "corriger") executer(() => onCorriger(mode.p, v), `Correction enregistrée : ${nomPointage(mode.p)} → ${nouveau}.`);
    else executer(() => onAjouter(v), `Ajout enregistré : ${nouveau}.`);
  };
  const confirmerAnnulation = () => {
    if (!motifAdminOk(motifAnnul)) { setErreur(`Motif obligatoire : ${MOTIF_ADMIN_MIN} à ${MOTIF_MAX} caractères.`); return; }
    executer(() => onAnnuler(mode.p, motifAnnul), `Annulation enregistrée : ${nomPointage(mode.p)}. Le pointage reste visible, barré.`);
  };

  const boutons = (texte) => (
    <>
      {erreur && <p className="pa-erreur">{erreur}</p>}
      {lent && <p className="pa-erreur">Pas encore de réponse du serveur : vérifie le réseau et garde la page ouverte.</p>}
      <div style={{ display: "flex", gap: 8, marginTop: 10 }}>
        <button type="button" className="pa-btn" style={{ flex: 1 }} onClick={() => { setMode(null); setErreur(""); }} disabled={envoi}>Fermer</button>
        <button type="button" className="pa-btn vert" style={{ flex: 1 }} disabled={envoi}
          onClick={mode.type === "annuler" ? confirmerAnnulation : enregistrer}>{envoi ? "Enregistrement…" : texte}</button>
      </div>
    </>
  );

  const formulaire = (titre, note, texte) => (
    <div className="pa-form">
      <b>{titre}</b>
      {note && <div className="pa-gris pa-petit">{note}</div>}
      <FormPointage valeur={saisie} onChange={(v) => { setSaisie(v); setErreur(""); }} />
      {boutons(texte)}
    </div>
  );

  const anomalies = j ? j.anomalies.map((a) => `${nomPointage(a.pointage)} : ${ANOMALIES[a.type]}`) : [];
  // Un seul formulaire à la fois : pendant un formulaire d'absence, les boutons du pointage sont masqués
  const formAbsence = !!absence && absence.type === "form";
  const pointe = lignes.some((l) => !l.annule);
  const couvert = ctx.actives.some((a) => a.du <= jour && a.au >= jour);
  // Jour avec des pointages, ou samedi, dimanche, férié : simple bouton (sinon les 4 boutons sont déjà ouverts)
  const boutonAbsence = !mode && !absence && !couvert && (pointe || !jourOuvre(jour));

  return (
    <div className="pa-voile" onClick={(e) => { if (e.target === e.currentTarget && !envoi && !ctx.envoi) onFermer(); }} role="presentation">
      <div className="pa-fiche" role="dialog" aria-label={`Détail du ${libelleJourLong(jour)}`}>
        <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 8 }}>
          <b style={{ fontSize: 15 }}>Détail du {libelleJourLong(jour)} · {s.prenom}</b>
          <button type="button" className="pa-btn" style={{ marginLeft: "auto" }} onClick={onFermer} disabled={envoi || ctx.envoi}>Fermer ✕</button>
        </div>

        {j && (
          <div style={{ marginBottom: 10 }}>
            <div>
              Total : <b>{fmtDuree(j.minutes)}</b>
              {j.segments.length > 0 && <> · {libellePlages(j.segments)}</>}
              {j.pauses.length > 0 && <> · pause {j.pauses.map((p) => `${heureMq(p.debutMs)}–${heureMq(p.finMs)}`).join(", ")}</>}
            </div>
            {(j.lieu || j.sansLieu) && <div>Lieu du début : <Lieu d={j} />{j.premiere && <BadgeZone z={zones.get(j.premiere.id)} />}</div>}
            {j.lieuFin && <div>Lieu de fin : <LieuFin d={j} /><BadgeZone z={zones.get(j.fin.id)} /></div>}
            {((j.absence && !j.absenceRh) || j.ferie) && (
              <div className="pa-gris">{[j.ferie, j.absence && !j.absenceRh && `Absence : ${j.absence}`].filter(Boolean).join(" · ")}</div>
            )}
            {j.bons && <div className="pa-gris">Bons (indicatif, heures du téléphone) : {libelleBons(j.bons)}</div>}
            {anomalies.map((a) => <div key={a} className="pa-rouge" style={{ fontSize: 12 }}>{a}</div>)}
            {j.alertes.length > 0 && <div>{j.alertes.map((a) => <Badge key={a} code="alerte" texte={a} />)}</div>}
          </div>
        )}

        {info && <p className="pa-ok">{info}</p>}

        <AbsencesDuJour ctx={ctx} jour={jour} pointe={pointe} etat={absence} setEtat={setAbsence} masquer={!!mode} onInfo={setInfo} />

        {lignes.length === 0 && <p className="pa-gris" style={{ margin: "0 0 8px" }}>Aucun pointage ce jour-là.</p>}
        {lignes.map((l) => (
          <div key={l.id} className={`pa-pt${l.annule ? " annule" : ""}`}>
            <div>
              <b style={l.annule ? { textDecoration: "line-through", color: "#888" } : null}>{l.nature} · {l.retenue}</b>{" "}
              {l.annule ? <Badge code="annule" /> : l.badge && <Badge code={l.badge} />}
              {l.derogation && !l.annule && <Badge code="derogation" />}
            </div>
            <div className="pa-gris">{l.serveurLibelle} : {l.serveur} · Téléphone : {l.telephone}</div>
            <div className="pa-gris">Source : {l.source} · Auteur : {l.auteur}</div>
            {l.lieu && <div>Lieu : <span className={l.derogation ? "pa-orange" : l.lieu === "sans lieu" ? "pa-rouge" : ""}>{l.lieu}</span><BadgeZone z={zones.get(l.id)} /></div>}
            {l.motif && <div>Motif : « {l.motif} »</div>}
            {l.remplace && <div className="pa-gris">Remplace : {l.remplace}</div>}
            {l.annulation && (
              <div className="pa-rouge" style={{ fontSize: 12 }}>
                Annulé par {l.annulation.auteur} ({l.annulation.le}){l.annulation.motif ? ` : « ${l.annulation.motif} »` : ""}
              </div>
            )}
            {l.annulable && !mode && !formAbsence && (
              <div style={{ display: "flex", gap: 6, marginTop: 6 }}>
                <button type="button" className="pa-btn" onClick={() => ouvrir("corriger", l.p)}>Corriger l'heure</button>
                <button type="button" className="pa-btn rouge" onClick={() => ouvrir("annuler", l.p)}>Annuler</button>
              </div>
            )}
            {mode && mode.p && mode.p.id === l.id && mode.type === "annuler" && (
              <div className="pa-form">
                <b>Annuler le pointage « {nomPointage(l.p)} »</b>
                <div className="pa-gris pa-petit">Le pointage reste en base, barré, avec ce motif (le salarié le voit).</div>
                <label className="pa-etiq" htmlFor="pa-motif-annul">Motif (obligatoire, {MOTIF_ADMIN_MIN} caractères au moins)</label>
                <input id="pa-motif-annul" type="text" className="pa-champ" maxLength={MOTIF_MAX * 2} value={motifAnnul}
                  onChange={(e) => { setMotifAnnul(e.target.value); setErreur(""); }} placeholder="Ex. : doublon, pointé par erreur… et tes initiales" />
                {boutons("Confirmer l'annulation")}
              </div>
            )}
            {mode && mode.p && mode.p.id === l.id && mode.type === "corriger" &&
              formulaire(`Corriger le pointage « ${nomPointage(l.p)} »`, "L'original est annulé et le nouveau pointage ajouté en une seule écriture. L'original reste visible, barré, avec le motif saisi ou, sans motif, « Corrigé par l'administrateur » (un motif de moins de 5 caractères est ajouté à la suite).", "Enregistrer la correction")}
          </div>
        ))}

        {!mode && !formAbsence && (
          <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
            <button type="button" className="pa-btn vert" onClick={() => ouvrir("ajout")}>+ Ajouter un pointage</button>
            {boutonAbsence && (
              <button type="button" className="pa-btn" onClick={() => { setInfo(""); setAbsence({ type: "types" }); }}>Noter une absence</button>
            )}
          </div>
        )}
        {mode && mode.type === "ajout" && formulaire("Ajouter un pointage", "Marqué « ajouté par l'admin », visible par le salarié.", "Ajouter")}
        <p className="pa-gris pa-petit" style={{ marginTop: 10 }}>
          Rien n'est jamais modifié ni supprimé : une correction annule l'original (barré) et ajoute le bon pointage.
        </p>
      </div>
    </div>
  );
}
