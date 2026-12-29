import {
  annulerCommande, annulerDemande, annulerSortie, chargerListeDepart, cloturerCommande, confirmerSortie, corrigerStock,
  creerArticle, enregistrerCommande, enregistrerSortie, envoyerDemande, modifierArticle, noterCommandee, noterLivraison,
  noterRetours, refuserDemande, renvoyerCommande, reprendreCommande, suivreCommandes, suivreMouvements, suivreMesDemandes,
  suivreSortiesOuvertes, validerCommande, messageErreur,
} from "./donnees";
import { EQUIPEMENT, CONSOMMABLE, LISTE_DEPART } from "./logique";
import { faux, lireTout, lireUn, reinitialiser, setDoc, updateDoc, deleteDoc, doc } from "./test/fauxFirestore.testutil";

jest.mock("firebase/firestore", () => require("./test/fauxFirestore.testutil"));

const db = {};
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
  await expect(confirmerSortie(db, GEORGES, lire("materielSorties", s), {})).rejects.toThrow("Rien n'est coché");
  await confirmerSortie(db, GEORGES, lire("materielSorties", s), { l1: 3, l2: 0, l3: 0 }, "Pas de raticide");
  expect([stock(a), stock(b), stock(c)]).toEqual([7, 6, 0]);
  expect(lireUn("materielDemandes", da).statut).toBe("remise");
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
    const maj = { majPar: qui.uid, version: c.version + 1, majLe: { __serveur: true } };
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
  const base = { fournisseur: "F", livraisonPrevue: "", port: 0, lignes: [ligneBC("l1", a, 1, 1)], recu: {}, version: 1, creeNom: "", creePar: "u-e", majPar: "u-e", creeLe: { __serveur: true }, majLe: { __serveur: true } };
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
  const connus = lireTout("materielArticles");
  expect(await chargerListeDepart(db, EMILIE, connus)).toBe(LISTE_DEPART.length - 1);
  expect(await chargerListeDepart(db, EMILIE, lireTout("materielArticles"))).toBe(0);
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
  await refuse(setDoc(doc(db, "materielMouvements", "seul"), { ...m, id: "seul", par: "u-e", creeLe: { __serveur: true } }));
  await refuse(corrigerStock(db, EMILIE, lire("materielArticles", a), { delta: 1, motif: "ok" }));
});
