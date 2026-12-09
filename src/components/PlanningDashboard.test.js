import React from "react";
import { createRoot } from "react-dom/client";
import PlanningDashboard from "./PlanningDashboard";

const act = React.act || require("react-dom/test-utils").act;

// Planning : liste des indisponibilités (absences RH). Firestore simulé : quelques indispos, rien d'autre.
const mockIndispos = [];
jest.mock("../firebase", () => ({ db: {} }));
jest.mock("@emailjs/browser", () => ({ send: () => Promise.resolve() }));
jest.mock("firebase/firestore", () => ({
  collection: (_db, ...p) => ({ chemin: p.join("/") }),
  getDocs: (c) => Promise.resolve({
    docs: (c.chemin === "indispos" ? mockIndispos : []).map((d) => ({ id: d.id, data: () => d.data })),
  }),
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

beforeAll(() => { global.IS_REACT_ACT_ENVIRONMENT = true; });
beforeEach(async () => {
  mockIndispos.length = 0;
  mockIndispos.push(
    { id: "rh-a1", data: { techNom: "Paul", dateDebut: "2026-12-14", dateFin: "2026-12-18", motif: "Absent" } },
    { id: "i1", data: { techNom: "Bruno", dateDebut: "2026-12-21", dateFin: "2026-12-21", motif: "Formation" } },
  );
  conteneur = document.createElement("div");
  document.body.appendChild(conteneur);
  racine = createRoot(conteneur);
  await act(async () => { racine.render(<PlanningDashboard user={{ uid: "adm", role: "admin" }} isAdmin />); });
  await vider();
  const b = Array.from(conteneur.querySelectorAll("button")).find((x) => x.textContent.includes("Gérer les indisponibilités"));
  await act(async () => { b.dispatchEvent(new MouseEvent("click", { bubbles: true })); });
  await vider();
});
afterEach(() => {
  act(() => racine.unmount());
  conteneur.remove();
});

test("motifs : ni « Maladie » ni « Congé » (notés dans RH › Pointage), « Absent » par défaut", () => {
  const select = Array.from(conteneur.querySelectorAll("select")).find((s) => Array.from(s.options).some((o) => o.value === "Formation"));
  expect(Array.from(select.options).map((o) => o.value)).toEqual(["Absent", "Formation", "Jour férié", "Autre"]);
  expect(select.value).toBe("Absent");
  expect(texte()).toContain("Congés, arrêt maladie, absence d'un salarié : à noter dans RH › Pointage (l'équipe ne voit que « Absent »).");
});

test("copie d'une absence RH : « Géré dans RH › Pointage » à la place du 🗑", () => {
  const lignes = Array.from(conteneur.querySelectorAll("p")).filter((p) => ["Paul", "Bruno"].includes(p.textContent)).map((p) => p.parentElement.parentElement);
  const [paul, bruno] = lignes;
  expect(paul.textContent).toContain("Absent · 2026-12-14 → 2026-12-18");
  expect(paul.textContent).toContain("Géré dans RH › Pointage");
  expect(paul.querySelector("button")).toBeNull();
  expect(bruno.textContent).not.toContain("Géré dans RH › Pointage");
  expect(bruno.querySelector("button").textContent).toBe("🗑");
});
