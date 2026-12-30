import React from "react";
import { createRoot } from "react-dom/client";
import PointageCarte from "./PointageCarte";
import { instantMq } from "../pointage/tempsMq";
import { lieuOk } from "../pointage/reglesLieu.testutil";
import { resultatZoneOk } from "../pointage/reglesZone.testutil";
import { DELAI_REGLAGE_MS } from "../pointage/zone";

const act = React.act || require("react-dom/test-utils").act;

// Contrôle de zone sur la carte du technicien (décisions du 10/12/2026).
// Firestore simulé : chaque écriture est notée dans mockEcrits ({ chemin, data, ecritLe, actif, note } :
// heure de l'écriture, contrôle actif et note du technicien à ce moment-là, pour la copie des règles).
// mockEtat.reglage : document config/pointageZone (null : jamais réglé) ; mockEtat.note : champ
// noteZoneLe de la fiche users du technicien. horsLigne : l'envoi d'un pointage attend (pas de
// réseau) ; refus : il est refusé par les règles.
const mockEcrits = [];
const mockLus = [];
const mockEtat = { reglage: null, note: undefined, horsLigne: false, refus: false, enAttente: [] };
let mockN = 0;
jest.mock("../firebase", () => ({ db: {} }));
jest.mock("firebase/firestore", () => ({
  collection: (_db, ...p) => ({ chemin: p.join("/") }),
  doc: (base, ...p) => (p.length
    ? { id: p[p.length - 1], chemin: [base && base.chemin, ...p].filter(Boolean).join("/") }
    : { id: `id${++mockN}`, chemin: `${base.chemin}/id${mockN}` }),
  query: () => ({}),
  where: () => ({}),
  getDocs: () => Promise.resolve({ docs: [] }),
  getDocsFromServer: () => Promise.resolve({ docs: [] }),
  getDocFromServer: () => Promise.resolve({ exists: () => false, metadata: { hasPendingWrites: false } }),
  getDoc: (ref) => {
    mockLus.push(ref.chemin);
    if (ref.chemin.startsWith("users/")) {
      return Promise.resolve({ exists: () => true, data: () => (mockEtat.note === undefined ? { role: "technicien" } : { role: "technicien", noteZoneLe: mockEtat.note }) });
    }
    return Promise.resolve(mockEtat.reglage ? { exists: () => true, data: () => mockEtat.reglage } : { exists: () => false });
  },
  setDoc: (ref, data) => {
    const e = { chemin: ref.chemin, data, ecritLe: Date.now(), actif: !!(mockEtat.reglage && mockEtat.reglage.actif === true), note: mockEtat.note };
    if (ref.chemin.includes("/journal/")) {
      if (mockEtat.refus) return Promise.reject(Object.assign(new Error("refusé"), { code: "permission-denied" }));
      if (mockEtat.horsLigne) return new Promise((ok) => mockEtat.enAttente.push(() => { mockEcrits.push({ ...e, ecritLe: Date.now() }); ok(); }));
    }
    mockEcrits.push(e);
    return Promise.resolve();
  },
  serverTimestamp: () => "serveur",
  Timestamp: { fromMillis: (ms) => ({ ms }) },
}));

const J = "2026-12-14";
// Zones fictives (aucune coordonnée réelle de dépôt)
const KERLYS = { lat: 14.5, lng: -60.9, rayon: 150 };
const DILLON = { lat: 14.7, lng: -61.1, rayon: 200 };
const ACTIF = { actif: true, zones: { "depot-kerlys": KERLYS, "depot-dillon3000": DILLON }, modifieLe: "x", par: "u-admin" };
// Positions renvoyées par le faux GPS : chiffres reconnaissables, cherchés ensuite partout
const DANS = { latitude: 14.500317, longitude: -60.900243, accuracy: 12.5 };
const HORS = { latitude: 14.521931, longitude: -60.900243, accuracy: 9.5 };
const IMPRECISE = { latitude: 14.500317, longitude: -60.900243, accuracy: 412.5 };
const TRACES = ["14.5003", "60.9002", "14.5219", "412.5", "12.5", "latitude", "longitude", "accuracy", "distance", "precision"];

let racine;
let conteneur;
let numero = 0;
let sid;
let geo;   // faux GPS : chaque appel est noté, la réponse est donnée par le test
let consoleAppels;

const vider = async () => { for (let i = 0; i < 10; i++) await act(async () => { await Promise.resolve(); }); };
const aHeure = (hhmm, jour = J) => jest.setSystemTime(instantMq(jour, hhmm));
const boutons = () => Array.from(conteneur.querySelectorAll("button"));
const bouton = (texte) => boutons().find((b) => b.textContent === texte);
const etatBoutons = () => boutons().slice(1, 4).map((b) => `${b.textContent}${b.disabled ? " (grisé)" : ""}`);
const cliquer = async (texte) => {
  const b = bouton(texte);
  if (!b) throw new Error(`Bouton introuvable : ${texte}`);
  await act(async () => { b.dispatchEvent(new MouseEvent("click", { bubbles: true })); });
  await vider();
};
const texte = () => conteneur.textContent.replace(/ /g, " ");
const saisir = async (selecteur, valeur) => {
  const el = conteneur.querySelector(selecteur);
  const setter = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(el), "value").set;
  await act(async () => { setter.call(el, valeur); el.dispatchEvent(new Event("input", { bubbles: true })); });
  await vider();
};
const repondre = async (coords) => { await act(async () => { geo.appels[geo.appels.length - 1].ok({ coords, timestamp: Date.now() }); }); await vider(); };
const echouer = async (code) => { await act(async () => { geo.appels[geo.appels.length - 1].err({ code, message: "x" }); }); await vider(); };
const pointages = () => mockEcrits.filter((e) => e.chemin.includes("/journal/"));
const zones = () => mockEcrits.filter((e) => e.chemin.includes("/zones/"));
const fileZone = () => JSON.parse(window.localStorage.getItem(`pointage-zone-${sid}`) || "[]");
const MENTION = "Au début et à la fin de journée au dépôt, l'app vérifie une seule fois ta position. Seul le résultat (au dépôt ou non) est gardé, 2 mois.";
const AIDE = "Sur iPhone : Réglages › Confidentialité et sécurité › Service de localisation › Sites Safari : « Lorsque l'app est active » et « Position exacte ».";
const NOTE = "2026-12-01";   // note d'information remise à Paul

// Monte la carte pour un salarié neuf (la file et le cache de file.js restent en mémoire). La
// fiche du démarrage (profil) et celle relue sur le serveur (mockEtat.note) portent la même note.
const monter = async (profil = {}, reglage = ACTIF) => {
  if (racine) act(() => racine.unmount());
  mockEtat.reglage = reglage;
  const p = { salarie: sid, prenom: "Paul", role: "technicien", noteZoneLe: NOTE, ...profil };
  mockEtat.note = p.noteZoneLe;
  sid = `z${++numero}`;
  p.salarie = sid;
  racine = createRoot(conteneur);
  await act(async () => { racine.render(<PointageCarte user={{ uid: "u-paul" }} profil={p} />); });
  await vider();
};
const premierPlan = async (etat = "visible") => {
  Object.defineProperty(document, "visibilityState", { value: etat, configurable: true });
  await act(async () => { document.dispatchEvent(new Event("visibilitychange")); });
  await vider();
};
const debutAu = async (depot = "Dépôt Kerlys") => {
  await cliquer("Début de journée");
  await cliquer(depot);
  await cliquer("Oui");
};

beforeAll(() => { global.IS_REACT_ACT_ENVIRONMENT = true; });
beforeEach(() => {
  jest.useFakeTimers("modern");
  aHeure("7:00");
  window.localStorage.clear();
  mockEcrits.length = 0;
  mockLus.length = 0;
  Object.assign(mockEtat, { reglage: null, note: undefined, horsLigne: false, refus: false, enAttente: [] });
  Object.defineProperty(document, "visibilityState", { value: "visible", configurable: true });
  global.fetch = () => Promise.reject(new Error("hors connexion"));
  geo = { appels: [], suivis: 0 };
  geo.getCurrentPosition = (ok, err, options) => geo.appels.push({ ok, err, options });
  geo.watchPosition = () => { geo.suivis++; return 1; };
  Object.defineProperty(global.navigator, "geolocation", { value: geo, configurable: true, writable: true });
  consoleAppels = [];
  ["log", "info", "warn", "error", "debug"].forEach((m) => jest.spyOn(console, m).mockImplementation((...a) => consoleAppels.push(a)));
  conteneur = document.createElement("div");
  document.body.appendChild(conteneur);
  racine = null;
});
afterEach(() => {
  try {
    verifierFin();
  } finally {
    act(() => racine.unmount());
    conteneur.remove();
    jest.restoreAllMocks();
    jest.useRealTimers();
  }
});
function verifierFin() {
  // Jamais de suivi de position ; aucune coordonnée nulle part : écrit, file locale, console
  expect(geo.suivis).toBe(0);
  const stockage = Object.keys(window.localStorage).map((k) => [k, window.localStorage.getItem(k)]);
  const partout = JSON.stringify([mockEcrits, stockage, consoleAppels.map((a) => a.map(String))]);
  TRACES.forEach((t) => expect(partout).not.toContain(t));
  pointages().forEach((e) => expect(lieuOk(e.data)).toBe(true));
  // Chaque résultat écrit passe les règles, avec le pointage visé tel qu'il a été écrit, le réglage
  // et la note du technicien au moment de l'écriture
  zones().forEach((e) => {
    const id = e.chemin.split("/").pop();
    const p = pointages().find((x) => x.chemin.endsWith(`/journal/${id}`));
    expect(resultatZoneOk(e.data, {
      role: "technicien", uid: "u-paul", salarie: sid, sid, pointage: p && { ...p.data, heureMs: p.ecritLe },
      config: { actif: e.actif }, noteZoneLe: e.note, maintenantMs: e.ecritLe,
    })).toBe(true);
  });
}

test("contrôle jamais réglé : aucun relevé, aucune mention, parcours inchangé", async () => {
  await monter({}, null);
  expect(mockLus).toEqual(["config/pointageZone", "users/u-paul"]);
  expect(texte()).not.toContain(MENTION);
  await debutAu();
  expect(pointages()[0].data).toMatchObject({ type: "entree", nature: "debut", lieu: "depot-kerlys", source: "app" });
  expect(texte()).toContain("C'est noté : début de journée à 7:00 (Dépôt Kerlys).");
  expect(geo.appels).toHaveLength(0);
  expect(texte()).not.toContain("📍");
  expect(zones()).toHaveLength(0);
});

test("contrôle désactivé (actif : false) : aucun relevé, aucune mention", async () => {
  await monter({}, { ...ACTIF, actif: false });
  expect(texte()).not.toContain(MENTION);
  await debutAu();
  aHeure("16:00");
  await cliquer("Fin de journée");
  await cliquer("Dépôt Dillon 3000");
  await cliquer("Oui");
  expect(pointages()).toHaveLength(2);
  expect(geo.appels).toHaveLength(0);
  expect(texte()).not.toContain("📍");
});

test("actif : le pointage part d'abord, puis un seul relevé ; « Au Dépôt Kerlys » ; le statut seul est écrit", async () => {
  await monter();
  expect(texte()).toContain(MENTION);
  await debutAu();
  // Le pointage est enregistré tout de suite, à l'heure de l'appui, comme sans contrôle
  expect(pointages()).toHaveLength(1);
  const p = pointages()[0];
  expect(p.data).toMatchObject({ type: "entree", nature: "debut", lieu: "depot-kerlys", source: "app", heure: "serveur", heureTel: { ms: instantMq(J, "7:00") } });
  expect(Object.keys(p.data).sort()).toEqual(["heure", "heureTel", "jour", "lieu", "nature", "par", "source", "type"]);
  expect(texte()).toContain("C'est noté : début de journée à 7:00 (Dépôt Kerlys).");
  expect(texte()).toContain("📍 Vérification de la position…");
  expect(geo.appels).toHaveLength(1);
  expect(geo.appels[0].options).toEqual({ enableHighAccuracy: true, timeout: 20000, maximumAge: 0 });
  // Rien n'attend le relevé : la journée continue
  expect(etatBoutons()).toEqual(["Début de journée (grisé)", "Pause", "Fin de journée"]);
  expect(zones()).toHaveLength(0);

  await repondre(DANS);
  expect(texte()).toContain("📍 Au Dépôt Kerlys");
  expect(texte()).not.toContain("Vérification de la position");
  const pid = p.chemin.split("/").pop();
  expect(zones().map(({ chemin, data }) => ({ chemin, data }))).toEqual([{
    chemin: `pointages/${sid}/zones/${pid}`,
    data: { statut: "dans", lieu: "depot-kerlys", nature: "debut", jour: J, par: "u-paul", creeLe: "serveur" },
  }]);
  expect(fileZone()).toEqual([]);

  // Pause et fin de pause : jamais de relevé
  aHeure("12:00");
  await cliquer("Pause");
  await cliquer("Oui");
  aHeure("12:30");
  await cliquer("Fin de pause");
  await cliquer("Oui");
  expect(geo.appels).toHaveLength(1);
  expect(texte()).not.toContain("📍 Au");

  // Fin de journée au Dépôt Dillon 3000 : un relevé, hors zone
  aHeure("16:00");
  await cliquer("Fin de journée");
  await cliquer("Dépôt Dillon 3000");
  await cliquer("Oui");
  expect(pointages()).toHaveLength(4);
  expect(geo.appels).toHaveLength(2);
  await repondre(HORS);
  expect(texte()).toContain("📍 Hors de la zone du Dépôt Dillon 3000 : c'est signalé à la direction. Une erreur ? Préviens la direction.");
  expect(zones()[1].data).toEqual({ statut: "hors", lieu: "depot-dillon3000", nature: "fin", jour: J, par: "u-paul", creeLe: "serveur" });
  expect(texte()).toContain("Journée terminée à 16:00");
});

test("le GPS ne répond pas : rien n'est bloqué ; « Position indisponible » au bout de 30 s, sans 2e relevé", async () => {
  await monter();
  await debutAu();
  expect(texte()).toContain("📍 Vérification de la position…");
  await act(async () => { jest.advanceTimersByTime(29000); });
  await vider();
  expect(texte()).toContain("📍 Vérification de la position…");
  expect(etatBoutons()).toEqual(["Début de journée (grisé)", "Pause", "Fin de journée"]);
  await act(async () => { jest.advanceTimersByTime(1000); });
  await vider();
  expect(texte()).toContain("📍 Position indisponible");
  expect(zones().map((z) => z.data.statut)).toEqual(["indispo"]);
  expect(geo.appels).toHaveLength(1);
  // la journée continue normalement
  aHeure("12:00");
  await cliquer("Pause");
  await cliquer("Oui");
  expect(pointages()).toHaveLength(2);
  expect(geo.appels).toHaveLength(1);
});

test("position refusée : « non vérifiée » avec l'aide pour l'iPhone ; le pointage reste confirmé", async () => {
  await monter();
  await debutAu("Dépôt Dillon 3000");
  await echouer(1);
  expect(texte()).toContain("📍 Position refusée : non vérifiée");
  expect(texte()).toContain(AIDE);
  expect(texte()).toContain("C'est noté : début de journée à 7:00 (Dépôt Dillon 3000).");
  expect(texte()).toContain("En poste depuis 7:00");
  expect(zones().map((z) => z.data.statut)).toEqual(["refus"]);
});

test("délai dépassé, position imprécise : messages courts, le pointage reste confirmé", async () => {
  await monter();
  await debutAu();
  await echouer(3);
  expect(texte()).toContain("📍 Position indisponible");
  expect(texte()).not.toContain(AIDE);
  aHeure("16:00");
  await cliquer("Fin de journée");
  await cliquer("Dépôt Kerlys");
  await cliquer("Oui");
  await repondre(IMPRECISE);
  expect(texte()).toContain("📍 Position imprécise : non vérifiée");
  // sans « Position exacte », l'iPhone est imprécis : même aide que pour un refus
  expect(texte()).toContain(AIDE);
  expect(zones().map((z) => z.data.statut)).toEqual(["indispo", "incertain"]);
  expect(pointages()).toHaveLength(2);
});

test("pas d'API de localisation : « Position indisponible », le pointage part quand même", async () => {
  Object.defineProperty(global.navigator, "geolocation", { value: undefined, configurable: true, writable: true });
  await monter();
  await debutAu();
  expect(pointages()).toHaveLength(1);
  expect(texte()).toContain("📍 Position indisponible");
  expect(zones().map((z) => z.data.statut)).toEqual(["indispo"]);
  Object.defineProperty(global.navigator, "geolocation", { value: geo, configurable: true, writable: true });
});

test("aucun relevé : « Je ne suis pas au dépôt », pause, fin de pause, oubli déclaré", async () => {
  await monter();
  await cliquer("Début de journée");
  await cliquer("Je ne suis pas au dépôt");
  await cliquer("○ Départ direct chantier");
  await cliquer("Oui");
  expect(pointages()[0].data).toMatchObject({ nature: "debut", lieu: "derogation", motifDerogation: "chantier" });
  aHeure("12:00");
  await cliquer("Pause");
  await cliquer("Oui");
  aHeure("12:30");
  await cliquer("Fin de pause");
  await cliquer("Oui");
  // Fin de journée oubliée, déclarée au dépôt : pas de relevé (heure déclarée, pas au moment présent)
  aHeure("17:30");
  await cliquer("J'ai oublié de pointer");
  await cliquer("○ Fin de journée");
  await saisir('input[type="time"]', "16:00");
  await cliquer("Dépôt Kerlys");
  await cliquer("Enregistrer");
  expect(pointages()[3].data).toMatchObject({ nature: "fin", source: "oubli", lieu: "depot-kerlys" });
  expect(pointages()).toHaveLength(4);
  expect(geo.appels).toHaveLength(0);
  expect(zones()).toHaveLength(0);
  expect(texte()).not.toContain("📍 ");
});

test("zone du dépôt pas réglée : pas de relevé pour ce dépôt", async () => {
  await monter({}, { actif: true, zones: { "depot-dillon3000": DILLON } });
  await debutAu("Dépôt Kerlys");
  expect(geo.appels).toHaveLength(0);
  aHeure("16:00");
  await cliquer("Fin de journée");
  await cliquer("Dépôt Dillon 3000");
  await cliquer("Oui");
  expect(geo.appels).toHaveLength(1);
  await repondre(DANS);
  expect(texte()).toContain("📍 Hors de la zone du Dépôt Dillon 3000");
});

test("bureau et admin : ni réglage lu, ni relevé, ni mention, même contrôle actif", async () => {
  for (const role of ["bureau", "admin", undefined]) {
    await monter({ role }, ACTIF);
    await debutAu();
    expect(texte()).not.toContain(MENTION);
    expect(texte()).not.toContain("📍");
  }
  expect(mockLus).toEqual([]);
  expect(geo.appels).toHaveLength(0);
  expect(pointages()).toHaveLength(3);
  expect(zones()).toHaveLength(0);
});

test("hors connexion : le statut attend dans la file locale, puis part APRÈS la confirmation du pointage", async () => {
  await monter();
  mockEtat.horsLigne = true;
  await debutAu();
  expect(pointages()).toHaveLength(0);   // pas encore reçu par le serveur
  expect(geo.appels).toHaveLength(1);    // le relevé se fait quand même, tout de suite
  await repondre(DANS);
  expect(texte()).toContain("📍 Au Dépôt Kerlys");
  // Seul le statut attend, avec de quoi écrire le document : aucune coordonnée
  const enFile = fileZone();
  expect(enFile).toHaveLength(1);
  expect(Object.keys(enFile[0]).sort()).toEqual(["id", "jour", "lieu", "nature", "par", "statut"]);
  expect(enFile[0]).toMatchObject({ statut: "dans", lieu: "depot-kerlys", nature: "debut", jour: J, par: "u-paul" });
  expect(zones()).toHaveLength(0);
  // Toutes les 30 s : rien ne part tant que le pointage n'est pas confirmé
  await act(async () => { jest.advanceTimersByTime(30000); });
  await vider();
  expect(zones()).toHaveLength(0);
  // Le réseau revient : le pointage est confirmé, puis le résultat part
  mockEtat.horsLigne = false;
  await act(async () => { mockEtat.enAttente.splice(0).forEach((f) => f()); });
  await vider();
  expect(pointages()).toHaveLength(1);
  expect(zones()).toHaveLength(1);
  expect(mockEcrits.indexOf(zones()[0])).toBeGreaterThan(mockEcrits.indexOf(pointages()[0]));
  expect(zones()[0].chemin).toBe(`pointages/${sid}/zones/${enFile[0].id}`);
  expect(fileZone()).toEqual([]);
});

test("pointage refusé par le serveur : son résultat de zone n'est jamais envoyé", async () => {
  await monter();
  mockEtat.refus = true;
  await debutAu();
  await repondre(HORS);
  await vider();
  expect(texte()).toContain("Pointage refusé : début de journée à 7:00.");
  expect(zones()).toHaveLength(0);
  expect(fileZone()).toEqual([]);
});

test("réglage lu au démarrage : hors connexion ensuite, la carte garde le dernier réglage connu", async () => {
  await monter();
  expect(texte()).toContain(MENTION);
  // Nouvelle carte (bon ouvert puis refermé) : la lecture échoue, le réglage connu reste
  act(() => racine.unmount());
  racine = createRoot(conteneur);
  const fs = require("firebase/firestore");
  jest.spyOn(fs, "getDoc").mockImplementation(() => Promise.reject(Object.assign(new Error("hors ligne"), { code: "unavailable" })));
  await act(async () => { racine.render(<PointageCarte user={{ uid: "u-paul" }} profil={{ salarie: sid, prenom: "Paul", role: "technicien" }} />); });
  await vider();
  expect(texte()).toContain(MENTION);
  await debutAu();
  // réglage relu après le pointage : échec, le dernier connu sert (relevé fait)
  expect(geo.appels).toHaveLength(1);
  await repondre(DANS);
  // le pointage et le résultat partent une fois le réseau revenu (ici, tout de suite)
  expect(zones().map((z) => z.data.statut)).toEqual(["dans"]);
});

test("contrôle désactivé pendant que la carte est ouverte : réglage relu après le pointage, aucun relevé", async () => {
  await monter();
  expect(texte()).toContain(MENTION);
  // L'admin désactive ; l'app reste ouverte (une heure passe, l'intervalle de 30 s tourne)
  mockEtat.reglage = { ...ACTIF, actif: false };
  await act(async () => { jest.advanceTimersByTime(3600 * 1000); });
  await vider();
  await debutAu();
  expect(pointages()).toHaveLength(1);
  expect(geo.appels).toHaveLength(0);
  expect(texte()).not.toContain("📍");
  expect(texte()).not.toContain(MENTION);
  expect(zones()).toHaveLength(0);
});

test("retour au premier plan : réglage relu (mention retirée si désactivé) ; zone re-mesurée prise en compte", async () => {
  await monter();
  mockEtat.reglage = { ...ACTIF, actif: false };
  const lus = mockLus.length;
  await premierPlan("hidden");
  expect(mockLus).toHaveLength(lus);   // rien relu en arrière-plan
  await premierPlan("visible");
  expect(mockLus.length).toBeGreaterThan(lus);
  expect(texte()).not.toContain(MENTION);
  // Réactivé avec le centre de Kerlys déplacé : la position DANS (près de l'ancien centre) est hors zone
  mockEtat.reglage = { ...ACTIF, zones: { ...ACTIF.zones, "depot-kerlys": { ...KERLYS, lat: 14.52 } } };
  await premierPlan("visible");
  expect(texte()).toContain(MENTION);
  await debutAu();
  await repondre(DANS);
  expect(texte()).toContain("📍 Hors de la zone du Dépôt Kerlys");
});

test("désactivé pendant le relevé : rien n'est gardé ni affiché", async () => {
  await monter();
  await debutAu();
  expect(geo.appels).toHaveLength(1);
  mockEtat.reglage = { ...ACTIF, actif: false };
  await cliquer("↻");
  await repondre(HORS);
  expect(zones()).toHaveLength(0);
  expect(fileZone()).toEqual([]);
  expect(texte()).not.toContain("📍");
});

test("fin de journée appuyée pendant une pause : la journée s'arrête au début de la pause, aucun relevé", async () => {
  await monter();
  await debutAu();
  await repondre(DANS);
  aHeure("12:00");
  await cliquer("Pause");
  await cliquer("Oui");
  aHeure("17:00");
  await cliquer("Fin de journée");
  await cliquer("Dépôt Kerlys");
  await cliquer("Oui");
  expect(texte()).toContain("C'est noté : journée terminée à 12:00, au début de ta pause (Dépôt Kerlys).");
  expect(geo.appels).toHaveLength(1);
  expect(zones().map((z) => z.data.nature)).toEqual(["debut"]);
  expect(texte()).not.toContain("📍 ");
});

test("note d'information pas remise, ou retirée (opposition acceptée) : aucun relevé, aucune mention", async () => {
  // Pas de note dans la fiche
  await monter({ noteZoneLe: undefined });
  expect(texte()).not.toContain(MENTION);
  await debutAu();
  expect(pointages()).toHaveLength(1);
  expect(geo.appels).toHaveLength(0);
  // Note remise après le jour du pointage : pas encore
  await monter({ noteZoneLe: "2026-12-15" });
  await debutAu();
  expect(geo.appels).toHaveLength(0);
  // Note retirée par l'admin pendant que l'app est ouverte : fiche relue après le pointage
  await monter();
  expect(texte()).toContain(MENTION);
  mockEtat.note = undefined;
  await debutAu();
  expect(geo.appels).toHaveLength(0);
  expect(texte()).not.toContain(MENTION);
  expect(zones()).toHaveLength(0);
});

test("carte démontée pendant le relevé (bon ouvert) : le résultat part quand même", async () => {
  await monter();
  await debutAu();
  act(() => racine.unmount());
  racine = createRoot(conteneur);
  await act(async () => { geo.appels[0].ok({ coords: DANS, timestamp: Date.now() }); });
  await vider();
  expect(zones().map((z) => z.data.statut)).toEqual(["dans"]);
  expect(fileZone()).toEqual([]);
  await act(async () => { racine.render(<div />); });
});

test("file locale : un résultat de plus de 7 jours (ou laissé par un autre compte) en sort sans être envoyé", async () => {
  sid = `z${numero + 1}`;
  const vieux = { id: "vieux", statut: "hors", lieu: "depot-kerlys", nature: "debut", jour: "2026-12-06", par: "u-paul" };
  const autre = { id: "autre", statut: "dans", lieu: "depot-kerlys", nature: "fin", jour: "2026-12-05", par: "u-ancien" };
  const recent = { id: "recent", statut: "refus", lieu: "depot-kerlys", nature: "fin", jour: "2026-12-07", par: "u-ancien" };
  window.localStorage.setItem(`pointage-zone-${sid}`, JSON.stringify([vieux, autre, recent]));
  await monter();
  expect(fileZone()).toEqual([recent]);   // le 14/12, le 07/12 est encore dans les 7 jours
  expect(zones()).toHaveLength(0);
  aHeure("7:00", "2026-12-15");
  await cliquer("↻");
  expect(fileZone()).toEqual([]);
  expect(zones()).toHaveLength(0);
});

// ── Relecture du 11/12/2026 : le relevé est celui du moment du pointage ──────

// Écoutes de visibilitychange posées sur document depuis l'appel et pas encore retirées
const ecoutesPage = () => {
  const poser = jest.spyOn(document, "addEventListener");
  const retirer = jest.spyOn(document, "removeEventListener");
  const f = (spy) => spy.mock.calls.filter(([type]) => type === "visibilitychange").map(([, fn]) => fn);
  return () => {
    const retirees = new Set(f(retirer));
    return f(poser).filter((fn) => !retirees.has(fn)).length;
  };
};
// Relecture du réglage et de la fiche retenue : chaque lecture attend relacher()
const retenirRelecture = () => {
  const fs = require("firebase/firestore");
  const lire = fs.getDoc;
  const attente = [];
  jest.spyOn(fs, "getDoc").mockImplementation((ref) => new Promise((ok) => attente.push(() => ok(lire(ref)))));
  return async () => { await act(async () => { attente.splice(0).forEach((f) => f()); }); await vider(); };
};
const avancer = async (ms) => { await act(async () => { jest.advanceTimersByTime(ms); }); await vider(); };

test("téléphone verrouillé pendant la relecture du réglage, même rouvert aussitôt : « Position indisponible », aucun relevé", async () => {
  await monter();
  const ecoutes = ecoutesPage();
  retenirRelecture();   // le serveur ne répond pas : la relecture attend ses 3 s
  await debutAu();
  expect(pointages()).toHaveLength(1);
  expect(texte()).toContain("C'est noté : début de journée à 7:00 (Dépôt Kerlys).");
  expect(ecoutes()).toBe(1);   // page suivie dès l'appui, avant la fin de la relecture
  await premierPlan("hidden");
  await premierPlan("visible");
  await avancer(DELAI_REGLAGE_MS);
  // derniers réglage et fiche connus : contrôle actif, note remise ; le résultat part comme les autres
  expect(geo.appels).toHaveLength(0);
  expect(texte()).toContain("📍 Position indisponible");
  expect(zones().map((z) => z.data)).toEqual([{ statut: "indispo", lieu: "depot-kerlys", nature: "debut", jour: J, par: "u-paul", creeLe: "serveur" }]);
  expect(fileZone()).toEqual([]);
  expect(ecoutes()).toBe(0);
});

test("page suspendue pendant la relecture, rouverte 40 min plus tard (chez lui) : « Position indisponible », aucun relevé", async () => {
  await monter();
  const ecoutes = ecoutesPage();
  retenirRelecture();
  await debutAu();
  // Veille sans notification : l'horloge avance, les minuteries sont arrêtées
  aHeure("7:40");
  await avancer(DELAI_REGLAGE_MS);
  expect(geo.appels).toHaveLength(0);
  expect(texte()).toContain("📍 Position indisponible");
  expect(texte()).not.toContain("Hors de la zone");
  expect(zones().map((z) => z.data.statut)).toEqual(["indispo"]);
  expect(ecoutes()).toBe(0);
});

test("réponse du téléphone arrivée plus de 30 s après le pointage (relecture de 3 s comprise) : « Position indisponible »", async () => {
  await monter();
  retenirRelecture();
  await debutAu();
  await avancer(DELAI_REGLAGE_MS);
  expect(geo.appels).toHaveLength(1);
  expect(texte()).toContain("📍 Vérification de la position…");
  // 28 s de veille : 28 s après la demande, mais 31 s après le pointage
  jest.setSystemTime(instantMq(J, "7:00") + 31000);
  await repondre(HORS);
  expect(texte()).toContain("📍 Position indisponible");
  expect(texte()).not.toContain("Hors de la zone");
  expect(zones().map((z) => z.data.statut)).toEqual(["indispo"]);
});

test("verrouillé pendant la relecture, contrôle désactivé entre-temps : rien n'est gardé ni affiché, écoute retirée", async () => {
  await monter();
  const ecoutes = ecoutesPage();
  const relacher = retenirRelecture();
  await debutAu();
  await premierPlan("hidden");
  mockEtat.reglage = { ...ACTIF, actif: false };
  await relacher();
  expect(geo.appels).toHaveLength(0);
  expect(texte()).not.toContain("📍");
  expect(zones()).toHaveLength(0);
  expect(fileZone()).toEqual([]);
  expect(ecoutes()).toBe(0);
  await premierPlan("visible");
});

test("cas nominal : relecture de 2 s, réponse 10 s plus tard : « Au Dépôt Kerlys » ; aucune écoute laissée", async () => {
  await monter();
  const ecoutes = ecoutesPage();
  const relacher = retenirRelecture();
  await debutAu();
  await avancer(2000);
  await relacher();
  expect(geo.appels).toHaveLength(1);
  expect(texte()).toContain("📍 Vérification de la position…");
  await avancer(10000);
  await repondre(DANS);
  expect(texte()).toContain("📍 Au Dépôt Kerlys");
  expect(zones().map((z) => z.data.statut)).toEqual(["dans"]);
  expect(ecoutes()).toBe(0);
});

test("« Vérification de la position… » affichée dès l'appui, pendant la relecture du réglage (garder l'app ouverte)", async () => {
  await monter();
  const relacher = retenirRelecture();
  await debutAu();
  // la relecture n'a pas encore répondu : aucun relevé demandé, mais la ligne est déjà là
  expect(geo.appels).toHaveLength(0);
  expect(texte()).toContain("C'est noté : début de journée à 7:00 (Dépôt Kerlys).");
  expect(texte()).toContain("📍 Vérification de la position…");
  await avancer(2000);
  await relacher();
  expect(geo.appels).toHaveLength(1);
  expect(texte()).toContain("📍 Vérification de la position…");
  await repondre(DANS);
  expect(texte()).toContain("📍 Au Dépôt Kerlys");
  expect(zones().map((z) => z.data.statut)).toEqual(["dans"]);
});

test("ligne affichée dès l'appui puis effacée : contrôle désactivé entre-temps, appris par la relecture", async () => {
  await monter();
  const relacher = retenirRelecture();
  mockEtat.reglage = { ...ACTIF, actif: false };
  await debutAu();
  expect(texte()).toContain("📍 Vérification de la position…");   // dernier réglage connu : actif
  await relacher();
  expect(geo.appels).toHaveLength(0);
  expect(texte()).toContain("C'est noté : début de journée à 7:00 (Dépôt Kerlys).");
  expect(texte()).not.toContain("📍");
  expect(texte()).not.toContain(MENTION);
  expect(zones()).toHaveLength(0);
});

test("ligne affichée dès l'appui puis effacée : note retirée par l'admin, apprise par la relecture", async () => {
  await monter();
  const relacher = retenirRelecture();
  mockEtat.note = undefined;
  await debutAu();
  expect(texte()).toContain("📍 Vérification de la position…");   // dernière fiche connue : note remise
  await relacher();
  expect(geo.appels).toHaveLength(0);
  expect(texte()).not.toContain("📍");
  expect(zones()).toHaveLength(0);
});

test("dernier réglage connu désactivé : rien ne s'affiche à l'appui, ni pendant ni après la relecture", async () => {
  await monter({}, { ...ACTIF, actif: false });
  const relacher = retenirRelecture();
  await debutAu();
  expect(texte()).toContain("C'est noté : début de journée à 7:00 (Dépôt Kerlys).");
  expect(texte()).not.toContain("📍");
  await relacher();
  expect(geo.appels).toHaveLength(0);
  expect(texte()).not.toContain("📍");
  expect(texte()).not.toContain(MENTION);
  expect(zones()).toHaveLength(0);
});
