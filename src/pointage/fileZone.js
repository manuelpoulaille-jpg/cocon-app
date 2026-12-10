// Contrôle de zone (décisions du 10/12/2026) : réglage et note lus par la carte du technicien, et
// file d'envoi des résultats.
// Le résultat d'un relevé (statut seulement, jamais de coordonnées) attend dans localStorage
// (pointage-zone-s01) et part APRÈS que le pointage lui-même est confirmé par le serveur : les
// règles vérifient que le pointage existe. Il est écrit dans pointages/{sid}/zones/{id du pointage}.
import { doc, getDoc, serverTimestamp, setDoc } from "firebase/firestore";
import { lireFile, lireRefus } from "./file";
import { documentZone, resultatEnFile, resultatPerime } from "./zone";

const cleZone = (sid) => `pointage-zone-${sid}`;
const memoire = new Map();   // repli si localStorage est indisponible

function lire(cle) {
  if (memoire.has(cle)) return memoire.get(cle);
  try { return JSON.parse(window.localStorage.getItem(cle) || "[]"); } catch (e) { return []; }
}
function ecrire(cle, liste) {
  memoire.set(cle, liste);
  try {
    if (liste.length) window.localStorage.setItem(cle, JSON.stringify(liste));
    else window.localStorage.removeItem(cle);
  } catch (e) { /* la mémoire prend le relais jusqu'à la fermeture de l'app */ }
}

export const lireFileZone = (sid) => lire(cleZone(sid));
const retirer = (sid, id) => ecrire(cleZone(sid), lireFileZone(sid).filter((x) => x.id !== id));

// r : { id (du pointage), statut, lieu, nature, jour, par } ; rien d'autre n'est gardé
export function ajouterFileZone(sid, r) {
  const item = resultatEnFile(r);
  ecrire(cleZone(sid), [...lireFileZone(sid).filter((x) => x.id !== item.id), item]);
}

const FB = { serveur: () => serverTimestamp() };
const enVol = new Set();

// Envoie les résultats dont le pointage est confirmé (sorti de la file des pointages). Un résultat
// dont le pointage a été refusé sort de la file sans être envoyé. Refus des règles (déjà envoyé,
// contrôle désactivé entre-temps, ou règles pas encore publiées) : il sort aussi de la file. Pas de
// réseau : il attend, 7 jours au plus (au-delà, les règles le refuseraient : il sort de la file, et
// un résultat laissé par un autre compte finit ainsi par partir du téléphone).
export function envoyerZones(db, sid, uid, maintenantMs = Date.now()) {
  const enAttente = new Set(lireFile(sid).map((x) => x.id));
  const refuses = new Set(lireRefus(sid).map((x) => x.id));
  lireFileZone(sid).forEach((r) => {
    if (refuses.has(r.id) || resultatPerime(r, maintenantMs)) { retirer(sid, r.id); return; }
    if (enAttente.has(r.id) || enVol.has(r.id) || r.par !== uid) return;
    enVol.add(r.id);
    setDoc(doc(db, "pointages", sid, "zones", r.id), documentZone(r, uid, FB))
      .then(() => retirer(sid, r.id))
      .catch((e) => { if (e?.code === "permission-denied") retirer(sid, r.id); })
      .finally(() => enVol.delete(r.id));
  });
}

// Réglage config/pointageZone (actif, zones des dépôts) et date de remise de la note
// d'information (users/{uid}.noteZoneLe), gardés en mémoire tant que l'app reste ouverte : hors
// connexion, la carte garde les derniers lus. Jamais dans localStorage.
let reglage = null;
const notes = new Map();   // uid → noteZoneLe (null : pas de note)
export const reglageConnu = () => reglage;
// undefined : fiche jamais relue depuis l'ouverture de l'app (la carte prend alors la fiche du démarrage)
export const noteConnue = (uid) => (notes.has(uid) ? notes.get(uid) : undefined);

function lireDoc(ref, garder) {
  try {
    return getDoc(ref).then(garder).catch(() => { /* hors connexion, ou règles pas encore publiées : dernier connu */ });
  } catch (e) {
    return Promise.resolve();
  }
}
// Relit le réglage et la fiche sur le serveur. delaiMs : on n'attend pas plus (les derniers connus
// sont rendus ; la lecture en cours les met à jour quand elle aboutit).
export async function lireControle(db, uid, { delaiMs = null } = {}) {
  const lecture = Promise.all([
    lireDoc(doc(db, "config", "pointageZone"), (s) => { reglage = s.exists() ? s.data() : null; }),
    uid ? lireDoc(doc(db, "users", uid), (s) => { notes.set(uid, s.exists() ? (s.data().noteZoneLe ?? null) : null); }) : null,
  ]);
  if (delaiMs == null) {
    await lecture;
  } else {
    let minuterie = null;
    await Promise.race([lecture, new Promise((ok) => { minuterie = setTimeout(ok, delaiMs); })]);
    clearTimeout(minuterie);
  }
  return { config: reglage, noteLe: noteConnue(uid) };
}
