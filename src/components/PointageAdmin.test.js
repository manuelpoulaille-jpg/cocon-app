import React from "react";
import { createRoot } from "react-dom/client";
import PointageAdmin from "./PointageAdmin";
import { instantMq } from "../pointage/tempsMq";

const act = React.act || require("react-dom/test-utils").act;

// Firestore simulé : mockBase est la base, chaque écriture y est ajoutée et notée dans mockEcrits
// (setDoc : { chemin, data } ; batch : { batch: [{ chemin, data }…] })
const mockBase = { users: [], journaux: {}, bons: [], indispos: [] };
const mockEcrits = [];
let mockN = 0;
jest.mock("../firebase", () => ({ db: {} }));
jest.mock("firebase/firestore", () => {
  const instantane = (docs) => ({ docs: docs.map((d) => ({ id: d.id, data: () => d.data })) });
  const enBase = ({ chemin, data }) => {
    const [, sid, , id] = chemin.split("/");
    (mockBase.journaux[sid] = mockBase.journaux[sid] || []).push({ id, data });
  };
  return {
    collection: (_db, ...p) => ({ chemin: p.join("/") }),
    doc: (base, ...p) => (p.length
      ? { id: p[p.length - 1], chemin: [base.chemin, ...p].filter(Boolean).join("/") }
      : { id: `auto${++mockN}`, chemin: `${base.chemin}/auto${mockN}` }),
    query: (c, ...contraintes) => ({ chemin: c.chemin, contraintes }),
    where: (champ, op, valeur) => ({ where: [champ, op, valeur] }),
    orderBy: (champ) => ({ orderBy: champ }),
    limit: (n) => ({ limit: n }),
    getDocs: (q) => Promise.resolve(instantane({ users: mockBase.users, indispos: mockBase.indispos, bons: mockBase.bons }[q.chemin] || [])),
    getDocsFromServer: (q) => {
      let docs = (mockBase.journaux[q.chemin.split("/")[1]] || []).slice();
      q.contraintes.forEach((c) => {
        if (c.where) docs = docs.filter((d) => (c.where[1] === ">=" ? d.data[c.where[0]] >= c.where[2] : d.data[c.where[0]] <= c.where[2]));
      });
      if (q.contraintes.some((c) => c.orderBy)) docs.sort((a, b) => a.data.jour.localeCompare(b.data.jour));
      const l = q.contraintes.find((c) => c.limit);
      return Promise.resolve(instantane(l ? docs.slice(0, l.limit) : docs));
    },
    getDocFromServer: () => Promise.resolve({ exists: () => false, metadata: { hasPendingWrites: false } }),
    setDoc: (ref, data) => { const e = { chemin: ref.chemin, data }; mockEcrits.push(e); enBase(e); return Promise.resolve(); },
    writeBatch: () => {
      const ops = [];
      return {
        set: (ref, data) => { ops.push({ chemin: ref.chemin, data }); },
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
let racine;
let conteneur;
let numero = 0;   // un admin neuf par test : le cache du module repart de zéro
let admin;

const vider = async () => { for (let i = 0; i < 25; i++) await act(async () => { await Promise.resolve(); }); };
// Texte affiché, sans la feuille de style de l'écran
const texte = () => {
  const c = conteneur.cloneNode(true);
  c.querySelectorAll("style").forEach((x) => x.remove());
  return c.textContent.replace(/ /g, " ");
};
const boutons = () => Array.from(document.body.querySelectorAll("button"));
const cliquerEl = async (el) => { await act(async () => { el.dispatchEvent(new MouseEvent("click", { bubbles: true })); }); await vider(); };
const cliquer = async (t) => {
  const b = boutons().find((x) => x.textContent.trim() === t);
  if (!b) throw new Error(`Bouton introuvable : ${t}`);
  await cliquerEl(b);
};
// Saisie dans un champ contrôlé par React (input ou select)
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
const ligneDe = (prenom) => Array.from(document.body.querySelectorAll(".pa-auj.pa-clic")).find((r) => r.textContent.startsWith(prenom));

beforeAll(() => { global.IS_REACT_ACT_ENVIRONMENT = true; });
beforeEach(async () => {
  jest.useFakeTimers("modern");
  jest.setSystemTime(A("9:30"));
  admin = `adm${++numero}`;
  mockEcrits.length = 0;
  mockBase.users = [
    { id: admin, data: { role: "admin", prenom: "Direction" } },
    { id: "u1", data: { role: "technicien", prenom: "Paul", salarie: "s01", heuresHebdo: 35 } },
    { id: "u2", data: { role: "bureau", prenom: "Rémi", salarie: "s02" } },
    { id: "u3", data: { role: "technicien", prenom: "Zoé", salarie: "s 03" } },
  ];
  mockBase.journaux = {
    s01: [{ id: "p1", data: { type: "entree", nature: "debut", heure: ts(A("7:00")), heureTel: ts(A("7:00") - 5000), jour: J,
      source: "app", par: "u1", lieu: "derogation", motifDerogation: "chantier" } }],
  };
  mockBase.bons = [];
  mockBase.indispos = [];
  conteneur = document.createElement("div");
  document.body.appendChild(conteneur);
  racine = createRoot(conteneur);
  await act(async () => { racine.render(<PointageAdmin user={{ uid: admin }} />); });
  await vider();
});
afterEach(() => {
  act(() => racine.unmount());
  conteneur.remove();
  jest.useRealTimers();
});

test("Aujourd'hui : une ligne par salarié, état, lieu, heures, à vérifier", () => {
  const g = ligneDe("Paul").textContent;
  expect(g).toContain("En poste depuis 7:00");
  expect(g).toContain("Dérogation : Départ direct chantier");
  expect(g).toContain("2 h 30");
  expect(g).toContain("À vérifier (1)");
  expect(ligneDe("Rémi").textContent).toContain("Pas encore commencé");
  expect(texte()).toContain("Fiche salarié incomplète : identifiant salarie invalide.");
  expect(texte()).not.toContain("Direction");
});

test("Décompte : total du mois, à vérifier, grille de la semaine", () => {
  expect(texte()).toContain("Total du mois : 2 h 30 · 1 jour travaillé · Contrat : 35 h par semaine");
  expect(texte()).toContain("À vérifier (1)lun. 14/12Dérogation : Départ direct chantier");
  expect(texte()).toContain("Semaine du lun. 14/12 au dim. 20/12");
  expect(texte()).toContain("Au-delà de 35 h : 0 min (indicatif)");
  expect(texte()).toContain("7:00–en cours");
});

test("détail du jour, puis annulation avec motif : document d'annulation, original barré", async () => {
  await cliquerEl(ligneDe("Paul"));
  expect(texte()).toContain("Détail du lundi 14/12 · Paul");
  expect(texte()).toContain("Début de journée · 7:00");
  expect(texte()).toContain("Heure serveur : 7:00:00 · Téléphone : 6:59:55");
  expect(texte()).toContain("Source : Pointage direct · Auteur : Paul");
  expect(texte()).toContain("Lieu : Dérogation : Départ direct chantier");

  await cliquer("Annuler");
  await saisir("#pa-motif-annul", "abcd");
  await cliquer("Confirmer l'annulation");
  expect(texte()).toContain("Motif obligatoire : 5 à 300 caractères.");
  expect(mockEcrits).toHaveLength(0);

  await saisir("#pa-motif-annul", " pointé par erreur, AB ");
  await cliquer("Confirmer l'annulation");
  expect(mockEcrits).toEqual([{
    chemin: "pointages/s01/journal/annul-p1",
    data: { type: "annulation", annule: "p1", jour: J, source: "admin", motif: "pointé par erreur, AB", par: admin, creeLe: "serveur" },
  }]);
  expect(texte()).toContain("Annulation enregistrée : Début de journée 7:00. Le pointage reste visible, barré.");
  expect(texte()).toContain("Annulé par admin");
  expect(texte()).toContain("« pointé par erreur, AB »");
  expect(ligneDe("Paul").textContent).toContain("Pas encore commencé");
});

test("corriger une heure : annulation et ajout avec remplace dans un seul batch", async () => {
  await cliquerEl(ligneDe("Paul"));
  await cliquer("Corriger l'heure");
  expect(document.body.querySelector("#pa-nature").value).toBe("debut");
  expect(document.body.querySelector("#pa-heure").value).toBe("07:00");
  expect(document.body.querySelector("#pa-lieu").value).toBe("derogation");
  await saisir("#pa-heure", "06:30");
  await saisir("#pa-motif", "arrivé à 6:30, AB");
  await cliquer("Enregistrer la correction");
  expect(mockEcrits).toHaveLength(1);
  const [annul, ajout] = mockEcrits[0].batch;
  expect(annul).toEqual({
    chemin: "pointages/s01/journal/annul-p1",
    data: { type: "annulation", annule: "p1", jour: J, source: "admin", motif: "arrivé à 6:30, AB", par: admin, creeLe: "serveur" },
  });
  expect(ajout.chemin).toMatch(/^pointages\/s01\/journal\/auto\d+$/);
  expect(Object.keys(ajout.data).sort()).toEqual(["creeLe", "heure", "jour", "lieu", "motif", "motifDerogation", "nature", "par", "remplace", "source", "type"]);
  expect(ajout.data).toMatchObject({
    type: "entree", nature: "debut", jour: J, source: "admin", motif: "arrivé à 6:30, AB", lieu: "derogation",
    motifDerogation: "chantier", par: admin, creeLe: "serveur", remplace: "p1", heure: { ms: A("6:30") },
  });
  expect(texte()).toContain("Correction enregistrée : Début de journée 7:00 → Début de journée 6:30.");
  expect(texte()).toContain("Remplace : Début de journée 7:00");
  expect(ligneDe("Paul").textContent).toContain("En poste depuis 6:30");
});

test("ajouter un pointage : document admin, badge, état mis à jour", async () => {
  await cliquerEl(ligneDe("Paul"));
  await cliquer("+ Ajouter un pointage");
  await saisir("#pa-nature", "fin");
  await saisir("#pa-heure", "10:00");
  await saisir("#pa-motif", "oubli signalé, AB");
  await cliquer("Ajouter");
  expect(texte()).toContain("Cette heure n'est pas encore passée.");
  await saisir("#pa-heure", "09:00");
  await cliquer("Ajouter");
  expect(mockEcrits).toHaveLength(1);
  expect(mockEcrits[0].data).toEqual({
    type: "sortie", nature: "fin", jour: J, source: "admin", motif: "oubli signalé, AB", heure: expect.objectContaining({ ms: A("9:00") }),
    par: admin, creeLe: "serveur",
  });
  expect(texte()).toContain("Ajout enregistré : Fin de journée 9:00.");
  expect(texte()).toContain("Fin de journée · 9:00 ajouté par l'admin");
  expect(ligneDe("Paul").textContent).toContain("Journée terminée à 9:00");
});

test("bons relus : la lecture la plus récente l'emporte, même après un autre mois", async () => {
  mockBase.bons = [{ id: "b1", data: { techNom: "Paul", datePrevue: J } }];
  await cliquer("↻");
  await cliquerEl(document.body.querySelector('[aria-label="Mois précédent"]'));
  await cliquerEl(document.body.querySelector('[aria-label="Mois suivant"]'));
  expect(texte()).toContain("1 bon prévu");
  // Paul arrive sur son bon, puis ↻ : la copie lue avec novembre ne masque plus la nouvelle
  mockBase.bons = [{ id: "b1", data: { techNom: "Paul", datePrevue: J, heureArrivee: ts(A("8:00")) } }];
  await cliquer("↻");
  expect(texte()).toContain("8:00 → pas clôturé");
  expect(texte()).not.toContain("1 bon prévu");
  // Bon supprimé : il disparaît à la relecture
  mockBase.bons = [];
  await cliquer("↻");
  expect(texte()).not.toContain("8:00 → pas clôturé");
});

test("export CSV du salarié et de tous les salariés", async () => {
  const fichiers = [];
  const BlobAvant = global.Blob;
  global.Blob = class { constructor(parts, opts) { fichiers.push({ texte: parts.join(""), type: opts.type }); } };
  global.URL.createObjectURL = () => "blob:test";
  global.URL.revokeObjectURL = () => {};
  const noms = [];
  const clic = jest.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function () { noms.push(this.download); });
  try {
    await cliquer("Exporter le mois (CSV)");
    await cliquer("Tous les salariés (CSV)");
  } finally {
    global.Blob = BlobAvant;
    clic.mockRestore();
  }
  expect(noms).toEqual(["pointage-2026-12-s01.csv", "pointage-2026-12-tous.csv"]);
  expect(fichiers[0].type).toBe("text/csv;charset=utf-8");
  expect(fichiers[0].texte.startsWith("﻿Date;Salarié;Début;Fin;Pauses;")).toBe(true);
  expect(fichiers[0].texte).toContain("14/12/2026;Paul;7:00;en cours;;2:30;2,50;Dérogation;Départ direct chantier;dérogation;;;");
  expect(fichiers[1].texte).toContain("Total décembre 2026;Rémi;");
  expect(fichiers[1].texte).toContain("Total décembre 2026;Paul;");
});
