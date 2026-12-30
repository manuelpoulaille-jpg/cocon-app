import React from "react";
import { createRoot } from "react-dom/client";
import PlanningDashboard from "./PlanningDashboard";

const act = React.act || require("react-dom/test-utils").act;

// Planning, vue « bureau » : les coordonnées du client sont dans la fiche du rendez-vous, sans montant ni action admin.
const mockBons = [];
jest.mock("../firebase", () => ({ db: {} }));
jest.mock("@emailjs/browser", () => ({ send: () => Promise.resolve() }));
jest.mock("firebase/firestore", () => ({
  collection: (_db, ...p) => ({ chemin: p.join("/") }),
  getDocs: (c) => Promise.resolve({ docs: (c.chemin === "bons" ? mockBons : []).map((d) => ({ id: d.id, data: () => d.data })) }),
  getDoc: () => Promise.resolve({ exists: () => false, data: () => ({}) }),
  addDoc: () => Promise.resolve({ id: "x" }),
  deleteDoc: () => Promise.resolve(),
  doc: () => ({}),
  updateDoc: () => Promise.resolve(),
  writeBatch: () => ({ set: () => {}, update: () => {}, delete: () => {}, commit: () => Promise.resolve() }),
  Timestamp: { fromMillis: (ms) => ({ toMillis: () => ms }), now: () => ({ toMillis: () => Date.now() }) },
}));

let racine;
let conteneur;
const vider = async () => { for (let i = 0; i < 10; i++) await act(async () => { await Promise.resolve(); }); };
const texte = () => conteneur.textContent.replace(/\u00a0/g, " ");
const auj = () => { const d = new Date(); return [d.getFullYear(), String(d.getMonth() + 1).padStart(2, "0"), String(d.getDate()).padStart(2, "0")].join("-"); };
const ouvrir = async (bon) => {
  mockBons.length = 0;
  mockBons.push({ id: "b1", data: { ref: "INT-000001", datePrevue: auj(), heurePrevue: "08:00", heureFinPrevue: "09:00", techNom: "Equipe", type: "Dératisation", statut: "planifié", montantFacture: 987.65, ...bon } });
  await act(async () => { racine.render(<PlanningDashboard user={{ uid: "bur" }} isAdmin={false} masquerMontants />); });
  await vider();
  const cases = Array.from(conteneur.querySelectorAll("div")).filter((d) => d.textContent.includes(bon.clientNom) && d.style.position === "absolute");
  await act(async () => { cases[cases.length - 1].dispatchEvent(new MouseEvent("click", { bubbles: true })); });
  await vider();
};

beforeAll(() => { global.IS_REACT_ACT_ENVIRONMENT = true; });
beforeEach(() => {
  conteneur = document.createElement("div");
  document.body.appendChild(conteneur);
  racine = createRoot(conteneur);
});
afterEach(() => {
  act(() => racine.unmount());
  conteneur.remove();
});

test("bureau : téléphone, e-mail, adresse et demande du client visibles, ni montant ni bouton admin", async () => {
  await ouvrir({ clientNom: "EXEMPLE", clientTel: "0696 00 00 00", clientEmail: "paule@exemple.test",
    adresseIntervention: "1 rue Exemple, 97200 Fort-de-France", demandeClient: "Rats dans la cuisine" });
  ["0696 00 00 00", "paule@exemple.test", "1 rue Exemple, 97200 Fort-de-France", "Rats dans la cuisine"].forEach((t) => expect(texte()).toContain(t));
  expect(texte()).not.toContain("987");
  ["Confirmer le RDV", "Envoyer rappel", "Modifier le créneau"].forEach((t) => expect(texte()).not.toContain(t));
});

test("ancien bon : adresse prise dans clientAdresse, « — » quand une information manque", async () => {
  await ouvrir({ clientNom: "ANCIEN", clientAdresse: "2 rue Ancienne, 97232 Le Lamentin" });
  expect(texte()).toContain("2 rue Ancienne, 97232 Le Lamentin");
  expect(texte()).toContain("Téléphone—");
  expect(texte()).not.toContain("undefined");
});
