// Calculs du pointage : fonctions pures (aucun accès à Firestore), testées dans calcul.test.js.
// Les minutes restent exactes : l'arrondi ne se fait qu'à l'affichage.
import { MINUTE, HEURE, enMs, jourMq, heureMq, debutJourMs, ajouterJours, fmtDuree } from "./tempsMq";

export const ECART_RETARD_MS = 10 * MINUTE;   // au-delà : « envoyé en retard », heure du téléphone retenue
export const DOUBLON_MS = 2 * MINUTE;         // même type et même nature à moins de 2 min : doublon ignoré
// Entrée d'un jour précédent : appariée à une sortie à moins de 10 h (travail de nuit), et encore
// « en poste » au plus 10 h et au plus tard jusqu'à 6 h le lendemain (fin de la nuit, § 4.4)
export const EN_COURS_MAX_MS = 10 * HEURE;
export const FIN_NUIT_MS = 6 * HEURE;

// ── Nature d'un pointage (retours du 09/12/2026 : trois boutons) ──────────────────
// Le champ type (entree/sortie) reste celui du calcul ; nature dit lequel des boutons a servi.
export const NATURES = {
  debut: { type: "entree", label: "Début de journée" },
  pause: { type: "sortie", label: "Pause" },
  reprise: { type: "entree", label: "Fin de pause" },
  fin: { type: "sortie", label: "Fin de journée" },
};
export const ORDRE_NATURES = ["debut", "pause", "reprise", "fin"];

// Nature d'un pointage si elle est connue et cohérente avec son type, sinon null (pointages
// créés avant le 09/12/2026 : une entrée sans nature vaut une reprise, une sortie une pause)
export const natureDe = (p) => (p && NATURES[p.nature] && NATURES[p.nature].type === p.type ? p.nature : null);

// Entrée qui ouvre une journée (pour le lieu) : début de journée, ou entrée ancienne sans nature
export const estDebut = (p) => !p.annule && p.type === "entree" && natureDe(p) !== "reprise";

// « début de journée », « pause », « fin de pause », « fin de journée » ; anciens : « début », « arrêt »
export function libelleNature(p) {
  const n = natureDe(p);
  if (n) return NATURES[n].label.toLowerCase();
  return p && p.type === "entree" ? "début" : "arrêt";
}

// ── Lieu du « Début de journée » et de la « Fin de journée » (décisions du 09/12/2026) ──
// Obligatoire sur chaque début et chaque fin de journée créés (pointage direct, oubli déclaré,
// ajout et correction de l'admin) : un dépôt, ou la dérogation avec son motif. Jamais sur une pause
// ni une fin de pause. Les anciens pointages sans lieu restent lisibles.
export const NATURES_AVEC_LIEU = ["debut", "fin"];
export const lieuRequis = (nature) => NATURES_AVEC_LIEU.includes(nature);
export const LIEUX = [
  { code: "depot-kerlys", label: "Dépôt Kerlys" },
  { code: "depot-dillon3000", label: "Dépôt Dillon 3000" },
  { code: "derogation", label: "Dérogation" },
];
export const DEPOTS = LIEUX.filter((l) => l.code !== "derogation");
// labelFin : libellé pour une fin de journée (le code reste le même)
export const MOTIFS_DEROGATION = [
  { code: "chantier", label: "Départ direct chantier", labelFin: "Fin sur un chantier" },
  { code: "cfa", label: "CFA" },
  { code: "fournisseur", label: "Fournisseur" },
  { code: "autre", label: "Autre" },
];
// « Départ direct chantier » au début, « Fin sur un chantier » à la fin
export const labelMotif = (m, nature) => (nature === "fin" && m.labelFin ? m.labelFin : m.label);
export const TEXTE_MIN = 3;
export const TEXTE_MAX = 200;

// Longueur en caractères (comme size() dans les règles Firestore), pas en unités UTF-16
export const longueur = (s) => Array.from(s || "").length;

// Motif libre d'un oubli déclaré (cas 2 des règles) ou d'un ajout / d'une correction de l'admin
// (cas 3) : FACULTATIF pour tous les rôles et toutes les natures (décision du 09/12/2026). Vide, la
// clé motif n'est pas écrite ; sinon 300 caractères au plus (motifOk(motif, 1)), au-delà coupé (les
// champs sont déjà limités à 300). Le motif de la dérogation (« Je ne suis pas au dépôt ») reste
// obligatoire : validerLieu.
export const MOTIF_MAX = 300;
export const motifFacultatif = (m) => Array.from(String(m || "").trim()).slice(0, MOTIF_MAX).join("").trim();

// Vérifie le choix du lieu. Renvoie les seuls champs à écrire dans le pointage.
export function validerLieu({ lieu, motifDerogation, motifDerogationTexte } = {}) {
  if (!LIEUX.some((l) => l.code === lieu)) return { ok: false, erreur: "Choisis ton dépôt." };
  if (lieu !== "derogation") return { ok: true, champs: { lieu } };
  if (!MOTIFS_DEROGATION.some((m) => m.code === motifDerogation)) {
    return { ok: false, erreur: "Dis pourquoi tu n'es pas au dépôt." };
  }
  if (motifDerogation !== "autre") return { ok: true, champs: { lieu, motifDerogation } };
  const texte = (motifDerogationTexte || "").trim();
  if (longueur(texte) < TEXTE_MIN) return { ok: false, erreur: `Précise le motif (${TEXTE_MIN} caractères au moins).` };
  if (longueur(texte) > TEXTE_MAX) return { ok: false, erreur: `Motif trop long (${TEXTE_MAX} caractères au plus).` };
  return { ok: true, champs: { lieu, motifDerogation, motifDerogationTexte: texte } };
}

// « Dépôt Kerlys », « Dérogation : CFA », « Dérogation : rdv chez le comptable » ; pour une fin de
// journée, « Dérogation : Fin sur un chantier »
export function libelleLieu(p) {
  const l = LIEUX.find((x) => x.code === p?.lieu);
  if (!l) return "";
  if (p.lieu !== "derogation") return l.label;
  if (p.motifDerogation === "autre" && p.motifDerogationTexte) return `Dérogation : ${p.motifDerogationTexte}`;
  const m = MOTIFS_DEROGATION.find((x) => x.code === p.motifDerogation);
  return m ? `Dérogation : ${labelMotif(m, natureDe(p))}` : "Dérogation";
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

// Entrées et sorties triées, avec heure retenue, jour (Martinique), nature (null si inconnue)
// et annulation éventuelle.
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
    liste.push({ ...d, nature: natureDe(d), ms, badge, jourRetenu: jourMq(ms), annule: !!a, motifAnnulation: a ? a.motif || "" : "" });
  });
  return liste.sort((x, y) => x.ms - y.ms);
}

// Pointage encore « en cours » la nuit qui suit le jour de sa période (par défaut, son propre
// jour) : 10 h au plus, et au plus tard 6 h le lendemain
function nuitEnCours(p, now, jour = p.jourRetenu) {
  return now - p.ms < EN_COURS_MAX_MS && now < debutJourMs(ajouterJours(jour, 1)) + FIN_NUIT_MS;
}
// En cours maintenant : le jour même de sa période, ou la nuit qui suit
const enCoursA = (p, jour, now) => now != null && (jour === jourMq(now) || nuitEnCours(p, now, jour));
// Pointage qui suit une sortie dans la même journée ou la même nuit (10 h après au plus)
const memeNuit = (s, p) => s.jourRetenu === p.jourRetenu || p.ms - s.ms <= EN_COURS_MAX_MS;

// Périodes : chaque entrée est appariée à la sortie suivante. Une période qui passe minuit
// reste rattachée au jour de son début, si elle dure 10 h au plus : au-delà, l'entrée oubliée
// d'un jour précédent ne ferme pas sur la sortie d'un autre jour (deux anomalies à corriger).
// Une « Fin de pause » après minuit, pendant une pause encore en cours la nuit, continue la nuit :
// sa période est rattachée au jour de la période d'avant (un seul total, repos compté depuis la fin).
// « Fin de journée » pendant une pause : la journée s'est arrêtée au début de la pause. La
// période finie par la pause est requalifiée (champ requalifiee), sans temps ajouté ni anomalie.
// Anomalies : doublon, entrée en double, sortie sans entrée, journée non close, pause non close
// (pause suivie ni d'une fin de pause ni d'une fin de journée : aucune minute ajoutée, signalée
// pour que le salarié déclare l'heure ; les sorties anciennes sans nature n'en sont pas).
// dernier : dernier pointage retenu (ni annulé, ni doublon, ni en anomalie).
export function construirePeriodes(liste, maintenantMs = null) {
  const periodes = [];
  const anomalies = [];
  let ouverte = null;       // entrée qui attend sa sortie
  let jourOuverte = null;   // jour de sa période
  let pause = null;         // { p, jour } : pause qui attend sa fin de pause ou sa fin de journée
  let precedent = null;
  const signaler = (type, p, jour = p.jourRetenu) => anomalies.push({ type, jour, ms: p.ms, pointage: p });
  // Sortie « fin » juste après une pause (ou une sortie ancienne sans nature) : requalification
  const requalifie = (p) => p.nature === "fin" && precedent && precedent.type === "sortie" && precedent.nature !== "fin"
    && memeNuit(precedent, p);

  for (const p of liste) {
    if (p.annule) continue;
    if (precedent && precedent.type === p.type && precedent.nature === p.nature && p.ms - precedent.ms < DOUBLON_MS) {
      signaler("doublon", p);
      continue;
    }
    const derniere = periodes[periodes.length - 1];
    if (p.type === "entree") {
      if (ouverte && jourOuverte === p.jourRetenu) { signaler("entree-en-double", p); continue; }
      if (ouverte) signaler("non-close", ouverte, jourOuverte);
      if (pause) {
        // Fermée par une fin de pause de la même nuit, ou par un début déclaré le même jour
        const close = p.nature === "debut" ? p.jourRetenu === pause.p.jourRetenu : memeNuit(pause.p, p);
        if (!close) signaler("pause-non-close", pause.p, pause.jour);
      }
      const nuit = !ouverte && pause && p.nature === "reprise" && derniere && derniere.fin === pause.p
        && derniere.jour !== p.jourRetenu && nuitEnCours(pause.p, p.ms, derniere.jour);
      pause = null;
      ouverte = p;
      jourOuverte = nuit ? derniere.jour : p.jourRetenu;
    } else if (!ouverte && requalifie(p)) {
      if (derniere && derniere.fin === precedent) derniere.requalifiee = p;
      pause = null;
    } else if (!ouverte) {
      signaler("sortie-sans-entree", p);
      continue;
    } else if (jourOuverte !== p.jourRetenu && p.ms - ouverte.ms > EN_COURS_MAX_MS) {
      signaler("non-close", ouverte, jourOuverte);
      signaler("sortie-sans-entree", p);
      ouverte = null;
      continue;
    } else {
      periodes.push({ jour: jourOuverte, debut: ouverte, fin: p, debutMs: ouverte.ms, finMs: p.ms, ms: p.ms - ouverte.ms, enCours: false });
      if (p.nature === "pause") pause = { p, jour: jourOuverte };
      ouverte = null;
    }
    precedent = p;
  }

  let enCours = null;
  const now = maintenantMs;
  if (ouverte) {
    if (enCoursA(ouverte, jourOuverte, now)) {
      enCours = { jour: jourOuverte, debut: ouverte, fin: null, debutMs: ouverte.ms, finMs: Math.max(now, ouverte.ms), ms: Math.max(0, now - ouverte.ms), enCours: true };
      periodes.push(enCours);
    } else {
      signaler("non-close", ouverte, jourOuverte);
    }
  }
  // Pause en cours (le jour même, ou la nuit) : rien à signaler encore
  if (pause && !enCoursA(pause.p, pause.jour, now)) signaler("pause-non-close", pause.p, pause.jour);
  anomalies.sort((a, b) => a.ms - b.ms);
  return { periodes, anomalies, enCours, dernier: precedent };
}

// « Fin de journée » déclarée à l'instant ms : début de la pause qu'elle requalifierait (la
// journée s'arrête alors au début de cette pause, l'heure déclarée ne compte pas), sinon null
export function finRequalifiee(docs, ms, maintenantMs = null) {
  const essai = { id: "essai-fin", type: "sortie", nature: "fin", source: "oubli", heureMs: ms };
  const { periodes } = construirePeriodes(preparer([...docs.filter((d) => d.id !== essai.id), essai]), maintenantMs);
  const p = periodes.find((x) => x.requalifiee && x.requalifiee.id === essai.id);
  return p ? p.finMs : null;
}

// Une journée affichée en segments : un segment va d'un début de journée à une fin de journée,
// et l'écart entre deux périodes d'un même segment est une pause. Un segment se ferme sur une
// « fin » (ou une pause requalifiée), ou quand la période suivante commence par un « début ».
// Pointages anciens sans nature : chaque écart est une pause, comme avant.
export function segmentsJour(periodes) {
  const segments = [];
  let s = null;
  let prec = null;
  periodes.slice().sort((a, b) => a.debutMs - b.debutMs).forEach((p) => {
    const coupe = !s || (prec.fin && prec.fin.nature === "fin") || prec.requalifiee || p.debut.nature === "debut";
    if (coupe) {
      s = { debutMs: p.debutMs, finMs: p.finMs, enCours: p.enCours, pauses: [] };
      segments.push(s);
    } else {
      s.pauses.push({ debutMs: prec.finMs, finMs: p.debutMs });
      s.finMs = p.finMs;
      s.enCours = p.enCours;
    }
    prec = p;
  });
  return segments;
}

// « 7:42–16:10, pause 12:05–12:40 » ; plusieurs segments séparés par « · » ; enPause : la
// journée est en pause en ce moment (dernier segment)
export function libelleSegments(segments, enPause = false) {
  return segments.map((s, i) => {
    const fin = s.enCours ? "en cours" : heureMq(s.finMs);
    const pauses = s.pauses.map((pa) => `, pause ${heureMq(pa.debutMs)}–${heureMq(pa.finMs)}`).join("");
    const enCoursPause = enPause && i === segments.length - 1 ? ", en pause" : "";
    return `${heureMq(s.debutMs)}–${fin}${pauses}${enCoursPause}`;
  }).join(" · ");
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
  const { periodes, anomalies, enCours, dernier } = construirePeriodes(pointages, maintenantMs);
  const jours = new Map();
  const jourDe = (jour) => {
    if (!jours.has(jour)) jours.set(jour, { jour, pointages: [], periodes: [], anomalies: [], alertes: [], minutes: 0 });
    return jours.get(jour);
  };
  pointages.forEach((p) => jourDe(p.jourRetenu).pointages.push(p));
  periodes.forEach((p) => { const j = jourDe(p.jour); j.periodes.push(p); j.minutes += p.ms / MINUTE; });
  anomalies.forEach((a) => jourDe(a.jour).anomalies.push(a));
  // 1er début du jour (porte le lieu) : une fin de pause après minuit appartient à la nuit d'avant
  jours.forEach((j) => { j.premiereEntree = j.pointages.find(estDebut) || null; });
  ajouterAlertes(jours, periodes, mineur ? SEUILS.mineur : SEUILS.normal);
  return { pointages, periodes, anomalies, enCours, dernier, jours };
}

// ── Journée de rattachement (carte du salarié et écran admin) ────────────────────
// Un pointage appartient à la journée de sa période (début, fin, ou fin de journée qui requalifie
// une pause), sinon à celle de son anomalie, sinon à son propre jour : une fin de nuit après minuit
// reste avec sa nuit. Un pointage annulé suit celui qui le remplace (correction de l'admin), sinon
// il garde la journée qu'il aurait sans l'annulation : l'original barré reste avec sa nuit.
const cacheRattachements = new WeakMap();
function rattacher(m, { periodes, anomalies }) {
  periodes.forEach((p) => [p.debut, p.fin, p.requalifiee].forEach((x) => { if (x) m.set(x.id, p.jour); }));
  anomalies.forEach((a) => { if (!m.has(a.pointage.id)) m.set(a.pointage.id, a.jour); });
}
function rattachements(analyse) {
  if (cacheRattachements.has(analyse)) return cacheRattachements.get(analyse);
  const m = new Map();
  rattacher(m, analyse);
  const remplacant = new Map();
  analyse.pointages.forEach((q) => { if (typeof q.remplace === "string" && !remplacant.has(q.remplace)) remplacant.set(q.remplace, q); });
  const sansAnnulation = (p) => {
    const s = new Map();
    rattacher(s, construirePeriodes(analyse.pointages.map((x) => (x.id === p.id ? { ...x, annule: false } : x))));
    return s.has(p.id) ? s.get(p.id) : p.jourRetenu;
  };
  const jourAnnule = (p, vus) => {
    if (m.has(p.id)) return m.get(p.id);
    const q = remplacant.get(p.id);
    let jour;
    if (q && !vus.has(q.id)) {
      vus.add(q.id);
      jour = q.annule ? jourAnnule(q, vus) : (m.has(q.id) ? m.get(q.id) : q.jourRetenu);
    } else {
      jour = sansAnnulation(p);
    }
    m.set(p.id, jour);
    return jour;
  };
  analyse.pointages.forEach((p) => { if (p.annule) jourAnnule(p, new Set([p.id])); });
  cacheRattachements.set(analyse, m);
  return m;
}

// Journée à laquelle appartient un pointage de l'analyse
export function journeeDe(analyse, p) {
  const m = rattachements(analyse);
  return m.has(p.id) ? m.get(p.id) : p.jourRetenu;
}

// Pointages d'une journée, annulés compris
export const pointagesJournee = (analyse, jour) => analyse.pointages.filter((p) => journeeDe(analyse, p) === jour);

// Journée en cours : celle de la période ou de la pause en cours (une nuit commencée la veille le
// reste), sinon aujourd'hui. Une nuit finie après minuit le reste jusqu'à 6 h (fin de la nuit, comme
// pour une nuit en cours), tant que rien n'est pointé aujourd'hui.
export function journeeEnCours(analyse, ep, maintenantMs) {
  const auj = jourMq(maintenantMs);
  if (ep.etat === "en-poste") return analyse.enCours.jour;
  if (ep.etat === "en-pause") return ep.periode ? ep.periode.jour : ep.pause.jourRetenu;
  if (maintenantMs >= debutJourMs(auj) + FIN_NUIT_MS) return auj;
  const veille = ajouterJours(auj, -1);
  const nuit = analyse.periodes.some((p) => p.jour === veille && jourMq(p.finMs) === auj);
  return nuit && pointagesJournee(analyse, auj).length === 0 ? veille : auj;
}

// ── Un seul début et une seule fin par journée (décision du 09/12/2026) ──────────
// Journée au sens de journeeDe : une nuit commencée la veille reste la journée de la veille. Un
// pointage annulé ne compte pas. Les anciennes données en double restent lisibles (le calcul ne
// change pas) : seule la création d'un 2e début ou d'une 2e fin est refusée.

// Début (ou fin) de journée non annulé d'une journée, sinon null (le 1er, si d'anciennes données
// en ont plusieurs)
export const dejaPointe = (analyse, jour, nature) =>
  pointagesJournee(analyse, jour).find((p) => !p.annule && natureDe(p) === nature) || null;

// Un début ou une fin de journée à l'instant ms tomberait-il dans une journée qui en a déjà un ?
// Journée calculée comme à l'affichage, en ajoutant le pointage à l'essai. ignorerId : pointage
// corrigé par l'admin (il sera annulé dans le même batch). { jour, pointage } ou null.
// Les deux calculs (avec et sans l'essai) sont consultés : un pointage existant peut changer de
// journée quand l'essai est ajouté (une fin d'après minuit devenue « sortie sans entrée »).
export function dejaDansJournee(docs, nature, ms, { ignorerId = null, maintenantMs = null, source = "admin" } = {}) {
  if (!lieuRequis(nature) || !Number.isFinite(ms)) return null;
  const base = ignorerId ? [...docs, { id: `essai-annul-${ignorerId}`, type: "annulation", annule: ignorerId }] : docs;
  const essai = { id: "essai-unicite", type: NATURES[nature].type, nature, source, heureMs: ms };
  const sans = analyser(base, { maintenantMs });
  const avec = analyser([...base, essai], { maintenantMs });
  const p = avec.pointages.find((x) => x.id === essai.id);
  const jour = p ? journeeDe(avec, p) : jourMq(ms);
  const autre = (a) => pointagesJournee(a, jour).find((x) => x.id !== essai.id && !x.annule && natureDe(x) === nature);
  const t = autre(sans) || autre(avec);
  return t ? { jour, pointage: t } : null;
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

// État du salarié maintenant, pour les trois boutons :
//   en-poste   : « Pause » et « Fin de journée »
//   en-pause   : « Fin de pause » et « Fin de journée » (la journée s'arrête alors au début de la pause)
//   hors-poste : « Début de journée » (pas commencé aujourd'hui, ou journée terminée : voir
//                boutonsJournee, un seul début et une seule fin par journée)
// dejaCommence : un début existe déjà aujourd'hui (la carte ne rappelle plus de pointer).
// Une pause reste « en cours » le jour de sa période, ou la nuit qui suit (10 h au plus, jusqu'à
// 6 h le lendemain) ; ensuite, elle est signalée (pause-non-close) et on recommence.
export function etatPointage(analyse, maintenantMs) {
  const j = analyse.jours.get(jourMq(maintenantMs));
  const dejaCommence = !!(j && j.premiereEntree);
  if (analyse.enCours) return { etat: "en-poste", dejaCommence, periode: analyse.enCours, depuisMs: analyse.enCours.debutMs };
  const d = analyse.dernier;
  if (d && d.type === "sortie" && d.nature !== "fin") {
    const periode = analyse.periodes.find((p) => p.fin === d) || null;
    if (enCoursA(d, periode ? periode.jour : d.jourRetenu, maintenantMs)) {
      return { etat: "en-pause", dejaCommence, periode, pause: d, depuisMs: d.ms };
    }
  }
  return { etat: "hors-poste", dejaCommence };
}

// Boutons actifs dans un état : { debut, pause, reprise, fin }
export function boutonsActifs(etat) {
  return {
    debut: etat === "hors-poste",
    pause: etat === "en-poste",
    reprise: etat === "en-pause",
    fin: etat === "en-poste" || etat === "en-pause",
  };
}

// Boutons de la carte avec un seul début et une seule fin par journée (décision du 09/12/2026).
// Un nouveau « Début de journée » ouvre toujours la journée de son jour : grisé si aujourd'hui a déjà
// un début (journée terminée, ou cas rare d'un début sans fin hors poste : la carte renvoie au
// bureau plutôt que de proposer autre chose). « Fin de journée » ferme la journée en cours : grisé
// si elle a déjà une fin. debutPris, finPrise : le pointage qui bloque, pour le message.
export function boutonsJournee(analyse, ep, maintenantMs) {
  const b = boutonsActifs(ep.etat);
  const debutPris = b.debut ? dejaPointe(analyse, jourMq(maintenantMs), "debut") : null;
  const finPrise = b.fin ? dejaPointe(analyse, journeeEnCours(analyse, ep, maintenantMs), "fin") : null;
  return { ...b, debut: b.debut && !debutPris, fin: b.fin && !finPrise, debutPris, finPrise };
}

// Oublis des 7 derniers jours à signaler à l'ouverture
export function oublisRecents(analyse, maintenantMs) {
  const auj = jourMq(maintenantMs);
  const debut = ajouterJours(auj, -7);
  return analyse.anomalies
    .filter((a) => ["non-close", "sortie-sans-entree", "pause-non-close"].includes(a.type) && a.jour >= debut && a.jour < auj)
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
