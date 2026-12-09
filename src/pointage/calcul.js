// Calculs du pointage : fonctions pures (aucun accès à Firestore), testées dans calcul.test.js.
// Les minutes restent exactes : l'arrondi ne se fait qu'à l'affichage.
import { MINUTE, HEURE, enMs, jourMq, debutJourMs, ajouterJours, fmtDuree } from "./tempsMq";

export const ECART_RETARD_MS = 10 * MINUTE;   // au-delà : « envoyé en retard », heure du téléphone retenue
export const DOUBLON_MS = 2 * MINUTE;         // même type à moins de 2 min : doublon ignoré
// Entrée d'un jour précédent : appariée à une sortie à moins de 10 h (travail de nuit), et encore
// « en poste » au plus 10 h et au plus tard jusqu'à 6 h le lendemain (fin de la nuit, § 4.4)
export const EN_COURS_MAX_MS = 10 * HEURE;
export const FIN_NUIT_MS = 6 * HEURE;

// ── Lieu de la 1re prise de poste du jour (décision du 09/12/2026) ──────────────
export const LIEUX = [
  { code: "depot-dillon", label: "Dépôt Dillon (siège)", court: "Dépôt Dillon" },
  { code: "depot-eucharis", label: "Dépôt Eucharis", detail: "17 rue Georges Eucharis, Fort-de-France", court: "Dépôt Eucharis" },
  { code: "derogation", label: "Dérogation", court: "Dérogation" },
];
export const MOTIFS_DEROGATION = [
  { code: "chantier", label: "Départ direct chantier" },
  { code: "cfa", label: "CFA" },
  { code: "fournisseur", label: "Fournisseur" },
  { code: "autre", label: "Autre" },
];
export const TEXTE_MIN = 3;
export const TEXTE_MAX = 200;

// Longueur en caractères (comme size() dans les règles Firestore), pas en unités UTF-16
export const longueur = (s) => Array.from(s || "").length;

// Vérifie le choix du lieu. Renvoie les seuls champs à écrire dans le pointage.
export function validerLieu({ lieu, motifDerogation, motifDerogationTexte } = {}) {
  if (!LIEUX.some((l) => l.code === lieu)) return { ok: false, erreur: "Choisis où tu commences." };
  if (lieu !== "derogation") return { ok: true, champs: { lieu } };
  if (!MOTIFS_DEROGATION.some((m) => m.code === motifDerogation)) {
    return { ok: false, erreur: "Choisis le motif de la dérogation." };
  }
  if (motifDerogation !== "autre") return { ok: true, champs: { lieu, motifDerogation } };
  const texte = (motifDerogationTexte || "").trim();
  if (longueur(texte) < TEXTE_MIN) return { ok: false, erreur: `Précise le motif (${TEXTE_MIN} caractères au moins).` };
  if (longueur(texte) > TEXTE_MAX) return { ok: false, erreur: `Motif trop long (${TEXTE_MAX} caractères au plus).` };
  return { ok: true, champs: { lieu, motifDerogation, motifDerogationTexte: texte } };
}

// « Dépôt Dillon », « Dérogation : CFA », « Dérogation : rdv chez le comptable »
export function libelleLieu(p) {
  const l = LIEUX.find((x) => x.code === p?.lieu);
  if (!l) return "";
  if (p.lieu !== "derogation") return l.court;
  if (p.motifDerogation === "autre" && p.motifDerogationTexte) return `Dérogation : ${p.motifDerogationTexte}`;
  const m = MOTIFS_DEROGATION.find((x) => x.code === p.motifDerogation);
  return m ? `Dérogation : ${m.label}` : "Dérogation";
}

// ── Documents ──────────────────────────────────────────────────────────────────

// Document Firestore → objet de calcul (heures en millisecondes)
export const normaliser = (id, d) => ({ ...d, id, heureMs: enMs(d.heure), heureTelMs: enMs(d.heureTel) });

// Pointage encore dans la file du téléphone (pas confirmé par le serveur)
export function depuisFile(item) {
  return {
    ...item,
    heureMs: item.source === "app" ? null : item.heureMs ?? null,
    heureTelMs: item.heureTelMs ?? null,
    enAttente: true,
  };
}

// Documents du serveur + file locale ; le serveur l'emporte pour un même id
export function fusionner(serveur, file) {
  const vus = new Set();
  return [...serveur, ...file].filter((d) => !vus.has(d.id) && vus.add(d.id));
}

// Heure retenue (§ 4.4) : heure serveur, sauf téléphone plus de 10 min en arrière (envoi tardif).
// Un téléphone en avance ne compte jamais.
export function heureRetenue(p) {
  if (p.source === "app") {
    if (p.heureMs == null) return { ms: p.heureTelMs ?? null, badge: null };   // pas encore reçu
    if (p.heureTelMs != null && p.heureMs - p.heureTelMs > ECART_RETARD_MS) return { ms: p.heureTelMs, badge: "retard" };
    return { ms: p.heureMs, badge: null };
  }
  if (p.source === "oubli") return { ms: p.heureMs ?? null, badge: "declare" };
  if (p.source === "admin") return { ms: p.heureMs ?? null, badge: "admin" };
  return { ms: p.heureMs ?? p.heureTelMs ?? null, badge: null };
}

// Entrées et sorties triées, avec heure retenue, jour (Martinique) et annulation éventuelle.
// Une annulation se reconnaît à type == 'annulation' et à son champ annule.
export function preparer(docs) {
  const annulations = new Map();
  docs.forEach((d) => { if (d.type === "annulation" && d.annule) annulations.set(d.annule, d); });
  const liste = [];
  docs.forEach((d) => {
    if (d.type !== "entree" && d.type !== "sortie") return;
    const { ms, badge } = heureRetenue(d);
    if (ms == null) return;
    const a = annulations.get(d.id);
    liste.push({ ...d, ms, badge, jourRetenu: jourMq(ms), annule: !!a, motifAnnulation: a ? a.motif || "" : "" });
  });
  return liste.sort((x, y) => x.ms - y.ms);
}

// Périodes : chaque entrée est appariée à la sortie suivante. Une période qui passe minuit
// reste rattachée au jour de son début, si elle dure 10 h au plus : au-delà, l'entrée oubliée
// d'un jour précédent ne ferme pas sur la sortie d'un autre jour (deux anomalies à corriger).
// Anomalies : doublon, entrée en double, sortie sans entrée, journée non close.
export function construirePeriodes(liste, maintenantMs = null) {
  const periodes = [];
  const anomalies = [];
  let ouverte = null;
  let precedent = null;
  const signaler = (type, p) => anomalies.push({ type, jour: p.jourRetenu, ms: p.ms, pointage: p });

  for (const p of liste) {
    if (p.annule) continue;
    if (precedent && precedent.type === p.type && p.ms - precedent.ms < DOUBLON_MS) { signaler("doublon", p); continue; }
    if (p.type === "entree") {
      if (ouverte && ouverte.jourRetenu === p.jourRetenu) { signaler("entree-en-double", p); continue; }
      if (ouverte) signaler("non-close", ouverte);
      ouverte = p;
    } else if (!ouverte) {
      signaler("sortie-sans-entree", p);
      continue;
    } else if (ouverte.jourRetenu !== p.jourRetenu && p.ms - ouverte.ms > EN_COURS_MAX_MS) {
      signaler("non-close", ouverte);
      signaler("sortie-sans-entree", p);
      ouverte = null;
      continue;
    } else {
      periodes.push({ jour: ouverte.jourRetenu, debut: ouverte, fin: p, debutMs: ouverte.ms, finMs: p.ms, ms: p.ms - ouverte.ms, enCours: false });
      ouverte = null;
    }
    precedent = p;
  }

  let enCours = null;
  if (ouverte) {
    const now = maintenantMs;
    const nuit = (t) => t - ouverte.ms < EN_COURS_MAX_MS && t < debutJourMs(ajouterJours(ouverte.jourRetenu, 1)) + FIN_NUIT_MS;
    if (now != null && (ouverte.jourRetenu === jourMq(now) || nuit(now))) {
      enCours = { jour: ouverte.jourRetenu, debut: ouverte, fin: null, debutMs: ouverte.ms, finMs: Math.max(now, ouverte.ms), ms: Math.max(0, now - ouverte.ms), enCours: true };
      periodes.push(enCours);
    } else {
      signaler("non-close", ouverte);
    }
  }
  return { periodes, anomalies, enCours };
}

// ── Alertes douces, jamais bloquantes (§ 4.4) ──────────────────────────────────
export const SEUILS = {
  normal: { jour: 10 * HEURE, bloc: 6 * HEURE, pause: 20 * MINUTE, repos: 11 * HEURE, semaine: 48 * HEURE },
  mineur: { jour: 8 * HEURE, bloc: 4.5 * HEURE, pause: 30 * MINUTE, repos: 12 * HEURE, semaine: 35 * HEURE },
};
const duree = (ms) => fmtDuree(ms / MINUTE);

// Plus long bloc de travail sans pause d'au moins `pause` ms
export function plusLongBloc(periodes, pause) {
  const t = periodes.slice().sort((a, b) => a.debutMs - b.debutMs);
  let max = 0;
  let debut = null;
  let fin = null;
  for (const p of t) {
    if (fin == null || p.debutMs - fin >= pause) { debut = p.debutMs; fin = p.finMs; }
    else fin = Math.max(fin, p.finMs);
    max = Math.max(max, fin - debut);
  }
  return max;
}

function ajouterAlertes(jours, periodes, s) {
  jours.forEach((j) => {
    const total = j.periodes.reduce((t, p) => t + p.ms, 0);
    if (total > s.jour) j.alertes.push(`${duree(s.jour)} dépassées`);
    if (plusLongBloc(j.periodes, s.pause) > s.bloc) j.alertes.push(`${duree(s.bloc)} sans pause de ${duree(s.pause)}`);
  });
  // Repos quotidien : entre la dernière fin et le 1er début d'un nouveau jour travaillé
  let finPrec = null;
  let jourPrec = null;
  periodes.slice().sort((a, b) => a.debutMs - b.debutMs).forEach((p) => {
    if (jourPrec && p.jour !== jourPrec && finPrec != null && p.debutMs - finPrec < s.repos) {
      jours.get(p.jour).alertes.push(`Repos de ${duree(s.repos)} non respecté`);
    }
    finPrec = finPrec == null ? p.finMs : Math.max(finPrec, p.finMs);
    jourPrec = p.jour;
  });
}

// Analyse complète : pointages, périodes, anomalies et, par jour, totaux, lieu et alertes
export function analyser(docs, { maintenantMs = null, mineur = false } = {}) {
  const pointages = preparer(docs);
  const { periodes, anomalies, enCours } = construirePeriodes(pointages, maintenantMs);
  const jours = new Map();
  const jourDe = (jour) => {
    if (!jours.has(jour)) jours.set(jour, { jour, pointages: [], periodes: [], anomalies: [], alertes: [], minutes: 0 });
    return jours.get(jour);
  };
  pointages.forEach((p) => jourDe(p.jourRetenu).pointages.push(p));
  periodes.forEach((p) => { const j = jourDe(p.jour); j.periodes.push(p); j.minutes += p.ms / MINUTE; });
  anomalies.forEach((a) => jourDe(a.jour).anomalies.push(a));
  jours.forEach((j) => { j.premiereEntree = j.pointages.find((p) => !p.annule && p.type === "entree") || null; });
  ajouterAlertes(jours, periodes, mineur ? SEUILS.mineur : SEUILS.normal);
  return { pointages, periodes, anomalies, enCours, jours };
}

// Total en minutes des jours compris entre deux dates AAAA-MM-JJ (incluses)
export function totalMinutes(jours, du, au) {
  let t = 0;
  jours.forEach((j) => { if (j.jour >= du && j.jour <= au) t += j.minutes; });
  return t;
}

export const alerteSemaine = (minutes, mineur = false) => {
  const s = mineur ? SEUILS.mineur : SEUILS.normal;
  return minutes * MINUTE > s.semaine ? `Plus de ${duree(s.semaine)} cette semaine` : "";
};

// Prochain appui proposé : « J'arrête » si en poste, « Je reprends » si déjà commencé
// aujourd'hui, sinon « Je commence » (1re prise de poste du jour : lieu obligatoire)
export function prochaineAction(analyse, maintenantMs) {
  if (analyse.enCours) return "sortie";
  const j = analyse.jours.get(jourMq(maintenantMs));
  return j && j.premiereEntree ? "reprise" : "debut";
}

// Oublis des 7 derniers jours à signaler à l'ouverture
export function oublisRecents(analyse, maintenantMs) {
  const auj = jourMq(maintenantMs);
  const debut = ajouterJours(auj, -7);
  return analyse.anomalies
    .filter((a) => (a.type === "non-close" || a.type === "sortie-sans-entree") && a.jour >= debut && a.jour < auj)
    .sort((a, b) => a.ms - b.ms);
}

// ── Semaine : heures sup et complémentaires (indicatif, le cabinet paie) ─────────
// Heures sup au-delà de 35 h (durée légale) : 8 premières à 25 %, puis 50 %.
// Temps partiel : au-delà du contrat, complémentaires à 10 % jusqu'au dixième du contrat, puis 25 %.
export function ventilerSemaine(minutes, heuresHebdo) {
  const legal = 35 * 60;
  const contrat = Number(heuresHebdo) > 0 ? Number(heuresHebdo) * 60 : legal;
  const sup = Math.max(0, minutes - legal);
  const sup25 = Math.min(sup, 8 * 60);
  const compl = contrat < legal ? Math.max(0, Math.min(minutes, legal) - contrat) : 0;
  const compl10 = Math.min(compl, contrat / 10);
  return {
    sup, sup25, sup50: sup - sup25,
    compl, compl10, compl25: compl - compl10,
    supPrevuesContrat: Math.max(0, Math.min(contrat, minutes) - legal),
  };
}

// ── Jours fériés (Martinique : + 22 mai) ────────────────────────────────────────
export function paques(annee) {
  const a = annee % 19, b = Math.floor(annee / 100), c = annee % 100;
  const d = Math.floor(b / 4), e = b % 4, f = Math.floor((b + 8) / 25), g = Math.floor((b - f + 1) / 3);
  const h = (19 * a + b - d - g + 15) % 30, i = Math.floor(c / 4), k = c % 4;
  const l = (32 + 2 * e + 2 * i - h - k) % 7, m = Math.floor((a + 11 * h + 22 * l) / 451);
  const n = h + l - 7 * m + 114;
  return `${annee}-${String(Math.floor(n / 31)).padStart(2, "0")}-${String((n % 31) + 1).padStart(2, "0")}`;
}

const cacheFeries = new Map();
export function joursFeries(annee) {
  if (!cacheFeries.has(annee)) {
    const p = paques(annee);
    cacheFeries.set(annee, new Map([
      [`${annee}-01-01`, "Jour de l'an"], [ajouterJours(p, 1), "Lundi de Pâques"],
      [`${annee}-05-01`, "Fête du travail"], [`${annee}-05-08`, "8 mai 1945"],
      [`${annee}-05-22`, "Abolition de l'esclavage"], [ajouterJours(p, 39), "Ascension"],
      [ajouterJours(p, 50), "Lundi de Pentecôte"], [`${annee}-07-14`, "Fête nationale"],
      [`${annee}-08-15`, "Assomption"], [`${annee}-11-01`, "Toussaint"],
      [`${annee}-11-11`, "Armistice"], [`${annee}-12-25`, "Noël"],
    ]));
  }
  return cacheFeries.get(annee);
}
export const ferie = (jour) => joursFeries(Number(jour.slice(0, 4))).get(jour) || "";
