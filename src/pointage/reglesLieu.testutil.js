// Pour les tests seulement : copie de lieuOk() des règles Firestore (bloc « pointages », version
// avec le lieu de fin du 09/12/2026). Un document qui la passe est accepté par les règles pour le
// lieu : rien, ou un lieu complet et valide sur un « Début de journée » ou une « Fin de journée ».
const a = (d, k) => Object.prototype.hasOwnProperty.call(d, k);
const taille = (t) => Array.from(t).length;   // size() des règles : en caractères
const texteOk = (t) => typeof t === "string" && taille(t) >= 3 && taille(t) <= 200;

function derogationOk(d) {
  return ["chantier", "cfa", "fournisseur", "autre"].includes(a(d, "motifDerogation") ? d.motifDerogation : "")
    && (d.motifDerogation === "autre" ? texteOk(a(d, "motifDerogationTexte") ? d.motifDerogationTexte : null) : !a(d, "motifDerogationTexte"));
}

export function lieuOk(d) {
  return !["lieu", "motifDerogation", "motifDerogationTexte"].some((k) => a(d, k))
    || (["debut", "fin"].includes(a(d, "nature") ? d.nature : "")
      && ["depot-kerlys", "depot-dillon3000", "derogation"].includes(a(d, "lieu") ? d.lieu : "")
      && (d.lieu === "derogation" ? derogationOk(d) : !["motifDerogation", "motifDerogationTexte"].some((k) => a(d, k))));
}
