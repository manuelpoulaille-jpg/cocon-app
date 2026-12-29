// Matériel (29/12/2026) : règles de calcul, sans Firestore ni écran.
// Demandes des techniciens, bons de commande, fiches de sortie et stock.
import { heureMq, jourMq } from "../pointage/tempsMq";

export const TECHNICIENS = ["Dimitri", "Georges"];
// Qui fait quoi, pour les boutons : le bureau prépare, la direction valide
export const BUREAU = "Emilie";
export const DIRECTION = "Manuel";
export const CONSOMMABLE = "Consommable";
export const EQUIPEMENT = "Équipement";
export const CATEGORIES = [CONSOMMABLE, EQUIPEMENT];
export const UNITES = ["unité", "paire", "litre", "kg", "tube", "rouleau", "boîte"];
const UNITES_DECIMALES = ["litre", "kg"];

// Limites communes aux écrans et aux règles Firestore (firestore-regles-materiel.rules)
export const NOM_MAX = 80;
export const TEXTE_MAX = 200;
export const LIGNES_MAX = 30;
export const QUANTITE_MAX = 10000;
export const PRIX_MAX = 100000;

// Liste de départ, reprise de l'ancien StockModule (jamais branché). Quantités à 0 : c'est
// l'inventaire qui les fixe.
export const LISTE_DEPART = [
  ...["Marteau", "Perforateur", "Pince multiple", "Tournevis plat", "Visseuse à choc", "Visseuse normale", "Batterie",
    "Chargeur", "Meuleuse", "Cisailleuse", "Rallonge", "Pompe", "Flexible", "Ciseaux", "Mètre", "Pulvérisateur"]
    .map((nom) => ({ nom, categorie: EQUIPEMENT, unite: "unité" })),
  { nom: "Insecticide", categorie: CONSOMMABLE, unite: "litre" },
  { nom: "Raticide (blocs appâts)", categorie: CONSOMMABLE, unite: "kg" },
  { nom: "Gel anti-cafards", categorie: CONSOMMABLE, unite: "tube" },
  { nom: "Appâts fourmis", categorie: CONSOMMABLE, unite: "unité" },
  { nom: "Produit anti-termites", categorie: CONSOMMABLE, unite: "litre" },
  { nom: "Produit désinfectant", categorie: CONSOMMABLE, unite: "litre" },
  { nom: "Répulsif chauves-souris", categorie: CONSOMMABLE, unite: "litre" },
  { nom: "Masques FFP2", categorie: CONSOMMABLE, unite: "unité" },
  { nom: "Gants", categorie: CONSOMMABLE, unite: "paire" },
  { nom: "Combinaisons jetables", categorie: CONSOMMABLE, unite: "unité" },
  { nom: "Sacs poubelle", categorie: CONSOMMABLE, unite: "rouleau" },
  { nom: "Ruban adhésif", categorie: CONSOMMABLE, unite: "rouleau" },
];

// Articles de la liste de départ qui n'existent pas encore
export const manquantsDepart = (articles) => {
  const connus = new Set(articles.map((a) => norm(a.nom)));
  return LISTE_DEPART.filter((a) => !connus.has(norm(a.nom)));
};

// ── Nombres ───────────────────────────────────────────────────────────────────
export const nombre = (x) => (typeof x === "number" && Number.isFinite(x) ? x : 0);
// 1,5 kg − 0,1 kg : on garde trois décimales, sans les restes de calcul
export const arrondi = (x) => Math.round(nombre(x) * 1000) / 1000;

function lireNombre(texte, decimales) {
  const t = String(texte ?? "").replace(/[\s\u00a0\u202f]/g, "").replace(",", ".");
  const motif = decimales ? new RegExp(`^\\d+(\\.\\d{1,${decimales}})?$`) : /^\d+$/;
  return motif.test(t) ? Number(t) : null;
}
// Quantité tapée au clavier : null si elle est invalide. Seuls les litres et les kilos se coupent.
export function lireQuantite(texte, unite, { zero = false } = {}) {
  const q = lireNombre(texte, UNITES_DECIMALES.includes(unite) ? 3 : 0);
  if (q === null || q > QUANTITE_MAX || (q === 0 && !zero)) return null;
  return q;
}
export function lirePrix(texte) {
  const p = lireNombre(texte, 2);
  return p === null || p > PRIX_MAX ? null : p;
}
const PLURIELS = { "boîte": "boîtes", paire: "paires", tube: "tubes", rouleau: "rouleaux", litre: "litres", kg: "kg" };
// « 2 abîmés », « 1 boîte abîmée » : accord avec la quantité et l'unité écrite devant
export const accord = (mot, q, unite) => `${mot}${["boîte", "paire"].includes(unite) ? "e" : ""}${Math.abs(q) >= 2 ? "s" : ""}`;
export const fmtNombre = (q) => String(arrondi(q)).replace(".", ",");
export function fmtQte(q, unite) {
  if (!unite || unite === "unité") return fmtNombre(q);
  return `${fmtNombre(q)} ${Math.abs(q) >= 2 ? PLURIELS[unite] || unite : unite}`;
}
export function fmtPrix(n) {
  const [e, d] = Math.abs(nombre(n)).toFixed(2).split(".");
  return `${n < 0 ? "-" : ""}${e.replace(/\B(?=(\d{3})+(?!\d))/g, " ")},${d} €`;
}
export const fmtJour = (j) => (/^\d{4}-\d{2}-\d{2}$/.test(j || "") ? `${j.slice(8)}/${j.slice(5, 7)}` : "");
export const fmtJourAnnee = (j) => (fmtJour(j) ? `${fmtJour(j)}/${j.slice(0, 4)}` : "");
export const fmtMoment = (ts) => (ts ? `${fmtJour(jourMq(ts))} à ${heureMq(ts).replace(":", "h")}` : "");

export const norm = (s) => (s || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").trim().toLowerCase();
export const prenomDe = (s) => (s || "").trim().split(/\s+/)[0] || "";
export const parNom = (a, b) => (a.nom || "").localeCompare(b.nom || "", "fr");

// ── Demandes ──────────────────────────────────────────────────────────────────
// envoyee → commande (ajoutée à un bon) ou prete (dans une fiche de sortie) → remise
// refusee : par la direction seule. annulee : par le technicien, tant que rien n'est commencé.
export const DEMANDE_OUVERTE = ["envoyee", "commande", "prete"];
export function etatDemande(d) {
  switch (d?.statut) {
    case "commande": return d.livraisonPrevue
      ? { label: "En commande", ton: "marron" }
      : { label: "Commande en préparation", ton: "marron" };
    case "prete": return { label: "Prêt au dépôt", ton: "vert" };
    case "remise": return { label: "Remise", ton: "plein" };
    case "refusee": return { label: "Refusée", ton: "rouge" };
    case "annulee": return { label: "Annulée", ton: "gris" };
    default: return { label: "Envoyée", ton: "gris" };
  }
}
const ligneCommande = (d, commandes) => (commandes.find((c) => c.id === d.commande)?.lignes || []).find((l) => (l.demandes || []).includes(d.id));
// Article du stock visé par une demande. Écrit à la main par le technicien : celui du bon où le bureau l'a rangé.
export const articleDemande = (d, commandes) => d.article || ligneCommande(d, commandes)?.article || "";
// Une demande en commande est à traiter quand la ligne de son bon est reçue (ou le bon terminé), ou quand
// une livraison partielle suffit et que le stock libre la couvre. dispo : article → stock libre.
export function demandeArrivee(d, commandes, dispo = () => Infinity) {
  if (d.statut !== "commande") return false;
  const c = commandes.find((x) => x.id === d.commande);
  const l = ligneCommande(d, commandes);
  if (!c || !l || c.statut === "recue") return true;   // sans bon, elle ne serait plus jamais traitée
  if (c.statut !== "commandee") return false;
  return resteARecevoir(c, l) <= 0 || (recuDe(c, l) >= d.quantite && dispo(l.article) >= d.quantite);
}

// ── Bons de commande ──────────────────────────────────────────────────────────
// brouillon → a-valider → validee → commandee → recue ; annulee à la place, avant la livraison
export const ETATS_COMMANDE = {
  brouillon: { label: "Brouillon", ton: "gris" },
  "a-valider": { label: "À valider", ton: "marron" },
  validee: { label: "Validé, à commander", ton: "vert" },
  commandee: { label: "Commandé", ton: "marron" },
  recue: { label: "Reçu", ton: "plein" },
  annulee: { label: "Annulé", ton: "gris" },
};
const centimes = (n) => Math.round(nombre(n) * 100 + 1e-6);
export const totalLigne = (l) => centimes(nombre(l.quantite) * nombre(l.prixHT)) / 100;
export const totalCommande = (c) =>
  ((c?.lignes || []).reduce((s, l) => s + centimes(totalLigne(l)), 0) + centimes(c?.port)) / 100;
export const recuDe = (c, l) => nombre(c?.recu?.[l.id]);
export const resteARecevoir = (c, l) => Math.max(0, arrondi(nombre(l.quantite) - recuDe(c, l)));
export const toutRecu = (c) => (c?.lignes || []).every((l) => resteARecevoir(c, l) <= 0);

export function numeroSuivant(commandes, annee) {
  const prefixe = `BC-${annee}-`;
  const n = commandes.reduce((m, c) => (String(c.id).startsWith(prefixe) ? Math.max(m, Number(c.id.slice(prefixe.length)) || 0) : m), 0);
  return numero(annee, n + 1);
}
export const numero = (annee, n) => `BC-${annee}-${String(n).padStart(3, "0")}`;
export const rangDe = (id) => Number(String(id).split("-")[2]) || 0;

// Identifiant de ligne : court, unique dans la liste, utilisable comme nom de champ Firestore
export function idLigne(lignes) {
  const n = (lignes || []).reduce((m, l) => Math.max(m, Number(String(l.id).slice(1)) || 0), 0);
  return `l${n + 1}`;
}
// Dernière ligne connue d'un article (prix et référence repris), chez ce fournisseur d'abord
export function derniereLigne(commandes, article, fournisseur) {
  const lignes = commandes
    .filter((c) => c.statut !== "annulee")
    .flatMap((c) => (c.lignes || []).filter((l) => l.article === article && typeof l.prixHT === "number")
      .map((l) => ({ prixHT: l.prixHT, reference: l.reference || "", id: c.id, meme: norm(c.fournisseur) === norm(fournisseur) })))
    .sort((a, b) => Number(b.meme) - Number(a.meme) || b.id.localeCompare(a.id));
  return lignes[0] || null;
}
// Le clavier de Chrome accepte « 05/02/27 » et en fait l'an 27
export const erreurDate = (jour) => (jour && !/^20\d{2}-/.test(jour) ? "Date de livraison à corriger : écris l'année en entier, par exemple 2027." : "");
// Ce qui empêche d'enregistrer (envoi = false) ou d'envoyer à la validation (envoi = true)
export function erreurCommande(c, envoi) {
  if (erreurDate(c.livraisonPrevue)) return erreurDate(c.livraisonPrevue);
  if (!(c.fournisseur || "").trim()) return "Écris le nom du fournisseur.";
  const lignes = c.lignes || [];
  if (envoi && !lignes.length) return "Ajoute au moins un article.";
  if (lignes.length > LIGNES_MAX) return `${LIGNES_MAX} articles au plus par bon.`;
  if (typeof (c.port ?? 0) !== "number") return "Frais de port à corriger.";
  for (const l of lignes) {
    if (!l) return "Une ligne est illisible : renvoie le bon.";
    if (typeof l.quantite !== "number" || !(l.quantite > 0)) return `${l.nom} : quantité à corriger.`;
    if (l.prixHT !== null && (typeof l.prixHT !== "number" || !(l.prixHT >= 0))) return `${l.nom} : prix à corriger.`;
    if (envoi && l.prixHT === null) return `${l.nom} : il manque le prix HT.`;
  }
  return "";
}

// ── Fiches de sortie ──────────────────────────────────────────────────────────
// preparee → remise (confirmée par le technicien) → rendue (tout est noté) ; annulee avant la remise
// lignes : [{ id, article, nom, unite, categorie, quantite, demande }]
// remis : { l1: quantité reçue }, une ligne à la fois, le stock baisse en même temps
// retours : { l1: { rendu, abime, perdu, n } }, n = nombre de retours notés
export const remisDe = (s, l) => nombre(s?.remis?.[l.id]);
export const manqueDe = (s, l) => Math.max(0, arrondi(nombre(l.quantite) - remisDe(s, l)));
export const retourDe = (s, l) => ({ rendu: 0, abime: 0, perdu: 0, n: 0, ...(s?.retours?.[l.id] || {}) });
export const resteDehors = (s, l) => {
  const r = retourDe(s, l);
  return Math.max(0, arrondi(remisDe(s, l) - r.rendu - r.abime - r.perdu));
};
// Consommable : un seul retour, le reste est consommé. Équipement : ouvert tant qu'il en manque.
// Une ligne que le technicien n'a pas reçue n'attend aucun retour.
export const ligneSoldee = (s, l) => remisDe(s, l) <= 0
  || (l.categorie === EQUIPEMENT ? resteDehors(s, l) <= 0 : retourDe(s, l).n > 0);
export const consommeDe = (s, l) => (l.categorie === EQUIPEMENT || retourDe(s, l).n === 0 ? null : resteDehors(s, l));
export const sortieSoldee = (s) => (s?.lignes || []).every((l) => ligneSoldee(s, l));
export const estEntamee = (s) => Object.keys(s?.remis || {}).length > 0;

// Fiches des jours passés dont un retour n'est pas noté
export const retoursEnRetard = (sorties, aujourdhui) =>
  sorties.filter((s) => s.statut === "remise" && s.jour < aujourdhui && !sortieSoldee(s));
export const equipementsDehors = (sorties, aujourdhui) =>
  retoursEnRetard(sorties, aujourdhui).flatMap((s) => s.lignes
    .filter((l) => l.categorie === EQUIPEMENT && !ligneSoldee(s, l))
    .map((l) => ({ sortie: s, ligne: l, reste: resteDehors(s, l) })));

// ── Stock ─────────────────────────────────────────────────────────────────────
const cumul = (map, k, q) => map.set(k, arrondi((map.get(k) || 0) + q));
// Article → quantité déjà réservée dans les fiches préparées, pas encore remises
export function quantitesPreparees(sorties) {
  const m = new Map();
  sorties.filter((s) => s.statut === "preparee")
    .forEach((s) => s.lignes.forEach((l) => { if (!remisDe(s, l)) cumul(m, l.article, l.quantite); }));
  return m;
}
export const disponible = (a, preparees) => arrondi(nombre(a?.enStock) - (preparees.get(a?.id) || 0));
// Article → { attente } (bons pas encore validés) et { commande } (validés ou commandés, reste à recevoir)
export function quantitesCommandees(commandes) {
  const attente = new Map();
  const commande = new Map();
  commandes.forEach((c) => (c.lignes || []).forEach((l) => {
    if (["brouillon", "a-valider"].includes(c.statut)) cumul(attente, l.article, l.quantite);
    if (["validee", "commandee"].includes(c.statut)) cumul(commande, l.article, resteARecevoir(c, l));
  }));
  return { attente, commande };
}
export const sousSeuil = (a) => a.actif !== false && nombre(a.seuil) > 0 && nombre(a.enStock) < a.seuil;
export function etatStock(a, { attente, commande }) {
  if (nombre(a.enStock) < 0) return { label: "Stock à vérifier", ton: "rouge" };
  if (!sousSeuil(a)) return nombre(a.seuil) > 0 ? { label: "OK", ton: "vert" } : null;
  if ((commande.get(a.id) || 0) > 0) return { label: "En commande", ton: "marron" };
  if ((attente.get(a.id) || 0) > 0) return { label: "Commande en préparation", ton: "marron" };
  return { label: "À commander", ton: "rouge" };
}
export const aCommander = (articles, quantites) =>
  articles.filter((a) => etatStock(a, quantites)?.label === "À commander");

export const TYPES_MOUVEMENT = {
  entree: { label: "Entrée", ton: "vert" },
  sortie: { label: "Sortie", ton: "marron" },
  retour: { label: "Retour", ton: "vert" },
  correction: { label: "Correction", ton: "gris" },
};
// « 2 kg », « 1 abîmé », « 1 boîte en moins »
export function libelleMouvement(m) {
  const morceaux = [];
  const signe = (q) => (m.type === "correction" ? (q > 0 ? " en plus" : " en moins") : "");
  if (m.type === "retour" && !m.delta && !m.deltaAbime && !m.perdu) return "rien de rendu, tout est consommé";
  if (m.delta) morceaux.push(fmtQte(Math.abs(m.delta), m.unite) + signe(m.delta));
  if (m.deltaAbime) morceaux.push(`${fmtQte(Math.abs(m.deltaAbime), m.unite)} ${accord("abîmé", m.deltaAbime, m.unite)}${signe(m.deltaAbime)}`);
  if (m.perdu) morceaux.push(`${fmtQte(m.perdu, m.unite)} ${accord("perdu", m.perdu, m.unite)}`);
  return morceaux.join(", ");
}

// ── Chantiers du jour (bons d'intervention), sans nom de client ───────────────
export const villeDe = (b) => {
  const m = (b?.adresseIntervention || b?.clientAdresse || "").match(/972\d{2}\s+([^,\n]+)/i);
  return m ? m[1].trim() : "";
};
const typeDe = (b) => b.type || (b.types || []).join(", ");
const heureDe = (b) => (b.heurePrevue || "").replace(/^0/, "").replace(":", "h");
// « Toiture, Le Robert, 8h00 » (choix du technicien) et « 8h00 Le Robert, toiture » (fiche du jour)
export const libelleChantier = (b) => [typeDe(b), villeDe(b), heureDe(b)].filter(Boolean).join(", ").slice(0, TEXTE_MAX);
export const chantierDuJour = (b) => [heureDe(b), [villeDe(b), typeDe(b).toLowerCase()].filter(Boolean).join(", ")].filter(Boolean).join(" ");
export const chantiersDe = (bons, technicien, jour) => bons
  .filter((b) => b.datePrevue <= jour && (b.dateFinPrevue || b.datePrevue) >= jour
    && [norm(technicien), "equipe"].includes(norm(b.techNom)))
  .sort((a, b) => (a.heurePrevue || "").localeCompare(b.heurePrevue || ""));
