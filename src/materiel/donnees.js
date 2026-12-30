// Matériel : lectures et écritures Firestore. Chaque écriture respecte firestore-regles-bon-interne.rules
// (copie de test : regles.testutil.js).
// Le stock ne bouge jamais seul : article, mouvement et fiche (ou achat) sont écrits dans la même
// transaction, un article à la fois (les règles limitent le nombre de documents relus). Une opération
// coupée en route se reprend : les lignes déjà faites ne sont pas refaites.
import {
  Timestamp, collection, doc, getDoc, getDocsFromServer, limit, onSnapshot, orderBy, query, runTransaction, serverTimestamp, where,
} from "firebase/firestore";
import {
  ACHAT_OUVERT, BUREAU, DEMANDE_OUVERTE, accord, arrondi, bonIntact, estEntamee, fmtQte, manquantsDepart, nombre, numero, remisDe, resteDehors, retourDe, sortieSoldee,
} from "./logique";

export const ARTICLES = "materielArticles";
export const BONS = "materielBons";              // le bon signé : ne change plus
export const DEMANDES = "materielDemandes";      // un document par article du bon : où il en est
export const SIGNATURES = "materielSignatures";  // à part, pour ne pas les charger avec chaque liste
export const COMPTEURS = "materielCompteurs";    // dernier numéro de bon, un document par année
export const ACHATS = "materielAchats";
export const SORTIES = "materielSorties";
export const MOUVEMENTS = "materielMouvements";

// ── Erreurs lisibles ──────────────────────────────────────────────────────────
// Refus voulu par l'app (fiche changée entre-temps, stock insuffisant…) : son texte va à l'écran
export class Refus extends Error {}
export function messageErreur(e) {
  if (e instanceof Refus) return e.message;
  if (e?.code === "permission-denied") return "Refusé par la base : les droits du matériel ne sont pas encore en place, ou la fiche vient de changer.";
  if (["unavailable", "deadline-exceeded", "failed-precondition", "aborted"].includes(e?.code)) return "Pas de réseau, ou fiche en cours de modification. Réessaie.";
  return "L'enregistrement n'a pas abouti. Réessaie.";
}
const CHANGE = "Cette fiche vient de changer. Vérifie-la puis recommence.";
const CHANGE_FENETRE = "Cette fiche vient de changer. Ferme cette fenêtre, vérifie-la puis recommence.";

// ── Lectures en direct ────────────────────────────────────────────────────────
// Chaque fonction rend celle qui arrête le suivi. cb reçoit la liste, err l'erreur Firestore.
// Sans réseau, Firestore rend d'abord une liste vide sortie du cache : elle n'est pas transmise, sinon
// l'écran afficherait « aucun bon » à tort.
// Une ligne illisible (jamais écrite par l'app) est écartée plutôt que de bloquer tout l'écran.
const lisible = ({ id, data }) => {
  const d = { id, ...data };
  if ("lignes" in d) {
    d.lignes = (Array.isArray(d.lignes) ? d.lignes : []).filter((l) => l && typeof l === "object" && typeof (l.id || l.demande) === "string");
  }
  return d;
};
const suivre = (q, cb, err) => onSnapshot(q, { includeMetadataChanges: true }, (s) => {
  if (s.empty && s.metadata.fromCache) return;
  cb(s.docs.map((d) => lisible({ id: d.id, data: d.data() })));
}, err);

export const suivreArticles = (db) => (cb, err) => suivre(collection(db, ARTICLES), cb, err);
export const suivreDemandesOuvertes = (db) => (cb, err) =>
  suivre(query(collection(db, DEMANDES), where("statut", "in", DEMANDE_OUVERTE)), cb, err);
// Pour les bons terminés depuis peu. ms : depuis quand
export const suivreDemandesDepuis = (db, ms) => (cb, err) =>
  suivre(query(collection(db, DEMANDES), where("majLe", ">=", Timestamp.fromMillis(ms))), cb, err);
// Tous les articles de ces bons (30 au plus). Sans bon, rien à lire.
export const suivreDemandesDesBons = (db, bons) => (cb, err) => {
  if (bons.length) return suivre(query(collection(db, DEMANDES), where("bon", "in", bons.slice(0, 30))), cb, err);
  cb([]);
  return undefined;
};
export const suivreMesBons = (db, uid) => (cb, err) =>
  suivre(query(collection(db, BONS), where("par", "==", uid)), cb, err);
// Bons dont le mail au bureau n'est pas parti
export const suivreBonsSansMail = (db) => (cb, err) =>
  suivre(query(collection(db, BONS), where("mail", "==", false)), cb, err);
export const suivreMesDemandes = (db, uid) => (cb, err) =>
  suivre(query(collection(db, DEMANDES), where("par", "==", uid)), cb, err);
// Fiches pas encore terminées, tous jours confondus
export const suivreSortiesOuvertes = (db) => (cb, err) =>
  suivre(query(collection(db, SORTIES), where("statut", "in", ["preparee", "remise"])), cb, err);
export const suivreSortiesDuJour = (db, jour) => (cb, err) =>
  suivre(query(collection(db, SORTIES), where("jour", "==", jour)), cb, err);
// Côté technicien, ses fiches seulement : à signer, et celles du jour
export const suivreMesSortiesPreparees = (db, technicien) => (cb, err) =>
  suivre(query(collection(db, SORTIES), where("technicien", "==", technicien), where("statut", "==", "preparee")), cb, err);
export const suivreMesSortiesDuJour = (db, technicien, jour) => (cb, err) =>
  suivre(query(collection(db, SORTIES), where("technicien", "==", technicien), where("jour", "==", jour)), cb, err);
export const suivreAchatsOuverts = (db) => (cb, err) =>
  suivre(query(collection(db, ACHATS), where("statut", "in", ACHAT_OUVERT)), cb, err);
export const suivreAchatsRefuses = (db) => (cb, err) =>
  suivre(query(collection(db, ACHATS), where("statut", "==", "refuse")), cb, err);
export const suivreADecider = (db) => (cb, err) =>
  suivre(query(collection(db, ACHATS), where("statut", "==", "a-decider")), cb, err);
export const suivreMouvements = (db, combien = 50) => (cb, err) =>
  suivre(query(collection(db, MOUVEMENTS), orderBy("creeLe", "desc"), limit(combien)), cb, err);
// Stock et fiches ouvertes relus sur le serveur, juste avant de réserver : la liste à l'écran peut avoir
// quelques secondes de retard, et le même stock serait promis deux fois
export async function lireStock(db) {
  const lire = async (q) => (await getDocsFromServer(q)).docs.map((d) => lisible({ id: d.id, data: d.data() }));
  const [articles, sorties] = await Promise.all([lire(collection(db, ARTICLES)), lire(query(collection(db, SORTIES), where("statut", "in", ["preparee", "remise"])))]);
  return { articles, sorties };
}

// ── Outils d'écriture ─────────────────────────────────────────────────────────
// qui : { uid, nom } de la personne connectée
const nouveau = (db, coll) => doc(collection(db, coll));
const maj = (qui) => ({ majLe: serverTimestamp(), majPar: qui.uid });
const cree = (qui) => ({ creeLe: serverTimestamp(), creePar: qui.uid, creeNom: qui.nom || "" });
const suite = (avant, qui) => ({ version: nombre(avant.version) + 1, ...maj(qui) });

async function lireTx(tx, ref) {
  const s = await tx.get(ref);
  if (!s.exists()) throw new Refus(CHANGE);
  return { id: ref.id, ...s.data() };
}
// Toutes les écritures passent par une transaction : sans réseau, elle échoue au bout de quelques
// secondes et l'écran le dit (une écriture simple resterait en attente sans prévenir).
// Deux écrans qui bougent le même article au même instant : les règles refusent le second, et Firestore ne
// le rejoue pas de lui-même. On relit et on recommence, deux fois au plus ; un vrai refus revient pareil.
// rejoue : l'action est déjà allée au bout une fois. Si la réponse du serveur s'est perdue, Firestore la
// relance alors que tout est peut-être écrit : elle doit le reconnaître au lieu de crier à l'erreur.
export const reglages = { attente: 300 };   // en ms ; 0 dans les tests
async function transaction(db, action) {
  let rejoue = false;
  for (let essai = 1; ; essai += 1) {
    try { return await runTransaction(db, async (tx) => { const r = await action(tx, rejoue); rejoue = true; return r; }); } catch (e) {
      if (e?.code !== "permission-denied" || essai > 2) throw e;
      if (reglages.attente) { const ms = reglages.attente * essai; await new Promise((ok) => { setTimeout(ok, ms); }); }
    }
  }
}
// Pour chaque article demandé, les règles relisent le compte et la fiche de sortie, et Firestore limite ces
// lectures à 20 par transaction : pas plus de 5 à la fois.
export const LOT = 5;
const enLots = (liste) => Array.from({ length: Math.ceil(liste.length / LOT) }, (_, i) => liste.slice(i * LOT, (i + 1) * LOT));
// Essai gardé par l'écran d'un appui à l'autre. « Pas de réseau » alors que l'envoi était passé : le
// deuxième appui, avec le même contenu, reprend les mêmes identifiants et ne crée rien en double.
function reprendreEssai(essai, contenu, identifiants) {
  const cle = JSON.stringify(contenu);
  if (essai.cle !== cle) Object.assign(essai, { cle, refs: identifiants() });
  return essai.refs;
}
// Vrai si ce même contenu, dont la réponse s'était perdue, figure déjà dans la liste relue
export const essaiPasse = (essai, contenu, docs) => essai.cle === JSON.stringify(contenu) && docs.some((d) => d.id === essai.refs[0].id);
// Crée un document par élément de la liste, sans doublon si la transaction est rejouée. Rend les identifiants.
async function creerListe(db, coll, liste, contenu, essai = {}) {
  const refs = reprendreEssai(essai, liste, () => liste.map(() => nouveau(db, coll)));
  for (const lot of enLots(liste.map((x, i) => ({ x, ref: refs[i] })))) {
    await transaction(db, async (tx) => {
      if ((await tx.get(lot[0].ref)).exists()) return;
      lot.forEach(({ x, ref }) => tx.set(ref, contenu(x)));
    });
  }
  return refs.map((ref) => ref.id);
}
// Relit une fiche et vérifie que personne ne l'a changée depuis qu'elle est à l'écran. Rend null si c'est
// ce même enregistrement, rejoué, qui l'a déjà changée : il n'y a plus rien à faire.
async function lireAJour(tx, ref, connue, statuts, { qui, rejoue, texte = CHANGE }) {
  const d = await lireTx(tx, ref);
  if (rejoue && d.version === connue.version + 1 && d.majPar === qui.uid) return null;
  if (d.version !== connue.version || !statuts.includes(d.statut)) throw new Refus(texte);
  return d;
}

// Écrit le mouvement et le stock de l'article, dans la transaction donnée. Rend l'id du mouvement.
function bouger(db, tx, qui, article, { type, delta = 0, deltaAbime = 0, ...reste }) {
  const m = nouveau(db, MOUVEMENTS);
  tx.set(m, {
    type, article: article.id, nom: article.nom, unite: article.unite,
    delta: arrondi(delta), deltaAbime: arrondi(deltaAbime), ...reste,
    par: qui.uid, parNom: qui.nom || "", creeLe: serverTimestamp(),
  });
  tx.update(doc(db, ARTICLES, article.id), {
    enStock: arrondi(nombre(article.enStock) + delta), abime: arrondi(nombre(article.abime) + deltaAbime), dernierMouvement: m.id,
  });
  return m.id;
}

// ── Articles et stock ─────────────────────────────────────────────────────────
const fiche = (qui, a) => ({
  nom: a.nom.trim(), categorie: a.categorie, unite: a.unite, seuil: nombre(a.seuil), actif: true,
  enStock: 0, abime: 0, dernierMouvement: "", ...cree(qui),
});
export const creerArticle = async (db, qui, champs, { essai } = {}) => (await creerListe(db, ARTICLES, [champs], (a) => fiche(qui, a), essai))[0];
// champs : parmi nom, categorie, unite, seuil, actif
export const modifierArticle = (db, article, champs) => transaction(db, async (tx) => {
  const ref = doc(db, ARTICLES, article.id);
  await lireTx(tx, ref);
  tx.update(ref, champs);
});
// Ajoute les articles de la liste de départ qui n'existent pas encore, d'après la base et non l'écran.
// Rend leur nombre.
export async function chargerListeDepart(db, qui) {
  const manquants = manquantsDepart((await getDocsFromServer(collection(db, ARTICLES))).docs.map((d) => d.data()));
  await creerListe(db, ARTICLES, manquants, (a) => fiche(qui, a));
  return manquants.length;
}
// Correction tracée : delta et deltaAbime en plus ou en moins, motif obligatoire
export const corrigerStock = (db, qui, article, { delta = 0, deltaAbime = 0, motif }) => {
  let ecrit = null;   // mouvement de cette correction, si elle est rejouée
  return transaction(db, async (tx) => {
    const a = await lireTx(tx, doc(db, ARTICLES, article.id));
    if (ecrit && a.dernierMouvement === ecrit) return;
    if (a.dernierMouvement !== article.dernierMouvement) throw new Refus("Le stock de cet article vient de bouger. Ferme cette fenêtre, vérifie-le puis recommence.");
    ecrit = bouger(db, tx, qui, a, { type: "correction", delta, deltaAbime, motif: motif.trim() });
  });
};

// ── Bons de commande internes ─────────────────────────────────────────────────
// Le bon signé, sa signature, son numéro et ses articles partent d'un bloc : jamais un bon sans signature
// ni un article sans bon. lignes : [{ article: id ou "", nom, unite, quantite }]. Rend le numéro du bon.
export function envoyerBon(db, qui, { technicien, lignes, jour, chantier = "", remarque = "", signature }, { annee, essai = {} }) {
  const commun = { technicien, jour, chantier: chantier.trim(), remarque: remarque.trim() };
  const contenu = lignes.map((l) => ({ article: l.article || "", nom: l.nom.trim(), unite: l.unite, quantite: l.quantite }));
  const refs = reprendreEssai(essai, { commun, contenu }, () => lignes.map(() => nouveau(db, DEMANDES)));
  essai.envoyes = [...new Set([...(essai.envoyes || []), refs[0]])];   // premier article de chaque version signée
  const signe = { par: qui.uid, creeLe: serverTimestamp() };
  return transaction(db, async (tx) => {
    const deja = await tx.get(refs[0]);
    if (deja.exists()) return deja.data().bon;   // l'envoi était passé, la réponse s'était perdue
    // Changé après un « pas de réseau » alors que la première version était passée : pas de deuxième bon en silence
    for (const ref of essai.envoyes.filter((x) => x !== refs[0])) {
      const avant = await tx.get(ref);
      if (avant.exists() && avant.data().statut !== "annulee") throw new Refus(`Ton premier envoi était passé : c'est ${avant.data().bon}. Pour le changer, annule-le dans « Mes bons », puis refais un bon.`);
    }
    const compteur = doc(db, COMPTEURS, String(annee));
    const c = await tx.get(compteur);
    const n = (c.exists() ? c.data().n : 0) + 1;
    const bon = numero(annee, n);
    tx.set(compteur, { n, dernier: bon });
    tx.set(doc(db, BONS, bon), {
      ...commun, lignes: contenu.map((l, i) => ({ demande: refs[i].id, ...l })), nom: qui.nomComplet || qui.nom, mail: false, ...signe,
    });
    tx.set(doc(db, SIGNATURES, bon), { objet: "bon", image: signature, ...signe });
    contenu.forEach((l, i) => tx.set(refs[i], { ...commun, ...l, bon, rang: i, statut: "envoyee", achat: "", sortie: "", motif: "", ...signe, ...maj(qui) }));
    return bon;
  });
}
// Annulé par le technicien, en entier, tant que personne n'y a touché
export const annulerBon = (db, qui, demandes) => transaction(db, async (tx) => {
  const l = await Promise.all(demandes.map((d) => lireTx(tx, doc(db, DEMANDES, d.id))));
  if (l.every((d) => d.statut === "annulee")) return;
  if (!bonIntact(l)) throw new Refus(`${BUREAU} a déjà commencé à le préparer : appelle le bureau.`);
  l.forEach((d) => tx.update(doc(db, DEMANDES, d.id), { statut: "annulee", ...maj(qui) }));
});
export const refuserDemande = (db, qui, demande, motif) => transaction(db, async (tx) => {
  const ref = doc(db, DEMANDES, demande.id);
  const d = await lireTx(tx, ref);
  if (d.statut === "refusee" && d.majPar === qui.uid) return;
  if (d.statut !== "envoyee") throw new Refus(CHANGE_FENETRE);
  tx.update(ref, { statut: "refusee", motif: motif.trim(), refuseeNom: qui.nom || "", ...maj(qui) });
});
export const noterMail = (db, id) => transaction(db, async (tx) => {
  const ref = doc(db, BONS, id);
  if ((await lireTx(tx, ref)).mail) return;
  tx.update(ref, { mail: true, mailLe: serverTimestamp() });
});
// Tout ce qu'il faut pour le PDF : le bon, ses signatures, et ce qui a été remis (une remise par fiche)
export async function lireBon(db, id) {
  const lire = async (coll, cle) => { const s = await getDoc(doc(db, coll, cle)); return s.exists() ? { id: cle, ...s.data() } : null; };
  const image = async (cle) => (await lire(SIGNATURES, cle))?.image || "";
  const bon = await lire(BONS, id);
  if (!bon) throw new Refus("Bon introuvable.");
  const [signature, demandes] = await Promise.all([image(id), Promise.all(bon.lignes.map((l) => lire(DEMANDES, l.demande)))]);
  const fiches = [...new Set(demandes.filter((d) => d?.statut === "remise").map((d) => d.sortie))];
  const remises = await Promise.all(fiches.map(async (f) => ({ ...(await lire(SORTIES, f)), signature: await image(f) })));
  return { ...bon, signature, demandes, remises: remises.filter((s) => s.confirmeLe) };
}

// Demandes liées à une fiche de sortie, ajoutées et retirées par un enregistrement. Lectures
// d'abord (obligation des transactions), écritures dans la fonction rendue.
const listeDemandes = (lignes) => (lignes || []).flatMap((l) => (l.demande ? [l.demande] : []));
const demandesDe = (lignes) => new Set(listeDemandes(lignes));
async function relier(db, tx, qui, avant, apres, { attendus, versAjout, versRetrait }) {
  const [a, b] = [demandesDe(avant), demandesDe(apres)];
  const [plus, moins] = [[...b].filter((id) => !a.has(id)), [...a].filter((id) => !b.has(id))];
  // Ajoutée en même temps sur un autre écran, ou par un premier appui : elle compterait deux fois
  if (listeDemandes(apres).length !== b.size) throw new Refus("Cet article y est déjà : rien n'a été ajouté.");
  if (plus.length + moins.length > LOT) throw new Refus(`Plus de ${LOT} articles de bons changés d'un coup : enregistre en plusieurs fois.`);
  const lire = (ids) => Promise.all(ids.map((id) => lireTx(tx, doc(db, DEMANDES, id))));
  const ajoutees = await lire(plus);
  const retirees = await lire(moins);
  const perdue = ajoutees.find((d) => !attendus.includes(d.statut));
  if (perdue) throw new Refus(`L'article « ${perdue.nom} » vient de changer. Vérifie-le puis recommence.`);
  return () => {
    ajoutees.forEach((d) => tx.update(doc(db, DEMANDES, d.id), { ...versAjout(d), ...maj(qui) }));
    retirees.forEach((d) => { const c = versRetrait(d); if (c) tx.update(doc(db, DEMANDES, d.id), { ...c, ...maj(qui) }); });
  };
}
// Un changement qui touche toutes les demandes d'une fiche : par lots, la fiche avec le dernier.
// Coupé en route, le même bouton finit le travail : la fiche n'a pas encore changé, et les
// demandes déjà passées ne sont plus concernées.
// lire(tx, rejoue) rend la fiche, ou null s'il n'y a plus rien à faire ; changer(d, fiche) rend les champs ou null.
async function avecDemandes(db, qui, ids, { lire, changer, finir }) {
  const lots = ids.length ? enLots(ids) : [[]];
  for (const lot of lots) {
    await transaction(db, async (tx, rejoue) => {
      const f = await lire(tx, rejoue);
      if (!f) return;
      const demandes = await Promise.all(lot.map((id) => lireTx(tx, doc(db, DEMANDES, id))));
      if (lot === lots[lots.length - 1]) finir(tx, f);
      demandes.forEach((d) => { const c = changer(d, f); if (c) tx.update(doc(db, DEMANDES, d.id), { ...c, ...maj(qui) }); });
    });
  }
}

// ── Achats ────────────────────────────────────────────────────────────────────
const refAchat = (db, id) => doc(db, ACHATS, id);
const decision = (qui) => ({ decideLe: serverTimestamp(), decidePar: qui.uid, decideNom: qui.nom || "" });
// La demande liée à un achat, si elle l'attend toujours
async function demandeDe(db, tx, achat) {
  const d = achat.demande ? await lireTx(tx, doc(db, DEMANDES, achat.demande)) : null;
  return d && d.statut === "achat" && d.achat === achat.id ? d : null;
}
// Article à acheter, pour une demande ou parce que le stock est bas. Ajouté par la direction, il est déjà
// accepté. Rend l'identifiant de l'achat.
export async function mettreAuxAchats(db, qui, { article, quantite, demande = null }, { admin = false, essai = {} } = {}) {
  const [ref] = reprendreEssai(essai, { a: article.id, quantite, d: demande?.id || "" }, () => [nouveau(db, ACHATS)]);
  if (!demande) {
    const ouverts = await getDocsFromServer(query(collection(db, ACHATS), where("statut", "in", ACHAT_OUVERT)));
    if (ouverts.docs.some((x) => x.id !== ref.id && x.data().article === article.id && !x.data().demande)) throw new Refus(`${article.nom} : quelqu'un vient déjà de l'ajouter aux achats.`);
  }
  return transaction(db, async (tx) => {
    if ((await tx.get(ref)).exists()) return ref.id;
    const d = demande ? await lireTx(tx, doc(db, DEMANDES, demande.id)) : null;
    if (d && d.statut !== "envoyee") throw new Refus(CHANGE_FENETRE);
    tx.set(ref, {
      article: article.id, nom: article.nom, unite: article.unite, quantite, recu: 0,
      demande: d?.id || "", bon: d?.bon || "", technicien: d?.technicien || "", jour: d?.jour || "",
      statut: admin ? "accepte" : "a-decider", motif: "", ...(admin ? decision(qui) : {}), version: 1, ...cree(qui), ...maj(qui),
    });
    if (d) tx.update(doc(db, DEMANDES, d.id), { statut: "achat", achat: ref.id, article: article.id, ...maj(qui) });
    return ref.id;
  });
}
export const accepterAchat = (db, qui, achat) => transaction(db, async (tx, rejoue) => {
  const a = await lireAJour(tx, refAchat(db, achat.id), achat, ["a-decider"], { qui, rejoue });
  if (a) tx.update(refAchat(db, achat.id), { statut: "accepte", ...decision(qui), ...suite(a, qui) });
});
// Refusé par la direction : le technicien lit le motif. Possible aussi après l'accord, tant que rien n'est arrivé.
export const refuserAchat = (db, qui, achat, motif) => transaction(db, async (tx, rejoue) => {
  const a = await lireAJour(tx, refAchat(db, achat.id), achat, ACHAT_OUVERT, { qui, rejoue, texte: CHANGE_FENETRE });
  if (!a) return;
  if (nombre(a.recu) > 0) throw new Refus(CHANGE_FENETRE);
  const d = await demandeDe(db, tx, a);
  tx.update(refAchat(db, a.id), { statut: "refuse", motif: motif.trim(), ...decision(qui), ...suite(a, qui) });
  if (d) tx.update(doc(db, DEMANDES, d.id), { statut: "refusee", motif: motif.trim(), refuseeNom: qui.nom || "", ...maj(qui) });
});
// Mis là par erreur, ou retrouvé en stock entre-temps : la demande redevient à traiter. Après l'accord, c'est
// réservé à la direction (règles d'accès), tant que rien n'est arrivé.
export const retirerAchat = (db, qui, achat) => transaction(db, async (tx, rejoue) => {
  const a = await lireAJour(tx, refAchat(db, achat.id), achat, ACHAT_OUVERT, { qui, rejoue });
  if (!a) return;
  if (nombre(a.recu) > 0) throw new Refus(CHANGE);
  const d = await demandeDe(db, tx, a);
  tx.update(refAchat(db, a.id), { statut: "annule", ...suite(a, qui) });
  if (d) tx.update(doc(db, DEMANDES, d.id), { statut: "envoyee", achat: "", ...maj(qui) });
});
// Le matériel acheté est arrivé : le stock monte de ce qui est vraiment là, même si c'est plus que prévu.
// achat est tel qu'il était à l'ouverture de la fenêtre : une entrée déjà notée par un essai coupé est
// reconnue et ne compte pas deux fois. fini : le reste n'arrivera pas.
// La demande redevient à traiter dès qu'il y a de quoi la servir, et garde l'achat : « arrivé au dépôt ». Si le
// technicien n'a pas compté dans la même unité, on ne sait pas : elle attend la fin de l'achat.
export const noterEntree = (db, qui, achat, quantite, fini = false) => transaction(db, async (tx) => {
  const c = await lireTx(tx, refAchat(db, achat.id));
  const recu = arrondi(nombre(achat.recu) + quantite);
  const complet = fini || recu >= c.quantite;
  if (c.version === achat.version + 1 && c.majPar === qui.uid && c.recu === recu && c.statut === (complet ? "recu" : "accepte")) return;
  if (c.version !== achat.version || c.statut !== "accepte") throw new Refus(CHANGE_FENETRE);
  const a = await lireTx(tx, doc(db, ARTICLES, c.article));
  if (a.unite !== c.unite) throw new Refus(`${c.nom} se compte maintenant en « ${a.unite} ». Cet achat est à refuser, puis à refaire.`);
  const d = await demandeDe(db, tx, c);
  const m = quantite > 0 ? bouger(db, tx, qui, a, { type: "entree", delta: quantite, achat: c.id }) : null;
  tx.update(refAchat(db, c.id), { ...(m ? { recu, dernierMouvement: m } : {}), ...(complet ? { statut: "recu", recuLe: serverTimestamp() } : {}), ...suite(c, qui) });
  if (d && (complet || (c.unite === d.unite && recu >= d.quantite))) tx.update(doc(db, DEMANDES, d.id), { statut: "envoyee", ...maj(qui) });
});

// ── Fiches de sortie ──────────────────────────────────────────────────────────
const refSortie = (db, id) => doc(db, SORTIES, id);
const RETOUR = { statut: "envoyee", sortie: "" };
const liensSortie = (id) => ({
  attendus: ["envoyee"],
  versAjout: () => ({ statut: "prete", sortie: id }),
  versRetrait: (d) => (d.sortie === id && d.statut === "prete" ? RETOUR : null),
});
const lignesSortie = (lignes) => lignes.map((l) => ({
  id: l.id, article: l.article, nom: l.nom, unite: l.unite, categorie: l.categorie, quantite: l.quantite, demande: l.demande || "", bon: l.bon || "",
}));
// Nouvelle fiche (sortie null) ou fiche préparée à changer. Rend son id.
export function enregistrerSortie(db, qui, sortie, { technicien, jour, lignes }, { essai = {} } = {}) {
  const ref = sortie ? refSortie(db, sortie.id) : reprendreEssai(essai, { technicien, jour, lignes }, () => [nouveau(db, SORTIES)])[0];
  return transaction(db, async (tx, rejoue) => {
    if (sortie) {
      const avant = await lireAJour(tx, ref, sortie, ["preparee"], { qui, rejoue, texte: CHANGE_FENETRE });
      if (!avant) return ref.id;
      if (estEntamee(avant)) throw new Refus(CHANGE_FENETRE);
      const ecrire = await relier(db, tx, qui, avant.lignes, lignes, liensSortie(ref.id));
      tx.update(ref, { jour, lignes: lignesSortie(lignes), ...suite(avant, qui) });
      ecrire();
      return ref.id;
    }
    if ((await tx.get(ref)).exists()) return ref.id;   // déjà écrite, la réponse s'était perdue
    const ecrire = await relier(db, tx, qui, [], lignes, liensSortie(ref.id));
    tx.set(ref, { technicien, jour, lignes: lignesSortie(lignes), statut: "preparee", remis: {}, retours: {}, version: 1, ...cree(qui), ...maj(qui) });
    ecrire();
    return ref.id;
  });
}
// Beaucoup d'articles demandés : par lots. Chaque lot quitte la fiche en même temps qu'il redevient à traiter :
// coupée en route, la fiche est plus courte mais toujours juste.
export async function annulerSortie(db, qui, sortie) {
  const ids = [...demandesDe(sortie.lignes)];
  const lots = ids.length ? enLots(ids) : [[]];
  let vue = sortie;
  for (const lot of lots) {
    const lignes = lot === lots[lots.length - 1] ? vue.lignes : vue.lignes.filter((l) => !lot.includes(l.demande));
    await transaction(db, async (tx, rejoue) => {
      const avant = await lireAJour(tx, refSortie(db, sortie.id), vue, ["preparee"], { qui, rejoue });
      if (!avant) return;
      if (estEntamee(avant)) throw new Refus(CHANGE);
      const demandes = await Promise.all(lot.map((id) => lireTx(tx, doc(db, DEMANDES, id))));
      tx.update(refSortie(db, sortie.id), { ...(lignes === vue.lignes ? { statut: "annulee" } : { lignes }), ...suite(avant, qui) });
      demandes.forEach((d) => { const c = liensSortie(sortie.id).versRetrait(d); if (c) tx.update(doc(db, DEMANDES, d.id), { ...c, ...maj(qui) }); });
    });
    vue = { ...vue, lignes, version: vue.version + 1 };
  }
}

// Le technicien confirme (ou le bureau à sa place). recus : { l1: quantité reçue }, 0 si elle manque ;
// manque : ce qu'il signale. Le stock baisse ligne par ligne, puis la fiche passe à « remise », avec sa
// signature. S'il n'a rien reçu du tout, elle se ferme sans signature et ses demandes redeviennent à traiter.
export async function confirmerSortie(db, qui, sortie, recus, manque = "", signature = "") {
  const ref = refSortie(db, sortie.id);
  // Rend vrai si cette personne a déjà tout terminé. Sinon, la fiche relue doit être celle de l'écran : mêmes
  // lignes (le bureau a pu en ajouter une), et rien de noté autrement que ce qui est déclaré maintenant (un
  // premier appui, dont la réponse s'est perdue, a pu compter 5 au lieu de 3).
  const terminee = (s) => {
    if (s.statut === "annulee") throw new Refus("Cette fiche vient d'être annulée : rien n'est sorti du stock. Appelle le bureau avant de prendre le matériel.");
    if (s.statut !== "preparee" && s.confirmePar !== qui.uid) throw new Refus("Cette fiche vient d'être confirmée par quelqu'un d'autre. Vérifie-la, et appelle le bureau s'il manque quelque chose.");
    const cle = (x) => JSON.stringify(x.lignes.map((l) => [l.id, l.article, l.quantite, l.demande || ""]));
    if (cle(s) !== cle(sortie) || (s.statut === "preparee" && !estEntamee(s) && s.version !== sortie.version)) throw new Refus(CHANGE);
    const autre = s.lignes.find((l) => l.id in recus && remisDe(s, l) && !remisDe(sortie, l) && remisDe(s, l) !== Math.min(recus[l.id], l.quantite));
    if (autre) throw new Refus(`${autre.nom} : ${fmtQte(remisDe(s, autre), autre.unite)} déjà ${accord("noté", remisDe(s, autre), autre.unite)}. Si c'est faux, ${qui.nom === s.technicien ? "dis-le au bureau" : "corrige-le au retour"}.`);
    return s.statut !== "preparee";
  };
  for (const l of sortie.lignes.filter((x) => !remisDe(sortie, x) && nombre(recus[x.id]) > 0)) {
    await transaction(db, async (tx) => {
      const s = await lireTx(tx, ref);
      if (terminee(s) || remisDe(s, l)) return;   // déjà passée (confirmation reprise après une coupure)
      // Notée « pas reçue » par un premier appui coupé en route : la demande est repartie au bureau, qui la
      // préparerait une deuxième fois
      const d = l.demande ? await lireTx(tx, doc(db, DEMANDES, l.demande)) : null;
      if (d && (d.statut !== "prete" || d.sortie !== s.id)) {
        const fin = qui.nom === s.technicien ? "Mets 0 pour cet article, puis finis." : estEntamee(s) ? "Réponds « Non, il ne l'a pas eu »." : "Annule cette fiche, puis prépare-la de nouveau.";
        throw new Refus(`${l.nom} : déjà noté comme pas reçu, et de nouveau à préparer. ${fin}`);
      }
      const rang = s.lignes.findIndex((x) => x.id === l.id);
      const q = Math.min(recus[l.id], l.quantite);
      const a = await lireTx(tx, doc(db, ARTICLES, l.article));
      const m = bouger(db, tx, qui, a, { type: "sortie", delta: -q, sortie: s.id, ligne: l.id, rang, technicien: s.technicien });
      tx.update(ref, { [`remis.${l.id}`]: q, dernierMouvement: m, ...suite(s, qui) });
    });
  }
  await avecDemandes(db, qui, [...demandesDe(sortie.lignes)], {
    lire: async (tx) => {
      const s = await lireTx(tx, ref);
      return terminee(s) ? null : s;
    },
    changer: (d, s) => {
      if (d.statut !== "prete" || d.sortie !== s.id) return null;
      const rangSortie = s.lignes.findIndex((l) => l.demande === d.id);
      const l = s.lignes[rangSortie];
      return remisDe(s, l) > 0 ? { statut: "remise", remiseLe: serverTimestamp(), quantiteRemise: remisDe(s, l), uniteRemise: l.unite, rangSortie } : RETOUR;
    },
    finir: (tx, s) => {
      if (signature && estEntamee(s)) tx.set(doc(db, SIGNATURES, s.id), { objet: "sortie", image: signature, par: qui.uid, creeLe: serverTimestamp() });
      tx.update(ref, {
        statut: estEntamee(s) ? "remise" : "rendue", confirmeLe: serverTimestamp(), confirmePar: qui.uid, confirmeNom: qui.nom || "",
        manque: manque.trim(), ...suite(s, qui),
      });
    },
  });
}

// retours : { l1: { rendu, abime, perdu } }, quantités à ajouter à ce qui est déjà noté. sortie est la
// fiche telle qu'elle était à l'ouverture de la fenêtre : un retour déjà noté par un essai coupé est
// reconnu et n'est pas compté deux fois. Le même noté par quelqu'un d'autre : refus, à vérifier.
export async function noterRetours(db, qui, sortie, retours) {
  for (const l of sortie.lignes.filter((x) => retours[x.id])) {
    await transaction(db, async (tx) => {
      const s = await lireTx(tx, refSortie(db, sortie.id));
      const rang = s.lignes.findIndex((x) => x?.id === l.id);
      const [avant, vu] = [retourDe(s, l), retourDe(sortie, l)];
      const { rendu = 0, abime = 0, perdu = 0 } = retours[l.id];
      const apres = { rendu: arrondi(vu.rendu + rendu), abime: arrondi(vu.abime + abime), perdu: arrondi(vu.perdu + perdu), n: vu.n + 1 };
      if (s.majPar === qui.uid && Object.keys(apres).every((k) => avant[k] === apres[k])) return;
      if (s.statut !== "remise" || rang < 0 || avant.n !== vu.n) throw new Refus(CHANGE_FENETRE);
      if (arrondi(rendu + abime + perdu) > resteDehors(s, l)) throw new Refus(`${l.nom} : plus que ce qui est sorti.`);
      const a = await lireTx(tx, doc(db, ARTICLES, l.article));
      const m = bouger(db, tx, qui, a, {
        type: "retour", delta: rendu, deltaAbime: abime, perdu, sortie: s.id, ligne: l.id, rang, technicien: s.technicien,
      });
      const fini = sortieSoldee({ ...s, retours: { ...s.retours, [l.id]: apres } });
      tx.update(refSortie(db, s.id), { [`retours.${l.id}`]: apres, dernierMouvement: m, ...(fini ? { statut: "rendue" } : {}), ...suite(s, qui) });
    });
  }
}
