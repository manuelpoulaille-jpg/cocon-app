import { instantMq } from "./tempsMq";
import {
  NATURES_ABSENCE, ORDRE_ABSENCES, PRIORITE_ABSENCES, AIDE_ABSENCE, jourValide, jourOuvre, jusquaVendredi, parts,
  preparerAbsences, absencesDuJour, occupationDuJour, fractionDuJour, totauxAbsences, joursOuvresAbsence, chevauchement,
  SAISIE_ABSENCE_VIDE, saisieVersChamps, saisieDepuisAbsence, prolongation, validerAbsence, documentAbsence,
  documentAnnulationAbsence, idPlanning, estCopiePlanning, versPlanning, documentPlanning, libellePeriode, libelleAbsence,
  libelleDuJour, fmtJours, nombreCsv, libelleJoursOuvres, libelleTotaux, etatAbsent,
} from "./absences";

const A = (jour, hhmm) => instantMq(jour, hhmm);
const fb = { serveur: () => "serveur" };
// Absence prête pour le calcul (comme preparerAbsences)
let n = 0;
const abs = (nature, du, au, debut = "matin", fin = "soir", extra = {}) => ({ id: `a${++n}`, nature, du, au, debut, fin, ...extra });
// Saisie du formulaire
const saisie = (extra = {}) => ({ ...SAISIE_ABSENCE_VIDE, nature: "conges", du: "2026-12-14", au: "2026-12-18", ...extra });
const now = A("2026-12-09", "10:00");   // mercredi

// Clés permises et obligatoires du cas 1 des règles (absence)
const PERMIS = ["type", "nature", "du", "au", "debut", "fin", "payee", "note", "remplace", "par", "creeLe"];
const OBLIGATOIRES = ["type", "nature", "du", "au", "debut", "fin", "par", "creeLe"];

describe("types et jours", () => {
  test("les 4 types, dans l'ordre, avec les libellés exacts ; priorité", () => {
    expect(ORDRE_ABSENCES.map((k) => NATURES_ABSENCE[k].label)).toEqual(["Congés", "Arrêt maladie", "Absence justifiée", "Absence injustifiée"]);
    expect(Object.keys(NATURES_ABSENCE).sort()).toEqual(["conges", "injustifiee", "justifiee", "maladie"]);
    expect(PRIORITE_ABSENCES).toEqual(["maladie", "injustifiee", "justifiee", "conges"]);
    expect(ORDRE_ABSENCES.every((k) => AIDE_ABSENCE[k])).toBe(true);
  });
  test("jourValide", () => {
    expect(jourValide("2026-12-09")).toBe(true);
    expect(jourValide("2026-11-31")).toBe(false);
    expect(jourValide("2026-02-29")).toBe(false);
    expect(jourValide("2028-02-29")).toBe(true);
    expect(jourValide("2026-1-5")).toBe(false);
    expect(jourValide(undefined)).toBe(false);
  });
  test("jourOuvre : lundi au vendredi, hors fériés légaux (Martinique)", () => {
    expect(jourOuvre("2026-12-14")).toBe(true);
    expect(jourOuvre("2026-12-12")).toBe(false);
    expect(jourOuvre("2026-12-13")).toBe(false);
    expect(jourOuvre("2026-12-25")).toBe(false);
    expect(jourOuvre("2027-01-01")).toBe(false);
    expect(jourOuvre("2026-05-22")).toBe(false);
    // chômés d'usage seulement : pas fériés
    expect(jourOuvre("2026-07-21")).toBe(true);
    expect(jourOuvre("2026-04-03")).toBe(true);
  });
  test("jusquaVendredi", () => {
    expect(jusquaVendredi("2026-12-09")).toBe("2026-12-11");
    expect(jusquaVendredi("2026-12-11")).toBe("2026-12-11");
    expect(jusquaVendredi("2026-12-12")).toBe("2026-12-18");
    expect(jusquaVendredi("2026-12-13")).toBe("2026-12-18");
  });
  test("parts d'un jour", () => {
    const a = abs("conges", "2026-12-14", "2026-12-16", "apres-midi", "midi");
    expect(parts(a, "2026-12-13")).toEqual({ matin: false, apresMidi: false });
    expect(parts(a, "2026-12-14")).toEqual({ matin: false, apresMidi: true });
    expect(parts(a, "2026-12-15")).toEqual({ matin: true, apresMidi: true });
    expect(parts(a, "2026-12-16")).toEqual({ matin: true, apresMidi: false });
  });
});

describe("saisie du formulaire", () => {
  test("un seul jour : journée, matin, après-midi", () => {
    const j = { du: "2026-12-15", au: "2026-12-15" };
    expect(saisieVersChamps(saisie({ ...j, moment: "journee" }))).toEqual({ ...j, debut: "matin", fin: "soir" });
    expect(saisieVersChamps(saisie({ ...j, moment: "matin" }))).toEqual({ ...j, debut: "matin", fin: "midi" });
    expect(saisieVersChamps(saisie({ ...j, moment: "apres-midi" }))).toEqual({ ...j, debut: "apres-midi", fin: "soir" });
  });
  test("plusieurs jours, avec et sans les 2 cases", () => {
    expect(saisieVersChamps(saisie({ moment: "matin" }))).toEqual({ du: "2026-12-14", au: "2026-12-18", debut: "matin", fin: "soir" });
    expect(saisieVersChamps(saisie({ apresMidiDebut: true, matinFin: true })))
      .toEqual({ du: "2026-12-14", au: "2026-12-18", debut: "apres-midi", fin: "midi" });
    expect(saisieVersChamps(saisie({ matinFin: true })).fin).toBe("midi");
  });
  test("aller-retour avec saisieDepuisAbsence", () => {
    [
      abs("conges", "2026-12-15", "2026-12-15", "matin", "soir"),
      abs("conges", "2026-12-15", "2026-12-15", "matin", "midi"),
      abs("conges", "2026-12-15", "2026-12-15", "apres-midi", "soir"),
      abs("maladie", "2026-12-14", "2026-12-18", "apres-midi", "midi"),
      abs("justifiee", "2026-12-14", "2026-12-15", "matin", "soir", { payee: false, note: "Convocation" }),
    ].forEach((a) => {
      const s = saisieDepuisAbsence(a);
      expect({ ...saisieVersChamps(s), nature: s.nature }).toEqual({ du: a.du, au: a.au, debut: a.debut, fin: a.fin, nature: a.nature });
    });
    expect(saisieDepuisAbsence(abs("justifiee", "2026-12-15", "2026-12-15", "matin", "midi", { payee: true, note: "x y z" })))
      .toMatchObject({ moment: "matin", payee: true, note: "x y z" });
  });
  test("prolonger un arrêt : le lendemain, ou l'après-midi si l'arrêt finit à midi", () => {
    const p1 = prolongation(abs("maladie", "2026-12-07", "2026-12-11"));
    expect(p1).toMatchObject({ nature: "maladie", du: "2026-12-12", au: "2026-12-12", moment: "journee" });
    const p2 = prolongation(abs("maladie", "2026-12-07", "2026-12-11", "matin", "midi"));
    expect(p2).toMatchObject({ nature: "maladie", du: "2026-12-11", au: "2026-12-11", moment: "apres-midi" });
    expect(saisieVersChamps(p2)).toMatchObject({ debut: "apres-midi", fin: "soir" });
  });
});

describe("jours ouvrés et occupation", () => {
  test("joursOuvresAbsence", () => {
    expect(joursOuvresAbsence(abs("conges", "2026-12-14", "2026-12-18"))).toBe(5);
    expect(joursOuvresAbsence(abs("conges", "2026-12-18", "2026-12-21", "apres-midi", "midi"))).toBe(1);
    expect(joursOuvresAbsence(abs("conges", "2026-12-21", "2026-12-31"))).toBe(8);
    expect(joursOuvresAbsence(abs("maladie", "2026-12-19", "2026-12-20"))).toBe(0);
    const a = abs("conges", "2026-12-28", "2027-01-08");
    expect(joursOuvresAbsence(a, "2026-12-01", "2026-12-31")).toBe(4);
    expect(joursOuvresAbsence(a, "2027-01-01", "2027-01-31")).toBe(5);
    expect(joursOuvresAbsence(abs("conges", "2026-12-12", "2026-12-15"))).toBe(2);
    expect(joursOuvresAbsence(abs("conges", "2026-12-15", "2026-12-15", "matin", "midi"))).toBe(0.5);
  });
  test("matin d'un type, après-midi d'un autre : ½ + ½, pas de double", () => {
    const m = abs("justifiee", "2026-12-15", "2026-12-15", "matin", "midi", { payee: true });
    const am = abs("conges", "2026-12-15", "2026-12-15", "apres-midi", "soir");
    const occ = occupationDuJour([am, m], "2026-12-15");
    expect(occ.matin).toBe(m);
    expect(occ.apresMidi).toBe(am);
    expect(occ.double).toBe(false);
    expect(fractionDuJour(occ, "2026-12-15")).toBe(1);
    const t = totauxAbsences([m, am], "2026-12-14", "2026-12-20");
    expect(t.parNature).toEqual({ conges: 0.5, maladie: 0, justifiee: 0.5, injustifiee: 0 });
    expect(t.total).toBe(1);
    expect(fractionDuJour(occupationDuJour([m], "2026-12-15"), "2026-12-15")).toBe(0.5);
    expect(fractionDuJour(occupationDuJour([abs("conges", "2026-12-12", "2026-12-13")], "2026-12-12"), "2026-12-12")).toBe(0);
  });
  test("congés et arrêt qui se chevauchent malgré tout : chaque demi-journée compte une fois (priorité)", () => {
    const c = abs("conges", "2026-12-21", "2026-12-31");
    const m = abs("maladie", "2026-12-28", "2026-12-30");
    const t = totauxAbsences([c, m], "2026-12-01", "2026-12-31");
    expect(t.parNature).toEqual({ conges: 5, maladie: 3, justifiee: 0, injustifiee: 0 });
    expect(t.total).toBe(8);
    const occ = occupationDuJour([c, m], "2026-12-28");
    expect(occ.double).toBe(true);
    expect(occ.matin).toBe(m);
    expect(absencesDuJour([c, m], "2026-12-28").map((e) => e.a.nature)).toEqual(["maladie", "conges"]);
    expect(occupationDuJour([c, m], "2026-12-23").double).toBe(false);
  });
  test("une absence annulée n'est pas comptée", () => {
    const { actives } = preparerAbsences([
      { id: "x", type: "absence", nature: "conges", du: "2026-12-14", au: "2026-12-18", debut: "matin", fin: "soir" },
      { id: "annul-x", type: "annulation", annule: "x", motif: "erreur de saisie" },
    ]);
    expect(actives).toEqual([]);
    expect(totauxAbsences(actives, "2026-12-01", "2026-12-31").total).toBe(0);
  });
  test("chevauchement", () => {
    const m = abs("justifiee", "2026-12-15", "2026-12-15", "matin", "midi");
    expect(chevauchement([m], { du: "2026-12-15", au: "2026-12-15", debut: "apres-midi", fin: "soir" })).toBeNull();
    expect(chevauchement([m], { du: "2026-12-15", au: "2026-12-15", debut: "matin", fin: "soir" })).toBe(m);
    expect(chevauchement([m], { du: "2026-12-14", au: "2026-12-15", debut: "matin", fin: "midi" })).toBe(m);
    expect(chevauchement([m], { du: "2026-12-14", au: "2026-12-14", debut: "matin", fin: "soir" })).toBeNull();
    expect(chevauchement([m], { du: "2026-12-15", au: "2026-12-15", debut: "matin", fin: "soir" }, m.id)).toBeNull();
  });
});

describe("validerAbsence", () => {
  const err = (s, opts) => validerAbsence(s, now, opts).erreur;
  test("chaque erreur, dans l'ordre, mot pour mot", () => {
    expect(err(saisie({ nature: "", du: "" }))).toBe("Choisis le type d'absence.");
    expect(err(saisie({ du: "", au: "" }))).toBe("Indique la date de début.");
    expect(err(saisie({ au: "2026-11-31" }))).toBe("Indique le dernier jour d'absence.");
    expect(err(saisie({ au: "2026-12-13" }))).toBe("Le dernier jour est avant le premier.");
    expect(err(saisie({ du: "2026-12-15", au: "2026-12-15", moment: "", apresMidiDebut: true, matinFin: true })))
      .toBe("Le même jour, l'absence ne peut pas commencer l'après-midi et finir le matin.");
    expect(err(saisie({ du: "2026-12-14", au: "2027-12-15" }))).toBe("Plus de 366 jours : enregistre l'absence en deux fois.");
    expect(err(saisie({ du: "2025-11-01", au: "2025-11-03" }))).toBe("Plus de 400 jours : trop ancien pour être noté ici.");
    expect(err(saisie({ du: "2027-12-01", au: "2028-01-14" }))).toBe("Plus de 400 jours à l'avance : trop loin pour être noté ici.");
    expect(err(saisie({ nature: "injustifiee" }))).toBe("Une absence injustifiée se constate après coup : pas de date après aujourd'hui.");
    expect(err(saisie({ nature: "justifiee" }))).toBe("Dis si l'absence justifiée est payée ou non.");
    expect(err(saisie({ note: " ab " }))).toBe("Note : 3 à 200 caractères (ou laisse vide).");
    expect(err(saisie({ note: "a".repeat(201) }))).toBe("Note : 3 à 200 caractères (ou laisse vide).");
    expect(err(saisie({ du: "2026-12-19", au: "2026-12-20" }))).toBe("Aucun jour ouvré dans cette période (samedi, dimanche ou jour férié).");
    expect(err(saisie({ du: "2026-12-25", au: "2026-12-25" }))).toBe("Aucun jour ouvré dans cette période (samedi, dimanche ou jour férié).");
    const c = abs("conges", "2026-12-14", "2026-12-18");
    expect(err(saisie({ nature: "justifiee", payee: true, du: "2026-12-16", au: "2026-12-16" }), { actives: [c] }))
      .toBe("Déjà noté sur ces dates : « Congés · lun. 14/12 → ven. 18/12 ». Corrige-la ou annule-la d'abord.");
    expect(err(saisie({ nature: "maladie", du: "2026-12-16", au: "2026-12-17" }), { actives: [c] }))
      .toBe("Arrêt maladie pendant des congés : raccourcis d'abord les congés avec « Corriger » (les jours couverts par l'arrêt ne sont pas décomptés des congés), puis note l'arrêt.");
  });
  test("366 jours acceptés, 367 refusés ; limites de 400 jours", () => {
    expect(validerAbsence(saisie({ du: "2026-12-14", au: "2027-12-14" }), now).ok).toBe(true);
    expect(validerAbsence(saisie({ du: "2026-12-14", au: "2027-12-15" }), now).ok).toBe(false);
    expect(validerAbsence(saisie({ du: "2025-11-05", au: "2025-11-05" }), now).ok).toBe(true);     // aujourd'hui − 399 j
    expect(validerAbsence(saisie({ du: "2025-11-04", au: "2025-11-04" }), now).ok).toBe(false);
    expect(validerAbsence(saisie({ du: "2028-01-12", au: "2028-01-12" }), now).ok).toBe(true);     // aujourd'hui + 399 j
    expect(validerAbsence(saisie({ du: "2028-01-13", au: "2028-01-13" }), now).ok).toBe(false);
  });
  test("absence injustifiée : aujourd'hui accepté, demain refusé", () => {
    expect(validerAbsence(saisie({ nature: "injustifiee", du: "2026-12-09", au: "2026-12-09" }), now).ok).toBe(true);
    expect(validerAbsence(saisie({ nature: "injustifiee", du: "2026-12-09", au: "2026-12-10" }), now).ok).toBe(false);
    // 21:30 en Martinique le 9 : encore le 9
    expect(validerAbsence(saisie({ nature: "injustifiee", du: "2026-12-09", au: "2026-12-09" }), A("2026-12-09", "21:30")).ok).toBe(true);
  });
  test("champs : exactement les clés du cas 1 ; payee seulement pour une absence justifiée ; note facultative", () => {
    const v = validerAbsence(saisie({ note: "   " }), now);
    expect(v).toEqual({
      ok: true, jours: 5, avertissements: [],
      champs: { type: "absence", nature: "conges", du: "2026-12-14", au: "2026-12-18", debut: "matin", fin: "soir" },
    });
    expect(validerAbsence(saisie({ payee: true }), now).champs.payee).toBeUndefined();
    const j = validerAbsence(saisie({ nature: "justifiee", payee: false, note: "  Convocation " }), now);
    expect(j.champs).toMatchObject({ payee: false, note: "Convocation" });
  });
  test("arrêt maladie sur un week-end : avertissement, pas d'erreur", () => {
    const v = validerAbsence(saisie({ nature: "maladie", du: "2026-12-19", au: "2026-12-20" }), now);
    expect(v.ok).toBe(true);
    expect(v.jours).toBe(0);
    expect(v.avertissements).toEqual(["Aucun jour ouvré dans cette période : l'arrêt est noté, il ne compte aucun jour d'absence."]);
  });
  test("avertissement « heures pointées » (journées entières seulement, 3 au plus)", () => {
    const jours = new Map([
      ["2026-12-14", { minutes: 0 }], ["2026-12-15", { minutes: 450 }], ["2026-12-16", { minutes: 480 }],
      ["2026-12-17", { minutes: 60 }], ["2026-12-18", { minutes: 30 }],
    ]);
    const v = validerAbsence(saisie(), now, { analyse: { jours } });
    expect(v.ok).toBe(true);
    expect(v.avertissements).toEqual([
      "Des heures sont pointées pendant cette absence : mar. 15/12 (7 h 30), mer. 16/12 (8 h), jeu. 17/12 (1 h). Vérifie le pointage ou les dates.",
    ]);
    // Demi-journée : pas d'avertissement
    expect(validerAbsence(saisie({ du: "2026-12-15", au: "2026-12-15", moment: "matin" }), now, { analyse: { jours } }).avertissements).toEqual([]);
  });
  test("correction : motif obligatoire, puis « Rien n'a changé »", () => {
    const o = abs("conges", "2026-12-14", "2026-12-18");
    const opts = (motif) => ({ actives: [o], ignorerId: o.id, origine: o, motif });
    expect(validerAbsence(saisie(), now, opts("abcd")).erreur).toBe("Motif obligatoire : 5 à 300 caractères.");
    expect(validerAbsence(saisie(), now, opts("mauvaises dates, AB")).erreur)
      .toBe("Rien n'a changé : modifie le type, les dates, « Payée ? » ou la note.");
    const v = validerAbsence(saisie({ au: "2026-12-16" }), now, opts("reprise anticipée, AB"));
    expect(v.ok).toBe(true);
    expect(v.jours).toBe(3);
    expect(validerAbsence(saisie({ note: "avis reçu" }), now, opts("note ajoutée, AB")).ok).toBe(true);
    const j = abs("justifiee", "2026-12-15", "2026-12-15", "matin", "soir", { payee: false });
    expect(validerAbsence({ ...saisieDepuisAbsence(j), payee: true }, now, { actives: [j], ignorerId: j.id, origine: j, motif: "finalement payée" }).ok)
      .toBe(true);
  });
});

describe("documents écrits", () => {
  const ok = (v) => {
    const keys = Object.keys(v);
    expect(keys.every((k) => PERMIS.includes(k))).toBe(true);
    expect(OBLIGATOIRES.every((k) => keys.includes(k))).toBe(true);
  };
  test("documentAbsence : clés incluses dans le hasOnly et contenant le hasAll du cas 1", () => {
    const vs = [
      validerAbsence(saisie(), now),
      validerAbsence(saisie({ nature: "maladie", note: "avis reçu le 9/12" }), now),
      validerAbsence(saisie({ nature: "justifiee", payee: true }), now),
      validerAbsence(saisie({ nature: "injustifiee", du: "2026-12-07", au: "2026-12-07" }), now),
    ];
    vs.forEach((v) => {
      expect(v.ok).toBe(true);
      ok(documentAbsence(v, "adm", fb));
      ok(documentAbsence(v, "adm", fb, "ancien"));
    });
    expect(documentAbsence(vs[2], "adm", fb, "ancien")).toEqual({
      type: "absence", nature: "justifiee", du: "2026-12-14", au: "2026-12-18", debut: "matin", fin: "soir", payee: true,
      par: "adm", creeLe: "serveur", remplace: "ancien",
    });
    expect(Object.keys(documentAbsence(vs[0], "adm", fb)).sort()).toEqual(["au", "creeLe", "debut", "du", "fin", "nature", "par", "type"]);
  });
  test("documentAnnulationAbsence : exactement 5 clés", () => {
    expect(documentAnnulationAbsence({ id: "x1" }, "  saisie en double, AB ", "adm", fb))
      .toEqual({ type: "annulation", annule: "x1", motif: "saisie en double, AB", par: "adm", creeLe: "serveur" });
  });
});

describe("copie pour le planning", () => {
  const tech = { role: "technicien", prenom: "Paul Antoine" };
  test("documentPlanning : 4 clés, motif « Absent », 1er mot du prénom", () => {
    ORDRE_ABSENCES.forEach((nature) => {
      const v = validerAbsence(saisie({ nature, payee: nature === "justifiee" ? false : null, du: "2026-12-07", au: "2026-12-08" }), now);
      const d = documentPlanning(tech.prenom, v.champs);
      expect(d).toEqual({ techNom: "Paul", dateDebut: "2026-12-07", dateFin: "2026-12-08", motif: "Absent" });
      // Confidentialité : le document lu par toute l'équipe ne dit jamais le type
      const json = JSON.stringify(d).toLowerCase();
      ["maladie", "justifi", "injustifi", "cong"].forEach((mot) => expect(json).not.toContain(mot));
    });
    expect(documentPlanning("  Lina ", { du: "2026-12-07", au: "2026-12-07" }).techNom).toBe("Lina");
  });
  test("idPlanning, estCopiePlanning", () => {
    expect(idPlanning("a1")).toBe("rh-a1");
    expect(estCopiePlanning({ id: "rh-a1" })).toBe(true);
    expect(estCopiePlanning({ id: "xyz" })).toBe(false);
    expect(estCopiePlanning({ techNom: "Paul" })).toBe(false);
  });
  test("versPlanning : technicien seulement, pas pour une demi-journée isolée", () => {
    const journee = { du: "2026-12-15", au: "2026-12-15", debut: "matin", fin: "soir" };
    expect(versPlanning(tech, journee)).toBe(true);
    expect(versPlanning({ role: "bureau" }, journee)).toBe(false);
    expect(versPlanning({ role: "admin" }, journee)).toBe(false);
    expect(versPlanning(tech, { ...journee, fin: "midi" })).toBe(false);
    expect(versPlanning(tech, { ...journee, debut: "apres-midi" })).toBe(false);
    expect(versPlanning(tech, { du: "2026-12-15", au: "2026-12-16", debut: "apres-midi", fin: "soir" })).toBe(true);
  });
});

describe("preparerAbsences", () => {
  const base = (id, extra = {}) => ({ id, type: "absence", nature: "conges", du: "2026-12-14", au: "2026-12-18", debut: "matin", fin: "soir", par: "adm", ...extra });
  test("annulation : barrée, motif gardé ; remplace / remplaceePar", () => {
    const { toutes, actives } = preparerAbsences([
      base("a", { creeLe: { toMillis: () => 1000 } }),
      { id: "annul-a", type: "annulation", annule: "a", motif: "mauvaises dates, AB", par: "adm", creeLe: { toMillis: () => 2000 } },
      base("b", { au: "2026-12-16", remplace: "a", creeLe: { toMillis: () => 2000 } }),
    ]);
    expect(toutes.map((x) => [x.id, x.annulee, x.remplace, x.remplaceePar])).toEqual([["a", true, null, "b"], ["b", false, "a", null]]);
    expect(toutes[0].annulation).toEqual({ motif: "mauvaises dates, AB", par: "adm", leMs: 2000 });
    expect(toutes[0]).toMatchObject({ label: "Congés", payee: null, note: "", creeLeMs: 1000 });
    expect(actives.map((x) => x.id)).toEqual(["b"]);
  });
  test("document ignoré : nature inconnue, dates invalides, debut inconnu, du > au", () => {
    const { toutes } = preparerAbsences([
      base("x1", { nature: "formation" }), base("x2", { du: "2026-11-31" }), base("x3", { debut: "midi" }),
      base("x4", { du: "2026-12-19" }), base("x5", { type: "autre" }), base("ok"),
    ]);
    expect(toutes.map((x) => x.id)).toEqual(["ok"]);
  });
  test("tri : date, matin avant après-midi, puis création", () => {
    const { toutes } = preparerAbsences([
      base("c", { du: "2026-12-15", creeLe: { toMillis: () => 1 } }),
      base("b", { du: "2026-12-14", au: "2026-12-14", debut: "apres-midi", creeLe: { toMillis: () => 1 } }),
      base("a2", { du: "2026-12-14", au: "2026-12-14", fin: "midi", creeLe: { toMillis: () => 5 } }),
      base("a1", { du: "2026-12-14", au: "2026-12-14", fin: "midi", creeLe: { toMillis: () => 3 } }),
    ]);
    expect(toutes.map((x) => x.id)).toEqual(["a1", "a2", "b", "c"]);
  });
});

describe("libellés", () => {
  test("libellePeriode : 5 formes", () => {
    expect(libellePeriode(abs("conges", "2026-12-15", "2026-12-15"))).toBe("mar. 15/12");
    expect(libellePeriode(abs("conges", "2026-12-15", "2026-12-15", "matin", "midi"))).toBe("mar. 15/12 matin");
    expect(libellePeriode(abs("conges", "2026-12-15", "2026-12-15", "apres-midi", "soir"))).toBe("mar. 15/12 après-midi");
    expect(libellePeriode(abs("conges", "2026-12-14", "2026-12-18"))).toBe("lun. 14/12 → ven. 18/12");
    expect(libellePeriode(abs("conges", "2026-12-14", "2026-12-16", "apres-midi", "midi"))).toBe("lun. 14/12 après-midi → mer. 16/12 matin");
  });
  test("libelleAbsence, libelleDuJour", () => {
    expect(libelleAbsence(abs("conges", "2026-12-14", "2026-12-18"))).toBe("Congés · lun. 14/12 → ven. 18/12");
    const c = abs("conges", "2026-12-15", "2026-12-15", "apres-midi", "soir");
    const j = abs("justifiee", "2026-12-15", "2026-12-15", "matin", "midi");
    expect(libelleDuJour(absencesDuJour([abs("conges", "2026-12-14", "2026-12-18")], "2026-12-15"))).toBe("Congés");
    expect(libelleDuJour(absencesDuJour([abs("conges", "2026-12-15", "2026-12-15", "matin", "midi")], "2026-12-15"))).toBe("Congés (matin)");
    expect(libelleDuJour(absencesDuJour([c, j], "2026-12-15"))).toBe("Absence justifiée (matin) · Congés (après-midi)");
    expect(libelleDuJour([])).toBe("");
  });
  test("fmtJours, nombreCsv, libelleJoursOuvres, libelleTotaux", () => {
    expect([0, 0.5, 1, 2.5, 5].map(fmtJours)).toEqual(["0 j", "½ j", "1 j", "2 j ½", "5 j"]);
    expect([1, 0.5, 2.5].map(nombreCsv)).toEqual(["1", "0,5", "2,5"]);
    expect(libelleJoursOuvres(5)).toBe("5 j ouvrés");
    expect(libelleJoursOuvres(1)).toBe("1 j ouvré");
    expect(libelleJoursOuvres(0.5)).toBe("½ j ouvré");
    expect(libelleJoursOuvres(2.5, { csv: true })).toBe("2,5 j ouvrés");
    const t = { parNature: { conges: 2, maladie: 1.5, justifiee: 0, injustifiee: 0 }, total: 3.5 };
    expect(libelleTotaux(t)).toBe("Congés 2 j · Arrêt maladie 1 j ½");
    expect(libelleTotaux(t, { csv: true })).toBe("Congés 2 j · Arrêt maladie 1,5 j");
    expect(libelleTotaux({ parNature: { conges: 0, maladie: 0, justifiee: 0, injustifiee: 0 }, total: 0 })).toBe("");
  });
  test("etatAbsent : jamais le type", () => {
    const occ = (liste, jour) => etatAbsent(occupationDuJour(liste, jour), jour);
    const textes = [
      occ([abs("maladie", "2026-12-09", "2026-12-09")], "2026-12-09"),
      occ([abs("maladie", "2026-12-08", "2026-12-11")], "2026-12-09"),
      occ([abs("injustifiee", "2026-12-08", "2026-12-11", "matin", "midi")], "2026-12-09"),
      occ([abs("justifiee", "2026-12-09", "2026-12-09", "matin", "midi")], "2026-12-09"),
      occ([abs("conges", "2026-12-09", "2026-12-09", "apres-midi", "soir")], "2026-12-09"),
    ];
    expect(textes).toEqual([
      "Absent aujourd'hui", "Absent jusqu'au ven. 11/12", "Absent jusqu'au ven. 11/12 matin", "Absent le matin", "Absent l'après-midi",
    ]);
    textes.forEach((t) => ORDRE_ABSENCES.forEach((k) => expect(t).not.toContain(NATURES_ABSENCE[k].label)));
    expect(occ([], "2026-12-09")).toBe("");
  });
});
