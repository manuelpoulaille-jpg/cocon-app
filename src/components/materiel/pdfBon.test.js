/** @jest-environment node */
import { construireBon, propre } from "./pdfBon";

// PNG de 1 pixel
const IMAGE = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=";
const le = (jour, heure) => ({ toMillis: () => Date.parse(`2027-01-${jour}T${heure}:00Z`) });
const bon = {
  id: "BC-2027-014", nom: "Dimitri Essai", technicien: "Dimitri", creeLe: le("12", "11:20"), jour: "2027-01-14", chantier: "Toiture, Le Robert, 8h00", remarque: "Le harnais actuel est périmé",
  signature: IMAGE, lignes: [{ nom: "Gants nitrile, taille L", quantite: 2, unite: "boîte" }, { nom: "Harnais antichute", quantite: 1, unite: "unité" }],
  demandes: [{ statut: "envoyee" }, { statut: "envoyee" }], remises: [],
};

test("bon signé, puis complet avec la remise ; le PDF reste léger pour le mail", async () => {
  const p = await construireBon(bon);
  expect(p.getNumberOfPages()).toBe(1);
  expect(p.output("datauristring").length).toBeLessThan(400000);
  const complet = { ...bon, demandes: [{ statut: "remise", quantiteRemise: 1 }, { statut: "refusee" }], remises: [{ jour: "2027-01-14", confirmeLe: le("14", "11:12"), creeNom: "Emilie", confirmeNom: "Dimitri", confirmePar: "u-d", signature: IMAGE }] };
  const fini = await construireBon({ ...complet, par: "u-d" });
  expect(fini.getNumberOfPages()).toBe(1);
});

test("noms longs, remises en plusieurs fois, signature illisible : le PDF sort quand même", async () => {
  const lignes = Array.from({ length: 8 }, (_, i) => ({ nom: `Article ${i} ${"très long ".repeat(7)}`, quantite: 1, unite: "unité" }));
  const remises = Array.from({ length: 5 }, (_, i) => ({ jour: `2027-01-1${i}`, confirmeLe: le(`1${i}`, "11:12"), confirmeNom: "Emilie", signature: i ? "data:image/jpeg;base64,AAAA" : "" }));
  const p = await construireBon({ ...bon, remarque: "r".repeat(200), lignes, demandes: lignes.map(() => ({ statut: "remise", quantiteRemise: 1 })), remises });
  expect(p.getNumberOfPages()).toBe(2);
});

test("caractères que la police du PDF ne connaît pas : remplacés ou retirés, les accents restent", () => {
  expect(propre("Gants ≥ L 🧤, 1 000 € − œuvre")).toBe("Gants >= L , 1 000 € - œuvre");
  expect(propre("e\u0301chelle")).toBe("échelle");
});

test("remise notée par le bureau : jamais « Reçu par » ni signature à la place du technicien", async () => {
  const textes = async (remise) => {
    const p = await construireBon({ ...bon, par: "u-d", remises: [{ jour: "2027-01-14", confirmeLe: le("14", "11:12"), creeNom: "Emilie", signature: IMAGE, ...remise }] });
    return p.internal.pages.flat().join(" ");
  };
  expect(await textes({ confirmePar: "u-d", confirmeNom: "Dimitri" })).toContain("u par Dimitri Essai");
  expect(await textes({ confirmePar: "u-e", confirmeNom: "Emilie" })).not.toContain("u par Dimitri Essai");
});
