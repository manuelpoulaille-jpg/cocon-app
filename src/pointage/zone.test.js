import {
  ZONES, OPTIONS_RELEVE, GARDE_RELEVE_MS, distanceM, statutPosition, statutErreur, controleActif, zoneDe, doitVerifier,
  lireCoordonnees, validerCoordonnees, validerRayon, moyenneMesures, verdictMesure, zonesPropres, documentConfig,
  resultatEnFile, documentZone, jourLimitePurge, aPurger, zonesParId, aVerifierZones, texteResultat, libelleDepot,
  TEXTE_VERIFICATION, MENTION_ZONE, AIDE_IPHONE, STATUTS_AIDE, noteValide, candidatZone, resultatPerime, libelleNatureZone,
} from "./zone";
import { verifierPosition, mesurerCentre, suivrePage } from "./position";
import { reglageZoneOk, resultatZoneOk, modifierZoneOk, supprimerZoneOk } from "./reglesZone.testutil";
import { instantMq } from "./tempsMq";

// Zones de test fictives (aucune coordonnée réelle de dépôt)
const KERLYS = { lat: 14.5, lng: -60.9, rayon: 150 };
const DILLON = { lat: 14.7, lng: -61.1, rayon: 200 };
const REGLAGE = { actif: true, zones: { "depot-kerlys": KERLYS, "depot-dillon3000": DILLON } };
const FB = { serveur: () => "serveur" };
const coords = (lat, lng, accuracy = 10) => ({ latitude: lat, longitude: lng, accuracy });
// Point à d mètres au nord d'un centre
const auNord = (c, d) => c.lat + d / 111195.08;

describe("distance (haversine)", () => {
  test("0 m sur place, ~111,2 km pour un degré de latitude, symétrique", () => {
    expect(distanceM(KERLYS, KERLYS)).toBe(0);
    expect(distanceM({ lat: 14, lng: -61 }, { lat: 15, lng: -61 })).toBeCloseTo(111195, -1);
    const a = { lat: 14.5, lng: -60.9 };
    const b = { lat: 14.501, lng: -60.901 };
    expect(distanceM(a, b)).toBeCloseTo(distanceM(b, a), 6);
    // 0,001° de longitude à 14,5° de latitude : ~107,6 m
    expect(distanceM(a, { lat: 14.5, lng: -60.899 })).toBeCloseTo(107.65, 0);
  });
});

describe("statut d'un relevé", () => {
  test("dans la zone jusqu'au rayon compris, hors zone au-delà", () => {
    expect(statutPosition(coords(auNord(KERLYS, 100), KERLYS.lng), KERLYS)).toBe("dans");
    expect(statutPosition(coords(auNord(KERLYS, 149.5), KERLYS.lng), KERLYS)).toBe("dans");
    expect(statutPosition(coords(auNord(KERLYS, 151), KERLYS.lng), KERLYS)).toBe("hors");
    expect(statutPosition(coords(14.6, -61.0), KERLYS)).toBe("hors");
    // distance exactement égale au rayon : dans
    const p = { lat: 14.5012, lng: -60.9007 };
    expect(statutPosition(coords(p.lat, p.lng), { ...KERLYS, rayon: distanceM(p, KERLYS) })).toBe("dans");
  });
  test("précision de plus de 150 m : imprécise, même au centre", () => {
    expect(statutPosition(coords(KERLYS.lat, KERLYS.lng, 150), KERLYS)).toBe("dans");
    expect(statutPosition(coords(KERLYS.lat, KERLYS.lng, 150.5), KERLYS)).toBe("incertain");
    expect(statutPosition(coords(KERLYS.lat, KERLYS.lng, NaN), KERLYS)).toBe("incertain");
    expect(statutPosition({ latitude: KERLYS.lat, longitude: KERLYS.lng }, KERLYS)).toBe("incertain");
  });
  test("position absente ou zone invalide : indisponible", () => {
    expect(statutPosition(null, KERLYS)).toBe("indispo");
    expect(statutPosition(coords(NaN, -60.9), KERLYS)).toBe("indispo");
    expect(statutPosition(coords(14.5, -60.9), null)).toBe("indispo");
    expect(statutPosition(coords(14.5, -60.9), { ...KERLYS, rayon: 10 })).toBe("indispo");
  });
  test("erreurs du téléphone : 1 = refus, le reste = indisponible", () => {
    expect(statutErreur({ code: 1 })).toBe("refus");
    expect(statutErreur({ code: 2 })).toBe("indispo");
    expect(statutErreur({ code: 3 })).toBe("indispo");
    expect(statutErreur(null)).toBe("indispo");
  });
});

describe("faut-il un relevé ?", () => {
  const item = { source: "app", nature: "debut", lieu: "depot-kerlys", jour: "2026-12-14" };
  const NOTE = "2026-12-01";
  test("oui : contrôle actif, technicien avec sa note remise, pointage direct d'un début ou d'une fin au dépôt réglé", () => {
    expect(doitVerifier({ config: REGLAGE, role: "technicien", item, noteLe: NOTE })).toBe(true);
    expect(doitVerifier({ config: REGLAGE, role: "technicien", item: { ...item, nature: "fin", lieu: "depot-dillon3000" }, noteLe: NOTE })).toBe(true);
    // note remise le jour même
    expect(doitVerifier({ config: REGLAGE, role: "technicien", item, noteLe: "2026-12-14" })).toBe(true);
  });
  test("non dans tous les autres cas", () => {
    const non = [
      { config: null, role: "technicien", item },
      { config: { ...REGLAGE, actif: false }, role: "technicien", item },
      { config: { ...REGLAGE, actif: "true" }, role: "technicien", item },
      { config: REGLAGE, role: "bureau", item },
      { config: REGLAGE, role: "admin", item },
      { config: REGLAGE, role: undefined, item },
      { config: REGLAGE, role: "technicien", item: { ...item, source: "oubli" } },
      { config: REGLAGE, role: "technicien", item: { ...item, source: "admin" } },
      { config: REGLAGE, role: "technicien", item: { ...item, nature: "pause", lieu: undefined } },
      { config: REGLAGE, role: "technicien", item: { ...item, nature: "reprise", lieu: undefined } },
      { config: REGLAGE, role: "technicien", item: { ...item, lieu: "derogation" } },
      { config: { actif: true, zones: { "depot-dillon3000": DILLON } }, role: "technicien", item },
      { config: { actif: true, zones: { "depot-kerlys": { ...KERLYS, lat: 48.8 } } }, role: "technicien", item },
      { config: REGLAGE, role: "technicien", item: null },
    ];
    non.forEach((c) => expect(doitVerifier({ noteLe: NOTE, ...c })).toBe(false));
  });
  test("non sans note d'information remise (ou remise après le jour du pointage), ni pour une fin appuyée pendant une pause", () => {
    [undefined, null, "", "2026-12-15", "14/12/2026", "2026-02-30", 20261201].forEach((noteLe) => {
      expect(doitVerifier({ config: REGLAGE, role: "technicien", item, noteLe })).toBe(false);
    });
    const fin = { ...item, nature: "fin" };
    expect(doitVerifier({ config: REGLAGE, role: "technicien", item: fin, noteLe: NOTE, pendantPause: true })).toBe(false);
    expect(doitVerifier({ config: REGLAGE, role: "technicien", item: fin, noteLe: NOTE, pendantPause: false })).toBe(true);
    expect(noteValide("2026-12-01", "2026-12-01")).toBe(true);
    expect(noteValide("2026-12-02", "2026-12-01")).toBe(false);
    expect(candidatZone(item)).toBe(true);
    expect(candidatZone({ ...item, lieu: "derogation" })).toBe(false);
  });
  test("réglage : actif seulement si true ; zone d'un dépôt seulement si complète et plausible", () => {
    expect(controleActif(REGLAGE)).toBe(true);
    expect(controleActif({ actif: 1 })).toBe(false);
    expect(zoneDe(REGLAGE, "depot-kerlys")).toEqual(KERLYS);
    expect(zoneDe(REGLAGE, "derogation")).toBeNull();
    expect(zoneDe({ zones: { "depot-kerlys": { lat: 14.5, lng: -60.9 } } }, "depot-kerlys")).toBeNull();
    expect(ZONES).toEqual(["depot-kerlys", "depot-dillon3000"]);
  });
});

describe("réglage des zones par l'admin", () => {
  test("« lat, lng » collé depuis Google Maps (valeurs fictives)", () => {
    expect(lireCoordonnees("14.55555, -60.88888")).toEqual({ ok: true, lat: 14.55555, lng: -60.88888 });
    expect(lireCoordonnees(" 14,55555, -60,88888 ")).toEqual({ ok: true, lat: 14.55555, lng: -60.88888 });
    expect(lireCoordonnees("14.55555 -60.88888")).toEqual({ ok: true, lat: 14.55555, lng: -60.88888 });
    expect(lireCoordonnees("(14.55555,-60.88888)")).toEqual({ ok: true, lat: 14.55555, lng: -60.88888 });
    expect(lireCoordonnees("14.6;-61")).toEqual({ ok: true, lat: 14.6, lng: -61 });
    // format français tapé à la main : virgule décimale, espace entre les deux nombres
    expect(lireCoordonnees("14,6 -61,0")).toEqual({ ok: true, lat: 14.6, lng: -61 });
    expect(lireCoordonnees("-60.88888, 14.55555")).toEqual({ ok: false, erreur: "Latitude et longitude inversées : la latitude (14,…) vient d'abord." });
    expect(lireCoordonnees("48.85, 2.35")).toEqual({ ok: false, erreur: "Ce point n'est pas en Martinique : vérifie le copier-coller." });
    expect(lireCoordonnees("14°36'N 61°03'W").ok).toBe(false);
    expect(lireCoordonnees("").erreur).toBe("Colle « latitude, longitude » copié de Google Maps (ex. 14.6, -61.0).");
  });
  test("contrôle de vraisemblance : Martinique (lat 14,3 à 14,95 ; lng −61,3 à −60,75), bornes comprises", () => {
    expect(validerCoordonnees(14.3, -61.3).ok).toBe(true);
    expect(validerCoordonnees(14.95, -60.75).ok).toBe(true);
    expect(validerCoordonnees(14.29, -61).ok).toBe(false);
    expect(validerCoordonnees(14.96, -61).ok).toBe(false);
    expect(validerCoordonnees(14.6, -61.31).ok).toBe(false);
    expect(validerCoordonnees(14.6, -60.74).ok).toBe(false);
    expect(validerCoordonnees("14.6", -61).erreur).toBe("Coordonnées illisibles.");
  });
  test("rayon : 50 à 500 m, entier", () => {
    expect(validerRayon("150")).toEqual({ ok: true, rayon: 150 });
    expect(validerRayon("50")).toEqual({ ok: true, rayon: 50 });
    expect(validerRayon("500")).toEqual({ ok: true, rayon: 500 });
    expect(validerRayon("120,4")).toEqual({ ok: true, rayon: 120 });
    ["49", "501", "", "abc", null, undefined].forEach((v) => expect(validerRayon(v)).toEqual({ ok: false, erreur: "Rayon entre 50 et 500 m." }));
  });
  test("« Mesurer ici » : moyenne pondérée par la précision (1 / précision²), précision pondérée de même", () => {
    const m = moyenneMesures([
      { lat: 14.6, lng: -61.0, precision: 10 },
      { lat: 14.61, lng: -61.01, precision: 20 },
      { lat: NaN, lng: -61, precision: 5 },
      { lat: 14.6, lng: -61, precision: 0 },
    ]);
    expect(m.n).toBe(2);
    expect(m.lat).toBeCloseTo(14.602, 9);
    expect(m.lng).toBeCloseTo(-61.002, 9);
    expect(m.precision).toBeCloseTo(12, 9);
    // la précision ne diminue pas avec le nombre de relevés
    expect(moyenneMesures(Array(10).fill({ lat: 14.6, lng: -61, precision: 60 })).precision).toBeCloseTo(60, 9);
    expect(moyenneMesures([])).toBeNull();
    expect(moyenneMesures(null)).toBeNull();
  });
  test("« Mesurer ici » : refusée si la précision reste au-dessus de 50 m, ou sans relevé", () => {
    expect(verdictMesure({ lat: 14.6, lng: -61, precision: 8.4, n: 6 })).toEqual({ ok: true, lat: 14.6, lng: -61, precision: 8.4, n: 6 });
    expect(verdictMesure({ lat: 14.6, lng: -61, precision: 50, n: 3 }).ok).toBe(true);
    expect(verdictMesure({ lat: 14.6, lng: -61, precision: 61.2, n: 3 })).toEqual({
      ok: false, erreur: "Précision insuffisante (± 61 m, il faut 50 m au plus) : sors du bâtiment ou approche-toi d'une ouverture, puis recommence.",
    });
    expect(verdictMesure(null).erreur).toBe("Aucun relevé : vérifie que la localisation est activée, puis recommence.");
    expect(verdictMesure(null, { refus: true }).erreur).toBe("Localisation refusée par ce téléphone : autorise-la pour ce site, puis recommence.");
    expect(verdictMesure({ lat: 48.8, lng: 2.3, precision: 5, n: 3 }).ok).toBe(false);
  });
  test("document config/pointageZone : clés exactes, zones nettoyées, accepté par les règles", () => {
    const d = documentConfig({
      actif: true,
      zones: { "depot-kerlys": { lat: 14.50000012, lng: -60.9000004, rayon: 150.4 }, "depot-dillon3000": { lat: 48.8, lng: 2.3, rayon: 150 }, autre: KERLYS },
    }, "u-admin", FB);
    expect(d).toEqual({ actif: true, zones: { "depot-kerlys": { lat: 14.5, lng: -60.9, rayon: 150 } }, modifieLe: "serveur", par: "u-admin" });
    expect(reglageZoneOk(d, { role: "admin", uid: "u-admin" })).toBe(true);
    expect(documentConfig({ actif: "oui" }, "u-admin", FB)).toEqual({ actif: false, zones: {}, modifieLe: "serveur", par: "u-admin" });
    expect(zonesPropres(null)).toEqual({});
  });
});

describe("résultat d'un relevé", () => {
  test("en file : le statut et de quoi écrire le document, rien d'autre ; document aux clés exactes", () => {
    const r = { id: "p1", statut: "dans", lieu: "depot-kerlys", nature: "debut", jour: "2026-12-14", par: "u1", lat: 14.5, accuracy: 3, distance: 12 };
    expect(resultatEnFile(r)).toEqual({ id: "p1", statut: "dans", lieu: "depot-kerlys", nature: "debut", jour: "2026-12-14", par: "u1" });
    // 7 jours : au-delà, les règles le refuseraient, il sort de la file
    expect(resultatPerime(r, instantMq("2026-12-21", "23:00"))).toBe(false);
    expect(resultatPerime(r, instantMq("2026-12-22", "0:30"))).toBe(true);
    expect(resultatPerime({ ...r, jour: undefined }, instantMq("2026-12-14", "8:00"))).toBe(true);
    const d = documentZone(r, "u1", FB);
    expect(d).toEqual({ statut: "dans", lieu: "depot-kerlys", nature: "debut", jour: "2026-12-14", par: "u1", creeLe: "serveur" });
    expect(Object.keys(d).sort()).toEqual(["creeLe", "jour", "lieu", "nature", "par", "statut"]);
  });
  test("libellés de l'écran du technicien", () => {
    expect(TEXTE_VERIFICATION).toBe("📍 Vérification de la position…");
    expect(texteResultat("dans", "depot-kerlys")).toBe("📍 Au Dépôt Kerlys");
    expect(texteResultat("dans", "depot-dillon3000")).toBe("📍 Au Dépôt Dillon 3000");
    expect(texteResultat("hors", "depot-kerlys")).toBe("📍 Hors de la zone du Dépôt Kerlys : c'est signalé à la direction. Une erreur ? Préviens la direction.");
    expect(texteResultat("incertain", "depot-kerlys")).toBe("📍 Position imprécise : non vérifiée");
    expect(texteResultat("refus", "depot-kerlys")).toBe("📍 Position refusée : non vérifiée");
    expect(texteResultat("indispo", "depot-kerlys")).toBe("📍 Position indisponible");
    expect(AIDE_IPHONE).toBe("Sur iPhone : Réglages › Confidentialité et sécurité › Service de localisation › Sites Safari : « Lorsque l'app est active » et « Position exacte ».");
    expect(STATUTS_AIDE).toEqual(["refus", "incertain"]);
    expect(libelleNatureZone("fin")).toBe("Fin de journée");
    expect(MENTION_ZONE).toBe("Au début et à la fin de journée au dépôt, l'app vérifie une seule fois ta position. Seul le résultat (au dépôt ou non) est gardé, 2 mois.");
    expect(libelleDepot("x")).toBe("dépôt");
  });
});

describe("conservation : 2 mois", () => {
  test("limite = aujourd'hui en Martinique − 62 jours", () => {
    expect(jourLimitePurge(instantMq("2026-12-10", "10:00"))).toBe("2026-10-09");
    // 22:00 en Martinique = 02:00 UTC le lendemain : toujours le 10/12 en Martinique
    expect(jourLimitePurge(instantMq("2026-12-10", "22:00"))).toBe("2026-10-09");
    expect(jourLimitePurge(instantMq("2027-03-01", "8:00"))).toBe("2026-12-29");
  });
  test("seuls les résultats d'avant la limite sont supprimés", () => {
    const docs = [{ id: "a", jour: "2026-10-08" }, { id: "b", jour: "2026-10-09" }, { id: "c", jour: "2026-12-10" }, { id: "d" }];
    expect(aPurger(docs, instantMq("2026-12-10", "10:00")).map((d) => d.id)).toEqual(["a"]);
    expect(aPurger(null, 0)).toEqual([]);
  });
});

describe("« À vérifier » (admin)", () => {
  const ms = instantMq("2026-12-07", "7:02");
  const pointages = [{ id: "p1", type: "entree", nature: "debut", ms }, { id: "p2", type: "sortie", nature: "fin", ms: instantMq("2026-12-08", "16:00"), annule: true }];
  const ctx = { premier: "2026-12-01", dernier: "2026-12-31", auj: "2026-12-14", pointages };
  test("chaque pointage hors zone ; pas celui d'un pointage annulé par l'admin", () => {
    const l = aVerifierZones([
      { id: "p1", statut: "hors", lieu: "depot-kerlys", nature: "debut", jour: "2026-12-07" },
      { id: "p2", statut: "hors", lieu: "depot-dillon3000", nature: "fin", jour: "2026-12-08" },   // pointage annulé
      { id: "px", statut: "hors", lieu: "depot-dillon3000", nature: "fin", jour: "2026-12-09" },
      { id: "p3", statut: "dans", lieu: "depot-kerlys", nature: "debut", jour: "2026-12-09" },
      { id: "p4", statut: "hors", lieu: "depot-kerlys", nature: "debut", jour: "2026-11-30" },   // autre mois
      { id: "p5", statut: "hors", lieu: "depot-kerlys", nature: "debut", jour: "2026-12-15" },   // après aujourd'hui
    ], ctx);
    expect(l).toEqual([
      { jour: "2026-12-07", code: "zone", texte: "Début de journée 7:02 : hors de la zone du Dépôt Kerlys" },
      { jour: "2026-12-09", code: "zone", texte: "Fin de journée : hors de la zone du Dépôt Dillon 3000" },
    ]);
  });
  test("les non-vérifications d'un pointage annulé ne comptent pas", () => {
    const z = (id, statut, jour) => ({ id, statut, lieu: "depot-kerlys", nature: "fin", jour });
    expect(aVerifierZones([z("a", "refus", "2026-12-01"), z("b", "indispo", "2026-12-03"), z("p2", "incertain", "2026-12-08")], ctx)).toEqual([]);
  });
  test("position non vérifiée 3 fois ou plus dans le mois (refus, indisponible, imprécise) : une ligne au dernier jour", () => {
    const z = (id, statut, jour) => ({ id, statut, lieu: "depot-kerlys", nature: "debut", jour });
    const deux = [z("a", "refus", "2026-12-01"), z("b", "indispo", "2026-12-03"), z("c", "dans", "2026-12-04"), z("d", "refus", "2026-11-28")];
    expect(aVerifierZones(deux, ctx)).toEqual([]);
    expect(aVerifierZones([...deux, z("e", "incertain", "2026-12-10"), z("f", "refus", "2026-12-02")], ctx)).toEqual([
      { jour: "2026-12-10", code: "zone", texte: "Position non vérifiée 4 fois ce mois : refusée 2, indisponible 1, imprécise 1" },
    ]);
  });
  test("index par pointage : seulement les statuts connus", () => {
    const m = zonesParId([{ id: "p1", statut: "dans" }, { id: "p2", statut: "autre" }]);
    expect([...m.keys()]).toEqual(["p1"]);
  });
});

describe("relevés de position", () => {
  beforeEach(() => jest.useFakeTimers("modern"));
  afterEach(() => jest.useRealTimers());
  const faux = () => {
    const g = { appels: [], suivis: 0 };
    g.getCurrentPosition = (ok, err, options) => g.appels.push({ ok, err, options });
    g.watchPosition = () => { g.suivis++; };
    return g;
  };

  test("technicien : un seul relevé, options imposées, seul le statut est rendu", async () => {
    const g = faux();
    const p = verifierPosition(KERLYS, g);
    expect(g.appels).toHaveLength(1);
    expect(g.appels[0].options).toEqual({ enableHighAccuracy: true, timeout: 20000, maximumAge: 0 });
    expect(OPTIONS_RELEVE).toEqual({ enableHighAccuracy: true, timeout: 20000, maximumAge: 0 });
    g.appels[0].ok({ coords: coords(KERLYS.lat, KERLYS.lng, 8) });
    await expect(p).resolves.toBe("dans");
    expect(g.suivis).toBe(0);
  });
  test("refus, délai dépassé, pas d'API, exception : jamais d'échec", async () => {
    let g = faux();
    let p = verifierPosition(KERLYS, g);
    g.appels[0].err({ code: 1 });
    await expect(p).resolves.toBe("refus");
    g = faux();
    p = verifierPosition(KERLYS, g);
    g.appels[0].err({ code: 3 });
    await expect(p).resolves.toBe("indispo");
    await expect(verifierPosition(KERLYS, undefined)).resolves.toBe("indispo");
    await expect(verifierPosition(KERLYS, {})).resolves.toBe("indispo");
    await expect(verifierPosition(KERLYS, { getCurrentPosition: () => { throw new Error("x"); } })).resolves.toBe("indispo");
  });
  test("réponse arrivée après une mise en veille (horloge avancée de 10 min, minuteries arrêtées) : « indisponible »", async () => {
    const g = faux();
    let fini = null;
    verifierPosition(KERLYS, g).then((s) => { fini = s; });
    // Le téléphone a dormi : Date.now() avance, la garde de 30 s n'a pas couru
    jest.setSystemTime(Date.now() + 10 * 60 * 1000);
    g.appels[0].ok({ coords: coords(14.6, -61.0) });   // position prise ailleurs, au réveil
    await Promise.resolve();
    expect(fini).toBe("indispo");
  });
  test("app passée en arrière-plan pendant le relevé : « indisponible » tout de suite, la réponse tardive est ignorée", async () => {
    const g = faux();
    const page = new EventTarget();
    page.visibilityState = "visible";
    let fini = null;
    verifierPosition(KERLYS, g, page).then((s) => { fini = s; });
    expect(g.appels).toHaveLength(1);
    page.visibilityState = "hidden";
    page.dispatchEvent(new Event("visibilitychange"));
    await Promise.resolve();
    expect(fini).toBe("indispo");
    page.visibilityState = "visible";
    g.appels[0].ok({ coords: coords(KERLYS.lat, KERLYS.lng) });
    await Promise.resolve();
    expect(fini).toBe("indispo");
    // déjà en arrière-plan au départ : aucun relevé demandé
    const g2 = faux();
    page.visibilityState = "hidden";
    await expect(verifierPosition(KERLYS, g2, page)).resolves.toBe("indispo");
    expect(g2.appels).toHaveLength(0);
    // réponse reçue alors que la page est cachée (sans événement) : ignorée
    const g3 = faux();
    page.visibilityState = "visible";
    const p3 = verifierPosition(KERLYS, g3, page);
    page.visibilityState = "hidden";
    g3.appels[0].ok({ coords: coords(KERLYS.lat, KERLYS.lng) });
    await expect(p3).resolves.toBe("indispo");
  });
  test("zone donnée par une fonction : lue au moment de la réponse (dernier réglage)", async () => {
    const g = faux();
    let zone = KERLYS;
    const p = verifierPosition(() => zone, g);
    zone = { ...KERLYS, lat: 14.6 };   // zone re-mesurée pendant le relevé
    g.appels[0].ok({ coords: coords(14.6, KERLYS.lng) });
    await expect(p).resolves.toBe("dans");
  });
  test("aucune réponse du téléphone : « indisponible » au bout de 30 s ; une réponse tardive est ignorée", async () => {
    const g = faux();
    let fini = null;
    verifierPosition(KERLYS, g).then((s) => { fini = s; });
    jest.advanceTimersByTime(GARDE_RELEVE_MS - 1);
    await Promise.resolve();
    expect(fini).toBeNull();
    jest.advanceTimersByTime(1);
    await Promise.resolve();
    expect(fini).toBe("indispo");
    g.appels[0].ok({ coords: coords(KERLYS.lat, KERLYS.lng) });
    await Promise.resolve();
    expect(fini).toBe("indispo");
    expect(g.appels).toHaveLength(1);
  });
  // Relecture du 11/12/2026 : le relevé est celui du moment du pointage (depuisMs), pas du début du relevé
  test("relevé commencé plus de 30 s après le pointage (page suspendue pendant la relecture) : « indisponible », aucun relevé demandé", async () => {
    const pointage = Date.now();
    jest.setSystemTime(pointage + 40 * 60 * 1000);   // 40 min de veille pendant la relecture du réglage
    const g = faux();
    await expect(verifierPosition(KERLYS, g, null, { depuisMs: pointage })).resolves.toBe("indispo");
    expect(g.appels).toHaveLength(0);
    // juste sous la limite : le relevé est demandé
    const g2 = faux();
    const p2 = verifierPosition(KERLYS, g2, null, { depuisMs: Date.now() - GARDE_RELEVE_MS });
    expect(g2.appels).toHaveLength(1);
    g2.appels[0].ok({ coords: coords(KERLYS.lat, KERLYS.lng, 8) });
    await expect(p2).resolves.toBe("dans");
  });
  test("réponse arrivée plus de 30 s après le pointage (et non après la demande) : « indisponible », position ou erreur", async () => {
    // relecture de 3 s, puis 28 s de veille : 28 s après la demande, mais 31 s après le pointage
    const pointage = Date.now();
    jest.setSystemTime(pointage + 3000);
    let g = faux();
    let fini = null;
    verifierPosition(KERLYS, g, null, { depuisMs: pointage }).then((s) => { fini = s; });
    expect(g.appels).toHaveLength(1);
    jest.setSystemTime(pointage + 31000);
    g.appels[0].ok({ coords: coords(KERLYS.lat, KERLYS.lng, 8) });
    await Promise.resolve();
    expect(fini).toBe("indispo");
    // refus tardif (fenêtre d'autorisation restée ouverte pendant la veille) : ignoré aussi
    g = faux();
    const p = verifierPosition(KERLYS, g, null, { depuisMs: Date.now() });
    jest.setSystemTime(Date.now() + 10 * 60 * 1000);
    g.appels[0].err({ code: 1 });
    await expect(p).resolves.toBe("indispo");
  });
  test("sans réponse : « indisponible » 30 s après le pointage, relecture comprise", async () => {
    const g = faux();
    let fini = null;
    verifierPosition(KERLYS, g, null, { depuisMs: Date.now() - 3000 }).then((s) => { fini = s; });
    jest.advanceTimersByTime(GARDE_RELEVE_MS - 3000 - 1);
    await Promise.resolve();
    expect(fini).toBeNull();
    jest.advanceTimersByTime(1);
    await Promise.resolve();
    expect(fini).toBe("indispo");
  });
  test("app passée en arrière-plan entre le pointage et le relevé, puis revenue : « indisponible », aucun relevé demandé", async () => {
    const page = new EventTarget();
    page.visibilityState = "visible";
    const veille = suivrePage(page);
    expect(veille.masquee()).toBe(false);
    // téléphone verrouillé pendant la relecture du réglage, déverrouillé plus tard
    page.visibilityState = "hidden";
    page.dispatchEvent(new Event("visibilitychange"));
    page.visibilityState = "visible";
    page.dispatchEvent(new Event("visibilitychange"));
    expect(veille.masquee()).toBe(true);
    const g = faux();
    await expect(verifierPosition(KERLYS, g, page, { depuisMs: Date.now(), masquee: veille.masquee })).resolves.toBe("indispo");
    expect(g.appels).toHaveLength(0);
    veille.arreter();
    // restée au premier plan : relevé normal
    const veille2 = suivrePage(page);
    const g2 = faux();
    const p2 = verifierPosition(KERLYS, g2, page, { depuisMs: Date.now(), masquee: veille2.masquee });
    g2.appels[0].ok({ coords: coords(KERLYS.lat, KERLYS.lng, 8) });
    await expect(p2).resolves.toBe("dans");
    veille2.arreter();
  });
  test("suivi de la page : l'écoute est retirée par arreter()", () => {
    const ecoutes = new Set();
    const page = {
      visibilityState: "visible",
      addEventListener: (type, f) => { if (type === "visibilitychange") ecoutes.add(f); },
      removeEventListener: (type, f) => { if (type === "visibilitychange") ecoutes.delete(f); },
    };
    const veille = suivrePage(page);
    expect(ecoutes.size).toBe(1);
    veille.arreter();
    expect(ecoutes.size).toBe(0);
    expect(veille.masquee()).toBe(false);
    // sans page (pas de navigateur) : rien à suivre, jamais d'échec
    const sans = suivrePage(null);
    expect(sans.masquee()).toBe(false);
    sans.arreter();
  });
  test("« Mesurer ici » : relevés successifs pendant 15 s, un à la fois, puis moyenne pondérée", async () => {
    const g = faux();
    let r = null;
    mesurerCentre(g).then((x) => { r = x; });
    const repondre = async (lat, precision) => {
      const a = g.appels[g.appels.length - 1];
      a.ok({ coords: coords(lat, -61, precision) });
      jest.advanceTimersByTime(1000);
      await Promise.resolve();
    };
    expect(g.appels).toHaveLength(1);
    expect(g.appels[0].options).toMatchObject({ enableHighAccuracy: true, maximumAge: 0 });
    await repondre(14.6, 10);
    expect(g.appels).toHaveLength(2);
    jest.advanceTimersByTime(6000);   // le 2e relevé met 6 s
    await repondre(14.61, 20);
    jest.advanceTimersByTime(7000);
    await repondre(14.6, 10);
    // 15 s écoulées : plus de relevé
    jest.advanceTimersByTime(1000);
    await Promise.resolve();
    await Promise.resolve();
    expect(r).not.toBeNull();
    expect(g.appels).toHaveLength(3);
    expect(r.refus).toBe(false);
    expect(r.moyenne.n).toBe(3);
    expect(r.moyenne.lat).toBeCloseTo((14.6 * 2 / 100 + 14.61 / 400) / (2 / 100 + 1 / 400), 9);
    expect(g.suivis).toBe(0);
  });
  test("« Mesurer ici » annulée : plus aucun relevé demandé, aucune moyenne rendue", async () => {
    const g = faux();
    let annulee = false;
    let r = null;
    mesurerCentre(g, { annule: () => annulee }).then((x) => { r = x; });
    g.appels[0].ok({ coords: coords(14.6, -61, 10) });
    jest.advanceTimersByTime(1000);
    await Promise.resolve();
    expect(g.appels).toHaveLength(2);
    annulee = true;
    g.appels[1].ok({ coords: coords(14.6, -61, 10) });
    await Promise.resolve();
    expect(r).toEqual({ moyenne: null, refus: false });
    for (let i = 0; i < 20; i++) jest.advanceTimersByTime(1000);
    expect(g.appels).toHaveLength(2);
  });
  test("« Mesurer ici » : localisation refusée, ou pas d'API", async () => {
    const g = faux();
    const p = mesurerCentre(g);
    g.appels[0].err({ code: 1 });
    await expect(p).resolves.toEqual({ moyenne: null, refus: true });
    await expect(mesurerCentre(undefined)).resolves.toEqual({ moyenne: null, refus: false });
  });
});

describe("copie des règles du contrôle de zone", () => {
  const reglage = (zones, extra = {}) => ({ actif: true, zones, modifieLe: "serveur", par: "u-admin", ...extra });
  const admin = { role: "admin", uid: "u-admin" };
  test("config/pointageZone : admin seul, schéma strict", () => {
    expect(reglageZoneOk(reglage({}), admin)).toBe(true);
    expect(reglageZoneOk(reglage({ "depot-kerlys": KERLYS, "depot-dillon3000": DILLON }), admin)).toBe(true);
    expect(reglageZoneOk(reglage({ "depot-kerlys": KERLYS }), { role: "technicien", uid: "u-admin" })).toBe(false);
    expect(reglageZoneOk(reglage({ "depot-kerlys": KERLYS }), { role: "admin", uid: "autre" })).toBe(false);
    expect(reglageZoneOk(reglage({ autre: KERLYS }), admin)).toBe(false);
    expect(reglageZoneOk(reglage({ "depot-kerlys": { ...KERLYS, precision: 5 } }), admin)).toBe(false);
    expect(reglageZoneOk(reglage({ "depot-kerlys": { lat: 14.5, lng: -60.9 } }), admin)).toBe(false);
    expect(reglageZoneOk(reglage({ "depot-kerlys": { ...KERLYS, rayon: 501 } }), admin)).toBe(false);
    expect(reglageZoneOk(reglage({ "depot-kerlys": { ...KERLYS, lat: 14.2 } }), admin)).toBe(false);
    expect(reglageZoneOk(reglage({ "depot-kerlys": { ...KERLYS, lat: "14.5" } }), admin)).toBe(false);
    expect(reglageZoneOk(reglage({}, { actif: "oui" }), admin)).toBe(false);
    expect(reglageZoneOk(reglage({}, { note: true }), admin)).toBe(false);
    expect(reglageZoneOk(reglage({}, { modifieLe: 123 }), admin)).toBe(false);
  });
  test("pointages/{sid}/zones/{id} : le technicien lui-même, après son pointage direct, statut seulement", () => {
    const heureMs = instantMq("2026-12-14", "7:00");
    const pointage = { type: "entree", nature: "debut", jour: "2026-12-14", source: "app", par: "u1", lieu: "depot-kerlys", heure: "serveur", heureMs };
    const d = { statut: "hors", lieu: "depot-kerlys", nature: "debut", jour: "2026-12-14", par: "u1", creeLe: "serveur" };
    const ctx = {
      role: "technicien", uid: "u1", salarie: "s01", sid: "s01", pointage, config: REGLAGE, noteZoneLe: "2026-12-01", maintenantMs: heureMs + 5000,
    };
    expect(resultatZoneOk(d, ctx)).toBe(true);
    expect(resultatZoneOk(d, { ...ctx, pointage: null })).toBe(false);
    expect(resultatZoneOk(d, { ...ctx, role: "bureau" })).toBe(false);
    expect(resultatZoneOk(d, { ...ctx, salarie: "s02" })).toBe(false);
    expect(resultatZoneOk(d, { ...ctx, pointage: { ...pointage, par: "u2" } })).toBe(false);
    expect(resultatZoneOk(d, { ...ctx, pointage: { ...pointage, source: "oubli" } })).toBe(false);
    expect(resultatZoneOk(d, { ...ctx, pointage: { ...pointage, nature: "fin" } })).toBe(false);
    expect(resultatZoneOk(d, { ...ctx, pointage: { ...pointage, lieu: "depot-dillon3000" } })).toBe(false);
    expect(resultatZoneOk(d, { ...ctx, pointage: { ...pointage, jour: "2026-12-13" } })).toBe(false);
    expect(resultatZoneOk({ ...d, statut: "sansZone" }, ctx)).toBe(false);
    expect(resultatZoneOk({ ...d, lieu: "derogation" }, { ...ctx, pointage: { ...pointage, lieu: "derogation" } })).toBe(false);
    expect(resultatZoneOk({ ...d, distance: 12 }, ctx)).toBe(false);
    expect(resultatZoneOk({ ...d, par: "u2" }, ctx)).toBe(false);
    expect(resultatZoneOk({ ...d, creeLe: 1 }, ctx)).toBe(false);
    // ajouts après relecture : contrôle actif, note remise, 7 jours au plus après le pointage
    expect(resultatZoneOk(d, { ...ctx, config: { ...REGLAGE, actif: false } })).toBe(false);
    expect(resultatZoneOk(d, { ...ctx, config: null })).toBe(false);
    expect(resultatZoneOk(d, { ...ctx, noteZoneLe: undefined })).toBe(false);
    expect(resultatZoneOk(d, { ...ctx, noteZoneLe: "2026-12-15" })).toBe(false);
    expect(resultatZoneOk(d, { ...ctx, noteZoneLe: "2026-12-14" })).toBe(true);
    expect(resultatZoneOk(d, { ...ctx, maintenantMs: heureMs + 7 * 24 * 3600 * 1000 - 1 })).toBe(true);
    expect(resultatZoneOk(d, { ...ctx, maintenantMs: heureMs + 7 * 24 * 3600 * 1000 })).toBe(false);
    expect(modifierZoneOk()).toBe(false);
    expect(supprimerZoneOk({ role: "admin" })).toBe(true);
    expect(supprimerZoneOk({ role: "technicien" })).toBe(false);
  });
});
