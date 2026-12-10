import { envoyer, garderJournal, lireCache, lireFile, ajouterFile, versDocument } from "./file";
import { lieuOk } from "./reglesLieu.testutil";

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
  test("pointage direct : nature, heure du serveur, lieu au début et à la fin de journée", () => {
    const item = { id: "c", source: "app", type: "entree", nature: "debut", heureTelMs: 1000, jour: "2026-12-14", lieu: "depot-kerlys", ajouteLe: 1000 };
    expect(versDocument(item, "u1")).toEqual({ type: "entree", nature: "debut", heure: "serveur", heureTel: { ms: 1000 },
      jour: "2026-12-14", source: "app", par: "u1", lieu: "depot-kerlys" });
    const fin = { id: "f", source: "app", type: "sortie", nature: "fin", heureTelMs: 2000, jour: "2026-12-14", lieu: "derogation",
      motifDerogation: "chantier", ajouteLe: 2000 };
    expect(versDocument(fin, "u1")).toEqual({ type: "sortie", nature: "fin", heure: "serveur", heureTel: { ms: 2000 },
      jour: "2026-12-14", source: "app", par: "u1", lieu: "derogation", motifDerogation: "chantier" });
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

// Règles publiées avant le déploiement (lieuOk : lieu permis sur un début ou une fin de journée,
// jamais exigé) : les documents de cette version et ceux de l'ancienne passent
describe("lieuOk des règles", () => {
  const base = { type: "sortie", nature: "fin", heure: "serveur", jour: "2026-12-14", source: "app", par: "u1" };
  test("lieu sur un début ou une fin ; jamais sur une pause ni une fin de pause", () => {
    expect(lieuOk(base)).toBe(true);   // fin sans lieu (ancienne version) : acceptée
    expect(lieuOk({ ...base, lieu: "depot-kerlys" })).toBe(true);
    expect(lieuOk({ ...base, type: "entree", nature: "debut", lieu: "depot-dillon3000" })).toBe(true);
    expect(lieuOk({ ...base, nature: "pause", lieu: "depot-kerlys" })).toBe(false);
    expect(lieuOk({ ...base, type: "entree", nature: "reprise", lieu: "depot-kerlys" })).toBe(false);
    expect(lieuOk({ ...base, lieu: "chantier" })).toBe(false);
  });
  test("dérogation : son motif est obligatoire, texte de 3 à 200 caractères pour « autre »", () => {
    expect(lieuOk({ ...base, lieu: "derogation" })).toBe(false);
    expect(lieuOk({ ...base, lieu: "derogation", motifDerogation: "chantier" })).toBe(true);
    expect(lieuOk({ ...base, lieu: "derogation", motifDerogation: "autre", motifDerogationTexte: "ab" })).toBe(false);
    expect(lieuOk({ ...base, lieu: "derogation", motifDerogation: "autre", motifDerogationTexte: "rdv banque" })).toBe(true);
    expect(lieuOk({ ...base, lieu: "depot-kerlys", motifDerogation: "cfa" })).toBe(false);
  });
  test("documents envoyés par la carte (direct et oubli) : conformes", () => {
    const items = [
      { id: "1", source: "app", type: "entree", nature: "debut", heureTelMs: 1, jour: "2026-12-14", lieu: "depot-kerlys" },
      { id: "2", source: "app", type: "sortie", nature: "pause", heureTelMs: 2, jour: "2026-12-14" },
      { id: "3", source: "app", type: "entree", nature: "reprise", heureTelMs: 3, jour: "2026-12-14" },
      { id: "4", source: "app", type: "sortie", nature: "fin", heureTelMs: 4, jour: "2026-12-14", lieu: "derogation", motifDerogation: "autre", motifDerogationTexte: "rdv banque" },
      { id: "5", source: "oubli", type: "sortie", nature: "fin", heureMs: 5, jour: "2026-12-14", lieu: "depot-dillon3000" },
      { id: "6", source: "oubli", type: "entree", nature: "debut", heureMs: 6, jour: "2026-12-14", lieu: "derogation", motifDerogation: "cfa", motif: "oublié" },
    ];
    items.forEach((i) => expect(lieuOk(versDocument(i, "u1"))).toBe(true));
  });
});
