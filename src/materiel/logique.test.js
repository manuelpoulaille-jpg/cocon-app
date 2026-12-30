import {
  CONSOMMABLE, EQUIPEMENT, LISTE_DEPART, aAcheter, accord, arrondi, bonIntact, chantierDuJour, chantiersDe, disponible, equipementsDehors, etatBon, etatDemande,
  etatStock, fmtQte, idLigne, libelleChantier, libelleMouvement, lireQuantite, manquantsDepart, numero, parBon, quantitesAchats,
  quantitesPreparees, recuDe, resteAchat, resteDehors, retoursEnRetard, sortieSoldee,
} from "./logique";

test("quantités tapées au clavier", () => {
  expect(lireQuantite("1,5", "kg")).toBe(1.5);
  expect(lireQuantite("1,5", "boîte")).toBeNull();
  expect([lireQuantite("0", "kg"), lireQuantite("0", "kg", { zero: true })]).toEqual([null, 0]);
  expect(["", "-2", "abc", "1e3", "20000"].map((t) => lireQuantite(t, "litre"))).toEqual([null, null, null, null, null]);
  expect([fmtQte(1, "boîte"), fmtQte(2, "boîte"), fmtQte(0.5, "kg"), fmtQte(1.5, "litre"), fmtQte(4, "unité")]).toEqual(["1 boîte", "2 boîtes", "0,5 kg", "1,5 litre", "4"]);
  expect(arrondi(6.3 - 0.1)).toBe(6.2);
});

test("bons de commande : numéro, articles dans l'ordre signé, état", () => {
  expect([numero(2027, 1), numero(2027, 14), numero(2027, 1000)]).toEqual(["BC-2027-001", "BC-2027-014", "BC-2027-1000"]);
  expect(idLigne([{ id: "l1" }, { id: "l4" }])).toBe("l5");
  const d = (id, bon, rang, statut, plus = {}) => ({ id, bon, rang, statut, technicien: "Dimitri", jour: "2027-01-14", ...plus });
  const [b1, b2] = parBon([d("x", "BC-2027-002", 1, "envoyee"), d("y", "BC-2027-001", 0, "prete"), d("z", "BC-2027-002", 0, "envoyee")]);
  expect([b1.id, b1.demandes.map((x) => x.id), b2.id]).toEqual(["BC-2027-002", ["z", "x"], "BC-2027-001"]);
  const etat = (...statuts) => etatBon(statuts.map((s) => ({ statut: s }))).label;
  expect(etat("envoyee", "envoyee")).toBe("Envoyé");
  expect(etat("prete", "envoyee")).toBe("En partie prêt");
  expect(etat("prete", "remise", "refusee")).toBe("Prêt au dépôt");
  expect(etat("remise", "achat")).toBe("Reçu en partie");
  expect(etat("envoyee", "achat")).toBe("À acheter");
  expect(etat("remise", "refusee", "annulee")).toBe("Reçu");
  expect(etat("refusee", "annulee")).toBe("Refusé");
  expect(etat("annulee")).toBe("Annulé");
  expect([bonIntact([{ statut: "envoyee" }]), bonIntact([{ statut: "envoyee", achat: "h" }]), bonIntact([{ statut: "envoyee" }, { statut: "prete" }]), bonIntact([])]).toEqual([true, false, false, false]);
  expect([etatDemande({ statut: "envoyee" }).label, etatDemande({ statut: "envoyee", achat: "h" }).label]).toEqual(["Envoyé", "Arrivé au dépôt"]);
});

test("stock : réservé, achats, sous le seuil", () => {
  const a = { id: "a", enStock: 6, seuil: 10, unite: "unité" };
  const sorties = [{ statut: "preparee", remis: { l1: 1 }, lignes: [{ id: "l1", article: "a", quantite: 1 }, { id: "l2", article: "a", quantite: 2 }] }, { statut: "annulee", lignes: [{ id: "l1", article: "a", quantite: 9 }] }];
  expect(disponible(a, quantitesPreparees(sorties))).toBe(4);
  const etat = (achats, art = a) => etatStock(art, quantitesAchats(achats))?.label;
  const achat = (statut, recu = 0) => ({ article: "a", quantite: 10, recu, statut });
  expect(etat([])).toBe("À acheter");
  expect(etat([achat("a-decider")])).toBe("Achat à décider");
  expect(etat([achat("a-decider"), achat("accepte", 4)])).toBe("Achat accepté");
  expect(quantitesAchats([achat("accepte", 4), achat("accepte")]).accepte.get("a")).toBe(16);
  expect([resteAchat(achat("accepte", 4)), resteAchat(achat("recu", 12))]).toEqual([6, 0]);
  expect(etat([achat("refuse")])).toBe("À acheter");
  expect(etat([], { ...a, enStock: 12 })).toBe("OK");
  expect(etat([], { ...a, seuil: 0 })).toBeUndefined();
  expect(etat([], { ...a, seuil: 0, enStock: -1 })).toBe("Stock à vérifier");
  expect(aAcheter([a, { ...a, id: "b", actif: false }], quantitesAchats([]))).toHaveLength(1);
  // Acheté pour un technicien : il repart avec, le stock reste bas
  const pourLui = quantitesAchats([{ ...achat("accepte"), demande: "d" }]);
  expect([etatStock(a, pourLui).label, aAcheter([a], pourLui).length, pourLui.arrivage.get("a")]).toEqual(["À acheter", 1, 10]);
  // Stock négatif : à vérifier, et à acheter quand même
  expect(aAcheter([{ ...a, enStock: -1 }], quantitesAchats([]))).toHaveLength(1);
});

test("retours : consommé, pas rendu, ligne jamais reçue", () => {
  const s = { statut: "remise", jour: "2027-01-11", technicien: "Georges", remis: { l1: 2, l2: 1 }, retours: {},
    lignes: [{ id: "l1", categorie: CONSOMMABLE, quantite: 2 }, { id: "l2", categorie: EQUIPEMENT, nom: "Visseuse", quantite: 1 }, { id: "l3", categorie: EQUIPEMENT, quantite: 1 }] };
  expect(sortieSoldee(s)).toBe(false);
  expect(retoursEnRetard([s], "2027-01-11")).toHaveLength(0);
  expect(equipementsDehors([s], "2027-01-12").map((x) => x.ligne.nom)).toEqual(["Visseuse"]);
  const note = { ...s, retours: { l1: { rendu: 0.5, abime: 0, perdu: 0, n: 1 }, l2: { rendu: 0, abime: 1, perdu: 0, n: 1 } } };
  expect(sortieSoldee(note)).toBe(true);
  expect(resteDehors(note, s.lignes[0])).toBe(1.5);
});

test("chantiers du jour, sans nom de client", () => {
  const bons = [
    { datePrevue: "2027-01-12", heurePrevue: "10:00", techNom: "Dimitri", type: "Retouche", adresseIntervention: "1 rue X, 97200 Fort-de-France", clientNom: "SECRET" },
    { datePrevue: "2027-01-11", dateFinPrevue: "2027-01-13", heurePrevue: "08:00", techNom: "Equipe", type: "Toiture", adresseIntervention: "97231 Le Robert" },
    { datePrevue: "2027-01-12", heurePrevue: "09:00", techNom: "Georges", type: "Autre" },
  ];
  expect(chantiersDe(bons, "Dimitri", "2027-01-12").map(libelleChantier)).toEqual(["Toiture, Le Robert, 8h00", "Retouche, Fort-de-France, 10h00"]);
  expect(chantiersDe(bons, "Dimitri", "2027-01-12").map(chantierDuJour)).toEqual(["8h00 Le Robert, toiture", "10h00 Fort-de-France, retouche"]);
});

test("liste de départ : complétée sans doublon, quels que soient les accents et les majuscules", () => {
  expect(manquantsDepart([])).toHaveLength(LISTE_DEPART.length);
  expect(manquantsDepart([{ nom: "metre " }, { nom: "Harnais" }])).toHaveLength(LISTE_DEPART.length - 1);
});

test("accords", () => {
  expect([accord("abîmé", 1, "unité"), accord("abîmé", 2, "unité"), accord("perdu", 1, "boîte"), accord("sorti", 3, "paire"), accord("rendu", 1.5, "kg")])
    .toEqual(["abîmé", "abîmés", "perdue", "sorties", "rendu"]);
  expect(libelleMouvement({ type: "retour", delta: 0, deltaAbime: 2, perdu: 2, unite: "unité" })).toBe("2 abîmés, 2 perdus");
});

test("journal lisible", () => {
  expect(libelleMouvement({ type: "sortie", delta: -2, deltaAbime: 0, unite: "kg" })).toBe("2 kg");
  expect(libelleMouvement({ type: "correction", delta: -1, deltaAbime: 0, unite: "boîte" })).toBe("1 boîte en moins");
  expect(libelleMouvement({ type: "retour", delta: 0, deltaAbime: 1, perdu: 0, unite: "unité" })).toBe("1 abîmé");
  expect(libelleMouvement({ type: "retour", delta: 0, deltaAbime: 0, perdu: 0, unite: "unité" })).toMatch(/consommé/);
});

test("reçu : en partie, ou compté dans une autre unité que celle du bon", () => {
  expect(recuDe({ quantite: 5, unite: "unité", quantiteRemise: 2, uniteRemise: "unité" })).toEqual({ q: 2, unite: "unité", manque: 3 });
  expect(recuDe({ quantite: 2, unite: "unité", quantiteRemise: 1.5, uniteRemise: "litre" })).toEqual({ q: 1.5, unite: "litre", manque: 0 });
});
