import React from "react";
import { createRoot } from "react-dom/client";
import MaterielEspace from "./MaterielEspace";
import MaterielTech from "./MaterielTech";
import {
  confirmerSortie, corrigerStock, creerArticle, enregistrerCommande, enregistrerSortie, envoyerDemande, noterCommandee, noterLivraison,
  reglages, validerCommande,
} from "../../materiel/donnees";
import { CONSOMMABLE, EQUIPEMENT } from "../../materiel/logique";
import { ajouterJours, jourMq } from "../../pointage/tempsMq";
import { faux, lireTout, lireUn, livrer, reinitialiser } from "../../materiel/test/fauxFirestore.testutil";

jest.mock("../../firebase", () => ({ db: {} }));
jest.mock("firebase/firestore", () => require("../../materiel/test/fauxFirestore.testutil"));
const act = React.act || require("react-dom/test-utils").act;

// Les écrans de bout en bout, avec les vraies règles : chaque clic qui serait refusé en ligne l'est ici
const PROFILS = {
  "u-d": { role: "technicien", prenom: "Dimitri" }, "u-g": { role: "technicien", prenom: "Georges" }, "u-c": { role: "technicien", prenom: "Équipe" },
  "u-e": { role: "bureau", prenom: "Emilie" }, "u-m": { role: "admin", prenom: "Manuel", nom: "Essai" },
};
const db = {};
reglages.attente = 0;
const J = jourMq(Date.now());
let racine; let zone;

beforeEach(() => {
  global.IS_REACT_ACT_ENVIRONMENT = true;
  jest.spyOn(console, "warn").mockImplementation(() => {});
  reinitialiser(null, Object.fromEntries(Object.entries(PROFILS).map(([k, v]) => [`users/${k}`, v])));
  faux.maintenant = Date.now();
});
afterEach(async () => { await fermer(); jest.restoreAllMocks(); });
const attendre = async () => { for (let i = 0; i < 25; i += 1) await act(async () => { await Promise.resolve(); }); };
async function fermer() { if (racine) { await act(async () => racine.unmount()); zone.remove(); racine = null; } }
async function ouvrir(uid) {
  await fermer();
  faux.uid = uid;
  const profil = PROFILS[uid];
  zone = document.createElement("div"); document.body.appendChild(zone); racine = createRoot(zone);
  await act(async () => racine.render(profil.role === "technicien" ? <MaterielTech user={{ uid }} profil={profil} />
    : <MaterielEspace user={{ uid }} profil={profil} admin={profil.role === "admin"} />));
  await attendre();
}
const texte = () => zone.textContent;
const boutons = (t) => [...zone.querySelectorAll("button")].filter((b) => (typeof t === "string" ? b.textContent === t : t.test(b.textContent)));
async function cliquer(t, rang = 0) {
  const b = boutons(t)[rang];
  if (!b) throw new Error(`bouton « ${t} » absent : ${boutons(/./).map((x) => x.textContent).join(" | ")}`);
  await act(async () => b.click());
  await attendre();
}
async function remplir(selecteur, valeur, rang = 0) {
  const el = typeof selecteur === "string" ? zone.querySelectorAll(selecteur)[rang] : selecteur;
  if (!el) throw new Error(`champ ${selecteur} absent`);
  const proto = el.tagName === "SELECT" ? window.HTMLSelectElement : el.tagName === "TEXTAREA" ? window.HTMLTextAreaElement : window.HTMLInputElement;
  await act(async () => {
    Object.getOwnPropertyDescriptor(proto.prototype, "value").set.call(el, valeur);
    el.dispatchEvent(new Event(el.tagName === "SELECT" ? "change" : "input", { bubbles: true }));
  });
  await attendre();
}
const champ = (label, balise = "input, select, textarea") => [...zone.querySelectorAll("label.mat-champ")].filter((l) => l.textContent.startsWith(label)).pop()?.querySelector(balise);

async function article(nom, stock, plus = {}) {
  faux.uid = "u-m";
  const qui = { uid: "u-m", nom: "Manuel" };
  const id = await creerArticle(db, qui, { nom, categorie: CONSOMMABLE, unite: "unité", seuil: 0, ...plus });
  if (stock) await corrigerStock(db, qui, { id, ...lireUn("materielArticles", id) }, { delta: stock, motif: "Inventaire" });
  return id;
}
const stock = (id) => lireUn("materielArticles", id).enStock;

test("du téléphone du technicien au retour : tout le parcours par les écrans", async () => {
  const gants = await article("Gants nitrile", 1, { unite: "boîte", seuil: 3 });

  await ouvrir("u-d");
  expect(texte()).toContain("Aucune demande pour le moment.");
  await cliquer("+ Demander");
  await cliquer("Envoyer la demande");
  expect(texte()).toContain("Choisis un article");
  await remplir(champ("Article"), gants);
  await cliquer("+");
  await remplir(champ("Remarque"), "Il reste une seule boîte");
  await cliquer("Envoyer la demande");
  expect(texte()).toContain("Demande envoyée.");
  expect(texte()).toMatch(/Gants nitrileEnvoyée2 boîtes, pour le/);

  await ouvrir("u-e");
  expect(texte()).toContain("Demandes (1)");
  expect(texte()).toContain("Il reste une seule boîte");
  await cliquer("Ajouter à une commande");
  await remplir(champ("Fournisseur"), "Fournisseur A");
  await cliquer("Ajouter au bon");
  expect(texte()).toMatch(/Bon de commande BC-\d{4}-001Brouillon/);
  await cliquer(/^Envoyer .*pour validation$/);
  expect(texte()).toContain("il manque le prix HT");
  await remplir('[aria-label="Prix HT Gants nitrile"]', "9,5");
  await remplir('[aria-label="Quantité Gants nitrile"]', "6");
  await remplir('[aria-label="Frais de port"]', "35");
  expect(texte()).toContain("92,00 €");
  await cliquer(/^Envoyer .*pour validation$/);
  expect(texte()).toContain("À valider");

  await ouvrir("u-m");
  expect(texte()).toContain("Commande à valider1");
  await cliquer("Valider la commande");
  expect(texte()).toContain("est validé");

  await ouvrir("u-e");
  expect(texte()).toContain("Bons de commande (1)");   // le bon validé attend d'être commandé
  await cliquer(/^Bons de commande/);
  await cliquer("Ouvrir");
  expect(texte()).toContain("Manuel Essai");
  await cliquer("La commande est passée");
  expect(texte()).toContain("Écris la date de livraison prévue");
  await remplir(champ("Livraison prévue le"), ajouterJours(J, 5));
  await cliquer("La commande est passée");
  await cliquer("Noter la livraison");
  await cliquer("Enregistrer la livraison");
  expect(stock(gants)).toBe(7);
  await cliquer(/^Demandes/);
  expect(texte()).toMatch(/Livr/);
  await cliquer("Préparer la sortie");
  await remplir(champ("Jour de la sortie"), J);
  await cliquer("Préparer la sortie", 1);
  expect(texte()).toContain("Prêt au dépôt");

  await ouvrir("u-d");
  expect(texte()).toContain("remis par Emilie");
  await cliquer("J'ai tout reçu");
  expect(stock(gants)).toBe(5);
  expect(texte()).toMatch(/Gants nitrileRemise/);

  await ouvrir("u-e");
  await cliquer("Sorties et retours");
  expect(texte()).toContain("Reçu, confirmé");
  await cliquer("Noter les retours");
  await cliquer("Enregistrer les retours");
  expect(texte()).toContain("0 si tout est consommé");
  await remplir('[aria-label="Rendu Gants nitrile"]', "1");
  await cliquer("Enregistrer les retours");
  expect(stock(gants)).toBe(6);
  await cliquer("Stock");
  expect(texte()).toMatch(/Gants nitrile, 1 boîte/);
});

test("il manque quelque chose : le technicien corrige les quantités, le bureau le voit", async () => {
  const [a, b] = [await article("Masques", 10), await article("Perforateur", 2, { categorie: EQUIPEMENT })];
  faux.uid = "u-e";
  const l = (id, art, quantite) => { const x = lireUn("materielArticles", art); return { id, article: art, nom: x.nom, unite: x.unite, categorie: x.categorie, quantite }; };
  await enregistrerSortie(db, { uid: "u-e", nom: "Emilie" }, null, { technicien: "Georges", jour: J, lignes: [l("l1", a, 4), l("l2", b, 1)] });
  await ouvrir("u-d");
  expect(texte()).not.toContain("Masques");
  await ouvrir("u-g");
  await cliquer("Il manque quelque chose");
  await remplir('[aria-label="Reçu : Masques"]', "5");
  await cliquer("Confirmer ce que j'ai reçu");
  expect(texte()).toContain("Masques : quantité à corriger (4 au plus).");
  await remplir('[aria-label="Reçu : Masques"]', "3");
  await remplir('[aria-label="Reçu : Perforateur"]', "0");
  await cliquer("Confirmer ce que j'ai reçu");
  expect([stock(a), stock(b)]).toEqual([7, 2]);
  await ouvrir("u-e");
  await cliquer("Sorties et retours");
  expect(texte()).toContain("Il manquait : Masques (1), Perforateur (1)");
});

test("un bon ouvert à l'écran ne perd pas la saisie quand une autre fiche change", async () => {
  const a = await article("Masques", 0);
  faux.uid = "u-e";
  const x = lireUn("materielArticles", a);
  await enregistrerCommande(db, { uid: "u-e", nom: "Emilie" }, null, { fournisseur: "F", livraisonPrevue: "", port: 0, lignes: [{ id: "l1", article: a, nom: x.nom, unite: x.unite, quantite: 2, prixHT: 3, demandes: [] }] }, { annee: Number(J.slice(0, 4)) });
  await ouvrir("u-e");
  await cliquer("Bons de commande");
  await cliquer("Ouvrir");
  await remplir('[aria-label="Quantité Masques"]', "8");
  await cliquer(/^Stock/);
  await cliquer("Bons de commande");
  faux.uid = "u-m";
  await act(async () => { await article("Autre article", 0); });
  faux.uid = "u-e";
  await attendre();
  expect(zone.querySelector('[aria-label="Quantité Masques"]').value).toBe("8");
  await remplir('[aria-label="Quantité Masques"]', "abc");
  await cliquer("Enregistrer le brouillon");
  expect(texte()).toContain("Masques : quantité à corriger.");
  expect(lireTout("materielCommandes")[0].lignes[0].quantite).toBe(2);
  // Fermer demande confirmation ; enregistré, le bon se ferme sans question
  await cliquer("Fermer");
  expect(texte()).toContain("n'est pas enregistré");
  await cliquer("Continuer à le remplir");
  await remplir('[aria-label="Quantité Masques"]', "8");
  await cliquer("Enregistrer le brouillon");
  expect(texte()).toContain("Brouillon enregistré.");
  expect(lireTout("materielCommandes")[0].lignes[0].quantite).toBe(8);
  await cliquer("Fermer");
  expect(texte()).not.toContain("n'est pas enregistré");
  expect(zone.querySelector('[aria-label="Quantité Masques"]')).toBeNull();
});

test("compte partagé, et droits pas encore en place : un message clair, pas d'écran blanc", async () => {
  await ouvrir("u-c");
  expect(texte()).toContain("Connecte-toi avec ton compte à ton nom");
  await fermer();
  PROFILS["u-x"] = { role: "bureau", prenom: "Test" };   // pas de fiche users : la base refuse tout
  await ouvrir("u-x");
  expect(texte()).toContain("droits du matériel");
});

test("stock : liste de départ, correction comptée, seuil réservé à la direction", async () => {
  await ouvrir("u-e");
  await cliquer("Stock");
  await cliquer(/^Ajouter la liste de départ/);
  expect(lireTout("materielArticles").length).toBeGreaterThan(20);
  await cliquer("Corriger");
  await remplir(champ("Compté en bon état"), "2");
  await cliquer("Enregistrer la correction");
  expect(texte()).toContain("Écris pourquoi");
  await remplir(champ("Pourquoi"), "Inventaire");
  await cliquer("Enregistrer la correction");
  expect(lireTout("materielMouvements")).toHaveLength(1);
  expect(texte()).toContain("Inventaire");
  await cliquer("Modifier");
  expect(texte()).not.toContain("Seuil :");
  await ouvrir("u-m");
  await cliquer("Stock");
  await cliquer("Modifier");
  expect(texte()).toContain("Seuil :");
});

// ── Défauts trouvés à la relecture du 29/12/2026 ──────────────────────────────
const E = { uid: "u-e", nom: "Emilie" };
const M = { uid: "u-m", nom: "Manuel", nomComplet: "Manuel Essai" };
const annee = Number(J.slice(0, 4));
const lire = (coll, id) => ({ id, ...lireUn(coll, id) });
const ligneDe = (id, art, quantite, plus = {}) => { const x = lireUn("materielArticles", art); return { id, article: art, nom: x.nom, unite: x.unite, categorie: x.categorie, quantite, ...plus }; };
const ligneBon = (id, art, quantite, demandes = []) => ligneDe(id, art, quantite, { prixHT: 2, demandes, reference: "", pour: "" });
async function bon(lignes, jusqua = "commandee", livraisonPrevue = ajouterJours(J, 10)) {
  faux.uid = "u-e";
  const id = await enregistrerCommande(db, E, null, { fournisseur: "F", livraisonPrevue, port: 0, lignes }, { annee, envoyer: true });
  if (jusqua === "a-valider") return id;
  faux.uid = "u-m"; await validerCommande(db, M, lire("materielCommandes", id));
  if (jusqua === "commandee") await noterCommandee(db, M, lire("materielCommandes", id), livraisonPrevue);
  return id;
}
async function preparer(technicien, lignes, jour = J) { faux.uid = "u-e"; return enregistrerSortie(db, E, null, { technicien, jour, lignes }); }
async function demander(uid, art, quantite, nom = lireUn("materielArticles", art)?.nom) {
  faux.uid = uid;
  const avant = lireTout("materielDemandes").map((d) => d.id);
  await envoyerDemande(db, { uid, nom: PROFILS[uid].prenom }, { technicien: PROFILS[uid].prenom, jour: J, lignes: [{ article: art, nom, unite: "unité", quantite }] });
  return lireTout("materielDemandes").find((d) => !avant.includes(d.id)).id;
}
const panneApres = (nb) => { let k = 0; faux.coupure = () => { k += 1; if (k > nb) throw Object.assign(new Error("panne"), { code: "unavailable" }); }; };
const ailleurs = async (uid, action) => { const moi = faux.uid; faux.uid = uid; await act(async () => { await action(); }); faux.uid = moi; await attendre(); };

test("livraison coupée puis reprise à l'écran : comptée une seule fois", async () => {
  const [a, b] = [await article("Gants", 0), await article("Masques", 0)];
  await bon([ligneBon("l1", a, 10), ligneBon("l2", b, 5)]);
  await ouvrir("u-e");
  await cliquer("Bons de commande");
  await cliquer("Noter la livraison");
  await cliquer("Noter la livraison");
  await remplir(champ("Gants"), "4");
  panneApres(1);
  await cliquer("Enregistrer la livraison");
  expect(zone.querySelector(".mat-fenetre").textContent).toContain("Pas de réseau");
  faux.coupure = null;
  await cliquer("Enregistrer la livraison");
  expect([stock(a), stock(b)]).toEqual([4, 5]);
  expect(texte()).toContain("Livraison notée");
});

test("retours : coupés puis repris une seule fois, et un consommable laissé vide reste ouvert", async () => {
  const [r, m] = [await article("Rallonge", 4, { categorie: EQUIPEMENT }), await article("Masques", 6)];
  const s = await preparer("Georges", [ligneDe("l1", r, 4), ligneDe("l2", m, 6)]);
  await confirmerSortie(db, E, lire("materielSorties", s), { l1: 4, l2: 6 });
  await ouvrir("u-e");
  await cliquer("Sorties et retours");
  await cliquer("Noter les retours");
  await remplir('[aria-label="Rendu en bon état Rallonge"]', "1");
  await remplir('[aria-label="Rendu abîmé Rallonge"]', "2");
  await cliquer("Enregistrer les retours");
  expect(lireUn("materielArticles", r)).toMatchObject({ enStock: 1, abime: 2 });
  expect(texte()).toContain("2 abîmés");
  expect(stock(m)).toBe(0);
  await cliquer("Noter les retours");
  await remplir('[aria-label="Rendu Masques"]', "4");
  panneApres(1);
  await cliquer("Enregistrer les retours");
  faux.coupure = null;
  await cliquer("Enregistrer les retours");
  expect([lireUn("materielArticles", r).enStock, stock(m)]).toEqual([2, 4]);
  expect(lireUn("materielSorties", s).statut).toBe("rendue");
});

test("« Corriger » ouvert pendant un autre mouvement : refusé, rien n'est écrasé", async () => {
  const a = await article("Gants", 8);
  const id = await bon([ligneBon("l1", a, 10)]);
  await ouvrir("u-e");
  await cliquer("Stock");
  await cliquer("Corriger");
  await remplir(champ("Compté en bon état"), "7");
  await ailleurs("u-m", () => noterLivraison(db, M, lire("materielCommandes", id), { l1: 10 }));
  await remplir(champ("Pourquoi"), "Inventaire");
  await cliquer("Enregistrer la correction");
  expect(stock(a)).toBe(18);
  expect(zone.querySelector(".mat-fenetre").textContent).toContain("vient de bouger");
});

test("article jamais livré ou parti ailleurs : la demande reprend son chemin", async () => {
  const [g, h] = [await article("Gants", 0), await article("Harnais", 0, { categorie: EQUIPEMENT })];
  const [dg, dh] = [await demander("u-d", g, 2), await demander("u-g", h, 1)];
  const id = await bon([ligneBon("l1", g, 6, [dg]), ligneBon("l2", h, 1, [dh])]);
  await ouvrir("u-e");
  expect(texte()).toContain("Aucune demande à traiter");
  await ailleurs("u-e", () => noterLivraison(db, E, lire("materielCommandes", id), { l1: 4 }));
  expect(texte()).toContain("Demandes (1)");   // 4 livrés sur 6 suffisent à Dimitri
  await cliquer("Bons de commande");
  await cliquer("Noter la livraison");
  await cliquer("Clôturer sans attendre le reste");
  await cliquer(/^Demandes/);
  expect(boutons("Ajouter à une commande")).toHaveLength(1);
  expect(boutons("Préparer la sortie")).toHaveLength(1);
  expect(texte()).not.toContain("Livré avec");
});

test("article livré puis donné à l'autre : « remettre à traiter » rend tous les choix", async () => {
  const h = await article("Harnais", 0, { categorie: EQUIPEMENT });
  const d = await demander("u-g", "", 1, "Harnais neuf");   // écrit à la main par le technicien
  const id = await bon([ligneBon("l1", h, 1, [d])]);
  await noterLivraison(db, M, lire("materielCommandes", id), { l1: 1 });
  await ouvrir("u-m");
  await cliquer(/^Demandes/);
  await cliquer("Préparer la sortie");
  expect(champ("Article du stock").value).toBe(h);   // retrouvé par le bon
  await cliquer("Fermer");
  const s = await preparer("Dimitri", [ligneDe("l1", h, 1)]);
  await confirmerSortie(db, E, lire("materielSorties", s), { l1: 1 });
  faux.uid = "u-m";
  await attendre();
  await cliquer("remettre à traiter");
  expect(boutons("Ajouter à une commande")).toHaveLength(1);
  expect(boutons("refuser")).toHaveLength(1);
});

test("bon renvoyé : Emilie le voit dans l'onglet et dans la liste ; la fenêtre de renvoi montre l'erreur", async () => {
  const a = await article("Gants", 0);
  const id = await bon([ligneBon("l1", a, 6)], "a-valider");
  await ouvrir("u-m");
  await cliquer("Modifier");
  await cliquer("Renvoyer à Emilie");
  await remplir(champ("Ce qu'il faut changer"), "Trop cher, demande un autre prix");
  panneApres(0);
  await cliquer("Renvoyer");
  expect(zone.querySelector(".mat-fenetre").textContent).toContain("Pas de réseau");
  faux.coupure = null;
  await cliquer("Renvoyer");
  expect(zone.querySelector(".mat-fenetre")).toBeNull();
  await ouvrir("u-e");
  await cliquer("Bons de commande (1)");
  expect(texte()).toContain("À corrigerManuel : Trop cher, demande un autre prix");
  await cliquer("Ouvrir");
  await remplir('[aria-label="Prix HT Gants"]', "1,5");
  await cliquer("Envoyer à Manuel pour validation");
  expect(lireUn("materielCommandes", id)).toMatchObject({ statut: "a-valider", renvoi: "" });
  expect(boutons("Bons de commande")).toHaveLength(1);
});

test("un bon qui change sur un autre écran : affiché s'il n'y a rien de tapé, sinon on demande", async () => {
  const a = await article("Gants", 0);
  const id = await bon([ligneBon("l1", a, 6)], "a-valider");
  const manuelChange = (quantite) => ailleurs("u-m", () => {
    const c = lire("materielCommandes", id);
    return enregistrerCommande(db, M, c, { ...c, lignes: [{ ...c.lignes[0], quantite }] }, { envoyer: true });
  });
  await ouvrir("u-m");
  await cliquer("Modifier");
  const q = () => zone.querySelector('[aria-label="Quantité Gants"]');
  await manuelChange(7);
  expect(q().value).toBe("7");
  await remplir(q(), "9");
  await manuelChange(8);
  expect(q().value).toBe("9");
  expect(texte()).toContain("vient de changer sur un autre écran");
  await cliquer("Enregistrer les modifications");
  expect(lireUn("materielCommandes", id).lignes[0].quantite).toBe(8);
  await cliquer("Afficher la nouvelle version");
  expect(q().value).toBe("8");
  await cliquer("Valider la commande");
  expect(lireUn("materielCommandes", id).statut).toBe("validee");
});

test("la date de livraison choisie par la direction arrive sur l'écran d'Emilie", async () => {
  const a = await article("Gants", 0);
  const id = await bon([ligneBon("l1", a, 6)], "a-valider", "");
  await ouvrir("u-e");
  await cliquer("Bons de commande");
  await cliquer("Ouvrir");
  const date = ajouterJours(J, 8);
  await ailleurs("u-m", async () => {
    const c = lire("materielCommandes", id);
    await enregistrerCommande(db, M, c, { ...c, livraisonPrevue: date }, { envoyer: true });
    await validerCommande(db, M, lire("materielCommandes", id));
  });
  expect(champ("Livraison prévue le").value).toBe(date);
  await cliquer("La commande est passée");
  expect(lireUn("materielCommandes", id)).toMatchObject({ statut: "commandee", livraisonPrevue: date });
});

test("technicien : rien reçu, reçu en partie, confirmation coupée et application rechargée", async () => {
  const [a, b] = [await article("Gants", 9), await article("Masques", 9)];
  const d = await demander("u-d", a, 5);
  await preparer("Dimitri", [ligneDe("l1", a, 5, { demande: d }), ligneDe("l2", b, 3)]);
  await ouvrir("u-d");
  await cliquer("Il manque quelque chose");
  await remplir('[aria-label="Reçu : Gants"]', "1");
  await remplir('[aria-label="Reçu : Masques"]', "0");
  panneApres(1);
  await cliquer("Confirmer ce que j'ai reçu");
  expect(texte()).toContain("Pas de réseau");
  await ouvrir("u-d");   // application rechargée : la saisie est perdue, on ne suppose rien
  faux.coupure = null;
  expect(boutons("J'ai tout reçu")).toHaveLength(0);
  expect(texte()).toContain("s'est arrêtée en route");
  await cliquer("Confirmer ce que j'ai reçu");
  expect(texte()).toContain("Masques : quantité à corriger");
  await remplir('[aria-label="Reçu : Masques"]', "0");
  // Deuxième coupure : la saisie reste, « J'ai tout reçu » ne revient pas
  panneApres(0);
  await remplir(champ("Ce qui manque"), "Pas de masques");
  await cliquer("Confirmer ce que j'ai reçu");
  faux.coupure = null;
  expect(boutons("J'ai tout reçu")).toHaveLength(0);
  expect(zone.querySelector('[aria-label="Reçu : Masques"]').value).toBe("0");
  await cliquer("Confirmer ce que j'ai reçu");
  expect(lireTout("materielSorties")[0].manque).toBe("Pas de masques");
  expect([stock(a), stock(b)]).toEqual([8, 9]);
  expect(texte()).toMatch(/GantsRemise1 sur 5, reçue le .*Il en manquait 4 : refais une demande/);

  await preparer("Georges", [ligneDe("l1", b, 2)]);
  await ouvrir("u-g");
  await cliquer("Il manque quelque chose");
  await remplir('[aria-label="Reçu : Masques"]', "0");
  await remplir(champ("Ce qui manque"), "Pas de masques au dépôt");
  await cliquer("Confirmer ce que j'ai reçu");
  expect(texte()).toContain("Rien reçu");
  await ouvrir("u-e");
  await cliquer("Sorties et retours");
  expect(texte()).toMatch(/GeorgesRien reçu/);
  expect(texte()).toContain("Pas de masques au dépôt");
});

test("minuit passe : la fiche du jour devient à confirmer, une sortie se prépare au bon jour", async () => {
  const a = await article("Gants", 9);
  const demain = ajouterJours(J, 1);
  await preparer("Dimitri", [ligneDe("l1", a, 1)], demain);
  const horloge = jest.spyOn(Date, "now");
  const passer = async () => {
    horloge.mockReturnValue(Date.parse(`${demain}T11:00:00Z`));
    await act(async () => { document.dispatchEvent(new Event("visibilitychange")); });
    await attendre();
  };
  await ouvrir("u-d");
  expect(texte()).toContain("Prêt pour");
  expect(boutons("J'ai tout reçu")).toHaveLength(0);
  await passer();
  expect(boutons("J'ai tout reçu")).toHaveLength(1);
  horloge.mockRestore(); jest.spyOn(Date, "now");
  await ouvrir("u-e");
  await cliquer("Sorties et retours");
  expect(texte()).toContain("Aucune sortie ce jour-là");
  Date.now.mockReturnValue(Date.parse(`${demain}T11:00:00Z`));
  await act(async () => { document.dispatchEvent(new Event("visibilitychange")); });
  await attendre();
  expect(texte()).toContain("En attente de sa confirmation");
});

test("sans réseau : l'écran attend au lieu d'annoncer des listes vides", async () => {
  await article("Gants", 9);
  faux.horsLigne = true;
  await ouvrir("u-e");
  expect(texte()).toContain("Chargement…");
  expect(texte()).not.toContain("liste de départ");
  await ouvrir("u-d");
  expect(texte()).not.toContain("Aucune demande");
});

test("demandes : article retiré à rechoisir, stock libre expliqué, quantité baissée signalée", async () => {
  const [a, m] = [await article("Gants L", 5), await article("Masques", 24)];
  await demander("u-d", a, 1);
  await demander("u-g", m, 6);
  await preparer("Dimitri", [ligneDe("l1", m, 20)]);
  faux.uid = "u-m";
  const { modifierArticle } = require("../../materiel/donnees");
  await modifierArticle(db, lire("materielArticles", a), { actif: false });
  await ouvrir("u-e");
  expect(texte()).toContain("24dont 20 déjà préparés");
  await cliquer("Préparer la sortie");
  await cliquer("Préparer la sortie", 1);
  expect(texte()).toContain("Choisis l'article du stock.");
  await cliquer("Fermer");
  await cliquer("ou préparer la sortie");
  expect(texte()).toContain("Masques (4 disponibles sur 24)");
  await cliquer("Préparer la sortie", 1);
  expect(texte()).toContain("Stock libre : 4.");
  await remplir(champ("Quantité"), "4");
  expect(texte()).toContain("Georges devra refaire une demande pour le reste");
});

// ── Seconde relecture ─────────────────────────────────────────────────────────
test("deux écrans traitent la même demande : comptée une fois, et l'autre le dit", async () => {
  const [a, b] = [await article("Gants", 0), await article("Masques", 20)];
  const [da, dm] = [await demander("u-d", a, 5), await demander("u-d", b, 5)];
  faux.uid = "u-e";
  const id = await enregistrerCommande(db, E, null, { fournisseur: "F", livraisonPrevue: "", port: 0, lignes: [] }, { annee });
  const s = await preparer("Dimitri", [ligneDe("l1", b, 1)]);
  await ouvrir("u-e");
  await cliquer("Ajouter à une commande");
  await ailleurs("u-m", () => enregistrerCommande(db, M, lire("materielCommandes", id), { ...lire("materielCommandes", id), lignes: [ligneBon("l1", a, 5, [da])] }));
  await cliquer("Ajouter au bon");
  expect(zone.querySelector(".mat-fenetre").textContent).toContain("y est déjà");
  expect(lireUn("materielCommandes", id).lignes).toMatchObject([{ quantite: 5, demandes: [da] }]);
  await cliquer("Fermer");
  await cliquer("Préparer la sortie");
  await ailleurs("u-m", () => { const f = lire("materielSorties", s); return enregistrerSortie(db, M, f, { ...f, lignes: [...f.lignes, ligneDe("l2", b, 5, { demande: dm })] }); });
  await cliquer("Préparer la sortie", boutons("Préparer la sortie").length - 1);
  expect(zone.querySelector(".mat-fenetre").textContent).toContain("y est déjà");
  expect(lireUn("materielSorties", s).lignes).toHaveLength(2);
});

test("le brouillon choisi part à la validation pendant l'ajout : un nouveau bon est proposé", async () => {
  const a = await article("Gants", 0);
  await demander("u-d", a, 5);
  faux.uid = "u-e";
  const id = await enregistrerCommande(db, E, null, { fournisseur: "F", livraisonPrevue: "", port: 0, lignes: [ligneBon("l1", a, 1)] }, { annee });
  await ouvrir("u-e");
  await cliquer("Ajouter à une commande");
  await ailleurs("u-m", () => { const c = lire("materielCommandes", id); return enregistrerCommande(db, M, c, c, { envoyer: true }); });
  expect(champ("Fournisseur")).toBeTruthy();
  await cliquer("Ajouter au bon");
  expect(texte()).toContain("Écris le nom du fournisseur.");
  expect(lireUn("materielCommandes", id)).toMatchObject({ statut: "a-valider", lignes: [{ quantite: 1 }] });
});

test("bon en cours de saisie : la vue d'ensemble ne valide pas l'ancienne version", async () => {
  const a = await article("Gants", 0);
  const id = await bon([ligneBon("l1", a, 6)], "a-valider");
  await ouvrir("u-m");
  await cliquer("Modifier");
  await remplir('[aria-label="Quantité Gants"]', "3");
  await cliquer("Vue d'ensemble");
  await cliquer("Valider la commande");
  expect(texte()).toContain("des changements pas enregistrés");
  await cliquer("Renvoyer à Emilie");
  expect(zone.querySelector(".mat-fenetre")).toBeNull();
  expect(lireUn("materielCommandes", id).statut).toBe("a-valider");
  await cliquer("Modifier");
  expect(zone.querySelector('[aria-label="Quantité Gants"]').value).toBe("3");
  await cliquer("Enregistrer les modifications");
  await cliquer("Valider la commande");
  expect(lireUn("materielCommandes", id)).toMatchObject({ statut: "validee", lignes: [{ quantite: 3 }] });
});

test("vue d'ensemble : l'échec s'affiche au-dessus des boutons du bon touché", async () => {
  const a = await article("Gants", 0);
  await bon([ligneBon("l1", a, 1)], "a-valider");
  await bon([ligneBon("l1", a, 2)], "a-valider");
  await ouvrir("u-m");
  panneApres(0);
  await cliquer("Valider la commande", 1);
  faux.coupure = null;
  const messages = [...zone.querySelectorAll(".mat-msg")];
  expect(messages).toHaveLength(1);
  expect(messages[0].closest(".mat-panneau").textContent).toContain(boutons("Valider la commande")[1].closest(".mat-panneau").querySelector(".mat-titre").textContent);
});

test("tapé pendant l'enregistrement, ou pendant qu'un autre écran envoie le bon : rien ne disparaît", async () => {
  const a = await article("Gants", 0);
  faux.uid = "u-e";
  const id = await enregistrerCommande(db, E, null, { fournisseur: "F", livraisonPrevue: "", port: 0, lignes: [ligneBon("l1", a, 6)] }, { annee });
  await ouvrir("u-e");
  await cliquer("Bons de commande");
  await cliquer("Ouvrir");
  await remplir('[aria-label="Quantité Gants"]', "7");
  // La nouvelle version n'arrive qu'après une frappe de plus
  await act(async () => { boutons("Enregistrer le brouillon")[0].click(); });
  const q = () => zone.querySelector('[aria-label="Quantité Gants"]');
  await attendre();
  await remplir('[aria-label="Prix HT Gants"]', "4");
  expect(texte()).not.toContain("autre écran");
  await cliquer("Enregistrer le brouillon");
  expect(lireUn("materielCommandes", id).lignes[0]).toMatchObject({ quantite: 7, prixHT: 4 });
  await remplir(q(), "8");
  await ailleurs("u-m", () => { const c = lire("materielCommandes", id); return enregistrerCommande(db, M, c, c, { envoyer: true }); });
  expect(q().value).toBe("8");
  expect(texte()).toContain("vient de changer sur un autre écran");
  await cliquer("Afficher la nouvelle version");
  expect(q()).toBeNull();
  expect(boutons("Reprendre pour modifier")).toHaveLength(1);
});

test("unité changée pendant la saisie d'un bon : le bon suit, la livraison passe", async () => {
  const a = await article("Gants", 0, { unite: "paire" });
  await ouvrir("u-e");
  await cliquer("Bons de commande");
  await cliquer("+ Nouveau bon");
  await remplir(champ("Fournisseur"), "F");
  await remplir('[aria-label="Ajouter une ligne"]', a);
  await remplir('[aria-label="Prix HT Gants"]', "2");
  const { modifierArticle } = require("../../materiel/donnees");
  await ailleurs("u-m", () => modifierArticle(db, lire("materielArticles", a), { unite: "boîte" }));
  await remplir(champ("Livraison souhaitée"), "0027-02-05");
  await cliquer("Envoyer à Manuel pour validation");
  expect(texte()).toContain("écris l'année en entier");
  await remplir(champ("Livraison souhaitée"), ajouterJours(J, 9));
  await cliquer("Envoyer à Manuel pour validation");
  const id = lireTout("materielCommandes")[0].id;
  expect(lireUn("materielCommandes", id).lignes[0].unite).toBe("boîte");
  await ailleurs("u-m", () => validerCommande(db, M, lire("materielCommandes", id)));
  await remplir(champ("Livraison prévue le"), "0027-02-05");
  await cliquer("La commande est passée");
  expect(texte()).toContain("écris l'année en entier");
  await remplir(champ("Livraison prévue le"), ajouterJours(J, 9));
  await cliquer("La commande est passée");
  await cliquer("Noter la livraison");
  await cliquer("Enregistrer la livraison");
  expect(stock(a)).toBe(1);
});

test("réponse perdue à l'écran : le deuxième appui ne crée rien en double", async () => {
  await article("Gants", 5);
  await ouvrir("u-d");
  await cliquer("+ Demander");
  await remplir('[aria-label="Article"]', lireTout("materielArticles")[0].id);
  faux.perdre = 1;
  await cliquer("Envoyer la demande");
  expect(texte()).toContain("Pas de réseau");
  await cliquer("Envoyer la demande");
  expect(texte()).toContain("Demande envoyée.");
  expect(lireTout("materielDemandes")).toHaveLength(1);
  await ouvrir("u-e");
  await cliquer("Bons de commande");
  await cliquer("+ Nouveau bon");
  await remplir(champ("Fournisseur"), "F");
  faux.perdre = 1;
  await cliquer("Enregistrer le brouillon");
  await cliquer("Enregistrer le brouillon");
  expect(texte()).toContain("Brouillon enregistré.");
  expect(lireTout("materielCommandes")).toHaveLength(1);
});

test("« C'est enregistré. » s'efface seul, et la nuit du 31 décembre garde un bon en cours de saisie", async () => {
  const a = await article("Gants", 5);
  await preparer("Dimitri", [ligneDe("l1", a, 1)]);
  await ouvrir("u-d");
  jest.useFakeTimers({ doNotFake: ["queueMicrotask", "Date", "performance"] });
  try {
    await cliquer("J'ai tout reçu");
    expect(texte()).toContain("C'est enregistré.");
    await act(async () => { jest.advanceTimersByTime(9000); });
    expect(texte()).not.toContain("C'est enregistré.");
  } finally { jest.useRealTimers(); }
  const horloge = jest.spyOn(Date, "now").mockReturnValue(Date.parse(`${annee}-12-31T20:00:00Z`));
  await ouvrir("u-e");
  await cliquer("Bons de commande");
  await cliquer("+ Nouveau bon");
  await remplir(champ("Fournisseur"), "Fournisseur du 31");
  horloge.mockReturnValue(Date.parse(`${annee + 1}-01-01T12:00:00Z`));
  await act(async () => { document.dispatchEvent(new Event("visibilitychange")); });
  await attendre();
  expect(champ("Fournisseur").value).toBe("Fournisseur du 31");
  await cliquer("Enregistrer le brouillon");
  expect(lireTout("materielCommandes")[0].id).toBe(`BC-${annee + 1}-001`);
  expect(texte()).toContain(`Bon de commande BC-${annee + 1}-001`);
});

test("droits pas encore publiés : l'écran propose de recharger", async () => {
  faux.docs.delete("users/u-e");
  await ouvrir("u-e");
  expect(texte()).toContain("Refusé par la base");
  expect(boutons("Recharger l'application")).toHaveLength(1);
});

test("listes en retard : ni éditeur bloqué, ni refus qui disparaît", async () => {
  const [a, b] = [await article("Gants", 10), await article("Masques", 10)];
  const arriver = async () => { await act(async () => livrer()); await attendre(); };
  // Emilie envoie son brouillon et tape encore avant que la nouvelle version n'arrive
  faux.uid = "u-e";
  const id = await enregistrerCommande(db, E, null, { fournisseur: "F", livraisonPrevue: "", port: 0, lignes: [ligneBon("l1", a, 6)] }, { annee });
  await ouvrir("u-e");
  await cliquer("Bons de commande");
  await cliquer("Ouvrir");
  faux.retenir = true;
  await cliquer("Envoyer à Manuel pour validation");
  await remplir('[aria-label="Quantité Gants"]', "7");
  await arriver();
  expect(boutons("Renvoyer à Emilie")).toHaveLength(0);
  await cliquer("Afficher la nouvelle version");
  expect(boutons("Reprendre pour modifier")).toHaveLength(1);
  expect(lireUn("materielCommandes", id)).toMatchObject({ statut: "a-valider", lignes: [{ quantite: 6 }] });
  // Nouveau bon parti sans réponse, puis corrigé : le message dit où il est
  await cliquer("+ Nouveau bon");
  await remplir(champ("Fournisseur"), "G");
  await remplir('[aria-label="Ajouter une ligne"]', b);
  await remplir('[aria-label="Prix HT Masques"]', "2");
  faux.perdre = 1;
  await cliquer("Envoyer à Manuel pour validation");
  await remplir('[aria-label="Quantité Masques"]', "5");
  await cliquer("Envoyer à Manuel pour validation");
  expect(texte()).toContain(`c'est BC-${annee}-002, déjà à valider`);
  expect(lireTout("materielCommandes")).toHaveLength(2);

  // Emilie confirme à la place de Dimitri, dont le téléphone montre encore l'ancienne fiche
  const s = await preparer("Dimitri", [ligneDe("l1", a, 4), ligneDe("l2", b, 3)]);
  await ouvrir("u-d");
  await cliquer("Il manque quelque chose");
  await remplir('[aria-label="Reçu : Masques"]', "0");
  faux.retenir = true;
  await ailleurs("u-e", () => confirmerSortie(db, E, lire("materielSorties", s), { l1: 4, l2: 3 }));
  await cliquer("Confirmer ce que j'ai reçu");
  await arriver();
  expect(boutons("Confirmer ce que j'ai reçu")).toHaveLength(0);
  expect(texte()).toContain("confirmée par quelqu'un d'autre");
  expect([stock(a), stock(b)]).toEqual([6, 7]);
});
