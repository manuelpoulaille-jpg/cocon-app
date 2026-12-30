import React from "react";
import { createRoot } from "react-dom/client";
import DevisModule from "./DevisModule";

const act = React.act || require("react-dom/test-utils").act;

// Demandes de devis : coordonnées saisies dès l'appel, notes internes séparées de la demande recopiée sur le bon.
const mockDevis = [];
const mockEcrits = [];
const mockLecture = { erreur: false };
jest.mock("../firebase", () => ({ db: {} }));
jest.mock("firebase/firestore", () => ({
  collection: (_db, ...p) => ({ chemin: p.join("/") }),
  query: (c) => c,
  orderBy: () => ({}),
  getDocs: () => Promise.resolve({ docs: mockDevis.map((d) => ({ id: d.id, data: () => d.data })) }),
  getDoc: (ref) => {
    if (mockLecture.erreur) return Promise.reject(new Error("réseau"));
    const d = mockDevis.find((x) => `devis/${x.id}` === ref.chemin);
    return Promise.resolve({ exists: () => !!d, data: () => d.data });
  },
  addDoc: (c, data) => { mockEcrits.push({ op: "add", chemin: c.chemin, data }); return Promise.resolve({ id: "nouveau" }); },
  updateDoc: (ref, data) => {
    mockEcrits.push({ op: "update", chemin: ref.chemin, data });
    const d = mockDevis.find((x) => `devis/${x.id}` === ref.chemin);
    if (d) d.data = { ...d.data, ...data };
    return Promise.resolve();
  },
  deleteDoc: () => Promise.resolve(),
  doc: (_db, ...p) => ({ chemin: p.join("/") }),
  Timestamp: { now: () => ({ toDate: () => new Date() }) },
}));

let racine;
let conteneur;
const vider = async () => { for (let i = 0; i < 10; i++) await act(async () => { await Promise.resolve(); }); };
const texte = () => conteneur.textContent.replace(/\u00a0/g, " ");
const bouton = (t) => Array.from(conteneur.querySelectorAll("button")).find((b) => b.textContent.includes(t));
const cliquer = async (el) => { await act(async () => { el.dispatchEvent(new MouseEvent("click", { bubbles: true })); }); await vider(); };
const ecrire = async (el, valeur) => {
  const proto = { TEXTAREA: HTMLTextAreaElement, SELECT: HTMLSelectElement, INPUT: HTMLInputElement }[el.tagName].prototype;
  await act(async () => {
    Object.getOwnPropertyDescriptor(proto, "value").set.call(el, valeur);
    el.dispatchEvent(new Event(el.tagName === "SELECT" ? "change" : "input", { bubbles: true }));
  });
};
const champ = (cle) => conteneur.querySelector(`#devis-${cle}`);
const monter = async (props) => {
  await act(async () => { racine.render(<DevisModule {...props} />); });
  await vider();
};
const ligne = (nom) => Array.from(conteneur.querySelectorAll("tbody tr")).find((tr) => tr.textContent.includes(nom));

beforeAll(() => { global.IS_REACT_ACT_ENVIRONMENT = true; });
beforeEach(() => {
  mockDevis.length = 0;
  mockEcrits.length = 0;
  mockLecture.erreur = false;
  conteneur = document.createElement("div");
  document.body.appendChild(conteneur);
  racine = createRoot(conteneur);
});
afterEach(() => {
  act(() => racine.unmount());
  conteneur.remove();
});

const FICHE = {
  clientNom: "EXEMPLE", clientPrenom: "Paule", clientTel: "0696 00 00 00", clientEmail: "paule@exemple.test",
  adresseIntervention: "1 rue Exemple, 97200 Fort-de-France", adresseFacturation: "",
  type: "Dératisation", source: "Téléphone", notes: "Rats dans la cuisine\nPortail bleu", notesInternes: "Question pour le bureau",
};

test("bureau, nouvelle demande : coordonnées et notes internes enregistrées, sans montant ni bon", async () => {
  await monter({ mode: "bureau" });
  await cliquer(bouton("Nouvelle demande"));
  for (const cle of ["clientNom", "clientPrenom", "clientTel", "clientEmail", "adresseIntervention", "notes", "notesInternes"]) {
    await ecrire(champ(cle), FICHE[cle]);
  }
  const type = Array.from(conteneur.querySelectorAll("select")).find((s) => Array.from(s.options).some((o) => o.value === "Dératisation"));
  await ecrire(type, "Dératisation");
  await cliquer(bouton("Enregistrer la demande"));
  const [ecrit] = mockEcrits;
  expect(ecrit).toMatchObject({ op: "add", chemin: "devis", data: { ...FICHE, statut: "demande" } });
  // règles Firestore : le bureau n'a pas le droit d'écrire ces champs
  expect(Object.keys(ecrit.data)).not.toEqual(expect.arrayContaining(["montant"]));
  expect(Object.keys(ecrit.data)).not.toEqual(expect.arrayContaining(["bonId"]));
});

test("bureau, demande planifiée : adresse, e-mail et notes restent visibles et modifiables", async () => {
  mockDevis.push({ id: "d1", data: { ...FICHE, statut: "planifié", bonId: "b1" } });
  await monter({ mode: "bureau" });
  await cliquer(bouton("Planifiés"));
  await cliquer(ligne("EXEMPLE"));
  expect(texte()).toContain("EXEMPLE Paule");
  expect(texte()).toContain("1 rue Exemple, 97200 Fort-de-France");
  expect(texte()).toContain("paule@exemple.test");
  expect(texte()).toContain("Question pour le bureau");
  expect(texte()).toContain("Celles du rendez-vous sont dans l'onglet Planning");
  await cliquer(bouton("Modifier"));
  expect(texte()).toContain("une correction faite ici ne change pas le bon");
  await ecrire(champ("clientEmail"), "nouveau@exemple.test");
  await cliquer(bouton("Enregistrer"));
  expect(mockEcrits).toEqual([{ op: "update", chemin: "devis/d1", data: { clientEmail: "nouveau@exemple.test" } }]);
  expect(texte()).toContain("nouveau@exemple.test");
});

test("demande planifiée : rien ne dit que le texte sera recopié sur le bon (il est déjà créé)", async () => {
  mockDevis.push({ id: "d1", data: { ...FICHE, statut: "planifié", bonId: "b1" } });
  await monter({ mode: "bureau" });
  await cliquer(bouton("Planifiés"));
  await cliquer(ligne("EXEMPLE"));
  expect(texte()).not.toMatch(/recopiée sur le bon/i);
  await cliquer(bouton("Modifier"));
  expect(texte()).not.toMatch(/recopiée sur le bon/i);
  expect(texte()).toContain("un ajout fait ici n'y sera pas");
});

test("« Modifier » n'écrit que ce qui a changé : la saisie faite entre-temps sur l'autre poste reste", async () => {
  // Écran ouvert avant que l'admin ne remplisse e-mail, prénom et adresse
  mockDevis.push({ id: "d1", data: { clientNom: "EXEMPLE", type: "Dératisation", source: "Email", statut: "demande", lignes: ["Ligne 1"] } });
  await monter({ mode: "bureau" });
  await cliquer(ligne("EXEMPLE"));
  await cliquer(bouton("Modifier"));
  await ecrire(champ("notesInternes"), "À rappeler");
  mockDevis[0].data = { ...mockDevis[0].data, adresseIntervention: "4 rue Saisie Ailleurs", clientEmail: "ailleurs@exemple.test" };
  await cliquer(bouton("Enregistrer"));
  expect(mockEcrits).toEqual([{ op: "update", chemin: "devis/d1", data: { notesInternes: "À rappeler" } }]);
  // et la fiche montre ce qui est enregistré
  ["À rappeler", "4 rue Saisie Ailleurs", "ailleurs@exemple.test"].forEach((t) => expect(texte()).toContain(t));
});

test("très ancienne demande sans source : la source proposée par le formulaire est enregistrée", async () => {
  mockDevis.push({ id: "d1", data: { clientNom: "EXEMPLE", type: "Dératisation", statut: "demande" } });
  await monter({ mode: "bureau" });
  await cliquer(ligne("EXEMPLE"));
  await cliquer(bouton("Modifier"));
  await cliquer(bouton("Enregistrer"));
  expect(mockEcrits[0].data).toEqual({ source: "Téléphone" });
});

test("planifiée entre-temps sur l'autre poste : « Modifier » le voit et prévient", async () => {
  mockDevis.push({ id: "d1", data: { ...FICHE, statut: "demande" } });
  await monter({ mode: "bureau" });
  await cliquer(ligne("EXEMPLE"));
  mockDevis[0].data = { ...mockDevis[0].data, statut: "planifié", bonId: "b1", clientTel: "0696 11 11 11" };
  await cliquer(bouton("Modifier"));
  expect(texte()).toContain("une correction faite ici ne change pas le bon");
  expect(texte()).not.toMatch(/recopiée sur le bon/i);
  expect(champ("clientTel").value).toBe("0696 11 11 11");
});

test("fiche impossible à relire : « Modifier » s'ouvre quand même avec la fiche à l'écran", async () => {
  mockDevis.push({ id: "d1", data: { ...FICHE, statut: "demande" } });
  await monter({ mode: "bureau" });
  await cliquer(ligne("EXEMPLE"));
  mockLecture.erreur = true;
  const avertir = jest.spyOn(console, "warn").mockImplementation(() => {});
  await cliquer(bouton("Modifier"));
  expect(champ("clientNom").value).toBe("EXEMPLE");
  avertir.mockRestore();
});

test("admin, nouvelle demande déjà planifiée : pas de promesse de recopie sur le bon", async () => {
  await monter({});
  await cliquer(bouton("Nouvelle demande"));
  expect(texte()).toMatch(/recopiée sur le bon/i);
  await cliquer(Array.from(conteneur.querySelectorAll("p")).find((p) => p.textContent.includes("Intervention déjà créée")));
  expect(texte()).not.toMatch(/recopiée sur le bon/i);
});

test("« Modifier » sans rien changer : aucune écriture ; une ligne ajoutée est bien enregistrée", async () => {
  mockDevis.push({ id: "d1", data: { ...FICHE, statut: "demande", lignes: ["Ligne 1"] } });
  await monter({ mode: "bureau" });
  await cliquer(ligne("EXEMPLE"));
  await cliquer(bouton("Modifier"));
  await cliquer(bouton("Enregistrer"));
  expect(mockEcrits).toEqual([]);
  expect(bouton("Modifier")).toBeTruthy();
  await cliquer(bouton("Modifier"));
  await ecrire(conteneur.querySelector('input[placeholder*="igne"], input:not([id])'), "Ligne 1 bis");
  await cliquer(bouton("Enregistrer"));
  expect(mockEcrits).toHaveLength(1);
  expect(Object.keys(mockEcrits[0].data)).toEqual(["lignes"]);
});

test("admin, planifier : le bon reçoit la demande du client, jamais les notes internes", async () => {
  mockDevis.push({ id: "d1", data: { ...FICHE, statut: "validé" } });
  await monter({});
  await cliquer(bouton("Validés"));
  await cliquer(bouton("Planifier →"));
  await ecrire(conteneur.querySelector('input[type="date"]'), "2027-01-12");
  const tech = Array.from(conteneur.querySelectorAll("select")).find((s) => Array.from(s.options).some((o) => o.value === "Equipe"));
  await ecrire(tech, "Equipe");
  await cliquer(bouton("Créer le bon"));
  const bon = mockEcrits.find((e) => e.op === "add" && e.chemin === "bons").data;
  expect(bon).toMatchObject({
    demandeClient: FICHE.notes, clientPrenom: "Paule", clientEmail: FICHE.clientEmail,
    adresseIntervention: FICHE.adresseIntervention, clientAdresse: FICHE.adresseIntervention,
  });
  expect(JSON.stringify(bon)).not.toContain("Question pour le bureau");
});

test("champ complété sur une demande validée : la fiche rouverte garde la nouvelle valeur", async () => {
  mockDevis.push({ id: "d1", data: { ...FICHE, clientEmail: "", statut: "validé" } });
  await monter({ mode: "bureau" });
  await cliquer(bouton("Validés"));
  await cliquer(ligne("EXEMPLE"));
  await ecrire(conteneur.querySelector('input[type="email"]'), "complete@exemple.test");
  await cliquer(bouton("Retour"));
  await cliquer(ligne("EXEMPLE"));
  expect(conteneur.querySelector('input[type="email"]').value).toBe("complete@exemple.test");
  await cliquer(bouton("Modifier"));
  expect(champ("clientEmail").value).toBe("complete@exemple.test");
});

test("message à copier : l'adresse y est, pas les notes internes", async () => {
  let copie = "";
  Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText: (t) => { copie = t; return Promise.resolve(); } } });
  mockDevis.push({ id: "d1", data: { ...FICHE, statut: "demande" } });
  await monter({ mode: "bureau" });
  await cliquer(bouton("📋 Copier"));
  expect(copie).toContain("👤 EXEMPLE Paule");
  expect(copie).toContain("📍 1 rue Exemple, 97200 Fort-de-France");
  expect(copie).not.toContain("Question pour le bureau");
});

test("ancienne demande, sans les nouveaux champs : s'ouvre et se modifie sans erreur", async () => {
  mockDevis.push({ id: "vieux", data: { clientNom: "ANCIEN", clientTel: "", type: "Désinfection", source: "Email", statut: "demande", notes: "Texte" } });
  await monter({ mode: "bureau" });
  await cliquer(ligne("ANCIEN"));
  expect(texte()).not.toContain("undefined");
  await cliquer(bouton("Modifier"));
  await ecrire(champ("adresseIntervention"), "3 rue Neuve");
  await cliquer(bouton("Enregistrer"));
  expect(mockEcrits[0].data).toEqual({ adresseIntervention: "3 rue Neuve" });
});
