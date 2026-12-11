import React from "react";
import { createRoot } from "react-dom/client";
import PointageAdmin from "./PointageAdmin";
import { instantMq } from "../pointage/tempsMq";
import { lieuOk } from "../pointage/reglesLieu.testutil";
import { reglageZoneOk, supprimerZoneOk } from "../pointage/reglesZone.testutil";

const act = React.act || require("react-dom/test-utils").act;

// Contrôle de zone dans RH › Pointage (décisions du 10/12/2026) : activation, réglage des zones,
// « À vérifier », badges du détail du jour, conservation 2 mois.
// Firestore simulé : mockBase est la base ; chaque écriture est notée dans mockEcrits (setDoc :
// { chemin, data } ; batch : { batch: [{ chemin, data } ou { chemin, supprime: true }…] }).
// reglage : config/pointageZone (null : jamais réglé) ; refuserReglage : lecture refusée (règles
// pas publiées) ; refuserEcriture : écriture du réglage refusée ; horsLigne : toute lecture échoue.
// mockLecturesZones : chaque lecture de pointages/{sid}/zones ({ sid, contraintes }).
const mockBase = { users: [], journaux: {}, zones: {}, reglage: null, refuserReglage: false, refuserEcriture: false, horsLigne: false };
const mockEcrits = [];
const mockLecturesZones = [];
let mockN = 0;
jest.mock("../firebase", () => ({ db: {} }));
jest.mock("firebase/firestore", () => {
  const instantane = (docs) => ({ docs: docs.map((d) => ({ id: d.id, data: () => d.data })) });
  const refus = () => Object.assign(new Error("refusé"), { code: "permission-denied" });
  const reseau = () => Object.assign(new Error("hors ligne"), { code: "unavailable" });
  const enBase = ({ chemin, data, supprime }) => {
    const p = chemin.split("/");
    if (chemin === "config/pointageZone") { mockBase.reglage = data; return; }
    const [, sid, sous, id] = p;
    const rangement = sous === "zones" ? mockBase.zones : mockBase.journaux;
    rangement[sid] = (rangement[sid] || []).filter((d) => d.id !== id);
    if (!supprime) rangement[sid].push({ id, data });
  };
  const filtrer = (docs, contraintes = []) => {
    let l = docs.slice();
    contraintes.forEach((c) => {
      if (c.where) {
        const [champ, op, v] = c.where;
        l = l.filter((d) => ({ ">=": d.data[champ] >= v, "<=": d.data[champ] <= v, "<": d.data[champ] < v })[op]);
      }
    });
    if (contraintes.some((c) => c.orderBy)) l.sort((a, b) => a.data.jour.localeCompare(b.data.jour));
    const n = contraintes.find((c) => c.limit);
    return n ? l.slice(0, n.limit) : l;
  };
  return {
    collection: (_db, ...p) => ({ chemin: p.join("/") }),
    doc: (base, ...p) => (p.length
      ? { id: p[p.length - 1], chemin: [base && base.chemin, ...p].filter(Boolean).join("/") }
      : { id: `auto${++mockN}`, chemin: `${base.chemin}/auto${mockN}` }),
    query: (c, ...contraintes) => ({ chemin: c.chemin, contraintes }),
    where: (champ, op, valeur) => ({ where: [champ, op, valeur] }),
    orderBy: (champ) => ({ orderBy: champ }),
    limit: (n) => ({ limit: n }),
    getDoc: (ref) => {
      if (mockBase.horsLigne) return Promise.reject(reseau());
      if (ref.chemin !== "config/pointageZone") return Promise.reject(refus());
      if (mockBase.refuserReglage) return Promise.reject(refus());
      return Promise.resolve(mockBase.reglage ? { exists: () => true, data: () => mockBase.reglage } : { exists: () => false });
    },
    getDocs: (q) => (mockBase.horsLigne ? Promise.reject(reseau())
      : Promise.resolve(instantane(filtrer({ users: mockBase.users.filter(Boolean) }[q.chemin] || [], q.contraintes)))),
    getDocsFromServer: (q) => {
      if (mockBase.horsLigne) return Promise.reject(reseau());
      const [, sid, sous] = q.chemin.split("/");
      if (sous === "absences") return Promise.resolve(instantane([]));
      if (sous === "zones") {
        mockLecturesZones.push({ sid, contraintes: q.contraintes || [] });
        if (mockBase.refuserReglage) return Promise.reject(refus());
        return Promise.resolve(instantane(filtrer((mockBase.zones[sid] || []).slice(), q.contraintes)));
      }
      return Promise.resolve(instantane(filtrer(mockBase.journaux[sid] || [], q.contraintes)));
    },
    getDocFromServer: () => Promise.resolve({ exists: () => false, metadata: { hasPendingWrites: false } }),
    setDoc: (ref, data) => {
      if (ref.chemin === "config/pointageZone" && mockBase.refuserEcriture) return Promise.reject(refus());
      const e = { chemin: ref.chemin, data };
      mockEcrits.push(e);
      enBase(e);
      return Promise.resolve();
    },
    updateDoc: (ref, data) => {
      const e = { chemin: ref.chemin, data };
      mockEcrits.push(e);
      const u = mockBase.users.find((x) => x && `users/${x.id}` === ref.chemin);
      Object.entries(data).forEach(([k, v]) => { if (v === "SUPPRIMER") delete u.data[k]; else u.data[k] = v; });
      return Promise.resolve();
    },
    deleteField: () => "SUPPRIMER",
    writeBatch: () => {
      const ops = [];
      return {
        set: (ref, data) => { ops.push({ chemin: ref.chemin, data }); },
        delete: (ref) => { ops.push({ chemin: ref.chemin, supprime: true }); },
        commit: () => { mockEcrits.push({ batch: ops }); ops.forEach(enBase); return Promise.resolve(); },
      };
    },
    serverTimestamp: () => "serveur",
    Timestamp: { fromMillis: (ms) => ({ ms, toMillis: () => ms }) },
  };
});

const J = "2026-12-14";   // lundi
const A = (hhmm, jour = J) => instantMq(jour, hhmm);
const ts = (ms) => ({ toMillis: () => ms });
// Zones fictives (aucune coordonnée réelle de dépôt)
const KERLYS = { lat: 14.5, lng: -60.9, rayon: 150 };
const DILLON = { lat: 14.7, lng: -61.1, rayon: 200 };
let racine;
let conteneur;
let numero = 0;
let admin;
let admins = [];   // admins montés pendant le test (un neuf à chaque montage)
let geo;

const vider = async () => { for (let i = 0; i < 25; i++) await act(async () => { await Promise.resolve(); }); };
const texte = () => {
  const c = conteneur.cloneNode(true);
  c.querySelectorAll("style").forEach((x) => x.remove());
  return c.textContent.replace(/ /g, " ");
};
const boutons = () => Array.from(document.body.querySelectorAll("button"));
const bouton = (t, n = 0) => boutons().filter((x) => x.textContent.trim() === t)[n];
const cliquerEl = async (el) => { await act(async () => { el.dispatchEvent(new MouseEvent("click", { bubbles: true })); }); await vider(); };
const cliquer = async (t, n = 0) => {
  const b = bouton(t, n);
  if (!b) throw new Error(`Bouton introuvable : ${t}`);
  await cliquerEl(b);
};
const saisir = async (selecteur, valeur) => {
  const el = document.body.querySelector(selecteur);
  const setter = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(el), "value").set;
  await act(async () => {
    setter.call(el, valeur);
    el.dispatchEvent(new Event("input", { bubbles: true }));
    el.dispatchEvent(new Event("change", { bubbles: true }));
  });
  await vider();
};
const cocher = async (t) => {
  const l = Array.from(document.body.querySelectorAll("label.pa-case")).find((x) => x.textContent === t);
  if (!l) throw new Error(`Case introuvable : ${t}`);
  await cliquerEl(l.querySelector("input"));
};
const panneau = () => document.body.querySelector("#pa-zone").textContent.replace(/ /g, " ");
const ligneDe = (prenom) => Array.from(document.body.querySelectorAll(".pa-auj.pa-clic")).find((r) => r.textContent.startsWith(prenom));
const ligneGrille = (debut) => Array.from(document.body.querySelectorAll(".pa-jour.pa-clic")).find((r) => r.textContent.startsWith(debut));
const avancer = async (ms) => { await act(async () => { jest.advanceTimersByTime(ms); }); await vider(); };
const reglages = () => mockEcrits.filter((e) => e.chemin === "config/pointageZone");
const CASES = ["Chaque technicien a signé la note d'information", "Le registre RGPD est à jour", "L'analyse d'impact (AIPD) est faite"];

// Pointage direct du journal
const pt = (id, jour, hhmm, nature, lieu, uid = "u1") => ({
  id,
  data: {
    type: nature === "debut" || nature === "reprise" ? "entree" : "sortie", nature, heure: ts(A(hhmm, jour)), heureTel: ts(A(hhmm, jour) - 3000),
    jour, source: "app", par: uid, ...(lieu ? { lieu } : {}),
  },
});
const zr = (id, statut, jour, nature = "debut", lieu = "depot-kerlys", uid = "u1") => ({
  id, data: { statut, lieu, nature, jour, par: uid, creeLe: ts(A("8:00", jour)) },
});

// Un admin neuf à chaque montage (cache du module vide) ; memeAdmin : réouverture de l'écran par le
// même admin, l'app restée ouverte (cache gardé)
const monter = async ({ memeAdmin = false } = {}) => {
  if (racine) { act(() => racine.unmount()); conteneur.remove(); }
  if (!memeAdmin) admin = `adm${++numero}`;
  admins.push(admin);
  mockBase.users[0] = { id: admin, data: { role: "admin", prenom: "Direction" } };
  conteneur = document.createElement("div");
  document.body.appendChild(conteneur);
  racine = createRoot(conteneur);
  await act(async () => { racine.render(<PointageAdmin user={{ uid: admin }} />); });
  await vider();
};

beforeAll(() => { global.IS_REACT_ACT_ENVIRONMENT = true; });
beforeEach(async () => {
  jest.useFakeTimers("modern");
  jest.setSystemTime(A("9:30"));
  mockEcrits.length = 0;
  mockLecturesZones.length = 0;
  admins = [];
  mockBase.users = [
    null,
    { id: "u1", data: { role: "technicien", prenom: "Paul", salarie: "s01", heuresHebdo: 35, noteZoneLe: "2026-12-01" } },
    { id: "u2", data: { role: "technicien", prenom: "Rémi", salarie: "s02", heuresHebdo: 35 } },
  ];
  // Paul : jeu. 10/12 et ven. 11/12 complets (5 h), lun. 14/12 en poste depuis 7:00
  mockBase.journaux = {
    s01: [
      pt("p1", "2026-12-10", "7:00", "debut", "depot-kerlys"), pt("p2", "2026-12-10", "12:00", "fin", "depot-dillon3000"),
      pt("p3", "2026-12-11", "7:00", "debut", "depot-kerlys"), pt("p4", "2026-12-11", "12:00", "fin", "depot-kerlys"),
      pt("p5", J, "7:00", "debut", "depot-dillon3000"),
    ],
  };
  mockBase.zones = {};
  mockBase.reglage = null;
  mockBase.refuserReglage = false;
  mockBase.refuserEcriture = false;
  mockBase.horsLigne = false;
  geo = { appels: [], suivis: 0 };
  geo.getCurrentPosition = (ok, err, options) => geo.appels.push({ ok, err, options });
  geo.watchPosition = () => { geo.suivis++; };
  Object.defineProperty(global.navigator, "geolocation", { value: geo, configurable: true, writable: true });
  racine = null;
});
afterEach(() => {
  try {
    expect(geo.suivis).toBe(0);
    const tous = mockEcrits.flatMap((e) => e.batch || [e]);
    tous.filter((e) => e.chemin.includes("/journal/") && e.data).forEach((e) => expect(lieuOk(e.data)).toBe(true));
    // Réglage écrit par un admin de ce test : accepté par les règles ; zones : jamais écrites par
    // l'admin, seulement supprimées
    tous.filter((e) => e.chemin === "config/pointageZone").forEach((e) => {
      expect(admins).toContain(e.data.par);
      expect(reglageZoneOk(e.data, { role: "admin", uid: e.data.par })).toBe(true);
    });
    tous.filter((e) => e.chemin.includes("/zones/")).forEach((e) => {
      expect(e.supprime).toBe(true);
      expect(supprimerZoneOk({ role: "admin" })).toBe(true);
    });
    // Fiches users : seule la date de remise de la note est écrite (ou effacée)
    tous.filter((e) => e.chemin.startsWith("users/")).forEach((e) => {
      expect(Object.keys(e.data)).toEqual(["noteZoneLe"]);
      expect(e.data.noteZoneLe === "SUPPRIMER" || /^\d{4}-\d{2}-\d{2}$/.test(e.data.noteZoneLe)).toBe(true);
    });
  } finally {
    act(() => racine.unmount());
    conteneur.remove();
    racine = null;
    jest.useRealTimers();
  }
});

test("désactivé par défaut : l'activation demande les 3 cases et une zone réglée ; « lat, lng » collé", async () => {
  await monter();
  expect(panneau()).toContain("Contrôle de zoneDésactivé");
  expect(panneau()).toContain("Résultats de zone gardés 2 mois");
  expect(panneau()).toContain("Dépôt KerlysPas réglée : aucune vérification pour ce dépôt");
  expect(panneau()).toContain("Dépôt Dillon 3000Pas réglée : aucune vérification pour ce dépôt");
  expect(bouton("Activer le contrôle de zone").disabled).toBe(true);
  for (const c of CASES) await cocher(c);
  expect(bouton("Activer le contrôle de zone").disabled).toBe(true);
  expect(panneau()).toContain("Règle d'abord la zone d'au moins un dépôt.");

  // Coller « lat, lng » pour le Dépôt Kerlys : format, Martinique, rayon
  await cliquer("Coller « lat, lng »");
  expect(document.body.querySelector("#pa-zone-rayon").value).toBe("150");
  await saisir("#pa-zone-coord", "n'importe quoi");
  await cliquer("Enregistrer la zone");
  expect(panneau()).toContain("Colle « latitude, longitude » copié de Google Maps (ex. 14.6, -61.0).");
  await saisir("#pa-zone-coord", "48.8566, 2.3522");
  await cliquer("Enregistrer la zone");
  expect(panneau()).toContain("Ce point n'est pas en Martinique : vérifie le copier-coller.");
  await saisir("#pa-zone-coord", "-60.9, 14.5");
  await cliquer("Enregistrer la zone");
  expect(panneau()).toContain("Latitude et longitude inversées : la latitude (14,…) vient d'abord.");
  await saisir("#pa-zone-coord", "14.5, -60.9");
  await saisir("#pa-zone-rayon", "40");
  await cliquer("Enregistrer la zone");
  expect(panneau()).toContain("Rayon entre 50 et 500 m.");
  expect(reglages()).toHaveLength(0);
  await saisir("#pa-zone-rayon", "150");
  await cliquer("Enregistrer la zone");
  expect(reglages()).toEqual([{
    chemin: "config/pointageZone",
    data: { actif: false, zones: { "depot-kerlys": KERLYS }, modifieLe: "serveur", par: admin },
  }]);
  expect(panneau()).toContain("Zone du Dépôt Kerlys enregistrée (rayon 150 m).");
  expect(panneau()).toContain("Dépôt KerlysZone réglée : rayon 150 m");
  expect(panneau()).toContain("Contrôle de zoneDésactivé");
  // Aucune coordonnée affichée
  expect(texte()).not.toContain("14.5");
  expect(texte()).not.toContain("60.9");

  // Les cases cochées avant restent cochées ; il en faut 3
  expect(bouton("Activer le contrôle de zone").disabled).toBe(false);
  await cocher(CASES[1]);
  expect(bouton("Activer le contrôle de zone").disabled).toBe(true);
  await cocher(CASES[1]);
  await cliquer("Activer le contrôle de zone");
  expect(reglages()[1].data).toEqual({ actif: true, zones: { "depot-kerlys": KERLYS }, modifieLe: "serveur", par: admin });
  expect(panneau()).toContain("Contrôle de zoneActivé");
  expect(panneau()).toContain("Contrôle de zone activé.");
  expect(bouton("Activer le contrôle de zone")).toBeUndefined();

  // Modifier le rayon d'une zone réglée : l'activation ne change pas
  await cliquer("Modifier le rayon");
  await saisir("#pa-zone-rayon", "220");
  await cliquer("Enregistrer la zone");
  expect(reglages()[2].data).toEqual({ actif: true, zones: { "depot-kerlys": { ...KERLYS, rayon: 220 } }, modifieLe: "serveur", par: admin });

  // Désactiver : les 3 cases sont à recocher pour réactiver
  await cliquer("Désactiver");
  expect(reglages()[3].data.actif).toBe(false);
  expect(panneau()).toContain("Contrôle de zoneDésactivé");
  expect(Array.from(document.body.querySelectorAll("label.pa-case input")).map((i) => i.checked)).toEqual([false, false, false]);

  // Relu à la réouverture de l'écran
  await monter();
  expect(panneau()).toContain("Dépôt KerlysZone réglée : rayon 220 m");
  expect(panneau()).toContain("Contrôle de zoneDésactivé");
  expect(geo.appels).toHaveLength(0);
});

test("« Mesurer ici » : relevés pendant 15 s, moyenne pondérée, précision affichée ; refusée au-delà de 50 m", async () => {
  await monter();
  // Le faux GPS répond 2 s après chaque demande, avec la précision voulue
  let precision = 10;
  let k = 0;
  geo.getCurrentPosition = (ok, err, options) => {
    geo.appels.push({ options });
    const i = k++;
    setTimeout(() => ok({ coords: { latitude: 14.6 + (i % 2) * 0.0001, longitude: -61.0, accuracy: precision } }), 2000);
  };
  await cliquer("Mesurer ici", 1);   // Dépôt Dillon 3000
  expect(panneau()).toContain("Mesurer ici : Dépôt Dillon 3000");
  expect(panneau()).toContain("Mesure en cours… ne bouge pas.");
  expect(bouton("Enregistrer la zone")).toBeUndefined();
  for (let i = 0; i < 20; i++) await avancer(1000);
  expect(geo.appels.length).toBeGreaterThanOrEqual(4);
  expect(geo.appels.length).toBeLessThanOrEqual(6);
  geo.appels.forEach((a) => expect(a.options).toMatchObject({ enableHighAccuracy: true, maximumAge: 0 }));
  const n = geo.appels.length;
  expect(panneau()).toContain(`Mesure réussie : précision ± 10 m (${n} relevés).`);
  await saisir("#pa-zone-rayon", "120");
  await cliquer("Enregistrer la zone");
  const z = reglages()[0].data.zones["depot-dillon3000"];
  expect(Object.keys(reglages()[0].data.zones)).toEqual(["depot-dillon3000"]);
  expect(z.rayon).toBe(120);
  expect(z.lng).toBe(-61);
  expect(z.lat).toBeGreaterThanOrEqual(14.6);
  expect(z.lat).toBeLessThanOrEqual(14.6001);
  expect(panneau()).toContain("Zone du Dépôt Dillon 3000 enregistrée (rayon 120 m).");

  // Précision de 80 m : refusée, rien n'est écrit ; « Recommencer »
  precision = 80;
  await cliquer("Mesurer ici", 0);
  for (let i = 0; i < 20; i++) await avancer(1000);
  expect(panneau()).toContain("Précision insuffisante (± 80 m, il faut 50 m au plus) : sors du bâtiment ou approche-toi d'une ouverture, puis recommence.");
  expect(bouton("Enregistrer la zone")).toBeUndefined();
  expect(bouton("Recommencer")).toBeTruthy();
  expect(reglages()).toHaveLength(1);
  precision = 6;
  await cliquer("Recommencer");
  for (let i = 0; i < 20; i++) await avancer(1000);
  expect(panneau()).toContain("Mesure réussie : précision ± 6 m");
  await cliquer("Enregistrer la zone");
  expect(Object.keys(reglages()[1].data.zones).sort()).toEqual(["depot-dillon3000", "depot-kerlys"]);
  expect(reglages()[1].data.zones["depot-kerlys"].rayon).toBe(150);
  expect(reglages()[1].data.actif).toBe(false);
  expect(geo.suivis).toBe(0);
});

test("« Mesurer ici » : localisation refusée par le téléphone", async () => {
  await monter();
  geo.getCurrentPosition = (ok, err) => { geo.appels.push({}); err({ code: 1 }); };
  await cliquer("Mesurer ici");
  expect(panneau()).toContain("Localisation refusée par ce téléphone : autorise-la pour ce site, puis recommence.");
  expect(reglages()).toHaveLength(0);
  await cliquer("Annuler");
  expect(bouton("Mesurer ici")).toBeTruthy();
});

test("écriture du réglage refusée (règles pas publiées) : message, rien ne change", async () => {
  mockBase.refuserEcriture = true;
  await monter();
  await cliquer("Coller « lat, lng »");
  await saisir("#pa-zone-coord", "14.5, -60.9");
  await cliquer("Enregistrer la zone");
  expect(panneau()).toContain("Refusé par les règles Firestore : publie d'abord les règles du contrôle de zone (firestore-regles-zone.rules).");
  expect(panneau()).toContain("Pas réglée");
  expect(reglages()).toHaveLength(0);
});

test("lecture du réglage refusée (règles pas publiées) : panneau en lecture seule, le reste de l'écran comme avant", async () => {
  mockBase.refuserReglage = true;
  await monter();
  expect(panneau()).toContain("Lecture du réglage refusée : les règles du contrôle de zone (firestore-regles-zone.rules) ne sont pas encore publiées.");
  expect(bouton("Mesurer ici")).toBeUndefined();
  expect(bouton("Activer le contrôle de zone")).toBeUndefined();
  expect(ligneDe("Paul").textContent).toContain("En poste depuis 7:00");
  expect(ligneDe("Paul").textContent).toContain("—");   // rien à vérifier
  expect(mockEcrits).toHaveLength(0);
});

test("« À vérifier » : chaque hors zone, position non vérifiée 3 fois ce mois ; badges du détail ; ni carte ni coordonnées", async () => {
  mockBase.reglage = { actif: true, zones: { "depot-kerlys": KERLYS, "depot-dillon3000": DILLON }, modifieLe: ts(A("8:00", "2026-12-09")), par: "x" };
  mockBase.zones = {
    s01: [
      zr("p1", "hors", "2026-12-10"), zr("p2", "dans", "2026-12-10", "fin", "depot-dillon3000"),
      zr("p3", "refus", "2026-12-11"), zr("p4", "indispo", "2026-12-11", "fin"),
      zr("p5", "incertain", J, "debut", "depot-dillon3000"),
      zr("p6", "hors", "2026-12-12"), zr("p7", "refus", "2026-12-12", "fin"),
    ],
  };
  // Sam. 12/12 : pointages annulés par l'admin (choisis par erreur) : leurs résultats ne comptent plus
  mockBase.journaux.s01.push(
    pt("p6", "2026-12-12", "7:00", "debut", "depot-kerlys"), pt("p7", "2026-12-12", "9:00", "fin", "depot-kerlys"),
    { id: "annul-p6", data: { type: "annulation", annule: "p6", jour: "2026-12-12", source: "admin", motif: "erreur", par: "x", creeLe: ts(A("10:00", "2026-12-12")) } },
    { id: "annul-p7", data: { type: "annulation", annule: "p7", jour: "2026-12-12", source: "admin", motif: "erreur", par: "x", creeLe: ts(A("10:00", "2026-12-12")) } },
  );
  await monter();
  expect(ligneDe("Paul").textContent).toContain("À vérifier (2)");
  expect(texte()).toContain("À vérifier (2)jeu. 10/12Début de journée 7:00 : hors de la zone du Dépôt Kerlys›lun. 14/12Position non vérifiée 3 fois ce mois : refusée 1, indisponible 1, imprécise 1›");
  expect(ligneDe("Rémi").textContent).not.toContain("À vérifier");

  // Détail du jeu. 10/12 : badge à côté du lieu de début et du lieu de fin
  await cliquerEl(ligneGrille("jeu. 10/12"));
  expect(texte()).toContain("Lieu du début : Dépôt Kerlys 📍 hors zone");
  expect(texte()).toContain("Lieu de fin : Dépôt Dillon 3000 📍 au dépôt");
  expect(texte()).toContain("Lieu : Dépôt Kerlys 📍 hors zone");
  expect(document.body.querySelector(".pa-b-zone-hors").textContent).toBe("📍 hors zone");
  await cliquer("Fermer ✕");
  await cliquerEl(ligneGrille("ven. 11/12"));
  expect(texte()).toContain("Lieu du début : Dépôt Kerlys 📍 position refusée");
  expect(texte()).toContain("Lieu de fin : Dépôt Kerlys 📍 position indisponible");
  await cliquer("Fermer ✕");
  await cliquerEl(ligneDe("Paul"));
  expect(texte()).toContain("Lieu du début : Dépôt Dillon 3000 📍 position imprécise");
  await cliquer("Fermer ✕");
  // Ni carte ni coordonnées (le réglage en contient : jamais affichées)
  ["14.5", "60.9", "14.7", "61.1", "km"].forEach((t) => expect(texte()).not.toContain(t));
  expect(document.body.querySelector("iframe, canvas, img")).toBeNull();

  // Le badge du pointage annulé reste dans le détail du jour
  await cliquerEl(ligneGrille("sam. 12/12"));
  expect(texte()).toContain("Lieu : Dépôt Kerlys 📍 hors zone");
  await cliquer("Fermer ✕");

  // Deux seulement : pas de ligne « non vérifiée »
  mockBase.zones.s01 = mockBase.zones.s01.filter((z) => z.id !== "p5");
  await monter();
  expect(ligneDe("Paul").textContent).toContain("À vérifier (1)");
  expect(texte()).not.toContain("Position non vérifiée");
});

test("CSV : aucune colonne ni valeur du contrôle de zone", async () => {
  mockBase.reglage = { actif: true, zones: { "depot-kerlys": KERLYS }, modifieLe: ts(0), par: "x" };
  mockBase.zones = { s01: [zr("p1", "hors", "2026-12-10"), zr("p5", "dans", J, "debut", "depot-dillon3000")] };
  const fichiers = [];
  const BlobAvant = global.Blob;
  global.Blob = class { constructor(parts) { fichiers.push(parts.join("")); } };
  global.URL.createObjectURL = () => "blob:test";
  global.URL.revokeObjectURL = () => {};
  const clic = jest.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
  try {
    await monter();
    await cliquer("Exporter le mois (CSV)");
    await cliquer("Tous les salariés (CSV)");
  } finally {
    global.Blob = BlobAvant;
    clic.mockRestore();
  }
  expect(fichiers).toHaveLength(2);
  fichiers.forEach((f) => ["zone", "Zone", "hors", "dépôt (vérifié)", "position"].forEach((t) => expect(f).not.toContain(t)));
  expect(fichiers[0]).toContain("10/12/2026;Paul;7:00;12:00;");
});

test("conservation : à l'ouverture, les résultats de plus de 2 mois sont supprimés pour tous, sans message ; le journal n'est pas touché", async () => {
  // Lundi 14/12/2026 : limite = 13/10/2026
  mockBase.zones = {
    s01: [zr("v1", "hors", "2026-10-12"), zr("v2", "dans", "2026-10-13"), zr("p1", "hors", "2026-12-10")],
    s02: [zr("v3", "refus", "2026-09-30", "debut", "depot-kerlys", "u2"), zr("v4", "refus", "2026-10-01", "fin", "depot-kerlys", "u2")],
  };
  await monter();
  const supprimes = mockEcrits.flatMap((e) => e.batch || [e]).filter((e) => e.supprime).map((e) => e.chemin).sort();
  expect(supprimes).toEqual(["pointages/s01/zones/v1", "pointages/s02/zones/v3", "pointages/s02/zones/v4"]);
  expect(mockEcrits.flatMap((e) => e.batch || [e]).filter((e) => !e.supprime)).toEqual([]);
  expect(mockBase.zones.s01.map((z) => z.id)).toEqual(["v2", "p1"]);
  expect(mockBase.zones.s02).toEqual([]);
  expect(mockBase.journaux.s01).toHaveLength(5);
  expect(texte()).not.toContain("supprim");
  expect(panneau()).toContain("Résultats de zone gardés 2 mois");
  // Seconde ouverture : plus rien à supprimer
  mockEcrits.length = 0;
  await monter();
  expect(mockEcrits).toEqual([]);
  // L'app reste ouverte 2 jours (même admin) : le résultat du 13/10 a dépassé 2 mois, il est
  // supprimé à la réouverture, sans relire toute la sous-collection
  jest.setSystemTime(A("9:30", "2026-12-16"));
  mockLecturesZones.length = 0;
  await monter({ memeAdmin: true });
  expect(mockEcrits.flatMap((e) => e.batch || [e]).map((e) => e.chemin)).toEqual(["pointages/s01/zones/v2"]);
  expect(mockBase.zones.s01.map((z) => z.id)).toEqual(["p1"]);
  mockLecturesZones.forEach((l) => expect(l.contraintes).toHaveLength(1));
});

test("lectures : au 1er affichage, une seule lecture par salarié ; à la réouverture et sur ↻, seulement les 7 derniers jours", async () => {
  mockBase.zones = { s01: [zr("p1", "hors", "2026-12-10"), zr("p5", "dans", J, "debut", "depot-dillon3000")] };
  await monter();
  // Paul est le salarié choisi dans « Décompte » : sa sous-collection n'est pas lue deux fois
  expect(mockLecturesZones.map((l) => l.sid).sort()).toEqual(["s01", "s02"]);
  expect(mockLecturesZones.every((l) => l.contraintes.length === 0)).toBe(true);
  expect(ligneDe("Paul").textContent).toContain("À vérifier (1)");
  // Un résultat arrive (Rémi, aujourd'hui) ; réouverture de l'écran : les 7 derniers jours seulement
  mockBase.zones.s02 = [zr("r1", "hors", J, "debut", "depot-kerlys", "u2")];
  mockLecturesZones.length = 0;
  await monter({ memeAdmin: true });
  expect(mockLecturesZones.map((l) => l.sid).sort()).toEqual(["s01", "s02"]);
  mockLecturesZones.forEach((l) => expect(l.contraintes).toEqual([{ where: ["jour", ">=", "2026-12-07"] }]));
  expect(ligneDe("Rémi").textContent).toContain("À vérifier (1)");
  expect(ligneDe("Paul").textContent).toContain("À vérifier (1)");   // le résultat du 10/12 est gardé du cache
  // ↻ : de même
  mockLecturesZones.length = 0;
  await cliquerEl(document.body.querySelector('button[title="Actualiser"]'));
  expect(mockLecturesZones).toHaveLength(2);
  mockLecturesZones.forEach((l) => expect(l.contraintes).toHaveLength(1));
});

test("hors connexion : le panneau dit « Réglage illisible » (pas « Chargement… » sans fin)", async () => {
  mockBase.horsLigne = true;
  const avertir = jest.spyOn(console, "warn").mockImplementation(() => {});
  try {
    await monter();
    expect(panneau()).toContain("Réglage illisible : vérifie le réseau, puis ↻.");
    expect(panneau()).not.toContain("Chargement…");
  } finally {
    avertir.mockRestore();
  }
});

test("« Mesurer ici » annulée puis relancée : seule la 2e mesure compte, la 1re s'arrête", async () => {
  await monter();
  // Le faux GPS répond 1 s après chaque demande ; position différente selon la mesure en cours
  let lat = 14.61;
  geo.getCurrentPosition = (ok, err, options) => {
    geo.appels.push({ options });
    const l = lat;
    setTimeout(() => ok({ coords: { latitude: l, longitude: -61.0, accuracy: 10 } }), 1000);
  };
  await cliquer("Mesurer ici", 0);   // Dépôt Kerlys, en arrivant
  await avancer(1000);
  await avancer(1000);
  await avancer(1000);
  await cliquer("Annuler");
  const avant = geo.appels.length;
  lat = 14.6;   // au centre du dépôt
  await avancer(1000);
  await avancer(1000);
  // la 1re mesure ne demande plus rien
  expect(geo.appels.length).toBeLessThanOrEqual(avant + 1);
  await cliquer("Mesurer ici", 0);
  for (let i = 0; i < 12; i++) await avancer(1000);
  // 13 s après la 1re : rien n'est affiché de la mesure annulée
  expect(panneau()).toContain("Mesure en cours… ne bouge pas.");
  expect(bouton("Enregistrer la zone")).toBeUndefined();
  for (let i = 0; i < 8; i++) await avancer(1000);
  expect(panneau()).toContain("Mesure réussie : précision ± 10 m");
  await cliquer("Enregistrer la zone");
  expect(reglages()[0].data.zones["depot-kerlys"].lat).toBe(14.6);
  // deux boucles jamais en parallèle : pas plus d'un relevé par seconde environ
  expect(geo.appels.length).toBeLessThanOrEqual(16);
});

test("« Coller « lat, lng » » : clavier texte (signe moins et espace possibles sur iPhone)", async () => {
  await monter();
  await cliquer("Coller « lat, lng »");
  const champ = document.body.querySelector("#pa-zone-coord");
  expect(champ.getAttribute("inputmode")).toBe("text");
  expect(champ.getAttribute("autocomplete")).toBe("off");
  expect(champ.getAttribute("spellcheck")).toBe("false");
  await saisir("#pa-zone-coord", "14,5 -60,9");
  await cliquer("Enregistrer la zone");
  expect(reglages()[0].data.zones["depot-kerlys"]).toEqual(KERLYS);
});

test("note d'information : date de remise notée par technicien, arrêt ; résultats listés et supprimés", async () => {
  mockBase.reglage = { actif: true, zones: { "depot-kerlys": KERLYS }, modifieLe: ts(0), par: "x" };
  mockBase.zones = { s01: [zr("p1", "hors", "2026-12-10"), zr("p3", "refus", "2026-12-11")] };
  await monter();
  const ligneTech = (sid) => document.body.querySelector(`[data-tech="${sid}"]`).textContent.replace(/ /g, " ");
  expect(ligneTech("s01")).toContain("PaulNote remise le 01/12/2026");
  expect(ligneTech("s02")).toContain("RémiNote pas remise : aucune vérification pour lui");
  expect(ligneDe("Paul").textContent).toContain("À vérifier (1)");

  // Rémi : note remise aujourd'hui (date modifiable, pas dans le futur)
  await cliquer("Note remise…");
  const champ = document.body.querySelector("#pa-zone-note-s02");
  expect(champ.value).toBe(J);
  await saisir("#pa-zone-note-s02", "2026-12-15");
  await cliquer("Enregistrer la date");
  expect(panneau()).toContain("Date de remise : aujourd'hui ou avant.");
  await saisir("#pa-zone-note-s02", "2026-12-11");
  await cliquer("Enregistrer la date");
  expect(mockEcrits.filter((e) => e.chemin === "users/u2")).toEqual([{ chemin: "users/u2", data: { noteZoneLe: "2026-12-11" } }]);
  expect(ligneTech("s02")).toContain("RémiNote remise le 11/12/2026");

  // Paul : ses résultats (2 mois), du plus récent au plus ancien ; suppression d'un résultat
  await cliquer("Résultats (2)");
  expect(ligneTech("s01")).toContain("ven. 11/12 · Début de journée · Dépôt Kerlys · position refusée");
  expect(ligneTech("s01")).toContain("jeu. 10/12 · Début de journée · Dépôt Kerlys · hors zone");
  expect(ligneTech("s01").indexOf("ven. 11/12")).toBeLessThan(ligneTech("s01").indexOf("jeu. 10/12"));
  ["14.5", "60.9"].forEach((t) => expect(texte()).not.toContain(t));
  await cliquer("Supprimer", 1);   // le hors zone du 10/12
  expect(ligneTech("s01")).toContain("Supprimer ce résultat ?");
  await cliquer("Oui, supprimer");
  const supprimes = mockEcrits.flatMap((e) => e.batch || []).filter((e) => e.supprime).map((e) => e.chemin);
  expect(supprimes).toEqual(["pointages/s01/zones/p1"]);
  expect(ligneTech("s01")).not.toContain("hors zone");
  expect(ligneDe("Paul").textContent).not.toContain("À vérifier");
  await cliquer("Fermer");

  // Paul : opposition acceptée, la vérification s'arrête pour lui
  await cliquer("Arrêter pour lui");
  expect(ligneTech("s01")).toContain("Arrêter la vérification pour Paul ?");
  await cliquer("Oui, arrêter");
  expect(mockEcrits.filter((e) => e.chemin === "users/u1")).toEqual([{ chemin: "users/u1", data: { noteZoneLe: "SUPPRIMER" } }]);
  expect(ligneTech("s01")).toContain("PaulNote pas remise : aucune vérification pour lui");
  // Relu à la réouverture
  await monter();
  expect(ligneTech("s01")).toContain("Note pas remise");
  expect(ligneTech("s02")).toContain("Note remise le 11/12/2026");
  expect(geo.appels).toHaveLength(0);
});
