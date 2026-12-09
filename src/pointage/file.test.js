import { envoyer, garderJournal, lireCache, lireFile, ajouterFile, versDocument } from "./file";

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
    const item = { id: "b", sid: "s01", source: "app", type: "sortie", nature: "pause", heureTelMs: 1000, jour: "2026-12-14", par: "u1", ajouteLe: 1000 };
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

describe("document envoyé", () => {
  test("pointage direct : nature, heure du serveur, lieu au 1er début", () => {
    const item = { id: "c", source: "app", type: "entree", nature: "debut", heureTelMs: 1000, jour: "2026-12-14", lieu: "depot-kerlys", ajouteLe: 1000 };
    expect(versDocument(item, "u1")).toEqual({ type: "entree", nature: "debut", heure: "serveur", heureTel: { ms: 1000 },
      jour: "2026-12-14", source: "app", par: "u1", lieu: "depot-kerlys" });
  });
  test("oubli déclaré : nature et heure déclarée", () => {
    const item = { id: "d", source: "oubli", type: "sortie", nature: "fin", heureMs: 5000, jour: "2026-12-14", motif: "oubli", ajouteLe: 9000 };
    expect(versDocument(item, "u1")).toEqual({ type: "sortie", nature: "fin", heure: { ms: 5000 }, jour: "2026-12-14",
      source: "oubli", motif: "oubli", par: "u1", creeLe: "serveur" });
  });
  test("oubli déclaré sans motif (facultatif) : pas de clé motif, jamais de chaîne vide", () => {
    const item = { id: "d", source: "oubli", type: "entree", nature: "debut", heureMs: 5000, jour: "2026-12-14", ajouteLe: 9000, lieu: "depot-kerlys" };
    expect(versDocument(item, "u1")).toEqual({ type: "entree", nature: "debut", heure: { ms: 5000 }, jour: "2026-12-14",
      source: "oubli", par: "u1", creeLe: "serveur", lieu: "depot-kerlys" });
    ["", "   ", null].forEach((motif) => expect("motif" in versDocument({ ...item, motif }, "u1")).toBe(false));
    expect(versDocument({ ...item, motif: "  batterie vide " }, "u1").motif).toBe("batterie vide");
    // Dérogation : son motif est envoyé, même sans motif libre
    expect(versDocument({ ...item, lieu: "derogation", motifDerogation: "cfa" }, "u1"))
      .toMatchObject({ lieu: "derogation", motifDerogation: "cfa" });
  });
  test("pointage resté dans la file depuis l'ancienne version : nature déduite", () => {
    const vieux = (extra) => versDocument({ id: "e", source: "app", heureTelMs: 1, jour: "2026-12-14", ...extra }, "u1").nature;
    expect(vieux({ type: "entree", lieu: "derogation", motifDerogation: "cfa" })).toBe("debut");
    expect(vieux({ type: "entree" })).toBe("reprise");
    expect(vieux({ type: "sortie" })).toBe("pause");
    expect(vieux({ type: "sortie", nature: "debut" })).toBe("pause");
  });
});
