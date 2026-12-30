import {
  Refus, accepterAchat, annulerBon, annulerSortie, chargerListeDepart, confirmerSortie, corrigerStock, creerArticle, enregistrerSortie, envoyerBon,
  lireBon, messageErreur, mettreAuxAchats, modifierArticle, noterEntree, noterMail, noterRetours, refuserAchat, refuserDemande, reglages, retirerAchat,
  suivreAchatsOuverts, suivreAchatsRefuses, suivreArticles, suivreBonsSansMail, suivreDemandesDepuis, suivreDemandesDesBons, suivreDemandesOuvertes,
  suivreMesBons, suivreMesDemandes, suivreMesSortiesDuJour, suivreMesSortiesPreparees, suivreMouvements, suivreSortiesOuvertes,
} from "./donnees";
import { BON_LIGNES_MAX, CONSOMMABLE, EQUIPEMENT, LISTE_DEPART, equipementsDehors } from "./logique";
import { faux, lireTout, lireUn, reinitialiser, serverTimestamp, setDoc, updateDoc, deleteDoc, doc, getDoc, writeBatch } from "./test/fauxFirestore.testutil";

jest.mock("firebase/firestore", () => require("./test/fauxFirestore.testutil"));

const db = {};
reglages.attente = 0;
const maintenant = serverTimestamp();
const DIMITRI = { uid: "u-d", nom: "Dimitri", nomComplet: "Dimitri Essai" };
const GEORGES = { uid: "u-g", nom: "Georges" };
const EMILIE = { uid: "u-e", nom: "Emilie" };
const MANUEL = { uid: "u-m", nom: "Manuel" };
const comme = (qui) => { faux.uid = qui.uid; return qui; };
const refuse = (p) => expect(p).rejects.toMatchObject({ code: "permission-denied" });
const J = "2027-01-12";
const SIGNATURE = `data:image/jpeg;base64,${"A".repeat(300)}`;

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
  return { id, article: art, nom: a.nom, unite: a.unite, categorie: a.categorie, quantite, demande: "", bon: "", ...plus };
};
const voulu = (art, quantite) => { const a = lireUn("materielArticles", art); return { article: art, nom: a.nom, unite: a.unite, quantite }; };
const contenuBon = (qui, lignes, plus = {}) => ({ technicien: qui.nom, jour: J, lignes, signature: SIGNATURE, ...plus });
// Bon signé par ce technicien. Rend son numéro et les identifiants de ses articles.
async function signer(qui, lignes, plus) {
  comme(qui);
  const bon = await envoyerBon(db, qui, contenuBon(qui, lignes, plus), { annee: 2027 });
  return { bon, ids: lireUn("materielBons", bon).lignes.map((l) => l.demande) };
}
const demande = async (qui, art, quantite, plus) => (await signer(qui, [voulu(art, quantite)], plus)).ids[0];
const statut = (d) => lireUn("materielDemandes", d).statut;
const suivant = (coll, id, qui) => ({ version: lireUn(coll, id).version + 1, majLe: maintenant, majPar: qui.uid });
async function sortie(technicien, lignes) {
  comme(EMILIE);
  return enregistrerSortie(db, EMILIE, null, { technicien, jour: J, lignes });
}
const enPanneApres = (nb) => { let k = 0; faux.coupure = () => { k += 1; if (k > nb) throw Object.assign(new Error("panne"), { code: "unavailable" }); }; };
const lisible = (f) => new Promise((ok) => { f(() => ok("lu"), (e) => ok(e.code)); });
const achatDe = (d) => lire("materielAchats", lireUn("materielDemandes", d).achat);

test("du bon signé au retour : préparé, acheté, remis et signé, rendu", async () => {
  const [gants, harnais] = [await article("Gants", 6, { unite: "boîte" }), await article("Harnais", 0, { categorie: EQUIPEMENT })];
  const { bon, ids: [dg, dh] } = await signer(DIMITRI, [voulu(gants, 2), voulu(harnais, 1)], { remarque: "Le harnais actuel est périmé", chantier: "Toiture, Le Robert" });
  expect(bon).toBe("BC-2027-001");
  expect(lireUn("materielBons", bon)).toMatchObject({ technicien: "Dimitri", nom: "Dimitri Essai", mail: false, par: "u-d", lignes: [{ demande: dg, quantite: 2, unite: "boîte" }, { demande: dh }] });
  expect(lireUn("materielSignatures", bon)).toMatchObject({ objet: "bon", image: SIGNATURE, par: "u-d" });
  expect(lireUn("materielDemandes", dh)).toMatchObject({ bon, rang: 1, statut: "envoyee", chantier: "Toiture, Le Robert" });

  const s = await sortie("Dimitri", [ligne("l1", gants, 2, { demande: dg, bon })]);
  await mettreAuxAchats(db, EMILIE, { article: lire("materielArticles", harnais), quantite: 1, demande: lire("materielDemandes", dh) });
  expect([statut(dg), statut(dh)]).toEqual(["prete", "achat"]);
  expect(achatDe(dh)).toMatchObject({ statut: "a-decider", bon, technicien: "Dimitri", quantite: 1, recu: 0, creeNom: "Emilie" });
  await refuse(accepterAchat(db, EMILIE, achatDe(dh)));
  await refuse(refuserAchat(db, EMILIE, achatDe(dh), "Trop cher"));
  comme(MANUEL);
  await accepterAchat(db, MANUEL, achatDe(dh));
  expect(achatDe(dh)).toMatchObject({ statut: "accepte", decideNom: "Manuel", decidePar: "u-m" });

  comme(EMILIE);
  await noterEntree(db, EMILIE, achatDe(dh), 1);
  expect([stock(harnais), achatDe(dh).statut, statut(dh)]).toEqual([1, "recu", "envoyee"]);
  await enregistrerSortie(db, EMILIE, lire("materielSorties", s), { technicien: "Dimitri", jour: J, lignes: [...lireUn("materielSorties", s).lignes, ligne("l2", harnais, 1, { demande: dh, bon })] });
  expect(stock(gants)).toBe(6);

  comme(DIMITRI);
  await confirmerSortie(db, DIMITRI, lire("materielSorties", s), { l1: 2, l2: 1 }, "", SIGNATURE);
  expect([stock(gants), stock(harnais), statut(dg), statut(dh)]).toEqual([4, 0, "remise", "remise"]);
  expect(lireUn("materielSignatures", s)).toMatchObject({ objet: "sortie", par: "u-d" });
  // Le technicien relit son bon complet : sa signature, et celle de la remise
  const lu = await lireBon(db, bon);
  expect(lu).toMatchObject({ id: bon, signature: SIGNATURE, demandes: [{ quantiteRemise: 2 }, { quantiteRemise: 1 }], remises: [{ id: s, signature: SIGNATURE, creeNom: "Emilie", confirmeNom: "Dimitri" }] });
  await refuse(noterRetours(db, DIMITRI, lire("materielSorties", s), { l1: { rendu: 1 } }));

  comme(EMILIE);
  await noterRetours(db, EMILIE, lire("materielSorties", s), { l1: { rendu: 1 }, l2: { rendu: 1 } });
  expect([stock(gants), stock(harnais), lireUn("materielSorties", s).statut]).toEqual([5, 1, "rendue"]);
  // Le journal explique tout le stock
  for (const a of [gants, harnais]) expect(lireTout("materielMouvements").filter((m) => m.article === a).reduce((t, m) => t + m.delta, 0)).toBe(stock(a));
});

test("un technicien ne lit ni les achats, ni le journal, ni les bons et fiches de l'autre, et ne touche pas au stock", async () => {
  const a = await article("Masques", 24);
  const { bon, ids: [d] } = await signer(GEORGES, [voulu(a, 1)]);
  const s = await sortie("Georges", [ligne("l1", a, 1)]);
  const bureau = [suivreAchatsOuverts(db), suivreAchatsRefuses(db), suivreMouvements(db), suivreDemandesOuvertes(db), suivreDemandesDepuis(db, 0), suivreDemandesDesBons(db, [bon]), suivreBonsSansMail(db), suivreSortiesOuvertes(db)];
  comme(DIMITRI);
  for (const f of [...bureau, suivreMesBons(db, "u-g"), suivreMesDemandes(db, "u-g"), suivreMesSortiesPreparees(db, "Georges"), suivreMesSortiesDuJour(db, "Georges", J)]) expect(await lisible(f)).toBe("permission-denied");
  for (const f of [suivreMesSortiesPreparees(db, "Dimitri"), suivreMesSortiesDuJour(db, "Dimitri", J), suivreMesDemandes(db, "u-d"), suivreMesBons(db, "u-d"), suivreArticles(db)]) expect(await lisible(f)).toBe("lu");
  for (const [coll, id] of [["materielBons", bon], ["materielSignatures", bon], ["materielDemandes", d], ["materielSorties", s]]) await refuse(getDoc(doc(db, coll, id)));
  await refuse(corrigerStock(db, DIMITRI, lire("materielArticles", a), { delta: 5, motif: "Je complète" }));
  await refuse(updateDoc(doc(db, "materielArticles", a), { enStock: 100 }));
  await refuse(updateDoc(doc(db, "materielArticles", a), { nom: "Autre" }));
  await refuse(creerArticle(db, DIMITRI, { nom: "X", categorie: CONSOMMABLE, unite: "unité", seuil: 0 }));
  await refuse(enregistrerSortie(db, DIMITRI, null, { technicien: "Dimitri", jour: J, lignes: [ligne("l1", a, 1)] }));
  await refuse(mettreAuxAchats(db, DIMITRI, { article: lire("materielArticles", a), quantite: 1 }));
  expect(stock(a)).toBe(24);
  for (const qui of [EMILIE, MANUEL]) {
    comme(qui);
    for (const f of bureau) expect(await lisible(f)).toBe("lu");
    expect((await lireBon(db, bon)).signature).toBe(SIGNATURE);
  }
});

test("chacun ses bons et ses fiches ; le compte partagé et le bureau n'en signent pas", async () => {
  const a = await article("Masques", 24);
  const d = await demande(DIMITRI, a, 2);
  comme(GEORGES);
  await refuse(annulerBon(db, GEORGES, [lire("materielDemandes", d)]));
  await refuse(envoyerBon(db, GEORGES, contenuBon(DIMITRI, [voulu(a, 1)]), { annee: 2027 }));
  const s = await sortie("Dimitri", [ligne("l1", a, 2, { demande: d })]);
  await refuse(envoyerBon(db, EMILIE, contenuBon(DIMITRI, [voulu(a, 1)]), { annee: 2027 }));
  comme(GEORGES);
  await refuse(confirmerSortie(db, GEORGES, lire("materielSorties", s), { l1: 2 }, "", SIGNATURE));
  const collab = comme({ uid: "u-c", nom: "Équipe" });
  await refuse(envoyerBon(db, collab, contenuBon(DIMITRI, [voulu(a, 1)]), { annee: 2027 }));
  await refuse(confirmerSortie(db, collab, lire("materielSorties", s), { l1: 2 }, "", SIGNATURE));
  expect([stock(a), lireTout("materielBons")]).toEqual([24, [expect.anything()]]);
});

test("un bon signé ne change plus, et ne s'écrit pas en partie", async () => {
  const a = await article("Gants", 9);
  const { bon, ids: [d] } = await signer(DIMITRI, [voulu(a, 2)]);
  for (const qui of [DIMITRI, EMILIE, MANUEL]) {
    comme(qui);
    await refuse(updateDoc(doc(db, "materielBons", bon), { remarque: "Autre chose" }));
    await refuse(updateDoc(doc(db, "materielBons", bon), { mail: true, mailLe: maintenant, lignes: [] }));
    await refuse(updateDoc(doc(db, "materielSignatures", bon), { image: `${SIGNATURE}B` }));
    await refuse(updateDoc(doc(db, "materielDemandes", d), { quantite: 5, majLe: maintenant, majPar: qui.uid }));
    for (const [c, id] of [["materielBons", bon], ["materielSignatures", bon], ["materielDemandes", d], ["materielCompteurs", "2027"]]) await refuse(deleteDoc(doc(db, c, id)));
  }
  // Écritures directes : il manque un morceau, ou un morceau ment
  const essai = (change) => {
    comme(DIMITRI);
    const signe = { par: "u-d", creeLe: maintenant };
    const l = { article: a, nom: "Gants", unite: "unité", quantite: 1 };
    const commun = { technicien: "Dimitri", jour: J, chantier: "", remarque: "" };
    const m = {
      compteur: ["materielCompteurs/2027", { n: 2, dernier: "BC-2027-002" }],
      bon: ["materielBons/BC-2027-002", { ...commun, lignes: [{ demande: "d2", ...l }], nom: "Dimitri", mail: false, ...signe }],
      signature: ["materielSignatures/BC-2027-002", { objet: "bon", image: SIGNATURE, ...signe }],
      demande: ["materielDemandes/d2", { ...commun, ...l, bon: "BC-2027-002", rang: 0, statut: "envoyee", achat: "", sortie: "", motif: "", ...signe, majLe: maintenant, majPar: "u-d" }],
    };
    change(m);
    const b = writeBatch(db);
    Object.values(m).forEach(([chemin, x]) => b.set(doc(db, ...chemin.split("/")), x));
    return b.commit();
  };
  const mensonges = [
    (m) => { delete m.compteur; }, (m) => { delete m.signature; }, (m) => { delete m.bon; }, (m) => { m.compteur[1].n = 7; },
    (m) => { m.compteur[1].dernier = "BC-2027-003"; }, (m) => { m.demande[1].quantite = 50; }, (m) => { m.demande[1].nom = "Perforateur"; },
    (m) => { m.demande[1].statut = "prete"; }, (m) => { m.demande[1].remarque = "Urgent"; }, (m) => { m.demande[0] = "materielDemandes/d3"; },
    (m) => { m.bon[1].nom = "Emilie"; }, (m) => { m.bon[1].mail = true; }, (m) => { m.bon[1].lignes = []; }, (m) => { m.bon[1].prix = 12; },
    (m) => { delete m.demande; }, (m) => { m.bon[1].lignes = [...m.bon[1].lignes, { demande: "x".repeat(250), article: "", nom: "Gants", unite: "unité", quantite: 1 }]; },
    (m) => { m.bon[1].lignes = [...m.bon[1].lignes, { ...m.bon[1].lignes[0], prix: 12 }]; }, (m) => { m.bon[1].lignes = [...m.bon[1].lignes, { ...m.bon[1].lignes[0], quantite: -1 }]; },
    (m) => { m.signature[1].image = ""; }, (m) => { m.signature[1].image = `data:image/jpeg;base64,${"A".repeat(41000)}`; }, (m) => { m.signature[1].image = `https://exemple.fr/${"a".repeat(200)}`; },
    (m) => { m.bon[0] = "materielBons/BC-2027-0002"; m.compteur[1].dernier = "BC-2027-0002"; m.signature[0] = "materielSignatures/BC-2027-0002"; m.demande[1].bon = "BC-2027-0002"; },
  ];
  for (const mensonge of mensonges) await refuse(essai(mensonge));
  await essai(() => {});
  // Un numéro sauté bloquerait tous les bons suivants
  await refuse(essai((m) => {
    Object.assign(m.compteur[1], { n: 3, dernier: "BC-2027-004" });
    m.bon[0] = "materielBons/BC-2027-004"; m.signature[0] = "materielSignatures/BC-2027-004"; m.demande[1].bon = "BC-2027-004"; m.demande[0] = "materielDemandes/d4"; m.bon[1].lignes[0].demande = "d4";
  }));
  // Une demande ne s'ajoute pas à un bon déjà signé, et une signature ne se dépose pas toute seule
  await refuse(setDoc(doc(db, "materielDemandes", "d9"), { ...lireUn("materielDemandes", "d2"), creeLe: maintenant, majLe: maintenant }));
  await refuse(setDoc(doc(db, "materielSignatures", "ailleurs"), { objet: "sortie", image: SIGNATURE, par: "u-d", creeLe: maintenant }));
  await refuse(updateDoc(doc(db, "materielCompteurs", "2027"), { n: 3, dernier: "BC-2027-002" }));
});

test("numéros à la suite, même signés au même instant, et un compteur par année", async () => {
  const a = await article("Gants", 9);
  expect((await signer(DIMITRI, [voulu(a, 1)])).bon).toBe("BC-2027-001");
  // Georges signe pendant l'envoi de Dimitri : le numéro prévu est pris, le suivant sert
  comme(DIMITRI);
  let k = 0;
  faux.coupure = () => {
    k += 1;
    if (k === 1) faux.docs.set("materielCompteurs/2027", { n: 2, dernier: "BC-2027-002" });
  };
  expect(await envoyerBon(db, DIMITRI, contenuBon(DIMITRI, [voulu(a, 1)]), { annee: 2027 })).toBe("BC-2027-003");
  faux.coupure = null;
  expect(await envoyerBon(db, DIMITRI, contenuBon(DIMITRI, [voulu(a, 1)]), { annee: "2028" })).toBe("BC-2028-001");
});

test("bon le plus long : un seul envoi, dans les limites de Firestore, annulé d'un bloc", async () => {
  const a = await article("Gants", 40);
  const { ids } = await signer(DIMITRI, Array.from({ length: BON_LIGNES_MAX }, (_, i) => ({ ...voulu(a, i + 1), nom: `Article ${i}` })));
  expect(ids).toHaveLength(BON_LIGNES_MAX);
  comme(DIMITRI);
  const demandes = ids.map((d) => lire("materielDemandes", d));
  faux.rejouer = 1;
  await annulerBon(db, DIMITRI, demandes);
  expect(new Set(ids.map(statut))).toEqual(new Set(["annulee"]));
  await refuse(signer(DIMITRI, Array.from({ length: BON_LIGNES_MAX + 1 }, () => voulu(a, 1))));
});

test("un bon ne s'annule plus dès qu'un article est commencé", async () => {
  const a = await article("Gants", 9);
  const { ids: [d1, d2] } = await signer(DIMITRI, [voulu(a, 1), voulu(a, 2)]);
  const vus = [d1, d2].map((d) => lire("materielDemandes", d));
  await sortie("Dimitri", [ligne("l1", a, 1, { demande: d1 })]);
  comme(DIMITRI);
  await expect(annulerBon(db, DIMITRI, vus)).rejects.toThrow("Emilie a déjà commencé");
  expect(statut(d2)).toBe("envoyee");
});

test("article demandé avec la première version de l'application : il se traite comme les autres", async () => {
  const a = await article("Gants", 9);
  const vieux = { technicien: "Dimitri", article: a, nom: "Gants", unite: "unité", quantite: 1, jour: J, remarque: "", statut: "envoyee", sortie: "", motif: "", par: "u-d", creeLe: faux.docs.get("users/u-d") && { toMillis: () => 1 }, majPar: "u-d" };
  ["v1", "v2"].forEach((id) => faux.docs.set(`materielDemandes/${id}`, { ...vieux, majLe: vieux.creeLe }));
  await sortie("Dimitri", [ligne("l1", a, 1, { demande: "v1" })]);
  comme(DIMITRI);
  await annulerBon(db, DIMITRI, [lire("materielDemandes", "v2")]);
  expect([statut("v1"), statut("v2")]).toEqual(["prete", "annulee"]);
});

test("mail au bureau : noté une fois, par le technicien du bon ou par le bureau", async () => {
  const a = await article("Gants", 9);
  const { bon } = await signer(DIMITRI, [voulu(a, 1)]);
  comme(GEORGES);
  await refuse(noterMail(db, bon));
  comme(DIMITRI);
  await refuse(updateDoc(doc(db, "materielBons", bon), { mail: true, mailLe: "hier" }));
  await noterMail(db, bon);
  expect(lireUn("materielBons", bon)).toMatchObject({ mail: true, mailLe: expect.anything() });
  comme(EMILIE);
  await noterMail(db, bon);   // déjà parti : rien à faire
  await refuse(updateDoc(doc(db, "materielBons", bon), { mail: false }));
});

test("achat refusé, retiré, ou décidé par la direction elle-même", async () => {
  const a = await article("Meuleuse", 0, { categorie: EQUIPEMENT, seuil: 2 });
  const art = () => lire("materielArticles", a);
  const [d1, d2, d3] = [await demande(DIMITRI, a, 1), await demande(GEORGES, a, 1), await demande(GEORGES, a, 3)];
  comme(EMILIE);
  for (const d of [d1, d2]) await mettreAuxAchats(db, EMILIE, { article: art(), quantite: 1, demande: lire("materielDemandes", d) });
  await expect(mettreAuxAchats(db, EMILIE, { article: art(), quantite: 1, demande: lire("materielDemandes", d1) })).rejects.toThrow("vient de changer");
  const retire = achatDe(d2);
  await retirerAchat(db, EMILIE, retire);
  expect(lireUn("materielDemandes", d2)).toMatchObject({ statut: "envoyee", achat: "" });
  expect(lireUn("materielAchats", retire.id).statut).toBe("annule");
  comme(MANUEL);
  await refuserAchat(db, MANUEL, achatDe(d1), "On répare l'ancienne d'abord");
  expect(lireUn("materielDemandes", d1)).toMatchObject({ statut: "refusee", motif: "On répare l'ancienne d'abord", refuseeNom: "Manuel" });
  // Accepté puis finalement refusé, tant que rien n'est arrivé
  await mettreAuxAchats(db, MANUEL, { article: art(), quantite: 3, demande: lire("materielDemandes", d3) }, { admin: true });
  expect(achatDe(d3)).toMatchObject({ statut: "accepte", decideNom: "Manuel" });
  await refuserAchat(db, MANUEL, achatDe(d3), "Plus disponible");
  expect(statut(d3)).toBe("refusee");
  // Accepté par erreur : la direction le retire, l'article redevient à traiter
  const d4 = await demande(DIMITRI, a, 1);
  comme(MANUEL);
  await mettreAuxAchats(db, MANUEL, { article: art(), quantite: 1, demande: lire("materielDemandes", d4) }, { admin: true });
  await refuse(retirerAchat(db, comme(EMILIE), achatDe(d4)));
  await retirerAchat(db, comme(MANUEL), achatDe(d4));
  expect(lireUn("materielDemandes", d4)).toMatchObject({ statut: "envoyee", achat: "" });
  // Stock bas, sans demande derrière : un seul achat à la fois
  const h = await mettreAuxAchats(db, MANUEL, { article: art(), quantite: 2 }, { admin: true });
  comme(EMILIE);
  await expect(mettreAuxAchats(db, EMILIE, { article: art(), quantite: 2 })).rejects.toThrow("vient déjà de l'ajouter");
  await noterEntree(db, EMILIE, lire("materielAchats", h), 5);   // plus que prévu : c'est ce qui est là
  expect([stock(a), lireUn("materielAchats", h)]).toEqual([5, expect.objectContaining({ statut: "recu", recu: 5 })]);
  comme(MANUEL);
  await expect(refuserAchat(db, MANUEL, lire("materielAchats", h), "Trop tard")).rejects.toThrow("vient de changer");
});

test("achat arrivé en partie : le technicien est servi dès qu'il y a assez, le reste se clôture", async () => {
  const a = await article("Insecticide", 0, { unite: "litre" });
  const d = await demande(DIMITRI, a, 2);
  comme(MANUEL);
  await mettreAuxAchats(db, MANUEL, { article: lire("materielArticles", a), quantite: 5, demande: lire("materielDemandes", d) }, { admin: true });
  comme(EMILIE);
  await noterEntree(db, EMILIE, achatDe(d), 1.5);
  expect([stock(a), statut(d), achatDe(d).statut]).toEqual([1.5, "achat", "accepte"]);
  const vu = achatDe(d);
  await noterEntree(db, EMILIE, vu, 1);
  await noterEntree(db, EMILIE, vu, 1);   // deuxième appui : reconnu
  expect([stock(a), statut(d), achatDe(d)]).toEqual([2.5, "envoyee", expect.objectContaining({ statut: "accepte", recu: 2.5 })]);
  comme(MANUEL);
  await expect(noterEntree(db, MANUEL, vu, 1)).rejects.toThrow("vient de changer");
  comme(EMILIE);
  await noterEntree(db, EMILIE, achatDe(d), 0, true);
  expect([stock(a), achatDe(d).statut]).toEqual([2.5, "recu"]);

  // Rien de plus n'arrivera, et il n'y a pas assez : l'article revient quand même au bureau
  const d2 = await demande(DIMITRI, a, 9);
  comme(MANUEL);
  await mettreAuxAchats(db, MANUEL, { article: lire("materielArticles", a), quantite: 9, demande: lire("materielDemandes", d2) }, { admin: true });
  await noterEntree(db, MANUEL, achatDe(d2), 4, true);
  expect([statut(d2), achatDe(d2).statut, stock(a)]).toEqual(["envoyee", "recu", 6.5]);
});

test("écrit à la main sans unité, acheté en litres : rien n'est annoncé comme servi avant la fin de l'achat", async () => {
  const { ids: [d] } = await signer(DIMITRI, [{ article: "", nom: "Javel", unite: "unité", quantite: 2 }]);
  const a = await article("Javel", 0, { unite: "litre" });
  await mettreAuxAchats(db, MANUEL, { article: lire("materielArticles", a), quantite: 10, demande: lire("materielDemandes", d) }, { admin: true });
  comme(EMILIE);
  await noterEntree(db, EMILIE, achatDe(d), 5);
  expect(statut(d)).toBe("achat");
  await noterEntree(db, EMILIE, achatDe(d), 5);
  expect(statut(d)).toBe("envoyee");
  const s = await sortie("Dimitri", [ligne("l1", a, 1.5, { demande: d })]);
  comme(DIMITRI);
  await confirmerSortie(db, DIMITRI, lire("materielSorties", s), { l1: 1.5 }, "", SIGNATURE);
  expect(lireUn("materielDemandes", d)).toMatchObject({ statut: "remise", quantite: 2, unite: "unité", quantiteRemise: 1.5, uniteRemise: "litre" });
});

test("le bureau ne décide pas : ni achat accepté, ni refus, ni seuil, ni stock sans achat accepté", async () => {
  const a = await article("Gants", 0);
  const d = await demande(DIMITRI, a, 1);
  comme(EMILIE);
  await refuse(refuserDemande(db, EMILIE, lire("materielDemandes", d), "Non merci"));
  await refuse(modifierArticle(db, lire("materielArticles", a), { seuil: 4 }));
  await refuse(creerArticle(db, EMILIE, { nom: "X", categorie: CONSOMMABLE, unite: "unité", seuil: 2 }));
  await modifierArticle(db, lire("materielArticles", a), { nom: "Gants nitrile" });
  await refuse(mettreAuxAchats(db, EMILIE, { article: lire("materielArticles", a), quantite: 1 }, { admin: true }));
  const h = await mettreAuxAchats(db, EMILIE, { article: lire("materielArticles", a), quantite: 1 });
  await expect(noterEntree(db, EMILIE, lire("materielAchats", h), 1)).rejects.toThrow("vient de changer");
  const achat = (champs) => updateDoc(doc(db, "materielAchats", h), { ...suivant("materielAchats", h, EMILIE), ...champs });
  await refuse(achat({ statut: "accepte", decideLe: maintenant, decidePar: "u-m", decideNom: "Manuel" }));
  await refuse(achat({ statut: "recu", recuLe: maintenant, recu: 1 }));
  await refuse(achat({ quantite: 50 }));
  comme(MANUEL);
  await accepterAchat(db, MANUEL, lire("materielAchats", h));
  comme(EMILIE);
  await refuse(achat({ statut: "recu", recuLe: maintenant, recu: 1 }));   // sans ligne du journal
  await refuse(achat({ statut: "recu", recuLe: maintenant }));            // rien n'est arrivé
  await refuse(achat({ statut: "annule" }));
  comme(MANUEL);
  await modifierArticle(db, lire("materielArticles", a), { seuil: 4 });
  await refuserDemande(db, MANUEL, lire("materielDemandes", d), "On finit la boîte d'abord");
  expect(lireUn("materielDemandes", d)).toMatchObject({ statut: "refusee", refuseeNom: "Manuel" });
});

test("article écrit à la main : rattaché au stock par l'achat, le bon signé ne bouge pas", async () => {
  comme(DIMITRI);
  const { bon, ids: [d] } = await signer(DIMITRI, [{ article: "", nom: "Lampe frontale", unite: "unité", quantite: 1 }]);
  const a = await article("Lampe frontale LED", 0, { categorie: EQUIPEMENT });
  comme(EMILIE);
  await mettreAuxAchats(db, EMILIE, { article: lire("materielArticles", a), quantite: 1, demande: lire("materielDemandes", d) });
  expect(lireUn("materielDemandes", d)).toMatchObject({ article: a, nom: "Lampe frontale" });
  expect(lireUn("materielBons", bon).lignes[0]).toMatchObject({ article: "", nom: "Lampe frontale" });
});

test("remise sans signature : refusée au technicien, possible pour le bureau à sa place", async () => {
  const a = await article("Gants", 9);
  const { bon, ids: [d] } = await signer(DIMITRI, [voulu(a, 2)]);
  const s = await sortie("Dimitri", [ligne("l1", a, 2, { demande: d, bon })]);
  comme(DIMITRI);
  await refuse(confirmerSortie(db, DIMITRI, lire("materielSorties", s), { l1: 2 }));
  expect(lireUn("materielSorties", s).statut).toBe("preparee");
  // À sa place, le bureau ne peut pas joindre de signature : le bon ferait croire que le technicien a signé
  comme(EMILIE);
  await refuse(confirmerSortie(db, EMILIE, lire("materielSorties", s), { l1: 2 }, "", SIGNATURE));
  await confirmerSortie(db, EMILIE, lire("materielSorties", s), { l1: 2 });
  expect([stock(a), lireUn("materielSignatures", s)]).toEqual([7, undefined]);
  comme(DIMITRI);
  expect((await lireBon(db, bon)).remises).toMatchObject([{ signature: "", confirmeNom: "Emilie" }]);
  // Une signature ne s'ajoute pas après coup
  await refuse(setDoc(doc(db, "materielSignatures", s), { objet: "sortie", image: SIGNATURE, par: "u-d", creeLe: maintenant }));
});

test("il manque quelque chose : la ligne absente ne sort pas du stock et la demande revient au bureau", async () => {
  const [a, b, c] = [await article("Masques", 10), await article("Raticide", 6, { unite: "kg" }), await article("Harnais", 0, { categorie: EQUIPEMENT })];
  const [da, dbb] = [await demande(GEORGES, a, 4), await demande(GEORGES, b, 1.5)];
  comme(EMILIE);
  const s = await enregistrerSortie(db, EMILIE, null, { technicien: "Georges", jour: J, lignes: [ligne("l1", a, 4, { demande: da }), ligne("l2", b, 1.5, { demande: dbb }), ligne("l3", c, 1)] });
  comme(GEORGES);
  await confirmerSortie(db, GEORGES, lire("materielSorties", s), { l1: 3, l2: 0, l3: 0 }, "Pas de raticide", SIGNATURE);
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
  const panne = await confirmerSortie(db, DIMITRI, lire("materielSorties", s), { l1: 2, l2: 3 }, "", SIGNATURE).catch((e) => e);
  expect(messageErreur(panne)).toMatch(/Pas de réseau/);
  faux.coupure = null;
  expect([stock(a), stock(b)]).toEqual([8, 10]);
  comme(EMILIE);   // la fiche entamée ne se change plus
  await expect(annulerSortie(db, EMILIE, lire("materielSorties", s))).rejects.toThrow("vient de changer");
  comme(DIMITRI);
  await confirmerSortie(db, DIMITRI, lire("materielSorties", s), { l1: 2, l2: 3 }, "", SIGNATURE);
  expect([stock(a), stock(b)]).toEqual([8, 7]);
  expect(lireUn("materielSorties", s).statut).toBe("remise");
  await confirmerSortie(db, DIMITRI, lire("materielSorties", s), { l1: 2, l2: 3 }, "", SIGNATURE);
  expect([stock(a), stock(b)]).toEqual([8, 7]);
});

test("premier appui passé sans réponse, puis quantité changée : dit, au lieu d'être ignoré", async () => {
  const [a, b] = [await article("Gants", 10), await article("Masques", 10)];
  const s = await sortie("Dimitri", [ligne("l1", a, 5), ligne("l2", b, 2)]);
  const vue = lire("materielSorties", s);
  comme(DIMITRI);
  enPanneApres(1);
  await expect(confirmerSortie(db, DIMITRI, vue, { l1: 5, l2: 2 }, "", SIGNATURE)).rejects.toMatchObject({ code: "unavailable" });
  faux.coupure = null;
  await expect(confirmerSortie(db, DIMITRI, vue, { l1: 3, l2: 2 }, "", SIGNATURE)).rejects.toThrow("Gants : 5 déjà notés. Si c'est faux, dis-le au bureau.");
  await confirmerSortie(db, DIMITRI, lire("materielSorties", s), { l2: 2 }, "", SIGNATURE);
  expect([stock(a), stock(b), lireUn("materielSorties", s).statut]).toEqual([5, 8, "remise"]);
});

test("« pas reçu » coupé en route, puis reçu quand même : jamais compté sans prévenir, l'article se prépare de nouveau", async () => {
  const a = await article("Gants", 40);
  const { ids } = await signer(DIMITRI, Array.from({ length: 7 }, () => voulu(a, 1)));
  const lignes = ids.map((d, i) => ligne(`l${i + 1}`, a, 1, { demande: d }));
  const s = await sortie("Dimitri", lignes.slice(0, 5));
  await enregistrerSortie(db, EMILIE, lire("materielSorties", s), { technicien: "Dimitri", jour: J, lignes });
  const recus = (plus) => ({ ...Object.fromEntries(lignes.map((l) => [l.id, 1])), ...plus });
  comme(DIMITRI);
  enPanneApres(7);   // les 6 lignes reçues et le premier lot d'articles passent
  await expect(confirmerSortie(db, DIMITRI, lire("materielSorties", s), recus({ l1: 0 }), "", SIGNATURE)).rejects.toMatchObject({ code: "unavailable" });
  faux.coupure = null;
  expect(statut(ids[0])).toBe("envoyee");
  for (const qui of [DIMITRI, EMILIE]) { comme(qui); await expect(confirmerSortie(db, qui, lire("materielSorties", s), { l1: 1 }, "", qui === DIMITRI ? SIGNATURE : "")).rejects.toThrow(qui === DIMITRI ? "Mets 0 pour cet article" : "Réponds « Non, il ne l'a pas eu »"); }
  comme(DIMITRI);
  await confirmerSortie(db, DIMITRI, lire("materielSorties", s), { l1: 0 }, "", SIGNATURE);
  expect([stock(a), lireUn("materielSorties", s).statut, ids.map(statut)]).toEqual([34, "remise", ["envoyee", ...Array(6).fill("remise")]]);
});

test("fiche annulée pendant que le téléphone la montre encore : c'est dit, et rien ne sort", async () => {
  const a = await article("Gants", 10);
  const s = await sortie("Georges", [ligne("l1", a, 2)]);
  const vue = lire("materielSorties", s);
  await annulerSortie(db, EMILIE, vue);
  comme(GEORGES);
  await expect(confirmerSortie(db, GEORGES, vue, { l1: 2 }, "", SIGNATURE)).rejects.toThrow("vient d'être annulée");
  expect(stock(a)).toBe(10);
});

test("entrée passée sans réponse, puis case « n'arrivera pas » changée : dit, au lieu d'être ignoré", async () => {
  const a = await article("Insecticide", 0, { unite: "litre" });
  for (const premier of [false, true]) {
    comme(MANUEL);
    const vu = lire("materielAchats", await mettreAuxAchats(db, MANUEL, { article: lire("materielArticles", a), quantite: 5 }, { admin: true }));
    faux.perdre = 1;
    await expect(noterEntree(db, MANUEL, vu, 3, premier)).rejects.toMatchObject({ code: "unavailable" });
    await noterEntree(db, MANUEL, vu, 3, premier);   // même saisie : reconnue
    await expect(noterEntree(db, MANUEL, vu, 3, !premier)).rejects.toThrow("Ferme cette fenêtre");
    if (!premier) await noterEntree(db, MANUEL, lire("materielAchats", vu.id), 0, true);
  }
  expect(stock(a)).toBe(6);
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

test("rien reçu du tout : la fiche se ferme, le message reste, la demande revient au bureau", async () => {
  const a = await article("Harnais", 1, { categorie: EQUIPEMENT });
  const d = await demande(GEORGES, a, 1);
  const s = await sortie("Georges", [ligne("l1", a, 1, { demande: d })]);
  comme(GEORGES);
  await confirmerSortie(db, GEORGES, lire("materielSorties", s), { l1: 0 }, "Pas de harnais au dépôt", SIGNATURE);
  expect(stock(a)).toBe(1);
  expect(lireUn("materielSorties", s)).toMatchObject({ statut: "rendue", remis: {}, manque: "Pas de harnais au dépôt" });
  expect(lireUn("materielDemandes", d)).toMatchObject({ statut: "envoyee", sortie: "" });
});

test("deux techniciens confirment le même article en même temps : le second passe quand même", async () => {
  const a = await article("Gants", 10);
  const s = await sortie("Georges", [ligne("l1", a, 3)]);
  comme(GEORGES);
  let k = 0;
  faux.coupure = () => { k += 1; if (k === 1) faux.docs.set(`materielArticles/${a}`, { ...lireUn("materielArticles", a), enStock: 8, dernierMouvement: "autre" }); };
  await confirmerSortie(db, GEORGES, lire("materielSorties", s), { l1: 3 }, "", SIGNATURE);
  faux.coupure = null;
  expect(stock(a)).toBe(5);
});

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
  for (const faussaire of [{ nom: "Gants" }, { unite: "boîte" }, { technicien: "Georges" }, { parNom: "Emilie" }, { perdu: 5 }, { achat: "h" }, { motif: "Pris par Georges" }]) {
    await refuse(essai(DIMITRI, faussaire));
  }
  await essai(DIMITRI, {});
  const fin = (nom) => updateDoc(doc(db, "materielSorties", s), { ...suivant("materielSorties", s, DIMITRI), statut: "remise", confirmeLe: maintenant, confirmePar: "u-d", confirmeNom: nom, manque: "" });
  await refuse(fin("Emilie"));
  await refuse(fin("Dimitri"));   // sans signature
  const signer2 = writeBatch(db);
  signer2.set(doc(db, "materielSignatures", s), { objet: "sortie", image: SIGNATURE, par: "u-d", creeLe: maintenant });
  signer2.update(doc(db, "materielSorties", s), { ...suivant("materielSorties", s, DIMITRI), statut: "remise", confirmeLe: maintenant, confirmePar: "u-d", confirmeNom: "Dimitri", manque: "" });
  await signer2.commit();
  // Un équipement pas rendu ne se solde pas par un retour vide
  comme(EMILIE);
  await refuse(noterRetours(db, EMILIE, lire("materielSorties", s), { l1: { rendu: 0 } }));
  await refuse(creerArticle(db, { uid: "u-e", nom: "Manuel" }, { nom: "X", categorie: CONSOMMABLE, unite: "unité", seuil: 0 }));
});

test("fiche confirmée par le bureau, ou changée, pendant que le téléphone montre l'ancienne", async () => {
  const [a, b, c] = [await article("Gants", 10), await article("Masques", 10), await article("Raticide", 10)];
  const s = await sortie("Dimitri", [ligne("l1", a, 4), ligne("l2", b, 3)]);
  const vue = lire("materielSorties", s);
  await confirmerSortie(db, EMILIE, vue, { l1: 4, l2: 3 });
  comme(DIMITRI);
  await expect(confirmerSortie(db, DIMITRI, vue, { l1: 3, l2: 0 }, "Pas de masques", SIGNATURE)).rejects.toThrow("par quelqu'un d'autre");
  expect([stock(a), stock(b)]).toEqual([6, 7]);

  const d = await demande(DIMITRI, c, 2);
  const s2 = await sortie("Dimitri", [ligne("l1", a, 1), ligne("l2", b, 1)]);
  const vue2 = lire("materielSorties", s2);
  await enregistrerSortie(db, EMILIE, vue2, { technicien: "Dimitri", jour: J, lignes: [ligne("l1", a, 1), ligne("l2", c, 2, { demande: d })] });
  comme(DIMITRI);
  await expect(confirmerSortie(db, DIMITRI, vue2, { l1: 1, l2: 0 }, "", SIGNATURE)).rejects.toThrow("vient de changer");
  expect([stock(a), lireUn("materielSorties", s2).statut, lireUn("materielDemandes", d).statut]).toEqual([6, "preparee", "prete"]);
  await confirmerSortie(db, DIMITRI, lire("materielSorties", s2), { l1: 1, l2: 2 }, "", SIGNATURE);
  expect(lireUn("materielDemandes", d).statut).toBe("remise");
});

test("retours coupés par le réseau : le deuxième appui ne compte rien deux fois, ni celui d'un autre", async () => {
  const [r, b] = [await article("Rallonge", 4, { categorie: EQUIPEMENT }), await article("Masques", 5)];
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
  const vu = lire("materielSorties", s);
  comme(MANUEL);
  await noterRetours(db, MANUEL, vu, { l1: { rendu: 1 } });
  comme(EMILIE);
  await expect(noterRetours(db, EMILIE, vu, { l1: { rendu: 1 } })).rejects.toThrow("Ferme cette fenêtre");
  expect(stock(r)).toBe(3);
});

test("beaucoup d'articles demandés sur une fiche : les limites de Firestore sont respectées", async () => {
  const a = await article("Gants", 40);
  const demandes = [];
  for (let i = 0; i < 12; i += 1) demandes.push(await demande(DIMITRI, a, 1));
  const etats = () => [...new Set(demandes.map(statut))];
  const lignes = demandes.map((d, i) => ligne(`l${i + 1}`, a, 1, { demande: d }));
  comme(EMILIE);
  await expect(enregistrerSortie(db, EMILIE, null, { technicien: "Dimitri", jour: J, lignes })).rejects.toThrow("en plusieurs fois");
  const preparer = async () => {
    const s = await enregistrerSortie(db, EMILIE, null, { technicien: "Dimitri", jour: J, lignes: lignes.slice(0, 5) });
    for (const n of [10, 12]) await enregistrerSortie(db, EMILIE, lire("materielSorties", s), { technicien: "Dimitri", jour: J, lignes: lignes.slice(0, n) });
    return s;
  };
  // Annulation coupée après un lot : la fiche ne garde que ce qui est encore préparé, et se reprend
  const s1 = await preparer();
  enPanneApres(1);
  await expect(annulerSortie(db, EMILIE, lire("materielSorties", s1))).rejects.toMatchObject({ code: "unavailable" });
  faux.coupure = null;
  expect(lireUn("materielSorties", s1).lignes.map((l) => l.demande)).toEqual(demandes.filter((d) => statut(d) === "prete"));
  expect(demandes.filter((d) => statut(d) === "prete")).toHaveLength(7);
  await annulerSortie(db, EMILIE, lire("materielSorties", s1));
  expect([lireUn("materielSorties", s1).statut, etats()]).toEqual(["annulee", ["envoyee"]]);
  // Rien reçu du tout
  const vide = await preparer();
  comme(DIMITRI);
  await confirmerSortie(db, DIMITRI, lire("materielSorties", vide), Object.fromEntries(lignes.map((l) => [l.id, 0])), "Dépôt fermé");
  expect([lireUn("materielSorties", vide).statut, etats()]).toEqual(["rendue", ["envoyee"]]);
  comme(EMILIE);
  const s2 = await preparer();
  comme(DIMITRI);
  const recus = Object.fromEntries(lignes.map((l) => [l.id, 1]));
  enPanneApres(13);   // 12 lignes et le premier lot de demandes passent, pas la fin
  await expect(confirmerSortie(db, DIMITRI, lire("materielSorties", s2), recus, "", SIGNATURE)).rejects.toMatchObject({ code: "unavailable" });
  faux.coupure = null;
  expect([lireUn("materielSorties", s2).statut, lireUn("materielSignatures", s2)]).toEqual(["preparee", undefined]);
  await confirmerSortie(db, DIMITRI, lire("materielSorties", s2), recus, "", SIGNATURE);
  expect([lireUn("materielSorties", s2).statut, stock(a), etats()]).toEqual(["remise", 28, ["remise"]]);
});

test("un article demandé ne se ferme pas sans remise, et les dates de suivi sont celles du serveur", async () => {
  const a = await article("Gants", 5);
  const d = await demande(DIMITRI, a, 2);
  const changer = (qui, champs) => { comme(qui); return updateDoc(doc(db, "materielDemandes", d), { majLe: maintenant, majPar: qui.uid, ...champs }); };
  await refuse(changer(EMILIE, { statut: "remise", remiseLe: maintenant, quantiteRemise: 2 }));
  await refuse(changer(EMILIE, { statut: "achat", achat: "plus-tard" }));
  await refuse(changer(EMILIE, { statut: "prete" }));
  await refuse(changer(EMILIE, { statut: "annulee" }));
  await refuse(changer(EMILIE, { statut: "prete", sortie: "inconnue" }));
  await refuse(changer(EMILIE, { statut: "prete", sortie: await sortie("Georges", [ligne("l1", a, 2)]) }));
  const s = await sortie("Dimitri", [ligne("l1", a, 2, { demande: d })]);
  await refuse(changer(EMILIE, { statut: "remise", remiseLe: "hier", quantiteRemise: 2 }));
  await refuse(changer(DIMITRI, { statut: "achat", sortie: "" }));
  await refuse(changer(DIMITRI, { statut: "annulee" }));
  await refuse(changer(DIMITRI, { statut: "remise", remiseLe: maintenant, quantiteRemise: 2, sortie: "autre" }));
  // « Reçu » sans fiche remise ni stock sorti, ou article quitté pendant que la fiche attend
  const recu = { statut: "remise", remiseLe: maintenant, quantiteRemise: 2, uniteRemise: "unité", rangSortie: 0 };
  for (const qui of [DIMITRI, EMILIE]) await refuse(changer(qui, recu));
  await refuse(changer(DIMITRI, { statut: "envoyee", sortie: "" }));
  expect(lireUn("materielDemandes", d)).toMatchObject({ statut: "prete", sortie: s });
});

test("l'unité d'un article change pendant un achat : l'entrée est refusée, avec l'explication", async () => {
  const a = await article("Gants", 0, { unite: "boîte" });
  comme(MANUEL);
  const h = await mettreAuxAchats(db, MANUEL, { article: lire("materielArticles", a), quantite: 6 }, { admin: true });
  await modifierArticle(db, lire("materielArticles", a), { unite: "unité" });
  await expect(noterEntree(db, MANUEL, lire("materielAchats", h), 6)).rejects.toThrow("se compte maintenant en « unité »");
  expect(stock(a)).toBe(0);
});

test("lecture : une ligne illisible ne bloque pas l'écran, une liste vide du cache n'est pas annoncée", async () => {
  comme(EMILIE);
  faux.docs.set("materielBons/BC-2027-001", { mail: false, lignes: [null, "x", { demande: "d", nom: "Gants" }] });
  const vu = [];
  suivreBonsSansMail(db)((l) => vu.push(l), () => {});
  await Promise.resolve();
  expect(vu[0][0].lignes).toEqual([{ demande: "d", nom: "Gants" }]);
  await expect(lireBon(db, "BC-2027-009")).rejects.toThrow(Refus);
  faux.horsLigne = true;
  const listes = [];
  suivreArticles(db)((l) => listes.push(l), () => {});
  await Promise.resolve();
  expect(listes).toEqual([]);
});

test("réponse perdue et réseau coupé : le deuxième appui ne crée ni deuxième bon ni deuxième achat", async () => {
  const a = await article("Gants", 0);
  comme(DIMITRI);
  const essai = {};
  const envoyer = (plus) => envoyerBon(db, DIMITRI, contenuBon(DIMITRI, [voulu(a, 2), { article: "", nom: "Lampe", unite: "unité", quantite: 1 }], plus), { annee: 2027, essai });
  faux.perdre = 1;
  await expect(envoyer()).rejects.toMatchObject({ code: "unavailable" });
  expect(await envoyer()).toBe("BC-2027-001");
  // Contenu changé alors que le premier était passé : prévenu, pas de deuxième bon en silence
  await expect(envoyer({ remarque: "Pour le toit" })).rejects.toThrow("Ton premier envoi était passé : c'est BC-2027-001");
  expect(lireTout("materielBons")).toHaveLength(1);
  await annulerBon(db, DIMITRI, lireTout("materielDemandes"));
  faux.rejouer = 1;
  expect(await envoyer({ remarque: "Pour le toit" })).toBe("BC-2027-002");
  expect([lireTout("materielBons"), lireTout("materielDemandes"), lireTout("materielSignatures")].map((l) => l.length)).toEqual([2, 4, 2]);
  comme(EMILIE);
  const e = {};
  const d = lireUn("materielBons", "BC-2027-002").lignes[0].demande;
  const acheter = () => mettreAuxAchats(db, EMILIE, { article: lire("materielArticles", a), quantite: 2, demande: lire("materielDemandes", d) }, { essai: e });
  faux.perdre = 1;
  await expect(acheter()).rejects.toMatchObject({ code: "unavailable" });
  await acheter();
  expect(lireTout("materielAchats")).toHaveLength(1);
  // Même chose pour une fiche de sortie et un article
  const [e2, e3] = [{}, {}];
  const essais = [
    () => enregistrerSortie(db, EMILIE, null, { technicien: "Georges", jour: J, lignes: [ligne("l1", a, 1)] }, { essai: e2 }),
    () => creerArticle(db, EMILIE, { nom: "Bâche", categorie: CONSOMMABLE, unite: "unité", seuil: 0 }, { essai: e3 }),
  ];
  for (const f of essais) {
    faux.perdre = 1;
    await expect(f()).rejects.toMatchObject({ code: "unavailable" });
    await f();
  }
  expect([lireTout("materielSorties").length, lireTout("materielArticles").filter((x) => x.nom === "Bâche").length]).toEqual([1, 1]);
});

test("réponse perdue puis rejouée : aucune action réussie n'est annoncée comme un échec", async () => {
  const a = await article("Gants", 9);
  const rejouer = async (qui, action) => { comme(qui); faux.rejouer = 1; await action(); expect(faux.rejouer).toBe(0); };
  const d2 = await demande(DIMITRI, a, 1);
  await rejouer(MANUEL, () => refuserDemande(db, MANUEL, lire("materielDemandes", d2), "Plus tard"));
  await rejouer(MANUEL, () => corrigerStock(db, MANUEL, lire("materielArticles", a), { delta: 1, motif: "Inventaire" }));
  expect(stock(a)).toBe(10);
  const d3 = await demande(DIMITRI, a, 1);
  const acheter = () => mettreAuxAchats(db, EMILIE, { article: lire("materielArticles", a), quantite: 3, demande: lire("materielDemandes", d3) });
  await rejouer(EMILIE, acheter);
  await rejouer(EMILIE, () => retirerAchat(db, EMILIE, achatDe(d3)));
  await rejouer(EMILIE, acheter);
  await rejouer(MANUEL, () => accepterAchat(db, MANUEL, achatDe(d3)));
  await rejouer(EMILIE, () => noterEntree(db, EMILIE, achatDe(d3), 3));
  expect([stock(a), statut(d3)]).toEqual([13, "envoyee"]);
  const s = await sortie("Dimitri", [ligne("l1", a, 1, { demande: d3 })]);
  await rejouer(EMILIE, () => enregistrerSortie(db, EMILIE, lire("materielSorties", s), { technicien: "Dimitri", jour: J, lignes: [ligne("l1", a, 2, { demande: d3 })] }));
  await rejouer(EMILIE, () => annulerSortie(db, EMILIE, lire("materielSorties", s)));
  expect([lireUn("materielSorties", s).statut, statut(d3)]).toEqual(["annulee", "envoyee"]);
  const d4 = await demande(DIMITRI, a, 1);
  await rejouer(EMILIE, () => mettreAuxAchats(db, EMILIE, { article: lire("materielArticles", a), quantite: 1, demande: lire("materielDemandes", d4) }));
  await rejouer(MANUEL, () => refuserAchat(db, MANUEL, achatDe(d4), "Pas maintenant"));
  expect(statut(d4)).toBe("refusee");
});

test("deux écrans ouverts : le second est prévenu, et un article n'entre pas deux fois dans une fiche", async () => {
  const a = await article("Gants", 20);
  comme(EMILIE);
  const vieux = lire("materielArticles", a);
  await corrigerStock(db, EMILIE, vieux, { delta: 1, motif: "Inventaire" });
  await expect(corrigerStock(db, EMILIE, vieux, { delta: 1, motif: "Inventaire" })).rejects.toThrow("vient de bouger");
  const d = await demande(DIMITRI, a, 5);
  const s = await sortie("Dimitri", [ligne("l1", a, 5, { demande: d })]);
  await expect(enregistrerSortie(db, EMILIE, lire("materielSorties", s), {
    technicien: "Dimitri", jour: J, lignes: [ligne("l1", a, 5, { demande: d }), ligne("l2", a, 5, { demande: d })],
  })).rejects.toThrow("y est déjà");
  const h = await mettreAuxAchats(db, EMILIE, { article: lire("materielArticles", a), quantite: 3 });
  const vu = lire("materielAchats", h);
  comme(MANUEL);
  await accepterAchat(db, MANUEL, vu);
  comme(EMILIE);
  await expect(retirerAchat(db, EMILIE, vu)).rejects.toThrow("vient de changer");
});

test("les règles restent loin de la limite de calcul de Firestore", async () => {
  // Plus grosses écritures de l'application : la fin de l'entrée, de la remise et du retour
  const a = await article("Gants", 5);
  const { bon, ids } = await signer(DIMITRI, Array.from({ length: BON_LIGNES_MAX }, () => voulu(a, 1)));
  comme(MANUEL);
  await mettreAuxAchats(db, MANUEL, { article: lire("materielArticles", a), quantite: 1, demande: lire("materielDemandes", ids[0]) }, { admin: true });
  comme(EMILIE);
  await noterEntree(db, EMILIE, achatDe(ids[0]), 1);
  const s = await sortie("Dimitri", [ligne("l1", a, 1, { demande: ids[0], bon })]);
  comme(DIMITRI);
  await confirmerSortie(db, DIMITRI, lire("materielSorties", s), { l1: 1 }, "", SIGNATURE);
  comme(EMILIE);
  await noterRetours(db, EMILIE, lire("materielSorties", s), { l1: { rendu: 1 } });
  expect(faux.expressions).toBeLessThan(900);
});
