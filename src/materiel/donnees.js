// Matériel : lectures et écritures Firestore. Chaque écriture respecte firestore-regles-materiel.rules
// (copie de test : regles.testutil.js).
// Le stock ne bouge jamais seul : article, mouvement et fiche (ou bon) sont écrits dans la même
// transaction, un article à la fois (les règles limitent le nombre de documents relus). Une opération
// coupée en route se reprend : les lignes déjà faites ne sont pas refaites.
import {
  collection, doc, documentId, getDocsFromServer, limit, onSnapshot, orderBy, query, runTransaction, serverTimestamp, where,
} from "firebase/firestore";
import {
  DEMANDE_OUVERTE, arrondi, erreurCommande, estEntamee, manquantsDepart, nombre, numero, numeroSuivant, rangDe, recuDe, remisDe, resteARecevoir,
  resteDehors, retourDe, sortieSoldee, toutRecu,
} from "./logique";

export const ARTICLES = "materielArticles";
export const DEMANDES = "materielDemandes";
export const COMMANDES = "materielCommandes";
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
// l'écran afficherait « aucune demande » à tort.
// Une ligne illisible (jamais écrite par l'app) est écartée plutôt que de bloquer tout l'écran.
const lisible = ({ id, data }) => {
  const d = { id, ...data };
  if ("lignes" in d) {
    d.lignes = (Array.isArray(d.lignes) ? d.lignes : []).filter((l) => l && typeof l === "object" && typeof l.id === "string")
      .map((l) => ("demandes" in l && !Array.isArray(l.demandes) ? { ...l, demandes: [] } : l));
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
export const suivreMesDemandes = (db, uid) => (cb, err) =>
  suivre(query(collection(db, DEMANDES), where("par", "==", uid)), cb, err);
// Fiches pas encore terminées, tous jours confondus
export const suivreSortiesOuvertes = (db) => (cb, err) =>
  suivre(query(collection(db, SORTIES), where("statut", "in", ["preparee", "remise"])), cb, err);
export const suivreSortiesDuJour = (db, jour) => (cb, err) =>
  suivre(query(collection(db, SORTIES), where("jour", "==", jour)), cb, err);
// Bons de cette année et de la précédente (prix et numéros repris)
export const suivreCommandes = (db, annee) => (cb, err) =>
  suivre(query(collection(db, COMMANDES), where(documentId(), ">=", `BC-${annee - 1}-`)), cb, err);
export const suivreAValider = (db) => (cb, err) =>
  suivre(query(collection(db, COMMANDES), where("statut", "==", "a-valider")), cb, err);
export const suivreMouvements = (db, combien = 50) => (cb, err) =>
  suivre(query(collection(db, MOUVEMENTS), orderBy("creeLe", "desc"), limit(combien)), cb, err);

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
// Les règles relisent la fiche users à chaque document écrit, et Firestore limite ces lectures à 20 par
// transaction : pas plus de 8 documents en plus de la fiche ou du bon.
export const LOT = 8;
const enLots = (liste) => Array.from({ length: Math.ceil(liste.length / LOT) }, (_, i) => liste.slice(i * LOT, (i + 1) * LOT));
// Essai gardé par l'écran d'un appui à l'autre. « Pas de réseau » alors que l'envoi était passé : le
// deuxième appui, avec le même contenu, reprend les mêmes identifiants et ne crée rien en double.
function reprendreEssai(essai, contenu, identifiants) {
  const cle = JSON.stringify(contenu);
  if (essai.cle !== cle) Object.assign(essai, { cle, refs: identifiants() });
  return essai.refs;
}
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
export const creerArticle = async (db, qui, champs) => (await creerListe(db, ARTICLES, [champs], (a) => fiche(qui, a)))[0];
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

// ── Demandes ──────────────────────────────────────────────────────────────────
// lignes : [{ article: id ou "", nom, unite, quantite }], une demande par article
export const envoyerDemande = (db, qui, { technicien, lignes, jour, chantier = "", remarque = "" }, essai) =>
  creerListe(db, DEMANDES, lignes.map((l) => ({
    technicien, article: l.article || "", nom: l.nom.trim(), unite: l.unite, quantite: l.quantite,
    jour, chantier: chantier.trim(), remarque: remarque.trim(),
  })), (demande) => ({
    ...demande, statut: "envoyee", commande: "", sortie: "", livraisonPrevue: "", motif: "",
    par: qui.uid, creeLe: serverTimestamp(), ...maj(qui),
  }), essai);
export const annulerDemande = (db, qui, demande) => transaction(db, async (tx) => {
  const ref = doc(db, DEMANDES, demande.id);
  const d = await lireTx(tx, ref);
  if (d.statut === "annulee") return;
  if (d.statut !== "envoyee") throw new Refus("Emilie a déjà commencé à la traiter : appelle le bureau.");
  tx.update(ref, { statut: "annulee", ...maj(qui) });
});
export const refuserDemande = (db, qui, demande, motif) => transaction(db, async (tx) => {
  const ref = doc(db, DEMANDES, demande.id);
  const d = await lireTx(tx, ref);
  if (d.statut === "refusee" && d.majPar === qui.uid) return;
  if (d.statut !== "envoyee") throw new Refus(CHANGE_FENETRE);
  tx.update(ref, { statut: "refusee", motif: motif.trim(), refuseeNom: qui.nom || "", ...maj(qui) });
});

// Demande sortie de son bon : l'app la compare de nouveau au stock
const LIBRE = { commande: "", livraisonPrevue: "" };
// Article livré, mais parti entre-temps avec un autre technicien : la demande redevient à traiter
export const remettreATraiter = (db, qui, demande) => transaction(db, async (tx) => {
  const ref = doc(db, DEMANDES, demande.id);
  const d = await lireTx(tx, ref);
  if (d.statut === "envoyee" && d.majPar === qui.uid) return;
  if (d.statut !== "commande") throw new Refus(CHANGE);
  tx.update(ref, { statut: "envoyee", ...LIBRE, ...maj(qui) });
});

// Demandes liées à une fiche ou à un bon, ajoutées et retirées par un enregistrement. Lectures
// d'abord (obligation des transactions), écritures dans la fonction rendue.
const listeDemandes = (lignes) => (lignes || []).flatMap((l) => l.demandes || (l.demande ? [l.demande] : []));
const demandesDe = (lignes) => new Set(listeDemandes(lignes));
async function relier(db, tx, qui, avant, apres, { attendus, versAjout, versRetrait }) {
  const [a, b] = [demandesDe(avant), demandesDe(apres)];
  const [plus, moins] = [[...b].filter((id) => !a.has(id)), [...a].filter((id) => !b.has(id))];
  // Ajoutée en même temps sur un autre écran, ou par un premier appui : elle compterait deux fois
  if (listeDemandes(apres).length !== b.size) throw new Refus("Cette demande y est déjà : rien n'a été ajouté. Ferme cette fenêtre.");
  if (plus.length + moins.length > LOT) throw new Refus(`Plus de ${LOT} demandes changées d'un coup : enregistre en plusieurs fois.`);
  const lire = (ids) => Promise.all(ids.map((id) => lireTx(tx, doc(db, DEMANDES, id))));
  const ajoutees = await lire(plus);
  const retirees = await lire(moins);
  const perdue = ajoutees.find((d) => !attendus.includes(d.statut));
  if (perdue) throw new Refus(`La demande « ${perdue.nom} » vient de changer. Vérifie-la puis recommence.`);
  return () => {
    ajoutees.forEach((d) => tx.update(doc(db, DEMANDES, d.id), { ...versAjout(d), ...maj(qui) }));
    retirees.forEach((d) => { const c = versRetrait(d); if (c) tx.update(doc(db, DEMANDES, d.id), { ...c, ...maj(qui) }); });
  };
}
// Un changement qui touche toutes les demandes d'une fiche ou d'un bon : par lots, la fiche avec le
// dernier. Coupé en route, le même bouton finit le travail : la fiche n'a pas encore changé, et les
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

// ── Bons de commande ──────────────────────────────────────────────────────────
const refCommande = (db, id) => doc(db, COMMANDES, id);
const liensCommande = (id) => ({
  attendus: ["envoyee"],
  versAjout: () => ({ statut: "commande", commande: id }),
  // déjà dans une fiche de sortie : elle y reste, mais n'attend plus ce bon
  versRetrait: (d) => (d.commande !== id ? null : d.statut === "commande" ? { statut: "envoyee", ...LIBRE } : d.statut === "prete" ? LIBRE : null),
});
const contenuCommande = (c) => ({
  fournisseur: c.fournisseur.trim(), livraisonPrevue: c.livraisonPrevue || "", port: nombre(c.port),
  lignes: c.lignes.map((l) => ({
    id: l.id, article: l.article, nom: l.nom, unite: l.unite, reference: (l.reference || "").trim(), pour: l.pour || "",
    quantite: l.quantite, prixHT: l.prixHT, demandes: l.demandes || [],
  })),
});
// Nouveau bon (commande null) ou bon à compléter. envoyer : part à la validation de la direction, et le
// message d'un renvoi précédent s'efface. essai : voir reprendreEssai. Rend le numéro du bon.
export function enregistrerCommande(db, qui, commande, contenu, { envoyer = false, annee, connues = [], essai = {}, admin = false } = {}) {
  const cle = JSON.stringify([contenuCommande(contenu), envoyer]);
  // Ce que cet écran a pu écrire sous essai.numero, avec ou sans réponse du serveur
  const noter = (id, version) => { essai.numero = id; essai.ecrits = [...(essai.ecrits || []), { version, cle, fournisseur: contenu.fournisseur.trim() }]; };
  return transaction(db, async (tx, rejoue) => {
    const statut = envoyer ? "a-valider" : "brouillon";
    const envoi = envoyer ? { envoyeeLe: serverTimestamp() } : {};
    let connu = commande;
    if (!connu && essai.numero) {
      // Bon déjà créé par cet écran sans qu'il l'ait su : le même contenu est enregistré, un autre le complète
      const s = await tx.get(refCommande(db, essai.numero));
      const d = s.exists() ? s.data() : {};
      const siens = d.creePar === qui.uid ? essai.ecrits.filter((e) => e.version === d.version && e.fournisseur === d.fournisseur) : [];
      if (siens.some((e) => e.cle === cle)) return essai.numero;
      if (siens.length && d.statut === "a-valider" && !admin) {
        throw new Refus(`Le premier envoi était passé : c'est ${essai.numero}, déjà à valider. Ferme ce bon, ouvre ${essai.numero} et choisis « Reprendre pour modifier ».`);
      }
      if (siens.length) connu = { id: essai.numero, version: d.version };
    }
    if (connu) {
      const avant = await lireAJour(tx, refCommande(db, connu.id), connu, ["brouillon", "a-valider"], { qui, rejoue });
      if (!avant) return connu.id;
      const ecrire = await relier(db, tx, qui, avant.lignes, contenu.lignes, liensCommande(connu.id));
      tx.update(refCommande(db, connu.id), {
        ...contenuCommande(contenu), statut, ...envoi, ...(envoyer && avant.renvoi ? { renvoi: "", renvoiNom: "" } : {}), ...suite(avant, qui),
      });
      ecrire();
      if (!commande) noter(connu.id, avant.version + 1);
      return connu.id;
    }
    // Premier numéro libre : deux bons créés en même temps n'ont jamais le même
    let n = rangDe(numeroSuivant(connues, annee));
    while ((await tx.get(refCommande(db, numero(annee, n)))).exists()) n += 1;
    const id = numero(annee, n);
    const ecrire = await relier(db, tx, qui, [], contenu.lignes, liensCommande(id));
    tx.set(refCommande(db, id), { ...contenuCommande(contenu), statut, recu: {}, version: 1, ...envoi, ...cree(qui), ...maj(qui) });
    ecrire();
    noter(id, 1);
    return id;
  });
}

const changerCommande = (db, qui, commande, statuts, champs, texte) => transaction(db, async (tx, rejoue) => {
  const avant = await lireAJour(tx, refCommande(db, commande.id), commande, statuts, { qui, rejoue, texte });
  if (avant) tx.update(refCommande(db, commande.id), { ...champs, ...suite(avant, qui) });
});
// Emilie reprend un bon envoyé pour le changer
export const reprendreCommande = (db, qui, c) => changerCommande(db, qui, c, ["a-valider"], { statut: "brouillon" });
export const renvoyerCommande = (db, qui, c, texte) =>
  changerCommande(db, qui, c, ["a-valider"], { statut: "brouillon", renvoi: texte.trim(), renvoiNom: qui.nom || "" }, CHANGE_FENETRE);
// La date de livraison demandée est figée avec le bon : c'est elle qui est imprimée sur le PDF
export const validerCommande = (db, qui, commande) => transaction(db, async (tx, rejoue) => {
  const avant = await lireAJour(tx, refCommande(db, commande.id), commande, ["a-valider"], { qui, rejoue });
  if (!avant) return;
  const probleme = erreurCommande(avant, true);
  if (probleme) throw new Refus(probleme);
  tx.update(refCommande(db, commande.id), {
    statut: "validee", valideeLe: serverTimestamp(), valideePar: qui.uid, valideeNom: qui.nomComplet || qui.nom || "",
    livraisonSouhaitee: avant.livraisonPrevue || "", ...suite(avant, qui),
  });
});

// Le bon est parti chez le fournisseur, ou sa date de livraison change : la date suit sur les demandes
export const noterCommandee = (db, qui, commande, livraisonPrevue) => avecDemandes(db, qui, [...demandesDe(commande.lignes)], {
  lire: (tx, rejoue) => lireAJour(tx, refCommande(db, commande.id), commande, ["validee", "commandee"], { qui, rejoue }),
  changer: (d) => (["commande", "prete"].includes(d.statut) && d.commande === commande.id && d.livraisonPrevue !== livraisonPrevue ? { livraisonPrevue } : null),
  finir: (tx, avant) => tx.update(refCommande(db, commande.id), {
    ...(avant.statut === "validee" ? { statut: "commandee", commandeeLe: serverTimestamp() } : {}), livraisonPrevue, ...suite(avant, qui),
  }),
});
// Les demandes d'un bon annulé, ou d'un article qui n'arrivera pas, redeviennent à traiter
export const annulerCommande = (db, qui, commande) => avecDemandes(db, qui, [...demandesDe(commande.lignes)], {
  lire: (tx, rejoue) => lireAJour(tx, refCommande(db, commande.id), commande, ["brouillon", "a-valider", "validee", "commandee"], { qui, rejoue }),
  changer: liensCommande(commande.id).versRetrait,
  finir: (tx, avant) => tx.update(refCommande(db, commande.id), { statut: "annulee", annuleeLe: serverTimestamp(), ...suite(avant, qui) }),
});
export const cloturerCommande = (db, qui, commande) =>
  avecDemandes(db, qui, [...demandesDe(commande.lignes.filter((l) => resteARecevoir(commande, l) > 0))], {
    lire: (tx, rejoue) => lireAJour(tx, refCommande(db, commande.id), commande, ["commandee"], { qui, rejoue }),
    changer: liensCommande(commande.id).versRetrait,
    finir: (tx, avant) => tx.update(refCommande(db, commande.id), { statut: "recue", recueLe: serverTimestamp(), cloture: true, ...suite(avant, qui) }),
  });

// recus : { l1: quantité livrée aujourd'hui }. Une transaction par article ; le bon passe à « reçu »
// avec la dernière ligne. commande est le bon tel qu'il était à l'ouverture de la fenêtre : une ligne déjà
// notée par un essai coupé est reconnue et n'entre pas deux fois en stock. La même quantité notée par
// quelqu'un d'autre est peut-être une autre livraison : refus, à vérifier.
export async function noterLivraison(db, qui, commande, recus) {
  for (const l of commande.lignes.filter((x) => nombre(recus[x.id]) > 0)) {
    await transaction(db, async (tx) => {
      const c = await lireTx(tx, refCommande(db, commande.id));
      const rang = c.lignes.findIndex((x) => x?.id === l.id);
      const ligne = c.lignes[rang];
      const q = recus[l.id];
      const recu = arrondi(recuDe(commande, l) + q);
      if (ligne && recuDe(c, ligne) === recu && c.majPar === qui.uid) return;
      if (c.statut !== "commandee" || !ligne || recuDe(c, ligne) !== recuDe(commande, l)) throw new Refus(CHANGE_FENETRE);
      if (q > resteARecevoir(c, ligne)) throw new Refus(`${l.nom} : plus que la quantité commandée.`);
      const a = await lireTx(tx, doc(db, ARTICLES, l.article));
      const m = bouger(db, tx, qui, a, { type: "entree", delta: q, commande: c.id, ligne: l.id, rang });
      const fini = toutRecu({ ...c, recu: { ...c.recu, [l.id]: recu } });
      tx.update(refCommande(db, c.id), {
        [`recu.${l.id}`]: recu, dernierMouvement: m, ...(fini ? { statut: "recue", recueLe: serverTimestamp() } : {}), ...suite(c, qui),
      });
    });
  }
}

// ── Fiches de sortie ──────────────────────────────────────────────────────────
const refSortie = (db, id) => doc(db, SORTIES, id);
const retourDemande = (d) => ({ statut: d.commande ? "commande" : "envoyee", sortie: "" });
const liensSortie = (id) => ({
  attendus: ["envoyee", "commande"],
  versAjout: () => ({ statut: "prete", sortie: id }),
  versRetrait: (d) => (d.sortie === id && d.statut === "prete" ? retourDemande(d) : null),
});
const lignesSortie = (lignes) => lignes.map((l) => ({
  id: l.id, article: l.article, nom: l.nom, unite: l.unite, categorie: l.categorie, quantite: l.quantite, demande: l.demande || "",
}));
// Nouvelle fiche (sortie null) ou fiche préparée à changer. Rend son id.
export function enregistrerSortie(db, qui, sortie, { technicien, jour, lignes }) {
  const ref = sortie ? refSortie(db, sortie.id) : nouveau(db, SORTIES);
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
export const annulerSortie = (db, qui, sortie) => avecDemandes(db, qui, [...demandesDe(sortie.lignes)], {
  lire: async (tx, rejoue) => {
    const avant = await lireAJour(tx, refSortie(db, sortie.id), sortie, ["preparee"], { qui, rejoue });
    if (avant && estEntamee(avant)) throw new Refus(CHANGE);
    return avant;
  },
  changer: liensSortie(sortie.id).versRetrait,
  finir: (tx, avant) => tx.update(refSortie(db, sortie.id), { statut: "annulee", ...suite(avant, qui) }),
});

// Le technicien confirme (ou le bureau à sa place). recus : { l1: quantité reçue }, 0 si elle manque ;
// manque : ce qu'il signale. Le stock baisse ligne par ligne, puis la fiche passe à « remise ». S'il n'a
// rien reçu du tout, elle se ferme et ses demandes redeviennent à traiter.
export async function confirmerSortie(db, qui, sortie, recus, manque = "") {
  const ref = refSortie(db, sortie.id);
  for (const l of sortie.lignes.filter((x) => !remisDe(sortie, x) && nombre(recus[x.id]) > 0)) {
    await transaction(db, async (tx) => {
      const s = await lireTx(tx, ref);
      const rang = s.lignes.findIndex((x) => x?.id === l.id);
      const ligne = s.lignes[rang];
      if (ligne && remisDe(s, ligne)) return;   // déjà passée (confirmation reprise après une coupure)
      // Changée par le bureau depuis qu'elle est à l'écran. Une fois entamée, elle ne change plus.
      if (s.statut !== "preparee" || (!estEntamee(s) && s.version !== sortie.version)
        || !ligne || ligne.article !== l.article || ligne.quantite !== l.quantite) throw new Refus(CHANGE);
      const q = Math.min(recus[l.id], ligne.quantite);
      const a = await lireTx(tx, doc(db, ARTICLES, l.article));
      const m = bouger(db, tx, qui, a, { type: "sortie", delta: -q, sortie: s.id, ligne: l.id, rang, technicien: s.technicien });
      tx.update(ref, { [`remis.${l.id}`]: q, dernierMouvement: m, ...suite(s, qui) });
    });
  }
  await avecDemandes(db, qui, [...demandesDe(sortie.lignes)], {
    lire: async (tx) => {
      const s = await lireTx(tx, ref);
      // Terminée par cette personne : rien à refaire. Par le bureau à sa place : ce qu'elle a noté n'y est pas.
      if (s.statut !== "preparee" && s.confirmePar === qui.uid) return null;
      if (s.statut !== "preparee") throw new Refus("Cette fiche vient d'être confirmée par quelqu'un d'autre. Vérifie-la, et appelle le bureau s'il manque quelque chose.");
      if (!estEntamee(s) && s.version !== sortie.version) throw new Refus(CHANGE);
      return s;
    },
    changer: (d, s) => {
      if (d.statut !== "prete" || d.sortie !== s.id) return null;
      const q = remisDe(s, s.lignes.find((l) => l.demande === d.id));
      return q > 0 ? { statut: "remise", remiseLe: serverTimestamp(), quantiteRemise: q } : retourDemande(d);
    },
    finir: (tx, s) => tx.update(ref, {
      statut: estEntamee(s) ? "remise" : "rendue", confirmeLe: serverTimestamp(), confirmePar: qui.uid, confirmeNom: qui.nom || "",
      manque: manque.trim(), ...suite(s, qui),
    }),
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
