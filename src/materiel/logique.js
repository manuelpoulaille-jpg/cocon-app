// Matériel (29/12/2026) : règles de calcul, sans Firestore ni écran.
// Bons de commande internes (le technicien commande au bureau et signe), achats, fiches de sortie et stock.
import { heureMq, jourMq } from "../pointage/tempsMq";

export const TECHNICIENS = ["Dimitri", "Georges"];
// Qui fait quoi, pour les boutons : le bureau prépare, la direction décide des achats
export const BUREAU = "Emilie";
export const DIRECTION = "Manuel";
export const CONSOMMABLE = "Consommable";
export const EQUIPEMENT = "Équipement";
export const CATEGORIES = [CONSOMMABLE, EQUIPEMENT];
export const UNITES = ["unité", "paire", "litre", "kg", "tube", "rouleau", "boîte"];
const UNITES_DECIMALES = ["litre", "kg"];

// Limites communes aux écrans et aux règles Firestore (firestore-regles-bon-interne.rules)
export const NOM_MAX = 80;
export const TEXTE_MAX = 200;
export const LIGNES_MAX = 30;
export const QUANTITE_MAX = 10000;
export const BON_LIGNES_MAX = 8;          // articles par bon : tout s'écrit en une seule fois
export const SIGNATURE_MAX = 40000;       // caractères de l'image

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
const PLURIELS = { "boîte": "boîtes", paire: "paires", tube: "tubes", rouleau: "rouleaux", litre: "litres", kg: "kg" };
// « 2 abîmés », « 1 boîte abîmée » : accord avec la quantité et l'unité écrite devant
export const accord = (mot, q, unite) => `${mot}${["boîte", "paire"].includes(unite) ? "e" : ""}${Math.abs(q) >= 2 ? "s" : ""}`;
export const fmtNombre = (q) => String(arrondi(q)).replace(".", ",");
export function fmtQte(q, unite) {
  if (!unite || unite === "unité") return fmtNombre(q);
  return `${fmtNombre(q)} ${Math.abs(q) >= 2 ? PLURIELS[unite] || unite : unite}`;
}
export const fmtJour = (j) => (/^\d{4}-\d{2}-\d{2}$/.test(j || "") ? `${j.slice(8)}/${j.slice(5, 7)}` : "");
export const fmtJourAnnee = (j) => (fmtJour(j) ? `${fmtJour(j)}/${j.slice(0, 4)}` : "");
export const fmtMoment = (ts) => (ts ? `${fmtJour(jourMq(ts))} à ${heureMq(ts).replace(":", "h")}` : "");

export const norm = (s) => (s || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").trim().toLowerCase();
export const prenomDe = (s) => (s || "").trim().split(/\s+/)[0] || "";
export const parNom = (a, b) => (a.nom || "").localeCompare(b.nom || "", "fr");

// ── Articles demandés ─────────────────────────────────────────────────────────
// Un document par article d'un bon : envoyee → prete (dans une fiche de sortie) → remise.
// Pas en stock : envoyee → achat → envoyee (arrivé, l'identifiant de l'achat reste) → prete.
// refusee : par la direction seule. annulee : par le technicien, tant que rien n'est commencé.
// Reçu : { q, unite, manque }. Un article écrit à la main (« 2 ») peut sortir du stock en litres ou en
// boîtes : les deux quantités ne se comparent alors pas, et rien n'est annoncé comme manquant.
export function recuDe(d) {
  const [q, unite] = [nombre(d.quantiteRemise), d.uniteRemise || d.unite];
  return { q, unite, manque: unite === d.unite ? Math.max(0, arrondi(d.quantite - q)) : 0 };
}
export const DEMANDE_OUVERTE = ["envoyee", "achat", "prete"];
export function etatDemande(d) {
  switch (d?.statut) {
    case "achat": return { label: "À acheter", ton: "marron" };
    case "prete": return { label: "Prêt au dépôt", ton: "vert" };
    case "remise": return { label: "Reçu", ton: "plein" };
    case "refusee": return { label: "Refusé", ton: "rouge" };
    case "annulee": return { label: "Annulé", ton: "gris" };
    default: return d?.achat ? { label: "Arrivé au dépôt", ton: "vert" } : { label: "Envoyé", ton: "gris" };
  }
}

// ── Bons de commande internes ─────────────────────────────────────────────────
export const numero = (annee, n) => `BC-${annee}-${String(n).padStart(3, "0")}`;
// Bons du plus ancien au plus récent, avec leurs articles dans l'ordre du bon
export function parBon(demandes) {
  const m = new Map();
  demandes.forEach((d) => { const k = d.bon || d.id; if (!m.has(k)) m.set(k, []); m.get(k).push(d); });
  return [...m].map(([id, l]) => {
    const lignes = l.slice().sort((x, y) => nombre(x.rang) - nombre(y.rang));
    const { technicien, jour, chantier = "", remarque = "", creeLe } = lignes[0];
    return { id, technicien, jour, chantier, remarque, creeLe, demandes: lignes };
  });
}
// Le technicien peut encore annuler son bon : personne n'y a touché
export const bonIntact = (demandes) => demandes.length > 0 && demandes.every((d) => d.statut === "envoyee" && !d.achat);
export function etatBon(demandes) {
  const vivantes = demandes.filter((d) => !["refusee", "annulee"].includes(d.statut));
  const tous = (...statuts) => vivantes.every((d) => statuts.includes(d.statut));
  const un = (...statuts) => vivantes.some((d) => statuts.includes(d.statut));
  if (!vivantes.length) return etatDemande({ statut: demandes.some((d) => d.statut === "refusee") ? "refusee" : "annulee" });
  if (tous("remise")) return { label: "Reçu", ton: "plein" };
  if (tous("remise", "prete")) return { label: "Prêt au dépôt", ton: "vert" };
  if (un("prete")) return { label: "En partie prêt", ton: "marron" };
  if (un("remise")) return { label: "Reçu en partie", ton: "marron" };
  if (un("achat")) return { label: "À acheter", ton: "marron" };
  return etatDemande(vivantes.every((d) => d.achat) ? vivantes[0] : { statut: "envoyee" });
}

// ── Achats ────────────────────────────────────────────────────────────────────
// a-decider → accepte → recu ; refuse par la direction ; annule quand il n'a plus lieu d'être.
// L'achat lui-même se fait en dehors de l'application : ni fournisseur ni prix ici.
export const ACHAT_OUVERT = ["a-decider", "accepte"];
export const ETATS_ACHAT = {
  "a-decider": { label: `${DIRECTION} doit décider`, ton: "marron" },
  accepte: { label: "Accepté", ton: "vert" },
  recu: { label: "Arrivé", ton: "plein" },
  refuse: { label: "Refusé", ton: "rouge" },
  annule: { label: "Retiré", ton: "gris" },
};
export const resteAchat = (a) => Math.max(0, arrondi(nombre(a.quantite) - nombre(a.recu)));

// ── Fiches de sortie ──────────────────────────────────────────────────────────
// preparee → remise (confirmée par le technicien) → rendue (tout est noté) ; annulee avant la remise
// lignes : [{ id, article, nom, unite, categorie, quantite, demande, bon }]
// remis : { l1: quantité reçue }, une ligne à la fois, le stock baisse en même temps
// retours : { l1: { rendu, abime, perdu, n } }, n = nombre de retours notés
// Identifiant de ligne : court, unique dans la liste, utilisable comme nom de champ Firestore
export function idLigne(lignes) {
  const n = (lignes || []).reduce((m, l) => Math.max(m, Number(String(l.id).slice(1)) || 0), 0);
  return `l${n + 1}`;
}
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
// Article → quantité. attente et accepte : achats pour remplir le stock, à décider ou acceptés. Ceux qui sont
// faits pour un technicien repartent avec lui et ne remontent pas le stock : ils ne comptent que dans
// arrivage, tout ce qui est accepté et pas encore là.
export function quantitesAchats(achats) {
  const [attente, accepte, arrivage] = [new Map(), new Map(), new Map()];
  achats.forEach((x) => {
    if (x.statut === "a-decider" && !x.demande) cumul(attente, x.article, x.quantite);
    if (x.statut === "accepte" && !x.demande) cumul(accepte, x.article, resteAchat(x));
    if (x.statut === "accepte") cumul(arrivage, x.article, resteAchat(x));
  });
  return { attente, accepte, arrivage };
}
export const sousSeuil = (a) => a.actif !== false && nombre(a.seuil) > 0 && nombre(a.enStock) < a.seuil;
export function etatStock(a, { attente, accepte }) {
  if (nombre(a.enStock) < 0) return { label: "Stock à vérifier", ton: "rouge" };
  if (!sousSeuil(a)) return nombre(a.seuil) > 0 ? { label: "OK", ton: "vert" } : null;
  if ((accepte.get(a.id) || 0) > 0) return { label: "Achat accepté", ton: "marron" };
  if ((attente.get(a.id) || 0) > 0) return { label: "Achat à décider", ton: "marron" };
  return { label: "À acheter", ton: "rouge" };
}
export const aAcheter = (articles, { attente, accepte }) =>
  articles.filter((a) => sousSeuil(a) && !attente.get(a.id) && !accepte.get(a.id));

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
