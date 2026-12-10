// File d'envoi des pointages, propre à chaque salarié (§ 4.5 du plan).
// À l'appui, le pointage est d'abord écrit dans localStorage (pointage-file-s01), puis envoyé
// sans attendre. Il ne sort de la file que quand le serveur l'a confirmé.
import { collection, doc, getDocsFromServer, getDocFromServer, query, serverTimestamp, setDoc, Timestamp, where } from "firebase/firestore";
import { motifFacultatif, natureDe, normaliser } from "./calcul";

const cleFile = (sid) => `pointage-file-${sid}`;
const cleRefus = (sid) => `pointage-refus-${sid}`;
const memoire = new Map();   // repli si localStorage est indisponible (navigation privée, stockage plein)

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

const abonnes = new Set();
export function abonner(fn) { abonnes.add(fn); return () => abonnes.delete(fn); }
// Les abonnés reçoivent le salarié concerné : sur un téléphone partagé, un envoi de A peut
// aboutir pendant la session de B
const prevenir = (evt, sid, item) => abonnes.forEach((fn) => fn(evt, sid, item));

export const lireFile = (sid) => lire(cleFile(sid));
export const lireRefus = (sid) => lire(cleRefus(sid));
const retirer = (cle, id) => ecrire(cle, lire(cle).filter((x) => x.id !== id));

// Dernier journal lu sur le serveur et pointages confirmés depuis, gardés en mémoire tant que
// l'app reste ouverte. La carte est démontée quand on ouvre un bon ou un autre onglet : à son
// retour, même sans réseau, elle repart de là au lieu d'une journée vide.
const journaux = new Map();   // sid → { uid, serveur (null si jamais lu), confirmes }
export function lireCache(sid, uid) {
  const c = journaux.get(sid);
  return c && c.uid === uid ? c : { uid, serveur: null, confirmes: [] };
}
export function garderJournal(sid, uid, serveur) {
  const ids = new Set(serveur.map((d) => d.id));
  journaux.set(sid, { uid, serveur, confirmes: lireCache(sid, uid).confirmes.filter((x) => !ids.has(x.id)) });
}
function garderConfirme(sid, item) {
  const c = lireCache(sid, item.par);
  journaux.set(sid, { ...c, confirmes: [...c.confirmes.filter((x) => x.id !== item.id), item] });
}

export function ajouterFile(sid, item) {
  ecrire(cleFile(sid), [...lireFile(sid).filter((x) => x.id !== item.id), item]);
  prevenir("ajout", sid, item);
}
export function retirerRefus(sid, id) { retirer(cleRefus(sid), id); prevenir("refus", sid); }
function confirmer(sid, item) {
  retirer(cleFile(sid), item.id);
  garderConfirme(sid, item);
  prevenir("confirme", sid, item);
}
function refuser(sid, item) {
  retirer(cleFile(sid), item.id);
  ecrire(cleRefus(sid), [...lireRefus(sid).filter((x) => x.id !== item.id), item]);
  prevenir("refus", sid, item);
}

// Identifiant généré sur le téléphone, sans réseau : un renvoi ne crée jamais de doublon
export const nouvelId = (db, sid) => doc(collection(db, "pointages", sid, "journal")).id;

const refPointage = (db, sid, id) => doc(db, "pointages", sid, "journal", id);

// Nature à écrire (obligatoire pour les règles). Un pointage resté dans la file depuis l'ancienne
// version n'en a pas : entrée avec lieu = début de journée, entrée sans lieu = fin de pause,
// sortie = pause (même calcul qu'une fin de journée si rien ne suit)
export function natureEnvoi(item) {
  const n = natureDe(item);
  if (n) return n;
  if (item.type === "entree") return item.lieu ? "debut" : "reprise";
  return "pause";
}

// Document Firestore (annexe A) : heure du serveur imposée pour un pointage direct.
// Oubli déclaré : motif facultatif (décision du 09/12/2026), la clé n'est écrite que s'il est rempli
export function versDocument(item, uid) {
  const lieu = {};
  ["lieu", "motifDerogation", "motifDerogationTexte"].forEach((k) => { if (item[k]) lieu[k] = item[k]; });
  const nature = natureEnvoi(item);
  if (item.source === "oubli") {
    const motif = motifFacultatif(item.motif);
    return { type: item.type, nature, heure: Timestamp.fromMillis(item.heureMs), jour: item.jour, source: "oubli",
      ...(motif ? { motif } : {}), par: uid, creeLe: serverTimestamp(), ...lieu };
  }
  return { type: item.type, nature, heure: serverTimestamp(), heureTel: Timestamp.fromMillis(item.heureTelMs),
    jour: item.jour, source: "app", par: uid, ...lieu };
}

const enVol = new Set();
let uidCourant = null;

export function envoyer(db, sid, uid, item) {
  if (enVol.has(item.id)) return;
  enVol.add(item.id);
  const ref = refPointage(db, sid, item.id);
  setDoc(ref, versDocument(item, uid))
    .then(() => confirmer(sid, item))
    .catch(async (e) => {
      if (e?.code !== "permission-denied") return;   // réseau : il reste dans la file
      // Un renvoi d'un pointage déjà enregistré est refusé (create devenu update) : on vérifie
      try {
        const s = await getDocFromServer(ref);
        if (s.exists()) confirmer(sid, item); else refuser(sid, item);
      } catch (err) {
        if (err?.code === "permission-denied") refuser(sid, item);
      }
    })
    .finally(() => enVol.delete(item.id));
}

// Au démarrage, au retour du réseau et sur ↻ : ce qui est déjà sur le serveur sort de la file,
// le reste est renvoyé
let verificationEnCours = false;
export async function verifierFile(db, sid, uid) {
  if (uid !== uidCourant) { enVol.clear(); uidCourant = uid; }
  if (verificationEnCours) return;
  verificationEnCours = true;
  try {
    for (const item of lireFile(sid)) {
      if (enVol.has(item.id)) continue;
      try {
        const s = await getDocFromServer(refPointage(db, sid, item.id));
        if (s.exists() && !s.metadata.hasPendingWrites) confirmer(sid, item);
        else envoyer(db, sid, uid, item);
      } catch (e) {
        if (e?.code !== "permission-denied") break;   // pas de réseau : on réessaiera
        envoyer(db, sid, uid, item);
      }
    }
  } finally {
    verificationEnCours = false;
  }
}

// Journal du salarié entre deux jours AAAA-MM-JJ, lu sur le serveur (échoue hors connexion)
export async function lireJournal(db, sid, du, au) {
  const s = await getDocsFromServer(query(collection(db, "pointages", sid, "journal"),
    where("jour", ">=", du), where("jour", "<=", au)));
  return s.docs.map((d) => normaliser(d.id, d.data()));
}

// Déconnexion : prévenir tant que la file n'est pas vide (téléphone partagé)
export function confirmerDeconnexion(sid) {
  const n = sid ? lireFile(sid).length : 0;
  if (!n) return true;
  const un = n === 1;
  return window.confirm(
    `${n} pointage${un ? " n'est" : "s ne sont"} pas encore parti${un ? "" : "s"} (pas de réseau).\n\n` +
    `Si tu te déconnectes, ${un ? "il ne partira" : "ils ne partiront"} qu'à ta prochaine connexion sur ce téléphone.\n\n` +
    "Te déconnecter quand même ?"
  );
}
