import React from "react";
import { createRoot } from "react-dom/client";
import PointageCarte from "./PointageCarte";
import { instantMq } from "../pointage/tempsMq";
import { lieuOk } from "../pointage/reglesLieu.testutil";

const act = React.act || require("react-dom/test-utils").act;

// Firestore simulé : le serveur renvoie le journal mockServeur ({ id, data }, vide par défaut), chaque
// envoi réussit et est noté dans mockEnvois (fonctions simples : CRA remet les jest.fn à zéro)
const mockEnvois = [];
const mockServeur = [];
// Chemins lus ou écrits (collection, doc, collectionGroup), vidés à chaque test : confidentialité
// des absences
const mockChemins = [];
let mockCompteur = 0;
jest.mock("../firebase", () => ({ db: {} }));
jest.mock("firebase/firestore", () => ({
  collection: (_db, ...p) => { const chemin = p.join("/"); mockChemins.push(chemin); return { chemin }; },
  collectionGroup: (_db, id) => { mockChemins.push(`**/${id}`); return { chemin: `**/${id}` }; },
  doc: (base, ...p) => {
    const id = p.length ? p[p.length - 1] : `id${++mockCompteur}`;
    mockChemins.push([base && base.chemin, ...(p.length ? p : [id])].filter(Boolean).join("/"));
    return { id };
  },
  query: () => ({}),
  where: () => ({}),
  getDocs: () => Promise.resolve({ docs: [] }),
  getDocsFromServer: () => Promise.resolve({ docs: mockServeur.map((d) => ({ id: d.id, data: () => d.data })) }),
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

// Remonte la carte pour un salarié neuf, après avoir préparé son stockage local
const monter = async (preparer = () => {}) => {
  act(() => racine.unmount());
  const sid = `t${++numero}`;
  preparer(sid);
  racine = createRoot(conteneur);
  await act(async () => { racine.render(<PointageCarte user={{ uid: "u-test" }} profil={{ salarie: sid, prenom: "Test" }} />); });
  await vider();
};

beforeAll(() => { global.IS_REACT_ACT_ENVIRONMENT = true; });
beforeEach(async () => {
  jest.useFakeTimers("modern");
  aHeure("7:00");
  window.localStorage.clear();
  mockEnvois.length = 0;
  mockServeur.length = 0;
  mockChemins.length = 0;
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
  // Tout document envoyé passe lieuOk() des règles (lieu sur un début ou une fin seulement)
  mockEnvois.forEach((e) => expect(lieuOk(e)).toBe(true));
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

test("une journée avec les trois boutons : début, pause, fin de journée pendant la pause, puis plus de début avant le lendemain", async () => {
  expect(etatBoutons()).toEqual(["Début de journée", "Pause (grisé)", "Fin de journée (grisé)"]);
  expect(texte()).toContain("Pas encore commencé aujourd'hui");
  expect(texte()).toContain("Aujourd'hui : 0 min");
  expect(texte()).toContain("Aucun pointage.");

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
  expect(texte()).toContain("En poste depuis 7:00");
  expect(texte()).toContain("Début de journée 7:00 (Dépôt Kerlys)");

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
  // Fin de journée : lieu obligatoire, comme au début
  expect(texte()).toContain("Où es-tu ?");
  await cliquer("Oui");
  expect(texte()).toContain("Choisis ton dépôt.");
  expect(mockEnvois).toHaveLength(2);
  await cliquer("Dépôt Kerlys");
  await cliquer("Oui");
  expect(mockEnvois[2]).toMatchObject({ type: "sortie", nature: "fin", lieu: "depot-kerlys" });
  expect(texte()).toContain("C'est noté : journée terminée à 12:05, au début de ta pause (Dépôt Kerlys).");
  expect(texte()).toContain("Journée terminée à 12:05. Une erreur ? Préviens le bureau.");
  expect(texte()).toContain("Aujourd'hui : 5 h 05");
  expect(texte()).toContain("Début de journée 7:00 (Dépôt Kerlys) · Pause 12:05 · Fin de journée 12:40 (Dépôt Kerlys, journée arrêtée à 12:05)");

  // Un seul début par journée : la journée est terminée, plus de « Début de journée » aujourd'hui
  expect(etatBoutons()).toEqual(["Début de journée (grisé)", "Pause (grisé)", "Fin de journée (grisé)"]);
  aHeure("14:00");
  await cliquer("↻");
  expect(etatBoutons()).toEqual(["Début de journée (grisé)", "Pause (grisé)", "Fin de journée (grisé)"]);
  expect(texte()).toContain("Journée terminée à 12:05. Une erreur ? Préviens le bureau.");
  await cliquer("Début de journée");
  expect(texte()).not.toContain("Début de journée à 14:00 ?");
  expect(mockEnvois).toHaveLength(3);

  // Le lendemain, on recommence normalement (lieu demandé)
  aHeure("7:00", "2026-12-15");
  await cliquer("↻");
  expect(etatBoutons()).toEqual(["Début de journée", "Pause (grisé)", "Fin de journée (grisé)"]);
  expect(texte()).toContain("Pas encore commencé aujourd'hui");
  await cliquer("Début de journée");
  expect(texte()).toContain("Où es-tu ?");
  await cliquer("Dépôt Dillon 3000");
  await cliquer("Oui");
  expect(mockEnvois[3]).toMatchObject({ type: "entree", nature: "debut", lieu: "depot-dillon3000", jour: "2026-12-15" });

  // Décision du 09/12/2026 : ni historique, ni total de la semaine
  expect(bouton("Mon historique ›")).toBeUndefined();
  expect(texte()).not.toContain("Semaine");
  expect(texte()).not.toContain("historique");
});

test("pause puis fin de pause : la journée continue", async () => {
  await cliquer("Début de journée");
  await cliquer("Dépôt Dillon 3000");
  await cliquer("Oui");
  aHeure("12:05");
  await cliquer("Pause");
  expect(texte()).not.toContain("Où es-tu ?");   // jamais de lieu pour une pause
  await cliquer("Oui");
  aHeure("12:40");
  await cliquer("Fin de pause");
  expect(texte()).toContain("Fin de pause à 12:40 ?");
  expect(texte()).not.toContain("Où es-tu ?");   // ni pour une fin de pause
  await cliquer("Annuler");
  expect(mockEnvois).toHaveLength(2);
  await cliquer("Fin de pause");
  await cliquer("Oui");
  expect(mockEnvois[2]).toMatchObject({ type: "entree", nature: "reprise" });
  [1, 2].forEach((i) => ["lieu", "motifDerogation", "motifDerogationTexte"].forEach((k) => expect(k in mockEnvois[i]).toBe(false)));
  expect(etatBoutons()).toEqual(["Début de journée (grisé)", "Pause", "Fin de journée"]);
  aHeure("16:10");
  await cliquer("Fin de journée");
  await cliquer("Dépôt Kerlys");
  await cliquer("Oui");
  expect(texte()).toContain("C'est noté : fin de journée à 16:10 (Dépôt Kerlys).");
  expect(texte()).toContain("Aujourd'hui : 8 h 35");
  expect(texte()).toContain("Début de journée 7:00 (Dépôt Dillon 3000) · Pause 12:05 · Fin de pause 12:40 · Fin de journée 16:10 (Dépôt Kerlys)");
});

test("J'ai oublié de pointer : les quatre natures, aujourd'hui seulement", async () => {
  await cliquer("J'ai oublié de pointer");
  ["○ Début de journée", "○ Pause", "○ Fin de pause", "○ Fin de journée"].forEach((t) => expect(bouton(t)).toBeTruthy());
  expect(conteneur.querySelector("select")).toBeNull();   // plus de choix du jour
  expect(texte()).toContain("Pour aujourd'hui seulement.");
  expect(texte()).toContain("Pour un autre jour, préviens le bureau.");
  await cliquer("Enregistrer");
  expect(texte()).toContain("Choisis ce que tu as oublié de pointer.");
  await cliquer("○ Début de journée");
  expect(texte()).toContain("Où as-tu commencé ?");
  expect(texte()).not.toContain("Où es-tu ?");
  // Une heure pas encore passée aujourd'hui n'est jamais prise pour la veille
  await saisir('input[type="time"]', "08:00");
  await saisir('input[type="text"]', "oublié");
  await cliquer("Dépôt Kerlys");
  await cliquer("Enregistrer");
  expect(texte()).toContain("Cette heure n'est pas encore passée aujourd'hui. Pour hier, préviens le bureau.");
  expect(mockEnvois).toHaveLength(0);
  await saisir('input[type="time"]', "06:40");
  await cliquer("Enregistrer");
  expect(mockEnvois[0]).toMatchObject({ type: "entree", nature: "debut", source: "oubli", jour: J, lieu: "depot-kerlys",
    heure: { ms: instantMq(J, "6:40") } });
  expect(texte()).toContain("Heure déclarée : début de journée à 6:40.");
  expect(texte()).toContain("Début de journée 6:40 (Dépôt Kerlys, heure déclarée)");
});

// Décision du 09/12/2026 : le motif n'est obligatoire qu'en dérogation (son motif à elle), pour tout le monde
test("J'ai oublié de pointer sans motif : au dépôt comme pour une pause, rien n'est demandé, pas de clé motif", async () => {
  await cliquer("J'ai oublié de pointer");
  expect(conteneur.querySelector('input[type="text"]').placeholder).toBe("Pourquoi n'as-tu pas pointé ? (facultatif)");
  expect(texte()).not.toContain("obligatoire");
  await cliquer("○ Début de journée");
  await saisir('input[type="time"]', "06:40");
  await cliquer("Dépôt Kerlys");
  await cliquer("Enregistrer");
  expect(texte()).not.toContain("Explique en quelques mots");
  expect(mockEnvois).toHaveLength(1);
  expect(mockEnvois[0]).toMatchObject({ type: "entree", nature: "debut", source: "oubli", jour: J, lieu: "depot-kerlys",
    heure: { ms: instantMq(J, "6:40") } });
  expect("motif" in mockEnvois[0]).toBe(false);
  expect(texte()).toContain("Début de journée 6:40 (Dépôt Kerlys, heure déclarée)");
  expect(texte()).not.toContain("«  »");

  aHeure("12:30");
  await cliquer("↻");
  await cliquer("J'ai oublié de pointer");
  await cliquer("○ Pause");
  expect(texte()).not.toContain("Où as-tu");   // jamais de lieu pour une pause
  await saisir('input[type="time"]', "12:00");
  await saisir('input[type="text"]', "   ");
  await cliquer("Enregistrer");
  expect(mockEnvois[1]).toMatchObject({ type: "sortie", nature: "pause", source: "oubli", heure: { ms: instantMq(J, "12:00") } });
  expect("motif" in mockEnvois[1]).toBe(false);
  expect(texte()).toContain("Heure déclarée : pause à 12:00.");
});

test("J'ai oublié de pointer en dérogation : le motif de la dérogation reste obligatoire, pas le motif libre", async () => {
  await cliquer("J'ai oublié de pointer");
  await cliquer("○ Début de journée");
  await saisir('input[type="time"]', "06:40");
  await cliquer("Je ne suis pas au dépôt");
  await cliquer("Enregistrer");
  expect(texte()).toContain("Dis pourquoi tu n'es pas au dépôt.");
  expect(mockEnvois).toHaveLength(0);
  await cliquer("○ Autre");
  await cliquer("Enregistrer");
  expect(texte()).toContain("Précise le motif (3 caractères au moins).");
  expect(mockEnvois).toHaveLength(0);
  await saisir("textarea", "rdv banque");
  await cliquer("Enregistrer");
  expect(mockEnvois[0]).toMatchObject({ type: "entree", nature: "debut", source: "oubli", lieu: "derogation",
    motifDerogation: "autre", motifDerogationTexte: "rdv banque" });
  expect("motif" in mockEnvois[0]).toBe(false);
  expect(texte()).toContain("Début de journée 6:40 (Dérogation : rdv banque, heure déclarée)");
});

test("juste avant minuit, une heure de plus de 24 h moins la marge est refusée", async () => {
  aHeure("23:58");
  await cliquer("↻");
  await cliquer("J'ai oublié de pointer");
  await cliquer("○ Pause");
  await saisir('input[type="time"]', "00:05");
  await saisir('input[type="text"]', "oublié");
  await cliquer("Enregistrer");
  expect(texte()).toContain("Trop ancien pour être déclaré ici : préviens le bureau.");
  expect(mockEnvois).toHaveLength(0);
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
  expect(texte()).toContain("Où as-tu fini ?");
  await cliquer("Dépôt Kerlys");
  await cliquer("Enregistrer");
  expect(mockEnvois[2]).toMatchObject({ type: "sortie", nature: "fin", source: "oubli", lieu: "depot-kerlys" });
  expect(texte()).toContain("Heure déclarée : journée arrêtée à 12:05, au début de ta pause.");
  expect(texte()).toContain("Journée terminée à 12:05");
  expect(texte()).toContain("Aujourd'hui : 5 h 05");
});

test("pause d'hier sans fin de pause : le lendemain, message sans heures et rien à déclarer", async () => {
  await cliquer("Début de journée");
  await cliquer("Dépôt Kerlys");
  await cliquer("Oui");
  aHeure("12:00");
  await cliquer("Pause");
  await cliquer("Oui");
  aHeure("7:30", "2026-12-15");
  await cliquer("↻");
  expect(etatBoutons()).toEqual(["Début de journée", "Pause (grisé)", "Fin de journée (grisé)"]);
  expect(texte()).toContain("Il manque une fin de pause le lundi 14/12 : préviens le bureau.");
  expect(bouton("Déclarer l'heure")).toBeUndefined();
  // Rien de la veille à l'écran : ni ses heures ni son total
  expect(texte()).toContain("Aujourd'hui : 0 min");
  expect(texte()).toContain("Aucun pointage.");
  ["7:00", "12:00", "5 h"].forEach((h) => expect(texte()).not.toContain(h));
});

test("fin de journée oubliée la veille : message court, la déclaration ne vise que la journée en cours", async () => {
  await cliquer("Début de journée");
  await cliquer("Dépôt Kerlys");
  await cliquer("Oui");
  aHeure("8:00", "2026-12-15");
  await cliquer("↻");
  expect(texte()).toContain("Il manque une fin de journée le lundi 14/12 : préviens le bureau.");
  expect(texte()).not.toContain("7:00");
  // 16:00 n'est pas encore passé aujourd'hui : refusé, jamais reporté sur la veille
  await cliquer("J'ai oublié de pointer");
  await cliquer("○ Fin de journée");
  await saisir('input[type="time"]', "16:00");
  await saisir('input[type="text"]', "oublié");
  await cliquer("Enregistrer");
  expect(texte()).toContain("Cette heure n'est pas encore passée aujourd'hui. Pour hier, préviens le bureau.");
  expect(mockEnvois).toHaveLength(1);
});

test("nuit finie après minuit : affichée jusqu'à 6 h, ensuite la journée repart de zéro", async () => {
  aHeure("20:00");
  await cliquer("Début de journée");
  await cliquer("Dépôt Kerlys");
  await cliquer("Oui");
  aHeure("4:10", "2026-12-15");
  await cliquer("Fin de journée");
  await cliquer("Dépôt Dillon 3000");
  await cliquer("Oui");
  expect(texte()).toContain("Journée du lun. 14/12 terminée à 4:10");
  expect(texte()).not.toContain("Une erreur ?");
  // La nuit reste la journée de la veille : un début ouvrirait la journée d'aujourd'hui
  expect(etatBoutons()).toEqual(["Début de journée", "Pause (grisé)", "Fin de journée (grisé)"]);
  aHeure("5:30", "2026-12-15");
  await cliquer("↻");
  expect(texte()).toContain("Journée du lun. 14/12 : 8 h 10");
  expect(texte()).toContain("Fin de journée 4:10 (Dépôt Dillon 3000)");

  // Après 6 h : rien de la veille à l'écran, et sa nuit ne se complète plus
  aHeure("15:00", "2026-12-15");
  await cliquer("↻");
  expect(texte()).toContain("Pas encore commencé aujourd'hui");
  expect(texte()).toContain("Aujourd'hui : 0 min");
  expect(texte()).toContain("Aucun pointage.");
  ["20:00", "4:10", "8 h 10", "Il manque"].forEach((t) => expect(texte()).not.toContain(t));
  await cliquer("J'ai oublié de pointer");
  expect(texte()).toContain("Pour aujourd'hui seulement.");
  await cliquer("○ Pause");
  await saisir('input[type="time"]', "21:00");
  await saisir('input[type="text"]', "oublié");
  expect(texte()).not.toContain("Heure du lundi 14/12.");
  await cliquer("Enregistrer");
  expect(texte()).toContain("Cette heure n'est pas encore passée aujourd'hui. Pour hier, préviens le bureau.");
  expect(mockEnvois).toHaveLength(2);
});

test("nouveau début avant 6 h après une nuit : la journée d'aujourd'hui commence, son message reste", async () => {
  aHeure("20:00");
  await cliquer("Début de journée");
  await cliquer("Dépôt Kerlys");
  await cliquer("Oui");
  aHeure("2:00", "2026-12-15");
  await cliquer("Fin de journée");
  await cliquer("Dépôt Kerlys");
  await cliquer("Oui");
  expect(texte()).toContain("C'est noté : fin de journée à 2:00 (Dépôt Kerlys).");
  aHeure("5:00", "2026-12-15");
  await cliquer("Début de journée");
  await cliquer("Dépôt Dillon 3000");
  await cliquer("Oui");
  expect(texte()).toContain("C'est noté : début de journée à 5:00 (Dépôt Dillon 3000).");
  expect(texte()).toContain("Aujourd'hui : 0 min");
  expect(texte()).not.toContain("20:00");
});

test("après une nuit, avant 6 h : un refus de l'après-midi de la veille n'est plus déclarable", async () => {
  await monter((sid) => window.localStorage.setItem(`pointage-refus-${sid}`, JSON.stringify([
    { id: "r-aprem", source: "app", type: "sortie", nature: "fin", heureTelMs: instantMq(J, "16:00"), jour: J },
  ])));
  aHeure("20:00");
  await cliquer("Début de journée");
  await cliquer("Dépôt Kerlys");
  await cliquer("Oui");
  aHeure("3:00", "2026-12-15");
  await cliquer("Pause");
  await cliquer("Oui");
  aHeure("4:00", "2026-12-15");
  await cliquer("↻");
  expect(texte()).toContain("Journée du lun. 14/12");
  expect(texte()).toContain("Un pointage du lundi 14/12 n'est pas passé : préviens le bureau.");
  expect(bouton("Déclarer l'heure")).toBeUndefined();
});

test("une heure d'après minuit qui compléterait la veille est refusée : préviens le bureau", async () => {
  aHeure("18:00");
  await cliquer("Début de journée");
  await cliquer("Dépôt Kerlys");
  await cliquer("Oui");
  aHeure("22:00");
  await cliquer("Pause");
  await cliquer("Oui");
  aHeure("7:00", "2026-12-15");
  await cliquer("↻");
  expect(texte()).toContain("Il manque une fin de pause le lundi 14/12 : préviens le bureau.");
  await cliquer("J'ai oublié de pointer");
  await cliquer("○ Fin de journée");
  await saisir('input[type="time"]', "04:00");
  await saisir('input[type="text"]', "oublié");
  expect(texte()).not.toContain("Ta pause de 22:00");
  await cliquer("Enregistrer");
  expect(texte()).toContain("Ce pointage compléterait ta journée du lundi 14/12 : préviens le bureau.");
  await cliquer("○ Fin de pause");
  await saisir('input[type="time"]', "00:30");
  await cliquer("Enregistrer");
  expect(texte()).toContain("Ce pointage compléterait ta journée du lundi 14/12 : préviens le bureau.");
  expect(mockEnvois).toHaveLength(2);
  expect(texte()).toContain("Aujourd'hui : 0 min");
});

test("nuit en cours : une heure de la veille d'avant la nuit n'est pas prise pour elle", async () => {
  aHeure("21:00");
  await cliquer("Début de journée");
  await cliquer("Dépôt Kerlys");
  await cliquer("Oui");
  aHeure("2:00", "2026-12-15");
  await cliquer("↻");
  expect(texte()).toContain("En poste depuis lun. 14/12 21:00");
  await cliquer("J'ai oublié de pointer");
  await cliquer("○ Pause");
  await saisir('input[type="time"]', "03:00");   // faute de frappe : pas encore passé, et 18 h avant la nuit
  await saisir('input[type="text"]', "oublié");
  expect(texte()).not.toContain("Heure du lundi 14/12.");
  await cliquer("Enregistrer");
  expect(texte()).toContain("Cette heure n'est pas encore passée.");
  expect(texte()).not.toContain("Pour hier");
  expect(mockEnvois).toHaveLength(1);
  await saisir('input[type="time"]', "23:00");
  expect(texte()).toContain("Heure du lundi 14/12.");
  await cliquer("Enregistrer");
  expect(mockEnvois[1]).toMatchObject({ type: "sortie", nature: "pause", source: "oubli", jour: J, heure: { ms: instantMq(J, "23:00") } });
  expect(texte()).toContain("Heure déclarée : pause à 23:00 (lundi 14/12).");
});

test("nuit commencée la veille : c'est la journée en cours, affichée et déclarable", async () => {
  aHeure("20:00");
  await cliquer("Début de journée");
  await cliquer("Dépôt Kerlys");
  await cliquer("Oui");
  aHeure("1:00", "2026-12-15");
  await cliquer("↻");
  expect(etatBoutons()).toEqual(["Début de journée (grisé)", "Pause", "Fin de journée"]);
  expect(texte()).toContain("En poste depuis lun. 14/12 20:00");
  expect(texte()).toContain("Journée du lun. 14/12 : 5 h");
  expect(texte()).toContain("Début de journée 20:00 (Dépôt Kerlys)");
  expect(texte()).not.toContain("Il manque");

  // Pause oubliée à 23:00 : pas encore passé aujourd'hui, donc la veille (même nuit)
  await cliquer("J'ai oublié de pointer");
  expect(texte()).toContain("Pour ta journée en cours seulement (commencée lundi 14/12).");
  await cliquer("○ Pause");
  await saisir('input[type="time"]', "23:00");
  expect(texte()).toContain("Heure du lundi 14/12.");
  await saisir('input[type="text"]', "oublié");
  await cliquer("Enregistrer");
  expect(mockEnvois[1]).toMatchObject({ type: "sortie", nature: "pause", source: "oubli", jour: J,
    heure: { ms: instantMq(J, "23:00") } });
  expect(texte()).toContain("Heure déclarée : pause à 23:00 (lundi 14/12).");
  expect(etatBoutons()).toEqual(["Début de journée (grisé)", "Fin de pause", "Fin de journée"]);
  expect(texte()).toContain("Début de journée 20:00 (Dépôt Kerlys) · Pause 23:00 (heure déclarée)");
  expect(texte()).toContain("Journée du lun. 14/12 : 3 h");

  // Fin de pause après minuit : même journée
  aHeure("1:10", "2026-12-15");
  await cliquer("Fin de pause");
  await cliquer("Oui");
  aHeure("4:10", "2026-12-15");
  await cliquer("Fin de journée");
  await cliquer("Je ne suis pas au dépôt");
  await cliquer("○ Fin sur un chantier");
  await cliquer("Oui");
  expect(texte()).toContain("Journée du lun. 14/12 terminée à 4:10");
  expect(texte()).toContain("Journée du lun. 14/12 : 6 h");
  expect(texte()).toContain("Pause 23:00 (heure déclarée) · Fin de pause 1:10 · Fin de journée 4:10 (Dérogation : Fin sur un chantier)");

  // Nouveau début le matin : la journée en cours devient aujourd'hui, la nuit disparaît
  aHeure("13:00", "2026-12-15");
  await cliquer("Début de journée");
  await cliquer("Dépôt Kerlys");
  await cliquer("Oui");
  expect(texte()).toContain("Aujourd'hui : 0 min");
  expect(texte()).toContain("Début de journée 13:00 (Dépôt Kerlys)");
  expect(texte()).not.toContain("20:00");
  expect(texte()).not.toContain("4:10");
});

test("pointage refusé : aujourd'hui, déclarable ; un jour passé, message court sans heures", async () => {
  await monter((sid) => window.localStorage.setItem(`pointage-refus-${sid}`, JSON.stringify([
    { id: "r-ancien", source: "app", type: "sortie", nature: "fin", heureTelMs: instantMq("2026-12-08", "16:20"), jour: "2026-12-08" },
    { id: "r-jour", source: "app", type: "entree", nature: "debut", heureTelMs: instantMq(J, "6:30"), jour: J, lieu: "depot-dillon3000" },
  ])));
  expect(texte()).toContain("Un pointage du mardi 8/12 n'est pas passé : préviens le bureau.");
  expect(texte()).not.toContain("16:20");
  expect(texte()).toContain("Pointage refusé : début de journée à 6:30.");
  expect(boutons().filter((b) => b.textContent === "Déclarer l'heure")).toHaveLength(1);

  await cliquer("J'ai prévenu");
  expect(texte()).not.toContain("mardi 8/12");

  await cliquer("Déclarer l'heure");
  expect(bouton("● Début de journée")).toBeTruthy();
  expect(conteneur.querySelector('input[type="time"]').value).toBe("06:30");
  await cliquer("Enregistrer");
  expect(mockEnvois[0]).toMatchObject({ type: "entree", nature: "debut", source: "oubli", jour: J, lieu: "depot-dillon3000",
    motif: "Pointage refusé à l'envoi", heure: { ms: instantMq(J, "6:30") } });
  expect(texte()).not.toContain("Pointage refusé");
});

// Confidentialité : la carte du salarié ne lit jamais les absences (congés, arrêt maladie…), réservées
// à l'admin ; il ne voit que les pointages de sa journée en cours
test("la carte ne lit jamais les absences", async () => {
  await cliquer("Début de journée");
  await cliquer("Dépôt Kerlys");
  await cliquer("Oui");
  expect(mockEnvois).toHaveLength(1);
  // Ce test a bien lu et écrit le journal du salarié (collection et doc)
  expect(mockChemins.some((c) => /^pointages\/t\d+\/journal$/.test(c))).toBe(true);
  expect(mockChemins.some((c) => /^pointages\/t\d+\/journal\/.+/.test(c))).toBe(true);
  expect(mockChemins.filter((c) => c.includes("absences"))).toEqual([]);
});

// Décision du 09/12/2026 : lieu obligatoire à la fin de journée, avec ses libellés
test("fin de journée en direct : lieu obligatoire, « Fin sur un chantier », confirmation avec le lieu", async () => {
  await cliquer("Début de journée");
  await cliquer("Dépôt Kerlys");
  await cliquer("Oui");
  aHeure("16:00");
  await cliquer("Fin de journée");
  expect(texte()).toContain("Fin de journée à 16:00 ?");
  expect(texte()).toContain("Où es-tu ?");
  await cliquer("Je ne suis pas au dépôt");
  expect(texte()).toContain("Je ne suis pas au dépôt : pourquoi ?");
  expect(bouton("○ Fin sur un chantier")).toBeTruthy();
  expect(bouton("○ Départ direct chantier")).toBeUndefined();
  await cliquer("Oui");
  expect(texte()).toContain("Dis pourquoi tu n'es pas au dépôt.");
  expect(mockEnvois).toHaveLength(1);
  await cliquer("○ Fin sur un chantier");
  await cliquer("Oui");
  expect(mockEnvois[1]).toEqual({ type: "sortie", nature: "fin", heure: "serveur", heureTel: { ms: instantMq(J, "16:00") }, jour: J,
    source: "app", par: "u-test", lieu: "derogation", motifDerogation: "chantier" });
  expect(texte()).toContain("C'est noté : fin de journée à 16:00 (Dérogation : Fin sur un chantier).");
  expect(texte()).toContain("Fin de journée 16:00 (Dérogation : Fin sur un chantier)");
  expect(texte()).toContain("Journée terminée à 16:00. Une erreur ? Préviens le bureau.");
  expect(etatBoutons()).toEqual(["Début de journée (grisé)", "Pause (grisé)", "Fin de journée (grisé)"]);
});

// Décision du 09/12/2026 : un seul début et une seule fin par journée, déclaration comprise
test("J'ai oublié de pointer : pas de 2e début ni de 2e fin ; fin déclarée avec son lieu (« Où as-tu fini ? »)", async () => {
  await cliquer("Début de journée");
  await cliquer("Dépôt Kerlys");
  await cliquer("Oui");
  aHeure("9:00");
  await cliquer("J'ai oublié de pointer");
  await cliquer("○ Début de journée");
  expect(texte()).toContain("Où as-tu commencé ?");
  await saisir('input[type="time"]', "06:30");
  await cliquer("Dépôt Kerlys");
  await cliquer("Enregistrer");
  expect(texte()).toContain("Il y a déjà un début de journée ce jour-là : préviens le bureau.");
  expect(mockEnvois).toHaveLength(1);
  await cliquer("Annuler");

  // Fin oubliée : lieu obligatoire, libellés de fin
  await cliquer("J'ai oublié de pointer");
  await cliquer("○ Fin de journée");
  expect(texte()).toContain("Où as-tu fini ?");
  expect(texte()).not.toContain("Où as-tu commencé ?");
  await saisir('input[type="time"]', "08:30");
  await cliquer("Enregistrer");
  expect(texte()).toContain("Choisis ton dépôt.");
  await cliquer("Je ne suis pas au dépôt");
  expect(bouton("○ Fin sur un chantier")).toBeTruthy();
  await cliquer("Enregistrer");
  expect(texte()).toContain("Dis pourquoi tu n'es pas au dépôt.");
  expect(mockEnvois).toHaveLength(1);
  await cliquer("○ Fin sur un chantier");
  await cliquer("Enregistrer");
  expect(mockEnvois[1]).toMatchObject({ type: "sortie", nature: "fin", source: "oubli", jour: J, lieu: "derogation", motifDerogation: "chantier",
    heure: { ms: instantMq(J, "8:30") } });
  expect("motif" in mockEnvois[1]).toBe(false);
  expect(texte()).toContain("Fin de journée 8:30 (Dérogation : Fin sur un chantier, heure déclarée)");
  expect(texte()).toContain("Journée terminée à 8:30. Une erreur ? Préviens le bureau.");

  // 2e fin : refusée
  await cliquer("J'ai oublié de pointer");
  await cliquer("○ Fin de journée");
  await saisir('input[type="time"]', "08:45");
  await cliquer("Dépôt Kerlys");
  await cliquer("Enregistrer");
  expect(texte()).toContain("Il y a déjà une fin de journée ce jour-là : préviens le bureau.");
  expect(mockEnvois).toHaveLength(2);
});

test("journée terminée : « Fin de pause » ou « Pause » déclarée après la fin, refusée (elle rouvrirait la journée)", async () => {
  await cliquer("Début de journée");
  await cliquer("Dépôt Kerlys");
  await cliquer("Oui");
  aHeure("12:00");
  await cliquer("Fin de journée");
  await cliquer("Dépôt Kerlys");
  await cliquer("Oui");
  aHeure("14:00");
  await cliquer("J'ai oublié de pointer");
  await cliquer("○ Fin de pause");
  await saisir('input[type="time"]', "13:00");
  await cliquer("Enregistrer");
  expect(texte()).toContain("Ta journée est déjà terminée : préviens le bureau.");
  await cliquer("○ Pause");
  await saisir('input[type="time"]', "12:30");
  await cliquer("Enregistrer");
  expect(texte()).toContain("Ta journée est déjà terminée : préviens le bureau.");
  expect(mockEnvois).toHaveLength(2);
  expect(texte()).toContain("Journée terminée à 12:00. Une erreur ? Préviens le bureau.");
  expect(etatBoutons()).toEqual(["Début de journée (grisé)", "Pause (grisé)", "Fin de journée (grisé)"]);
});

test("fin de journée pointée pendant une pause : la fin de pause oubliée, avant la fin, reste déclarable", async () => {
  await cliquer("Début de journée");
  await cliquer("Dépôt Kerlys");
  await cliquer("Oui");
  aHeure("12:00");
  await cliquer("Pause");
  await cliquer("Oui");
  aHeure("16:00");
  await cliquer("Fin de journée");
  await cliquer("Dépôt Kerlys");
  await cliquer("Oui");
  expect(texte()).toContain("Journée terminée à 12:00");
  aHeure("16:30");
  await cliquer("J'ai oublié de pointer");
  await cliquer("○ Fin de pause");
  await saisir('input[type="time"]', "13:00");
  await cliquer("Enregistrer");
  expect(mockEnvois[3]).toMatchObject({ type: "entree", nature: "reprise", source: "oubli", heure: { ms: instantMq(J, "13:00") } });
  expect(mockEnvois[3].lieu).toBeUndefined();
  expect(texte()).toContain("Journée terminée à 16:00. Une erreur ? Préviens le bureau.");
  expect(texte()).toContain("Aujourd'hui : 8 h");
});

test("après une nuit finie à 2:00 : pas de 2e fin d'après minuit ; un début du matin reste déclarable", async () => {
  aHeure("22:00");
  await cliquer("Début de journée");
  await cliquer("Dépôt Kerlys");
  await cliquer("Oui");
  aHeure("2:00", "2026-12-15");
  await cliquer("Fin de journée");
  await cliquer("Dépôt Kerlys");
  await cliquer("Oui");
  aHeure("5:30", "2026-12-15");
  await cliquer("↻");
  expect(texte()).toContain("Journée du lun. 14/12 terminée à 2:00");
  await cliquer("J'ai oublié de pointer");
  await cliquer("○ Fin de journée");
  await saisir('input[type="time"]', "03:00");
  await cliquer("Dépôt Kerlys");
  await cliquer("Enregistrer");
  expect(texte()).toContain("Il y a déjà une fin de journée ce jour-là : préviens le bureau.");
  // Ni pause ni fin de pause après la fin de la nuit
  await cliquer("○ Fin de pause");
  await saisir('input[type="time"]', "03:00");
  await cliquer("Enregistrer");
  expect(texte()).toContain("Ta journée est déjà terminée : préviens le bureau.");
  expect(mockEnvois).toHaveLength(2);
  // Début du nouveau jour à 5:00 : accepté, le lendemain se pointe normalement
  await cliquer("○ Début de journée");
  await saisir('input[type="time"]', "05:00");
  await cliquer("Dépôt Dillon 3000");
  await cliquer("Enregistrer");
  expect(mockEnvois[2]).toMatchObject({ type: "entree", nature: "debut", source: "oubli", jour: "2026-12-15", lieu: "depot-dillon3000",
    heure: { ms: instantMq("2026-12-15", "5:00") } });
  expect(texte()).toContain("En poste depuis 5:00");
  expect(etatBoutons()).toEqual(["Début de journée (grisé)", "Pause", "Fin de journée"]);
});

test("nuit en cours (poste ou pause) : pas de « Début de journée » déclaré après minuit", async () => {
  aHeure("22:00");
  await cliquer("Début de journée");
  await cliquer("Dépôt Kerlys");
  await cliquer("Oui");
  aHeure("1:00", "2026-12-15");
  await cliquer("↻");
  expect(texte()).toContain("En poste depuis lun. 14/12 22:00");
  await cliquer("J'ai oublié de pointer");
  await cliquer("○ Début de journée");
  await saisir('input[type="time"]', "00:30");
  await cliquer("Dépôt Kerlys");
  await cliquer("Enregistrer");
  expect(texte()).toContain("Il y a déjà un début de journée ce jour-là : préviens le bureau.");
  await cliquer("Annuler");
  await cliquer("Pause");
  await cliquer("Oui");
  aHeure("2:00", "2026-12-15");
  await cliquer("J'ai oublié de pointer");
  await cliquer("○ Début de journée");
  await saisir('input[type="time"]', "01:30");
  await cliquer("Dépôt Kerlys");
  await cliquer("Enregistrer");
  expect(texte()).toContain("Il y a déjà un début de journée ce jour-là : préviens le bureau.");
  expect(mockEnvois).toHaveLength(2);
  expect(texte()).toContain("En pause depuis 1:00");
});

test("un début annulé par le bureau ne compte pas : on peut recommencer", async () => {
  mockServeur.push(
    { id: "d7", data: { type: "entree", nature: "debut", heure: instantMq(J, "7:00"), heureTel: instantMq(J, "7:00"), jour: J, source: "app",
      par: "u-test", lieu: "depot-kerlys" } },
    { id: "annul-d7", data: { type: "annulation", annule: "d7", jour: J, source: "admin", motif: "pointé par erreur", par: "adm" } },
  );
  aHeure("8:00");
  await monter();
  expect(texte()).toContain("Début de journée 7:00 (annulé : pointé par erreur)");
  expect(etatBoutons()).toEqual(["Début de journée", "Pause (grisé)", "Fin de journée (grisé)"]);
  await cliquer("Début de journée");
  await cliquer("Dépôt Dillon 3000");
  await cliquer("Oui");
  expect(mockEnvois[0]).toMatchObject({ type: "entree", nature: "debut", lieu: "depot-dillon3000" });
  expect(texte()).toContain("En poste depuis 8:00");
});
