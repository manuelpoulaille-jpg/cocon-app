import { envoyer, garderJournal, lireCache, lireFile, ajouterFile } from "./file";

// Firestore simulé : l'envoi réussit tout de suite (fonctions simples : CRA remet les jest.fn à zéro)
jest.mock("firebase/firestore", () => {
  const rien = () => ({});
  return {
    collection: rien, doc: rien, getDocsFromServer: rien, getDocFromServer: rien, query: rien, where: rien,
    serverTimestamp: () => "serveur", setDoc: () => Promise.resolve(), Timestamp: { fromMillis: (ms) => ({ ms }) },
  };
});

const attendre = () => new Promise((r) => setTimeout(r, 0));

describe("cache du journal (carte démontée puis remontée)", () => {
  test("jamais lu : rien en cache", () => {
    expect(lireCache("s09", "u9")).toEqual({ uid: "u9", serveur: null, confirmes: [] });
  });
  test("un pointage confirmé reste connu jusqu'à ce que le serveur le relise", async () => {
    garderJournal("s01", "u1", [{ id: "a", type: "entree" }]);
    const item = { id: "b", sid: "s01", source: "app", type: "sortie", heureTelMs: 1000, jour: "2026-12-14", par: "u1", ajouteLe: 1000 };
    ajouterFile("s01", item);
    envoyer({}, "s01", "u1", item);
    await attendre();
    expect(lireFile("s01")).toEqual([]);
    expect(lireCache("s01", "u1").serveur.map((d) => d.id)).toEqual(["a"]);
    expect(lireCache("s01", "u1").confirmes.map((d) => d.id)).toEqual(["b"]);
    garderJournal("s01", "u1", [{ id: "a" }, { id: "b" }]);
    expect(lireCache("s01", "u1").confirmes).toEqual([]);
  });
  test("un autre compte sur le même téléphone ne lit pas ce cache", () => {
    garderJournal("s02", "u2", [{ id: "x" }]);
    expect(lireCache("s02", "autre").serveur).toBeNull();
  });
});
