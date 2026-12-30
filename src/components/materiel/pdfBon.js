import logoBase64 from "../../logoBase64";
import { jourMq, heureMq, libelleJourLong, libelleMois } from "../../pointage/tempsMq";
import { fmtJourAnnee, fmtQte, recuDe } from "../../materiel/logique";

// La police du PDF ne connaît que les caractères européens courants : un émoji ou « ≥ » abîmerait toute la ligne
const REMPLACE = { "≥": ">=", "≤": "<=", "→": "->", "←": "<-", "−": "-", "\u202f": " ", "\u2009": " " };
export const propre = (t) => (t || "").normalize("NFC").replace(/[≥≤→←−\u202f\u2009]/g, (c) => REMPLACE[c])
  .replace(/[^\n\x20-\x7e\xa0-\xff€‚ƒ„…†‡ˆ‰Š‹ŒŽ‘’“”•–—˜™š›œžŸ]/g, "").replace(/ {2,}/g, " ").trim();
const dateLongue = (jour) => `${Number(jour.slice(8, 10))} ${libelleMois(jour.slice(0, 7))}`;
const leA = (x) => `le ${fmtJourAnnee(jourMq(x))} à ${heureMq(x).replace(":", "h")}`;

// Bon de commande interne. bon : voir lireBon (donnees.js). La signature de la demande y est toujours ;
// celle de la remise s'ajoute quand le technicien a reçu le matériel (une par remise).
export async function construireBon(bon) {
  const { jsPDF } = await import("jspdf");
  const p = new jsPDF({ orientation: "portrait", unit: "mm", format: "a4", compress: true });
  const [g, d, BAS] = [18, 192, 276];
  const police = (taille, gras = false, couleur = [40, 40, 40]) => { p.setFontSize(taille); p.setFont("helvetica", gras ? "bold" : "normal"); p.setTextColor(...couleur); };
  try { p.addImage(logoBase64, "PNG", g, 12, 28, 22, undefined, "FAST"); } catch (e) { /* le bon part aussi sans logo */ }
  police(10, true); p.text("Cocon Plus SARL", g, 41);
  police(9); p.text("22 Berges de Kerlys, 97200 Fort-de-France", g, 46);
  police(18, true, [53, 180, 153]); p.text("Bon de commande interne", d, 20, { align: "right" });
  police(12, true); p.text(bon.id, d, 28, { align: "right" });
  police(10); p.text(dateLongue(jourMq(bon.creeLe)), d, 34, { align: "right" });

  let y = 60;
  [["Demandé par", bon.nom], ["Pour le", `${libelleJourLong(bon.jour).split(" ")[0]} ${dateLongue(bon.jour)}`], ["Chantier", propre(bon.chantier)], ["Remarque", propre(bon.remarque)]]
    .filter(([, v]) => v).forEach(([label, v]) => {
      const lignes = p.splitTextToSize(v, d - g - 32);
      police(10, false, [120, 120, 120]); p.text(label, g, y);
      police(10); p.text(lignes, g + 32, y);
      y += 2 + lignes.length * 4.8;
    });

  y += 9;
  const X = { demande: 145, remis: d - 2 };
  p.setFillColor(53, 180, 153); p.rect(g, y - 5.5, d - g, 8, "F");
  police(9, true, [255, 255, 255]);
  p.text("Article", g + 2, y); p.text("Demandé", X.demande, y, { align: "right" }); p.text("Remis", X.remis, y, { align: "right" });
  y += 9;
  bon.lignes.forEach((l, i) => {
    const suivi = bon.demandes?.[i];
    const remis = suivi?.statut === "remise" ? fmtQte(recuDe(suivi).q, recuDe(suivi).unite) : { refusee: "Refusé", annulee: "Annulé" }[suivi?.statut] || "";
    police(10);
    const nom = p.splitTextToSize(propre(l.nom) || "Article", 95);
    p.text(nom, g + 2, y); p.text(fmtQte(l.quantite, l.unite), X.demande, y, { align: "right" }); p.text(remis, X.remis, y, { align: "right" });
    y += 3.5 + nom.length * 4.5;
    p.setDrawColor(225, 225, 225); p.line(g, y - 4.5, d, y - 4.5);
  });

  // Cadres de signature, deux par rangée
  const [L, H] = [84, 52];
  const cadres = [{ titre: "Demande", image: bon.signature, textes: [`Signé par ${bon.nom}`, leA(bon.creeLe)] }];
  // « Reçu par » : seulement si c'est lui qui a signé. Le bureau peut noter la remise à sa place, sans signature.
  const signee = (s) => !!s.signature && s.confirmePar === bon.par;
  (bon.remises || []).slice().sort((a, b) => a.jour.localeCompare(b.jour)).forEach((s) => cadres.push({
    titre: "Remise", image: signee(s) ? s.signature : "",
    textes: [`${signee(s) ? `Reçu par ${bon.nom}` : `Remise notée par ${s.confirmeNom || "le bureau"}, sans signature`}`, `${leA(s.confirmeLe)}${s.creeNom ? `, remis par ${s.creeNom}` : ""}`],
  }));
  if (cadres.length === 1 && !(bon.demandes || []).every((x) => ["refusee", "annulee"].includes(x?.statut))) cadres.push({ titre: "Remise", vide: "À signer par le technicien quand il reçoit le matériel" });
  y += 6;
  cadres.forEach((c, i) => {
    if (i % 2 === 0) { if (i) y += H + 6; if (y + H > BAS) { p.addPage(); y = 24; } }
    const x = i % 2 ? d - L : g;
    p.setDrawColor(200, 200, 200); p.roundedRect(x, y, L, H, 2, 2);
    police(10, true); p.text(c.titre, x + 4, y + 7);
    if (c.vide) { police(9, false, [140, 140, 140]); p.text(p.splitTextToSize(c.vide, L - 8), x + 4, y + 14); return; }
    if (c.image) try { p.addImage(c.image, c.image.startsWith("data:image/png") ? "PNG" : "JPEG", x + 4, y + 9, 50, 27.5); } catch (e) { /* image illisible : le nom et l'heure restent */ }
    police(9); p.text(c.textes.flatMap((t) => p.splitTextToSize(t, L - 8)), x + 4, y + 40);
  });
  const pages = p.getNumberOfPages();
  for (let i = 1; i <= pages; i += 1) {
    p.setPage(i); police(8, false, [150, 150, 150]);
    p.text(`${bon.id}, document interne`, 105, 287, { align: "center" });
    if (pages > 1) p.text(`${i}/${pages}`, d, 287, { align: "right" });
  }
  return p;
}
