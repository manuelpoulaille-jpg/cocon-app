// Absences des salariés (RH › Pointage, admin seul) : fonctions pures, sans accès à Firestore,
// testées dans absences.test.js. Congés, arrêt maladie, absence justifiée, absence injustifiée.
// Jours AAAA-MM-JJ (heure de Martinique), du et au inclus ; l'unité est la demi-journée.
// Jours ouvrés : du lundi au vendredi, hors fériés. Une absence n'est pas du temps de travail :
// elle est affichée à côté des heures, à titre indicatif (le cabinet de paie décide).
// Ce module n'importe jamais decompte.js (import circulaire) et n'est jamais lu par la carte du
// salarié : il ne voit que sa journée en cours.
import { ajouterJours, ajouterMois, jourSemaine, jourMq, libelleJour, enMs, fmtDuree } from "./tempsMq";
import { ferie, longueur } from "./calcul";

export const NATURES_ABSENCE = {
  conges: { label: "Congés", fond: "#e3edfb", texte: "#2E6FD8" },
  maladie: { label: "Arrêt maladie", fond: "#ece6fb", texte: "#5c35b4" },
  justifiee: { label: "Absence justifiée", fond: "#e1f5ee", texte: "#0e6b50" },
  injustifiee: { label: "Absence injustifiée", fond: "#fdecea", texte: "#c0392b" },
};
export const ORDRE_ABSENCES = ["conges", "maladie", "justifiee", "injustifiee"];        // boutons, totaux
export const PRIORITE_ABSENCES = ["maladie", "injustifiee", "justifiee", "conges"];     // demi-journée couverte 2 fois
export const AIDE_ABSENCE = {
  conges: "Congés payés. Un congé sans solde se note en « Absence justifiée », non payée.",
  maladie: "Dates de l'avis d'arrêt. Ne note jamais la maladie ni le diagnostic. Une prolongation se note avec « Prolonger ».",
  justifiee: "Événement familial, convocation, enfant malade, congé sans solde… Indique si elle est payée.",
  injustifiee: "Se note après coup. La retenue sur salaire est proportionnelle à l'absence (jamais d'amende) : c'est le cabinet de paie qui la calcule.",
};
export const MOTIF_PLANNING = "Absent";
export const PREFIXE_PLANNING = "rh-";
export const ABSENCE_MAX_JOURS = 366;      // contrôle de l'app (faute de frappe sur l'année)
export const FENETRE_JOURS = 399;          // règle : 400 jours (1 jour de marge)
export const NOTE_MIN = 3, NOTE_MAX = 200; // texteOk des règles
const MOTIF_MIN = 5, MOTIF_MAX = 300;      // motifOk(motif, 5) des règles, comme motifAdminOk
const DEBUTS = ["matin", "apres-midi"];
const FINS = ["midi", "soir"];
const MOMENTS = { journee: ["matin", "soir"], matin: ["matin", "midi"], "apres-midi": ["apres-midi", "soir"] };

const labelDe = (nature) => (NATURES_ABSENCE[nature] ? NATURES_ABSENCE[nature].label : "");
const rang = (nature) => PRIORITE_ABSENCES.indexOf(nature);

// ── Jours ────────────────────────────────────────────────────────────────────

// Date AAAA-MM-JJ qui existe (refuse le 31/11 et le 29/02/2026)
export const jourValide = (j) => typeof j === "string" && /^\d{4}-\d{2}-\d{2}$/.test(j) && ajouterJours(j, 0) === j;
export const jourOuvre = (jour) => jourSemaine(jour) < 5 && !ferie(jour);
// Vendredi de la semaine ; depuis un samedi ou un dimanche, le vendredi suivant
export function jusquaVendredi(jour) {
  const js = jourSemaine(jour);
  return ajouterJours(jour, js <= 4 ? 4 - js : 11 - js);
}
// Nombre de jours calendaires de du à au, inclus
const nbJours = (du, au) => Math.round((Date.parse(`${au}T00:00:00Z`) - Date.parse(`${du}T00:00:00Z`)) / 86400000) + 1;
const max = (a, b) => (a > b ? a : b);
const min = (a, b) => (a < b ? a : b);

// Demi-journées d'un jour couvertes par une absence (champs du, au, debut, fin)
export function parts(a, jour) {
  if (!a || jour < a.du || jour > a.au) return { matin: false, apresMidi: false };
  return { matin: jour > a.du || a.debut === "matin", apresMidi: jour < a.au || a.fin === "soir" };
}

// ── Lecture ──────────────────────────────────────────────────────────────────

// docs : [{ id, ...data }] de pointages/{sid}/absences. Renvoie { toutes, actives } :
// toutes : absences valides, avec annulation (barrée) et remplacement ; actives : sans les annulées.
// Un document mal formé est ignoré.
export function preparerAbsences(docs) {
  const annulations = new Map();
  (docs || []).forEach((d) => {
    if (d && d.type === "annulation" && typeof d.annule === "string") {
      annulations.set(d.annule, { motif: String(d.motif || ""), par: d.par || "", leMs: enMs(d.creeLe) });
    }
  });
  const toutes = [];
  (docs || []).forEach((d) => {
    if (!d || d.type !== "absence" || !NATURES_ABSENCE[d.nature]) return;
    if (!jourValide(d.du) || !jourValide(d.au) || d.du > d.au) return;
    if (!DEBUTS.includes(d.debut) || !FINS.includes(d.fin)) return;
    const annulation = annulations.get(d.id) || null;
    toutes.push({
      id: d.id, nature: d.nature, label: labelDe(d.nature), du: d.du, au: d.au, debut: d.debut, fin: d.fin,
      payee: typeof d.payee === "boolean" ? d.payee : null,
      note: typeof d.note === "string" ? d.note : "",
      remplace: typeof d.remplace === "string" ? d.remplace : null,
      par: d.par || "", creeLeMs: enMs(d.creeLe),
      annulee: !!annulation, annulation, remplaceePar: null,
    });
  });
  const parId = new Map(toutes.map((a) => [a.id, a]));
  toutes.forEach((a) => {
    const o = a.remplace ? parId.get(a.remplace) : null;
    if (o && !o.remplaceePar) o.remplaceePar = a.id;
  });
  toutes.sort((x, y) => x.du.localeCompare(y.du) || DEBUTS.indexOf(x.debut) - DEBUTS.indexOf(y.debut)
    || (x.creeLeMs ?? 0) - (y.creeLeMs ?? 0));
  return { toutes, actives: toutes.filter((a) => !a.annulee) };
}

// ── Occupation et décompte ───────────────────────────────────────────────────

// Absences qui couvrent un jour : [{ a, matin, apresMidi }], par priorité
export function absencesDuJour(actives, jour) {
  return (actives || [])
    .map((a) => ({ a, ...parts(a, jour) }))
    .filter((e) => e.matin || e.apresMidi)
    .sort((x, y) => rang(x.a.nature) - rang(y.a.nature));
}

// Chaque demi-journée revient à la 1re absence par priorité ; double : demi-journée couverte 2 fois
export function occupationDuJour(actives, jour) {
  const entrees = absencesDuJour(actives, jour);
  const m = entrees.filter((e) => e.matin);
  const am = entrees.filter((e) => e.apresMidi);
  return {
    matin: m.length ? m[0].a : null,
    apresMidi: am.length ? am[0].a : null,
    entrees,
    double: m.length > 1 || am.length > 1,
  };
}

// 0 si le jour n'est pas ouvré, sinon 0,5 par demi-journée occupée
export const fractionDuJour = (occ, jour) => (!occ || !jourOuvre(jour) ? 0 : (occ.matin ? 0.5 : 0) + (occ.apresMidi ? 0.5 : 0));

// Totaux en jours ouvrés sur [du, au] : chaque demi-journée vaut 0,5 et ne compte qu'une fois
export function totauxAbsences(actives, du, au) {
  const parNature = { conges: 0, maladie: 0, justifiee: 0, injustifiee: 0 };
  const touchent = (actives || []).filter((a) => a.du <= au && a.au >= du);
  let total = 0;
  if (touchent.length) {
    for (let jour = du; jour <= au; jour = ajouterJours(jour, 1)) {
      if (!jourOuvre(jour)) continue;
      const occ = occupationDuJour(touchent, jour);
      for (const a of [occ.matin, occ.apresMidi]) {
        if (a) { parNature[a.nature] += 0.5; total += 0.5; }
      }
    }
  }
  return { parNature, total };
}

// Jours ouvrés d'une absence seule, bornés à [du, au]
export function joursOuvresAbsence(a, du = a.du, au = a.au) {
  let n = 0;
  for (let jour = max(du, a.du), fin = min(au, a.au); jour <= fin; jour = ajouterJours(jour, 1)) {
    if (!jourOuvre(jour)) continue;
    const p = parts(a, jour);
    n += (p.matin ? 0.5 : 0) + (p.apresMidi ? 0.5 : 0);
  }
  return n;
}

// 1re absence active (autre que ignorerId) qui partage une demi-journée avec champs, sinon null.
// Le matin d'une absence et l'après-midi d'une autre, le même jour, ne se chevauchent pas.
export function chevauchement(actives, champs, ignorerId = null) {
  for (const a of actives || []) {
    if (a.id === ignorerId || a.du > champs.au || a.au < champs.du) continue;
    for (let jour = max(a.du, champs.du), fin = min(a.au, champs.au); jour <= fin; jour = ajouterJours(jour, 1)) {
      const x = parts(a, jour);
      const y = parts(champs, jour);
      if ((x.matin && y.matin) || (x.apresMidi && y.apresMidi)) return a;
    }
  }
  return null;
}

// ── Saisie du formulaire ─────────────────────────────────────────────────────
// s = { nature, du, au, moment ('journee' | 'matin' | 'apres-midi', si du == au),
//       apresMidiDebut, matinFin (si du != au), payee (booléen ou null), note }

export const SAISIE_ABSENCE_VIDE = { nature: "", du: "", au: "", moment: "journee", apresMidiDebut: false, matinFin: false, payee: null, note: "" };

export function saisieVersChamps(s) {
  if (s.du === s.au && MOMENTS[s.moment]) {
    const [debut, fin] = MOMENTS[s.moment];
    return { du: s.du, au: s.au, debut, fin };
  }
  return { du: s.du, au: s.au, debut: s.apresMidiDebut ? "apres-midi" : "matin", fin: s.matinFin ? "midi" : "soir" };
}

// Nouvelles dates du formulaire. Quand on passe d'un seul jour à plusieurs, ou l'inverse, les
// demi-journées choisies sont gardées : « Après-midi seulement » devient « Le premier jour, absent
// seulement l'après-midi » et « Matin seulement » « Le dernier jour, absent seulement le matin »
// (debut et fin ne changent pas). Pour revenir à un seul jour : la demi-journée du 1er jour s'il
// est gardé, sinon celle du dernier jour s'il est gardé, sinon la journée entière.
export function avecDates(s, du, au) {
  const unJourAvant = s.du === s.au;
  const unJour = du === au;
  if (unJourAvant === unJour) return { ...s, du, au };
  const { debut, fin } = saisieVersChamps(s);
  if (!unJour) return { ...s, du, au, apresMidiDebut: debut === "apres-midi", matinFin: fin === "midi" };
  let moment = "journee";
  if (du === s.du && debut === "apres-midi") moment = "apres-midi";
  else if (au === s.au && fin === "midi") moment = "matin";
  return { ...s, du, au, moment };
}

// Changement de « Du » : « Au » suit s'il est vide, plus tôt, ou si la saisie couvrait un seul jour
// (une absence d'un jour ne devient pas une période sans qu'on touche à « Au »)
export function choixDu(s, du) {
  const au = !s.au || s.au < du || s.au === s.du ? du : s.au;
  return avecDates(s, du, au);
}

export function saisieDepuisAbsence(a) {
  const unJour = a.du === a.au;
  let moment = "journee";
  if (unJour && a.debut === "matin" && a.fin === "midi") moment = "matin";
  if (unJour && a.debut === "apres-midi" && a.fin === "soir") moment = "apres-midi";
  return {
    nature: a.nature, du: a.du, au: a.au, moment,
    apresMidiDebut: !unJour && a.debut === "apres-midi", matinFin: !unJour && a.fin === "midi",
    payee: typeof a.payee === "boolean" ? a.payee : null, note: a.note || "",
  };
}

// « Prolonger » un arrêt maladie : le jour qui suit (journée entière), ou l'après-midi du même jour
// si l'arrêt finit à midi (apresMidiDebut : gardé si « Au » est ensuite repoussé)
export function prolongation(a) {
  const midi = a.fin === "midi";
  const jour = midi ? a.au : ajouterJours(a.au, 1);
  return { ...SAISIE_ABSENCE_VIDE, nature: a.nature, du: jour, au: jour, moment: midi ? "apres-midi" : "journee", apresMidiDebut: midi };
}

// L'absence champs couvre-t-elle toutes les demi-journées ouvrées de a ?
export function couvreEntierement(champs, a) {
  for (let jour = a.du; jour <= a.au; jour = ajouterJours(jour, 1)) {
    if (!jourOuvre(jour)) continue;
    const x = parts(a, jour);
    const y = parts(champs, jour);
    if ((x.matin && !y.matin) || (x.apresMidi && !y.apresMidi)) return false;
  }
  return true;
}

// Mois AAAA-MM touchés par [du, au], dans l'ordre
export function moisDeLaPeriode(du, au) {
  const l = [];
  for (let m = du.slice(0, 7); m <= au.slice(0, 7); m = ajouterMois(m, 1)) l.push(m);
  return l;
}

// ── Validation ───────────────────────────────────────────────────────────────

const motifOk = (m) => {
  const n = longueur(String(m || "").trim());
  return n >= MOTIF_MIN && n <= MOTIF_MAX;
};

// Saisie → { ok: false, erreur } ou { ok: true, champs, jours, avertissements }.
//   actives   : absences actives du salarié (chevauchement)
//   ignorerId : absence corrigée ; origine : absence corrigée (correction : motif obligatoire)
//   analyse   : analyse du journal (avertissement « heures pointées »)
export function validerAbsence(s, maintenantMs, { actives = [], ignorerId = null, origine = null, motif = "", analyse = null } = {}) {
  const auj = jourMq(maintenantMs);
  const nature = s.nature;
  if (!NATURES_ABSENCE[nature]) return { ok: false, erreur: "Choisis le type d'absence." };
  if (!jourValide(s.du)) return { ok: false, erreur: "Indique la date de début." };
  if (!jourValide(s.au)) return { ok: false, erreur: "Indique le dernier jour d'absence." };
  if (s.au < s.du) return { ok: false, erreur: "Le dernier jour est avant le premier." };
  const periode = saisieVersChamps(s);
  if (periode.du === periode.au && periode.debut === "apres-midi" && periode.fin === "midi") {
    return { ok: false, erreur: "Le même jour, l'absence ne peut pas commencer l'après-midi et finir le matin." };
  }
  if (nbJours(s.du, s.au) > ABSENCE_MAX_JOURS) return { ok: false, erreur: "Plus de 366 jours : enregistre l'absence en deux fois." };
  if (s.du < ajouterJours(auj, -FENETRE_JOURS)) return { ok: false, erreur: "Plus de 400 jours : trop ancien pour être noté ici." };
  if (s.au > ajouterJours(auj, FENETRE_JOURS)) return { ok: false, erreur: "Plus de 400 jours à l'avance : trop loin pour être noté ici." };
  if (nature === "injustifiee" && s.au > auj) {
    return { ok: false, erreur: "Une absence injustifiée se constate après coup : pas de date après aujourd'hui." };
  }
  if (nature === "justifiee" && typeof s.payee !== "boolean") return { ok: false, erreur: "Dis si l'absence justifiée est payée ou non." };
  const note = String(s.note || "").trim();
  if (note && (longueur(note) < NOTE_MIN || longueur(note) > NOTE_MAX)) {
    return { ok: false, erreur: "Note : 3 à 200 caractères (ou laisse vide)." };
  }
  const champs = {
    type: "absence", nature, ...periode,
    ...(nature === "justifiee" ? { payee: s.payee } : {}),
    ...(note ? { note } : {}),
  };
  const avertissements = [];
  const jours = joursOuvresAbsence(champs);
  if (jours === 0) {
    if (nature !== "maladie") return { ok: false, erreur: "Aucun jour ouvré dans cette période (samedi, dimanche ou jour férié)." };
    avertissements.push("Aucun jour ouvré dans cette période : l'arrêt est noté, il ne compte aucun jour d'absence.");
  }
  const c = chevauchement(actives, champs, ignorerId);
  if (c) {
    if (nature === "maladie" && c.nature === "conges") {
      // Les jours couverts par l'arrêt ne sont pas décomptés des congés. « Corriger » ne peut pas
      // laisser une période vide : des congés entièrement couverts s'annulent.
      if (couvreEntierement(champs, c)) {
        return {
          ok: false,
          erreur: `Arrêt maladie pendant des congés : l'arrêt couvre tous les congés « ${libelleAbsence(c)} ». Annule-les d'abord avec « Annuler » (ils ne sont pas décomptés), puis note l'arrêt.`,
        };
      }
      const milieu = c.du < champs.du && c.au > champs.au;
      return {
        ok: false,
        erreur: "Arrêt maladie pendant des congés : raccourcis d'abord les congés avec « Corriger » (les jours couverts par l'arrêt ne sont pas décomptés des congés), puis note l'arrêt."
          + (milieu ? " Les congés qui restent après l'arrêt se notent ensuite à part." : ""),
      };
    }
    return { ok: false, erreur: `Déjà noté sur ces dates : « ${libelleAbsence(c)} ». Corrige-la ou annule-la d'abord.` };
  }
  if (origine) {
    if (!motifOk(motif)) return { ok: false, erreur: "Motif obligatoire : 5 à 300 caractères." };
    const pareil = origine.nature === champs.nature && origine.du === champs.du && origine.au === champs.au
      && origine.debut === champs.debut && origine.fin === champs.fin
      && (typeof origine.payee === "boolean" ? origine.payee : null) === (typeof champs.payee === "boolean" ? champs.payee : null)
      && (origine.note || "") === (champs.note || "");
    if (pareil) return { ok: false, erreur: "Rien n'a changé : modifie le type, les dates, « Payée ? » ou la note." };
  }
  if (analyse && analyse.jours) {
    const pointes = [];
    for (let jour = champs.du; jour <= champs.au && pointes.length < 3; jour = ajouterJours(jour, 1)) {
      const p = parts(champs, jour);
      const j = analyse.jours.get(jour);
      if (p.matin && p.apresMidi && j && j.minutes > 0) pointes.push(`${libelleJour(jour)} (${fmtDuree(j.minutes)})`);
    }
    if (pointes.length) {
      avertissements.push(`Des heures sont pointées pendant cette absence : ${pointes.join(", ")}. Vérifie le pointage ou les dates.`);
    }
  }
  return { ok: true, champs, jours, avertissements };
}

// ── Documents écrits (champs exacts des règles) ──────────────────────────────
// fb : { serveur: serverTimestamp }

export function documentAbsence(v, uid, fb, remplace = null) {
  return { ...v.champs, par: uid, creeLe: fb.serveur(), ...(remplace ? { remplace } : {}) };
}
// id « annul-<id visé> » (idAnnulation de decompte.js)
export function documentAnnulationAbsence(a, motif, uid, fb) {
  return { type: "annulation", annule: a.id, motif: String(motif || "").trim(), par: uid, creeLe: fb.serveur() };
}

// ── Copie pour le planning (indispos/rh-<id>, lue par toute l'équipe) ────────
// Motif neutre « Absent » quel que soit le type : l'équipe ne voit jamais le type.
export const idPlanning = (aid) => `${PREFIXE_PLANNING}${aid}`;
export const estCopiePlanning = (i) => typeof i?.id === "string" && i.id.startsWith(PREFIXE_PLANNING);
// Pour un technicien seulement, et pas pour une demi-journée isolée (le planning bloque la journée)
export const versPlanning = (salarie, champs) => !!salarie && salarie.role === "technicien"
  && !(champs.du === champs.au && (champs.debut === "apres-midi" || champs.fin === "midi"));
export const nomPlanning = (prenom) => String(prenom || "").trim().split(/\s+/)[0];
export function documentPlanning(prenom, champs) {
  return { techNom: nomPlanning(prenom), dateDebut: champs.du, dateFin: champs.au, motif: MOTIF_PLANNING };
}

// ── Libellés ─────────────────────────────────────────────────────────────────

// « mar. 15/12 », « mar. 15/12 matin », « lun. 14/12 après-midi → mer. 16/12 matin »
export function libellePeriode(a) {
  if (a.du === a.au) {
    if (a.debut === "matin" && a.fin === "midi") return `${libelleJour(a.du)} matin`;
    if (a.debut === "apres-midi") return `${libelleJour(a.du)} après-midi`;
    return libelleJour(a.du);
  }
  return `${libelleJour(a.du)}${a.debut === "apres-midi" ? " après-midi" : ""} → ${libelleJour(a.au)}${a.fin === "midi" ? " matin" : ""}`;
}
// « Congés · lun. 14/12 → ven. 18/12 »
export const libelleAbsence = (a) => `${labelDe(a.nature)} · ${libellePeriode(a)}`;
// Partie d'un jour : « » (journée), « (matin) », « (après-midi) »
export const libellePartie = (e) => (e.matin && e.apresMidi ? "" : e.matin ? "(matin)" : "(après-midi)");
// « Congés », « Congés (matin) », « Absence justifiée (matin) · Congés (après-midi) »
export function libelleDuJour(entrees) {
  return (entrees || []).slice()
    .sort((x, y) => (x.matin ? 0 : 1) - (y.matin ? 0 : 1))
    .map((e) => [labelDe(e.a.nature), libellePartie(e)].filter(Boolean).join(" "))
    .join(" · ");
}
// « 0 j », « ½ j », « 1 j », « 2 j ½ »
export function fmtJours(n) {
  const entier = Math.floor(n);
  const demi = n - entier >= 0.5;
  if (entier === 0) return demi ? "½ j" : "0 j";
  return `${entier} j${demi ? " ½" : ""}`;
}
// « 1 », « 0,5 », « 2,5 »
export const nombreCsv = (n) => String(Math.round(n * 2) / 2).replace(".", ",");
// « 5 j ouvrés », « 1 j ouvré », « ½ j ouvré » ; en CSV « 2,5 j ouvrés »
export const libelleJoursOuvres = (n, { csv = false } = {}) => `${csv ? `${nombreCsv(n)} j` : fmtJours(n)} ouvré${n > 1 ? "s" : ""}`;
// « Congés 2 j · Arrêt maladie 1 j ½ » ; en CSV « Congés 2 j · Arrêt maladie 1,5 j » ; "" si rien
export function libelleTotaux(t, { csv = false } = {}) {
  if (!t || !(t.total > 0)) return "";
  return ORDRE_ABSENCES.filter((n) => t.parNature[n] > 0)
    .map((n) => `${labelDe(n)} ${csv ? `${nombreCsv(t.parNature[n])} j` : fmtJours(t.parNature[n])}`)
    .join(" · ");
}

// Ligne « Aujourd'hui » : jamais le type (l'écran peut se lire par-dessus l'épaule)
export function etatAbsent(occ, jour) {
  if (!occ) return "";
  if (occ.matin && occ.apresMidi) {
    const m = occ.matin;
    return m.au > jour ? `Absent jusqu'au ${libelleJour(m.au)}${m.fin === "midi" ? " matin" : ""}` : "Absent aujourd'hui";
  }
  if (occ.matin) return "Absent le matin";
  if (occ.apresMidi) return "Absent l'après-midi";
  return "";
}
