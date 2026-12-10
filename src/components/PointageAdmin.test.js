import React from "react";
import { createRoot } from "react-dom/client";
import PointageAdmin from "./PointageAdmin";
import { instantMq } from "../pointage/tempsMq";
import { lieuOk } from "../pointage/reglesLieu.testutil";

const act = React.act || require("react-dom/test-utils").act;

// Firestore simulé : mockBase est la base, chaque écriture y est ajoutée et notée dans mockEcrits
// (setDoc : { chemin, data } ; batch : { batch: [{ chemin, data } ou { chemin, supprime: true }…] }).
// Rangement par chemin : pointages/<sid>/journal/<id>, pointages/<sid>/absences/<id>, indispos/<id>.
// refuserAbsences : la lecture des absences est refusée (règles pas encore publiées) ; refuserBons :
// la lecture des bons échoue ; retenir : le prochain batch attend mockBase.liberer() (réseau lent).
const mockBase = {
  users: [], journaux: {}, absences: {}, bons: [], indispos: [], refuserAbsences: false, refuserBons: false, retenir: false, liberer: null,
};
const mockEcrits = [];
let mockN = 0;
jest.mock("../firebase", () => ({ db: {} }));
jest.mock("firebase/firestore", () => {
  const instantane = (docs) => ({ docs: docs.map((d) => ({ id: d.id, data: () => d.data })) });
  const enBase = ({ chemin, data, supprime }) => {
    const p = chemin.split("/");
    if (p[0] === "indispos") {
      mockBase.indispos = mockBase.indispos.filter((d) => d.id !== p[1]);
      if (!supprime) mockBase.indispos.push({ id: p[1], data });
      return;
    }
    const [, sid, sous, id] = p;
    const rangement = sous === "absences" ? mockBase.absences : mockBase.journaux;
    (rangement[sid] = rangement[sid] || []).push({ id, data });
  };
  // Contraintes where (>= et <=), orderBy (jour) et limit d'une requête
  const filtrer = (docs, contraintes = []) => {
    let l = docs.slice();
    contraintes.forEach((c) => {
      if (c.where) l = l.filter((d) => (c.where[1] === ">=" ? d.data[c.where[0]] >= c.where[2] : d.data[c.where[0]] <= c.where[2]));
    });
    if (contraintes.some((c) => c.orderBy)) l.sort((a, b) => a.data.jour.localeCompare(b.data.jour));
    const n = contraintes.find((c) => c.limit);
    return n ? l.slice(0, n.limit) : l;
  };
  return {
    collection: (_db, ...p) => ({ chemin: p.join("/") }),
    doc: (base, ...p) => (p.length
      ? { id: p[p.length - 1], chemin: [base.chemin, ...p].filter(Boolean).join("/") }
      : { id: `auto${++mockN}`, chemin: `${base.chemin}/auto${mockN}` }),
    query: (c, ...contraintes) => ({ chemin: c.chemin, contraintes }),
    where: (champ, op, valeur) => ({ where: [champ, op, valeur] }),
    orderBy: (champ) => ({ orderBy: champ }),
    limit: (n) => ({ limit: n }),
    getDocs: (q) => {
      if (q.chemin === "bons" && mockBase.refuserBons) return Promise.reject(Object.assign(new Error("réseau"), { code: "unavailable" }));
      return Promise.resolve(instantane(filtrer({ users: mockBase.users, indispos: mockBase.indispos, bons: mockBase.bons }[q.chemin] || [], q.contraintes)));
    },
    getDocsFromServer: (q) => {
      const [, sid, sous] = q.chemin.split("/");
      if (sous === "absences") {
        if (mockBase.refuserAbsences) return Promise.reject(Object.assign(new Error("refusé"), { code: "permission-denied" }));
        return Promise.resolve(instantane((mockBase.absences[sid] || []).slice()));
      }
      return Promise.resolve(instantane(filtrer(mockBase.journaux[sid] || [], q.contraintes)));
    },
    getDocFromServer: () => Promise.resolve({ exists: () => false, metadata: { hasPendingWrites: false } }),
    setDoc: (ref, data) => { const e = { chemin: ref.chemin, data }; mockEcrits.push(e); enBase(e); return Promise.resolve(); },
    writeBatch: () => {
      const ops = [];
      return {
        set: (ref, data) => { ops.push({ chemin: ref.chemin, data }); },
        delete: (ref) => { ops.push({ chemin: ref.chemin, supprime: true }); },
        commit: () => {
          const ecrire = () => { mockEcrits.push({ batch: ops }); ops.forEach(enBase); };
          if (!mockBase.retenir) { ecrire(); return Promise.resolve(); }
          return new Promise((ok) => { mockBase.liberer = () => { ecrire(); ok(); }; });
        },
      };
    },
    serverTimestamp: () => "serveur",
    Timestamp: { fromMillis: (ms) => ({ ms, toMillis: () => ms }) },
  };
});

const J = "2026-12-14";   // lundi
const A = (hhmm, jour = J) => instantMq(jour, hhmm);
const ts = (ms) => ({ toMillis: () => ms });
let racine;
let conteneur;
let numero = 0;   // un admin neuf par test : le cache du module repart de zéro
let admin;

const vider = async () => { for (let i = 0; i < 25; i++) await act(async () => { await Promise.resolve(); }); };
// Texte affiché, sans la feuille de style de l'écran
const texte = () => {
  const c = conteneur.cloneNode(true);
  c.querySelectorAll("style").forEach((x) => x.remove());
  return c.textContent.replace(/ /g, " ");
};
const boutons = () => Array.from(document.body.querySelectorAll("button"));
const cliquerEl = async (el) => { await act(async () => { el.dispatchEvent(new MouseEvent("click", { bubbles: true })); }); await vider(); };
const cliquer = async (t) => {
  const b = boutons().find((x) => x.textContent.trim() === t);
  if (!b) throw new Error(`Bouton introuvable : ${t}`);
  await cliquerEl(b);
};
// Saisie dans un champ contrôlé par React (input ou select)
const saisir = async (selecteur, valeur) => {
  const el = document.body.querySelector(selecteur);
  const setter = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(el), "value").set;
  await act(async () => {
    setter.call(el, valeur);
    el.dispatchEvent(new Event("input", { bubbles: true }));
    el.dispatchEvent(new Event("change", { bubbles: true }));
  });
  await vider();
};
const ligneDe = (prenom) => Array.from(document.body.querySelectorAll(".pa-auj.pa-clic")).find((r) => r.textContent.startsWith(prenom));

beforeAll(() => { global.IS_REACT_ACT_ENVIRONMENT = true; });
beforeEach(async () => {
  jest.useFakeTimers("modern");
  jest.setSystemTime(A("9:30"));
  mockEcrits.length = 0;
  mockBase.users = [
    null,   // l'admin, posé par monter()
    { id: "u1", data: { role: "technicien", prenom: "Paul", salarie: "s01", heuresHebdo: 35 } },
    { id: "u2", data: { role: "bureau", prenom: "Rémi", salarie: "s02" } },
    { id: "u3", data: { role: "technicien", prenom: "Zoé", salarie: "s 03" } },
  ];
  mockBase.journaux = {
    s01: [{ id: "p1", data: { type: "entree", nature: "debut", heure: ts(A("7:00")), heureTel: ts(A("7:00") - 5000), jour: J,
      source: "app", par: "u1", lieu: "derogation", motifDerogation: "chantier" } }],
  };
  mockBase.bons = [];
  mockBase.indispos = [];
  mockBase.absences = {};
  mockBase.refuserAbsences = false;
  mockBase.refuserBons = false;
  mockBase.retenir = false;
  mockBase.liberer = null;
  await monter();
});
// (Re)monte l'écran admin, après avoir préparé mockBase : un admin neuf, donc un cache neuf
const monter = async () => {
  if (racine) { act(() => racine.unmount()); conteneur.remove(); }
  admin = `adm${++numero}`;
  mockBase.users[0] = { id: admin, data: { role: "admin", prenom: "Direction" } };
  conteneur = document.createElement("div");
  document.body.appendChild(conteneur);
  racine = createRoot(conteneur);
  await act(async () => { racine.render(<PointageAdmin user={{ uid: admin }} />); });
  await vider();
};
afterEach(() => {
  // Tout pointage écrit passe lieuOk() des règles (lieu sur un début ou une fin seulement)
  mockEcrits.flatMap((e) => e.batch || [e]).filter((e) => e.chemin.includes("/journal/") && e.data)
    .forEach((e) => expect(lieuOk(e.data)).toBe(true));
  act(() => racine.unmount());
  conteneur.remove();
  racine = null;
  jest.useRealTimers();
});

test("Aujourd'hui : une ligne par salarié, état, lieu, heures, à vérifier", () => {
  const g = ligneDe("Paul").textContent;
  expect(g).toContain("En poste depuis 7:00");
  expect(g).toContain("Dérogation : Départ direct chantier");
  expect(g).toContain("2 h 30");
  expect(g).toContain("À vérifier (1)");
  expect(ligneDe("Rémi").textContent).toContain("Pas encore commencé");
  expect(texte()).toContain("Fiche salarié incomplète : identifiant salarie invalide.");
  expect(texte()).not.toContain("Direction");
});

test("Décompte : total du mois, à vérifier, grille de la semaine", () => {
  expect(texte()).toContain("Total du mois : 2 h 30 · 1 jour travaillé · Contrat : 35 h par semaine");
  expect(texte()).toContain("À vérifier (1)lun. 14/12Dérogation : Départ direct chantier");
  expect(texte()).toContain("Semaine du lun. 14/12 au dim. 20/12");
  expect(texte()).toContain("Au-delà de 35 h : 0 min (indicatif)");
  expect(texte()).toContain("7:00–en cours");
});

test("détail du jour, puis annulation avec motif : document d'annulation, original barré", async () => {
  await cliquerEl(ligneDe("Paul"));
  expect(texte()).toContain("Détail du lundi 14/12 · Paul");
  expect(texte()).toContain("Début de journée · 7:00");
  expect(texte()).toContain("Heure serveur : 7:00:00 · Téléphone : 6:59:55");
  expect(texte()).toContain("Source : Pointage direct · Auteur : Paul");
  expect(texte()).toContain("Lieu : Dérogation : Départ direct chantier");

  await cliquer("Annuler");
  await saisir("#pa-motif-annul", "abcd");
  await cliquer("Confirmer l'annulation");
  expect(texte()).toContain("Motif obligatoire : 5 à 300 caractères.");
  expect(mockEcrits).toHaveLength(0);

  await saisir("#pa-motif-annul", " pointé par erreur, AB ");
  await cliquer("Confirmer l'annulation");
  expect(mockEcrits).toEqual([{
    chemin: "pointages/s01/journal/annul-p1",
    data: { type: "annulation", annule: "p1", jour: J, source: "admin", motif: "pointé par erreur, AB", par: admin, creeLe: "serveur" },
  }]);
  expect(texte()).toContain("Annulation enregistrée : Début de journée 7:00. Le pointage reste visible, barré.");
  expect(texte()).toContain("Annulé par admin");
  expect(texte()).toContain("« pointé par erreur, AB »");
  expect(ligneDe("Paul").textContent).toContain("Pas encore commencé");

  // Le début annulé ne compte plus : un autre début peut être ajouté ce jour-là
  await cliquer("+ Ajouter un pointage");
  await saisir("#pa-nature", "debut");
  await saisir("#pa-heure", "07:05");
  await saisir("#pa-lieu", "depot-dillon3000");
  await cliquer("Ajouter");
  expect(mockEcrits).toHaveLength(2);
  expect(mockEcrits[1].data).toMatchObject({ type: "entree", nature: "debut", lieu: "depot-dillon3000", heure: { ms: A("7:05") } });
  expect(ligneDe("Paul").textContent).toContain("En poste depuis 7:05");
});

test("corriger une heure : annulation et ajout avec remplace dans un seul batch", async () => {
  await cliquerEl(ligneDe("Paul"));
  await cliquer("Corriger l'heure");
  expect(document.body.querySelector("#pa-nature").value).toBe("debut");
  expect(document.body.querySelector("#pa-heure").value).toBe("07:00");
  expect(document.body.querySelector("#pa-lieu").value).toBe("derogation");
  await saisir("#pa-heure", "06:30");
  await saisir("#pa-motif", "arrivé à 6:30, AB");
  await cliquer("Enregistrer la correction");
  expect(mockEcrits).toHaveLength(1);
  const [annul, ajout] = mockEcrits[0].batch;
  expect(annul).toEqual({
    chemin: "pointages/s01/journal/annul-p1",
    data: { type: "annulation", annule: "p1", jour: J, source: "admin", motif: "arrivé à 6:30, AB", par: admin, creeLe: "serveur" },
  });
  expect(ajout.chemin).toMatch(/^pointages\/s01\/journal\/auto\d+$/);
  expect(Object.keys(ajout.data).sort()).toEqual(["creeLe", "heure", "jour", "lieu", "motif", "motifDerogation", "nature", "par", "remplace", "source", "type"]);
  expect(ajout.data).toMatchObject({
    type: "entree", nature: "debut", jour: J, source: "admin", motif: "arrivé à 6:30, AB", lieu: "derogation",
    motifDerogation: "chantier", par: admin, creeLe: "serveur", remplace: "p1", heure: { ms: A("6:30") },
  });
  expect(texte()).toContain("Correction enregistrée : Début de journée 7:00 → Début de journée 6:30.");
  expect(texte()).toContain("Remplace : Début de journée 7:00");
  expect(ligneDe("Paul").textContent).toContain("En poste depuis 6:30");
});

const options = (sel) => Array.from(document.body.querySelectorAll(`${sel} option`)).map((o) => o.textContent);
const ligneGrille = (debut) => Array.from(document.body.querySelectorAll(".pa-jour.pa-clic")).find((r) => r.textContent.startsWith(debut));

test("ajouter une fin de journée : lieu obligatoire (libellés de fin), document admin, lieu de fin affiché ; une 2e fin refusée", async () => {
  await cliquerEl(ligneDe("Paul"));
  await cliquer("+ Ajouter un pointage");
  await saisir("#pa-nature", "fin");
  expect(texte()).toContain("Lieu (obligatoire)");
  expect(options("#pa-lieu")).toEqual(["— Choisir le lieu —", "Dépôt Kerlys", "Dépôt Dillon 3000", "Dérogation"]);
  await saisir("#pa-heure", "10:00");
  await saisir("#pa-motif", "oubli signalé, AB");
  await cliquer("Ajouter");
  expect(texte()).toContain("Cette heure n'est pas encore passée.");
  await saisir("#pa-heure", "09:00");
  await cliquer("Ajouter");
  expect(texte()).toContain("Choisis le lieu.");
  expect(mockEcrits).toHaveLength(0);
  await saisir("#pa-lieu", "derogation");
  expect(options("#pa-motif-derog")).toEqual(["— Choisir —", "Fin sur un chantier", "CFA", "Fournisseur", "Autre"]);
  await cliquer("Ajouter");
  expect(texte()).toContain("Choisis le motif de la dérogation.");
  await saisir("#pa-motif-derog", "chantier");
  await cliquer("Ajouter");
  expect(mockEcrits).toHaveLength(1);
  expect(mockEcrits[0].data).toEqual({
    type: "sortie", nature: "fin", jour: J, source: "admin", motif: "oubli signalé, AB", lieu: "derogation", motifDerogation: "chantier",
    heure: expect.objectContaining({ ms: A("9:00") }), par: admin, creeLe: "serveur",
  });
  expect(texte()).toContain("Ajout enregistré : Fin de journée 9:00.");
  expect(texte()).toContain("Fin de journée · 9:00 ajouté par l'admin");
  expect(texte()).toContain("Lieu : Dérogation : Fin sur un chantier");
  expect(texte()).toContain("Lieu de fin : Dérogation : Fin sur un chantier");
  expect(ligneDe("Paul").textContent).toContain("Journée terminée à 9:00");
  expect(ligneGrille("lun. 14/12").textContent).toContain("Dérogation : Départ direct chantierFin : Dérogation : Fin sur un chantier");

  // Une 2e fin le même jour : refusée, « Corriger » à la place
  await cliquer("+ Ajouter un pointage");
  await saisir("#pa-nature", "fin");
  await saisir("#pa-heure", "09:15");
  await saisir("#pa-lieu", "depot-kerlys");
  await cliquer("Ajouter");
  expect(texte()).toContain("Il y a déjà une fin de journée le lundi 14/12 : utilise « Corriger ».");
  expect(mockEcrits).toHaveLength(1);
});

test("un seul début, une seule fin : vérifié sur le journal relu avant d'écrire (écran qui date, jour hors de la période lue)", async () => {
  // Paul pointe sa fin sur son téléphone après l'ouverture de l'écran : l'écran ne la montre pas encore
  mockBase.journaux.s01.push({ id: "f9", data: { type: "sortie", nature: "fin", heure: ts(A("9:00")), heureTel: ts(A("9:00")), jour: J,
    source: "app", par: "u1", lieu: "depot-kerlys" } });
  await cliquerEl(ligneDe("Paul"));
  expect(texte()).not.toContain("Fin de journée · 9:00");
  await cliquer("+ Ajouter un pointage");
  await saisir("#pa-nature", "fin");
  await saisir("#pa-heure", "09:10");
  await saisir("#pa-lieu", "depot-dillon3000");
  await cliquer("Ajouter");
  expect(texte()).toContain("Il y a déjà une fin de journée le lundi 14/12 : utilise « Corriger ».");
  expect(mockEcrits).toHaveLength(0);
  // L'écran est mis à jour avec la fin relue
  expect(texte()).toContain("Fin de journée · 9:00");

  // Un jour d'août, hors de la période lue, qui a déjà son début : refusé aussi
  mockBase.journaux.s01.push({ id: "d-aout", data: { type: "entree", nature: "debut", heure: ts(A("7:00", "2026-08-03")),
    heureTel: ts(A("7:00", "2026-08-03")), jour: "2026-08-03", source: "app", par: "u1", lieu: "depot-kerlys" } });
  await saisir("#pa-nature", "debut");
  await saisir("#pa-date", "2026-08-03");
  await saisir("#pa-heure", "07:30");
  await saisir("#pa-lieu", "depot-kerlys");
  await cliquer("Ajouter");
  expect(texte()).toContain("Il y a déjà un début de journée le lundi 3/8 : utilise « Corriger ».");
  expect(mockEcrits).toHaveLength(0);
  // Le lendemain, libre : accepté
  await saisir("#pa-date", "2026-08-04");
  await cliquer("Ajouter");
  expect(mockEcrits).toHaveLength(1);
  expect(mockEcrits[0].data).toMatchObject({ type: "entree", nature: "debut", jour: "2026-08-04", lieu: "depot-kerlys" });
});

// Décision du 09/12/2026 : le motif n'est obligatoire qu'en dérogation (son motif à elle), pour tout le monde
test("ajouter sans motif : au dépôt, accepté sans clé motif ; en dérogation, son motif reste obligatoire ; pas de 2e début", async () => {
  await cliquerEl(ligneDe("Paul"));
  await cliquer("+ Ajouter un pointage");
  expect(texte()).toContain("Motif (facultatif)");
  expect(texte()).not.toContain("Motif (obligatoire");
  expect(document.body.querySelector("#pa-motif").placeholder).toContain("Facultatif");
  await saisir("#pa-nature", "debut");
  expect(texte()).toContain("Lieu (obligatoire)");
  expect(options("#pa-lieu")).not.toContain("Pas de lieu");
  await saisir("#pa-heure", "06:00");
  await cliquer("Ajouter");
  expect(texte()).toContain("Choisis le lieu.");
  await saisir("#pa-lieu", "derogation");
  expect(texte()).toContain("Motif de la dérogation (obligatoire)");
  expect(options("#pa-motif-derog")).toEqual(["— Choisir —", "Départ direct chantier", "CFA", "Fournisseur", "Autre"]);
  await cliquer("Ajouter");
  expect(texte()).toContain("Choisis le motif de la dérogation.");
  expect(mockEcrits).toHaveLength(0);
  await saisir("#pa-lieu", "depot-kerlys");
  await cliquer("Ajouter");
  // Paul a déjà un début ce jour-là : un 2e est refusé
  expect(texte()).toContain("Il y a déjà un début de journée le lundi 14/12 : utilise « Corriger ».");
  expect(mockEcrits).toHaveLength(0);
  // Une pause ou une fin de pause n'a jamais de lieu : il est vidé en changeant de nature
  await saisir("#pa-nature", "pause");
  expect(document.body.querySelector("#pa-lieu")).toBeNull();
  await saisir("#pa-nature", "debut");
  expect(document.body.querySelector("#pa-lieu").value).toBe("");
  await cliquer("Fermer ✕");

  // Rémi n'a pas encore commencé : son début au dépôt, sans motif, est accepté
  await cliquerEl(ligneDe("Rémi"));
  await cliquer("+ Ajouter un pointage");
  await saisir("#pa-nature", "debut");
  await saisir("#pa-heure", "06:00");
  await saisir("#pa-lieu", "depot-kerlys");
  await cliquer("Ajouter");
  expect(mockEcrits).toHaveLength(1);
  expect(mockEcrits[0].chemin).toMatch(/^pointages\/s02\/journal\/auto\d+$/);
  expect(mockEcrits[0].data).toEqual({
    type: "entree", nature: "debut", jour: J, source: "admin", lieu: "depot-kerlys", heure: expect.objectContaining({ ms: A("6:00") }),
    par: admin, creeLe: "serveur",
  });
  expect(texte()).toContain("Ajout enregistré : Début de journée 6:00.");
  expect(texte()).toContain("Début de journée · 6:00 ajouté par l'admin");
  expect(texte()).not.toContain("Motif :");
  expect(texte()).not.toContain("«  »");
});

test("corriger sans motif : l'annulation de l'original porte « Corrigé par l'administrateur »", async () => {
  await cliquerEl(ligneDe("Paul"));
  await cliquer("Corriger l'heure");
  expect(texte()).toContain("Motif (facultatif)");
  await saisir("#pa-heure", "06:30");
  await cliquer("Enregistrer la correction");
  expect(mockEcrits).toHaveLength(1);
  const [annul, ajout] = mockEcrits[0].batch;
  expect(annul).toEqual({
    chemin: "pointages/s01/journal/annul-p1",
    data: { type: "annulation", annule: "p1", jour: J, source: "admin", motif: "Corrigé par l'administrateur", par: admin, creeLe: "serveur" },
  });
  expect(Object.keys(ajout.data).sort()).toEqual(["creeLe", "heure", "jour", "lieu", "motifDerogation", "nature", "par", "remplace", "source", "type"]);
  expect(ajout.data).toMatchObject({ remplace: "p1", lieu: "derogation", motifDerogation: "chantier", heure: { ms: A("6:30") } });
  expect(texte()).toContain("Correction enregistrée : Début de journée 7:00 → Début de journée 6:30.");
  expect(texte()).toContain("« Corrigé par l'administrateur »");
  expect(texte()).not.toContain("Motif :");
});

test("corriger avec un motif court (initiales) : l'annulation reçoit « Corrigé par l'administrateur : AB »", async () => {
  await cliquerEl(ligneDe("Paul"));
  await cliquer("Corriger l'heure");
  await saisir("#pa-heure", "06:30");
  await saisir("#pa-motif", "AB");
  await cliquer("Enregistrer la correction");
  expect(mockEcrits).toHaveLength(1);
  const [annul, ajout] = mockEcrits[0].batch;
  expect(annul).toEqual({
    chemin: "pointages/s01/journal/annul-p1",
    data: { type: "annulation", annule: "p1", jour: J, source: "admin", motif: "Corrigé par l'administrateur : AB", par: admin, creeLe: "serveur" },
  });
  expect(ajout.data).toMatchObject({ motif: "AB", remplace: "p1", heure: { ms: A("6:30") } });
  expect(texte()).toContain("Correction enregistrée : Début de journée 7:00 → Début de journée 6:30.");
});

test("bons relus : la lecture la plus récente l'emporte, même après un autre mois", async () => {
  mockBase.bons = [{ id: "b1", data: { techNom: "Paul", datePrevue: J } }];
  await cliquer("↻");
  await cliquerEl(document.body.querySelector('[aria-label="Mois précédent"]'));
  await cliquerEl(document.body.querySelector('[aria-label="Mois suivant"]'));
  expect(texte()).toContain("1 bon prévu");
  // Paul arrive sur son bon, puis ↻ : la copie lue avec novembre ne masque plus la nouvelle
  mockBase.bons = [{ id: "b1", data: { techNom: "Paul", datePrevue: J, heureArrivee: ts(A("8:00")) } }];
  await cliquer("↻");
  expect(texte()).toContain("8:00 → pas clôturé");
  expect(texte()).not.toContain("1 bon prévu");
  // Bon supprimé : il disparaît à la relecture
  mockBase.bons = [];
  await cliquer("↻");
  expect(texte()).not.toContain("8:00 → pas clôturé");
});

test("export CSV du salarié et de tous les salariés", async () => {
  const fichiers = [];
  const BlobAvant = global.Blob;
  global.Blob = class { constructor(parts, opts) { fichiers.push({ texte: parts.join(""), type: opts.type }); } };
  global.URL.createObjectURL = () => "blob:test";
  global.URL.revokeObjectURL = () => {};
  const noms = [];
  const clic = jest.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function () { noms.push(this.download); });
  try {
    await cliquer("Exporter le mois (CSV)");
    await cliquer("Tous les salariés (CSV)");
  } finally {
    global.Blob = BlobAvant;
    clic.mockRestore();
  }
  expect(noms).toEqual(["pointage-2026-12-s01.csv", "pointage-2026-12-tous.csv"]);
  expect(fichiers[0].type).toBe("text/csv;charset=utf-8");
  expect(fichiers[0].texte.startsWith("﻿Date;Salarié;Début;Fin;Pauses;")).toBe(true);
  expect(fichiers[0].texte).toContain("14/12/2026;Paul;7:00;en cours;;2:30;2,50;Dérogation;Départ direct chantier;dérogation;;;");
  expect(fichiers[1].texte).toContain("Total décembre 2026;Rémi;");
  expect(fichiers[1].texte).toContain("Total décembre 2026;Paul;");
});

// ── Absences RH ──────────────────────────────────────────────────────────────
const TYPES = ["Congés", "Arrêt maladie", "Absence justifiée", "Absence injustifiée"];
const visible = (t) => boutons().some((b) => b.textContent.trim() === t);
const jourGrille = (libelle) => Array.from(document.body.querySelectorAll(".pa-jour.pa-clic"))
  .find((r) => (r.querySelector(".j-date")?.textContent || "").startsWith(libelle));
const absence = (id, data) => ({ id, data: { type: "absence", debut: "matin", fin: "soir", par: "adm0", creeLe: ts(A("8:00")), ...data } });
// Congés de Paul du mer. 16 au ven. 18/12, bloqués au planning
const congesPaul = async () => {
  mockBase.absences = { s01: [absence("c1", { nature: "conges", du: "2026-12-16", au: "2026-12-18" })] };
  mockBase.indispos = [{ id: "rh-c1", data: { techNom: "Paul", dateDebut: "2026-12-16", dateFin: "2026-12-18", motif: "Absent" } }];
  await monter();
};

test("détail d'un jour sans pointage : les 4 types, puis un seul batch (absence et copie « Absent » au planning)", async () => {
  await cliquerEl(jourGrille("ven. 11/12"));
  expect(texte()).toContain("Détail du vendredi 11/12 · Paul");
  expect(texte()).toContain("Absent ce jour-là ?");
  TYPES.forEach((t) => expect(visible(t)).toBe(true));
  expect(texte()).toContain("Visible par toi seul. Au planning, un technicien absent apparaît « Absent », sans le motif.");
  await cliquer("Arrêt maladie");
  expect(texte()).toContain("Noter une absence · Paul");
  expect(texte()).toContain("1 j ouvré : ven. 11/12 (samedis, dimanches et fériés non comptés)");
  expect(texte()).toContain("Planning : Paul apparaîtra « Absent » le ven. 11/12. L'équipe ne voit jamais le type.");
  await cliquer("Enregistrer l'absence");
  expect(mockEcrits).toHaveLength(1);
  const [abs, copie] = mockEcrits[0].batch;
  expect(mockEcrits[0].batch).toHaveLength(2);
  expect(abs.chemin).toMatch(/^pointages\/s01\/absences\/auto\d+$/);
  expect(abs.data).toEqual({
    type: "absence", nature: "maladie", du: "2026-12-11", au: "2026-12-11", debut: "matin", fin: "soir", par: admin, creeLe: "serveur",
  });
  expect(copie).toEqual({
    chemin: `indispos/rh-${abs.chemin.split("/").pop()}`,
    data: { techNom: "Paul", dateDebut: "2026-12-11", dateFin: "2026-12-11", motif: "Absent" },
  });
  expect(texte()).toContain("Absence enregistrée : Arrêt maladie · ven. 11/12 (1 j ouvré). Planning : « Absent ».");
  expect(texte()).toContain("ven. 11/12 (journée) · 1 j ouvré");
  expect(texte()).toContain("Planning : « Absent »");
  expect(texte()).toContain("Absences (1)");
});

test("salarié du bureau : l'absence est notée, sans copie au planning", async () => {
  await saisir('select[aria-label="Salarié"]', "s02");
  await cliquerEl(jourGrille("ven. 11/12"));
  expect(texte()).toContain("Détail du vendredi 11/12 · Rémi");
  await cliquer("Congés");
  expect(texte()).not.toContain("apparaîtra « Absent »");
  await cliquer("Enregistrer l'absence");
  expect(mockEcrits).toHaveLength(1);
  expect(mockEcrits[0].batch.map((o) => o.chemin)).toEqual([expect.stringMatching(/^pointages\/s02\/absences\/auto\d+$/)]);
  expect(mockBase.indispos).toEqual([]);
  expect(texte()).toContain("Absence enregistrée : Congés · ven. 11/12 (1 j ouvré).");
});

test("jour avec des pointages : seul le bouton « Noter une absence », qui ouvre les 4 types", async () => {
  await cliquerEl(ligneDe("Paul"));
  expect(texte()).toContain("Détail du lundi 14/12 · Paul");
  expect(visible("Noter une absence")).toBe(true);
  TYPES.forEach((t) => expect(visible(t)).toBe(false));
  expect(texte()).not.toContain("Absent ce jour-là ?");
  await cliquer("Noter une absence");
  TYPES.forEach((t) => expect(visible(t)).toBe(true));
  // Un seul formulaire à la fois : les boutons du pointage sont masqués pendant le formulaire d'absence
  await cliquer("Congés");
  expect(visible("+ Ajouter un pointage")).toBe(false);
  expect(visible("Corriger l'heure")).toBe(false);
  await cliquer("Fermer");
  expect(visible("+ Ajouter un pointage")).toBe(true);
});

test("absence justifiée sans « Payée ? » : message, rien n'est écrit", async () => {
  await cliquerEl(jourGrille("ven. 11/12"));
  await cliquer("Absence justifiée");
  expect(texte()).toContain("Événement familial, convocation, enfant malade, congé sans solde… Indique si elle est payée.");
  await cliquer("Enregistrer l'absence");
  expect(texte()).toContain("Dis si l'absence justifiée est payée ou non.");
  expect(mockEcrits).toHaveLength(0);
  await cliquer("Non, retenue sur salaire");
  await saisir("#pa-abs-note", " Convocation ");
  await cliquer("Enregistrer l'absence");
  expect(mockEcrits[0].batch[0].data).toMatchObject({ nature: "justifiee", payee: false, note: "Convocation" });
});

test("annuler une absence : motif obligatoire, puis annulation et planning libéré dans un seul batch", async () => {
  await congesPaul();
  expect(texte()).toContain("Absences (1)");
  expect(texte()).toContain("mer. 16/12 → ven. 18/12 · 3 j ouvrés");
  expect(texte()).toContain("Planning : « Absent »");
  await cliquer("Annuler");
  await saisir("#pa-abs-annul", "abcd");
  await cliquer("Confirmer l'annulation");
  expect(texte()).toContain("Motif obligatoire : 5 à 300 caractères.");
  expect(mockEcrits).toHaveLength(0);
  await saisir("#pa-abs-annul", " saisie en double, AB ");
  await cliquer("Confirmer l'annulation");
  expect(mockEcrits).toEqual([{
    batch: [
      { chemin: "pointages/s01/absences/annul-c1", data: { type: "annulation", annule: "c1", motif: "saisie en double, AB", par: admin, creeLe: "serveur" } },
      { chemin: "indispos/rh-c1", supprime: true },
    ],
  }]);
  expect(texte()).toContain("Absence annulée : Congés · mer. 16/12 → ven. 18/12. Elle reste visible, barrée. Planning libéré.");
  expect(texte()).toContain("Absences (0)");
  expect(texte()).toContain("Congés · mer. 16/12 → ven. 18/12 annulée");
  expect(texte()).toContain("Annulée par admin");
  expect(mockBase.indispos).toEqual([]);
});

test("corriger une absence : annulation, nouvelle absence (remplace) et copies au planning dans un seul batch", async () => {
  await congesPaul();
  await cliquer("Corriger");
  expect(texte()).toContain("Corriger l'absence « Congés · mer. 16/12 → ven. 18/12 » · Paul");
  expect(document.body.querySelector("#pa-abs-du").value).toBe("2026-12-16");
  await saisir("#pa-abs-au", "2026-12-17");
  await cliquer("Enregistrer la correction");
  expect(texte()).toContain("Motif obligatoire : 5 à 300 caractères.");
  await saisir("#pa-abs-motif", "reprise anticipée, AB");
  await cliquer("Enregistrer la correction");
  expect(mockEcrits).toHaveLength(1);
  const [annul, suppr, nouvelle, copie] = mockEcrits[0].batch;
  expect(mockEcrits[0].batch).toHaveLength(4);
  expect(annul).toEqual({
    chemin: "pointages/s01/absences/annul-c1", data: { type: "annulation", annule: "c1", motif: "reprise anticipée, AB", par: admin, creeLe: "serveur" },
  });
  expect(suppr).toEqual({ chemin: "indispos/rh-c1", supprime: true });
  expect(nouvelle.chemin).toMatch(/^pointages\/s01\/absences\/auto\d+$/);
  expect(nouvelle.data).toEqual({
    type: "absence", nature: "conges", du: "2026-12-16", au: "2026-12-17", debut: "matin", fin: "soir", par: admin, creeLe: "serveur", remplace: "c1",
  });
  expect(copie).toEqual({
    chemin: `indispos/rh-${nouvelle.chemin.split("/").pop()}`,
    data: { techNom: "Paul", dateDebut: "2026-12-16", dateFin: "2026-12-17", motif: "Absent" },
  });
  expect(texte()).toContain("Correction enregistrée : Congés · mer. 16/12 → ven. 18/12 → Congés · mer. 16/12 → jeu. 17/12.");
  expect(texte()).toContain("Remplace : Congés · mer. 16/12 → ven. 18/12");
  expect(texte()).toContain("Remplacée par : Congés · mer. 16/12 → jeu. 17/12");
});

test("Aujourd'hui : « Absent aujourd'hui » sans le type ; « À vérifier » compte les jours sans pointage ni absence", async () => {
  mockBase.journaux.s02 = [
    { id: "r1", data: { type: "entree", nature: "debut", heure: ts(A("8:00", "2026-12-10")), heureTel: ts(A("8:00", "2026-12-10")), jour: "2026-12-10", source: "app", par: "u2", lieu: "depot-kerlys" } },
    { id: "r2", data: { type: "sortie", nature: "fin", heure: ts(A("12:00", "2026-12-10")), heureTel: ts(A("12:00", "2026-12-10")), jour: "2026-12-10", source: "app", par: "u2" } },
  ];
  mockBase.absences = { s02: [absence("c2", { nature: "conges", du: J, au: J })] };
  await monter();
  const g = ligneDe("Rémi").textContent;
  expect(g).toContain("Absent aujourd'hui");
  expect(g).not.toContain("Congés");
  expect(g).toContain("—");
  // ven. 11/12 : ni pointage ni absence (le 10/12 est le 1er pointage)
  expect(g).toContain("À vérifier (1)");
  await saisir('select[aria-label="Salarié"]', "s02");
  expect(texte()).toContain("ven. 11/12Ni pointage ni absence");
  // Paul a pointé aujourd'hui malgré une absence notée : état normal, badge « absence notée »
  mockBase.absences.s01 = [absence("c3", { nature: "maladie", du: J, au: J })];
  await cliquer("↻");
  expect(ligneDe("Paul").textContent).toContain("En poste depuis 7:00");
  expect(ligneDe("Paul").textContent).toContain("absence notée");
  expect(ligneDe("Paul").textContent).not.toContain("Arrêt maladie");
});

test("bloc Absences : titre, « À venir » ; une lecture refusée n'empêche pas « Aujourd'hui »", async () => {
  mockBase.absences = {
    s01: [
      absence("c1", { nature: "conges", du: "2026-12-16", au: "2026-12-18" }),
      absence("c9", { nature: "conges", du: "2027-01-04", au: "2027-01-08" }),
    ],
  };
  await monter();
  expect(texte()).toContain("Absences (1)décembre 2026");
  expect(texte()).toContain("À venir");
  expect(texte()).toContain("lun. 4/1 → ven. 8/1 · 5 j ouvrésNoté par");
  expect(texte()).toContain("Visible par toi seul : l'équipe et le salarié ne voient jamais le type.");
  expect(texte()).toContain("Planning non bloqué");
  mockBase.refuserAbsences = true;
  await monter();
  expect(ligneDe("Paul").textContent).toContain("En poste depuis 7:00");
  expect(texte()).toContain("Absences illisibles (règles Firestore pas encore publiées ?) : ↻ pour réessayer.");
});

test("export CSV de tous les salariés : une ligne par absence", async () => {
  await congesPaul();
  const fichiers = [];
  const BlobAvant = global.Blob;
  global.Blob = class { constructor(parts) { fichiers.push(parts.join("")); } };
  global.URL.createObjectURL = () => "blob:test";
  global.URL.revokeObjectURL = () => {};
  const clic = jest.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
  try {
    await cliquer("Tous les salariés (CSV)");
  } finally {
    global.Blob = BlobAvant;
    clic.mockRestore();
  }
  expect(fichiers[0]).toContain("Absence du 16/12/2026 au 18/12/2026;Paul;;;;;;;;;;Congés · 3 j ouvrés en décembre 2026;;3");
  expect(fichiers[0]).toContain("16/12/2026;Paul;;;;0:00;0,00;;;;;Congés;;1");
});

test("absence à cheval sur deux mois : ses jours ouvrés, dont ceux du mois affiché ; badges dans la grille", async () => {
  mockBase.absences = { s01: [absence("c5", { nature: "conges", du: "2026-12-28", au: "2027-01-08" })] };
  await monter();
  expect(texte()).toContain("lun. 28/12 → ven. 8/1 · 9 j ouvrés (dont 4 j en décembre)");
  const l = jourGrille("lun. 28/12");
  expect(l.className).toContain(" abs");
  expect(l.querySelector(".pa-b-conges").textContent).toBe("Congés");
  expect(texte()).toContain("Absences : Congés 4 j (jours ouvrés)");
});

// Téléchargements CSV interceptés : { noms, fichiers } ; fn : les clics à faire
const exports = async (fn) => {
  const r = { noms: [], fichiers: [] };
  const BlobAvant = global.Blob;
  global.Blob = class { constructor(parts) { r.fichiers.push(parts.join("")); } };
  global.URL.createObjectURL = () => "blob:test";
  global.URL.revokeObjectURL = () => {};
  const clic = jest.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function () { r.noms.push(this.download); });
  try { await fn(); } finally {
    global.Blob = BlobAvant;
    clic.mockRestore();
  }
  return r;
};
const valeur = (sel) => document.body.querySelector(sel).value;
const presse = (t) => boutons().find((b) => b.textContent.trim() === t)?.getAttribute("aria-pressed");

test("export CSV : absences illisibles, export annulé avec un message (un salarié ou tous) ; ensuite, il repart", async () => {
  mockBase.absences = { s01: [absence("m1", { nature: "maladie", du: "2026-12-07", au: "2026-12-09" })] };
  mockBase.refuserAbsences = true;
  await monter();
  const r = await exports(async () => {
    await cliquer("Exporter le mois (CSV)");
    expect(texte()).toContain("Absences illisibles pour Paul : export annulé. Réessaie avec ↻ (règles Firestore ?).");
    await cliquer("Tous les salariés (CSV)");
    expect(texte()).toContain("Absences illisibles pour Paul, Rémi : export annulé. Réessaie avec ↻ (règles Firestore ?).");
    // Les absences redeviennent lisibles : « Tous les salariés » les relit, puis exporte
    mockBase.refuserAbsences = false;
    await cliquer("Tous les salariés (CSV)");
  });
  expect(r.noms).toEqual(["pointage-2026-12-tous.csv"]);
  expect(r.fichiers[0]).toContain("Absence du 07/12/2026 au 09/12/2026;Paul;;;;;;;;;;Arrêt maladie · 3 j ouvrés en décembre 2026;;3");
  expect(texte()).not.toContain("Absences illisibles pour");
});

test("écriture d'absence en cours : « Fermer ✕ », le voile, le salarié et le mois sont bloqués ; le message arrive", async () => {
  mockBase.retenir = true;
  await cliquerEl(jourGrille("ven. 11/12"));
  await cliquer("Arrêt maladie");
  await cliquer("Enregistrer l'absence");
  expect(visible("Enregistrement…")).toBe(true);
  const fermer = () => boutons().find((b) => b.textContent.trim() === "Fermer ✕");
  expect(fermer().disabled).toBe(true);
  await cliquerEl(document.body.querySelector(".pa-voile"));
  expect(texte()).toContain("Détail du vendredi 11/12 · Paul");
  expect(document.body.querySelector('select[aria-label="Salarié"]').disabled).toBe(true);
  expect(document.body.querySelector('[aria-label="Mois précédent"]').disabled).toBe(true);
  await act(async () => { mockBase.liberer(); });
  await vider();
  expect(texte()).toContain("Absence enregistrée : Arrêt maladie · ven. 11/12 (1 j ouvré). Planning : « Absent ».");
  expect(fermer().disabled).toBe(false);
  expect(document.body.querySelector('select[aria-label="Salarié"]').disabled).toBe(false);
  await cliquerEl(document.body.querySelector(".pa-voile"));
  expect(texte()).not.toContain("Détail du vendredi 11/12");
});

test("« Prolonger » un arrêt qui finit à midi, « Au » repoussé : un batch sans remplace, copie au planning de la nouvelle absence", async () => {
  mockBase.absences = { s01: [absence("m1", { nature: "maladie", du: "2026-12-07", au: "2026-12-09", fin: "midi" })] };
  mockBase.indispos = [{ id: "rh-m1", data: { techNom: "Paul", dateDebut: "2026-12-07", dateFin: "2026-12-09", motif: "Absent" } }];
  await monter();
  await cliquer("Prolonger");
  expect(texte()).toContain("Prolonger l'arrêt maladie · Paul");
  expect([valeur("#pa-abs-du"), valeur("#pa-abs-au")]).toEqual(["2026-12-09", "2026-12-09"]);
  expect(presse("Après-midi seulement")).toBe("true");
  await saisir("#pa-abs-au", "2026-12-11");
  expect(document.body.querySelectorAll(".pa-case input")[0].checked).toBe(true);
  await cliquer("Enregistrer la prolongation");
  expect(mockEcrits).toHaveLength(1);
  const [nouvelle, copie] = mockEcrits[0].batch;
  expect(mockEcrits[0].batch).toHaveLength(2);
  expect(nouvelle.data).toEqual({
    type: "absence", nature: "maladie", du: "2026-12-09", au: "2026-12-11", debut: "apres-midi", fin: "soir", par: admin, creeLe: "serveur",
  });
  expect(copie).toEqual({
    chemin: `indispos/rh-${nouvelle.chemin.split("/").pop()}`,
    data: { techNom: "Paul", dateDebut: "2026-12-09", dateFin: "2026-12-11", motif: "Absent" },
  });
  expect(texte()).toContain("Prolongation enregistrée : Arrêt maladie · mer. 9/12 après-midi → ven. 11/12.");
  expect(texte()).toContain("Absences (2)");
});

test("« Noter une autre absence ce jour-là » : la demi-journée libre est reprise ; demi-journée isolée, pas de copie au planning", async () => {
  mockBase.absences = { s01: [absence("c1", { nature: "conges", du: "2026-12-11", au: "2026-12-11", fin: "midi" })] };
  await monter();
  await cliquerEl(jourGrille("ven. 11/12"));
  expect(texte()).toContain("ven. 11/12 matin (matin) · ½ j ouvré");
  expect(texte()).not.toContain("Absent ce jour-là ?");
  await cliquer("Noter une autre absence ce jour-là");
  await cliquer("Absence justifiée");
  expect(presse("Après-midi seulement")).toBe("true");
  expect(texte()).toContain("Demi-journée : le planning n'est pas bloqué.");
  await cliquer("Oui, payée");
  await cliquer("Enregistrer l'absence");
  expect(mockEcrits).toHaveLength(1);
  expect(mockEcrits[0].batch).toHaveLength(1);
  expect(mockEcrits[0].batch[0].data).toEqual({
    type: "absence", nature: "justifiee", du: "2026-12-11", au: "2026-12-11", debut: "apres-midi", fin: "soir", payee: true, par: admin, creeLe: "serveur",
  });
  expect(texte()).toContain("Absence enregistrée : Absence justifiée · ven. 11/12 après-midi (½ j ouvré).");
});

test("ancienne indispo du planning : « Congés » ou « Arrêt maladie » reprennent ses dates ; avertissement pour « Maladie »", async () => {
  mockBase.indispos = [{ id: "i1", data: { techNom: "Paul", dateDebut: "2026-12-16", dateFin: "2026-12-18", motif: "Congé" } }];
  await monter();
  await cliquerEl(jourGrille("mer. 16/12"));
  expect(texte()).toContain("Planning : « Congé » du mer. 16/12 au ven. 18/12 (pas noté dans les absences).");
  await cliquer("Congés");
  expect([valeur("#pa-abs-du"), valeur("#pa-abs-au")]).toEqual(["2026-12-16", "2026-12-18"]);
  expect(texte()).not.toContain("L'ancienne ligne « Maladie »");
  mockBase.indispos = [{ id: "i2", data: { techNom: "Paul", dateDebut: "2026-12-16", dateFin: "2026-12-17", motif: "Maladie" } }];
  await monter();
  await cliquerEl(jourGrille("mer. 16/12"));
  await cliquer("Arrêt maladie");
  expect([valeur("#pa-abs-du"), valeur("#pa-abs-au")]).toEqual(["2026-12-16", "2026-12-17"]);
  expect(texte()).toContain("L'ancienne ligne « Maladie » du planning est visible par l'équipe : supprime-la dans Planning › Gérer les indisponibilités.");
  // Un autre type : le jour seulement (formulaire fermé : les 4 types sont de nouveau proposés)
  await cliquer("Fermer");
  await cliquer("Congés");
  expect([valeur("#pa-abs-du"), valeur("#pa-abs-au")]).toEqual(["2026-12-16", "2026-12-16"]);
});

test("« À vérifier » : un jour sans pointage ouvre le détail avec les 4 types ; un essai annulé ne compte pas comme 1er pointage", async () => {
  const p = (id, type, nature, jour, hhmm, extra = {}) => ({
    id, data: { type, nature, heure: ts(A(hhmm, jour)), heureTel: ts(A(hhmm, jour)), jour, source: "app", par: "u2", ...extra },
  });
  mockBase.journaux.s02 = [
    p("e1", "entree", "debut", "2026-12-08", "8:00", { lieu: "depot-kerlys" }),
    { id: "annul-e1", data: { type: "annulation", annule: "e1", jour: "2026-12-08", source: "admin", motif: "essai du compte", par: "adm0", creeLe: ts(A("9:00", "2026-12-08")) } },
    p("r1", "entree", "debut", "2026-12-10", "8:00", { lieu: "depot-kerlys" }),
    p("r2", "sortie", "fin", "2026-12-10", "12:00"),
  ];
  await monter();
  expect(ligneDe("Rémi").textContent).toContain("À vérifier (1)");
  await saisir('select[aria-label="Salarié"]', "s02");
  expect(texte()).not.toContain("mar. 8/12Ni pointage");
  expect(texte()).not.toContain("mer. 9/12Ni pointage");
  const ligne = Array.from(document.body.querySelectorAll(".pa-ver")).find((b) => b.textContent.includes("ven. 11/12Ni pointage ni absence"));
  await cliquerEl(ligne);
  expect(texte()).toContain("Détail du vendredi 11/12 · Rémi");
  expect(texte()).toContain("Absent ce jour-là ?");
  TYPES.forEach((t) => expect(visible(t)).toBe(true));
});

test("congés posés à l'avance : les bons du mois suivant sont lus pour l'avertissement ; lecture impossible, signalée", async () => {
  mockBase.bons = [{ id: "bj", data: { techNom: "Paul", datePrevue: "2027-01-05", statut: "planifié" } }];
  await monter();
  await cliquer("+ Noter une absence");
  await cliquer("Congés");
  // Une absence d'un jour reste d'un jour quand on change « Du »
  await saisir("#pa-abs-du", "2026-12-03");
  expect(valeur("#pa-abs-au")).toBe("2026-12-03");
  await saisir("#pa-abs-du", "2027-01-04");
  await saisir("#pa-abs-au", "2027-01-08");
  expect(texte()).toContain("1 bon prévu pour Paul pendant cette absence (mar. 5/1) : pense à le déplacer dans le planning.");
  // Février : bons illisibles, l'admin est prévenu
  mockBase.refuserBons = true;
  await saisir("#pa-abs-au", "2027-02-05");
  expect(texte()).toContain("Bons de février 2027 non vérifiés : regarde le planning.");
});
