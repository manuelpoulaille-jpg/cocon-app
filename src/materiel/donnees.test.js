import {
  annulerCommande, annulerDemande, annulerSortie, chargerListeDepart, cloturerCommande, confirmerSortie, corrigerStock,
  creerArticle, enregistrerCommande, enregistrerSortie, envoyerDemande, modifierArticle, noterCommandee, noterLivraison,
  noterRetours, refuserDemande, renvoyerCommande, reprendreCommande, suivreCommandes, suivreMouvements, suivreMesDemandes,
  suivreArticles, suivreSortiesOuvertes, reglages, remettreATraiter, validerCommande, messageErreur,
} from "./donnees";
import { EQUIPEMENT, CONSOMMABLE, LISTE_DEPART, demandeArrivee, equipementsDehors } from "./logique";
import { faux, lireTout, lireUn, reinitialiser, serverTimestamp, setDoc, updateDoc, deleteDoc, doc, writeBatch } from "./test/fauxFirestore.testutil";

jest.mock("firebase/firestore", () => require("./test/fauxFirestore.testutil"));

const db = {};
reglages.attente = 0;
const maintenant = serverTimestamp();
const DIMITRI = { uid: "u-d", nom: "Dimitri" };
const GEORGES = { uid: "u-g", nom: "Georges" };
const EMILIE = { uid: "u-e", nom: "Emilie" };
const MANUEL = { uid: "u-m", nom: "Manuel", nomComplet: "Manuel P." };
const comme = (qui) => { faux.uid = qui.uid; return qui; };
const refuse = (p) => expect(p).rejects.toMatchObject({ code: "permission-denied" });
const J = "2027-01-12";

beforeEach(() => reinitialiser(null, {
  "users/u-d": { role: "technicien", prenom: "Dimitri" },
  "users/u-g": { role: "technicien", prenom: "Georges" },
  "users/u-c": { role: "technicien", prenom: "Équipe" },
  "users/u-e": { role: "bureau", prenom: "Emilie" },
  "users/u-m": { role: "admin", prenom: "Manuel" },
}));

async function article(nom, stock = 0, plus = {}) {
  comme(MANUEL);
  const id = await creerArticle(db, MANUEL, { nom, categorie: CONSOMMABLE, unite: "unité", seuil: 0, ...plus });
  if (stock) await corrigerStock(db, MANUEL, { id, ...lireUn("materielArticles", id) }, { delta: stock, motif: "Inventaire" });
  return id;
}
const stock = (id) => lireUn("materielArticles", id).enStock;
const lire = (coll, id) => ({ id, ...lireUn(coll, id) });
const ligne = (id, art, quantite, plus = {}) => {
  const a = lireUn("materielArticles", art);
  return { id, article: art, nom: a.nom, unite: a.unite, categorie: a.categorie, quantite, demande: "", ...plus };
};
const ligneBC = (id, art, quantite, prixHT, demandes = []) => ({ ...ligne(id, art, quantite), prixHT, demandes, reference: "", pour: "" });
async function demande(qui, art, quantite, plus = {}) {
  comme(qui);
  const a = lireUn("materielArticles", art);
  const avant = new Set(lireTout("materielDemandes").map((d) => d.id));
  await envoyerDemande(db, qui, { technicien: qui.nom, jour: J, lignes: [{ article: art, nom: a.nom, unite: a.unite, quantite }], ...plus });
  return lireTout("materielDemandes").find((d) => !avant.has(d.id)).id;
}

test("du besoin au retour : commande validée, livrée, remise, rendue", async () => {
  const gants = await article("Gants", 1, { unite: "boîte", seuil: 3 });
  const d = await demande(DIMITRI, gants, 2, { remarque: "Il reste une seule boîte" });
  expect(lireUn("materielDemandes", d)).toMatchObject({ statut: "envoyee", technicien: "Dimitri", quantite: 2 });

  comme(EMILIE);
  const contenu = { fournisseur: "Fournisseur A", livraisonPrevue: "2027-01-22", port: 35, lignes: [ligneBC("l1", gants, 6, 9.5, [d])] };
  const id = await enregistrerCommande(db, EMILIE, null, contenu, { annee: 2027 });
  expect(id).toBe("BC-2027-001");
  expect(lireUn("materielDemandes", d)).toMatchObject({ statut: "commande", commande: id, livraisonPrevue: "" });
  await enregistrerCommande(db, EMILIE, lire("materielCommandes", id), contenu, { envoyer: true });
  await refuse(validerCommande(db, EMILIE, lire("materielCommandes", id)));

  comme(MANUEL);
  await validerCommande(db, MANUEL, lire("materielCommandes", id));
  expect(lireUn("materielCommandes", id)).toMatchObject({ statut: "validee", valideeNom: "Manuel P.", valideePar: "u-m" });

  comme(EMILIE);
  await noterCommandee(db, EMILIE, lire("materielCommandes", id), "2027-01-22");
  expect(lireUn("materielDemandes", d).livraisonPrevue).toBe("2027-01-22");
  await noterLivraison(db, EMILIE, lire("materielCommandes", id), { l1: 4 });
  expect(lireUn("materielCommandes", id)).toMatchObject({ statut: "commandee", recu: { l1: 4 } });
  await noterLivraison(db, EMILIE, lire("materielCommandes", id), { l1: 2 });
  expect(lireUn("materielCommandes", id)).toMatchObject({ statut: "recue", recu: { l1: 6 } });
  expect(stock(gants)).toBe(7);

  const s = await enregistrerSortie(db, EMILIE, null, { technicien: "Dimitri", jour: J, lignes: [ligne("l1", gants, 2, { demande: d })] });
  expect(lireUn("materielDemandes", d)).toMatchObject({ statut: "prete", sortie: s });
  expect(stock(gants)).toBe(7);

  comme(DIMITRI);
  await confirmerSortie(db, DIMITRI, lire("materielSorties", s), { l1: 2 });
  expect(stock(gants)).toBe(5);
  expect(lireUn("materielSorties", s)).toMatchObject({ statut: "remise", remis: { l1: 2 }, confirmeNom: "Dimitri", manque: "" });
  expect(lireUn("materielDemandes", d).statut).toBe("remise");
  await refuse(noterRetours(db, DIMITRI, lire("materielSorties", s), { l1: { rendu: 1 } }));

  comme(EMILIE);
  await noterRetours(db, EMILIE, lire("materielSorties", s), { l1: { rendu: 1 } });
  expect(stock(gants)).toBe(6);
  expect(lireUn("materielSorties", s)).toMatchObject({ statut: "rendue", retours: { l1: { rendu: 1, abime: 0, perdu: 0, n: 1 } } });
  // Le journal explique tout le stock
  const total = lireTout("materielMouvements").filter((m) => m.article === gants).reduce((t, m) => t + m.delta, 0);
  expect(total).toBe(stock(gants));
});

test("un technicien ne lit ni les prix ni le journal, et ne touche pas au stock", async () => {
  const a = await article("Masques", 24);
  comme(DIMITRI);
  const essai = (f) => new Promise((ok) => f(() => ok("lu"), (e) => ok(e.code)));
  expect(await essai(suivreCommandes(db, 2027))).toBe("permission-denied");
  expect(await essai(suivreMouvements(db))).toBe("permission-denied");
  expect(await essai(suivreSortiesOuvertes(db))).toBe("lu");
  expect(await essai(suivreMesDemandes(db, "u-d"))).toBe("lu");
  await refuse(corrigerStock(db, DIMITRI, lire("materielArticles", a), { delta: 5, motif: "Je complète" }));
  await refuse(updateDoc(doc(db, "materielArticles", a), { enStock: 100 }));
  await refuse(updateDoc(doc(db, "materielArticles", a), { nom: "Autre" }));
  await refuse(creerArticle(db, DIMITRI, { nom: "X", categorie: CONSOMMABLE, unite: "unité", seuil: 0 }));
  await refuse(enregistrerSortie(db, DIMITRI, null, { technicien: "Dimitri", jour: J, lignes: [ligne("l1", a, 1)] }));
  await refuse(enregistrerCommande(db, DIMITRI, null, { fournisseur: "F", livraisonPrevue: "", port: 0, lignes: [] }, { annee: 2027 }));
  expect(stock(a)).toBe(24);
});

test("chacun ses demandes et ses fiches ; le compte partagé n'en a pas", async () => {
  const a = await article("Masques", 24);
  const d = await demande(DIMITRI, a, 2);
  comme(GEORGES);
  await refuse(annulerDemande(db, GEORGES, lire("materielDemandes", d)));
  await refuse(envoyerDemande(db, GEORGES, { technicien: "Dimitri", jour: J, lignes: [{ article: a, nom: "Masques", unite: "unité", quantite: 1 }] }));
  comme(EMILIE);
  const s = await enregistrerSortie(db, EMILIE, null, { technicien: "Dimitri", jour: J, lignes: [ligne("l1", a, 2, { demande: d })] });
  comme(GEORGES);
  await refuse(confirmerSortie(db, GEORGES, lire("materielSorties", s), { l1: 2 }));
  const collab = comme({ uid: "u-c", nom: "Équipe" });
  await refuse(envoyerDemande(db, collab, { technicien: "Dimitri", jour: J, lignes: [{ article: a, nom: "Masques", unite: "unité", quantite: 1 }] }));
  await refuse(confirmerSortie(db, collab, lire("materielSorties", s), { l1: 2 }));
  expect(stock(a)).toBe(24);
});

test("il manque quelque chose : la ligne absente ne sort pas du stock et la demande revient au bureau", async () => {
  const [a, b, c] = [await article("Masques", 10), await article("Raticide", 6, { unite: "kg" }), await article("Harnais", 0, { categorie: EQUIPEMENT })];
  const [da, dbb] = [await demande(GEORGES, a, 4), await demande(GEORGES, b, 1.5)];
  comme(EMILIE);
  const s = await enregistrerSortie(db, EMILIE, null, { technicien: "Georges", jour: J, lignes: [ligne("l1", a, 4, { demande: da }), ligne("l2", b, 1.5, { demande: dbb }), ligne("l3", c, 1)] });
  comme(GEORGES);
  await confirmerSortie(db, GEORGES, lire("materielSorties", s), { l1: 3, l2: 0, l3: 0 }, "Pas de raticide");
  expect([stock(a), stock(b), stock(c)]).toEqual([7, 6, 0]);
  expect(lireUn("materielDemandes", da)).toMatchObject({ statut: "remise", quantite: 4, quantiteRemise: 3 });
  expect(lireUn("materielDemandes", dbb)).toMatchObject({ statut: "envoyee", sortie: "" });
  expect(lireUn("materielSorties", s)).toMatchObject({ statut: "remise", manque: "Pas de raticide", remis: { l1: 3 } });
  comme(EMILIE);
  await noterRetours(db, EMILIE, lire("materielSorties", s), { l1: { rendu: 0 } });
  expect(lireUn("materielSorties", s).statut).toBe("rendue");
});

test("confirmation coupée par le réseau : la reprise ne sort rien deux fois", async () => {
  const [a, b] = [await article("Masques", 10), await article("Gants", 10)];
  comme(EMILIE);
  const s = await enregistrerSortie(db, EMILIE, null, { technicien: "Dimitri", jour: J, lignes: [ligne("l1", a, 2), ligne("l2", b, 3)] });
  comme(DIMITRI);
  let k = 0;
  faux.coupure = () => { k += 1; if (k === 2) throw Object.assign(new Error("panne"), { code: "unavailable" }); };
  const panne = await confirmerSortie(db, DIMITRI, lire("materielSorties", s), { l1: 2, l2: 3 }).catch((e) => e);
  expect(messageErreur(panne)).toMatch(/Pas de réseau/);
  faux.coupure = null;
  expect([stock(a), stock(b)]).toEqual([8, 10]);
  comme(EMILIE);   // la fiche entamée ne se change plus
  await expect(annulerSortie(db, EMILIE, lire("materielSorties", s))).rejects.toThrow("vient de changer");
  comme(DIMITRI);
  await confirmerSortie(db, DIMITRI, lire("materielSorties", s), { l1: 2, l2: 3 });
  expect([stock(a), stock(b)]).toEqual([8, 7]);
  expect(lireUn("materielSorties", s).statut).toBe("remise");
  await confirmerSortie(db, DIMITRI, lire("materielSorties", s), { l1: 2, l2: 3 });
  expect([stock(a), stock(b)]).toEqual([8, 7]);
});

test("équipement : pas rendu, abîmé, perdu ; jamais plus que ce qui est sorti", async () => {
  const a = await article("Rallonge", 5, { categorie: EQUIPEMENT });
  comme(EMILIE);
  const s = await enregistrerSortie(db, EMILIE, null, { technicien: "Georges", jour: J, lignes: [ligne("l1", a, 4)] });
  await confirmerSortie(db, EMILIE, lire("materielSorties", s), { l1: 4 });   // à la place du technicien
  await expect(noterRetours(db, EMILIE, lire("materielSorties", s), { l1: { rendu: 5 } })).rejects.toThrow("plus que ce qui est sorti");
  await noterRetours(db, EMILIE, lire("materielSorties", s), { l1: { rendu: 1, abime: 1 } });
  expect(lireUn("materielSorties", s).statut).toBe("remise");
  expect(lireUn("materielArticles", a)).toMatchObject({ enStock: 2, abime: 1 });
  await noterRetours(db, EMILIE, lire("materielSorties", s), { l1: { rendu: 1, perdu: 1 } });
  expect(lireUn("materielSorties", s)).toMatchObject({ statut: "rendue", retours: { l1: { rendu: 2, abime: 1, perdu: 1, n: 2 } } });
  expect(lireUn("materielArticles", a)).toMatchObject({ enStock: 3, abime: 1 });
  await corrigerStock(db, EMILIE, lire("materielArticles", a), { delta: 1, deltaAbime: -1, motif: "Réparée" });
  expect(lireUn("materielArticles", a)).toMatchObject({ enStock: 4, abime: 0 });
});

test("bon validé : plus rien ne change, même pour la direction", async () => {
  const a = await article("Gants", 0);
  comme(EMILIE);
  const contenu = { fournisseur: "F", livraisonPrevue: "", port: 0, lignes: [ligneBC("l1", a, 6, 9.5)] };
  const id = await enregistrerCommande(db, EMILIE, null, contenu, { annee: 2027, envoyer: true });
  await expect(enregistrerCommande(db, EMILIE, lire("materielCommandes", id), { ...contenu, port: 1 })).rejects.toMatchObject({ code: "permission-denied" });
  await reprendreCommande(db, EMILIE, lire("materielCommandes", id));
  await enregistrerCommande(db, EMILIE, lire("materielCommandes", id), contenu, { envoyer: true });
  comme(MANUEL);
  await renvoyerCommande(db, MANUEL, lire("materielCommandes", id), "Prix à revoir");
  expect(lireUn("materielCommandes", id)).toMatchObject({ statut: "brouillon", renvoi: "Prix à revoir", renvoiNom: "Manuel" });
  comme(EMILIE);
  await enregistrerCommande(db, EMILIE, lire("materielCommandes", id), contenu, { envoyer: true });
  comme(MANUEL);
  await enregistrerCommande(db, MANUEL, lire("materielCommandes", id), { ...contenu, port: 10 }, { envoyer: true });
  await validerCommande(db, MANUEL, lire("materielCommandes", id));
  const c = lireUn("materielCommandes", id);
  for (const qui of [EMILIE, MANUEL]) {
    comme(qui);
    const maj = { majPar: qui.uid, version: c.version + 1, majLe: maintenant };
    await refuse(updateDoc(doc(db, "materielCommandes", id), { ...maj, port: 500 }));
    await refuse(updateDoc(doc(db, "materielCommandes", id), { ...maj, statut: "commandee", lignes: [] }));
    await refuse(updateDoc(doc(db, "materielCommandes", id), { ...maj, statut: "brouillon" }));
    await refuse(deleteDoc(doc(db, "materielCommandes", id)));
  }
  comme(EMILIE);
  await refuse(annulerCommande(db, EMILIE, lire("materielCommandes", id)));
  comme(MANUEL);
  await annulerCommande(db, MANUEL, lire("materielCommandes", id));
  expect(lireUn("materielCommandes", id).statut).toBe("annulee");
});

test("le bureau ne peut pas créer un bon déjà validé, ni refuser une demande, ni fixer un seuil", async () => {
  const a = await article("Gants", 0);
  const d = await demande(DIMITRI, a, 1);
  comme(EMILIE);
  await refuse(refuserDemande(db, EMILIE, lire("materielDemandes", d), "Non merci"));
  await refuse(modifierArticle(db, lire("materielArticles", a), { seuil: 4 }));
  await refuse(creerArticle(db, EMILIE, { nom: "X", categorie: CONSOMMABLE, unite: "unité", seuil: 2 }));
  await modifierArticle(db, lire("materielArticles", a), { nom: "Gants nitrile" });
  const base = { fournisseur: "F", livraisonPrevue: "", port: 0, lignes: [ligneBC("l1", a, 1, 1)], recu: {}, version: 1, creeNom: "", creePar: "u-e", majPar: "u-e", creeLe: maintenant, majLe: maintenant };
  await refuse(setDoc(doc(db, "materielCommandes", "BC-2027-001"), { ...base, statut: "validee" }));
  await refuse(setDoc(doc(db, "materielCommandes", "BC-2027-001"), { ...base, statut: "a-valider", valideePar: "u-m" }));
  await refuse(setDoc(doc(db, "materielCommandes", "commande"), { ...base, statut: "brouillon" }));
  comme(MANUEL);
  await modifierArticle(db, lire("materielArticles", a), { seuil: 4 });
  await refuserDemande(db, MANUEL, lire("materielDemandes", d), "On répare l'ancienne d'abord");
  expect(lireUn("materielDemandes", d)).toMatchObject({ statut: "refusee", refuseeNom: "Manuel" });
});

test("retirer une demande d'un bon ou d'une fiche la remet à traiter", async () => {
  const a = await article("Gants", 9);
  const [d1, d2] = [await demande(DIMITRI, a, 1), await demande(DIMITRI, a, 2)];
  comme(EMILIE);
  const contenu = (lignes) => ({ fournisseur: "F", livraisonPrevue: "", port: 0, lignes });
  const id = await enregistrerCommande(db, EMILIE, null, contenu([ligneBC("l1", a, 3, null, [d1, d2])]), { annee: 2027 });
  await enregistrerCommande(db, EMILIE, lire("materielCommandes", id), contenu([ligneBC("l1", a, 1, null, [d1])]));
  expect([lireUn("materielDemandes", d1).statut, lireUn("materielDemandes", d2).statut]).toEqual(["commande", "envoyee"]);
  const s = await enregistrerSortie(db, EMILIE, null, { technicien: "Dimitri", jour: J, lignes: [ligne("l1", a, 1, { demande: d1 }), ligne("l2", a, 2, { demande: d2 })] });
  await annulerSortie(db, EMILIE, lire("materielSorties", s));
  expect(lireUn("materielDemandes", d1)).toMatchObject({ statut: "commande", commande: id, sortie: "" });
  expect(lireUn("materielDemandes", d2)).toMatchObject({ statut: "envoyee", sortie: "" });
  await annulerCommande(db, EMILIE, lire("materielCommandes", id));
  expect(lireUn("materielDemandes", d1)).toMatchObject({ statut: "envoyee", commande: "" });
  comme(DIMITRI);
  await annulerDemande(db, DIMITRI, lire("materielDemandes", d2));
  comme(EMILIE);
  await expect(enregistrerCommande(db, EMILIE, null, contenu([ligneBC("l1", a, 2, null, [d2])]), { annee: 2027 })).rejects.toThrow("vient de changer");
});

test("deux écrans ouverts sur la même fiche : le second est prévenu", async () => {
  const a = await article("Gants", 9);
  comme(EMILIE);
  const contenu = { fournisseur: "F", livraisonPrevue: "", port: 0, lignes: [ligneBC("l1", a, 3, 2)] };
  const id = await enregistrerCommande(db, EMILIE, null, contenu, { annee: 2027 });
  const vieille = lire("materielCommandes", id);
  await enregistrerCommande(db, EMILIE, vieille, contenu);
  await expect(enregistrerCommande(db, EMILIE, vieille, contenu)).rejects.toThrow("vient de changer");
  const vieux = lire("materielArticles", a);
  await corrigerStock(db, EMILIE, vieux, { delta: 1, motif: "Inventaire" });
  await expect(corrigerStock(db, EMILIE, vieux, { delta: 1, motif: "Inventaire" })).rejects.toThrow("vient de bouger");
  expect(stock(a)).toBe(10);
  // Numéro suivant, même si l'écran ne connaît pas encore le premier bon
  expect(await enregistrerCommande(db, EMILIE, null, contenu, { annee: 2027 })).toBe("BC-2027-002");
});

test("livraison : jamais plus que commandé ; un bon livré en partie se clôture", async () => {
  const [a, b] = [await article("Gants", 0), await article("Insecticide", 0.3, { unite: "litre" })];
  comme(MANUEL);
  const id = await enregistrerCommande(db, MANUEL, null, { fournisseur: "F", livraisonPrevue: "", port: 0, lignes: [ligneBC("l1", a, 3, 2), ligneBC("l2", b, 0.4, 2)] }, { annee: 2027, envoyer: true });
  await validerCommande(db, MANUEL, lire("materielCommandes", id));
  comme(EMILIE);
  await expect(noterLivraison(db, EMILIE, lire("materielCommandes", id), { l1: 1 })).rejects.toThrow("vient de changer");
  await noterCommandee(db, EMILIE, lire("materielCommandes", id), "");
  await expect(noterLivraison(db, EMILIE, lire("materielCommandes", id), { l1: 4 })).rejects.toThrow("plus que la quantité");
  await noterLivraison(db, EMILIE, lire("materielCommandes", id), { l1: 3, l2: 0.1 });
  expect([stock(a), stock(b)]).toEqual([3, 0.4]);
  await cloturerCommande(db, EMILIE, lire("materielCommandes", id));
  expect(lireUn("materielCommandes", id)).toMatchObject({ statut: "recue", cloture: true });
});

test("liste de départ : ajoutée une seule fois, stock à zéro", async () => {
  comme(EMILIE);
  await creerArticle(db, EMILIE, { nom: "  gants ", categorie: CONSOMMABLE, unite: "paire", seuil: 0 });
  expect(await chargerListeDepart(db, EMILIE)).toBe(LISTE_DEPART.length - 1);
  expect(await chargerListeDepart(db, EMILIE)).toBe(0);
  expect(lireTout("materielArticles").every((x) => x.enStock === 0)).toBe(true);
});

test("le stock ne bouge pas sans une ligne du journal qui lui correspond", async () => {
  const [a, b] = [await article("Gants", 9), await article("Masques", 9)];
  comme(EMILIE);
  const dernier = lireUn("materielArticles", b).dernierMouvement;
  await refuse(updateDoc(doc(db, "materielArticles", a), { enStock: 50 }));
  await refuse(updateDoc(doc(db, "materielArticles", a), { enStock: 18, dernierMouvement: dernier }));
  const m = lireTout("materielMouvements")[0];
  await refuse(updateDoc(doc(db, "materielMouvements", m.id), { delta: 1 }));
  await refuse(deleteDoc(doc(db, "materielMouvements", m.id)));
  await refuse(setDoc(doc(db, "materielMouvements", "seul"), { ...m, id: "seul", par: "u-e", creeLe: maintenant }));
  await refuse(corrigerStock(db, EMILIE, lire("materielArticles", a), { delta: 1, motif: "ok" }));
});

// ── Défauts trouvés à la relecture du 29/12/2026 ──────────────────────────────
const suivant = (coll, id, qui) => ({ version: lireUn(coll, id).version + 1, majLe: maintenant, majPar: qui.uid });
async function bonCommande(lignes, statut = "commandee", plus = {}) {
  comme(EMILIE);
  const id = await enregistrerCommande(db, EMILIE, null, { fournisseur: "F", livraisonPrevue: "2027-01-22", port: 0, lignes, ...plus }, { annee: 2027, envoyer: true });
  if (statut === "a-valider") return id;
  comme(MANUEL);
  await validerCommande(db, MANUEL, lire("materielCommandes", id));
  comme(EMILIE);
  if (statut === "commandee") await noterCommandee(db, EMILIE, lire("materielCommandes", id), "2027-01-22");
  return id;
}
async function sortie(technicien, lignes) {
  comme(EMILIE);
  return enregistrerSortie(db, EMILIE, null, { technicien, jour: J, lignes });
}
const enPanneApres = (nb) => { let k = 0; faux.coupure = () => { k += 1; if (k > nb) throw Object.assign(new Error("panne"), { code: "unavailable" }); }; };

test("rien reçu du tout : la fiche se ferme, le message reste, la demande revient au bureau", async () => {
  const a = await article("Harnais", 1, { categorie: EQUIPEMENT });
  const d = await demande(GEORGES, a, 1);
  const s = await sortie("Georges", [ligne("l1", a, 1, { demande: d })]);
  comme(GEORGES);
  await confirmerSortie(db, GEORGES, lire("materielSorties", s), { l1: 0 }, "Pas de harnais au dépôt");
  expect(stock(a)).toBe(1);
  expect(lireUn("materielSorties", s)).toMatchObject({ statut: "rendue", remis: {}, manque: "Pas de harnais au dépôt" });
  expect(lireUn("materielDemandes", d)).toMatchObject({ statut: "envoyee", sortie: "" });
});

test("livraison ou retours coupés par le réseau : le deuxième appui ne compte rien deux fois", async () => {
  const [a, b] = [await article("Gants"), await article("Masques")];
  const id = await bonCommande([ligneBC("l1", a, 10, 2), ligneBC("l2", b, 5, 1)]);
  const vu = lire("materielCommandes", id);
  enPanneApres(1);
  await expect(noterLivraison(db, EMILIE, vu, { l1: 4, l2: 5 })).rejects.toMatchObject({ code: "unavailable" });
  faux.coupure = null;
  await noterLivraison(db, EMILIE, vu, { l1: 4, l2: 5 });
  expect([stock(a), stock(b), lireUn("materielCommandes", id).statut]).toEqual([4, 5, "commandee"]);
  // Le reste arrive : le bon se termine, et un appui de trop ne change rien
  const reste = lire("materielCommandes", id);
  await noterLivraison(db, EMILIE, reste, { l1: 6 });
  await noterLivraison(db, EMILIE, reste, { l1: 6 });
  expect([stock(a), lireUn("materielCommandes", id).statut]).toEqual([10, "recue"]);
  // Un autre écran a noté autre chose entre-temps : refus
  await expect(noterLivraison(db, EMILIE, vu, { l1: 3 })).rejects.toThrow("vient de changer");

  const r = await article("Rallonge", 4, { categorie: EQUIPEMENT });
  const s = await sortie("Georges", [ligne("l1", r, 4), ligne("l2", b, 2)]);
  await confirmerSortie(db, EMILIE, lire("materielSorties", s), { l1: 4, l2: 2 });
  const dehors = lire("materielSorties", s);
  enPanneApres(1);
  await expect(noterRetours(db, EMILIE, dehors, { l1: { rendu: 2 }, l2: { rendu: 0 } })).rejects.toMatchObject({ code: "unavailable" });
  faux.coupure = null;
  await noterRetours(db, EMILIE, dehors, { l1: { rendu: 2 }, l2: { rendu: 0 } });
  expect(stock(r)).toBe(2);
  expect(lireUn("materielSorties", s)).toMatchObject({ statut: "remise", retours: { l1: { rendu: 2, n: 1 }, l2: { n: 1 } } });
  expect(equipementsDehors([lire("materielSorties", s)], "2027-01-13")).toHaveLength(1);
});

test("réponse perdue : rejoué par Firestore, rien n'est créé en double", async () => {
  const a = await article("Gants", 9);
  comme(DIMITRI);
  faux.rejouer = 1;
  await envoyerDemande(db, DIMITRI, { technicien: "Dimitri", jour: J, lignes: [{ article: a, nom: "Gants", unite: "unité", quantite: 1 }, { article: "", nom: "Lampe", unite: "unité", quantite: 1 }] });
  expect(lireTout("materielDemandes")).toHaveLength(2);
  comme(EMILIE);
  faux.rejouer = 1;
  await enregistrerSortie(db, EMILIE, null, { technicien: "Dimitri", jour: J, lignes: [ligne("l1", a, 1)] });
  expect(lireTout("materielSorties")).toHaveLength(1);
  const contenu = { fournisseur: "F", livraisonPrevue: "", port: 0, lignes: [ligneBC("l1", a, 3, 2)] };
  faux.rejouer = 1;
  expect(await enregistrerCommande(db, EMILIE, null, contenu, { annee: 2027 })).toBe("BC-2027-001");
  expect(await enregistrerCommande(db, EMILIE, null, contenu, { annee: 2027 })).toBe("BC-2027-002");
  expect(lireTout("materielCommandes")).toHaveLength(2);
  faux.rejouer = 1;
  await chargerListeDepart(db, EMILIE);
  expect(lireTout("materielArticles")).toHaveLength(LISTE_DEPART.length);
});

test("deux techniciens confirment le même article en même temps : le second passe quand même", async () => {
  const a = await article("Gants", 10);
  const s = await sortie("Georges", [ligne("l1", a, 3)]);
  comme(GEORGES);
  let k = 0;
  faux.coupure = () => { k += 1; if (k === 1) faux.docs.set(`materielArticles/${a}`, { ...lireUn("materielArticles", a), enStock: 8, dernierMouvement: "autre" }); };
  await confirmerSortie(db, GEORGES, lire("materielSorties", s), { l1: 3 });
  faux.coupure = null;
  expect(stock(a)).toBe(5);
});

test("beaucoup de demandes sur une fiche ou un bon : les limites de Firestore sont respectées", async () => {
  const a = await article("Gants", 40);
  const demandes = [];
  for (let i = 0; i < 12; i += 1) demandes.push(await demande(DIMITRI, a, 1));
  const etats = () => [...new Set(demandes.map((d) => lireUn("materielDemandes", d).statut))];
  const parDemande = demandes.map((d, i) => ligne(`l${i + 1}`, a, 1, { demande: d }));
  comme(EMILIE);
  await expect(enregistrerSortie(db, EMILIE, null, { technicien: "Dimitri", jour: J, lignes: parDemande })).rejects.toThrow("en plusieurs fois");
  const s = await enregistrerSortie(db, EMILIE, null, { technicien: "Dimitri", jour: J, lignes: parDemande.slice(0, 8) });
  await enregistrerSortie(db, EMILIE, lire("materielSorties", s), { technicien: "Dimitri", jour: J, lignes: parDemande });
  await annulerSortie(db, EMILIE, lire("materielSorties", s));
  expect(etats()).toEqual(["envoyee"]);

  const contenu = (n) => ({ fournisseur: "F", livraisonPrevue: "", port: 0, lignes: [ligneBC("l1", a, 12, 1, demandes.slice(0, n))] });
  const bon = async () => {
    comme(EMILIE);
    const id = await enregistrerCommande(db, EMILIE, null, contenu(8), { annee: 2027 });
    await enregistrerCommande(db, EMILIE, lire("materielCommandes", id), contenu(12), { envoyer: true });
    comme(MANUEL);
    await validerCommande(db, MANUEL, lire("materielCommandes", id));
    await noterCommandee(db, MANUEL, lire("materielCommandes", id), "2027-01-22");
    return id;
  };
  const b1 = await bon();
  expect(demandes.every((d) => lireUn("materielDemandes", d).livraisonPrevue === "2027-01-22")).toBe(true);
  await annulerCommande(db, MANUEL, lire("materielCommandes", b1));
  expect(etats()).toEqual(["envoyee"]);
  const b2 = await bon();
  await noterLivraison(db, MANUEL, lire("materielCommandes", b2), { l1: 5 });
  await cloturerCommande(db, MANUEL, lire("materielCommandes", b2));
  expect(etats()).toEqual(["envoyee"]);

  comme(EMILIE);
  const s2 = await enregistrerSortie(db, EMILIE, null, { technicien: "Dimitri", jour: J, lignes: parDemande.slice(0, 8) });
  await enregistrerSortie(db, EMILIE, lire("materielSorties", s2), { technicien: "Dimitri", jour: J, lignes: parDemande });
  comme(DIMITRI);
  const recus = Object.fromEntries(parDemande.map((l) => [l.id, 1]));
  enPanneApres(13);   // 12 lignes et le premier lot de demandes passent, pas la fin
  await expect(confirmerSortie(db, DIMITRI, lire("materielSorties", s2), recus)).rejects.toMatchObject({ code: "unavailable" });
  faux.coupure = null;
  expect(lireUn("materielSorties", s2).statut).toBe("preparee");
  await confirmerSortie(db, DIMITRI, lire("materielSorties", s2), recus);
  expect([lireUn("materielSorties", s2).statut, stock(a), etats()]).toEqual(["remise", 33, ["remise"]]);
});

test("bon clôturé sans tout recevoir, ou article parti ailleurs : la demande redevient à traiter", async () => {
  const [a, h] = [await article("Gants"), await article("Harnais", 0, { categorie: EQUIPEMENT })];
  const [dg, dh] = [await demande(DIMITRI, a, 2), await demande(GEORGES, h, 1)];
  const id = await bonCommande([ligneBC("l1", a, 6, 2, [dg]), ligneBC("l2", h, 1, 95, [dh])]);
  await noterLivraison(db, EMILIE, lire("materielCommandes", id), { l1: 4 });
  const arrivee = (d, dispo) => demandeArrivee(lire("materielDemandes", d), lireTout("materielCommandes"), () => dispo);
  expect([arrivee(dg, 4), arrivee(dg, 1), arrivee(dh, 0)]).toEqual([true, false, false]);
  await cloturerCommande(db, EMILIE, lire("materielCommandes", id));
  for (const d of [dg, dh]) expect(lireUn("materielDemandes", d)).toMatchObject({ statut: "envoyee", commande: "", livraisonPrevue: "" });

  const id2 = await bonCommande([ligneBC("l1", h, 1, 95, [dh])]);
  await noterLivraison(db, EMILIE, lire("materielCommandes", id2), { l1: 1 });
  expect(arrivee(dh, 0)).toBe(true);
  await remettreATraiter(db, EMILIE, lire("materielDemandes", dh));
  expect(lireUn("materielDemandes", dh)).toMatchObject({ statut: "envoyee", commande: "" });
});

test("bon annulé pendant que la demande est dans une fiche : la fiche annulée la remet à traiter", async () => {
  const a = await article("Gants", 5);
  const d = await demande(DIMITRI, a, 2);
  const id = await bonCommande([ligneBC("l1", a, 6, 2, [d])], "a-valider");
  const s = await sortie("Dimitri", [ligne("l1", a, 2, { demande: d })]);
  await annulerCommande(db, EMILIE, lire("materielCommandes", id));
  expect(lireUn("materielDemandes", d)).toMatchObject({ statut: "prete", sortie: s, commande: "" });
  await annulerSortie(db, EMILIE, lire("materielSorties", s));
  expect(lireUn("materielDemandes", d)).toMatchObject({ statut: "envoyee", commande: "", sortie: "" });
});

test("bon renvoyé puis corrigé : l'ancien message s'efface à l'envoi", async () => {
  const a = await article("Gants");
  const id = await bonCommande([ligneBC("l1", a, 6, 2)], "a-valider");
  comme(MANUEL);
  await renvoyerCommande(db, MANUEL, lire("materielCommandes", id), "Trop cher");
  comme(EMILIE);
  await refuse(updateDoc(doc(db, "materielCommandes", id), { ...suivant("materielCommandes", id, EMILIE), renvoi: "OK pour moi", renvoiNom: "Manuel" }));
  const { fournisseur, livraisonPrevue, port, lignes } = lireUn("materielCommandes", id);
  await enregistrerCommande(db, EMILIE, lire("materielCommandes", id), { fournisseur, livraisonPrevue, port, lignes }, { envoyer: true });
  await reprendreCommande(db, EMILIE, lire("materielCommandes", id));
  expect(lireUn("materielCommandes", id)).toMatchObject({ statut: "brouillon", renvoi: "", renvoiNom: "" });
});

test("bon validé : la date demandée au fournisseur ne bouge plus, et un prix illisible bloque la validation", async () => {
  const a = await article("Gants");
  const id = await bonCommande([ligneBC("l1", a, 6, 2)]);
  await noterCommandee(db, EMILIE, lire("materielCommandes", id), "2027-02-05");
  expect(lireUn("materielCommandes", id)).toMatchObject({ livraisonPrevue: "2027-02-05", livraisonSouhaitee: "2027-01-22" });
  const id2 = await bonCommande([ligneBC("l1", a, 6, 2)], "a-valider");
  faux.docs.set(`materielCommandes/${id2}`, { ...lireUn("materielCommandes", id2), lignes: [ligneBC("l1", a, 10, "950")] });
  comme(MANUEL);
  await expect(validerCommande(db, MANUEL, lire("materielCommandes", id2))).rejects.toThrow("prix à corriger");
  await refuse(updateDoc(doc(db, "materielCommandes", id2), { ...suivant("materielCommandes", id2, MANUEL), statut: "validee", valideeLe: maintenant, valideePar: "u-m", valideeNom: "Manuel", livraisonSouhaitee: "2026-01-01" }));
});

// Écritures directes, sans passer par l'application
test("le journal ne peut pas mentir sur l'article, la personne ou le type de mouvement", async () => {
  const a = await article("Perforateur", 3, { categorie: EQUIPEMENT });
  const s = await sortie("Dimitri", [ligne("l1", a, 1)]);
  const essai = (qui, mouvement, fiche = {}) => {
    comme(qui);
    const b = writeBatch(db);
    b.set(doc(db, "materielMouvements", "m1"), { type: "sortie", article: a, nom: "Perforateur", unite: "unité", delta: -1, deltaAbime: 0, sortie: s, ligne: "l1", rang: 0, technicien: "Dimitri", par: qui.uid, parNom: qui.nom, creeLe: maintenant, ...mouvement });
    b.update(doc(db, "materielArticles", a), { enStock: 2, dernierMouvement: "m1" });
    b.update(doc(db, "materielSorties", s), { "remis.l1": 1, dernierMouvement: "m1", ...suivant("materielSorties", s, qui), ...fiche });
    return b.commit();
  };
  for (const faussaire of [{ nom: "Gants" }, { unite: "boîte" }, { technicien: "Georges" }, { parNom: "Emilie" }, { perdu: 5 }, { commande: "BC-2027-001" }, { motif: "Pris par Georges" }]) {
    await refuse(essai(DIMITRI, faussaire));
  }
  await essai(DIMITRI, {});
  const fin = (nom) => updateDoc(doc(db, "materielSorties", s), { ...suivant("materielSorties", s, DIMITRI), statut: "remise", confirmeLe: maintenant, confirmePar: "u-d", confirmeNom: nom, manque: "" });
  await refuse(fin("Emilie"));
  await fin("Dimitri");
  // Un équipement pas rendu ne se solde pas par un retour vide
  comme(EMILIE);
  await refuse(noterRetours(db, EMILIE, lire("materielSorties", s), { l1: { rendu: 0 } }));
  await refuse(creerArticle(db, { uid: "u-e", nom: "Manuel" }, { nom: "X", categorie: CONSOMMABLE, unite: "unité", seuil: 0 }));
});

test("une demande ne se ferme pas sans remise, et les dates de suivi sont celles du serveur", async () => {
  const a = await article("Gants", 5);
  const d = await demande(DIMITRI, a, 2);
  const changer = (qui, champs) => { comme(qui); return updateDoc(doc(db, "materielDemandes", d), { majLe: maintenant, majPar: qui.uid, ...champs }); };
  await refuse(changer(EMILIE, { statut: "remise", remiseLe: maintenant, quantiteRemise: 2 }));
  await refuse(changer(EMILIE, { statut: "commande", commande: "plus tard" }));
  await refuse(changer(EMILIE, { statut: "prete" }));
  const s = await sortie("Dimitri", [ligne("l1", a, 2, { demande: d })]);
  await refuse(changer(EMILIE, { statut: "remise", remiseLe: "hier", quantiteRemise: 2 }));
  await refuse(changer(DIMITRI, { statut: "commande", sortie: "" }));
  await refuse(changer(DIMITRI, { statut: "remise", remiseLe: maintenant, quantiteRemise: 2, sortie: "autre" }));
  expect(lireUn("materielDemandes", d)).toMatchObject({ statut: "prete", sortie: s });

  const id = await bonCommande([ligneBC("l1", a, 6, 2)]);
  const bon = (champs) => updateDoc(doc(db, "materielCommandes", id), { ...suivant("materielCommandes", id, EMILIE), ...champs });
  await refuse(bon({ commandeeLe: "2020" }));
  await refuse(bon({ commandeeLe: maintenant }));
  await refuse(bon({ statut: "recue", recueLe: "hier" }));
  await refuse(bon({ statut: "recue", recueLe: maintenant, cloture: true }));   // rien n'est livré
  await refuse(modifierArticle(db, lire("materielArticles", a), { unite: "boîte" }));
});

test("l'unité d'un article change pendant une commande : la livraison est refusée", async () => {
  const a = await article("Gants", 0, { unite: "boîte" });
  const id = await bonCommande([ligneBC("l1", a, 6, 2)]);
  await modifierArticle(db, lire("materielArticles", a), { unite: "unité" });
  await refuse(noterLivraison(db, EMILIE, lire("materielCommandes", id), { l1: 6 }));
  expect(stock(a)).toBe(0);
});

test("lecture : une ligne illisible ne bloque pas l'écran, une liste vide du cache n'est pas annoncée", async () => {
  comme(EMILIE);
  faux.docs.set("materielCommandes/BC-2027-001", { fournisseur: "F", statut: "brouillon", lignes: [null, { id: "l1", article: "a", demandes: "x" }] });
  const vu = [];
  suivreCommandes(db, 2027)((l) => vu.push(l), () => {});
  await Promise.resolve();
  expect(vu[0][0].lignes).toEqual([{ id: "l1", article: "a", demandes: [] }]);
  faux.horsLigne = true;
  const listes = [];
  suivreArticles(db)((l) => listes.push(l), () => {});
  await Promise.resolve();
  expect(listes).toEqual([]);
});

test("les règles restent loin de la limite de calcul de Firestore", async () => {
  // Plus grosse écriture de l'application : la fin du parcours de livraison et de retour
  const a = await article("Gants", 5);
  const id = await bonCommande([ligneBC("l1", a, 6, 2)]);
  await noterLivraison(db, EMILIE, lire("materielCommandes", id), { l1: 6 });
  const s = await sortie("Dimitri", [ligne("l1", a, 2)]);
  comme(DIMITRI);
  await confirmerSortie(db, DIMITRI, lire("materielSorties", s), { l1: 2 });
  comme(EMILIE);
  await noterRetours(db, EMILIE, lire("materielSorties", s), { l1: { rendu: 1 } });
  expect(faux.expressions).toBeLessThan(900);
});

// ── Seconde relecture ─────────────────────────────────────────────────────────
const essaiDemande = { technicien: "Dimitri", jour: J, lignes: [{ article: "", nom: "Lampe", unite: "unité", quantite: 1 }] };

test("réponse perdue et réseau coupé : le deuxième appui ne crée ni deuxième demande ni deuxième bon", async () => {
  comme(DIMITRI);
  const essai = {};
  faux.perdre = 1;
  await expect(envoyerDemande(db, DIMITRI, essaiDemande, essai)).rejects.toMatchObject({ code: "unavailable" });
  await envoyerDemande(db, DIMITRI, essaiDemande, essai);
  expect(lireTout("materielDemandes")).toHaveLength(1);
  // Contenu corrigé entre les deux : c'est une autre demande, elle part
  await envoyerDemande(db, DIMITRI, { ...essaiDemande, remarque: "Pour le toit" }, essai);
  expect(lireTout("materielDemandes")).toHaveLength(2);

  const a = await article("Gants");
  comme(EMILIE);
  const contenu = (q) => ({ fournisseur: "F", livraisonPrevue: "", port: 0, lignes: [ligneBC("l1", a, q, 2)] });
  const e = {};
  const options = (plus) => ({ annee: 2027, connues: lireTout("materielCommandes"), essai: e, ...plus });
  faux.perdre = 1;
  await expect(enregistrerCommande(db, EMILIE, null, contenu(3), options())).rejects.toMatchObject({ code: "unavailable" });
  expect(await enregistrerCommande(db, EMILIE, null, contenu(3), options())).toBe("BC-2027-001");
  // Complété puis envoyé, encore sans réponse : toujours le même bon
  faux.perdre = 1;
  await expect(enregistrerCommande(db, EMILIE, null, contenu(5), options({ envoyer: true }))).rejects.toMatchObject({ code: "unavailable" });
  faux.rejouer = 1;
  expect(await enregistrerCommande(db, EMILIE, null, contenu(5), options({ envoyer: true }))).toBe("BC-2027-001");
  expect(lireTout("materielCommandes")).toHaveLength(1);
  expect(lireUn("materielCommandes", "BC-2027-001")).toMatchObject({ statut: "a-valider", lignes: [{ quantite: 5 }] });
});

test("numéro déjà pris par quelqu'un d'autre pendant une coupure : le bon prend le suivant", async () => {
  const a = await article("Gants");
  const contenu = { fournisseur: "F", livraisonPrevue: "", port: 0, lignes: [ligneBC("l1", a, 3, 2)] };
  comme(MANUEL);
  await enregistrerCommande(db, MANUEL, null, contenu, { annee: 2027 });
  comme(EMILIE);
  const essai = { numero: "BC-2027-001", ecrits: [{ version: 1, cle: "x", fournisseur: "F" }] };
  expect(await enregistrerCommande(db, EMILIE, null, contenu, { annee: 2027, essai })).toBe("BC-2027-002");
});

test("réponse perdue puis rejouée : aucune action réussie n'est annoncée comme un échec", async () => {
  const a = await article("Gants", 9);
  const rejouer = async (qui, action) => { comme(qui); faux.rejouer = 1; await action(); expect(faux.rejouer).toBe(0); };
  const bc = () => lire("materielCommandes", "BC-2027-001");
  const d = await demande(DIMITRI, a, 1);
  await rejouer(DIMITRI, () => annulerDemande(db, DIMITRI, lire("materielDemandes", d)));
  expect(lireUn("materielDemandes", d).statut).toBe("annulee");
  const d2 = await demande(DIMITRI, a, 1);
  await rejouer(MANUEL, () => refuserDemande(db, MANUEL, lire("materielDemandes", d2), "Plus tard"));
  await rejouer(MANUEL, () => corrigerStock(db, MANUEL, lire("materielArticles", a), { delta: 1, motif: "Inventaire" }));
  expect([stock(a), lireTout("materielMouvements")]).toEqual([10, expect.any(Array)]);
  const d3 = await demande(DIMITRI, a, 1);
  const contenu = { fournisseur: "F", livraisonPrevue: "2027-01-22", port: 0, lignes: [ligneBC("l1", a, 3, 2, [d3])] };
  comme(EMILIE);
  await enregistrerCommande(db, EMILIE, null, { ...contenu, lignes: [] }, { annee: 2027 });
  await rejouer(EMILIE, () => enregistrerCommande(db, EMILIE, bc(), contenu, { envoyer: true }));
  await rejouer(MANUEL, () => renvoyerCommande(db, MANUEL, bc(), "Trop cher"));
  await rejouer(EMILIE, () => enregistrerCommande(db, EMILIE, bc(), contenu, { envoyer: true }));
  await rejouer(MANUEL, () => validerCommande(db, MANUEL, bc()));
  await rejouer(EMILIE, () => noterCommandee(db, EMILIE, bc(), "2027-01-25"));
  await rejouer(EMILIE, () => noterLivraison(db, EMILIE, bc(), { l1: 1 }));
  await rejouer(EMILIE, () => cloturerCommande(db, EMILIE, bc()));
  expect([bc().statut, stock(a), lireUn("materielDemandes", d3).statut]).toEqual(["recue", 11, "envoyee"]);
  const s = await sortie("Dimitri", [ligne("l1", a, 1, { demande: d3 })]);
  await rejouer(EMILIE, () => enregistrerSortie(db, EMILIE, lire("materielSorties", s), { technicien: "Dimitri", jour: J, lignes: [ligne("l1", a, 2, { demande: d3 })] }));
  await rejouer(EMILIE, () => annulerSortie(db, EMILIE, lire("materielSorties", s)));
  expect([lireUn("materielSorties", s).statut, lireUn("materielDemandes", d3).statut]).toEqual(["annulee", "envoyee"]);
});

test("la même demande n'entre jamais deux fois dans un bon ou une fiche", async () => {
  const a = await article("Gants", 20);
  const d = await demande(DIMITRI, a, 5);
  comme(EMILIE);
  const s = await enregistrerSortie(db, EMILIE, null, { technicien: "Dimitri", jour: J, lignes: [ligne("l1", a, 5, { demande: d })] });
  await expect(enregistrerSortie(db, EMILIE, lire("materielSorties", s), {
    technicien: "Dimitri", jour: J, lignes: [ligne("l1", a, 5, { demande: d }), ligne("l2", a, 5, { demande: d })],
  })).rejects.toThrow("y est déjà");
  await annulerSortie(db, EMILIE, lire("materielSorties", s));
  const id = await enregistrerCommande(db, EMILIE, null, { fournisseur: "F", livraisonPrevue: "", port: 0, lignes: [ligneBC("l1", a, 5, 2, [d])] }, { annee: 2027 });
  await expect(enregistrerCommande(db, EMILIE, lire("materielCommandes", id), { fournisseur: "F", livraisonPrevue: "", port: 0, lignes: [ligneBC("l1", a, 10, 2, [d, d])] }))
    .rejects.toThrow("y est déjà");
  expect(lireUn("materielCommandes", id).lignes[0].quantite).toBe(5);
});

test("la même quantité notée par quelqu'un d'autre n'est pas prise pour un essai coupé", async () => {
  const g = await article("Gants");
  const id = await bonCommande([ligneBC("l1", g, 10, 2)]);
  const vu = lire("materielCommandes", id);
  comme(MANUEL);
  await noterLivraison(db, MANUEL, vu, { l1: 4 });
  comme(EMILIE);
  await expect(noterLivraison(db, EMILIE, vu, { l1: 4 })).rejects.toThrow("Ferme cette fenêtre");
  await noterLivraison(db, EMILIE, lire("materielCommandes", id), { l1: 4 });
  expect(stock(g)).toBe(8);

  const r = await article("Rallonge", 4, { categorie: EQUIPEMENT });
  const s = await sortie("Georges", [ligne("l1", r, 4)]);
  await confirmerSortie(db, EMILIE, lire("materielSorties", s), { l1: 4 });
  const dehors = lire("materielSorties", s);
  comme(MANUEL);
  await noterRetours(db, MANUEL, dehors, { l1: { rendu: 1 } });
  comme(EMILIE);
  await expect(noterRetours(db, EMILIE, dehors, { l1: { rendu: 1 } })).rejects.toThrow("Ferme cette fenêtre");
  expect(stock(r)).toBe(1);
});

test("fiche confirmée par le bureau, ou changée, pendant que le téléphone montre l'ancienne", async () => {
  const [a, b, c] = [await article("Gants", 10), await article("Masques", 10), await article("Raticide", 10)];
  const s = await sortie("Dimitri", [ligne("l1", a, 4), ligne("l2", b, 3)]);
  const vue = lire("materielSorties", s);
  await confirmerSortie(db, EMILIE, vue, { l1: 4, l2: 3 });
  comme(DIMITRI);
  await expect(confirmerSortie(db, DIMITRI, vue, { l1: 3, l2: 0 }, "Pas de masques")).rejects.toThrow("par quelqu'un d'autre");
  expect([stock(a), stock(b)]).toEqual([6, 7]);

  const d = await demande(DIMITRI, c, 2);
  const s2 = await sortie("Dimitri", [ligne("l1", a, 1), ligne("l2", b, 1)]);
  const vue2 = lire("materielSorties", s2);
  await enregistrerSortie(db, EMILIE, vue2, { technicien: "Dimitri", jour: J, lignes: [ligne("l1", a, 1), ligne("l2", c, 2, { demande: d })] });
  comme(DIMITRI);
  await expect(confirmerSortie(db, DIMITRI, vue2, { l1: 1, l2: 0 })).rejects.toThrow("vient de changer");
  expect([stock(a), lireUn("materielSorties", s2).statut, lireUn("materielDemandes", d).statut]).toEqual([6, "preparee", "prete"]);
  await confirmerSortie(db, DIMITRI, lire("materielSorties", s2), { l1: 1, l2: 2 });
  expect(lireUn("materielDemandes", d).statut).toBe("remise");
});
