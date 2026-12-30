// Contrôle de zone au pointage (décisions du 10/12/2026, annexe C du plan, version simplifiée) :
// fonctions pures, sans Firestore ni GPS, testées dans zone.test.js.
//   - Désactivé par défaut ; l'admin l'active dans RH › Pointage (« Contrôle de zone »).
//   - Techniciens seulement (rôle 'technicien'), pointage direct (source 'app') d'un « Début de
//     journée » ou d'une « Fin de journée » déclaré à un dépôt dont la zone est réglée.
//   - Après relecture (10/12/2026) : seulement pour un technicien dont la fiche users porte la date
//     de remise de la note d'information (noteZoneLe, posée par l'admin) ; jamais pour une « Fin de
//     journée » appuyée pendant une pause (la journée s'arrête au début de la pause).
//   - Jamais bloquant : le pointage est enregistré d'abord, puis UN SEUL relevé de position.
//   - La distance est calculée dans le téléphone. Latitude, longitude, distance et précision du
//     relevé ne sont jamais stockées ni envoyées : seul le statut part (dans, hors, incertain,
//     refus, indispo), dans pointages/{sid}/zones/{id du pointage}, gardé 2 mois.
//   - Les centres des dépôts sont dans Firestore (config/pointageZone), jamais dans le code.
import { jourMq, heureMq, ajouterJours } from "./tempsMq";
import { DEPOTS, NATURES, libelleNature } from "./calcul";

// ── Réglages ─────────────────────────────────────────────────────────────────

export const ZONES = DEPOTS.map((d) => d.code);   // 'depot-kerlys', 'depot-dillon3000'
export const NATURES_ZONE = ["debut", "fin"];
export const RAYON_DEFAUT_M = 150;
export const RAYON_MIN_M = 50;
export const RAYON_MAX_M = 500;
// Relevé du technicien : au-delà de 150 m de précision, le résultat est « imprécis »
export const PRECISION_MAX_M = 150;
// « Mesurer ici » (admin, au dépôt) : ~15 s de relevés, refusé si la précision reste > 50 m
export const MESURE_DUREE_MS = 15000;
export const PRECISION_MESURE_MAX_M = 50;
// Contrôle de vraisemblance : la Martinique
export const BORNES_MQ = Object.freeze({ latMin: 14.3, latMax: 14.95, lngMin: -61.3, lngMax: -60.75 });
// Un seul relevé, jamais de suivi : getCurrentPosition avec ces options, jamais watchPosition
export const OPTIONS_RELEVE = Object.freeze({ enableHighAccuracy: true, timeout: 20000, maximumAge: 0 });
// Sans réponse du téléphone 30 s après le pointage (fenêtre d'autorisation restée ouverte…) :
// « indisponible ». Un relevé commencé ou une réponse arrivée plus de 30 s (horloge du téléphone)
// après l'heure du pointage, ou une app passée en arrière-plan entre l'appui et la fin du relevé
// (même pendant la relecture du réglage), donne « indisponible » : téléphone mis en veille, la
// position ne serait plus celle du pointage (relecture du 11/12/2026).
export const GARDE_RELEVE_MS = 30000;
// Réglage relu sur le serveur juste après le pointage : 3 s au plus, sinon le dernier connu
export const DELAI_REGLAGE_MS = 3000;
// Un résultat n'est accepté par les règles que 7 jours au plus après son pointage (heure du serveur) ;
// au-delà, il sort de la file du téléphone sans être envoyé
export const FENETRE_RESULTAT_J = 7;
// Conservation des résultats : 2 mois (62 jours)
export const CONSERVATION_JOURS = 62;

export const STATUTS = ["dans", "hors", "incertain", "refus", "indispo"];
export const NON_VERIFIES = ["incertain", "refus", "indispo"];
export const SEUIL_NON_VERIFIES = 3;   // « position non vérifiée 3 fois ou plus ce mois »

// ── Libellés ─────────────────────────────────────────────────────────────────

export const libelleDepot = (code) => (DEPOTS.find((d) => d.code === code) || { label: "dépôt" }).label;

// Écran du technicien, après le pointage
export const TEXTE_VERIFICATION = "📍 Vérification de la position…";
export function texteResultat(statut, lieu) {
  const depot = libelleDepot(lieu);
  switch (statut) {
    case "dans": return `📍 Au ${depot}`;
    case "hors": return `📍 Hors de la zone du ${depot} : c'est signalé à la direction. Une erreur ? Préviens la direction.`;
    case "incertain": return "📍 Position imprécise : non vérifiée";
    case "refus": return "📍 Position refusée : non vérifiée";
    default: return "📍 Position indisponible";
  }
}
// Aide courte, sous « Position refusée » et sous « Position imprécise » (sans « Position exacte »,
// l'iPhone donne une position à plusieurs kilomètres près). Chemin d'iOS 16 et plus.
export const AIDE_IPHONE = "Sur iPhone : Réglages › Confidentialité et sécurité › Service de localisation › Sites Safari : « Lorsque l'app est active » et « Position exacte ».";
export const STATUTS_AIDE = ["refus", "incertain"];
export const MENTION_ZONE = "Au début et à la fin de journée au dépôt, l'app vérifie une seule fois ta position. Seul le résultat (au dépôt ou non) est gardé, 2 mois.";

// Écran admin : badge à côté du lieu de début et du lieu de fin
export const BADGES_ZONE = {
  dans: "au dépôt", hors: "hors zone", incertain: "position imprécise", refus: "position refusée", indispo: "position indisponible",
};
const NON_VERIFIE_COURT = { refus: "refusée", indispo: "indisponible", incertain: "imprécise" };

// ── Géométrie ────────────────────────────────────────────────────────────────

const RAYON_TERRE_M = 6371008.8;   // rayon moyen
const rad = (x) => (x * Math.PI) / 180;

// Distance en mètres entre deux points { lat, lng } (haversine)
export function distanceM(a, b) {
  const dLat = rad(b.lat - a.lat);
  const dLng = rad(b.lng - a.lng);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * RAYON_TERRE_M * Math.asin(Math.min(1, Math.sqrt(h)));
}

const fini = (x) => typeof x === "number" && Number.isFinite(x);
export const dansMartinique = (lat, lng) => fini(lat) && fini(lng)
  && lat >= BORNES_MQ.latMin && lat <= BORNES_MQ.latMax && lng >= BORNES_MQ.lngMin && lng <= BORNES_MQ.lngMax;
export const rayonValide = (r) => fini(r) && r >= RAYON_MIN_M && r <= RAYON_MAX_M;
export const zoneValide = (z) => !!z && typeof z === "object" && dansMartinique(z.lat, z.lng) && rayonValide(z.rayon);

// ── Statut d'un relevé (dans le téléphone) ───────────────────────────────────

// coords : position renvoyée par le téléphone ({ latitude, longitude, accuracy }). Elle n'est lue
// qu'ici : seul le statut sort de la fonction.
export function statutPosition(coords, zone) {
  const lat = coords ? coords.latitude : null;
  const lng = coords ? coords.longitude : null;
  const precision = coords ? coords.accuracy : null;
  if (!fini(lat) || !fini(lng) || !zoneValide(zone)) return "indispo";
  if (!fini(precision) || precision > PRECISION_MAX_M) return "incertain";
  return distanceM({ lat, lng }, zone) <= zone.rayon ? "dans" : "hors";
}

// Erreur de getCurrentPosition : 1 = autorisation refusée ; 2 (position indisponible), 3 (délai
// dépassé) et le reste = indisponible
export const statutErreur = (e) => (e && e.code === 1 ? "refus" : "indispo");

// ── Réglage (config/pointageZone) ────────────────────────────────────────────

export const controleActif = (config) => !!config && config.actif === true;

// Zone réglée d'un dépôt, ou null
export function zoneDe(config, lieu) {
  if (!config || !config.zones || typeof config.zones !== "object" || !ZONES.includes(lieu)) return null;
  const z = config.zones[lieu];
  return zoneValide(z) ? { lat: z.lat, lng: z.lng, rayon: z.rayon } : null;
}

// Date de remise de la note d'information (users/{uid}.noteZoneLe, AAAA-MM-JJ) : la vérification
// n'a lieu qu'à partir de ce jour-là. Absente (note pas remise, opposition acceptée) : jamais.
const jourOk = (j) => typeof j === "string" && /^\d{4}-\d{2}-\d{2}$/.test(j) && ajouterJours(j, 0) === j;
export const noteValide = (noteLe, jour) => jourOk(noteLe) && typeof jour === "string" && noteLe <= jour;

// Pointage qui peut donner lieu à un relevé : direct, début ou fin de journée, déclaré à un dépôt
export const candidatZone = (item) => !!item && item.source === "app" && NATURES_ZONE.includes(item.nature) && ZONES.includes(item.lieu);

// Faut-il un relevé pour ce pointage ? (S3, S4, et décisions de la relecture du 10/12/2026)
//   noteLe       : users/{uid}.noteZoneLe du technicien
//   pendantPause : « Fin de journée » appuyée pendant une pause (journée arrêtée au début de la pause)
export function doitVerifier({ config, role, item, noteLe = null, pendantPause = false }) {
  return controleActif(config) && role === "technicien" && candidatZone(item) && !pendantPause
    && noteValide(noteLe, item.jour) && !!zoneDe(config, item.lieu);
}

// « lat, lng » collé depuis Google Maps : « 14.5, -60.9 », « 14,5, -60,9 », « 14,5 -60,9 »…
// (format décimal seulement)
const NOMBRE = "(-?\\d{1,3}(?:[.,]\\d+)?)";
const COLLE = new RegExp(`^\\s*\\(?\\s*${NOMBRE}\\s*(?:[,;]\\s*|\\s+)${NOMBRE}\\s*\\)?\\s*$`);
export function lireCoordonnees(texte) {
  const m = COLLE.exec(String(texte || ""));
  if (!m) return { ok: false, erreur: "Colle « latitude, longitude » copié de Google Maps (ex. 14.6, -61.0)." };
  const lat = Number(m[1].replace(",", "."));
  const lng = Number(m[2].replace(",", "."));
  const v = validerCoordonnees(lat, lng);
  return v.ok ? { ok: true, lat, lng } : v;
}

export function validerCoordonnees(lat, lng) {
  if (!fini(lat) || !fini(lng)) return { ok: false, erreur: "Coordonnées illisibles." };
  if (dansMartinique(lat, lng)) return { ok: true };
  if (dansMartinique(lng, lat)) return { ok: false, erreur: "Latitude et longitude inversées : la latitude (14,…) vient d'abord." };
  return { ok: false, erreur: "Ce point n'est pas en Martinique : vérifie le copier-coller." };
}

// Rayon saisi (mètres, entier) entre 50 et 500
export function validerRayon(v) {
  const r = Math.round(Number(String(v ?? "").trim().replace(",", ".")));
  if (String(v ?? "").trim() === "" || !rayonValide(r)) return { ok: false, erreur: `Rayon entre ${RAYON_MIN_M} et ${RAYON_MAX_M} m.` };
  return { ok: true, rayon: r };
}

// « Mesurer ici » : moyenne des relevés pondérée par leur précision (poids 1 / précision²). La
// précision annoncée est pondérée de la même façon : proche de celle des meilleurs relevés, elle
// ne diminue pas avec le nombre de relevés (les erreurs du GPS ne sont pas indépendantes).
// releves : [{ lat, lng, precision }] ; null si aucun relevé utilisable.
export function moyenneMesures(releves) {
  const ok = (releves || []).filter((r) => r && fini(r.lat) && fini(r.lng) && fini(r.precision) && r.precision > 0);
  if (!ok.length) return null;
  let sw = 0;
  let slat = 0;
  let slng = 0;
  let sp = 0;
  ok.forEach((r) => {
    const p = Math.max(1, r.precision);
    const w = 1 / (p * p);
    sw += w;
    slat += w * r.lat;
    slng += w * r.lng;
    sp += w * p;
  });
  return { lat: slat / sw, lng: slng / sw, precision: sp / sw, n: ok.length };
}

// Verdict de « Mesurer ici » : { ok, lat, lng, precision, n } ou { ok: false, erreur }
export function verdictMesure(m, { refus = false } = {}) {
  if (!m) {
    return { ok: false, erreur: refus
      ? "Localisation refusée par ce téléphone : autorise-la pour ce site, puis recommence."
      : "Aucun relevé : vérifie que la localisation est activée, puis recommence." };
  }
  const p = Math.round(m.precision);
  if (m.precision > PRECISION_MESURE_MAX_M) {
    return { ok: false, erreur: `Précision insuffisante (± ${p} m, il faut ${PRECISION_MESURE_MAX_M} m au plus) : sors du bâtiment ou approche-toi d'une ouverture, puis recommence.` };
  }
  const v = validerCoordonnees(m.lat, m.lng);
  if (!v.ok) return v;
  return { ok: true, lat: m.lat, lng: m.lng, precision: m.precision, n: m.n };
}

// Coordonnées gardées dans le réglage : 6 décimales (~ 10 cm), rayon entier
const arrondi6 = (x) => Math.round(x * 1e6) / 1e6;
export function zonesPropres(zones) {
  const z = {};
  ZONES.forEach((code) => {
    const v = zones ? zones[code] : null;
    if (zoneValide(v)) z[code] = { lat: arrondi6(v.lat), lng: arrondi6(v.lng), rayon: Math.round(v.rayon) };
  });
  return z;
}

// Document config/pointageZone (règles : clés exactes, modifieLe = heure du serveur, par = auteur)
export function documentConfig({ actif, zones }, uid, fb) {
  return { actif: actif === true, zones: zonesPropres(zones), modifieLe: fb.serveur(), par: uid };
}

// ── Résultat d'un relevé (pointages/{sid}/zones/{id du pointage}) ────────────

// Ce qui attend dans la file du téléphone : le statut et de quoi écrire le document, rien d'autre
export const resultatEnFile = (r) => ({ id: r.id, statut: r.statut, lieu: r.lieu, nature: r.nature, jour: r.jour, par: r.par });
// Trop vieux pour être accepté par les règles (pointage de plus de 7 jours) : il sort de la file
export const resultatPerime = (r, maintenantMs) => !r || typeof r.jour !== "string"
  || r.jour < ajouterJours(jourMq(maintenantMs), -FENETRE_RESULTAT_J);

// Document écrit : EXACTEMENT { statut, lieu, nature, jour, par, creeLe }
export function documentZone(r, uid, fb) {
  return { statut: r.statut, lieu: r.lieu, nature: r.nature, jour: r.jour, par: uid, creeLe: fb.serveur() };
}

// ── Conservation : 2 mois ────────────────────────────────────────────────────

// Les résultats dont le jour est avant cette date (Martinique) sont supprimés
export const jourLimitePurge = (maintenantMs) => ajouterJours(jourMq(maintenantMs), -CONSERVATION_JOURS);
export const aPurger = (docs, maintenantMs) => {
  const limite = jourLimitePurge(maintenantMs);
  return (docs || []).filter((d) => d && typeof d.jour === "string" && d.jour < limite);
};

// ── Écran admin ──────────────────────────────────────────────────────────────

export const zonesParId = (docs) => new Map((docs || []).filter((d) => d && STATUTS.includes(d.statut)).map((d) => [d.id, d]));

const maj1 = (s) => s.charAt(0).toUpperCase() + s.slice(1);
// « Début de journée », « Fin de journée »
export const libelleNatureZone = (nature) => maj1((NATURES[nature] || { label: "pointage" }).label);

// « À vérifier » du mois : chaque pointage « hors zone », et une ligne si la position n'a pas été
// vérifiée (refusée, indisponible, imprécise) 3 fois ou plus dans le mois. Jamais de coordonnées.
// Le résultat d'un pointage annulé par l'admin n'y compte plus (il reste en badge dans le détail).
//   zones     : résultats du salarié ({ id, statut, lieu, nature, jour })
//   pointages : analyse.pointages (heure et annulation du pointage visé)
export function aVerifierZones(zones, { premier, dernier, auj = null, pointages = [] }) {
  const parId = new Map(pointages.map((p) => [p.id, p]));
  const duMois = (zones || []).filter((z) => z && STATUTS.includes(z.statut) && typeof z.jour === "string"
    && z.jour >= premier && z.jour <= dernier && (auj == null || z.jour <= auj)
    && !(parId.get(z.id) && parId.get(z.id).annule));
  const l = [];
  duMois.filter((z) => z.statut === "hors").forEach((z) => {
    const p = parId.get(z.id);
    const quoi = p ? `${maj1(libelleNature(p))} ${heureMq(p.ms)}`
      : libelleNatureZone(z.nature);
    l.push({ jour: z.jour, code: "zone", texte: `${quoi} : hors de la zone du ${libelleDepot(z.lieu)}` });
  });
  const nv = duMois.filter((z) => NON_VERIFIES.includes(z.statut));
  if (nv.length >= SEUIL_NON_VERIFIES) {
    const jour = nv.map((z) => z.jour).sort().pop();
    const detail = ["refus", "indispo", "incertain"]
      .map((s) => [s, nv.filter((z) => z.statut === s).length]).filter(([, n]) => n > 0)
      .map(([s, n]) => `${NON_VERIFIE_COURT[s]} ${n}`).join(", ");
    l.push({ jour, code: "zone", texte: `Position non vérifiée ${nv.length} fois ce mois : ${detail}` });
  }
  return l;
}
