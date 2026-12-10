// Décompte du temps de travail pour l'écran admin « Pointage » (PR 2) : fonctions pures, sans
// accès à Firestore, testées dans decompte.test.js. Les minutes restent exactes : l'arrondi ne se
// fait qu'à l'affichage et dans l'export. Les heures au-delà du contrat et les alertes sont
// indicatives : le cabinet de paie applique sa convention.
import {
  MINUTE, HEURE, JOUR, enMs, jourMq, heureMq, instantMq, debutJourMs, ajouterJours, ajouterMois, jourSemaine, lundiDe,
  libelleJour, libelleJourLong, libelleMois, fmtDuree,
} from "./tempsMq";
import {
  NATURES, LIEUX, MOTIFS_DEROGATION, analyser, etatPointage, libelleLieu, libelleNature, natureDe, labelMotif, lieuRequis,
  segmentsJour, totalMinutes, alerteSemaine, validerLieu, longueur, ferie, pointagesJournee, journeeEnCours,
  MOTIF_MAX, motifFacultatif, dejaDansJournee,
} from "./calcul";
import {
  estCopiePlanning, jourOuvre, jourValide, occupationDuJour, libelleDuJour, fractionDuJour, totauxAbsences, joursOuvresAbsence,
  etatAbsent, nombreCsv, libelleTotaux, libelleJoursOuvres, NATURES_ABSENCE,
} from "./absences";
import { aVerifierZones } from "./zone";

export const SALARIE_OK = /^[A-Za-z0-9_-]{1,40}$/;
export const CONTRAT_DEFAUT_H = 35;
export const MOYENNE_MAX_H = 44;   // 44 h de moyenne sur 12 semaines consécutives (L3121-22)
const deux = (n) => String(n).padStart(2, "0");
const maj1 = (s) => s.charAt(0).toUpperCase() + s.slice(1);
const pluriel = (n, mot) => `${n} ${mot}${n > 1 ? "s" : ""}`;
export const joursTravailles = (n) => `${n} jour${n > 1 ? "s" : ""} travaillé${n > 1 ? "s" : ""}`;
export const normNom = (s) => (s || "").normalize("NFD").replace(/[̀-ͯ]/g, "").trim().toLowerCase();
// Prénom comparé au planning (techNom, indispos) : premier mot, comme la carte du salarié
const prenomPlanning = (prenom) => normNom(String(prenom || "").split(" ")[0]);

// ── Salariés ─────────────────────────────────────────────────────────────────

// Fiches users qui portent un champ salarie, triées par prénom. valide : identifiant utilisable
// dans un chemin Firestore (sinon la fiche est signalée « incomplète »). dateSortie (facultatif,
// AAAA-MM-JJ, posé par l'admin dans la console) : dernier jour du contrat ; après, aucun jour
// « sans pointage » n'est signalé.
export function listeSalaries(users) {
  return users
    .filter((u) => u && u.salarie != null && u.salarie !== "")
    .map((u) => ({
      uid: u.id,
      sid: String(u.salarie),
      prenom: String(u.prenom || "").trim() || String(u.salarie),
      nom: String(u.nom || ""),
      heuresHebdo: Number(u.heuresHebdo) > 0 ? Number(u.heuresHebdo) : CONTRAT_DEFAUT_H,
      mineur: u.mineur === true,
      role: String(u.role || ""),
      dateSortie: jourValide(u.dateSortie) ? u.dateSortie : null,
      // Contrôle de zone : date de remise de la note d'information (10/12/2026)
      noteZoneLe: jourValide(u.noteZoneLe) ? u.noteZoneLe : null,
      valide: typeof u.salarie === "string" && SALARIE_OK.test(u.salarie),
    }))
    .sort((a, b) => a.prenom.localeCompare(b.prenom, "fr") || a.sid.localeCompare(b.sid));
}

// Auteur d'une écriture : le prénom si par est l'uid d'un salarié connu, sinon « admin »
export function auteur(par, salaries) {
  const s = (salaries || []).find((x) => x.uid === par);
  return s ? s.prenom : "admin";
}

// ── Plages de jours ──────────────────────────────────────────────────────────

// Mois AAAA-MM : 1er et dernier jour, et semaines entières (du lundi au dimanche) qui le couvrent
export function plageMois(mois) {
  const premier = `${mois}-01`;
  const dernier = ajouterJours(`${ajouterMois(mois, 1)}-01`, -1);
  return { premier, dernier, du: lundiDe(premier), au: ajouterJours(lundiDe(dernier), 6) };
}

// Jours à lire pour un mois : ses semaines entières et un jour de marge de chaque côté (nuit,
// repos depuis la veille, champ jour pris à l'heure du téléphone). Avec l'historique : 11 semaines
// de plus avant, pour la moyenne de 44 h sur 12 semaines.
export const SEMAINES_HISTORIQUE = 11;
export function plageLecture(mois, historique = false) {
  const { du, au } = plageMois(mois);
  return { du: ajouterJours(du, -1 - (historique ? 7 * SEMAINES_HISTORIQUE : 0)), au: ajouterJours(au, 1) };
}

// ── Journée d'un salarié ─────────────────────────────────────────────────────
// Pointages d'une journée et journée en cours : pointagesJournee et journeeEnCours (calcul.js),
// les mêmes que la carte du salarié.

export const lieuValide = (p) => !!p && LIEUX.some((l) => l.code === p.lieu);

// Demi-journée d'un instant, en heure de Martinique : "matin" avant midi, sinon "apresMidi"
export const MIDI = 12 * HEURE;
export const demiJournee = (ms) => (ms - debutJourMs(jourMq(ms)) < MIDI ? "matin" : "apresMidi");

// Ligne « Aujourd'hui » d'un salarié : état en une phrase, lieu du 1er début, heures de la journée.
// occupation : absences d'aujourd'hui (occupationDuJour). Jamais le type d'absence.
//   Pas encore commencé, la demi-journée en cours couverte : état « absent ».
//   Pas encore commencé, l'autre demi-journée seulement couverte : « Pas encore commencé · absent
//   l'après-midi » (il devait venir le matin).
//   absenceNotee : arrivé (début, fin de pause) pendant une demi-journée d'absence, ou encore au
//   travail pendant l'une d'elles. L'état reste normal : rien n'est bloqué.
export function etatDuJour(analyse, maintenantMs, occupation = null) {
  const ep = etatPointage(analyse, maintenantMs);
  const jour = journeeEnCours(analyse, ep, maintenantMs);
  const auj = jourMq(maintenantMs);
  const j = analyse.jours.get(jour) || null;
  const quand = (ms) => (jourMq(ms) === auj ? heureMq(ms) : `${libelleJour(jourMq(ms))} ${heureMq(ms)}`);
  const fin = j ? j.periodes.reduce((m, p) => Math.max(m, p.finMs), 0) : 0;
  let etat = "pas-commence";
  let texte = "Pas encore commencé";
  if (ep.etat === "en-poste") { etat = "en-poste"; texte = `En poste depuis ${quand(analyse.enCours.debutMs)}`; }
  else if (ep.etat === "en-pause") { etat = "en-pause"; texte = `En pause depuis ${quand(ep.depuisMs)}`; }
  else if (fin) {
    etat = "terminee";
    texte = jour === auj ? `Journée terminée à ${heureMq(fin)}` : `Journée du ${libelleJour(jour)} terminée à ${heureMq(fin)}`;
  }
  const occ = occupation && (occupation.matin || occupation.apresMidi) ? occupation : null;
  const couverte = (ms) => !!occ && jourMq(ms) === auj && !!occ[demiJournee(ms)];
  if (etat === "pas-commence" && occ) {
    if (couverte(maintenantMs)) { etat = "absent"; texte = etatAbsent(occ, auj); }
    else { const a = etatAbsent(occ, auj); texte = `${texte} · ${a.charAt(0).toLowerCase()}${a.slice(1)}`; }
  }
  const absenceNotee = !!occ && (
    pointagesJournee(analyse, auj).some((p) => !p.annule && p.type === "entree" && couverte(p.ms))
    || ((ep.etat === "en-poste" || ep.etat === "en-pause") && couverte(maintenantMs)));
  const premiere = j ? j.premiereEntree : null;
  return {
    etat, texte, jour, minutes: j ? j.minutes : 0,
    absenceNotee,
    lieu: premiere ? libelleLieu(premiere) : "",
    derogation: !!premiere && premiere.lieu === "derogation",
    sansLieu: !!premiere && !lieuValide(premiere),
  };
}

// ── Bons et absences (rapprochement indicatif) ───────────────────────────────

// Bons du salarié : techNom = son prénom, ou démarrés par son compte (demarrePar = uid).
// « Equipe » = les techniciens ensemble : ses bons comptent pour chaque technicien (equipe = true).
const EQUIPE = normNom("Equipe");
export function bonsDuSalarie(bons, { prenom, uid, equipe = false }) {
  const n = prenomPlanning(prenom);
  return (bons || []).filter((b) =>
    (!!n && normNom(b.techNom) === n) || (!!uid && b.demarrePar === uid) || (equipe && normNom(b.techNom) === EQUIPE));
}

// Par jour (jour de l'arrivée, sinon date prévue) : nombre de bons, 1re arrivée, dernière clôture.
// Ces heures viennent du téléphone : indicatives.
export function bonsParJour(bons) {
  const m = new Map();
  (bons || []).forEach((b) => {
    const a = enMs(b.heureArrivee);
    const f = enMs(b.heureFin);
    const jour = a != null ? jourMq(a) : b.datePrevue;
    if (!/^\d{4}-\d{2}-\d{2}$/.test(jour || "")) return;
    if (!m.has(jour)) m.set(jour, { nb: 0, arriveeMs: null, clotureMs: null });
    const x = m.get(jour);
    x.nb += 1;
    if (a != null) x.arriveeMs = x.arriveeMs == null ? a : Math.min(x.arriveeMs, a);
    if (f != null) x.clotureMs = x.clotureMs == null ? f : Math.max(x.clotureMs, f);
  });
  return m;
}

// « 7:42 → 15:50 · 2 bons », « 2 bons prévus » (colonne grise, indicative)
export function libelleBons(b) {
  if (!b) return "";
  if (b.arriveeMs == null) return `${pluriel(b.nb, "bon")} prévu${b.nb > 1 ? "s" : ""}`;
  const plage = `${heureMq(b.arriveeMs)} → ${b.clotureMs != null ? heureMq(b.clotureMs) : "pas clôturé"}`;
  return b.nb > 1 ? `${plage} · ${b.nb} bons` : plage;
}

// Indisponibilité du planning pour ce prénom ce jour-là, sinon null. Les copies « rh-<id> » des
// absences RH sont ignorées : l'absence elle-même est lue dans pointages/{sid}/absences.
export function indispoDuJour(indispos, prenom, jour) {
  const n = prenomPlanning(prenom);
  if (!n) return null;
  return (indispos || []).find((x) => !estCopiePlanning(x) && normNom(x.techNom) === n
    && x.dateDebut <= jour && (x.dateFin || x.dateDebut) >= jour) || null;
}

// Absence notée dans indispos pour ce prénom ce jour-là : son motif (« Congé »…), sinon ""
export function absenceDuJour(indispos, prenom, jour) {
  const i = indispoDuJour(indispos, prenom, jour);
  return i ? String(i.motif || "Absent") : "";
}

// Bons d'un technicien pendant une absence (à déplacer dans le planning) : à son prénom (pas
// « Equipe »), pas terminés, qui croisent [du, au]. { nb, jours } : jours triés, sans doublon.
export function bonsPendantAbsence(bons, prenom, champs) {
  const n = prenomPlanning(prenom);
  if (!n) return { nb: 0, jours: [] };
  const liste = (bons || []).filter((b) => normNom(b.techNom) === n && b.statut !== "terminé"
    && typeof b.datePrevue === "string" && b.datePrevue <= champs.au && (b.dateFinPrevue || b.datePrevue) >= champs.du);
  const jours = [...new Set(liste.map((b) => (b.datePrevue < champs.du ? champs.du : b.datePrevue)))].sort();
  return { nb: liste.length, jours };
}

// ── Libellés ─────────────────────────────────────────────────────────────────

export const BADGES = {
  derogation: "dérogation", declare: "heure déclarée", admin: "ajouté par l'admin", retard: "envoyé en retard", annule: "annulé",
  nuit: "nuit",
};
const ORDRE_BADGES = ["derogation", "declare", "admin", "retard", "annule", "nuit"];

export const ANOMALIES = {
  "non-close": "pas de fin de journée pointée",
  "pause-non-close": "pas de fin de pause ni de fin de journée pointée",
  "sortie-sans-entree": "pas de début pointé",
  "entree-en-double": "déjà en poste, pas compté",
  doublon: "pointage en double, pas compté",
};
export const nomPointage = (p) => `${maj1(libelleNature(p))} ${heureMq(p.ms)}`;

// « 7:00–12:05 · 14:00–en cours » (segments d'une journée, sans les pauses)
export const libellePlages = (segments) =>
  segments.map((s) => `${heureMq(s.debutMs)}–${s.enCours ? "en cours" : heureMq(s.finMs)}`).join(" · ");
const libelleIntervalles = (liste) => liste.map((p) => `${heureMq(p.debutMs)}–${heureMq(p.finMs)}`).join(", ");

// ── Alertes légales de la semaine et de la nuit (§ 4.4, indicatives) ──────────

// Travail de nuit : 21 h – 6 h, marqué (L3122-20) ; pour un mineur, interdit de 22 h à 6 h (16 à
// 18 ans ; avant 16 ans, dès 20 h : l'âge n'est pas dans la fiche)
export const NUIT_DEBUT = 21 * HEURE;
export const NUIT_DEBUT_MINEUR = 22 * HEURE;
export const NUIT_FIN = 6 * HEURE;
export function toucheNuit(periode, debutNuit = NUIT_DEBUT) {
  for (let jour = ajouterJours(jourMq(periode.debutMs), -1); jour <= jourMq(periode.finMs); jour = ajouterJours(jour, 1)) {
    const a = debutJourMs(jour) + debutNuit;
    const b = debutJourMs(ajouterJours(jour, 1)) + NUIT_FIN;
    if (periode.debutMs < b && periode.finMs > a) return true;
  }
  return false;
}
export const ALERTE_NUIT_MINEUR = "Travail de nuit interdit (mineur, 22 h – 6 h)";

// Repos hebdomadaire (L3132-1 et L3132-2) : pas plus de 6 jours travaillés dans la semaine civile,
// et un repos de 35 h d'affilée qui touche la semaine ; pour un mineur, 2 jours de repos d'affilée.
export const REPOS_HEBDO_MS = 35 * HEURE;
export const ALERTES_REPOS = {
  septJours: "7 jours travaillés cette semaine",
  repos35: "Repos hebdomadaire de 35 h non respecté",
  deuxJours: "Pas 2 jours de repos d'affilée (mineur)",
};
// Plus long écart entre deux périodes de travail qui touche [debutMs, finMs[. Avant la 1re période
// lue et après la dernière, le repos est inconnu : compté sans fin (pas d'alerte).
export function plusLongRepos(periodes, debutMs, finMs) {
  let max = 0;
  let fin = -Infinity;
  periodes.slice().sort((a, b) => a.debutMs - b.debutMs).forEach((p) => {
    if (fin < finMs && p.debutMs > debutMs) max = Math.max(max, p.debutMs - fin);
    fin = Math.max(fin, p.finMs);
  });
  return fin < finMs ? Infinity : max;
}
// Jour sans aucune période de travail (une nuit qui passe minuit occupe les deux jours)
const jourDeRepos = (periodes, jour) => {
  const a = debutJourMs(jour);
  const b = debutJourMs(ajouterJours(jour, 1));
  return !periodes.some((p) => p.debutMs < b && p.finMs > a);
};
// Alertes de repos d'une semaine finie (lundi AAAA-MM-JJ). joursTravailles : journées avec des heures.
export function alertesRepos(periodes, lundi, joursTravailles, mineur = false) {
  if (joursTravailles === 0) return [];
  if (mineur) {
    // Paires de jours qui touchent la semaine : du dimanche d'avant au lundi d'après
    const jours = [-1, 0, 1, 2, 3, 4, 5, 6, 7].map((i) => jourDeRepos(periodes, ajouterJours(lundi, i)));
    return jours.some((r, i) => i > 0 && r && jours[i - 1]) ? [] : [ALERTES_REPOS.deuxJours];
  }
  if (joursTravailles >= 7) return [ALERTES_REPOS.septJours];
  const repos = plusLongRepos(periodes, debutJourMs(lundi), debutJourMs(ajouterJours(lundi, 7)));
  return repos < REPOS_HEBDO_MS ? [ALERTES_REPOS.repos35] : [];
}

// ── Décompte d'un mois ───────────────────────────────────────────────────────

// Une journée de la grille
function infoJour(jour, { analyse, premier, dernier, auj, parJourBons, indispos, prenom, mineur, absences }) {
  const j = analyse.jours.get(jour) || null;
  const periodes = j ? j.periodes.slice().sort((a, b) => a.debutMs - b.debutMs) : [];
  const segments = segmentsJour(periodes);
  const pointages = pointagesJournee(analyse, jour);
  const premiere = j ? j.premiereEntree : null;
  // Fin de journée (non annulée) de la journée : porte le lieu de fin. La dernière, si d'anciennes
  // données en ont plusieurs.
  const fin = pointages.filter((p) => !p.annule && natureDe(p) === "fin").pop() || null;
  const badges = new Set();
  pointages.forEach((p) => { if (p.annule) badges.add("annule"); else if (p.badge) badges.add(p.badge); });
  if ((premiere && premiere.lieu === "derogation") || (fin && fin.lieu === "derogation")) badges.add("derogation");
  if (periodes.some((p) => toucheNuit(p))) badges.add("nuit");
  const alertes = j ? [...j.alertes] : [];
  if (mineur && periodes.some((p) => toucheNuit(p, NUIT_DEBUT_MINEUR))) alertes.push(ALERTE_NUIT_MINEUR);
  // Toutes les interruptions entre deux périodes (pauses et coupures entre deux journées) : la
  // durée vaut fin − début − interruptions
  const interruptions = [];
  for (let i = 1; i < periodes.length; i++) {
    if (periodes[i].debutMs > periodes[i - 1].finMs) interruptions.push({ debutMs: periodes[i - 1].finMs, finMs: periodes[i].debutMs });
  }
  // Absences RH (admin) et, à défaut, indisponibilité du planning
  const occupation = occupationDuJour(absences, jour);
  const couvert = occupation.matin && occupation.apresMidi ? "journee" : (occupation.matin || occupation.apresMidi ? "partiel" : "");
  const absenceRh = libelleDuJour(occupation.entrees);
  const indispo = indispoDuJour(indispos, prenom, jour);
  const absencePlanning = indispo ? String(indispo.motif || "Absent") : "";
  return {
    jour,
    dansMois: jour >= premier && jour <= dernier,
    futur: auj != null && jour > auj,
    minutes: j ? j.minutes : 0,
    segments,
    pauses: segments.flatMap((s) => s.pauses),
    interruptions,
    debutMs: segments.length ? segments[0].debutMs : null,
    finMs: segments.length ? segments[segments.length - 1].finMs : null,
    enCours: segments.some((s) => s.enCours),
    premiere,
    lieu: premiere ? libelleLieu(premiere) : "",
    derogation: !!premiere && premiere.lieu === "derogation",
    sansLieu: !!premiere && !lieuValide(premiere),
    // Lieu de fin (décision du 09/12/2026) ; une fin sans lieu (ancienne version) n'est pas signalée
    fin,
    lieuFin: fin ? libelleLieu(fin) : "",
    derogationFin: !!fin && fin.lieu === "derogation",
    badges: ORDRE_BADGES.filter((b) => badges.has(b)),
    alertes,
    anomalies: j ? j.anomalies : [],
    pointages,
    bons: parJourBons.get(jour) || null,
    ouvre: jourOuvre(jour),
    occupation,
    absencesRh: occupation.entrees,
    couvert,
    absenceRh,
    indispo,
    absencePlanning,
    // Libellé RH, sinon « Congé (planning) » : affiché dans la grille et l'export
    absence: absenceRh || (absencePlanning ? `${absencePlanning} (planning)` : ""),
    joursAbsence: fractionDuJour(occupation, jour),
    ferie: ferie(jour),
    dimanche: jourSemaine(jour) === 6,
  };
}

// « À vérifier » d'une journée du mois (jours passés et aujourd'hui seulement).
// premierJour : jour du 1er pointage du salarié ; avant, rien n'est signalé. dateSortie : dernier
// jour du contrat ; après, rien n'est signalé non plus.
function aVerifierJour(d, auj, premierJour = null, dateSortie = null) {
  const l = [];
  const ajout = (code, texte) => l.push({ jour: d.jour, code, texte });
  if (d.derogation) ajout("lieu", d.lieu);
  if (d.sansLieu) ajout("lieu", "Début de journée sans lieu");
  if (d.derogationFin) ajout("lieu", `Fin de journée en dérogation : ${motifDerogation(d.fin)}`);
  d.anomalies.filter((a) => a.type !== "doublon").forEach((a) => ajout("anomalie", `${nomPointage(a.pointage)} : ${ANOMALIES[a.type]}`));
  d.pointages.filter((p) => !p.annule).forEach((p) => {
    if (p.badge === "retard") ajout("retard", `${nomPointage(p)} : envoyé en retard (reçu à ${heureMq(p.heureMs)}${jourMq(p.heureMs) !== d.jour ? ` le ${libelleJour(jourMq(p.heureMs))}` : ""})`);
    if (p.source === "oubli") ajout("oubli", `${nomPointage(p)} : heure déclarée${p.motif ? ` (« ${p.motif} »)` : ""}`);
  });
  d.alertes.forEach((a) => ajout("alerte", a));
  const pointe = d.pointages.some((p) => !p.annule);
  // Le pointage n'est jamais bloqué : pointé pendant une absence d'une journée entière, on le signale
  if (d.couvert === "journee" && pointe) ajout("absence", `Heures pointées pendant une absence (${d.absenceRh})`);
  if (d.occupation.double) ajout("absence", "Deux absences le même jour : annule celle en trop");
  // Jour ouvré passé, du 1er pointage à la sortie, sans pointage : absence à noter ?
  const aNoter = !pointe && d.ouvre && d.jour < auj && !!premierJour && d.jour >= premierJour && (!dateSortie || d.jour <= dateSortie);
  // « Jour férié » au planning : fermeture de l'entreprise, rien à noter
  const ferme = d.absencePlanning === "Jour férié";
  let signale = false;
  if (aNoter && !d.couvert && d.absencePlanning && !ferme) {
    ajout("planning", `Au planning : « ${d.absencePlanning} », ni pointage ni absence notée`);
    signale = true;
  } else if (aNoter && ((d.couvert === "partiel" && !ferme) || (!d.couvert && !d.indispo))) {
    // Demi-journée notée : l'autre n'est ni pointée ni notée, même si le planning dit autre chose
    const bons = d.bons ? ` · ${pluriel(d.bons.nb, "bon")} prévu${d.bons.nb > 1 ? "s" : ""}` : "";
    ajout("manque", `${d.couvert === "partiel" ? "Demi-journée d'absence notée, aucun pointage" : "Ni pointage ni absence"}${bons}`);
    signale = true;
  }
  if (!signale && d.bons && !pointe && !d.absence && (d.jour < auj || (d.jour === auj && d.bons.arriveeMs != null))) {
    ajout("bons", `${pluriel(d.bons.nb, "bon")}, aucun pointage`);
  }
  return l;
}

// Décompte du mois d'un salarié : grille par semaine, totaux, alertes, « À vérifier ».
//   docs         : journal normalisé (calcul.normaliser), au moins plageLecture(mois)
//   historiqueDu : 1er jour lu (la moyenne sur 12 semaines n'est calculée que si elle est couverte)
//   premierJour  : jour du 1er pointage non annulé du salarié (null : inconnu, pas de moyenne)
//   dateSortie   : dernier jour du contrat (facultatif)
//   absences     : absences actives du salarié (preparerAbsences(…).actives), toutes dates. Elles
//                  ne sont pas du temps de travail : les heures et le seuil du contrat ne changent
//                  pas. Deux exceptions, indicatives : elles sont neutres dans la moyenne sur 12
//                  semaines, et des congés payés signalent des heures sup possibles (supConges).
//   zones        : résultats du contrôle de zone du salarié (10/12/2026), pour « À vérifier »
//                  seulement (hors zone ; position non vérifiée 3 fois ou plus dans le mois)
export function decompteMois({
  docs, mois, maintenantMs = null, mineur = false, heuresHebdo = CONTRAT_DEFAUT_H, bons = [], indispos = [],
  prenom = "", uid = "", equipe = false, historiqueDu = null, premierJour = null, dateSortie = null, absences = [],
  zones = [],
}) {
  const analyse = analyser(docs, { maintenantMs, mineur });
  const { premier, dernier, du, au } = plageMois(mois);
  const auj = maintenantMs != null ? jourMq(maintenantMs) : null;
  const ctx = {
    analyse, premier, dernier, auj, parJourBons: bonsParJour(bonsDuSalarie(bons, { prenom, uid, equipe })), indispos, prenom, mineur,
    absences: (absences || []).filter((a) => a.du <= au && a.au >= du),
  };
  const contrat = (Number(heuresHebdo) > 0 ? Number(heuresHebdo) : CONTRAT_DEFAUT_H) * 60;

  // Moyenne des 12 semaines qui finissent avec celle-ci, si elles sont lues et pointées.
  // Les absences notées sont neutres (directive 2003/88, art. 16 b, pour les congés et la maladie ;
  // les deux autres types aussi, par prudence) : chaque semaine compte pour la part de ses jours
  // ouvrés sans absence. Moins d'une semaine sans absence en tout : pas de moyenne.
  const moyenne12 = (lundi) => {
    const debut = ajouterJours(lundi, -7 * SEMAINES_HISTORIQUE);
    if (!historiqueDu || historiqueDu > debut || !premierJour || premierJour > debut) return null;
    let semaines = 0;
    for (let l = debut; l <= lundi; l = ajouterJours(l, 7)) {
      const ouvres = [0, 1, 2, 3, 4].filter((i) => jourOuvre(ajouterJours(l, i))).length;
      const abs = totauxAbsences(absences, l, ajouterJours(l, 6)).total;
      semaines += ouvres > 0 ? Math.max(0, 1 - abs / ouvres) : 1;
    }
    if (semaines < 1) return null;
    return { minutes: totalMinutes(analyse.jours, debut, ajouterJours(lundi, 6)) / semaines, semaines };
  };

  const semaines = [];
  const aVerifier = [];
  for (let lundi = du; lundi <= au; lundi = ajouterJours(lundi, 7)) {
    const jours = [0, 1, 2, 3, 4, 5, 6].map((i) => infoJour(ajouterJours(lundi, i), ctx));
    const minutes = jours.reduce((t, j) => t + j.minutes, 0);
    const alertes = [];
    const a48 = alerteSemaine(minutes, mineur);
    if (a48) alertes.push(a48);
    const m12 = moyenne12(lundi);
    const moyenne = m12 ? m12.minutes : null;
    if (!mineur && moyenne != null && moyenne > MOYENNE_MAX_H * 60) {
      alertes.push(`Plus de ${MOYENNE_MAX_H} h de moyenne sur 12 semaines (${fmtDuree(moyenne)})`);
    }
    const dimanche = ajouterJours(lundi, 6);
    // Repos hebdomadaire : une fois la semaine finie (le repos peut encore venir)
    if (auj != null && dimanche < auj) {
      alertes.push(...alertesRepos(analyse.periodes, lundi, jours.filter((j) => j.minutes > 0).length, mineur));
    }
    jours.filter((j) => j.dansMois && auj != null && j.jour <= auj).forEach((j) => aVerifier.push(...aVerifierJour(j, auj, premierJour, dateSortie)));
    if (alertes.length) {
      // Alerte de la semaine : rangée au dernier jour travaillé du mois dans cette semaine
      const dansMois = jours.filter((j) => j.dansMois);
      const cible = dansMois.filter((j) => j.minutes > 0).pop() || dansMois[0];
      alertes.forEach((a) => aVerifier.push({ jour: cible.jour, code: "alerte", texte: a }));
    }
    // Au-delà du contrat : compté dans un seul mois, celui où la semaine finit (son dimanche), pour
    // qu'une semaine à cheval sur deux mois ne soit pas comptée deux fois (à confirmer avec le cabinet)
    const compteEn = dimanche.slice(0, 7);
    const absencesSemaine = totauxAbsences(ctx.absences, lundi, dimanche);
    // Congés payés (Cass. soc. 10/09/2025, n° 23-14.455) : ils comptent pour le seuil des heures
    // sup. Signalé quand les heures et les congés (contrat / 5 par jour) dépassent le contrat ; le
    // cabinet calcule.
    const conges = absencesSemaine.parNature.conges;
    semaines.push({
      lundi, dimanche, jours, minutes, contratMinutes: contrat, auDela: Math.max(0, minutes - contrat), alertes, moyenne12: moyenne,
      moyenneSemaines: m12 ? m12.semaines : null,
      compteEn, compteDansMois: compteEn === mois,
      absences: absencesSemaine,
      supConges: conges > 0 && minutes + conges * contrat / 5 > contrat,
    });
  }
  aVerifier.push(...aVerifierZones(zones, { premier, dernier, auj, pointages: analyse.pointages }));
  const ordre = ["lieu", "zone", "anomalie", "retard", "oubli", "absence", "alerte", "planning", "manque", "bons"];
  aVerifier.sort((a, b) => a.jour.localeCompare(b.jour) || ordre.indexOf(a.code) - ordre.indexOf(b.code));

  const joursMois = semaines.flatMap((s) => s.jours).filter((j) => j.dansMois);
  return {
    mois, premier, dernier, semaines, aVerifier, analyse, heuresHebdo: contrat / 60,
    minutesMois: totalMinutes(analyse.jours, premier, dernier),
    joursTravailles: joursMois.filter((j) => j.minutes > 0).length,
    auDelaMois: semaines.filter((s) => s.compteDansMois).reduce((t, s) => t + s.auDela, 0),
    absencesMois: totauxAbsences(ctx.absences, premier, dernier),
    // Absences actives qui touchent le mois, avec leurs jours ouvrés dans le mois
    absencesDuMois: ctx.absences.filter((a) => a.du <= dernier && a.au >= premier)
      .map((a) => ({ ...a, joursMois: joursOuvresAbsence(a, premier, dernier) })),
  };
}

// Une journée du décompte (pour le détail), même hors du mois affiché
export function jourDuDecompte(decompte, jour) {
  for (const s of decompte.semaines) {
    const j = s.jours.find((x) => x.jour === jour);
    if (j) return j;
  }
  return null;
}

// Jour du 1er pointage non annulé (début du décompte des jours sans pointage, moyenne sur 12
// semaines). docs : premiers documents du journal, triés par jour ; une annulation porte le jour
// du pointage visé (règles, cas 4). complet : tout le journal est lu ; sinon, le dernier jour lu
// peut être incomplet et n'est pas jugé. { jour, suite } : suite = jour d'où reprendre la lecture.
export function premierJourPointe(docs, complet) {
  const annules = new Set(docs.filter((d) => d.type === "annulation" && typeof d.annule === "string").map((d) => d.annule));
  const jours = [...new Set(docs.map((d) => d.jour).filter((j) => typeof j === "string"))].sort();
  const dernier = jours.length ? jours[jours.length - 1] : null;
  for (const jour of jours) {
    if (!complet && jour === dernier) break;
    if (docs.some((d) => d.jour === jour && (d.type === "entree" || d.type === "sortie") && !annules.has(d.id))) return { jour, suite: null };
  }
  return { jour: null, suite: complet ? null : dernier };
}

// ── Détail du jour ───────────────────────────────────────────────────────────

export const SOURCES = { app: "Pointage direct", oubli: "Oubli déclaré par le salarié", admin: "Ajout de l'admin" };

// Horodatage à la seconde (« 7:02:13 »), précédé du jour s'il diffère du jour de référence
export function horodatage(ms, jourRef = null) {
  if (ms == null) return "—";
  const d = new Date(ms - 4 * HEURE);
  const h = `${d.getUTCHours()}:${deux(d.getUTCMinutes())}:${deux(d.getUTCSeconds())}`;
  return jourRef && jourMq(ms) === jourRef ? h : `${libelleJour(jourMq(ms))} ${h}`;
}

// Seuls les pointages enregistrés (entrée ou sortie), pas encore annulés, s'annulent
export const annulable = (p) => !!p && !p.annule && !p.enAttente && (p.type === "entree" || p.type === "sortie")
  && typeof p.id === "string" && !p.id.startsWith("annul-") && typeof p.jour === "string";

// Une ligne par pointage de la journée (annulés compris), avec ce que l'admin doit voir
export function lignesDetail(docs, analyse, jour, salaries) {
  const annulations = new Map();
  docs.forEach((d) => { if (d.type === "annulation" && d.annule) annulations.set(d.annule, d); });
  const parId = new Map(analyse.pointages.map((p) => [p.id, p]));
  const premiere = analyse.jours.get(jour)?.premiereEntree || null;
  return pointagesJournee(analyse, jour).map((p) => {
    const a = annulations.get(p.id);
    const remplace = p.remplace ? parId.get(p.remplace) : null;
    return {
      p,
      id: p.id,
      nature: maj1(libelleNature(p)),
      retenue: jourMq(p.ms) === jour ? heureMq(p.ms) : `${libelleJour(jourMq(p.ms))} ${heureMq(p.ms)}`,
      // Direct : heure du serveur. Déclaré ou admin : heure saisie, et moment de l'écriture (serveur)
      serveur: p.source === "app" ? horodatage(p.heureMs, jour) : horodatage(enMs(p.creeLe), jour),
      serveurLibelle: p.source === "app" ? "Heure serveur" : "Enregistré (serveur)",
      telephone: horodatage(p.heureTelMs, jour),
      source: SOURCES[p.source] || String(p.source || "?"),
      lieu: p.lieu ? libelleLieu(p) || "lieu inconnu" : (premiere && premiere.id === p.id ? "sans lieu" : ""),
      derogation: p.lieu === "derogation",
      motif: p.motif ? String(p.motif) : "",
      auteur: auteur(p.par, salaries),
      badge: p.badge,
      annule: p.annule,
      annulation: a ? { motif: String(a.motif || ""), auteur: auteur(a.par, salaries), le: horodatage(enMs(a.creeLe), jour) } : null,
      remplace: p.remplace ? (remplace ? nomPointage(remplace) : "un pointage") : "",
      annulable: annulable(p),
    };
  });
}

// ── Corrections de l'admin (cas 3 et 4 du bloc de règles « pointages ») ─────
// Annulation seule (cas 4) : motifOk(motif, 5) des règles, 5 à 300 caractères (size(), en caractères).
// Ajout ou correction (cas 3) : motif facultatif (motifFacultatif, décision du 09/12/2026, pour tous
// les rôles), clé absente si vide. Le motif de la dérogation (« Je ne suis pas au dépôt ») reste,
// lui, obligatoire.
export const MOTIF_ADMIN_MIN = 5;
export { MOTIF_MAX };
export const ADMIN_MAX_MS = 400 * JOUR;   // règle : heure + 400 jours > maintenant
export const motifAdminOk = (m) => {
  const n = longueur((m || "").trim());
  return n >= MOTIF_ADMIN_MIN && n <= MOTIF_MAX;
};
// « Corriger » sans motif saisi : motif de l'annulation de l'original (cas 4, 5 caractères au moins) ;
// motif saisi trop court : préfixé par ce texte (motifAnnulationCorrection)
export const MOTIF_CORRECTION = "Corrigé par l'administrateur";
export const idAnnulation = (id) => `annul-${id}`;


// Nature proposée pour corriger un pointage ancien sans nature (même choix que la file d'envoi)
export const natureParDefaut = (p) => natureDe(p) || (p.type === "entree" ? (p.lieu ? "debut" : "reprise") : "pause");

const ERREURS_LIEU = {
  "Choisis ton dépôt.": "Choisis le lieu.",
  "Dis pourquoi tu n'es pas au dépôt.": "Choisis le motif de la dérogation.",
};

// Saisie de l'admin (ajout ou correction) → champs du pointage, ou l'erreur à afficher.
// v : { nature, date (AAAA-MM-JJ), heure (HH:MM), motif, lieu, motifDerogation, motifDerogationTexte }
// Lieu obligatoire pour chaque début et chaque fin de journée (décision du 09/12/2026) : un dépôt, ou
// la dérogation avec son motif. Jamais de lieu sur une pause ni une fin de pause.
export function validerAjoutAdmin(v, maintenantMs) {
  const nature = v.nature;
  if (!NATURES[nature]) return { ok: false, erreur: "Choisis la nature du pointage." };
  const ms = /^\d{4}-\d{2}-\d{2}$/.test(v.date || "") ? instantMq(v.date, v.heure) : null;
  if (ms == null) return { ok: false, erreur: "Indique la date et l'heure." };
  if (ms > maintenantMs - MINUTE) return { ok: false, erreur: "Cette heure n'est pas encore passée." };
  if (ms < maintenantMs - ADMIN_MAX_MS + HEURE) return { ok: false, erreur: "Plus de 400 jours : trop ancien pour être ajouté ici." };
  const motif = motifFacultatif(v.motif);   // facultatif : jamais d'erreur sur le motif
  let lieu = {};
  if (lieuRequis(nature)) {
    const r = validerLieu({ lieu: v.lieu, motifDerogation: v.motifDerogation, motifDerogationTexte: v.motifDerogationTexte });
    if (!r.ok) return { ok: false, erreur: ERREURS_LIEU[r.erreur] || r.erreur };
    lieu = r.champs;
  }
  return { ok: true, ms, champs: { type: NATURES[nature].type, nature, jour: jourMq(ms), source: "admin", ...(motif ? { motif } : {}), ...lieu } };
}

// Un seul début et une seule fin par journée (décision du 09/12/2026) : l'ajout d'un 2e est refusé.
// « Corriger » reste possible : l'original (corrige) est annulé dans le même batch et ne compte pas.
// v : résultat de validerAjoutAdmin ; docs : journal du salarié. "" si rien ne s'y oppose.
export function erreurUniciteAdmin(docs, v, { corrige = null, maintenantMs = null } = {}) {
  if (!v || !v.ok || !lieuRequis(v.champs.nature)) return "";
  const d = dejaDansJournee(docs, v.champs.nature, v.ms, { ignorerId: corrige ? corrige.id : null, maintenantMs, source: "admin" });
  if (!d) return "";
  const quoi = v.champs.nature === "debut" ? "un début de journée" : "une fin de journée";
  if (!corrige) return `Il y a déjà ${quoi} le ${libelleJourLong(d.jour)} : utilise « Corriger ».`;
  const deja = `Il y a déjà ${quoi} le ${libelleJourLong(d.jour)}, à ${heureMq(d.pointage.ms)}`;
  // Un début corrigé en début (une fin en fin) : l'autre serait refusé à son tour pour la même raison
  // (deux pointages en double), seule son annulation débloque
  return natureDe(corrige) === v.champs.nature
    ? `${deja} : annule d'abord ce pointage, puis recommence la correction.`
    : `${deja} : corrige plutôt ce pointage.`;
}

// Documents écrits (champs exacts des règles). fb : { depuisMs: Timestamp.fromMillis, serveur: serverTimestamp }
//   Ajout (cas 3) : type, nature, heure, jour, source 'admin', par, creeLe, motif éventuel (jamais vide),
//   lieu (toujours sur un début ou une fin de journée, jamais sur les autres natures), remplace éventuel
export function documentAjout(v, uid, fb, remplace = null) {
  return { ...v.champs, heure: fb.depuisMs(v.ms), par: uid, creeLe: fb.serveur(), ...(remplace ? { remplace } : {}) };
}
//   Annulation (cas 4) : id « annul-<id visé> » ; jour = champ jour du pointage visé ; motif obligatoire
export function documentAnnulation(p, motif, uid, fb) {
  return { type: "annulation", annule: p.id, jour: p.jour, source: "admin", motif: String(motif || "").trim(), par: uid, creeLe: fb.serveur() };
}
//   Correction (cas 4 + cas 3, même batch) : l'annulation de l'original reprend le motif saisi s'il
//   passe le cas 4 (5 caractères au moins) ; un motif plus court (des initiales…) est préfixé :
//   « Corrigé par l'administrateur : AB » ; sans motif, « Corrigé par l'administrateur ».
//   Le nouveau pointage garde le motif saisi tel quel (cas 3 : 1 caractère suffit) et porte remplace.
export const motifAnnulationCorrection = (motif) => {
  const m = motifFacultatif(motif);   // sans espaces autour, 300 caractères au plus
  if (motifAdminOk(m)) return m;
  return m ? `${MOTIF_CORRECTION} : ${m}` : MOTIF_CORRECTION;
};
export function documentsCorrection(p, v, uid, fb) {
  return {
    annulation: documentAnnulation(p, motifAnnulationCorrection(v.champs.motif), uid, fb),
    ajout: documentAjout(v, uid, fb, p.id),
  };
}

// ── Export CSV (séparateur « ; », UTF-8 avec BOM, une ligne par jour du mois) ─

export const hmin = (minutes) => {
  const t = Math.max(0, Math.round(minutes || 0));
  return `${Math.floor(t / 60)}:${deux(t % 60)}`;
};
export const decimal = (minutes) => (Math.round(Math.max(0, minutes || 0) / 60 * 100) / 100).toFixed(2).replace(".", ",");
const dateFr = (jour) => `${jour.slice(8, 10)}/${jour.slice(5, 7)}/${jour.slice(0, 4)}`;

// Cellule CSV : entre guillemets si besoin ; une apostrophe devant = + - @ (formule dans le tableur)
export function cellule(v) {
  let s = String(v ?? "").replace(/\r?\n/g, " ");
  if (/^[=+\-@\t]/.test(s)) s = `'${s}`;
  return /[";]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

// « Lieu de fin » (décision du 09/12/2026) : ajoutée à la fin, pour ne pas décaler les autres colonnes
export const ENTETE_CSV = [
  "Date", "Salarié", "Début", "Fin", "Pauses", "Durée (h:min)", "Durée (décimal)", "Lieu du début", "Dérogation / motif",
  "Badges", "Alertes", "Absence ou férié", "Au-delà du contrat (indicatif)", "Absence (jours ouvrés)", "Lieu de fin",
];

// Motif d'une dérogation : « CFA », « Autre : rdv banque » ; pour une fin, « Fin sur un chantier »
function motifDerogation(p) {
  if (!p || p.lieu !== "derogation") return "";
  const m = MOTIFS_DEROGATION.find((x) => x.code === p.motifDerogation);
  if (p.motifDerogation === "autre" && p.motifDerogationTexte) return `Autre : ${p.motifDerogationTexte}`;
  return m ? labelMotif(m, natureDe(p)) : "";
}

function ligneJour(j, prenom) {
  const lieu = j.premiere ? (LIEUX.find((l) => l.code === j.premiere.lieu)?.label || "sans lieu") : "";
  return [
    dateFr(j.jour), prenom,
    j.debutMs != null ? heureMq(j.debutMs) : "",
    j.finMs != null ? (j.enCours ? "en cours" : heureMq(j.finMs)) : "",
    libelleIntervalles(j.interruptions),
    hmin(j.minutes), decimal(j.minutes),
    lieu, motifDerogation(j.premiere),
    j.badges.map((b) => BADGES[b]).join(", "),
    [...j.alertes, ...j.anomalies.filter((a) => a.type !== "doublon").map((a) => `${nomPointage(a.pointage)} : ${ANOMALIES[a.type]}`)].join(" · "),
    [j.absence, j.ferie].filter(Boolean).join(" · "),
    "",
    j.joursAbsence > 0 ? nombreCsv(j.joursAbsence) : "",
    j.lieuFin,
  ];
}

const csvTotal = (t) => (t && t.total > 0 ? nombreCsv(t.total) : "");

// Ligne d'une absence du mois (dates saisies, jours calendaires : utiles au cabinet et à la CPAM).
// Jamais la note.
function ligneAbsence(a, prenom, mois) {
  const date = a.du === a.au
    ? `Absence le ${dateFr(a.du)}${a.debut === "apres-midi" ? " (après-midi)" : a.fin === "midi" ? " (matin)" : ""}`
    : `Absence du ${dateFr(a.du)}${a.debut === "apres-midi" ? " après-midi" : ""} au ${dateFr(a.au)}${a.fin === "midi" ? " matin" : ""}`;
  const payee = a.nature === "justifiee" && typeof a.payee === "boolean" ? (a.payee ? " (payée)" : " (non payée)") : "";
  return [
    date, prenom, "", "", "", "", "", "", "", "", "",
    `${NATURES_ABSENCE[a.nature].label}${payee} · ${libelleJoursOuvres(a.joursMois, { csv: true })} en ${libelleMois(mois)}`,
    "", nombreCsv(a.joursMois), "",
  ];
}

// liste : [{ prenom, decompte }] (un salarié, ou tous)
export function csvMois(liste) {
  const lignes = [ENTETE_CSV];
  liste.forEach(({ prenom, decompte: d }) => {
    d.semaines.forEach((s) => {
      const jours = s.jours.filter((j) => j.dansMois);
      if (!jours.length) return;
      jours.forEach((j) => lignes.push(ligneJour(j, prenom)));
      const entiere = jours.length < 7 ? " (semaine entière)" : "";
      lignes.push([
        `Total semaine du ${libelleJour(s.lundi)} au ${libelleJour(s.dimanche)}${entiere}`, prenom, "", "", "",
        hmin(s.minutes), decimal(s.minutes), "", "", "", s.alertes.join(" · "), libelleTotaux(s.absences, { csv: true }),
        s.compteDansMois ? hmin(s.auDela) : `compté en ${libelleMois(s.compteEn)}`, csvTotal(s.absences), "",
      ]);
    });
    lignes.push([
      `Total ${libelleMois(d.mois)}`, prenom, "", "", "", hmin(d.minutesMois), decimal(d.minutesMois), "", "", "",
      joursTravailles(d.joursTravailles), libelleTotaux(d.absencesMois, { csv: true }), hmin(d.auDelaMois), csvTotal(d.absencesMois), "",
    ]);
    (d.absencesDuMois || []).forEach((a) => lignes.push(ligneAbsence(a, prenom, d.mois)));
  });
  return `﻿${lignes.map((l) => l.map(cellule).join(";")).join("\r\n")}\r\n`;
}

export const nomFichierCsv = (mois, sid = null) => `pointage-${mois}-${sid || "tous"}.csv`;
