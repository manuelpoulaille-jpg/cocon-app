import {
  CONSOMMABLE, EQUIPEMENT, LISTE_DEPART, aCommander, accord, arrondi, articleDemande, chantierDuJour, chantiersDe, demandeArrivee, derniereLigne, disponible, equipementsDehors, erreurCommande,
  etatStock, fmtPrix, fmtQte, idLigne, libelleChantier, libelleMouvement, lirePrix, lireQuantite, manquantsDepart, numeroSuivant, quantitesCommandees,
  quantitesPreparees, resteDehors, retoursEnRetard, sortieSoldee, totalCommande, totalLigne,
} from "./logique";

test("quantités et prix tapés au clavier", () => {
  expect(lireQuantite("1,5", "kg")).toBe(1.5);
  expect(lireQuantite("1,5", "boîte")).toBeNull();
  expect([lireQuantite("0", "kg"), lireQuantite("0", "kg", { zero: true })]).toEqual([null, 0]);
  expect(["", "-2", "abc", "1e3", "20000"].map((t) => lireQuantite(t, "litre"))).toEqual([null, null, null, null, null]);
  expect([lirePrix("1 234,50"), lirePrix("9.5"), lirePrix("9,555"), lirePrix("")]).toEqual([1234.5, 9.5, null, null]);
  expect([fmtQte(1, "boîte"), fmtQte(2, "boîte"), fmtQte(0.5, "kg"), fmtQte(1.5, "litre"), fmtQte(4, "unité")]).toEqual(["1 boîte", "2 boîtes", "0,5 kg", "1,5 litre", "4"]);
  expect([fmtPrix(271), fmtPrix(12345.6), fmtPrix(0)]).toEqual(["271,00 €", "12 345,60 €", "0,00 €"]);
  expect(arrondi(6.3 - 0.1)).toBe(6.2);
});

test("bon de commande : totaux au centime, numéros, contrôles", () => {
  const c = { fournisseur: "A", port: 35, lignes: [{ nom: "G", quantite: 6, prixHT: 9.5 }, { nom: "H", quantite: 1, prixHT: 95 }, { nom: "C", quantite: 20, prixHT: 4.2 }] };
  expect(totalCommande(c)).toBe(271);
  expect(totalLigne({ quantite: 3, prixHT: 0.335 })).toBe(1.01);
  expect(numeroSuivant([{ id: "BC-2026-014" }, { id: "BC-2027-009" }], 2027)).toBe("BC-2027-010");
  expect(numeroSuivant([], 2027)).toBe("BC-2027-001");
  expect(idLigne([{ id: "l1" }, { id: "l4" }])).toBe("l5");
  expect(erreurCommande(c, true)).toBe("");
  expect(erreurCommande({ ...c, fournisseur: " " }, false)).toMatch(/fournisseur/);
  expect(erreurCommande({ ...c, lignes: [] }, true)).toMatch(/au moins un article/);
  expect(erreurCommande({ ...c, lignes: [{ nom: "G", quantite: 6, prixHT: null }] }, true)).toMatch(/prix HT/);
  expect(erreurCommande({ ...c, lignes: [{ nom: "G", quantite: 6, prixHT: null }] }, false)).toBe("");
  expect(erreurCommande({ ...c, lignes: [{ nom: "G", quantite: 6, prixHT: NaN }] }, false)).toMatch(/prix à corriger/);
  expect(erreurCommande({ ...c, lignes: [{ nom: "G", quantite: 6, prixHT: "950" }] }, true)).toMatch(/prix à corriger/);
  expect(erreurCommande({ ...c, lignes: [null] }, true)).toMatch(/illisible/);
  expect(erreurCommande({ ...c, livraisonPrevue: "0027-02-05" }, false)).toMatch(/année en entier/);
});

test("dernier prix : chez le même fournisseur d'abord, puis le plus récent", () => {
  const bon = (id, fournisseur, prixHT, statut = "recue") => ({ id, fournisseur, statut, lignes: [{ article: "a", prixHT, reference: id }] });
  const liste = [bon("BC-2026-001", "Alpha", 5), bon("BC-2026-002", "Béta", 6), bon("BC-2026-003", "Béta", 7, "annulee")];
  expect(derniereLigne(liste, "a", "alpha").prixHT).toBe(5);
  expect(derniereLigne(liste, "a", "").prixHT).toBe(6);
  expect(derniereLigne(liste, "b", "")).toBeNull();
});

test("stock : réservé, en commande, sous le seuil", () => {
  const a = { id: "a", enStock: 6, seuil: 10, unite: "unité" };
  const sorties = [{ statut: "preparee", remis: { l1: 1 }, lignes: [{ id: "l1", article: "a", quantite: 1 }, { id: "l2", article: "a", quantite: 2 }] }, { statut: "annulee", lignes: [{ id: "l1", article: "a", quantite: 9 }] }];
  expect(disponible(a, quantitesPreparees(sorties))).toBe(4);
  const etat = (commandes, art = a) => etatStock(art, quantitesCommandees(commandes))?.label;
  const lignes = [{ id: "l1", article: "a", quantite: 10 }];
  expect(etat([])).toBe("À commander");
  expect(etat([{ statut: "brouillon", lignes }])).toBe("Commande en préparation");
  expect(etat([{ statut: "commandee", recu: { l1: 4 }, lignes }])).toBe("En commande");
  expect(etat([{ statut: "recue", recu: { l1: 10 }, lignes }])).toBe("À commander");
  expect(etat([], { ...a, enStock: 12 })).toBe("OK");
  expect(etat([], { ...a, seuil: 0 })).toBeUndefined();
  expect(etat([], { ...a, seuil: 0, enStock: -1 })).toBe("Stock à vérifier");
  expect(aCommander([a, { ...a, id: "b", actif: false }], quantitesCommandees([]))).toHaveLength(1);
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

test("demande arrivée : ligne livrée, livraison partielle qui suffit, bon terminé ou introuvable", () => {
  const d = { id: "d", article: "", statut: "commande", commande: "BC-2027-001", quantite: 2 };
  const bon = { id: "BC-2027-001", statut: "commandee", recu: { l1: 1 }, lignes: [{ id: "l1", article: "a", quantite: 6, demandes: ["d"] }] };
  expect(articleDemande(d, [bon])).toBe("a");
  expect(articleDemande({ ...d, article: "z" }, [bon])).toBe("z");
  expect(demandeArrivee(d, [])).toBe(true);
  expect(demandeArrivee(d, [{ ...bon, statut: "validee" }])).toBe(false);
  expect(demandeArrivee({ ...d, statut: "envoyee" }, [bon])).toBe(false);
  expect(demandeArrivee(d, [{ ...bon, recu: { l1: 6 } }], () => 0)).toBe(true);
  expect(demandeArrivee(d, [bon])).toBe(false);
  expect(demandeArrivee(d, [{ ...bon, recu: { l1: 2 } }], (id) => (id === "a" ? 2 : 0))).toBe(true);
  expect(demandeArrivee(d, [{ ...bon, recu: { l1: 2 } }], () => 1)).toBe(false);
  expect(demandeArrivee(d, [{ ...bon, statut: "recue" }])).toBe(true);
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
