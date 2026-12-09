// Heure de Martinique pour le pointage : UTC-4 toute l'année (pas d'heure d'été).
// Calcul à décalage fixe, indépendant du fuseau réglé sur le téléphone.
// Les règles Firestore font le même calcul (jourMq : on retire 4 h).

export const MINUTE = 60000;
export const HEURE = 60 * MINUTE;
export const JOUR = 24 * HEURE;
export const DECALAGE_MQ = 4 * HEURE;

const deux = (n) => String(n).padStart(2, "0");

// Instant en millisecondes : nombre, Date, Timestamp Firestore ou { seconds, nanoseconds }
export function enMs(x) {
  if (x == null) return null;
  if (typeof x === "number") return Number.isFinite(x) ? x : null;
  if (x instanceof Date) return x.getTime();
  if (typeof x.toMillis === "function") return x.toMillis();
  if (typeof x.seconds === "number") return x.seconds * 1000 + Math.floor((x.nanoseconds || 0) / 1e6);
  return null;
}

// Date « murale » de Martinique, lue avec les getters UTC
const mural = (ms) => new Date(enMs(ms) - DECALAGE_MQ);

// Jour AAAA-MM-JJ en Martinique
export function jourMq(x) {
  const d = mural(x);
  return `${d.getUTCFullYear()}-${deux(d.getUTCMonth() + 1)}-${deux(d.getUTCDate())}`;
}

// Heure H:MM en Martinique (« 7:42 »)
export function heureMq(x) {
  const d = mural(x);
  return `${d.getUTCHours()}:${deux(d.getUTCMinutes())}`;
}

// Heure HH:MM pour un champ <input type="time">
export function heureChamp(x) {
  const d = mural(x);
  return `${deux(d.getUTCHours())}:${deux(d.getUTCMinutes())}`;
}

// Instant de 0 h 00 (Martinique) d'un jour AAAA-MM-JJ
export function debutJourMs(jour) {
  const [a, m, j] = jour.split("-").map(Number);
  return Date.UTC(a, m - 1, j) + DECALAGE_MQ;
}

// Instant d'un jour AAAA-MM-JJ à une heure HH:MM (Martinique) ; null si l'heure est invalide
export function instantMq(jour, hhmm) {
  const m = /^(\d{1,2}):(\d{2})$/.exec(hhmm || "");
  if (!m || Number(m[1]) > 23 || Number(m[2]) > 59) return null;
  return debutJourMs(jour) + Number(m[1]) * HEURE + Number(m[2]) * MINUTE;
}

export function ajouterJours(jour, n) {
  const [a, m, j] = jour.split("-").map(Number);
  const d = new Date(Date.UTC(a, m - 1, j + n));
  return `${d.getUTCFullYear()}-${deux(d.getUTCMonth() + 1)}-${deux(d.getUTCDate())}`;
}

// 0 = lundi … 6 = dimanche
export function jourSemaine(jour) {
  const [a, m, j] = jour.split("-").map(Number);
  return (new Date(Date.UTC(a, m - 1, j)).getUTCDay() + 6) % 7;
}

export const lundiDe = (jour) => ajouterJours(jour, -jourSemaine(jour));

const JOURS_COURTS = ["lun.", "mar.", "mer.", "jeu.", "ven.", "sam.", "dim."];
const JOURS_LONGS = ["lundi", "mardi", "mercredi", "jeudi", "vendredi", "samedi", "dimanche"];
const MOIS = ["janvier", "février", "mars", "avril", "mai", "juin", "juillet", "août",
  "septembre", "octobre", "novembre", "décembre"];

const jm = (jour) => `${Number(jour.slice(8, 10))}/${Number(jour.slice(5, 7))}`;
// « lun. 7/12 »
export const libelleJour = (jour) => `${JOURS_COURTS[jourSemaine(jour)]} ${jm(jour)}`;
// « mardi 8/12 »
export const libelleJourLong = (jour) => `${JOURS_LONGS[jourSemaine(jour)]} ${jm(jour)}`;
// « décembre 2026 » pour un mois AAAA-MM
export const libelleMois = (mois) => `${MOIS[Number(mois.slice(5, 7)) - 1]} ${mois.slice(0, 4)}`;

// Mois AAAA-MM décalé de n mois
export function ajouterMois(mois, n) {
  const total = Number(mois.slice(0, 4)) * 12 + Number(mois.slice(5, 7)) - 1 + n;
  return `${Math.floor(total / 12)}-${deux((total % 12) + 1)}`;
}

// Écart de l'horloge du téléphone en minutes (positif : le téléphone avance), d'après l'en-tête
// Date d'une réponse du site, reçue entre t0 et t1 (heure du téléphone). Date est à la seconde
// près, d'où + 500 ms. L'en-tête Age est ignoré : Vercel date la réponse au moment de l'envoi,
// même quand elle sort de son cache (Age y vaut alors des heures). null si l'en-tête manque ou
// si l'aller-retour a pris plus de 5 s (mesure trop imprécise).
export const ALLER_RETOUR_MAX_MS = 5000;
export function ecartHorlogeMin(t0, t1, enteteDate) {
  const s = Date.parse(enteteDate || "");
  if (!Number.isFinite(s) || !(t1 >= t0) || t1 - t0 > ALLER_RETOUR_MAX_MS) return null;
  return Math.round(((t0 + t1) / 2 - (s + 500)) / MINUTE) || 0;
}

// Durée en minutes → « 4 h 35 », « 7 h », « 45 min » (arrondi à l'affichage seulement)
export function fmtDuree(minutes) {
  const t = Math.max(0, Math.round(minutes || 0));
  const h = Math.floor(t / 60);
  const m = t % 60;
  if (h === 0) return `${m} min`;
  return m === 0 ? `${h} h` : `${h} h ${deux(m)}`;
}
