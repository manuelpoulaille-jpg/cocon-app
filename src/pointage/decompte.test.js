import { instantMq, ajouterJours, MINUTE, HEURE } from "./tempsMq";
import { NATURES, analyser } from "./calcul";
import {
  listeSalaries, auteur, plageMois, plageLecture, decompteMois, etatDuJour, bonsDuSalarie, bonsParJour, libelleBons,
  absenceDuJour, lignesDetail, validerAjoutAdmin, documentAjout, documentAnnulation, documentsCorrection, motifAnnulationCorrection, idAnnulation, annulable,
  erreurUniciteAdmin, natureParDefaut, motifAdminOk, MOTIF_CORRECTION, csvMois, cellule, hmin, decimal, nomFichierCsv, ENTETE_CSV,
  jourDuDecompte, horodatage, indispoDuJour, bonsPendantAbsence, premierJourPointe,
} from "./decompte";
import { preparerAbsences, occupationDuJour } from "./absences";
import { lieuOk } from "./reglesLieu.testutil";

let n = 0;
const A = (jour, hhmm) => instantMq(jour, hhmm);
// Pointage direct reçu par le serveur (téléphone à l'heure, 5 s d'écart), par Paul (u1)
const pt = (nature, jour, hhmm, extra = {}) => {
  const ms = A(jour, hhmm);
  return { id: `p${++n}`, type: NATURES[nature].type, nature, source: "app", heureMs: ms, heureTelMs: ms - 5000, jour, par: "u1", ...extra };
};
// Journée complète : début (Dépôt Kerlys), pause, fin de pause, fin
const journee = (jour, debut, pause, reprise, fin, lieu = { lieu: "depot-kerlys" }) => [
  pt("debut", jour, debut, lieu), pt("pause", jour, pause), pt("reprise", jour, reprise), pt("fin", jour, fin),
];
// 8 h : 7:00–12:00 et 13:00–16:00
const huitHeures = (jour) => journee(jour, "7:00", "12:00", "13:00", "16:00");
const fb = { depuisMs: (ms) => ({ ms }), serveur: () => "serveur" };
const paul = { prenom: "Paul", uid: "u1" };
const decembre = (docs, extra = {}) => decompteMois({
  docs, mois: "2026-12", maintenantMs: A("2026-12-20", "12:00"), ...paul, ...extra,
});
const lignesCsv = (texte) => texte.replace(/^\uFEFF/, "").split("\r\n").filter(Boolean);

describe("salariés et plages", () => {
  test("fiches avec un champ salarie, triées, contrat de 35 h par défaut", () => {
    const l = listeSalaries([
      { id: "u2", prenom: "Alice", salarie: "s02", heuresHebdo: 35, mineur: true },
      { id: "u0", prenom: "Direction", role: "admin" },
      { id: "u1", prenom: "Paul", nom: "X", salarie: "s01" },
      { id: "u3", prenom: "Bruno", salarie: "s 03" },
    ]);
    expect(l.map((s) => [s.prenom, s.sid, s.heuresHebdo, s.mineur, s.valide])).toEqual([
      ["Alice", "s02", 35, true, true], ["Bruno", "s 03", 35, false, false], ["Paul", "s01", 35, false, true],
    ]);
    expect(l.map((s) => s.dateSortie)).toEqual([null, null, null]);
    expect(listeSalaries([{ id: "u4", prenom: "Lina", salarie: "s04", dateSortie: "2026-12-18" }])[0].dateSortie).toBe("2026-12-18");
    expect(listeSalaries([{ id: "u4", prenom: "Lina", salarie: "s04", dateSortie: "18/12/2026" }])[0].dateSortie).toBeNull();
    expect(auteur("u1", l)).toBe("Paul");
    expect(auteur("u-admin", l)).toBe("admin");
  });
  test("un mois couvre des semaines entières, du lundi au dimanche", () => {
    expect(plageMois("2026-12")).toEqual({ premier: "2026-12-01", dernier: "2026-12-31", du: "2026-11-30", au: "2027-01-03" });
    expect(plageMois("2027-02")).toEqual({ premier: "2027-02-01", dernier: "2027-02-28", du: "2027-02-01", au: "2027-02-28" });
    expect(plageLecture("2026-12")).toEqual({ du: "2026-11-29", au: "2027-01-04" });
    expect(plageLecture("2026-12", true)).toEqual({ du: "2026-09-13", au: "2027-01-04" });
  });
});

describe("décompte du mois", () => {
  test("décembre 2026 : 5 semaines de 7 jours, le 30/11 hors du mois", () => {
    const d = decembre([]);
    expect(d.semaines.map((s) => s.lundi)).toEqual(["2026-11-30", "2026-12-07", "2026-12-14", "2026-12-21", "2026-12-28"]);
    expect(d.semaines.every((s) => s.jours.length === 7)).toBe(true);
    expect(d.semaines[0].jours[0]).toMatchObject({ jour: "2026-11-30", dansMois: false });
    expect(d.semaines[0].jours[1]).toMatchObject({ jour: "2026-12-01", dansMois: true });
    expect(d.semaines[4].jours[6]).toMatchObject({ jour: "2027-01-03", dansMois: false });
    expect(d.minutesMois).toBe(0);
    expect(d.aVerifier).toEqual([]);
  });
  test("semaine de 40 h : 5 h au-delà de 35 h, 1 h au-delà d'un contrat de 39 h", () => {
    const docs = ["07", "08", "09", "10", "11"].flatMap((j) => huitHeures(`2026-12-${j}`));
    const d = decembre(docs);
    const s = d.semaines[1];
    expect(s.minutes).toBe(40 * 60);
    expect(s.auDela).toBe(5 * 60);
    expect(s.alertes).toEqual([]);
    expect(d.minutesMois).toBe(40 * 60);
    expect(d.joursTravailles).toBe(5);
    expect(decembre(docs, { heuresHebdo: 39 }).semaines[1].auDela).toBe(60);
    const lundi = s.jours[0];
    expect(lundi).toMatchObject({ minutes: 480, lieu: "Dépôt Kerlys", derogation: false, sansLieu: false, badges: [] });
    expect(lundi.pauses).toEqual([{ debutMs: A("2026-12-07", "12:00"), finMs: A("2026-12-07", "13:00") }]);
  });
  test("semaine à cheval sur deux mois : la semaine entière, le mois seulement ses jours", () => {
    const docs = [...huitHeures("2026-11-30"), ...huitHeures("2026-12-01")];
    const d = decembre(docs);
    expect(d.semaines[0].minutes).toBe(16 * 60);
    expect(d.minutesMois).toBe(8 * 60);
    expect(d.joursTravailles).toBe(1);
    const nov = decompteMois({ docs, mois: "2026-11", maintenantMs: A("2026-12-20", "12:00"), ...paul });
    expect(nov.minutesMois).toBe(8 * 60);
    expect(nov.semaines[nov.semaines.length - 1].minutes).toBe(16 * 60);
  });
  test("plus de 48 h dans la semaine : alerte, rangée au dernier jour travaillé", () => {
    const docs = ["07", "08", "09", "10", "11", "12"].flatMap((j) => journee(`2026-12-${j}`, "7:00", "12:00", "12:30", "16:00"));
    const d = decembre(docs);
    expect(d.semaines[1].minutes).toBe(51 * 60);
    expect(d.semaines[1].alertes).toEqual(["Plus de 48 h cette semaine"]);
    expect(d.aVerifier).toContainEqual({ jour: "2026-12-12", code: "alerte", texte: "Plus de 48 h cette semaine" });
  });
  test("salarié mineur : 35 h par semaine au plus", () => {
    const docs = ["07", "08", "09", "10", "11"].flatMap((j) => journee(`2026-12-${j}`, "7:00", "11:00", "11:30", "15:00"));
    expect(decembre(docs, { mineur: true }).semaines[1].alertes).toEqual(["Plus de 35 h cette semaine"]);
    expect(decembre(docs).semaines[1].alertes).toEqual([]);
  });
  test("44 h de moyenne sur 12 semaines : seulement si les 12 semaines sont lues et pointées", () => {
    const docs = [];
    // 12 semaines de 45 h (5 jours de 9 h), jusqu'à celle du 14/12
    for (let lundi = "2026-09-28"; lundi <= "2026-12-14"; lundi = ajouterJours(lundi, 7)) {
      for (let i = 0; i < 5; i++) docs.push(...journee(ajouterJours(lundi, i), "7:00", "12:00", "12:30", "16:30"));
    }
    const avec = decembre(docs, { historiqueDu: "2026-09-13", premierJour: "2026-09-28" });
    expect(avec.semaines[2].moyenne12).toBe(45 * 60);
    expect(avec.semaines[2].alertes).toEqual(["Plus de 44 h de moyenne sur 12 semaines (45 h)"]);
    expect(avec.aVerifier.filter((a) => a.code === "alerte").map((a) => [a.jour, a.texte]))
      .toContainEqual(["2026-12-18", "Plus de 44 h de moyenne sur 12 semaines (45 h)"]);
    // Premier pointage inconnu, ou trop récent, ou historique pas lu : pas de moyenne
    expect(decembre(docs, { historiqueDu: "2026-09-13" }).semaines[2].moyenne12).toBeNull();
    expect(decembre(docs, { historiqueDu: "2026-09-13", premierJour: "2026-10-05" }).semaines[2].moyenne12).toBeNull();
    expect(decembre(docs, { historiqueDu: "2026-11-29", premierJour: "2026-09-28" }).semaines[2].alertes).toEqual([]);
  });
  test("journée en cours : comptée jusqu'à maintenant, sans anomalie", () => {
    const d = decompteMois({ docs: [pt("debut", "2026-12-14", "7:00", { lieu: "depot-kerlys" })], mois: "2026-12", maintenantMs: A("2026-12-14", "9:30"), ...paul });
    const j = jourDuDecompte(d, "2026-12-14");
    expect(j).toMatchObject({ minutes: 150, enCours: true });
    expect(d.aVerifier).toEqual([]);
  });
  test("nuit du 30/11 au 1/12 : comptée en novembre, rien le 1/12", () => {
    const docs = [pt("debut", "2026-11-30", "20:00", { lieu: "depot-kerlys" }), pt("fin", "2026-12-01", "4:00")];
    const dec = decembre(docs);
    expect(dec.minutesMois).toBe(0);
    expect(dec.joursTravailles).toBe(0);
    expect(jourDuDecompte(dec, "2026-11-30")).toMatchObject({ minutes: 480, badges: ["nuit"] });
    expect(jourDuDecompte(dec, "2026-12-01")).toMatchObject({ minutes: 0, badges: [], pointages: [] });
    expect(lignesCsv(csvMois([{ prenom: "Paul", decompte: dec }]))).toContain("01/12/2026;Paul;;;;0:00;0,00;;;;;;;;");
    const nov = decompteMois({ docs, mois: "2026-11", maintenantMs: A("2026-12-20", "12:00"), ...paul });
    expect(nov.minutesMois).toBe(480);
    expect(lignesCsv(csvMois([{ prenom: "Paul", decompte: nov }])))
      .toContain("30/11/2026;Paul;20:00;4:00;;8:00;8,00;Dépôt Kerlys;;nuit;6 h sans pause de 20 min;;;;");
  });
  test("fin de journée pendant la pause : la journée s'arrête au début de la pause", () => {
    const docs = [pt("debut", "2026-12-07", "7:00", { lieu: "depot-kerlys" }), pt("pause", "2026-12-07", "12:00"), pt("fin", "2026-12-07", "13:00", { id: "f13" })];
    const d = decembre(docs);
    expect(jourDuDecompte(d, "2026-12-07")).toMatchObject({ minutes: 300, anomalies: [], pauses: [], interruptions: [] });
    expect(lignesCsv(csvMois([{ prenom: "Paul", decompte: d }]))).toContain("07/12/2026;Paul;7:00;12:00;;5:00;5,00;Dépôt Kerlys;;;;;;;");
    expect(lignesDetail(docs, d.analyse, "2026-12-07", []).map((l) => l.id)).toContain("f13");
    expect(d.aVerifier).toEqual([]);
  });
  test("nuit corrigée après minuit : l'original barré reste avec sa nuit", () => {
    const debut = pt("debut", "2026-12-14", "20:00", { lieu: "depot-kerlys" });
    const f1 = pt("fin", "2026-12-15", "2:00", { id: "f1" });
    const annul = { id: "annul-f1", type: "annulation", annule: "f1", jour: "2026-12-15", source: "admin", motif: "parti à 3:00, AB", par: "adm" };
    const f2 = { id: "f2", type: "sortie", nature: "fin", source: "admin", heureMs: A("2026-12-15", "3:00"), jour: "2026-12-15",
      motif: "parti à 3:00, AB", remplace: "f1", par: "adm" };
    const docs = [debut, f1, annul, f2];
    const d = decembre(docs);
    expect(lignesDetail(docs, d.analyse, "2026-12-14", []).map((l) => [l.id, l.annule])).toEqual([[debut.id, false], ["f1", true], ["f2", false]]);
    expect(lignesDetail(docs, d.analyse, "2026-12-15", [])).toEqual([]);
    expect(jourDuDecompte(d, "2026-12-14")).toMatchObject({ minutes: 420, badges: ["admin", "annule", "nuit"] });
    expect(jourDuDecompte(d, "2026-12-15").badges).toEqual([]);
    // Annulée sans remplacement : elle reste aussi avec sa nuit
    const sans = [debut, f1, annul];
    const d2 = decembre(sans);
    expect(lignesDetail(sans, d2.analyse, "2026-12-14", []).map((l) => l.id)).toEqual([debut.id, "f1"]);
    expect(jourDuDecompte(d2, "2026-12-15").badges).toEqual([]);
  });
  test("semaine à cheval sur deux mois : au-delà du contrat compté une fois, dans le mois de son dimanche", () => {
    const docs = ["2026-12-28", "2026-12-29", "2026-12-30", "2026-12-31", "2027-01-01", "2027-01-02"].flatMap((j) => huitHeures(j));
    const now = A("2027-01-10", "12:00");
    const dec = decompteMois({ docs, mois: "2026-12", maintenantMs: now, ...paul });
    const jan = decompteMois({ docs, mois: "2027-01", maintenantMs: now, ...paul });
    const total = "Total semaine du lun. 28/12 au dim. 3/1 (semaine entière);Paul;;;;48:00;48,00;;;;;;";
    const lDec = lignesCsv(csvMois([{ prenom: "Paul", decompte: dec }]));
    const lJan = lignesCsv(csvMois([{ prenom: "Paul", decompte: jan }]));
    expect(lDec).toContain(`${total}compté en janvier 2027;;`);
    expect(lJan).toContain(`${total}13:00;;`);
    expect(lDec[lDec.length - 1]).toBe("Total décembre 2026;Paul;;;;32:00;32,00;;;;4 jours travaillés;;0:00;;");
    expect(lJan[lJan.length - 1]).toBe("Total janvier 2027;Paul;;;;16:00;16,00;;;;2 jours travaillés;;13:00;;");
    expect(dec.semaines[4]).toMatchObject({ auDela: 13 * 60, compteEn: "2027-01", compteDansMois: false });
    expect(jan.semaines[0]).toMatchObject({ auDela: 13 * 60, compteDansMois: true });
    expect(dec.semaines[0]).toMatchObject({ lundi: "2026-11-30", compteDansMois: true });
  });
});

describe("repos hebdomadaire et travail de nuit (indicatif)", () => {
  test("7 jours travaillés dans la semaine", () => {
    const docs = [0, 1, 2, 3, 4, 5, 6].flatMap((i) => journee(ajouterJours("2026-12-07", i), "7:00", "10:00", "10:30", "13:30"));
    const d = decembre(docs);
    expect(d.semaines[1].minutes).toBe(42 * 60);
    expect(d.semaines[1].alertes).toEqual(["7 jours travaillés cette semaine"]);
    expect(d.aVerifier).toContainEqual({ jour: "2026-12-13", code: "alerte", texte: "7 jours travaillés cette semaine" });
  });
  test("pas de repos de 35 h d'affilée dans la semaine", () => {
    const docs = [
      pt("debut", "2026-12-06", "8:00", { lieu: "depot-kerlys" }), pt("fin", "2026-12-06", "12:00"),
      ...[0, 1, 2, 3, 4].flatMap((i) => [pt("debut", ajouterJours("2026-12-07", i), "8:00", { lieu: "depot-kerlys" }), pt("fin", ajouterJours("2026-12-07", i), "12:00")]),
      pt("debut", "2026-12-12", "14:00", { lieu: "depot-kerlys" }), pt("pause", "2026-12-12", "18:00"), pt("reprise", "2026-12-12", "18:30"), pt("fin", "2026-12-12", "23:00"),
      pt("debut", "2026-12-14", "7:00", { lieu: "depot-kerlys" }), pt("fin", "2026-12-14", "12:00"),
    ];
    const d = decembre(docs);
    expect(d.semaines[1].alertes).toEqual(["Repos hebdomadaire de 35 h non respecté"]);
    expect(d.aVerifier).toContainEqual({ jour: "2026-12-12", code: "alerte", texte: "Repos hebdomadaire de 35 h non respecté" });
    // Le lundi suivant à 11:00 au lieu de 7:00 : 36 h de repos, plus d'alerte
    const d2 = decembre(docs.map((x) => (x.jour === "2026-12-14" && x.nature === "debut" ? { ...x, heureMs: A("2026-12-14", "11:00"), heureTelMs: A("2026-12-14", "11:00") } : x)));
    expect(d2.semaines[1].alertes).toEqual([]);
    // Semaine pas finie : rien encore
    expect(decompteMois({ docs, mois: "2026-12", maintenantMs: A("2026-12-13", "12:00"), ...paul }).semaines[1].alertes).toEqual([]);
  });
  test("mineur : 2 jours de repos d'affilée", () => {
    const jours = ["2026-12-07", "2026-12-08", "2026-12-09", "2026-12-10", "2026-12-11", "2026-12-13"];
    const docs = jours.flatMap((j) => [pt("debut", j, "8:00", { lieu: "depot-kerlys" }), pt("fin", j, "12:00")]);
    expect(decembre(docs, { mineur: true }).semaines[1].alertes).toEqual(["Pas 2 jours de repos d'affilée (mineur)"]);
    expect(decembre(docs.filter((x) => x.jour !== "2026-12-13"), { mineur: true }).semaines[1].alertes).toEqual([]);
  });
  test("travail de nuit : marqué de 21 h à 6 h, interdit au mineur de 22 h à 6 h", () => {
    const docs = [pt("debut", "2026-12-08", "22:30", { lieu: "depot-kerlys" }), pt("fin", "2026-12-08", "23:30")];
    const mineur = decembre(docs, { mineur: true });
    expect(jourDuDecompte(mineur, "2026-12-08")).toMatchObject({ badges: ["nuit"], alertes: ["Travail de nuit interdit (mineur, 22 h – 6 h)"] });
    expect(mineur.aVerifier).toContainEqual({ jour: "2026-12-08", code: "alerte", texte: "Travail de nuit interdit (mineur, 22 h – 6 h)" });
    const majeur = decembre(docs);
    expect(jourDuDecompte(majeur, "2026-12-08")).toMatchObject({ badges: ["nuit"], alertes: [] });
    expect(majeur.aVerifier).toEqual([]);
    // 21:00 pile en fin, 6:00 pile en début : pas de nuit
    const jour = decembre([pt("debut", "2026-12-09", "6:00", { lieu: "depot-kerlys" }), pt("pause", "2026-12-09", "12:00"),
      pt("reprise", "2026-12-09", "15:00"), pt("fin", "2026-12-09", "21:00")]);
    expect(jourDuDecompte(jour, "2026-12-09").badges).toEqual([]);
  });
});

describe("à vérifier", () => {
  test("repos de 11 h, sortie sans début, début en double, retard reçu le lendemain, bon d'équipe démarré", () => {
    const ts = (jour, hhmm) => ({ toMillis: () => A(jour, hhmm) });
    const docs = [
      // 14/12 : fin à 23:30, envoyée en retard et reçue le 15/12 à 0:20 ; le 15/12, reprise à 7:00 (repos de 7 h 30)
      pt("debut", "2026-12-14", "18:00", { lieu: "depot-kerlys" }),
      { ...pt("fin", "2026-12-14", "23:30"), heureTelMs: A("2026-12-14", "23:30"), heureMs: A("2026-12-15", "0:20") },
      pt("debut", "2026-12-15", "7:00", { lieu: "depot-kerlys" }), pt("debut", "2026-12-15", "7:30"), pt("fin", "2026-12-15", "12:00"),
      pt("fin", "2026-12-16", "16:00"),
    ];
    const bons = [{ id: "e1", techNom: "Equipe", demarrePar: "u1", datePrevue: "2026-12-17", heureArrivee: ts("2026-12-17", "8:00") }];
    const d = decompteMois({ docs, mois: "2026-12", maintenantMs: A("2026-12-17", "10:00"), ...paul, bons });
    expect(d.aVerifier.map((a) => [a.jour, a.texte])).toEqual([
      ["2026-12-14", "Fin de journée 23:30 : envoyé en retard (reçu à 0:20 le mar. 15/12)"],
      ["2026-12-15", "Début de journée 7:30 : déjà en poste, pas compté"],
      ["2026-12-15", "Repos de 11 h non respecté"],
      ["2026-12-16", "Fin de journée 16:00 : pas de début pointé"],
      ["2026-12-17", "1 bon, aucun pointage"],
    ]);
  });
  const docs = [
    ...journee("2026-12-01", "7:00", "12:00", "13:00", "16:00", { lieu: "derogation", motifDerogation: "cfa" }),
    ...journee("2026-12-02", "7:00", "12:00", "13:00", "16:00", {}),
    pt("debut", "2026-12-03", "7:00", { lieu: "depot-kerlys" }),
    pt("debut", "2026-12-04", "7:00", { lieu: "depot-kerlys" }), pt("pause", "2026-12-04", "12:00"),
    pt("debut", "2026-12-07", "7:00", { lieu: "depot-kerlys" }),
    { ...pt("fin", "2026-12-07", "16:00"), heureTelMs: A("2026-12-07", "16:00"), heureMs: A("2026-12-07", "18:30") },
    pt("debut", "2026-12-08", "7:00", { lieu: "depot-kerlys" }),
    { id: "o1", type: "sortie", nature: "fin", source: "oubli", heureMs: A("2026-12-08", "16:00"), jour: "2026-12-08", motif: "batterie vide", par: "u1" },
    pt("debut", "2026-12-09", "7:00", { lieu: "depot-kerlys" }), pt("fin", "2026-12-09", "17:30"),
    // doublon du 15/12 : ignoré dans le calcul, pas à vérifier
    pt("debut", "2026-12-15", "7:00", { lieu: "depot-kerlys" }), pt("debut", "2026-12-15", "7:01"), pt("fin", "2026-12-15", "12:00"),
  ];
  const bons = [
    { id: "b1", techNom: "Paul", datePrevue: "2026-12-10", statut: "planifié" },
    { id: "b2", techNom: "Paul", datePrevue: "2026-12-11", statut: "planifié" },
    { id: "b3", techNom: "Bruno", datePrevue: "2026-12-14", statut: "planifié" },
    { id: "b4", techNom: "Paul", datePrevue: "2026-12-21", statut: "planifié" },
  ];
  const indispos = [{ techNom: "Paul", dateDebut: "2026-12-11", dateFin: "2026-12-11", motif: "Congé" }];
  const d = decembre(docs, { bons, indispos });

  test("chaque cas, dans l'ordre des jours", () => {
    expect(d.aVerifier).toEqual([
      { jour: "2026-12-01", code: "lieu", texte: "Dérogation : CFA" },
      { jour: "2026-12-02", code: "lieu", texte: "Début de journée sans lieu" },
      { jour: "2026-12-03", code: "anomalie", texte: "Début de journée 7:00 : pas de fin de journée pointée" },
      { jour: "2026-12-04", code: "anomalie", texte: "Pause 12:00 : pas de fin de pause ni de fin de journée pointée" },
      { jour: "2026-12-07", code: "retard", texte: "Fin de journée 16:00 : envoyé en retard (reçu à 18:30)" },
      { jour: "2026-12-07", code: "alerte", texte: "6 h sans pause de 20 min" },
      { jour: "2026-12-08", code: "oubli", texte: "Fin de journée 16:00 : heure déclarée (« batterie vide »)" },
      { jour: "2026-12-08", code: "alerte", texte: "6 h sans pause de 20 min" },
      { jour: "2026-12-09", code: "alerte", texte: "10 h dépassées" },
      { jour: "2026-12-09", code: "alerte", texte: "6 h sans pause de 20 min" },
      { jour: "2026-12-10", code: "bons", texte: "1 bon, aucun pointage" },
    ]);
  });
  test("badges et lieu visibles dans la grille", () => {
    expect(jourDuDecompte(d, "2026-12-01")).toMatchObject({ derogation: true, lieu: "Dérogation : CFA", badges: ["derogation"] });
    expect(jourDuDecompte(d, "2026-12-02")).toMatchObject({ sansLieu: true, lieu: "" });
    expect(jourDuDecompte(d, "2026-12-07").badges).toEqual(["retard"]);
    expect(jourDuDecompte(d, "2026-12-08").badges).toEqual(["declare"]);
    expect(jourDuDecompte(d, "2026-12-11")).toMatchObject({ absence: "Congé (planning)", absencePlanning: "Congé", absenceRh: "", bons: { nb: 1, arriveeMs: null, clotureMs: null } });
    expect(jourDuDecompte(d, "2026-12-15").minutes).toBe(5 * 60);
  });
  test("un pointage annulé n'est plus à vérifier, il reste barré", () => {
    const annul = { id: "annul-o1", type: "annulation", annule: "o1", jour: "2026-12-08", source: "admin", motif: "faux oubli", par: "adm" };
    const d2 = decembre([...docs, annul], { bons, indispos });
    expect(d2.aVerifier.some((a) => a.code === "oubli")).toBe(false);
    expect(jourDuDecompte(d2, "2026-12-08").badges).toEqual(["annule"]);
  });
  // Décision du 09/12/2026 : lieu de fin, signalé en dérogation comme celui du début
  test("fin de journée en dérogation : badge, « À vérifier », grille, détail et colonne « Lieu de fin »", () => {
    const J = "2026-12-09";
    const debut = [pt("debut", J, "7:00", { lieu: "depot-kerlys" }), pt("pause", J, "12:00"), pt("reprise", J, "12:30")];
    const docs = [...debut, pt("fin", J, "16:00", { id: "f", lieu: "derogation", motifDerogation: "chantier" })];
    const d = decembre(docs);
    expect(jourDuDecompte(d, J)).toMatchObject({
      lieu: "Dépôt Kerlys", derogation: false, lieuFin: "Dérogation : Fin sur un chantier", derogationFin: true, badges: ["derogation"],
    });
    expect(d.aVerifier).toEqual([{ jour: J, code: "lieu", texte: "Fin de journée en dérogation : Fin sur un chantier" }]);
    expect(lignesDetail(docs, d.analyse, J, []).find((x) => x.id === "f")).toMatchObject({ lieu: "Dérogation : Fin sur un chantier", derogation: true });
    expect(lignesCsv(csvMois([{ prenom: "Paul", decompte: d }])))
      .toContain("09/12/2026;Paul;7:00;16:00;12:00–12:30;8:30;8,50;Dépôt Kerlys;;dérogation;;;;;Dérogation : Fin sur un chantier");
    // Début et fin en dérogation : les deux sont à vérifier
    const deux = decembre([pt("debut", J, "7:00", { lieu: "derogation", motifDerogation: "cfa" }),
      pt("fin", J, "12:00", { lieu: "derogation", motifDerogation: "autre", motifDerogationTexte: "rdv banque" })]);
    expect(deux.aVerifier.map((a) => a.texte)).toEqual(["Dérogation : CFA", "Fin de journée en dérogation : Autre : rdv banque"]);
    // Fin au dépôt : ni badge ni « À vérifier », le lieu de fin reste affiché
    const depot = decembre([...debut, pt("fin", J, "16:00", { lieu: "depot-dillon3000" })]);
    expect(jourDuDecompte(depot, J)).toMatchObject({ lieuFin: "Dépôt Dillon 3000", derogationFin: false, badges: [] });
    expect(depot.aVerifier).toEqual([]);
    expect(lignesCsv(csvMois([{ prenom: "Paul", decompte: depot }]))).toContain("09/12/2026;Paul;7:00;16:00;12:00–12:30;8:30;8,50;Dépôt Kerlys;;;;;;;Dépôt Dillon 3000");
  });
});

describe("état du jour", () => {
  const J = "2026-12-14";
  const etat = (docs, jour, hhmm) => etatDuJour(analyser(docs, { maintenantMs: A(jour, hhmm) }), A(jour, hhmm));
  const debut = pt("debut", J, "7:00", { lieu: "derogation", motifDerogation: "chantier" });
  test("pas commencé, en poste, en pause, terminé", () => {
    expect(etat([], J, "6:00")).toMatchObject({ etat: "pas-commence", texte: "Pas encore commencé", minutes: 0, lieu: "" });
    expect(etat([debut], J, "9:00")).toMatchObject({
      etat: "en-poste", texte: "En poste depuis 7:00", minutes: 120, lieu: "Dérogation : Départ direct chantier", derogation: true,
    });
    const pause = pt("pause", J, "12:05");
    expect(etat([debut, pause], J, "12:30")).toMatchObject({ etat: "en-pause", texte: "En pause depuis 12:05" });
    expect(etat([debut, pause, pt("reprise", J, "12:40"), pt("fin", J, "16:10")], J, "18:00"))
      .toMatchObject({ etat: "terminee", texte: "Journée terminée à 16:10", minutes: 515 });
  });
  test("nuit commencée la veille, début sans lieu", () => {
    expect(etat([pt("debut", J, "20:00", { lieu: "depot-kerlys" })], "2026-12-15", "1:00"))
      .toMatchObject({ texte: "En poste depuis lun. 14/12 20:00", jour: J, minutes: 300 });
    expect(etat([pt("debut", J, "7:00")], J, "8:00").sansLieu).toBe(true);
  });
});

describe("bons et absences (indicatif)", () => {
  const ts = (jour, hhmm) => ({ toMillis: () => A(jour, hhmm) });
  const bons = [
    { id: "b1", techNom: "Paul", datePrevue: "2026-12-14", heureArrivee: ts("2026-12-14", "7:42"), heureFin: ts("2026-12-14", "11:10") },
    { id: "b2", techNom: "Equipe", demarrePar: "u1", datePrevue: "2026-12-14", heureArrivee: ts("2026-12-14", "13:00"), heureFin: ts("2026-12-14", "17:05") },
    { id: "b3", techNom: "Equipe", demarrePar: "u9", datePrevue: "2026-12-14", heureArrivee: ts("2026-12-14", "6:00") },
    { id: "b4", techNom: "paul ", datePrevue: "2026-12-15", statut: "planifié" },
  ];
  test("bons du salarié : son prénom ou démarrés par son compte", () => {
    expect(bonsDuSalarie(bons, { prenom: "Paul Antoine", uid: "u1" }).map((b) => b.id)).toEqual(["b1", "b2", "b4"]);
    // « Equipe » = les techniciens ensemble : comptés pour chaque technicien, pas pour le bureau
    expect(bonsDuSalarie(bons, { prenom: "Paul Antoine", uid: "u1", equipe: true }).map((b) => b.id)).toEqual(["b1", "b2", "b3", "b4"]);
    expect(bonsDuSalarie(bons, { prenom: "Marie", uid: "u5" }).map((b) => b.id)).toEqual([]);
    const m = bonsParJour(bonsDuSalarie(bons, paul));
    expect(m.get("2026-12-14")).toEqual({ nb: 2, arriveeMs: A("2026-12-14", "7:42"), clotureMs: A("2026-12-14", "17:05") });
    expect(libelleBons(m.get("2026-12-14"))).toBe("7:42 → 17:05 · 2 bons");
    expect(libelleBons(m.get("2026-12-15"))).toBe("1 bon prévu");
    expect(libelleBons({ nb: 1, arriveeMs: A("2026-12-14", "7:42"), clotureMs: null })).toBe("7:42 → pas clôturé");
  });
  test("absence notée dans indispos", () => {
    const i = [{ techNom: "Paul", dateDebut: "2026-12-14", dateFin: "2026-12-16", motif: "Maladie" }, { techNom: "Bruno", dateDebut: "2026-12-17" }];
    expect(absenceDuJour(i, "Paul", "2026-12-15")).toBe("Maladie");
    expect(absenceDuJour(i, "Paul", "2026-12-17")).toBe("");
    expect(absenceDuJour(i, "Bruno", "2026-12-17")).toBe("Absent");
  });
});

describe("détail du jour", () => {
  test("heure retenue, serveur, téléphone, source, auteur, annulation et remplacement", () => {
    const J = "2026-12-14";
    const salaries = listeSalaries([{ id: "u1", prenom: "Paul", salarie: "s01" }]);
    const a = pt("debut", J, "7:00", { id: "a", lieu: "depot-kerlys" });
    const faux = { id: "f", type: "sortie", nature: "fin", source: "oubli", heureMs: A(J, "18:00"), jour: J, motif: "oubli", par: "u1",
      creeLe: { toMillis: () => A(J, "18:20") + 13000 } };
    const annul = { id: "annul-f", type: "annulation", annule: "f", jour: J, source: "admin", motif: "parti à 16:00, AB", par: "adm",
      creeLe: { toMillis: () => A("2026-12-15", "9:14") + 3000 } };
    const bon = { id: "b", type: "sortie", nature: "fin", source: "admin", heureMs: A(J, "16:00"), jour: J, motif: "parti à 16:00, AB",
      remplace: "f", par: "adm", creeLe: { toMillis: () => A("2026-12-15", "9:14") + 3000 } };
    const docs = [a, faux, annul, bon];
    const l = lignesDetail(docs, analyser(docs, { maintenantMs: A("2026-12-15", "10:00") }), J, salaries);
    expect(l.map((x) => x.id)).toEqual(["a", "b", "f"]);
    expect(l[0]).toMatchObject({
      nature: "Début de journée", retenue: "7:00", serveur: "7:00:00", serveurLibelle: "Heure serveur", telephone: "6:59:55",
      source: "Pointage direct", auteur: "Paul", lieu: "Dépôt Kerlys", annule: false, annulable: true,
    });
    expect(l[1]).toMatchObject({
      nature: "Fin de journée", retenue: "16:00", serveurLibelle: "Enregistré (serveur)", serveur: "mar. 15/12 9:14:03",
      telephone: "—", source: "Ajout de l'admin", auteur: "admin", badge: "admin", remplace: "Fin de journée 18:00", lieu: "",
    });
    expect(l[2]).toMatchObject({
      annule: true, annulable: false, motif: "oubli", serveur: "18:20:13",
      annulation: { motif: "parti à 16:00, AB", auteur: "admin", le: "mar. 15/12 9:14:03" },
    });
    expect(horodatage(null)).toBe("—");
  });
  test("sans motif : « À vérifier », détail et export sans « » ni motif vide", () => {
    const J = "2026-12-08";
    const salaries = listeSalaries([{ id: "u1", prenom: "Paul", salarie: "s01" }]);
    const docs = [
      pt("debut", J, "7:00", { id: "d", lieu: "depot-kerlys" }),
      { id: "o", type: "sortie", nature: "pause", source: "oubli", heureMs: A(J, "12:00"), jour: J, par: "u1", creeLe: { toMillis: () => A(J, "13:00") } },
      { id: "r", type: "entree", nature: "reprise", source: "admin", heureMs: A(J, "12:30"), jour: J, par: "adm", creeLe: { toMillis: () => A(J, "18:00") } },
      { id: "f", type: "sortie", nature: "fin", source: "admin", heureMs: A(J, "17:00"), jour: J, par: "adm", creeLe: { toMillis: () => A(J, "18:00") } },
      { id: "annul-f", type: "annulation", annule: "f", jour: J, source: "admin", motif: MOTIF_CORRECTION, par: "adm", creeLe: { toMillis: () => A(J, "18:01") } },
      { id: "f2", type: "sortie", nature: "fin", source: "admin", heureMs: A(J, "16:00"), jour: J, par: "adm", remplace: "f", creeLe: { toMillis: () => A(J, "18:01") } },
    ];
    const d = decembre(docs);
    expect(d.aVerifier.filter((a) => a.code === "oubli")).toEqual([{ jour: J, code: "oubli", texte: "Pause 12:00 : heure déclarée" }]);
    const l = lignesDetail(docs, analyser(docs, { maintenantMs: A(J, "19:00") }), J, salaries);
    expect(l.map((x) => [x.id, x.motif])).toEqual([["d", ""], ["o", ""], ["r", ""], ["f2", ""], ["f", ""]]);
    expect(l.find((x) => x.id === "f").annulation.motif).toBe("Corrigé par l'administrateur");
    const csv = csvMois([{ prenom: "Paul", decompte: d }]);
    expect(csv).toContain("08/12/2026;Paul;7:00;16:00;12:00–12:30;8:30;8,50;Dépôt Kerlys;;");
    expect(csv).not.toMatch(/«|undefined|null/);
  });
});

describe("corrections de l'admin (cas 3 et 4 des règles)", () => {
  const now = A("2026-12-15", "10:00");
  const ok = { nature: "fin", date: "2026-12-14", heure: "16:00", motif: "feuille papier, AB", lieu: "depot-kerlys" };
  test("saisie refusée tant qu'elle n'est pas complète", () => {
    expect(validerAjoutAdmin({ ...ok, nature: "" }, now).erreur).toBe("Choisis la nature du pointage.");
    expect(validerAjoutAdmin({ ...ok, date: "" }, now).erreur).toBe("Indique la date et l'heure.");
    expect(validerAjoutAdmin({ ...ok, heure: "25:00" }, now).erreur).toBe("Indique la date et l'heure.");
    expect(validerAjoutAdmin({ ...ok, date: "2026-12-15", heure: "10:00" }, now).erreur).toBe("Cette heure n'est pas encore passée.");
    expect(validerAjoutAdmin({ ...ok, date: "2025-11-01" }, now).erreur).toBe("Plus de 400 jours : trop ancien pour être ajouté ici.");
    expect(motifAdminOk("abcde")).toBe(true);   // annulation seule (cas 4) : motif toujours obligatoire
    expect(motifAdminOk("abcd")).toBe(false);
  });
  // Décision du 09/12/2026 : le motif n'est obligatoire qu'en dérogation (son motif à elle), pour tout le monde
  test("motif facultatif : ni erreur ni clé motif quand il est vide, coupé à 300 caractères", () => {
    ["", "   ", undefined, "abcd"].forEach((motif) => {
      const v = validerAjoutAdmin({ ...ok, motif }, now);
      expect(v.ok).toBe(true);
      expect(v.erreur).toBeUndefined();
      if (motif === "abcd") expect(v.champs.motif).toBe("abcd");
      else expect("motif" in v.champs).toBe(false);
    });
    expect(validerAjoutAdmin({ ...ok, motif: "a".repeat(301) }, now).champs.motif).toBe("a".repeat(300));
    ["debut", "pause", "reprise", "fin"].forEach((nature) => {
      const v = validerAjoutAdmin({ nature, date: "2026-12-14", heure: "7:00", lieu: ["debut", "fin"].includes(nature) ? "depot-dillon3000" : "" }, now);
      expect(v.ok).toBe(true);
      expect(Object.keys(v.champs)).not.toContain("motif");
    });
  });
  test("ajout au dépôt sans motif : accepté ; en dérogation, le motif de la dérogation reste obligatoire", () => {
    const debut = { nature: "debut", date: "2026-12-14", heure: "7:00" };
    expect(validerAjoutAdmin({ ...debut, lieu: "depot-kerlys" }, now).champs)
      .toEqual({ type: "entree", nature: "debut", jour: "2026-12-14", source: "admin", lieu: "depot-kerlys" });
    // Dérogation sans son motif : refusée, au 1er début comme ensuite, même avec un motif libre
    expect(validerAjoutAdmin({ ...debut, lieu: "derogation" }, now).erreur).toBe("Choisis le motif de la dérogation.");
    expect(validerAjoutAdmin({ ...debut, lieu: "derogation" }, now).erreur).toBe("Choisis le motif de la dérogation.");
    expect(validerAjoutAdmin({ ...debut, lieu: "derogation", motif: "feuille papier" }, now).ok).toBe(false);
    expect(validerAjoutAdmin({ ...debut, lieu: "derogation", motifDerogation: "autre" }, now).erreur)
      .toBe("Précise le motif (3 caractères au moins).");
    // Dérogation complète : le motif libre reste facultatif
    expect(validerAjoutAdmin({ ...debut, lieu: "derogation", motifDerogation: "chantier" }, now).champs)
      .toEqual({ type: "entree", nature: "debut", jour: "2026-12-14", source: "admin", lieu: "derogation", motifDerogation: "chantier" });
  });
  test("champs écrits : jour en heure de Martinique, motif sans espaces autour", () => {
    expect(validerAjoutAdmin({ ...ok, heure: "21:30", motif: "  oubli signalé, AB " }, now)).toEqual({
      ok: true, ms: A("2026-12-14", "21:30"),
      champs: { type: "sortie", nature: "fin", jour: "2026-12-14", source: "admin", motif: "oubli signalé, AB", lieu: "depot-kerlys" },
    });
  });
  // Décision du 09/12/2026 : lieu obligatoire sur chaque début et chaque fin de journée
  test("lieu : obligatoire au début et à la fin de journée, jamais sur une pause ni une fin de pause", () => {
    ["debut", "fin"].forEach((nature) => {
      const v = { ...ok, nature, heure: "7:00", lieu: "" };
      expect(validerAjoutAdmin(v, now).erreur).toBe("Choisis le lieu.");
      expect(validerAjoutAdmin({ ...v, lieu: "derogation" }, now).erreur).toBe("Choisis le motif de la dérogation.");
      expect(validerAjoutAdmin({ ...v, lieu: "derogation", motifDerogation: "autre", motifDerogationTexte: "ab" }, now).ok).toBe(false);
      expect(validerAjoutAdmin({ ...v, lieu: "depot-kerlys" }, now).champs)
        .toEqual({ type: NATURES[nature].type, nature, jour: "2026-12-14", source: "admin", motif: "feuille papier, AB", lieu: "depot-kerlys" });
      // Au dépôt, sans motif : accepté, sans clé motif
      expect(validerAjoutAdmin({ ...v, lieu: "depot-kerlys", motif: "" }, now).champs)
        .toEqual({ type: NATURES[nature].type, nature, jour: "2026-12-14", source: "admin", lieu: "depot-kerlys" });
      expect(validerAjoutAdmin({ ...v, lieu: "derogation", motifDerogation: "cfa", motifDerogationTexte: "x" }, now).champs)
        .toMatchObject({ lieu: "derogation", motifDerogation: "cfa" });
    });
    // Pause et fin de pause : jamais de lieu, même s'il est saisi
    ["pause", "reprise"].forEach((nature) => {
      expect(validerAjoutAdmin({ ...ok, nature, lieu: "derogation", motifDerogation: "cfa" }, now).champs)
        .toEqual({ type: NATURES[nature].type, nature, jour: "2026-12-14", source: "admin", motif: "feuille papier, AB" });
    });
  });
  // Décision du 09/12/2026 : un seul début et une seule fin de journée par journée
  test("un seul début et une seule fin par journée : « Ajouter » refuse un 2e, « Corriger » remplace l'original", () => {
    const J = "2026-12-14";
    const d7 = pt("debut", J, "7:00", { id: "d7", lieu: "depot-kerlys" });
    const p12 = pt("pause", J, "12:00", { id: "p12" });
    const f16 = pt("fin", J, "16:00", { id: "f16", lieu: "depot-kerlys" });
    const docs = [d7, p12, pt("reprise", J, "12:30"), f16];
    const saisie = (nature, heure, date = J) => validerAjoutAdmin({ nature, date, heure, lieu: "depot-dillon3000" }, now);
    const err = (liste, v, extra = {}) => erreurUniciteAdmin(liste, v, { maintenantMs: now, ...extra });
    expect(err(docs, saisie("debut", "6:00"))).toBe("Il y a déjà un début de journée le lundi 14/12 : utilise « Corriger ».");
    expect(err(docs, saisie("fin", "17:00"))).toBe("Il y a déjà une fin de journée le lundi 14/12 : utilise « Corriger ».");
    // Pause et fin de pause : pas concernées ; un autre jour : accepté
    expect(err(docs, saisie("pause", "14:00"))).toBe("");
    expect(err(docs, saisie("reprise", "14:30"))).toBe("");
    expect(err(docs, saisie("debut", "7:00", "2026-12-15"))).toBe("");
    // « Corriger » : l'original ne compte plus
    expect(err(docs, saisie("debut", "6:30"), { corrige: d7 })).toBe("");
    expect(err(docs, saisie("fin", "15:30"), { corrige: f16 })).toBe("");
    // … mais une pause corrigée en 2e début reste refusée
    expect(err(docs, saisie("debut", "12:00"), { corrige: p12 })).toBe("Il y a déjà un début de journée le lundi 14/12, à 7:00 : corrige plutôt ce pointage.");
    // Un pointage annulé ne compte pas
    const annul = { id: "annul-d7", type: "annulation", annule: "d7", jour: J, source: "admin", motif: "pointé par erreur", par: "adm" };
    expect(err([...docs, annul], saisie("debut", "6:00"))).toBe("");
    // Nuit : la fin d'après minuit appartient à la journée de la veille ; le matin, une nouvelle journée
    const nuit = [pt("debut", J, "20:00", { lieu: "depot-kerlys" }), pt("fin", "2026-12-15", "4:00", { lieu: "depot-kerlys" })];
    expect(err(nuit, saisie("fin", "3:00", "2026-12-15"))).toBe("Il y a déjà une fin de journée le lundi 14/12 : utilise « Corriger ».");
    expect(err(nuit, saisie("debut", "8:00", "2026-12-15"))).toBe("");
    // Saisie refusée par validerAjoutAdmin : rien à ajouter
    expect(err(docs, validerAjoutAdmin({ nature: "debut", date: J, heure: "6:00" }, now))).toBe("");
  });
  test("anciennes données en double (deux débuts, deux fins) : lisibles, et un 3e refusé", () => {
    const J = "2026-12-14";
    const doubles = [pt("debut", J, "7:00", { lieu: "depot-kerlys" }), pt("fin", J, "12:00"), pt("debut", J, "14:00"), pt("fin", J, "17:00")];
    const d = decembre(doubles);
    expect(jourDuDecompte(d, J)).toMatchObject({ minutes: 8 * 60, lieu: "Dépôt Kerlys", lieuFin: "" });
    expect(lignesDetail(doubles, d.analyse, J, [])).toHaveLength(4);
    expect(csvMois([{ prenom: "Paul", decompte: d }])).toContain("14/12/2026;Paul;7:00;17:00;12:00–14:00;8:00;8,00;Dépôt Kerlys;;");
    const v = validerAjoutAdmin({ nature: "debut", date: J, heure: "6:00", lieu: "depot-kerlys" }, now);
    expect(erreurUniciteAdmin(doubles, v, { maintenantMs: now })).toBe("Il y a déjà un début de journée le lundi 14/12 : utilise « Corriger ».");
  });
  test("deux fins en double : corriger l'une renvoie à l'annulation de l'autre (pas de « Corriger » en boucle)", () => {
    const J = "2026-12-14";
    const f1 = pt("fin", J, "16:00", { id: "f1", lieu: "depot-kerlys" });
    const f2 = pt("fin", J, "16:01", { id: "f2", lieu: "depot-kerlys" });
    const docs = [pt("debut", J, "7:00", { id: "d7", lieu: "depot-kerlys" }), f1, f2];
    const v = validerAjoutAdmin({ nature: "fin", date: J, heure: "16:30", lieu: "depot-kerlys" }, now);
    const err = (corrige) => erreurUniciteAdmin(docs, v, { corrige, maintenantMs: now });
    expect(err(f1)).toBe("Il y a déjà une fin de journée le lundi 14/12, à 16:01 : annule d'abord ce pointage, puis recommence la correction.");
    expect(err(f2)).toBe("Il y a déjà une fin de journée le lundi 14/12, à 16:00 : annule d'abord ce pointage, puis recommence la correction.");
    // Une fois l'une annulée, l'autre se corrige
    const annul = { id: "annul-f2", type: "annulation", annule: "f2", jour: J, source: "admin", motif: "doublon, AB", par: "adm" };
    expect(erreurUniciteAdmin([...docs, annul], v, { corrige: f1, maintenantMs: now })).toBe("");
  });
  test("ajout : exactement les champs permis par le cas 3", () => {
    const v = validerAjoutAdmin({ ...ok, nature: "debut", heure: "7:00", lieu: "derogation", motifDerogation: "autre", motifDerogationTexte: "rdv banque" }, now);
    const d = documentAjout(v, "adm", fb);
    expect(Object.keys(d).sort()).toEqual(["creeLe", "heure", "jour", "lieu", "motif", "motifDerogation", "motifDerogationTexte", "nature", "par", "source", "type"]);
    expect(d).toMatchObject({ type: "entree", nature: "debut", heure: { ms: A("2026-12-14", "7:00") }, jour: "2026-12-14", source: "admin", par: "adm", creeLe: "serveur" });
    const c = documentAjout(validerAjoutAdmin(ok, now), "adm", fb, "x1");
    expect(Object.keys(c).sort()).toEqual(["creeLe", "heure", "jour", "lieu", "motif", "nature", "par", "remplace", "source", "type"]);
    expect(c.remplace).toBe("x1");
    const permis = ["type", "nature", "heure", "jour", "lieu", "motifDerogation", "motifDerogationTexte", "source", "motif", "remplace", "par", "creeLe"];
    [d, c].forEach((x) => expect(Object.keys(x).every((k) => permis.includes(k))).toBe(true));
    // Sans motif : la clé motif n'est pas écrite (jamais de chaîne vide)
    const sans = documentAjout(validerAjoutAdmin({ ...ok, motif: " " }, now), "adm", fb);
    expect(Object.keys(sans).sort()).toEqual(["creeLe", "heure", "jour", "lieu", "nature", "par", "source", "type"]);
    // Les documents respectent lieuOk() des règles : lieu sur un début ou une fin, jamais sur une pause
    const pause = documentAjout(validerAjoutAdmin({ ...ok, nature: "pause" }, now), "adm", fb);
    expect("lieu" in pause).toBe(false);
    const finDerog = documentAjout(validerAjoutAdmin({ ...ok, lieu: "derogation", motifDerogation: "chantier" }, now), "adm", fb);
    [d, c, sans, pause, finDerog].forEach((x) => expect(lieuOk(x)).toBe(true));
  });
  test("correction : sans motif, l'annulation porte « Corrigé par l'administrateur » ; avec un motif, le même pour les deux", () => {
    const p = { ...pt("fin", "2026-12-14", "16:00", { id: "x1" }), jour: "2026-12-14" };
    const sans = documentsCorrection(p, validerAjoutAdmin({ ...ok, motif: "" }, now), "adm", fb);
    expect(sans.annulation).toEqual({ type: "annulation", annule: "x1", jour: "2026-12-14", source: "admin",
      motif: "Corrigé par l'administrateur", par: "adm", creeLe: "serveur" });
    expect(MOTIF_CORRECTION).toBe("Corrigé par l'administrateur");
    expect(motifAdminOk(MOTIF_CORRECTION)).toBe(true);   // motifOk(motif, 5) du cas 4
    expect(Object.keys(sans.ajout).sort()).toEqual(["creeLe", "heure", "jour", "lieu", "nature", "par", "remplace", "source", "type"]);
    expect(sans.ajout.remplace).toBe("x1");
    const avec = documentsCorrection(p, validerAjoutAdmin({ ...ok, motif: " parti à 16:00, AB " }, now), "adm", fb);
    expect(avec.annulation.motif).toBe("parti à 16:00, AB");
    expect(avec.ajout).toMatchObject({ motif: "parti à 16:00, AB", remplace: "x1" });
  });
  test("correction avec un motif de 1 à 4 caractères : l'annulation reste valide pour le cas 4, l'ajout garde le motif", () => {
    const p = { ...pt("fin", "2026-12-14", "16:00", { id: "x1" }), jour: "2026-12-14" };
    ["x", "AB", "RAS", "abcd", " tél "].forEach((m) => {
      const v = validerAjoutAdmin({ ...ok, motif: m }, now);
      expect(v.ok).toBe(true);
      const c = documentsCorrection(p, v, "adm", fb);
      expect(c.annulation.motif).toBe(`Corrigé par l'administrateur : ${m.trim()}`);
      expect(motifAdminOk(c.annulation.motif)).toBe(true);   // motifOk(motif, 5) du cas 4
      expect(c.ajout.motif).toBe(m.trim());                   // cas 3 : 1 caractère suffit
    });
    // 5 caractères ou plus : repris tel quel ; vide ou espaces : le texte seul
    expect(motifAnnulationCorrection("vu ok")).toBe("vu ok");
    expect(motifAnnulationCorrection("  ")).toBe(MOTIF_CORRECTION);
    expect(motifAnnulationCorrection(undefined)).toBe(MOTIF_CORRECTION);
    expect(motifAdminOk(motifAnnulationCorrection("a".repeat(300)))).toBe(true);
  });
  test("annulation : id annul-<id>, champ jour du pointage visé, exactement les champs du cas 4", () => {
    const p = { ...pt("fin", "2026-12-14", "16:00", { id: "x1" }), jour: "2026-12-14" };
    const d = documentAnnulation(p, "  doublon, AB ", "adm", fb);
    expect(d).toEqual({ type: "annulation", annule: "x1", jour: "2026-12-14", source: "admin", motif: "doublon, AB", par: "adm", creeLe: "serveur" });
    expect(idAnnulation("x1")).toBe("annul-x1");
    expect(annulable(p)).toBe(true);
    expect(annulable({ ...p, annule: true })).toBe(false);
    expect(annulable({ ...p, jour: undefined })).toBe(false);
    expect(annulable({ id: "annul-x1", type: "annulation", jour: "2026-12-14" })).toBe(false);
  });
  test("nature proposée pour corriger un pointage ancien sans nature", () => {
    expect(natureParDefaut({ type: "entree", lieu: "depot-kerlys" })).toBe("debut");
    expect(natureParDefaut({ type: "entree" })).toBe("reprise");
    expect(natureParDefaut({ type: "sortie" })).toBe("pause");
    expect(natureParDefaut({ type: "sortie", nature: "fin" })).toBe("fin");
  });
});

describe("export CSV", () => {
  const lignes = (texte) => texte.replace(/^﻿/, "").split("\r\n").filter(Boolean);
  test("BOM, « ; », une ligne par jour, total par semaine et du mois", () => {
    const docs = [...huitHeures("2026-12-07"), ...journee("2026-12-08", "7:00", "12:00", "12:30", "16:00", { lieu: "derogation", motifDerogation: "cfa" })];
    const t = csvMois([{ prenom: "Paul", decompte: decembre(docs) }]);
    expect(t.startsWith("﻿")).toBe(true);
    const l = lignes(t);
    expect(l[0]).toBe(ENTETE_CSV.join(";"));
    expect(l).toHaveLength(1 + 31 + 5 + 1);
    expect(l[1]).toBe("01/12/2026;Paul;;;;0:00;0,00;;;;;;;;");
    expect(l).toContain("07/12/2026;Paul;7:00;16:00;12:00–13:00;8:00;8,00;Dépôt Kerlys;;;;;;;");
    expect(l).toContain("08/12/2026;Paul;7:00;16:00;12:00–12:30;8:30;8,50;Dérogation;CFA;dérogation;;;;;");
    expect(l).toContain("25/12/2026;Paul;;;;0:00;0,00;;;;;Noël;;;");
    expect(l).toContain("Total semaine du lun. 30/11 au dim. 6/12 (semaine entière);Paul;;;;0:00;0,00;;;;;;0:00;;");
    expect(l).toContain("Total semaine du lun. 7/12 au dim. 13/12;Paul;;;;16:30;16,50;;;;;;0:00;;");
    expect(l[l.length - 1]).toBe("Total décembre 2026;Paul;;;;16:30;16,50;;;;2 jours travaillés;;0:00;;");
    expect(l).toContain("Total semaine du lun. 28/12 au dim. 3/1 (semaine entière);Paul;;;;0:00;0,00;;;;;;compté en janvier 2027;;");
  });
  test("tous les salariés à la suite, nom du fichier", () => {
    const t = csvMois([{ prenom: "Paul", decompte: decembre([]) }, { prenom: "Alice", decompte: decembre([]) }]);
    expect(lignes(t)).toHaveLength(1 + 2 * 37);
    expect(nomFichierCsv("2026-12", "s01")).toBe("pointage-2026-12-s01.csv");
    expect(nomFichierCsv("2026-12")).toBe("pointage-2026-12-tous.csv");
  });
  test("cellules : guillemets, retours à la ligne, formules neutralisées", () => {
    expect(cellule("a;b")).toBe('"a;b"');
    expect(cellule('dit "non"')).toBe('"dit ""non"""');
    expect(cellule("ligne 1\nligne 2")).toBe("ligne 1 ligne 2");
    expect(cellule("=SOMME(A1)")).toBe("'=SOMME(A1)");
    expect(cellule("-2")).toBe("'-2");
    expect(cellule(null)).toBe("");
  });
  test("durées en h:min et en décimal, minutes exactes jusqu'à l'export", () => {
    expect(hmin(473)).toBe("7:53");
    expect(decimal(473)).toBe("7,88");
    expect(hmin(0.4)).toBe("0:00");
    expect(decimal(2 * 60 + 30)).toBe("2,50");
  });
});

// Garde-fou : l'heure de Martinique (UTC-4) sert au jour écrit dans le document
test("21:30 en Martinique reste le jour même", () => {
  expect(validerAjoutAdmin({ nature: "fin", date: "2026-12-14", heure: "21:30", motif: "papier, AB", lieu: "depot-kerlys" }, A("2026-12-15", "0:30")).champs.jour).toBe("2026-12-14");
  expect(A("2026-12-14", "21:30") - A("2026-12-14", "0:00")).toBe(21 * HEURE + 30 * MINUTE);
});

// ── Absences RH (admin) ─────────────────────────────────────────────────────
describe("absences RH dans le décompte", () => {
  // Document Firestore d'une absence (par l'admin)
  const absDoc = (id, nature, du, au, debut = "matin", fin = "soir", extra = {}) => ({
    id, type: "absence", nature, du, au, debut, fin, par: "adm", ...extra,
  });
  const actives = (docs) => preparerAbsences(docs).actives;
  const lignes = (texte) => texte.replace(/^\uFEFF/, "").split("\r\n").filter(Boolean);

  test("indispos : les copies rh- sont ignorées, une ancienne indispo « Maladie » est toujours lue", () => {
    const i = [
      { id: "rh-a1", techNom: "Paul", dateDebut: "2026-12-14", dateFin: "2026-12-18", motif: "Absent" },
      { id: "i1", techNom: "Paul", dateDebut: "2026-12-17", dateFin: "2026-12-17", motif: "Maladie" },
    ];
    expect(absenceDuJour(i, "Paul", "2026-12-15")).toBe("");
    expect(absenceDuJour(i, "Paul", "2026-12-17")).toBe("Maladie");
    expect(indispoDuJour(i, "Paul", "2026-12-17").id).toBe("i1");
    expect(indispoDuJour(i, "Paul", "2026-12-15")).toBeNull();
  });

  test("grille : le libellé RH l'emporte sur l'indispo, jours d'absence, heures inchangées", () => {
    const docs = ["2026-12-14", "2026-12-15", "2026-12-16"].flatMap((j) => journee(j, "7:00", "12:00", "12:30", "17:30"));
    const absences = actives([
      absDoc("c1", "conges", "2026-12-17", "2026-12-18"),
      absDoc("j1", "justifiee", "2026-12-22", "2026-12-22", "matin", "midi", { payee: true }),
    ]);
    const indispos = [
      { id: "i1", techNom: "Paul", dateDebut: "2026-12-17", dateFin: "2026-12-17", motif: "Congé" },
      { id: "i2", techNom: "Paul", dateDebut: "2026-12-23", dateFin: "2026-12-23", motif: "Congé" },
    ];
    const sans = decembre(docs);
    const d = decembre(docs, { absences, indispos });
    expect(jourDuDecompte(d, "2026-12-17")).toMatchObject({
      absence: "Congés", absenceRh: "Congés", absencePlanning: "Congé", couvert: "journee", joursAbsence: 1, ouvre: true,
    });
    expect(jourDuDecompte(d, "2026-12-22")).toMatchObject({ absence: "Absence justifiée (matin)", couvert: "partiel", joursAbsence: 0.5 });
    expect(jourDuDecompte(d, "2026-12-23")).toMatchObject({ absence: "Congé (planning)", absenceRh: "", couvert: "", joursAbsence: 0 });
    expect(jourDuDecompte(d, "2026-12-19")).toMatchObject({ couvert: "", ouvre: false, joursAbsence: 0 });
    // Une absence n'est pas du temps de travail : heures, seuil du contrat et jours travaillés inchangés
    const s = d.semaines[2];
    expect(s.minutes).toBe(30 * 60);
    expect(s.auDela).toBe(0);
    expect(s.absences.parNature.conges).toBe(2);
    expect(s.absences.total).toBe(2);
    expect([d.minutesMois, d.joursTravailles, d.auDelaMois]).toEqual([sans.minutesMois, sans.joursTravailles, sans.auDelaMois]);
    expect(d.semaines.map((x) => x.auDela)).toEqual(sans.semaines.map((x) => x.auDela));
    expect(d.absencesMois).toEqual({ parNature: { conges: 2, maladie: 0, justifiee: 0.5, injustifiee: 0 }, total: 2.5 });
    expect(d.absencesDuMois.map((a) => [a.id, a.joursMois])).toEqual([["c1", 2], ["j1", 0.5]]);
  });

  test("absence sur deux mois : chaque mois ne compte que ses jours", () => {
    const absences = actives([absDoc("c1", "conges", "2026-12-28", "2027-01-08")]);
    const now = A("2027-01-20", "12:00");
    const dec = decompteMois({ docs: [], mois: "2026-12", maintenantMs: now, ...paul, absences });
    const jan = decompteMois({ docs: [], mois: "2027-01", maintenantMs: now, ...paul, absences });
    expect(dec.absencesMois.total).toBe(4);
    expect(jan.absencesMois.total).toBe(5);
    expect(dec.absencesDuMois[0].joursMois).toBe(4);
    // La semaine à cheval porte sur la semaine entière (28/12 → 3/1 : 4 jours, le 1/01 est férié)
    expect(dec.semaines[4].absences.total).toBe(4);
  });

  describe("à vérifier", () => {
    const docs = [
      ...huitHeures("2026-12-01"),
      ...huitHeures("2026-12-02"),
      pt("debut", "2026-12-03", "7:00", { id: "p-annule", lieu: "depot-kerlys" }),
      { id: "annul-p-annule", type: "annulation", annule: "p-annule", jour: "2026-12-03", source: "admin", motif: "pointé par erreur", par: "adm" },
      ...["2026-12-15", "2026-12-16", "2026-12-17", "2026-12-18"].flatMap((j) => huitHeures(j)),
    ];
    const absences = actives([
      absDoc("r1", "conges", "2026-12-01", "2026-12-01"),
      absDoc("r2", "justifiee", "2026-12-02", "2026-12-02", "matin", "midi", { payee: true }),
      absDoc("r3", "conges", "2026-12-03", "2026-12-03"),
      absDoc("r4", "maladie", "2026-12-04", "2026-12-04"),
      absDoc("r5", "injustifiee", "2026-12-04", "2026-12-04"),
      absDoc("r6", "conges", "2026-12-11", "2026-12-11", "matin", "midi"),
      absDoc("r7", "conges", "2026-12-14", "2026-12-14"),
    ]);
    const indispos = [
      { id: "i1", techNom: "Paul", dateDebut: "2026-12-07", dateFin: "2026-12-07", motif: "Congé" },
      { id: "i2", techNom: "Paul", dateDebut: "2026-12-08", dateFin: "2026-12-08", motif: "Jour férié" },
      { id: "rh-r7", techNom: "Paul", dateDebut: "2026-12-14", dateFin: "2026-12-14", motif: "Absent" },
    ];
    const bons = [
      { id: "b1", techNom: "Paul", datePrevue: "2026-12-10", statut: "planifié" },
      { id: "b2", techNom: "Paul", datePrevue: "2026-12-14", statut: "planifié" },
    ];
    const cas = (extra) => decembre(docs, { absences, indispos, bons, ...extra }).aVerifier.map((a) => [a.jour, a.code, a.texte]);

    test("pointé pendant une absence, deux absences, planning, ni pointage ni absence, demi-journée, bons", () => {
      expect(cas({ premierJour: "2026-12-01" })).toEqual([
        ["2026-12-01", "absence", "Heures pointées pendant une absence (Congés)"],
        ["2026-12-04", "absence", "Deux absences le même jour : annule celle en trop"],
        ["2026-12-07", "planning", "Au planning : « Congé », ni pointage ni absence notée"],
        ["2026-12-09", "manque", "Ni pointage ni absence"],
        ["2026-12-10", "manque", "Ni pointage ni absence · 1 bon prévu"],
        ["2026-12-11", "manque", "Demi-journée d'absence notée, aucun pointage"],
      ]);
    });
    test("rien avant le 1er pointage, ni sans 1er pointage connu", () => {
      expect(cas({ premierJour: "2026-12-10" }).filter((c) => ["planning", "manque"].includes(c[1])).map((c) => c[0]))
        .toEqual(["2026-12-10", "2026-12-11"]);
      expect(cas({}).filter((c) => ["planning", "manque"].includes(c[1]))).toEqual([]);
      // Sans 1er pointage, la ligne « bons » d'avant reste ; pas un jour d'absence RH (14/12)
      expect(cas({})).toContainEqual(["2026-12-10", "bons", "1 bon, aucun pointage"]);
      expect(cas({}).some((c) => c[0] === "2026-12-14")).toBe(false);
    });
    test("jamais le week-end, un jour férié ni aujourd'hui", () => {
      const d = decompteMois({ docs: [], mois: "2026-12", maintenantMs: A("2026-12-29", "10:00"), ...paul, premierJour: "2026-12-01" });
      const jours = d.aVerifier.filter((a) => a.code === "manque").map((a) => a.jour);
      expect(jours).toHaveLength(19);
      expect(jours).toContain("2026-12-24");
      expect(jours).toContain("2026-12-28");
      ["2026-12-05", "2026-12-06", "2026-12-25", "2026-12-26", "2026-12-29"].forEach((j) => expect(jours).not.toContain(j));
    });
    test("demi-journée d'absence et pointage : pas signalé ; pointage annulé : pas signalé", () => {
      const c = cas({ premierJour: "2026-12-01" });
      expect(c.some((x) => x[0] === "2026-12-02")).toBe(false);
      expect(c.some((x) => x[0] === "2026-12-03")).toBe(false);
    });
    test("demi-journée notée un jour d'ancienne indispo, sans pointage : l'autre demi-journée est signalée", () => {
      const abs = actives([absDoc("m1", "conges", "2026-12-10", "2026-12-10", "matin", "midi"),
        absDoc("m2", "conges", "2026-12-11", "2026-12-11", "matin", "midi")]);
      const ind = [
        { id: "i1", techNom: "Paul", dateDebut: "2026-12-10", dateFin: "2026-12-10", motif: "Congé" },
        { id: "i2", techNom: "Paul", dateDebut: "2026-12-11", dateFin: "2026-12-11", motif: "Jour férié" },
      ];
      const v = decembre([], { absences: abs, indispos: ind, premierJour: "2026-12-01" }).aVerifier
        .filter((a) => a.jour >= "2026-12-10" && a.jour <= "2026-12-11").map((a) => [a.jour, a.code, a.texte]);
      // « Jour férié » au planning (fermeture) : rien à noter
      expect(v).toEqual([["2026-12-10", "manque", "Demi-journée d'absence notée, aucun pointage"]]);
    });
    test("après la date de sortie : plus de jour sans pointage signalé", () => {
      const jours = (extra) => decompteMois({ docs: [], mois: "2026-12", maintenantMs: A("2026-12-29", "10:00"), ...paul, premierJour: "2026-12-01", ...extra })
        .aVerifier.filter((a) => a.code === "manque").map((a) => a.jour);
      expect(jours({ dateSortie: "2026-12-04" })).toEqual(["2026-12-01", "2026-12-02", "2026-12-03", "2026-12-04"]);
      expect(jours({})).toHaveLength(19);
    });
  });

  test("1er pointage non annulé : un essai annulé ne compte pas ; dernier jour d'un lot incomplet pas jugé", () => {
    const essai = pt("debut", "2026-12-09", "7:00", { id: "e1", lieu: "depot-kerlys" });
    const annul = { id: "annul-e1", type: "annulation", annule: "e1", jour: "2026-12-09", source: "admin", motif: "essai" };
    const vrai = pt("debut", "2026-12-14", "7:00", { id: "v1", lieu: "depot-kerlys" });
    expect(premierJourPointe([essai, annul, vrai], true)).toEqual({ jour: "2026-12-14", suite: null });
    expect(premierJourPointe([essai, annul], true)).toEqual({ jour: null, suite: null });
    expect(premierJourPointe([], true)).toEqual({ jour: null, suite: null });
    // Lot plein : le dernier jour lu peut manquer d'une annulation, on relit à partir de lui
    expect(premierJourPointe([essai, annul, vrai], false)).toEqual({ jour: null, suite: "2026-12-14" });
    expect(premierJourPointe([essai], false)).toEqual({ jour: null, suite: "2026-12-09" });
    expect(premierJourPointe([essai, vrai], false)).toEqual({ jour: "2026-12-09", suite: null });
  });

  test("moyenne sur 12 semaines : les semaines d'absence sont neutres", () => {
    const docs = [];
    const conges = ["2026-11-30", "2026-12-07"];
    // 10 semaines de 50 h (5 jours de 10 h) et 2 semaines de congés, jusqu'à celle du 14/12
    for (let lundi = "2026-09-28"; lundi <= "2026-12-14"; lundi = ajouterJours(lundi, 7)) {
      if (conges.includes(lundi)) continue;
      for (let i = 0; i < 5; i++) docs.push(...journee(ajouterJours(lundi, i), "7:00", "12:00", "12:30", "17:30"));
    }
    const ctx = { historiqueDu: "2026-09-13", premierJour: "2026-09-28" };
    // Sans les absences notées : 500 h / 12 = 41 h 40, pas d'alerte
    expect(decembre(docs, ctx).semaines[2].moyenne12).toBeCloseTo(500 * 60 / 12);
    const absences = actives([absDoc("c1", "conges", "2026-11-30", "2026-12-11")]);
    const s = decembre(docs, { ...ctx, absences }).semaines[2];
    expect(s.moyenne12).toBe(50 * 60);
    expect(s.moyenneSemaines).toBe(10);
    expect(s.alertes).toContain("Plus de 44 h de moyenne sur 12 semaines (50 h)");
    // Absent presque tout le temps : pas de moyenne
    const longue = actives([absDoc("m1", "maladie", "2026-09-28", "2026-12-18")]);
    expect(decembre(docs, { ...ctx, absences: longue }).semaines[2].moyenne12).toBeNull();
  });

  test("congés payés et heures au-delà du contrat (Cass. soc. 10/09/2025) : signalés, pas comptés", () => {
    const docs = ["2026-12-14", "2026-12-15", "2026-12-16"].flatMap((j) => journee(j, "7:00", "12:00", "12:30", "17:30"));
    const conges = actives([absDoc("c1", "conges", "2026-12-17", "2026-12-18")]);
    const s = decembre(docs, { absences: conges }).semaines[2];
    expect([s.minutes, s.auDela, s.supConges]).toEqual([30 * 60, 0, true]);
    // 30 h + 1 jour de congés (7 h) = 37 h > 35 h : signalé ; sans congés, ou autre absence : non
    expect(decembre(docs, { absences: actives([absDoc("c1", "conges", "2026-12-17", "2026-12-17")]) }).semaines[2].supConges).toBe(true);
    expect(decembre(docs).semaines[2].supConges).toBe(false);
    expect(decembre(docs, { absences: actives([absDoc("m1", "maladie", "2026-12-17", "2026-12-18")]) }).semaines[2].supConges).toBe(false);
    expect(decembre(docs.slice(0, 4), { absences: conges }).semaines[2].supConges).toBe(false);
  });

  test("état du jour : absent sans pointage, ou pointé avec « absence notée »", () => {
    const J = "2026-12-14";
    const now = A(J, "9:00");
    const occ = occupationDuJour(actives([absDoc("c1", "conges", "2026-12-14", "2026-12-18")]), J);
    expect(etatDuJour(analyser([], { maintenantMs: now }), now, occ)).toMatchObject({
      etat: "absent", texte: "Absent jusqu'au ven. 18/12", absenceNotee: false, minutes: 0,
    });
    const docs = [pt("debut", J, "7:00", { lieu: "depot-kerlys" })];
    expect(etatDuJour(analyser(docs, { maintenantMs: now }), now, occ)).toMatchObject({ etat: "en-poste", texte: "En poste depuis 7:00", absenceNotee: true });
    expect(etatDuJour(analyser([], { maintenantMs: now }), now)).toMatchObject({ etat: "pas-commence", absenceNotee: false });
  });

  test("état du jour, demi-journée : absent seulement pendant la demi-journée notée", () => {
    const J = "2026-12-14";
    const apresMidi = occupationDuJour(actives([absDoc("c1", "conges", J, J, "apres-midi", "soir")]), J);
    const matin = occupationDuJour(actives([absDoc("c2", "conges", J, J, "matin", "midi")]), J);
    const etat = (docs, hhmm, occ) => etatDuJour(analyser(docs, { maintenantMs: A(J, hhmm) }), A(J, hhmm), occ);
    // Congés l'après-midi : le matin, il doit venir
    expect(etat([], "10:00", apresMidi)).toMatchObject({ etat: "pas-commence", texte: "Pas encore commencé · absent l'après-midi" });
    expect(etat([], "13:00", apresMidi)).toMatchObject({ etat: "absent", texte: "Absent l'après-midi" });
    // Congés le matin : l'après-midi, il doit venir
    expect(etat([], "11:59", matin)).toMatchObject({ etat: "absent", texte: "Absent le matin" });
    expect(etat([], "14:00", matin)).toMatchObject({ etat: "pas-commence", texte: "Pas encore commencé · absent le matin" });
    // Matin travaillé, après-midi en congés : normal, pas d'« absence notée »
    const matinee = [pt("debut", J, "7:00", { lieu: "depot-kerlys" }), pt("fin", J, "12:05")];
    expect(etat(matinee, "15:00", apresMidi)).toMatchObject({ etat: "terminee", absenceNotee: false });
    expect(etat(matinee.slice(0, 1), "10:00", apresMidi)).toMatchObject({ etat: "en-poste", absenceNotee: false });
    // Toujours au travail pendant les congés, ou revenu de pause l'après-midi : signalé
    expect(etat(matinee.slice(0, 1), "13:00", apresMidi)).toMatchObject({ etat: "en-poste", absenceNotee: true });
    const reprise = [pt("debut", J, "7:00", { lieu: "depot-kerlys" }), pt("pause", J, "11:00"), pt("reprise", J, "13:00"), pt("fin", J, "15:00")];
    expect(etat(reprise, "16:00", apresMidi)).toMatchObject({ etat: "terminee", absenceNotee: true });
    // Arrivé l'après-midi après des congés le matin : normal
    expect(etat([pt("debut", J, "13:00", { lieu: "depot-kerlys" })], "14:00", matin)).toMatchObject({ etat: "en-poste", absenceNotee: false });
  });

  test("bons pendant une absence : « Equipe » et bons terminés exclus, bon de 2 jours compté", () => {
    const bons = [
      { id: "b1", techNom: "Paul", datePrevue: "2026-12-15", statut: "planifié" },
      { id: "b2", techNom: "Equipe", datePrevue: "2026-12-15", statut: "planifié" },
      { id: "b3", techNom: "Paul", datePrevue: "2026-12-16", statut: "terminé" },
      { id: "b4", techNom: "paul ", datePrevue: "2026-12-12", dateFinPrevue: "2026-12-14", statut: "planifié" },
      { id: "b5", techNom: "Paul", datePrevue: "2026-12-17" },
      { id: "b6", techNom: "Paul", datePrevue: "2026-12-21", statut: "planifié" },
      { id: "b7", techNom: "Bruno", datePrevue: "2026-12-15", statut: "planifié" },
    ];
    expect(bonsPendantAbsence(bons, "Paul Antoine", { du: "2026-12-14", au: "2026-12-18" }))
      .toEqual({ nb: 3, jours: ["2026-12-14", "2026-12-15", "2026-12-17"] });
    expect(bonsPendantAbsence(bons, "", { du: "2026-12-14", au: "2026-12-18" })).toEqual({ nb: 0, jours: [] });
  });

  test("CSV : 15 colonnes, jours d'absence par jour, semaine et mois, une ligne par absence", () => {
    const absences = actives([
      absDoc("a1", "maladie", "2026-12-07", "2026-12-11"),
      absDoc("a2", "justifiee", "2026-12-04", "2026-12-04", "matin", "midi", { payee: false, note: "Convocation administrative" }),
      absDoc("a3", "conges", "2026-12-14", "2026-12-16", "apres-midi", "midi"),
      absDoc("a4", "conges", "2026-12-21", "2026-12-21"),
      { id: "annul-a4", type: "annulation", annule: "a4", motif: "saisie en double" },
    ]);
    const indispos = [{ id: "rh-zz", techNom: "Paul", dateDebut: "2026-12-22", dateFin: "2026-12-22", motif: "Absent" }];
    const t = csvMois([{ prenom: "Paul", decompte: decembre([], { absences, indispos }) }]);
    const l = lignes(t);
    expect(ENTETE_CSV).toHaveLength(15);
    expect(ENTETE_CSV[13]).toBe("Absence (jours ouvrés)");
    expect(ENTETE_CSV[14]).toBe("Lieu de fin");
    expect(l.every((x) => x.split(";").length === 15)).toBe(true);
    expect(l).toHaveLength(1 + 31 + 5 + 1 + 3);
    expect(l).toContain("04/12/2026;Paul;;;;0:00;0,00;;;;;Absence justifiée (matin);;0,5;");
    expect(l).toContain("07/12/2026;Paul;;;;0:00;0,00;;;;;Arrêt maladie;;1;");
    expect(l).toContain("21/12/2026;Paul;;;;0:00;0,00;;;;;;;;");
    expect(l).toContain("22/12/2026;Paul;;;;0:00;0,00;;;;;;;;");
    expect(l).toContain("Total semaine du lun. 30/11 au dim. 6/12 (semaine entière);Paul;;;;0:00;0,00;;;;;Absence justifiée 0,5 j;0:00;0,5;");
    expect(l).toContain("Total semaine du lun. 7/12 au dim. 13/12;Paul;;;;0:00;0,00;;;;;Arrêt maladie 5 j;0:00;5;");
    expect(l).toContain("Total décembre 2026;Paul;;;;0:00;0,00;;;;0 jour travaillé;Congés 2 j · Arrêt maladie 5 j · Absence justifiée 0,5 j;0:00;7,5;");
    expect(l.slice(-3)).toEqual([
      "Absence le 04/12/2026 (matin);Paul;;;;;;;;;;Absence justifiée (non payée) · 0,5 j ouvré en décembre 2026;;0,5;",
      "Absence du 07/12/2026 au 11/12/2026;Paul;;;;;;;;;;Arrêt maladie · 5 j ouvrés en décembre 2026;;5;",
      "Absence du 14/12/2026 après-midi au 16/12/2026 matin;Paul;;;;;;;;;;Congés · 2 j ouvrés en décembre 2026;;2;",
    ]);
    // Jamais la note, ni les absences annulées, ni les copies rh-
    expect(t).not.toContain("Convocation");
    expect(t).not.toContain("21/12/2026;Paul;;;;;;");
    expect(t).not.toContain("Absent");
    // Un seul jour d'après-midi
    const pm = csvMois([{ prenom: "Paul", decompte: decembre([], { absences: actives([absDoc("x", "conges", "2026-12-15", "2026-12-15", "apres-midi", "soir")]) }) }]);
    expect(lignes(pm).pop()).toBe("Absence le 15/12/2026 (après-midi);Paul;;;;;;;;;;Congés · 0,5 j ouvré en décembre 2026;;0,5;");
  });
});
