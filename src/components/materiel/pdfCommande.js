import logoBase64 from "../../logoBase64";
import { jourMq, heureMq, libelleMois } from "../../pointage/tempsMq";
import { fmtJourAnnee, fmtPrix, fmtQte, totalCommande, totalLigne } from "../../materiel/logique";

const dateLongue = (jour) => `${Number(jour.slice(8, 10))} ${libelleMois(jour.slice(0, 7))}`;

// Bon de commande validé, à envoyer au fournisseur
export async function construireCommande(c) {
  const { jsPDF } = await import("jspdf");
  const p = new jsPDF({ orientation: "portrait", unit: "mm", format: "a4" });
  const [g, d] = [18, 192];
  const police = (taille, gras = false, couleur = [40, 40, 40]) => { p.setFontSize(taille); p.setFont("helvetica", gras ? "bold" : "normal"); p.setTextColor(...couleur); };
  try { p.addImage(logoBase64, "PNG", g, 12, 28, 22); } catch (e) { /* le bon part aussi sans logo */ }
  police(10, true); p.text("Cocon Plus SARL", g, 41);
  police(9); p.text(["22 Berges de Kerlys, 97200 Fort-de-France", "0596 73 66 66"], g, 46);
  police(18, true, [53, 180, 153]); p.text("Bon de commande", d, 20, { align: "right" });
  police(12, true); p.text(c.id, d, 28, { align: "right" });
  police(10); p.text(dateLongue(jourMq(c.valideeLe)), d, 34, { align: "right" });
  police(12, true); p.text(c.fournisseur, g, 64);
  police(10);
  // Date demandée au moment de la validation : elle ne change plus, même si le fournisseur en annonce une autre
  const souhaitee = c.livraisonSouhaitee ?? c.livraisonPrevue;
  if (souhaitee) p.text(`Livraison souhaitée avant le ${dateLongue(souhaitee)}`, g, 71);

  let y = 82;
  const X = { qte: 128, prix: 160, total: d };
  const entete = () => {
    p.setFillColor(53, 180, 153); p.rect(g, y - 5.5, d - g, 8, "F");
    police(9, true, [255, 255, 255]);
    p.text("Article", g + 2, y); p.text("Qté", X.qte, y, { align: "right" }); p.text("Prix HT", X.prix, y, { align: "right" }); p.text("Total HT", X.total - 2, y, { align: "right" });
    y += 9; police(10);
  };
  const rang = (textes, hauteur) => {
    if (y + hauteur > 268) { p.addPage(); y = 24; entete(); }
    textes();
    y += hauteur;
    p.setDrawColor(225, 225, 225); p.line(g, y - 4.5, d, y - 4.5);
  };
  entete();
  c.lignes.forEach((l) => {
    const nom = p.splitTextToSize(l.nom + (l.reference ? ` (${l.reference})` : ""), 84);
    rang(() => {
      p.text(nom, g + 2, y); p.text(fmtQte(l.quantite, l.unite), X.qte, y, { align: "right" });
      p.text(fmtPrix(l.prixHT), X.prix, y, { align: "right" }); p.text(fmtPrix(totalLigne(l)), X.total - 2, y, { align: "right" });
    }, 3.5 + nom.length * 4.5);
  });
  if (c.port > 0) rang(() => { p.text("Frais de port", g + 2, y); p.text(fmtPrix(c.port), X.total - 2, y, { align: "right" }); }, 8);
  rang(() => { police(11, true); p.text("Total HT", g + 2, y); p.text(fmtPrix(totalCommande(c)), X.total - 2, y, { align: "right" }); }, 9);
  if (y > 262) { p.addPage(); y = 24; }
  police(10); p.text(`Validé par ${c.valideeNom} le ${fmtJourAnnee(jourMq(c.valideeLe))} à ${heureMq(c.valideeLe).replace(":", "h")}`, g, y + 8);
  const pages = p.getNumberOfPages();
  for (let i = 1; i <= pages; i += 1) {
    p.setPage(i); police(8, false, [150, 150, 150]);
    p.text("Cocon Plus SARL, 22 Berges de Kerlys, 97200 Fort-de-France, SIRET 47756829900028", 105, 287, { align: "center" });
    if (pages > 1) p.text(`${i}/${pages}`, d, 287, { align: "right" });
  }
  return p;
}
export async function telechargerCommande(c) { (await construireCommande(c)).save(`${c.id}.pdf`); }
