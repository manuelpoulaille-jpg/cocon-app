import React from "react";
import { createRoot } from "react-dom/client";
import PointageCarte from "./PointageCarte";
import { instantMq } from "../pointage/tempsMq";

const act = React.act || require("react-dom/test-utils").act;

// Firestore simulé : le serveur ne renvoie rien, chaque envoi réussit et est noté dans mockEnvois
// (fonctions simples : CRA remet les jest.fn à zéro avant chaque test)
const mockEnvois = [];
let mockCompteur = 0;
jest.mock("../firebase", () => ({ db: {} }));
jest.mock("firebase/firestore", () => ({
  collection: () => ({}),
  doc: () => ({ id: `id${++mockCompteur}` }),
  query: () => ({}),
  where: () => ({}),
  getDocs: () => Promise.resolve({ docs: [] }),
  getDocsFromServer: () => Promise.resolve({ docs: [] }),
  getDocFromServer: () => Promise.resolve({ exists: () => false, metadata: { hasPendingWrites: false } }),
  setDoc: (ref, data) => { mockEnvois.push(data); return Promise.resolve(); },
  serverTimestamp: () => "serveur",
  Timestamp: { fromMillis: (ms) => ({ ms }) },
}));

const J = "2026-12-14";
let racine;
let conteneur;
let numero = 0;   // un salarié neuf par test : la file et le cache de file.js restent en mémoire

const vider = async () => { for (let i = 0; i < 5; i++) await act(async () => { await Promise.resolve(); }); };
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
const texte = () => conteneur.textContent.replace(/\u00a0/g, " ");
// Saisie dans un champ contrôlé par React
const saisir = async (selecteur, valeur) => {
  const el = conteneur.querySelector(selecteur);
  const setter = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(el), "value").set;
  await act(async () => { setter.call(el, valeur); el.dispatchEvent(new Event("input", { bubbles: true })); });
  await vider();
};

beforeAll(() => { global.IS_REACT_ACT_ENVIRONMENT = true; });
beforeEach(async () => {
  jest.useFakeTimers("modern");
  aHeure("7:00");
  window.localStorage.clear();
  mockEnvois.length = 0;
  global.fetch = () => Promise.reject(new Error("hors connexion"));
  conteneur = document.createElement("div");
  document.body.appendChild(conteneur);
  racine = createRoot(conteneur);
  await act(async () => {
    racine.render(<PointageCarte user={{ uid: "u-test" }} profil={{ salarie: `t${++numero}`, prenom: "Test" }} />);
  });
  await vider();
});
afterEach(() => {
  act(() => racine.unmount());
  conteneur.remove();
  jest.useRealTimers();
});

test("sans champ salarie, rien ne s'affiche", async () => {
  const div = document.createElement("div");
  const r = createRoot(div);
  await act(async () => { r.render(<PointageCarte user={{ uid: "u" }} profil={{ prenom: "X" }} />); });
  expect(div.innerHTML).toBe("");
  act(() => r.unmount());
});

test("une journée avec les trois boutons : début, pause, fin de journée pendant la pause, nouveau début", async () => {
  expect(etatBoutons()).toEqual(["Début de journée", "Pause (grisé)", "Fin de journée (grisé)"]);
  expect(texte()).toContain("Pas encore commencé aujourd'hui");

  // 1er début du jour : lieu demandé, deux dépôts et le lien discret
  await cliquer("Début de journée");
  expect(texte()).toContain("Début de journée à 7:00 ?");
  expect(texte()).toContain("Où es-tu ?");
  expect(bouton("Dépôt Kerlys")).toBeTruthy();
  expect(bouton("Dépôt Dillon 3000")).toBeTruthy();
  await cliquer("Oui");
  expect(texte()).toContain("Choisis ton dépôt.");
  expect(mockEnvois).toHaveLength(0);
  await cliquer("Je ne suis pas au dépôt");
  expect(texte()).toContain("Départ direct chantier");
  await cliquer("Dépôt Kerlys");
  await cliquer("✓ Dépôt Kerlys");
  await cliquer("Oui");
  expect(mockEnvois[0]).toMatchObject({ type: "entree", nature: "debut", lieu: "depot-kerlys", source: "app" });
  expect(texte()).toContain("C'est noté : début de journée à 7:00 (Dépôt Kerlys).");
  expect(etatBoutons()).toEqual(["Début de journée (grisé)", "Pause", "Fin de journée"]);

  aHeure("12:05");
  await cliquer("Pause");
  expect(texte()).toContain("Pause à 12:05 ?");
  await cliquer("Oui");
  expect(mockEnvois[1]).toEqual(expect.objectContaining({ type: "sortie", nature: "pause" }));
  expect(mockEnvois[1].lieu).toBeUndefined();
  expect(etatBoutons()).toEqual(["Début de journée (grisé)", "Fin de pause", "Fin de journée"]);
  expect(texte()).toContain("En pause depuis 12:05");

  aHeure("12:40");
  await cliquer("Fin de journée");
  expect(texte()).toContain("Terminer ta journée ? Elle s'arrête au début de ta pause, 12:05.");
  await cliquer("Oui");
  expect(mockEnvois[2]).toMatchObject({ type: "sortie", nature: "fin" });
  expect(texte()).toContain("C'est noté : journée terminée à 12:05, au début de ta pause.");
  expect(texte()).toContain("Journée terminée à 12:05 · aujourd'hui 5 h 05");
  expect(etatBoutons()).toEqual(["Début de journée", "Pause (grisé)", "Fin de journée (grisé)"]);

  // Nouveau début le même jour : le lieu n'est plus demandé
  aHeure("14:00");
  await cliquer("Début de journée");
  expect(texte()).toContain("Début de journée à 14:00 ?");
  expect(texte()).not.toContain("Où es-tu ?");
  await cliquer("Oui");
  expect(mockEnvois[3]).toMatchObject({ type: "entree", nature: "debut" });
  expect(mockEnvois[3].lieu).toBeUndefined();

  aHeure("15:00");
  await cliquer("Fin de journée");
  expect(texte()).toContain("Fin de journée à 15:00 ?");
  await cliquer("Oui");
  expect(texte()).toContain("Journée terminée à 15:00 · aujourd'hui 6 h 05");

  await cliquer("Mon historique ›");
  expect(texte()).toContain("lun. 14/12 : 7:00–12:05 · 14:00–15:00 = 6 h 05");
  expect(texte()).toContain("Début : Dépôt Kerlys");
});

test("pause puis fin de pause : la journée continue", async () => {
  await cliquer("Début de journée");
  await cliquer("Dépôt Dillon 3000");
  await cliquer("Oui");
  aHeure("12:05");
  await cliquer("Pause");
  await cliquer("Oui");
  aHeure("12:40");
  await cliquer("Fin de pause");
  expect(texte()).toContain("Fin de pause à 12:40 ?");
  await cliquer("Annuler");
  expect(mockEnvois).toHaveLength(2);
  await cliquer("Fin de pause");
  await cliquer("Oui");
  expect(mockEnvois[2]).toMatchObject({ type: "entree", nature: "reprise" });
  expect(etatBoutons()).toEqual(["Début de journée (grisé)", "Pause", "Fin de journée"]);
  aHeure("16:10");
  await cliquer("Fin de journée");
  await cliquer("Oui");
  await cliquer("Mon historique ›");
  expect(texte()).toContain("lun. 14/12 : 7:00–16:10, pause 12:05–12:40 = 8 h 35");
});

test("J'ai oublié de pointer : les quatre natures", async () => {
  await cliquer("J'ai oublié de pointer");
  ["○ Début de journée", "○ Pause", "○ Fin de pause", "○ Fin de journée"].forEach((t) => expect(bouton(t)).toBeTruthy());
  await cliquer("Enregistrer");
  expect(texte()).toContain("Choisis ce que tu as oublié de pointer.");
  await cliquer("○ Début de journée");
  expect(texte()).toContain("Où as-tu commencé ?");
  expect(texte()).not.toContain("Où es-tu ?");
});

test("fin de journée déclarée après une pause sans fin de pause : prévenu, journée arrêtée au début de la pause", async () => {
  await cliquer("Début de journée");
  await cliquer("Dépôt Kerlys");
  await cliquer("Oui");
  aHeure("12:05");
  await cliquer("Pause");
  await cliquer("Oui");
  aHeure("17:00");
  await cliquer("↻");
  await cliquer("J'ai oublié de pointer");
  await cliquer("○ Fin de journée");
  await saisir('input[type="time"]', "16:10");
  expect(texte()).toContain("Ta pause de 12:05 n'a pas de fin de pause : ta journée s'arrêtera à 12:05.");
  expect(texte()).toContain("Si tu as repris, choisis d'abord « Fin de pause ».");
  // Fin de pause choisie à la place : plus d'avertissement
  await cliquer("○ Fin de pause");
  expect(texte()).not.toContain("Ta pause de 12:05");
  await cliquer("○ Fin de journée");
  await saisir('input[type="text"]', "oublié");
  await cliquer("Enregistrer");
  expect(mockEnvois[2]).toMatchObject({ type: "sortie", nature: "fin", source: "oubli" });
  expect(texte()).toContain("Heure déclarée : journée du lundi 14/12 arrêtée à 12:05, au début de ta pause.");
  expect(texte()).toContain("Journée terminée à 12:05 · aujourd'hui 5 h 05");
});

test("pause d'hier sans fin de pause : signalée le lendemain, déclaration préremplie en « Fin de pause »", async () => {
  await cliquer("Début de journée");
  await cliquer("Dépôt Kerlys");
  await cliquer("Oui");
  aHeure("12:00");
  await cliquer("Pause");
  await cliquer("Oui");
  aHeure("7:30", "2026-12-15");
  await cliquer("↻");
  expect(etatBoutons()).toEqual(["Début de journée", "Pause (grisé)", "Fin de journée (grisé)"]);
  expect(texte()).toContain("Pause de 12:00 lundi 14/12 sans fin de pause ni fin de journée.");
  await cliquer("Déclarer l'heure");
  expect(bouton("● Fin de pause")).toBeTruthy();
  expect(conteneur.querySelector("select").value).toBe(J);
  await cliquer("Mon historique ›");
  expect(texte()).toContain("Pause 12:00 : pas de fin de pause ni de fin de journée pointée");
});
