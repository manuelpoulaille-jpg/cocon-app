import React from "react";
import { createRoot } from "react-dom/client";
import MaterielEspace from "./MaterielEspace";
import MaterielTech from "./MaterielTech";
import { reglagesMail } from "./bonEnvoi";
import {
  confirmerSortie, corrigerStock, creerArticle, enregistrerSortie, envoyerBon, mettreAuxAchats, modifierArticle, noterEntree, refuserAchat, refuserDemande, reglages,
} from "../../materiel/donnees";
import { CONSOMMABLE, EQUIPEMENT } from "../../materiel/logique";
import { ajouterJours, jourMq } from "../../pointage/tempsMq";
import { faux, lireTout, lireUn, livrer, reinitialiser } from "../../materiel/test/fauxFirestore.testutil";

jest.mock("../../firebase", () => ({ db: {}, auth: { currentUser: { getIdToken: async () => "jeton" } } }));
jest.mock("firebase/firestore", () => require("../../materiel/test/fauxFirestore.testutil"));
jest.mock("./pdfBon", () => ({ construireBon: async (bon) => ({ save: () => {}, output: () => `data:application/pdf;base64,${bon.id}` }) }));
const act = React.act || require("react-dom/test-utils").act;

// Les écrans de bout en bout, avec les vraies règles : chaque clic qui serait refusé en ligne l'est ici
const PROFILS = {
  "u-d": { role: "technicien", prenom: "Dimitri" }, "u-g": { role: "technicien", prenom: "Georges" }, "u-c": { role: "technicien", prenom: "Équipe" },
  "u-e": { role: "bureau", prenom: "Emilie" }, "u-m": { role: "admin", prenom: "Manuel", nom: "Essai" },
};
const db = {};
reglages.attente = 0;
const J = jourMq(Date.now());
const annee = Number(J.slice(0, 4));
const BON = `BC-${annee}-001`;
const SIGNATURE = `data:image/jpeg;base64,${"A".repeat(300)}`;
let racine; let zone;

beforeEach(() => {
  global.IS_REACT_ACT_ENVIRONMENT = true;
  jest.spyOn(console, "warn").mockImplementation(() => {});
  jest.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue({ fillRect() {}, beginPath() {}, moveTo() {}, lineTo() {}, stroke() {} });
  jest.spyOn(HTMLCanvasElement.prototype, "toDataURL").mockReturnValue(SIGNATURE);
  reglagesMail.script = "";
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

// Trace un trait dans le cadre de signature. court : un simple appui, qui ne compte pas.
async function signer(court = false) {
  const c = zone.querySelector("canvas");
  const geste = (type, x, y) => c.dispatchEvent(new MouseEvent(type, { bubbles: true, clientX: x, clientY: y }));
  await act(async () => { geste("pointerdown", 10, 10); geste("pointermove", court ? 12 : 200, 60); geste("pointerup", court ? 12 : 200, 60); });
}
const E = { uid: "u-e", nom: "Emilie" };
const M = { uid: "u-m", nom: "Manuel" };
const lire = (coll, id) => ({ id, ...lireUn(coll, id) });
const ligneDe = (id, art, quantite, plus = {}) => { const x = lireUn("materielArticles", art); return { id, article: art, nom: x.nom, unite: x.unite, categorie: x.categorie, quantite, demande: "", bon: "", ...plus }; };
async function preparer(technicien, lignes, jour = J) {
  faux.uid = "u-e";
  let id;
  await act(async () => { id = await enregistrerSortie(db, E, null, { technicien, jour, lignes }); });
  return id;
}
// Bon signé sans passer par l'écran. lignes : [[article ou "", quantité, nom]]. Rend ses articles.
async function commander(uid, lignes, plus = {}) {
  faux.uid = uid;
  const nom = PROFILS[uid].prenom;
  let id;
  await act(async () => {
    id = await envoyerBon(db, { uid, nom }, {
      technicien: nom, jour: J, signature: SIGNATURE, ...plus,
      lignes: lignes.map(([article, quantite, libre]) => ({ article, nom: libre || lireUn("materielArticles", article).nom, unite: lireUn("materielArticles", article)?.unite || "unité", quantite })),
    }, { annee });
  });
  return lireUn("materielBons", id).lignes.map((l) => l.demande);
}
const panneApres = (nb) => { let k = 0; faux.coupure = () => { k += 1; if (k > nb) throw Object.assign(new Error("panne"), { code: "unavailable" }); }; };
const ailleurs = async (uid, action) => { const moi = faux.uid; faux.uid = uid; await act(async () => { await action(); }); faux.uid = moi; await attendre(); };
const ajouterArticle = (id) => remplir('[aria-label="Ajouter un article"]', id);

test("du bon signé au téléphone jusqu'au retour : tout le parcours par les écrans", async () => {
  const [gants, harnais] = [await article("Gants nitrile", 6, { unite: "boîte" }), await article("Harnais", 0, { categorie: EQUIPEMENT })];

  await ouvrir("u-d");
  expect(texte()).toContain("Aucun bon pour le moment.");
  await cliquer("+ Commander");
  await cliquer("Continuer");
  expect(texte()).toContain("Choisis au moins un article.");
  await ajouterArticle(gants);
  await cliquer("+");
  await ajouterArticle(harnais);
  await remplir(champ("Pour quel jour"), J);
  await remplir(champ("Remarque"), "Le harnais actuel est périmé");
  await cliquer("Continuer");
  expect(texte()).toContain("Gants nitrile : 2 boîtes");
  await cliquer("Signer et envoyer");
  expect(texte()).toContain("Signe dans le cadre");
  await signer(true);
  await cliquer("Signer et envoyer");
  expect(lireTout("materielBons")).toHaveLength(0);   // un appui n'est pas une signature
  await signer();
  await cliquer("Signer et envoyer");
  expect(texte()).toContain(`${BON} est signé et envoyé au bureau.`);
  expect(texte()).toMatch(new RegExp(`${BON}Envoyé.*Gants nitrile, 2 boîtes.*Harnais, 1`));

  await ouvrir("u-e");
  expect(texte()).toContain("Bons de commande (1)");
  expect(texte()).toContain("Le harnais actuel est périmé");
  await cliquer("Préparer");   // un seul clic quand tout est en stock
  expect(texte()).toContain("Gants nitrile : dans la sortie de Dimitri");
  await cliquer("Mettre dans « À acheter »");
  await cliquer("Mettre dans « À acheter »", 1);
  expect(texte()).toContain("Manuel décide");
  expect(texte()).toContain("Aucun bon à traiter.");
  expect(texte()).toMatch(new RegExp(`En cours${BON}`));
  await cliquer("À acheter (1)");
  expect(texte()).toContain("Dimitri : Le harnais actuel est périmé");
  expect(boutons("D'accord pour l'achat")).toHaveLength(0);

  await ouvrir("u-m");
  expect(texte()).toContain("Achats à décider1");
  await cliquer("D'accord pour l'achat");
  expect(texte()).toContain("Achats acceptés, en attente de livraison");

  await ouvrir("u-d");
  expect(texte()).toMatch(/Harnais, 1 : à acheter/);
  await ouvrir("u-e");
  await cliquer("À acheter (1)");
  await cliquer("Noter l'entrée");
  await cliquer("Enregistrer l'entrée");
  expect(stock(harnais)).toBe(1);
  await cliquer("Bons de commande (1)");
  expect(texte()).toContain("Acheté et arrivé");
  await cliquer("Préparer");
  expect(lireTout("materielSorties")).toHaveLength(1);   // même fiche que les gants

  await ouvrir("u-d");
  expect(texte()).toContain(`remis par Emilie, ${BON}`);
  await cliquer("J'ai tout reçu, je signe");
  expect(texte()).toContain("Signe dans le cadre");
  await signer();
  await cliquer("J'ai tout reçu, je signe");
  expect([stock(gants), stock(harnais)]).toEqual([4, 0]);
  expect(texte()).toMatch(new RegExp(`${BON}Reçu`));

  await ouvrir("u-e");
  expect(texte()).toContain("Terminés");
  await cliquer("Sorties et retours");
  expect(texte()).toContain("Reçu, signé à");
  await cliquer("Noter les retours");
  await remplir('[aria-label="Rendu Gants nitrile"]', "1");
  await cliquer("Enregistrer les retours");
  expect([stock(gants), stock(harnais)]).toEqual([5, 1]);
  await cliquer("Stock");
  expect(texte()).toMatch(/Gants nitrile, 1 boîte/);
});

test("le mail part tout seul, une fois ; s'il échoue, le bon reste et le bureau peut le renvoyer", async () => {
  const a = await article("Gants", 5);
  reglagesMail.script = "https://script.exemple/exec";
  let reponse = { ok: false };
  global.fetch = jest.fn(async () => ({ json: async () => reponse }));
  await ouvrir("u-d");
  await cliquer("+ Commander");
  await ajouterArticle(a);
  await cliquer("Continuer");
  await signer();
  await cliquer("Signer et envoyer");
  expect(fetch).toHaveBeenCalledTimes(1);
  expect(JSON.parse(fetch.mock.calls[0][1].body)).toEqual({ bon: BON, jeton: "jeton", pdf: BON });
  expect(texte()).toContain("Le mail au bureau n'est pas parti, mais Emilie voit ton bon");
  expect(lireUn("materielBons", BON).mail).toBe(false);
  // Application rouverte plus tard, réseau revenu : il repart tout seul
  reponse = { ok: true };
  await ouvrir("u-d");
  expect(lireUn("materielBons", BON).mail).toBe(true);
  expect(texte()).not.toContain("n'est pas parti");
  await ouvrir("u-d");
  expect(fetch).toHaveBeenCalledTimes(2);

  // Un bon annulé ne part pas ; un bon resté en panne s'envoie depuis le bureau
  await commander("u-g", [[a, 1]]);
  await ouvrir("u-e");
  await cliquer("Mail pas parti : l'envoyer");
  expect(texte()).toContain(`BC-${annee}-002 est envoyé par mail au bureau.`);
  expect(boutons("Mail pas parti : l'envoyer")).toHaveLength(0);
  reglagesMail.script = "";
  await commander("u-g", [[a, 1]]);
  await ouvrir("u-g");
  await cliquer("Annuler");
  await cliquer("Oui, annuler ce bon");
  reglagesMail.script = "https://script.exemple/exec";
  await ouvrir("u-g");
  expect(fetch).toHaveBeenCalledTimes(3);
  await ouvrir("u-e");   // annulé : encore visible au bureau, sans mail à envoyer
  expect(texte()).toMatch(new RegExp(`Terminés.*BC-${annee}-003.*Annulé`));
  expect(boutons("Mail pas parti : l'envoyer")).toHaveLength(0);
});

test("le mail coupé repart sans fermer l'application : au retour du réseau, puis de plus en plus rarement", async () => {
  jest.useFakeTimers();
  try {
    const a = await article("Gants", 5);
    await commander("u-d", [[a, 1]]);
    reglagesMail.script = "https://script.exemple/exec";
    let ok = false;
    global.fetch = jest.fn(async () => { if (!ok) throw new Error("réseau"); return { json: async () => ({ ok: true }) }; });
    const signal = async () => { await act(async () => { window.dispatchEvent(new Event("online")); }); await attendre(); };
    const passer = async (ms) => { await act(async () => { jest.advanceTimersByTime(ms); }); await attendre(); };
    await ouvrir("u-d");
    await signal();   // trop tôt après l'échec : pas de rafale
    expect(fetch).toHaveBeenCalledTimes(1);
    await passer(30000);
    await signal();
    expect(fetch).toHaveBeenCalledTimes(2);
    ok = true;
    await passer(130000);
    expect(fetch).toHaveBeenCalledTimes(3);
    expect(lireUn("materielBons", BON).mail).toBe(true);
    await passer(600000);
    expect(fetch).toHaveBeenCalledTimes(3);
  } finally { jest.useRealTimers(); }
});

test("bon déjà traité quand le mail se met en service : rien ne part", async () => {
  const a = await article("Gants", 5);
  const [d] = await commander("u-d", [[a, 1]]);
  await preparer("Dimitri", [ligneDe("l1", a, 1, { demande: d })]);
  reglagesMail.script = "https://script.exemple/exec";
  global.fetch = jest.fn(async () => ({ json: async () => ({ ok: true }) }));
  await ouvrir("u-d");
  await ouvrir("u-e");
  expect(fetch).not.toHaveBeenCalled();
  expect(boutons("Mail pas parti : l'envoyer")).toHaveLength(0);
});

test("chacun ne voit que ses bons ; un refus se lit avec son motif", async () => {
  const a = await article("Meuleuse", 0, { categorie: EQUIPEMENT });
  await commander("u-d", [[a, 1]]);
  await commander("u-g", [["", 1, "Lampe frontale"]]);
  await ouvrir("u-m");
  await cliquer(/^Bons de commande/);
  await cliquer("refuser");
  await remplir(champ("Pourquoi (lu par Dimitri)"), "On répare l'ancienne d'abord");
  await cliquer("Refuser");
  await ouvrir("u-d");
  expect(texte()).toMatch(/Refusé.*Meuleuse, 1 : refusé\. Manuel : On répare l'ancienne d'abord/);
  expect(texte()).not.toContain("Lampe frontale");
  await ouvrir("u-g");
  expect(texte()).toContain("Lampe frontale");
  expect(texte()).not.toContain("Meuleuse");
  await ouvrir("u-e");
  expect(boutons("refuser")).toHaveLength(0);
  expect(texte()).toContain("Écrit par le technicien, pas dans la liste du stock");
});

test("article écrit à la main : créé en le mettant dans les achats ; refus d'un achat déjà accepté", async () => {
  await commander("u-g", [["", 1, "Lampe frontale"]]);
  await ouvrir("u-m");
  await cliquer(/^Bons de commande/);
  await cliquer("Mettre dans « À acheter »");
  await cliquer("Mettre dans « À acheter »", 1);
  expect(texte()).toContain("Choisis l'article du stock.");
  await remplir(champ("Article du stock"), "libre");
  expect(champ("Nom de l'article").value).toBe("Lampe frontale");
  await cliquer("Mettre dans « À acheter »", 1);
  expect(texte()).toContain("Ajouté aux achats acceptés.");
  expect(lireTout("materielArticles")).toMatchObject([{ nom: "Lampe frontale" }]);
  await cliquer("Vue d'ensemble");
  await cliquer("refuser");
  await remplir(champ("Pourquoi (lu par Georges)"), "Il y en a une au dépôt");
  await cliquer("Refuser");
  expect(lireTout("materielDemandes")[0]).toMatchObject({ statut: "refusee", motif: "Il y en a une au dépôt" });
});

test("sous le seuil : ajouté aux achats par Emilie, à décider ; entrée partielle puis clôture", async () => {
  const a = await article("Combinaisons", 6, { seuil: 10 });
  await ouvrir("u-e");
  await cliquer("À acheter");
  expect(texte()).toContain("Combinaisons : 6 en stock, seuil 10");
  await cliquer("Ajouter aux achats");
  await cliquer("Ajouter aux achats", 1);
  expect(lireTout("materielAchats")).toMatchObject([{ statut: "a-decider", quantite: 4, demande: "" }]);
  expect(boutons("Ajouter aux achats")).toHaveLength(0);
  await ouvrir("u-m");
  await cliquer("D'accord pour l'achat");
  await cliquer("Noter l'entrée");
  await remplir(champ("Arrivé aujourd'hui"), "3");
  await cliquer("Enregistrer l'entrée");
  expect([stock(a), lireTout("materielAchats")[0].statut]).toEqual([9, "accepte"]);
  expect(texte()).toContain("3 déjà là, reste 1");
  expect(boutons("refuser")).toHaveLength(0);
  await cliquer("Noter l'entrée");
  await remplir(champ("Arrivé aujourd'hui"), "0");
  await cliquer("Enregistrer l'entrée");
  expect(texte()).toContain("Rien à noter");
  await act(async () => zone.querySelector('.mat-fenetre input[type="checkbox"]').click());
  await cliquer("Enregistrer l'entrée");
  expect([stock(a), lireTout("materielAchats")[0].statut]).toEqual([9, "recu"]);
});

test("il manque quelque chose : le technicien corrige les quantités, le bureau le voit", async () => {
  const [a, b] = [await article("Masques", 10), await article("Perforateur", 2, { categorie: EQUIPEMENT })];
  await preparer("Georges", [ligneDe("l1", a, 4), ligneDe("l2", b, 1)]);
  await ouvrir("u-d");
  expect(texte()).not.toContain("Masques");
  await ouvrir("u-g");
  await cliquer("Il manque quelque chose");
  await remplir('[aria-label="Reçu : Masques"]', "5");
  await cliquer("Je signe ce que j'ai reçu");
  expect(texte()).toContain("Masques : quantité à corriger (4 au plus).");
  await remplir('[aria-label="Reçu : Masques"]', "3");
  await remplir('[aria-label="Reçu : Perforateur"]', "0");
  await signer();
  await cliquer("Je signe ce que j'ai reçu");
  expect([stock(a), stock(b)]).toEqual([7, 2]);
  await ouvrir("u-e");
  await cliquer("Sorties et retours");
  expect(texte()).toContain("Il manquait : Masques (1), Perforateur (1)");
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
  faux.uid = "u-m";
  const id = await mettreAuxAchats(db, M, { article: lire("materielArticles", a), quantite: 10 }, { admin: true });
  await ouvrir("u-e");
  await cliquer("Stock");
  await cliquer("Corriger");
  await remplir(champ("Compté en bon état"), "7");
  await ailleurs("u-m", () => noterEntree(db, M, lire("materielAchats", id), 10));
  await remplir(champ("Pourquoi"), "Inventaire");
  await cliquer("Enregistrer la correction");
  expect(stock(a)).toBe(18);
  expect(zone.querySelector(".mat-fenetre").textContent).toContain("vient de bouger");
});

test("technicien : rien reçu, reçu en partie, confirmation coupée et application rechargée", async () => {
  const [a, b] = [await article("Gants", 9), await article("Masques", 9)];
  const [d] = await commander("u-d", [[a, 5]]);
  await preparer("Dimitri", [ligneDe("l1", a, 5, { demande: d }), ligneDe("l2", b, 3)]);
  await ouvrir("u-d");
  await cliquer("Il manque quelque chose");
  await remplir('[aria-label="Reçu : Gants"]', "1");
  await remplir('[aria-label="Reçu : Masques"]', "0");
  await signer();
  panneApres(1);
  await cliquer("Je signe ce que j'ai reçu");
  expect(texte()).toContain("Pas de réseau");
  await ouvrir("u-d");   // application rechargée : la saisie est perdue, on ne suppose rien
  faux.coupure = null;
  expect(boutons("J'ai tout reçu, je signe")).toHaveLength(0);
  expect(texte()).toContain("s'est arrêtée en route");
  await cliquer("Je signe ce que j'ai reçu");
  expect(texte()).toContain("Masques : quantité à corriger");
  await remplir('[aria-label="Reçu : Masques"]', "0");
  // Deuxième coupure : la saisie reste, « J'ai tout reçu » ne revient pas
  await signer();
  panneApres(0);
  await remplir(champ("Ce qui manque"), "Pas de masques");
  await cliquer("Je signe ce que j'ai reçu");
  faux.coupure = null;
  expect(boutons("J'ai tout reçu, je signe")).toHaveLength(0);
  expect(zone.querySelector('[aria-label="Reçu : Masques"]').value).toBe("0");
  await cliquer("Je signe ce que j'ai reçu");
  expect(lireTout("materielSorties")[0].manque).toBe("Pas de masques");
  expect([stock(a), stock(b)]).toEqual([8, 9]);
  expect(texte()).toMatch(/Gants, 1 sur 5, reçu le .*Refais un bon s'il t'en faut encore/);

  await preparer("Georges", [ligneDe("l1", b, 2)]);
  await ouvrir("u-g");
  await cliquer("Il manque quelque chose");
  await remplir('[aria-label="Reçu : Masques"]', "0");
  await remplir(champ("Ce qui manque"), "Pas de masques au dépôt");
  await cliquer("Je signe ce que j'ai reçu");
  expect(texte()).toContain("Rien reçu");
  await ouvrir("u-e");
  await cliquer("Sorties et retours");
  expect(texte()).toMatch(/GeorgesRien reçu/);
  expect(texte()).toContain("Pas de masques au dépôt");
});

test("minuit passe : la fiche du jour devient à signer, une sortie se prépare au bon jour", async () => {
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
  expect(boutons("J'ai tout reçu, je signe")).toHaveLength(0);
  await passer();
  expect(boutons("J'ai tout reçu, je signe")).toHaveLength(1);
  horloge.mockRestore(); jest.spyOn(Date, "now");
  await ouvrir("u-e");
  await cliquer("Sorties et retours");
  expect(texte()).toContain("Aucune sortie ce jour-là");
  Date.now.mockReturnValue(Date.parse(`${demain}T11:00:00Z`));
  await act(async () => { document.dispatchEvent(new Event("visibilitychange")); });
  await attendre();
  expect(texte()).toContain("En attente de sa signature");
});

test("sans réseau : l'écran attend au lieu d'annoncer des listes vides", async () => {
  await article("Gants", 9);
  faux.horsLigne = true;
  await ouvrir("u-e");
  expect(texte()).toContain("Chargement…");
  expect(texte()).not.toContain("liste de départ");
  await ouvrir("u-d");
  expect(texte()).not.toContain("Aucun bon");
});

test("bons : article retiré à rechoisir, stock libre expliqué, quantité baissée signalée", async () => {
  const [a, m] = [await article("Gants L", 5), await article("Masques", 24)];
  await commander("u-d", [[a, 1]]);
  await commander("u-g", [[m, 6]]);
  await preparer("Dimitri", [ligneDe("l1", m, 20)]);
  faux.uid = "u-m";
  await modifierArticle(db, lire("materielArticles", a), { actif: false });
  await ouvrir("u-e");
  expect(texte()).toContain("Cet article n'est plus utilisé");
  expect(texte()).toContain("24dont 20 déjà préparés");
  expect(boutons("Préparer")).toHaveLength(0);
  await cliquer("ou préparer quand même");
  await cliquer("Préparer");
  expect(texte()).toContain("Choisis l'article du stock.");
  await cliquer("Fermer");
  await cliquer("ou préparer quand même", 1);
  expect(texte()).toContain("Masques (4 disponibles sur 24)");
  await cliquer("Préparer");
  expect(texte()).toContain("Masques, stock libre : 4.");
  await remplir(champ("Quantité"), "4");
  expect(texte()).toContain("Georges devra refaire un bon pour le reste");
  await cliquer("Préparer");
  expect(lireTout("materielSorties")).toHaveLength(2);
});

test("deux écrans traitent le même article : compté une fois, et l'autre le dit", async () => {
  const [a, b] = [await article("Gants", 0), await article("Masques", 20)];
  const [da, dm] = await commander("u-d", [[a, 5], [b, 5]]);
  const s = await preparer("Dimitri", [ligneDe("l1", b, 1)]);
  await ouvrir("u-e");
  await cliquer("Mettre dans « À acheter »");
  await ailleurs("u-m", () => mettreAuxAchats(db, M, { article: lire("materielArticles", a), quantite: 5, demande: lire("materielDemandes", da) }, { admin: true }));
  await cliquer("Mettre dans « À acheter »");
  expect(zone.querySelector(".mat-fenetre").textContent).toContain("vient de changer");
  expect(lireTout("materielAchats")).toHaveLength(1);
  await cliquer("Fermer");
  await cliquer("changer la quantité ou le jour");
  await ailleurs("u-m", () => { const f = lire("materielSorties", s); return enregistrerSortie(db, M, f, { ...f, lignes: [...f.lignes, ligneDe("l2", b, 5, { demande: dm })] }); });
  await cliquer("Préparer");
  expect(zone.querySelector(".mat-fenetre").textContent).toContain("Masques est déjà dans la sortie de Dimitri");
  expect(lireUn("materielSorties", s).lignes).toHaveLength(2);
});

test("achat décidé ailleurs pendant qu'une fenêtre est ouverte : l'autre écran est prévenu", async () => {
  const a = await article("Harnais", 0, { categorie: EQUIPEMENT });
  const [d] = await commander("u-d", [[a, 1]]);
  faux.uid = "u-m";
  const h = await mettreAuxAchats(db, M, { article: lire("materielArticles", a), quantite: 1, demande: lire("materielDemandes", d) }, { admin: true });
  await ouvrir("u-e");
  await cliquer("À acheter (1)");
  await cliquer("Noter l'entrée");
  await ailleurs("u-m", () => refuserAchat(db, M, lire("materielAchats", h), "Trop cher"));
  await cliquer("Enregistrer l'entrée");
  expect(zone.querySelector(".mat-fenetre").textContent).toContain("vient de changer");
  expect(stock(a)).toBe(0);
});

test("réponse perdue à l'écran : le deuxième appui ne crée rien en double", async () => {
  const a = await article("Gants", 5);
  await ouvrir("u-d");
  await cliquer("+ Commander");
  await ajouterArticle(a);
  await ajouterArticle(a);   // choisi deux fois : une seule ligne, deux gants
  await cliquer("Continuer");
  await signer();
  faux.perdre = 1;
  await cliquer("Signer et envoyer");
  expect(texte()).toContain("Pas de réseau");
  await cliquer("Signer et envoyer");
  expect(texte()).toContain(`${BON} est signé`);
  expect(lireTout("materielDemandes")).toMatchObject([{ quantite: 2 }]);
});

test("« C'est enregistré. » s'efface seul, et un bon signé le 1er janvier prend l'année suivante", async () => {
  const a = await article("Gants", 5);
  await preparer("Dimitri", [ligneDe("l1", a, 1)]);
  await ouvrir("u-d");
  jest.useFakeTimers({ doNotFake: ["queueMicrotask", "Date", "performance"] });
  try {
    await signer();
    await cliquer("J'ai tout reçu, je signe");
    expect(texte()).toContain("C'est enregistré.");
    await act(async () => { jest.advanceTimersByTime(9000); });
    expect(texte()).not.toContain("C'est enregistré.");
  } finally { jest.useRealTimers(); }
  const horloge = jest.spyOn(Date, "now").mockReturnValue(Date.parse(`${annee}-12-31T20:00:00Z`));
  await ouvrir("u-d");
  await cliquer("+ Commander");
  await ajouterArticle(a);
  horloge.mockReturnValue(Date.parse(`${annee + 1}-01-01T12:00:00Z`));
  await act(async () => { document.dispatchEvent(new Event("visibilitychange")); });
  await attendre();
  await cliquer("Continuer");
  await signer();
  await cliquer("Signer et envoyer");
  expect(lireTout("materielBons").map((b) => b.id)).toEqual([`BC-${annee + 1}-001`]);
});

test("plus de huit articles : l'écran propose un deuxième bon", async () => {
  const ids = [];
  for (let i = 0; i < 8; i += 1) ids.push(await article(`Article ${i}`, 0));
  await ouvrir("u-d");
  await cliquer("+ Commander");
  for (const id of ids) await ajouterArticle(id);
  expect(texte()).toContain("fais un deuxième bon");
  expect(zone.querySelector('[aria-label="Ajouter un article"]')).toBeNull();
  await cliquer("Continuer");
  await signer();
  await cliquer("Signer et envoyer");
  expect(lireTout("materielDemandes")).toHaveLength(8);
});

test("droits pas encore publiés : l'écran propose de recharger", async () => {
  faux.docs.delete("users/u-e");
  await ouvrir("u-e");
  expect(texte()).toContain("Refusé par la base");
  expect(boutons("Recharger l'application")).toHaveLength(1);
});

test("Emilie note la remise à la place de Dimitri, dont le téléphone montre encore l'ancienne fiche", async () => {
  const [a, b] = [await article("Gants", 10), await article("Masques", 10)];
  const s = await preparer("Dimitri", [ligneDe("l1", a, 4), ligneDe("l2", b, 3)]);
  await ouvrir("u-d");
  await cliquer("Il manque quelque chose");
  await remplir('[aria-label="Reçu : Masques"]', "0");
  await signer();
  faux.retenir = true;
  await ailleurs("u-e", () => confirmerSortie(db, E, lire("materielSorties", s), { l1: 4, l2: 3 }));
  await cliquer("Je signe ce que j'ai reçu");
  await act(async () => livrer());
  await attendre();
  expect(boutons("Je signe ce que j'ai reçu")).toHaveLength(0);
  expect(texte()).toContain("confirmée par quelqu'un d'autre");
  expect([stock(a), stock(b)]).toEqual([6, 7]);
});

test("achat pour un technicien : le seuil reste à remplir ; achat de stock refusé : le motif se lit", async () => {
  const a = await article("Combinaisons", 6, { seuil: 10 });
  const [d] = await commander("u-g", [[a, 20]]);
  await ouvrir("u-e");
  await cliquer("Mettre dans « À acheter »");
  await cliquer("Mettre dans « À acheter »", 1);
  await cliquer("À acheter (1)");
  expect(boutons("Ajouter aux achats")).toHaveLength(1);
  await cliquer("Ajouter aux achats");
  await cliquer("Ajouter aux achats", 1);
  expect(lireTout("materielAchats").map((x) => x.demande).sort()).toEqual(["", d].sort());
  await ouvrir("u-m");
  await cliquer("Refuser", 1);   // celui du stock, sans jour, vient après
  await remplir(champ("Pourquoi (lu par Emilie)"), "On attend février");
  await cliquer("Refuser", 2);
  await cliquer("D'accord pour l'achat");
  expect(texte()).toContain("Achats acceptés, en attente de livraison");
  await ouvrir("u-e");
  await cliquer(/^À acheter/);
  expect(texte()).toMatch(/Refusé par Manuel le .* : On attend février/);
  // Accepté par erreur : la direction le retire, le bon redevient à traiter
  await ouvrir("u-m");
  await cliquer("remettre à traiter");
  expect(lireUn("materielDemandes", d)).toMatchObject({ statut: "envoyee", achat: "" });
});

test("article écrit à la main, compté autrement au stock : la quantité est à choisir, rien ne « manque »", async () => {
  const a = await article("Javel", 10, { unite: "litre" });
  await article("Bâche", 1);
  await commander("u-d", [["", 2, "Javel"], ["", 1, "Vieux seau"]]);
  const seau = await article("Vieux seau", 0);
  faux.uid = "u-m";
  await modifierArticle(db, lire("materielArticles", seau), { actif: false });
  await ouvrir("u-e");
  await cliquer("Préparer");   // reconnu à son nom, mais la quantité n'est pas dans la même unité
  expect([champ("Article du stock").value, champ("Quantité").value]).toEqual([a, ""]);
  await cliquer("Préparer", 1);
  expect(texte()).toContain("Écris la quantité (litre).");
  await remplir(champ("Quantité"), "1,5");
  expect(texte()).not.toContain("devra refaire un bon");
  await cliquer("Préparer", 1);
  await cliquer("Mettre dans « À acheter »");
  await remplir(champ("Article du stock"), "libre");
  await cliquer("Mettre dans « À acheter »", 1);
  expect(texte()).toContain("« Vieux seau » n'est plus utilisé");
  await ouvrir("u-d");
  await signer();
  await cliquer("J'ai tout reçu, je signe");
  expect(stock(a)).toBe(8.5);
  expect(texte()).toMatch(/Javel, 1,5 litres?, reçu le/);
  expect(texte()).not.toContain("sur 2");
});

test("deux appuis rapprochés pendant que la liste a du retard : une seule fiche, jamais deux fois le même stock", async () => {
  const [a, b] = [await article("Gants", 5), await article("Masques", 5)];
  await commander("u-d", [[a, 3], [b, 1]]);
  await commander("u-d", [[a, 3]]);
  await ouvrir("u-e");
  faux.retenir = true;
  await cliquer("Préparer", 0);
  await cliquer("Préparer", 1);
  await cliquer("Préparer", 2);
  expect(texte()).toContain("Gants, stock libre : 2.");
  await act(async () => livrer());
  await attendre();
  expect(lireTout("materielSorties").map((s) => s.lignes.length)).toEqual([2]);
});

test("quantité : « moins » ne remonte jamais ; la paume ne trace rien dans la signature", async () => {
  const a = await article("Insecticide", 5, { unite: "litre" });
  await ouvrir("u-d");
  await cliquer("+ Commander");
  await ajouterArticle(a);
  await remplir('input[inputmode="decimal"]', "0,5");
  await cliquer("−");
  expect(zone.querySelector('input[inputmode="decimal"]').value).toBe("0,5");
  await cliquer("+");
  await cliquer("Continuer");
  const c = zone.querySelector("canvas");
  const geste = (type, x, doigt) => { const e = new MouseEvent(type, { bubbles: true, clientX: x, clientY: 10 }); Object.defineProperty(e, "pointerId", { value: doigt }); c.dispatchEvent(e); };
  await act(async () => { geste("pointerdown", 10, 1); geste("pointerdown", 300, 2); geste("pointermove", 400, 2); geste("pointerup", 400, 2); geste("pointermove", 12, 1); geste("pointerup", 12, 1); });
  await cliquer("Signer et envoyer");
  expect(texte()).toContain("Signe dans le cadre");
  expect(lireTout("materielBons")).toHaveLength(0);
});

test("sortie enregistrée, réponse perdue : le deuxième appui la reconnaît au lieu d'accuser le stock", async () => {
  const a = await article("Gants", 5);
  await ouvrir("u-e");
  await cliquer("Sorties et retours");
  await cliquer("+ Nouvelle sortie");
  await remplir(champ("Technicien"), "Georges");
  await ajouterArticle(a);
  await remplir('[aria-label="Quantité Gants"]', "5");
  faux.perdre = 1;
  await cliquer("Enregistrer la sortie");
  expect(texte()).toContain("Pas de réseau");
  await cliquer("Enregistrer la sortie");
  expect(texte()).toContain("Sortie préparée.");
  expect(lireTout("materielSorties")).toHaveLength(1);
  // Depuis un bon
  await fermer();
  const b = await article("Masques", 5);
  await commander("u-d", [[b, 5]]);
  await ouvrir("u-e");
  await cliquer("changer la quantité ou le jour");
  faux.perdre = 1;
  await cliquer("Préparer");
  await cliquer("Préparer");
  expect(texte()).not.toContain("stock libre");
  expect(lireTout("materielSorties")).toHaveLength(2);
});

test("inventaire pendant qu'une fiche attend sa signature : l'écran dit de compter ce qui est mis de côté", async () => {
  const a = await article("Masques", 24);
  await preparer("Dimitri", [ligneDe("l1", a, 5)]);
  await ouvrir("u-e");
  await cliquer("Stock");
  expect(texte()).toContain("dont 5 déjà préparés");
  await cliquer("Corriger");
  expect(zone.querySelector(".mat-fenetre").textContent).toContain("5 dans une sortie préparée, pas encore signée : à compter aussi.");
});

test("article remplacé par le bureau pendant la saisie : le 0 de l'ancien ne passe pas au nouveau", async () => {
  const [a, b, c] = [await article("Gants", 9), await article("Masques", 9), await article("Raticide", 9)];
  const s = await preparer("Dimitri", [ligneDe("l1", a, 1), ligneDe("l2", b, 1)]);
  await ouvrir("u-d");
  await cliquer("Il manque quelque chose");
  await remplir('[aria-label="Reçu : Masques"]', "0");
  await ailleurs("u-e", () => enregistrerSortie(db, E, lire("materielSorties", s), { technicien: "Dimitri", jour: J, lignes: [ligneDe("l1", a, 1), ligneDe("l2", c, 2)] }));
  expect(zone.querySelector('[aria-label="Reçu : Raticide"]').value).toBe("2");
});

test("beaucoup de bons : un bon encore ouvert reste visible, et tous les terminés s'ouvrent au bureau", async () => {
  const a = await article("Gants", 90);
  await commander("u-d", [["", 1, "Harnais"]]);
  for (let i = 0; i < 21; i += 1) {
    const [d] = await commander("u-d", [[a, 1]]);
    faux.uid = "u-m";
    await act(async () => { await refuserDemande(db, M, lire("materielDemandes", d), "Pas maintenant"); });
  }
  await ouvrir("u-d");
  expect(texte()).toContain("Harnais");
  expect(texte()).not.toContain(`BC-${annee}-002`);
  await ouvrir("u-e");
  expect(texte()).toContain(`BC-${annee}-022`);
  expect(texte()).not.toContain(`BC-${annee}-002`);
  await cliquer("Voir les 6 autres bons terminés");
  expect(texte()).toContain(`BC-${annee}-002`);
});

test("une erreur ne reste pas au-dessus de la fiche du lendemain", async () => {
  jest.useFakeTimers();
  try {
    const a = await article("Gants", 9);
    const s = await preparer("Dimitri", [ligneDe("l1", a, 1)]);
    await ouvrir("u-d");
    await signer();
    faux.retenir = true;
    await ailleurs("u-e", () => confirmerSortie(db, E, lire("materielSorties", s), { l1: 1 }));
    await cliquer("J'ai tout reçu, je signe");
    await act(async () => livrer());
    await attendre();
    expect(texte()).toContain("par quelqu'un d'autre");
    await act(async () => { jest.advanceTimersByTime(31000); });
    expect(texte()).not.toContain("par quelqu'un d'autre");
  } finally { jest.useRealTimers(); }
});

test("premier bon écrit à la main, stock rempli ensuite : l'article est reconnu à son nom", async () => {
  await commander("u-d", [["", 2, "gants"]]);
  await ouvrir("u-e");
  expect(texte()).toContain("pas dans la liste du stock");
  await fermer();
  const a = await article("Gants", 10);
  await ouvrir("u-e");
  expect(texte()).not.toContain("pas dans la liste du stock");
  await cliquer("Préparer");
  await ouvrir("u-d");
  await signer();
  await cliquer("J'ai tout reçu, je signe");
  expect([stock(a), lireTout("materielDemandes")[0].statut]).toEqual([8, "remise"]);
});

test("signature coupée en route : l'article noté « pas reçu » se prépare sans attendre la fin", async () => {
  const a = await article("Gants", 40);
  const ids = [...await commander("u-d", Array.from({ length: 7 }, () => [a, 1]))];
  const lignes = ids.map((d, i) => ligneDe(`l${i + 1}`, a, 1, { demande: d }));
  const s = await preparer("Dimitri", lignes.slice(0, 5));
  await enregistrerSortie(db, E, lire("materielSorties", s), { technicien: "Dimitri", jour: J, lignes });
  faux.uid = "u-d";
  panneApres(7);
  await confirmerSortie(db, { uid: "u-d", nom: "Dimitri" }, lire("materielSorties", s), { ...Object.fromEntries(lignes.map((l) => [l.id, 1])), l1: 0 }, "", SIGNATURE).catch(() => {});
  faux.coupure = null;
  expect(lireUn("materielDemandes", ids[0]).statut).toBe("envoyee");
  await ouvrir("u-e");
  await cliquer("Préparer");
  expect(texte()).toContain("Gants : dans la sortie de Dimitri");
  expect(lireTout("materielSorties")).toHaveLength(2);
});
