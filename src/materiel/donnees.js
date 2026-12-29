// Matériel : lectures et écritures Firestore. Chaque écriture respecte firestore-regles-materiel.rules
// (copie de test : regles.testutil.js).
// Le stock ne bouge jamais seul : article, mouvement et fiche (ou bon) sont écrits dans la même
// transaction, un article à la fois (les règles limitent le nombre de documents relus). Une opération
// coupée en route se reprend : les lignes déjà faites ne sont pas refaites.
import {
  collection, doc, documentId, limit, onSnapshot, orderBy, query, runTransaction, serverTimestamp, where, writeBatch,
} from "firebase/firestore";
import {
  DEMANDE_OUVERTE, LISTE_DEPART, arrondi, estEntamee, nombre, norm, numero, rangDe, recuDe, remisDe, resteARecevoir,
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

// ── Lectures en direct ────────────────────────────────────────────────────────
// Chaque fonction rend celle qui arrête le suivi. cb reçoit la liste, err l'erreur Firestore.
const suivre = (q, cb, err) => onSnapshot(q, (s) => cb(s.docs.map((d) => ({ id: d.id, ...d.data() }))), err);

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
// Écritures en nombre : par lots de 8 (les règles relisent la fiche users à chaque document)
async function parLots(db, liste, ecrire) {
  for (let i = 0; i < liste.length; i += 8) {
    const b = writeBatch(db);
    liste.slice(i, i + 8).forEach((x) => ecrire(b, x));
    await b.commit();
  }
}
// Relit une fiche et vérifie que personne ne l'a changée depuis qu'elle est à l'écran
async function lireAJour(tx, ref, connue, statuts) {
  const d = await lireTx(tx, ref);
  if (d.version !== connue.version || !statuts.includes(d.statut)) throw new Refus(CHANGE);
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
export async function creerArticle(db, qui, champs) {
  const ref = nouveau(db, ARTICLES);
  const b = writeBatch(db);
  b.set(ref, fiche(qui, champs));
  await b.commit();
  return ref.id;
}
// champs : parmi nom, categorie, unite, seuil, actif
export async function modifierArticle(db, article, champs) {
  const b = writeBatch(db);
  b.update(doc(db, ARTICLES, article.id), champs);
  await b.commit();
}
// Ajoute les articles de la liste de départ qui n'existent pas encore. Rend leur nombre.
export async function chargerListeDepart(db, qui, articles) {
  const connus = new Set(articles.map((a) => norm(a.nom)));
  const manquants = LISTE_DEPART.filter((a) => !connus.has(norm(a.nom)));
  if (!manquants.length) return 0;
  await parLots(db, manquants, (b, a) => b.set(nouveau(db, ARTICLES), fiche(qui, a)));
  return manquants.length;
}
// Correction tracée : delta et deltaAbime en plus ou en moins, motif obligatoire
export const corrigerStock = (db, qui, article, { delta = 0, deltaAbime = 0, motif }) =>
  runTransaction(db, async (tx) => {
    const a = await lireTx(tx, doc(db, ARTICLES, article.id));
    if (a.dernierMouvement !== article.dernierMouvement) throw new Refus("Le stock de cet article vient de bouger. Vérifie-le puis recommence.");
    bouger(db, tx, qui, a, { type: "correction", delta, deltaAbime, motif: motif.trim() });
  });

// ── Demandes ──────────────────────────────────────────────────────────────────
// lignes : [{ article: id ou "", nom, unite, quantite }], une demande par article
export async function envoyerDemande(db, qui, { technicien, lignes, jour, chantier = "", remarque = "" }) {
  await parLots(db, lignes, (b, l) => b.set(nouveau(db, DEMANDES), {
    technicien, article: l.article || "", nom: l.nom.trim(), unite: l.unite, quantite: l.quantite,
    jour, chantier: chantier.trim(), remarque: remarque.trim(),
    statut: "envoyee", commande: "", sortie: "", livraisonPrevue: "", motif: "",
    par: qui.uid, creeLe: serverTimestamp(), ...maj(qui),
  }));
}
export const annulerDemande = (db, qui, demande) => runTransaction(db, async (tx) => {
  const ref = doc(db, DEMANDES, demande.id);
  const d = await lireTx(tx, ref);
  if (d.statut !== "envoyee") throw new Refus("Emilie a déjà commencé à la traiter : appelle le bureau.");
  tx.update(ref, { statut: "annulee", ...maj(qui) });
});
export const refuserDemande = (db, qui, demande, motif) => runTransaction(db, async (tx) => {
  const ref = doc(db, DEMANDES, demande.id);
  const d = await lireTx(tx, ref);
  if (d.statut !== "envoyee") throw new Refus(CHANGE);
  tx.update(ref, { statut: "refusee", motif: motif.trim(), refuseeNom: qui.nom || "", ...maj(qui) });
});

// Demandes liées à une fiche ou à un bon, ajoutées et retirées par un enregistrement. Lectures
// d'abord (obligation des transactions), écritures dans la fonction rendue.
const demandesDe = (lignes) => new Set((lignes || []).flatMap((l) => l.demandes || (l.demande ? [l.demande] : [])));
async function relier(db, tx, qui, avant, apres, { attendus, versAjout, versRetrait }) {
  const [a, b] = [demandesDe(avant), demandesDe(apres)];
  const lire = (ids) => Promise.all(ids.map((id) => lireTx(tx, doc(db, DEMANDES, id))));
  const ajoutees = await lire([...b].filter((id) => !a.has(id)));
  const retirees = await lire([...a].filter((id) => !b.has(id)));
  const perdue = ajoutees.find((d) => !attendus.includes(d.statut));
  if (perdue) throw new Refus(`La demande « ${perdue.nom} » vient de changer. Vérifie-la puis recommence.`);
  return () => {
    ajoutees.forEach((d) => tx.update(doc(db, DEMANDES, d.id), { ...versAjout(d), ...maj(qui) }));
    retirees.forEach((d) => { const c = versRetrait(d); if (c) tx.update(doc(db, DEMANDES, d.id), { ...c, ...maj(qui) }); });
  };
}

// ── Bons de commande ──────────────────────────────────────────────────────────
const refCommande = (db, id) => doc(db, COMMANDES, id);
const liensCommande = (id) => ({
  attendus: ["envoyee"],
  versAjout: () => ({ statut: "commande", commande: id }),
  versRetrait: (d) => (d.commande === id && d.statut === "commande" ? { statut: "envoyee", commande: "", livraisonPrevue: "" } : null),
});
const contenuCommande = (c) => ({
  fournisseur: c.fournisseur.trim(), livraisonPrevue: c.livraisonPrevue || "", port: nombre(c.port),
  lignes: c.lignes.map((l) => ({
    id: l.id, article: l.article, nom: l.nom, unite: l.unite, reference: (l.reference || "").trim(), pour: l.pour || "",
    quantite: l.quantite, prixHT: l.prixHT, demandes: l.demandes || [],
  })),
});
// Nouveau bon (commande null) ou bon à compléter. envoyer : part à la validation de la direction.
// Rend le numéro du bon.
export const enregistrerCommande = (db, qui, commande, contenu, { envoyer = false, annee, connues = [] } = {}) =>
  runTransaction(db, async (tx) => {
    const statut = envoyer ? "a-valider" : "brouillon";
    const envoi = envoyer ? { envoyeeLe: serverTimestamp() } : {};
    if (commande) {
      const avant = await lireAJour(tx, refCommande(db, commande.id), commande, ["brouillon", "a-valider"]);
      const ecrire = await relier(db, tx, qui, avant.lignes, contenu.lignes, liensCommande(commande.id));
      tx.update(refCommande(db, commande.id), { ...contenuCommande(contenu), statut, ...envoi, ...suite(avant, qui) });
      ecrire();
      return commande.id;
    }
    // Premier numéro libre : deux bons créés en même temps n'ont jamais le même
    let n = connues.filter((c) => c.id.startsWith(`BC-${annee}-`)).reduce((m, c) => Math.max(m, rangDe(c.id)), 0) + 1;
    while ((await tx.get(refCommande(db, numero(annee, n)))).exists()) n += 1;
    const id = numero(annee, n);
    const ecrire = await relier(db, tx, qui, [], contenu.lignes, liensCommande(id));
    tx.set(refCommande(db, id), { ...contenuCommande(contenu), statut, recu: {}, version: 1, ...envoi, ...cree(qui), ...maj(qui) });
    ecrire();
    return id;
  });

const changerCommande = (db, qui, commande, statuts, champs) => runTransaction(db, async (tx) => {
  const avant = await lireAJour(tx, refCommande(db, commande.id), commande, statuts);
  tx.update(refCommande(db, commande.id), { ...champs, ...suite(avant, qui) });
});
// Emilie reprend un bon envoyé pour le changer
export const reprendreCommande = (db, qui, c) => changerCommande(db, qui, c, ["a-valider"], { statut: "brouillon" });
export const renvoyerCommande = (db, qui, c, texte) =>
  changerCommande(db, qui, c, ["a-valider"], { statut: "brouillon", renvoi: texte.trim(), renvoiNom: qui.nom || "" });
export const validerCommande = (db, qui, c) => changerCommande(db, qui, c, ["a-valider"],
  { statut: "validee", valideeLe: serverTimestamp(), valideePar: qui.uid, valideeNom: qui.nomComplet || qui.nom || "" });
export const cloturerCommande = (db, qui, c) =>
  changerCommande(db, qui, c, ["commandee"], { statut: "recue", recueLe: serverTimestamp(), cloture: true });

// Le bon est parti chez le fournisseur, ou sa date de livraison change : la date suit sur les demandes
export const noterCommandee = (db, qui, commande, livraisonPrevue) => runTransaction(db, async (tx) => {
  const avant = await lireAJour(tx, refCommande(db, commande.id), commande, ["validee", "commandee"]);
  const demandes = await Promise.all([...demandesDe(avant.lignes)].map((id) => lireTx(tx, doc(db, DEMANDES, id))));
  tx.update(refCommande(db, commande.id), {
    ...(avant.statut === "validee" ? { statut: "commandee", commandeeLe: serverTimestamp() } : {}),
    livraisonPrevue, ...suite(avant, qui),
  });
  demandes.filter((d) => d.statut === "commande" && d.commande === commande.id)
    .forEach((d) => tx.update(doc(db, DEMANDES, d.id), { livraisonPrevue, ...maj(qui) }));
});
export const annulerCommande = (db, qui, commande) => runTransaction(db, async (tx) => {
  const avant = await lireAJour(tx, refCommande(db, commande.id), commande, ["brouillon", "a-valider", "validee", "commandee"]);
  const ecrire = await relier(db, tx, qui, avant.lignes, [], liensCommande(commande.id));
  tx.update(refCommande(db, commande.id), { statut: "annulee", annuleeLe: serverTimestamp(), ...suite(avant, qui) });
  ecrire();
});

// recus : { l1: quantité livrée aujourd'hui }. Une transaction par article ; le bon passe à « reçu »
// avec la dernière ligne.
export async function noterLivraison(db, qui, commande, recus) {
  for (const l of commande.lignes.filter((x) => nombre(recus[x.id]) > 0)) {
    await runTransaction(db, async (tx) => {
      const c = await lireTx(tx, refCommande(db, commande.id));
      const rang = c.lignes.findIndex((x) => x.id === l.id);
      const ligne = c.lignes[rang];
      if (c.statut !== "commandee" || !ligne || recuDe(c, ligne) !== recuDe(commande, l)) throw new Refus(CHANGE);
      const q = recus[l.id];
      if (q > resteARecevoir(c, ligne)) throw new Refus(`${l.nom} : plus que la quantité commandée.`);
      const a = await lireTx(tx, doc(db, ARTICLES, l.article));
      const recu = arrondi(recuDe(c, ligne) + q);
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
export const enregistrerSortie = (db, qui, sortie, { technicien, jour, lignes }) => runTransaction(db, async (tx) => {
  if (sortie) {
    const avant = await lireAJour(tx, refSortie(db, sortie.id), sortie, ["preparee"]);
    if (estEntamee(avant)) throw new Refus(CHANGE);
    const ecrire = await relier(db, tx, qui, avant.lignes, lignes, liensSortie(sortie.id));
    tx.update(refSortie(db, sortie.id), { jour, lignes: lignesSortie(lignes), ...suite(avant, qui) });
    ecrire();
    return sortie.id;
  }
  const ref = nouveau(db, SORTIES);
  const ecrire = await relier(db, tx, qui, [], lignes, liensSortie(ref.id));
  tx.set(ref, { technicien, jour, lignes: lignesSortie(lignes), statut: "preparee", remis: {}, retours: {}, version: 1, ...cree(qui), ...maj(qui) });
  ecrire();
  return ref.id;
});
export const annulerSortie = (db, qui, sortie) => runTransaction(db, async (tx) => {
  const avant = await lireAJour(tx, refSortie(db, sortie.id), sortie, ["preparee"]);
  if (estEntamee(avant)) throw new Refus(CHANGE);
  const ecrire = await relier(db, tx, qui, avant.lignes, [], liensSortie(sortie.id));
  tx.update(refSortie(db, sortie.id), { statut: "annulee", ...suite(avant, qui) });
  ecrire();
});

// Le technicien confirme (ou le bureau à sa place). recus : { l1: quantité reçue }, 0 si elle manque ;
// manque : ce qu'il signale. Le stock baisse ligne par ligne, puis la fiche passe à « remise ».
export async function confirmerSortie(db, qui, sortie, recus, manque = "") {
  const recu = (l) => remisDe(sortie, l) || nombre(recus[l.id]);
  if (!sortie.lignes.some((l) => recu(l) > 0)) throw new Refus("Rien n'est coché comme reçu : préviens le bureau.");
  for (const l of sortie.lignes.filter((x) => !remisDe(sortie, x) && nombre(recus[x.id]) > 0)) {
    await runTransaction(db, async (tx) => {
      const s = await lireTx(tx, refSortie(db, sortie.id));
      const rang = s.lignes.findIndex((x) => x.id === l.id);
      const ligne = s.lignes[rang];
      if (s.statut !== "preparee" || !ligne || ligne.article !== l.article || ligne.quantite !== l.quantite) throw new Refus(CHANGE);
      if (remisDe(s, ligne)) return;   // déjà passée (confirmation reprise après une coupure)
      const q = Math.min(recus[l.id], ligne.quantite);
      const a = await lireTx(tx, doc(db, ARTICLES, l.article));
      const m = bouger(db, tx, qui, a, { type: "sortie", delta: -q, sortie: s.id, ligne: l.id, rang, technicien: s.technicien });
      tx.update(refSortie(db, s.id), { [`remis.${l.id}`]: q, dernierMouvement: m, ...suite(s, qui) });
    });
  }
  await runTransaction(db, async (tx) => {
    const s = await lireTx(tx, refSortie(db, sortie.id));
    if (s.statut !== "preparee") return;
    const liees = await Promise.all(s.lignes.filter((l) => l.demande)
      .map(async (l) => ({ l, d: await lireTx(tx, doc(db, DEMANDES, l.demande)) })));
    tx.update(refSortie(db, s.id), {
      statut: "remise", confirmeLe: serverTimestamp(), confirmePar: qui.uid, confirmeNom: qui.nom || "", manque: manque.trim(), ...suite(s, qui),
    });
    liees.filter(({ d }) => d.statut === "prete" && d.sortie === s.id).forEach(({ l, d }) => tx.update(doc(db, DEMANDES, d.id), {
      ...(remisDe(s, l) > 0 ? { statut: "remise", remiseLe: serverTimestamp() } : retourDemande(d)), ...maj(qui),
    }));
  });
}

// retours : { l1: { rendu, abime, perdu } }, quantités à ajouter à ce qui est déjà noté
export async function noterRetours(db, qui, sortie, retours) {
  for (const l of sortie.lignes.filter((x) => retours[x.id])) {
    await runTransaction(db, async (tx) => {
      const s = await lireTx(tx, refSortie(db, sortie.id));
      const rang = s.lignes.findIndex((x) => x.id === l.id);
      const avant = retourDe(s, l);
      if (s.statut !== "remise" || rang < 0 || avant.n !== retourDe(sortie, l).n) throw new Refus(CHANGE);
      const { rendu = 0, abime = 0, perdu = 0 } = retours[l.id];
      if (arrondi(rendu + abime + perdu) > resteDehors(s, l)) throw new Refus(`${l.nom} : plus que ce qui est sorti.`);
      const a = await lireTx(tx, doc(db, ARTICLES, l.article));
      const m = bouger(db, tx, qui, a, {
        type: "retour", delta: rendu, deltaAbime: abime, perdu, sortie: s.id, ligne: l.id, rang, technicien: s.technicien,
      });
      const apres = { rendu: arrondi(avant.rendu + rendu), abime: arrondi(avant.abime + abime), perdu: arrondi(avant.perdu + perdu), n: avant.n + 1 };
      const fini = sortieSoldee({ ...s, retours: { ...s.retours, [l.id]: apres } });
      tx.update(refSortie(db, s.id), { [`retours.${l.id}`]: apres, dernierMouvement: m, ...(fini ? { statut: "rendue" } : {}), ...suite(s, qui) });
    });
  }
}
