// Contrôle de zone (décisions du 10/12/2026) : réglage lu par la carte du technicien, et file
// d'envoi des résultats.
// Le résultat d'un relevé (statut seulement, jamais de coordonnées) attend dans localStorage
// (pointage-zone-s01) et part APRÈS que le pointage lui-même est confirmé par le serveur : les
// règles vérifient que le pointage existe. Il est écrit dans pointages/{sid}/zones/{id du pointage}.
import { doc, getDoc, serverTimestamp, setDoc } from "firebase/firestore";
import { lireFile, lireRefus } from "./file";
import { documentZone, resultatEnFile } from "./zone";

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
// ou règles pas encore publiées) : il sort aussi de la file. Pas de réseau : il attend.
export function envoyerZones(db, sid, uid) {
  const enAttente = new Set(lireFile(sid).map((x) => x.id));
  const refuses = new Set(lireRefus(sid).map((x) => x.id));
  lireFileZone(sid).forEach((r) => {
    if (refuses.has(r.id)) { retirer(sid, r.id); return; }
    if (enAttente.has(r.id) || enVol.has(r.id) || r.par !== uid) return;
    enVol.add(r.id);
    setDoc(doc(db, "pointages", sid, "zones", r.id), documentZone(r, uid, FB))
      .then(() => retirer(sid, r.id))
      .catch((e) => { if (e?.code === "permission-denied") retirer(sid, r.id); })
      .finally(() => enVol.delete(r.id));
  });
}

// Réglage config/pointageZone (actif, zones des dépôts), gardé en mémoire tant que l'app reste
// ouverte : hors connexion, la carte garde le dernier réglage lu. Jamais dans localStorage.
let reglage = null;
export const reglageConnu = () => reglage;
export async function lireReglage(db) {
  try {
    const s = await getDoc(doc(db, "config", "pointageZone"));
    reglage = s.exists() ? s.data() : null;
  } catch (e) { /* hors connexion, ou règles pas encore publiées : dernier réglage connu */ }
  return reglage;
}
