import {
  enMs, jourMq, heureMq, instantMq, ajouterJours, ajouterMois, lundiDe, jourSemaine,
  libelleJour, libelleJourLong, libelleMois, fmtDuree, ecartHorlogeMin, MINUTE,
} from "./tempsMq";
import {
  validerLieu, libelleLieu, heureRetenue, fusionner, depuisFile, analyser, etatPointage, boutonsActifs,
  oublisRecents, totalMinutes, alerteSemaine, ventilerSemaine, paques, ferie, plusLongBloc,
  NATURES, natureDe, libelleNature, segmentsJour, libelleSegments, finRequalifiee, motifFacultatif, MOTIF_MAX,
  lieuRequis, labelMotif, MOTIFS_DEROGATION, dejaPointe, dejaDansJournee, boutonsJournee,
} from "./calcul";

let n = 0;
// Pointage direct reçu par le serveur, téléphone à l'heure (5 s d'écart)
const app = (type, jour, hhmm, extra = {}) => {
  const ms = instantMq(jour, hhmm);
  return { id: `p${++n}`, type, source: "app", heureMs: ms, heureTelMs: ms - 5000, jour, ...extra };
};
// Pointage avec sa nature (debut, pause, reprise, fin) : le type en découle
const pt = (nature, jour, hhmm, extra = {}) => app(NATURES[nature].type, jour, hhmm, { nature, ...extra });
const J = "2026-12-14"; // lundi
const A = (jour, hhmm) => instantMq(jour, hhmm);
const etat = (docs, jour, hhmm) => etatPointage(analyser(docs, { maintenantMs: A(jour, hhmm) }), A(jour, hhmm));
const ligne = (j) => libelleSegments(segmentsJour(j.periodes));

describe("heure de Martinique (UTC-4)", () => {
  test("20:00 en Martinique = 00:00 UTC le lendemain, rangé au bon jour", () => {
    expect(jourMq(Date.UTC(2026, 11, 15, 0, 0))).toBe("2026-12-14");
    expect(jourMq(Date.UTC(2026, 11, 15, 3, 59))).toBe("2026-12-14");
    expect(jourMq(Date.UTC(2026, 11, 15, 4, 0))).toBe("2026-12-15");
    expect(instantMq("2026-12-14", "20:00")).toBe(Date.UTC(2026, 11, 15, 0, 0));
    expect(instantMq("2026-12-14", "25:00")).toBeNull();
  });
  test("affichage des heures et des jours", () => {
    expect(heureMq(Date.UTC(2026, 11, 14, 11, 42))).toBe("7:42");
    expect(libelleJour("2026-12-07")).toBe("lun. 7/12");
    expect(libelleJourLong("2026-12-08")).toBe("mardi 8/12");
    expect(libelleMois("2026-12")).toBe("décembre 2026");
  });
  test("semaines, jours et mois", () => {
    expect(lundiDe("2026-12-09")).toBe("2026-12-07");
    expect(lundiDe("2026-12-13")).toBe("2026-12-07");
    expect(lundiDe("2026-12-14")).toBe("2026-12-14");
    expect(jourSemaine("2026-12-13")).toBe(6);
    expect(ajouterJours("2026-12-31", 1)).toBe("2027-01-01");
    expect(ajouterMois("2026-12", 1)).toBe("2027-01");
    expect(ajouterMois("2027-01", -1)).toBe("2026-12");
  });
  test("durées arrondies seulement à l'affichage", () => {
    expect(fmtDuree(275)).toBe("4 h 35");
    expect(fmtDuree(420)).toBe("7 h");
    expect(fmtDuree(45)).toBe("45 min");
    expect(fmtDuree(473.4)).toBe("7 h 53");
  });
  test("écart d'horloge : en-tête Date seul, Age ignoré, aller-retour lent écarté", () => {
    const srv = Date.UTC(2026, 11, 9, 17, 20, 45);
    const date = new Date(srv).toUTCString();
    expect(ecartHorlogeMin(srv + 400, srv + 600, date)).toBe(0);
    expect(ecartHorlogeMin(srv + 5 * MINUTE, srv + 5 * MINUTE + 300, date)).toBe(5);
    expect(ecartHorlogeMin(srv - 15 * MINUTE, srv - 15 * MINUTE + 300, date)).toBe(-15);
    expect(ecartHorlogeMin(srv, srv + 6000, date)).toBeNull();
    expect(ecartHorlogeMin(srv, srv + 300, null)).toBeNull();
    expect(ecartHorlogeMin(srv, srv + 300, "n'importe quoi")).toBeNull();
  });
  test("conversion des instants", () => {
    expect(enMs({ toMillis: () => 5 })).toBe(5);
    expect(enMs({ seconds: 2, nanoseconds: 5e6 })).toBe(2005);
    expect(enMs(null)).toBeNull();
  });
});

describe("lieu du début et de la fin de journée", () => {
  test("un lieu est obligatoire, codes des deux dépôts", () => {
    expect(validerLieu({}).ok).toBe(false);
    expect(validerLieu({ lieu: "chantier" }).ok).toBe(false);
    expect(validerLieu({ lieu: "depot-dillon" }).ok).toBe(false);
    expect(validerLieu({ lieu: "depot-eucharis" }).ok).toBe(false);
    expect(validerLieu({ lieu: "depot-kerlys" })).toEqual({ ok: true, champs: { lieu: "depot-kerlys" } });
  });
  test("dépôt : seul le lieu est écrit", () => {
    expect(validerLieu({ lieu: "depot-dillon3000", motifDerogation: "cfa" })).toEqual({ ok: true, champs: { lieu: "depot-dillon3000" } });
  });
  test("dérogation (« Je ne suis pas au dépôt ») : motif obligatoire, dans la liste", () => {
    expect(validerLieu({ lieu: "derogation" }).ok).toBe(false);
    expect(validerLieu({ lieu: "derogation", motifDerogation: "plage" }).ok).toBe(false);
    expect(validerLieu({ lieu: "derogation", motifDerogation: "fournisseur", motifDerogationTexte: "x" }))
      .toEqual({ ok: true, champs: { lieu: "derogation", motifDerogation: "fournisseur" } });
  });
  test("motif « Autre » : texte de 3 à 200 caractères, sans espaces autour", () => {
    expect(validerLieu({ lieu: "derogation", motifDerogation: "autre", motifDerogationTexte: "  ab " }).ok).toBe(false);
    expect(validerLieu({ lieu: "derogation", motifDerogation: "autre", motifDerogationTexte: "a".repeat(201) }).ok).toBe(false);
    expect(validerLieu({ lieu: "derogation", motifDerogation: "autre", motifDerogationTexte: " rdv banque " }).champs)
      .toEqual({ lieu: "derogation", motifDerogation: "autre", motifDerogationTexte: "rdv banque" });
  });
  test("motif libre (oubli, ajout de l'admin) : facultatif, sans espaces autour, 300 caractères au plus", () => {
    expect(motifFacultatif(undefined)).toBe("");
    expect(motifFacultatif("   ")).toBe("");
    expect(motifFacultatif(" batterie vide ")).toBe("batterie vide");
    expect(MOTIF_MAX).toBe(300);
    expect(motifFacultatif("a".repeat(400))).toBe("a".repeat(300));
    // en caractères, comme size() des règles : un emoji compte pour un
    expect(motifFacultatif("😀".repeat(301))).toBe("😀".repeat(300));
  });
  test("libellés", () => {
    expect(libelleLieu({ lieu: "depot-kerlys" })).toBe("Dépôt Kerlys");
    expect(libelleLieu({ lieu: "depot-dillon3000" })).toBe("Dépôt Dillon 3000");
    expect(libelleLieu({ lieu: "derogation", motifDerogation: "chantier" })).toBe("Dérogation : Départ direct chantier");
    expect(libelleLieu({ lieu: "derogation", motifDerogation: "autre", motifDerogationTexte: "médecin" })).toBe("Dérogation : médecin");
    expect(libelleLieu({})).toBe("");
    // Fin de journée : libellés de fin, mêmes codes
    expect(libelleLieu({ type: "sortie", nature: "fin", lieu: "derogation", motifDerogation: "chantier" })).toBe("Dérogation : Fin sur un chantier");
    expect(libelleLieu({ type: "sortie", nature: "fin", lieu: "derogation", motifDerogation: "cfa" })).toBe("Dérogation : CFA");
    expect(libelleLieu({ type: "entree", nature: "debut", lieu: "derogation", motifDerogation: "chantier" })).toBe("Dérogation : Départ direct chantier");
    expect(MOTIFS_DEROGATION.map((m) => labelMotif(m, "fin"))).toEqual(["Fin sur un chantier", "CFA", "Fournisseur", "Autre"]);
    expect(MOTIFS_DEROGATION.map((m) => m.code)).toEqual(["chantier", "cfa", "fournisseur", "autre"]);
  });
  test("lieu demandé au début et à la fin de journée, jamais pour une pause ni une fin de pause", () => {
    expect(["debut", "pause", "reprise", "fin", "", undefined].map(lieuRequis)).toEqual([true, false, false, true, false, false]);
  });
});

describe("nature des pointages", () => {
  test("nature cohérente avec le type, sinon inconnue", () => {
    expect(natureDe({ type: "entree", nature: "debut" })).toBe("debut");
    expect(natureDe({ type: "entree", nature: "reprise" })).toBe("reprise");
    expect(natureDe({ type: "sortie", nature: "pause" })).toBe("pause");
    expect(natureDe({ type: "sortie", nature: "debut" })).toBeNull();
    expect(natureDe({ type: "sortie" })).toBeNull();
  });
  test("libellés, anciens pointages compris", () => {
    expect(libelleNature({ type: "entree", nature: "debut" })).toBe("début de journée");
    expect(libelleNature({ type: "entree", nature: "reprise" })).toBe("fin de pause");
    expect(libelleNature({ type: "sortie", nature: "fin" })).toBe("fin de journée");
    expect(libelleNature({ type: "entree" })).toBe("début");
    expect(libelleNature({ type: "sortie" })).toBe("arrêt");
  });
});

describe("heure retenue", () => {
  const s = A(J, "7:42");
  test("heure du serveur par défaut", () => {
    expect(heureRetenue({ source: "app", heureMs: s, heureTelMs: s - 30000 })).toEqual({ ms: s, badge: null });
  });
  test("téléphone plus de 10 min en arrière : heure du téléphone, envoyé en retard", () => {
    expect(heureRetenue({ source: "app", heureMs: s, heureTelMs: s - 15 * MINUTE })).toEqual({ ms: s - 15 * MINUTE, badge: "retard" });
    expect(heureRetenue({ source: "app", heureMs: s, heureTelMs: s - 9 * MINUTE }).ms).toBe(s);
  });
  test("un téléphone en avance ne compte jamais", () => {
    expect(heureRetenue({ source: "app", heureMs: s, heureTelMs: s + 30 * MINUTE }).ms).toBe(s);
  });
  test("en attente de réseau, déclaré, admin", () => {
    expect(heureRetenue(depuisFile({ source: "app", heureTelMs: s }))).toEqual({ ms: s, badge: null });
    expect(heureRetenue({ source: "oubli", heureMs: s })).toEqual({ ms: s, badge: "declare" });
    expect(heureRetenue({ source: "admin", heureMs: s })).toEqual({ ms: s, badge: "admin" });
  });
  test("fusion : le serveur l'emporte sur la file", () => {
    const r = fusionner([{ id: "a", source: "app" }], [depuisFile({ id: "a" }), depuisFile({ id: "b" })]);
    expect(r.map((d) => [d.id, !!d.enAttente])).toEqual([["a", false], ["b", true]]);
  });
});

describe("périodes et totaux", () => {
  const journee = () => [
    pt("debut", J, "7:42", { lieu: "depot-kerlys" }), pt("pause", J, "12:05"),
    pt("reprise", J, "12:40"), pt("fin", J, "16:10"),
  ];
  test("une journée : 7:42–16:10, pause 12:05–12:40 = 7 h 53", () => {
    const a = analyser(journee(), { maintenantMs: A(J, "18:00") });
    const j = a.jours.get(J);
    expect(j.periodes).toHaveLength(2);
    expect(Math.round(j.minutes)).toBe(473);
    expect(fmtDuree(j.minutes)).toBe("7 h 53");
    expect(ligne(j)).toBe("7:42–16:10, pause 12:05–12:40");
    expect(libelleLieu(j.premiereEntree)).toBe("Dépôt Kerlys");
    expect(a.anomalies).toEqual([]);
    expect(etatPointage(a, A(J, "18:00"))).toMatchObject({ etat: "hors-poste", dejaCommence: true });
  });
  test("pointages anciens sans nature : même calcul, une sortie vaut une pause", () => {
    const d = [app("entree", J, "7:42", { lieu: "depot-kerlys" }), app("sortie", J, "12:05"), app("entree", J, "12:40"), app("sortie", J, "16:10")];
    const a = analyser(d, { maintenantMs: A("2026-12-15", "8:00") });
    const j = a.jours.get(J);
    expect(Math.round(j.minutes)).toBe(473);
    expect(a.anomalies).toEqual([]);
    expect(ligne(j)).toBe("7:42–16:10, pause 12:05–12:40");
    expect(j.pointages.map((p) => p.nature)).toEqual([null, null, null, null]);
    // le soir même, la dernière sortie ancienne se lit comme une pause : « Fin de journée » la requalifie
    expect(etat(d, J, "18:00")).toMatchObject({ etat: "en-pause", depuisMs: A(J, "16:10") });
    const fin = analyser([...d, pt("fin", J, "18:00")], { maintenantMs: A(J, "18:05") });
    expect(Math.round(fin.jours.get(J).minutes)).toBe(473);
    expect(fin.anomalies).toEqual([]);
    expect(etatPointage(fin, A(J, "18:05")).etat).toBe("hors-poste");
  });
  test("pointages anciens et nouveaux mêlés le même jour", () => {
    const d = [app("entree", J, "7:00", { lieu: "depot-kerlys" }), app("sortie", J, "12:00"), pt("reprise", J, "13:00"), pt("fin", J, "16:00")];
    const a = analyser(d, { maintenantMs: A(J, "17:00") });
    expect(Math.round(a.jours.get(J).minutes)).toBe(480);
    expect(ligne(a.jours.get(J))).toBe("7:00–16:00, pause 12:00–13:00");
    expect(a.anomalies).toEqual([]);
  });
  test("pause puis « Fin de journée » pendant la pause : la journée s'arrête au début de la pause", () => {
    const d = [pt("debut", J, "7:00", { lieu: "depot-dillon3000" }), pt("pause", J, "12:05"), pt("fin", J, "12:40")];
    const a = analyser(d, { maintenantMs: A(J, "13:00") });
    const j = a.jours.get(J);
    expect(Math.round(j.minutes)).toBe(305);
    expect(a.anomalies).toEqual([]);
    expect(j.periodes).toHaveLength(1);
    expect(j.periodes[0].requalifiee.ms).toBe(A(J, "12:40"));
    expect(ligne(j)).toBe("7:00–12:05");
    expect(etatPointage(a, A(J, "13:00"))).toMatchObject({ etat: "hors-poste", dejaCommence: true });
    // appui rapide : pause puis fin de journée dans la même minute, ce n'est pas un doublon
    const vite = analyser([pt("debut", J, "7:00"), pt("pause", J, "12:05"), pt("fin", J, "12:06")], { maintenantMs: A(J, "13:00") });
    expect(vite.anomalies).toEqual([]);
    expect(etatPointage(vite, A(J, "13:00")).etat).toBe("hors-poste");
  });
  test("« Fin de journée » oubliée pendant la pause, déclarée le soir : rien d'ajouté", () => {
    const d = [pt("debut", J, "7:00"), pt("pause", J, "12:00"),
      { id: "o-fin", type: "sortie", nature: "fin", source: "oubli", heureMs: A(J, "17:00"), jour: J, motif: "oubli" }];
    const a = analyser(d, { maintenantMs: A("2026-12-15", "7:00") });
    expect(Math.round(a.jours.get(J).minutes)).toBe(300);
    expect(a.anomalies).toEqual([]);
  });
  test("une pause d'hier laissée ouverte : ce matin, on recommence, et la pause est signalée", () => {
    const mardi = "2026-12-15";
    const d = [pt("debut", J, "7:00"), pt("pause", J, "12:00")];
    const midi = analyser(d, { maintenantMs: A(J, "15:00") });
    expect(etatPointage(midi, A(J, "15:00"))).toMatchObject({ etat: "en-pause", depuisMs: A(J, "12:00") });
    expect(midi.anomalies).toEqual([]);   // pause en cours : rien à signaler
    expect(etat(d, mardi, "7:00")).toEqual({ etat: "hors-poste", dejaCommence: false });
    const matin = analyser(d, { maintenantMs: A(mardi, "7:30") });
    expect(Math.round(matin.jours.get(J).minutes)).toBe(300);   // aucune minute ajoutée
    expect(matin.anomalies.map((x) => [x.type, x.jour, heureMq(x.ms)])).toEqual([["pause-non-close", J, "12:00"]]);
    expect(oublisRecents(matin, A(mardi, "7:30")).map((x) => [x.type, x.jour])).toEqual([["pause-non-close", J]]);
    // le lendemain, un nouveau début de journée ne ferme pas la pause de la veille
    const suite = analyser([...d, pt("debut", mardi, "7:00"), pt("fin", mardi, "12:00")], { maintenantMs: A(mardi, "13:00") });
    expect(suite.anomalies.map((x) => [x.type, x.jour])).toEqual([["pause-non-close", J]]);
    // une « fin » déclarée le lendemain, loin de la pause, reste une anomalie
    const loin = analyser([...d, { id: "o2", type: "sortie", nature: "fin", source: "oubli", heureMs: A(mardi, "12:00"), jour: mardi, motif: "x" }],
      { maintenantMs: A(mardi, "13:00") });
    expect(loin.anomalies.map((x) => [x.type, x.jour])).toEqual([["pause-non-close", J], ["sortie-sans-entree", mardi]]);
  });
  test("pause close : fin de pause, fin de journée, ou nouveau début déclaré le même jour", () => {
    const mardi = "2026-12-15";
    const lendemain = { maintenantMs: A(mardi, "8:00") };
    expect(analyser([pt("debut", J, "7:00"), pt("pause", J, "12:00"), pt("reprise", J, "13:00"), pt("fin", J, "16:00")], lendemain).anomalies).toEqual([]);
    expect(analyser([pt("debut", J, "7:00"), pt("pause", J, "12:00"), pt("fin", J, "16:00")], lendemain).anomalies).toEqual([]);
    const redemarre = analyser([pt("debut", J, "7:00"), pt("pause", J, "12:00"), pt("debut", J, "13:00"), pt("fin", J, "16:00")], lendemain);
    expect(redemarre.anomalies).toEqual([]);
    expect(Math.round(redemarre.jours.get(J).minutes)).toBe(480);
    // pointages anciens sans nature : la dernière sortie du jour n'est pas une pause oubliée
    expect(analyser([app("entree", J, "7:00"), app("sortie", J, "12:00")], lendemain).anomalies).toEqual([]);
  });
  test("« Fin de journée » déclarée après une pause sans fin de pause : journée arrêtée au début de la pause", () => {
    const d = [pt("debut", J, "7:00"), pt("pause", J, "12:05")];
    expect(finRequalifiee(d, A(J, "16:10"), A(J, "17:00"))).toBe(A(J, "12:05"));
    expect(finRequalifiee([...d, pt("reprise", J, "12:40")], A(J, "16:10"), A(J, "17:00"))).toBeNull();
    expect(finRequalifiee([pt("debut", J, "7:00")], A(J, "16:10"), A(J, "17:00"))).toBeNull();
    expect(finRequalifiee(d, A("2026-12-15", "12:00"), A("2026-12-15", "13:00"))).toBeNull();   // trop loin : anomalie, pas requalifiée
  });
  // Anciennes données (avant l'unicité du 09/12/2026) : deux débuts le même jour restent lisibles
  test("données anciennes : nouveau « Début de journée » après une fin de journée, le même jour, sans lieu", () => {
    const d = [pt("debut", J, "7:00", { lieu: "depot-kerlys" }), pt("fin", J, "12:00")];
    expect(etat(d, J, "13:00")).toEqual({ etat: "hors-poste", dejaCommence: true });
    d.push(pt("debut", J, "14:00"));
    const a = analyser(d, { maintenantMs: A(J, "15:00") });
    expect(a.anomalies).toEqual([]);
    expect(etatPointage(a, A(J, "15:00"))).toMatchObject({ etat: "en-poste", dejaCommence: true });
    expect(ligne(a.jours.get(J))).toBe("7:00–12:00 · 14:00–en cours");
    d.push(pt("pause", J, "15:30"), pt("reprise", J, "15:45"), pt("fin", J, "17:00"));
    const soir = analyser(d, { maintenantMs: A(J, "18:00") });
    expect(Math.round(soir.jours.get(J).minutes)).toBe(300 + 165);
    expect(ligne(soir.jours.get(J))).toBe("7:00–12:00 · 14:00–17:00, pause 15:30–15:45");
    expect(libelleLieu(soir.jours.get(J).premiereEntree)).toBe("Dépôt Kerlys");
  });
  test("état et boutons actifs", () => {
    expect(etatPointage(analyser([], {}), A(J, "7:00"))).toEqual({ etat: "hors-poste", dejaCommence: false });
    expect(etat([pt("debut", J, "7:00")], J, "9:00")).toMatchObject({ etat: "en-poste", depuisMs: A(J, "7:00") });
    expect(etat([pt("debut", J, "7:00"), pt("pause", J, "12:00")], J, "12:30").etat).toBe("en-pause");
    expect(boutonsActifs("hors-poste")).toEqual({ debut: true, pause: false, reprise: false, fin: false });
    expect(boutonsActifs("en-poste")).toEqual({ debut: false, pause: true, reprise: false, fin: true });
    expect(boutonsActifs("en-pause")).toEqual({ debut: false, pause: false, reprise: true, fin: true });
    expect(libelleSegments(segmentsJour(analyser([pt("debut", J, "7:00"), pt("pause", J, "12:05")], { maintenantMs: A(J, "12:30") })
      .jours.get(J).periodes), true)).toBe("7:00–12:05, en pause");
  });
  test("pointage annulé : ignoré dans le calcul, gardé barré", () => {
    const d = journee();
    d.push({ id: "annul-x", type: "annulation", annule: d[3].id, motif: "erreur de saisie", jour: J });
    const a = analyser(d, { maintenantMs: A("2026-12-15", "8:00") });
    const j = a.jours.get(J);
    expect(j.pointages.find((p) => p.annule).motifAnnulation).toBe("erreur de saisie");
    expect(Math.round(j.minutes)).toBe(263);
    expect(j.anomalies.map((x) => x.type)).toEqual(["non-close"]);
  });
  test("doublon à moins de 2 min : ignoré et signalé", () => {
    const d = [pt("debut", J, "7:00"), pt("debut", J, "7:01"), pt("pause", J, "12:00")];
    const a = analyser(d, { maintenantMs: A(J, "13:00") });
    expect(a.anomalies.map((x) => x.type)).toEqual(["doublon"]);
    expect(Math.round(a.jours.get(J).minutes)).toBe(300);
    const ancien = analyser([app("entree", J, "7:00"), app("entree", J, "7:01"), app("sortie", J, "12:00")], { maintenantMs: A(J, "13:00") });
    expect(ancien.anomalies.map((x) => x.type)).toEqual(["doublon"]);
  });
  test("une période qui passe minuit reste au jour de son début", () => {
    const d = [pt("debut", J, "20:00"), pt("fin", "2026-12-15", "1:00")];
    const a = analyser(d, { maintenantMs: A("2026-12-15", "9:00") });
    expect(Math.round(a.jours.get(J).minutes)).toBe(300);
    expect(a.jours.get("2026-12-15").minutes).toBe(0);
  });
  test("en poste : la période en cours compte jusqu'à maintenant", () => {
    const a = analyser([pt("debut", J, "7:00")], { maintenantMs: A(J, "11:30") });
    expect(a.enCours).not.toBeNull();
    expect(Math.round(a.jours.get(J).minutes)).toBe(270);
    expect(etatPointage(a, A(J, "11:30")).etat).toBe("en-poste");
  });
  test("fin oubliée la veille : signalée, et la journée suivante recommence", () => {
    const veille = "2026-12-13";
    const d = [pt("debut", veille, "13:00"), pt("debut", J, "7:00"), pt("fin", J, "12:00")];
    const a = analyser(d, { maintenantMs: A(J, "12:30") });
    expect(oublisRecents(a, A(J, "12:30")).map((x) => [x.type, x.jour])).toEqual([["non-close", veille]]);
    expect(Math.round(a.jours.get(J).minutes)).toBe(300);
    expect(etat([pt("debut", veille, "13:00")], J, "7:00")).toEqual({ etat: "hors-poste", dejaCommence: false });
  });
  test("travail de nuit : 22:00 → 5:00 le lendemain reste une seule période, pause de nuit comprise", () => {
    const mardi = "2026-12-15";
    const d = [pt("debut", J, "22:00"), pt("fin", mardi, "5:00")];
    const a = analyser(d, { maintenantMs: A(mardi, "9:00") });
    expect(a.anomalies).toEqual([]);
    expect(Math.round(a.jours.get(J).minutes)).toBe(420);
    const nuit = [pt("debut", J, "22:00"), pt("pause", J, "23:30")];
    expect(etat(nuit, mardi, "0:30").etat).toBe("en-pause");
    const fin = analyser([...nuit, pt("fin", mardi, "0:30")], { maintenantMs: A(mardi, "0:35") });
    expect(fin.anomalies).toEqual([]);
    expect(Math.round(fin.jours.get(J).minutes)).toBe(90);
    // fin de pause après minuit : ce n'est pas le début de mardi, le lieu sera demandé au matin
    const reprise = [...nuit, pt("reprise", mardi, "0:30"), pt("fin", mardi, "4:00")];
    expect(etat(reprise, mardi, "8:00")).toEqual({ etat: "hors-poste", dejaCommence: false });
    expect(etat([...reprise, pt("debut", mardi, "8:00", { lieu: "depot-kerlys" })], mardi, "9:00").dejaCommence).toBe(true);
  });
  test("travail de nuit : la fin de pause après minuit continue la nuit de la veille", () => {
    const mardi = "2026-12-15";
    const nuit = [pt("debut", J, "22:00"), pt("pause", J, "23:30"), pt("reprise", mardi, "0:30")];
    const deuxHeures = analyser(nuit, { maintenantMs: A(mardi, "2:00") });
    expect(deuxHeures.enCours.jour).toBe(J);
    expect(etatPointage(deuxHeures, A(mardi, "2:00")).etat).toBe("en-poste");
    expect(Math.round(deuxHeures.jours.get(J).minutes)).toBe(90 + 90);
    const d = [...nuit, pt("fin", mardi, "4:00"), pt("debut", mardi, "16:00", { lieu: "depot-kerlys" }), pt("fin", mardi, "23:00")];
    const a = analyser(d, { maintenantMs: A("2026-12-16", "8:00") });
    expect(a.anomalies).toEqual([]);
    expect(ligne(a.jours.get(J))).toBe("22:00–4:00, pause 23:30–0:30");
    expect(Math.round(a.jours.get(J).minutes)).toBe(300);
    expect(Math.round(a.jours.get(mardi).minutes)).toBe(420);
    expect(a.jours.get(J).alertes).toEqual([]);
    expect(a.jours.get(mardi).alertes).toEqual(["6 h sans pause de 20 min"]);   // 12 h de repos (4:00 → 16:00), 7 h de travail
    expect(libelleLieu(a.jours.get(mardi).premiereEntree)).toBe("Dépôt Kerlys");
    // fin de journée oubliée après la reprise de nuit : à 7:00, on recommence
    expect(etat(nuit, mardi, "7:00")).toEqual({ etat: "hors-poste", dejaCommence: false });
    const matin = analyser([...nuit, pt("debut", mardi, "7:00"), pt("fin", mardi, "12:00")], { maintenantMs: A(mardi, "13:00") });
    expect(matin.anomalies.map((x) => [x.type, x.jour, heureMq(x.ms)])).toEqual([["non-close", J, "0:30"]]);
    expect(oublisRecents(matin, A(mardi, "13:00")).map((x) => [x.type, x.jour])).toEqual([["non-close", J]]);
    expect(Math.round(matin.jours.get(mardi).minutes)).toBe(300);
    // pause après minuit d'une nuit commencée la veille : en cours jusqu'à 6:00, puis signalée
    const tard = [pt("debut", J, "22:00"), pt("pause", mardi, "2:00")];
    expect(etat(tard, mardi, "3:00").etat).toBe("en-pause");
    const sept = analyser(tard, { maintenantMs: A(mardi, "7:00") });
    expect(etatPointage(sept, A(mardi, "7:00")).etat).toBe("hors-poste");
    expect(sept.anomalies.map((x) => [x.type, x.jour])).toEqual([["pause-non-close", J]]);
  });
  test("fin oubliée lundi, fin déclarée mardi midi : pas de période de 29 h", () => {
    const mardi = "2026-12-15";
    const d = [pt("debut", J, "7:00"), { id: "o1", type: "sortie", nature: "fin", source: "oubli", heureMs: A(mardi, "12:00"), jour: mardi, motif: "oubli" }];
    const a = analyser(d, { maintenantMs: A(mardi, "12:30") });
    expect(a.anomalies.map((x) => [x.type, x.jour])).toEqual([["non-close", J], ["sortie-sans-entree", mardi]]);
    expect(a.jours.get(J).minutes).toBe(0);
    expect(a.jours.get(J).alertes).toEqual([]);
    expect(oublisRecents(a, A(mardi, "12:30")).map((x) => [x.type, x.jour])).toEqual([["non-close", J]]);
  });
  test("reprise du soir oubliée : le lendemain à 7:00, on recommence", () => {
    const mardi = "2026-12-15";
    const d = [pt("debut", J, "7:00"), pt("pause", J, "12:00"), pt("reprise", J, "21:30")];
    const matin = analyser(d, { maintenantMs: A(mardi, "7:00") });
    expect(matin.enCours).toBeNull();
    expect(etatPointage(matin, A(mardi, "7:00"))).toEqual({ etat: "hors-poste", dejaCommence: false });
    expect(oublisRecents(matin, A(mardi, "7:00")).map((x) => [x.type, x.jour, heureMq(x.ms)])).toEqual([["non-close", J, "21:30"]]);
    expect(Math.round(matin.jours.get(J).minutes)).toBe(300);
    expect(etat(d, mardi, "5:00").etat).toBe("en-poste");
  });
  test("sortie sans entrée", () => {
    const a = analyser([pt("fin", J, "17:00")], { maintenantMs: A(J, "18:00") });
    expect(a.anomalies.map((x) => x.type)).toEqual(["sortie-sans-entree"]);
    const deuxPauses = analyser([pt("debut", J, "7:00"), pt("pause", J, "10:00"), pt("pause", J, "11:00")], { maintenantMs: A(J, "18:00") });
    expect(deuxPauses.anomalies.map((x) => x.type)).toEqual(["sortie-sans-entree"]);
  });
  test("total de la semaine", () => {
    const d = [];
    for (let i = 0; i < 5; i++) {
      const jour = ajouterJours(J, i);
      d.push(pt("debut", jour, "7:00"), pt("pause", jour, "12:00"), pt("reprise", jour, "13:00"), pt("fin", jour, "16:00"));
    }
    const a = analyser(d, { maintenantMs: A("2026-12-19", "10:00") });
    expect(totalMinutes(a.jours, J, ajouterJours(J, 6))).toBe(40 * 60);
    expect(totalMinutes(a.jours, J, J)).toBe(8 * 60);
  });
});

describe("alertes douces", () => {
  test("10 h dépassées et 6 h sans pause de 20 min", () => {
    const a = analyser([app("entree", J, "7:00"), app("sortie", J, "17:30")], { maintenantMs: A(J, "18:00") });
    expect(a.jours.get(J).alertes).toEqual(["10 h dépassées", "6 h sans pause de 20 min"]);
  });
  test("une pause de moins de 20 min ne coupe pas le bloc", () => {
    const p = (d, f) => ({ debutMs: A(J, d), finMs: A(J, f) });
    expect(plusLongBloc([p("7:00", "12:00"), p("12:10", "14:00")], 20 * MINUTE)).toBe(7 * 60 * MINUTE);
    expect(plusLongBloc([p("7:00", "12:00"), p("12:30", "14:00")], 20 * MINUTE)).toBe(5 * 60 * MINUTE);
  });
  test("repos de 11 h non respecté", () => {
    const d = [app("entree", J, "14:00"), app("sortie", J, "22:00"), app("entree", "2026-12-15", "6:00"), app("sortie", "2026-12-15", "9:00")];
    const a = analyser(d, { maintenantMs: A("2026-12-15", "10:00") });
    expect(a.jours.get("2026-12-15").alertes).toEqual(["Repos de 11 h non respecté"]);
    expect(a.jours.get(J).alertes).toEqual(["6 h sans pause de 20 min"]);
  });
  test("seuils du salarié mineur", () => {
    const a = analyser([app("entree", J, "7:00"), app("sortie", J, "15:30")], { maintenantMs: A(J, "18:00"), mineur: true });
    expect(a.jours.get(J).alertes).toEqual(["8 h dépassées", "4 h 30 sans pause de 30 min"]);
    expect(alerteSemaine(49 * 60)).toBe("Plus de 48 h cette semaine");
    expect(alerteSemaine(36 * 60, true)).toBe("Plus de 35 h cette semaine");
    expect(alerteSemaine(36 * 60)).toBe("");
  });
});

describe("semaine : heures sup et complémentaires (indicatif)", () => {
  test("au-delà de 35 h : 8 h à 25 %, puis 50 %", () => {
    expect(ventilerSemaine(38 * 60 + 10, 35)).toMatchObject({ sup: 190, sup25: 190, sup50: 0, compl: 0 });
    expect(ventilerSemaine(45 * 60, 35)).toMatchObject({ sup: 600, sup25: 480, sup50: 120 });
  });
  test("contrat de 39 h : 4 h sup prévues au contrat", () => {
    expect(ventilerSemaine(39 * 60, 39)).toMatchObject({ sup: 240, supPrevuesContrat: 240 });
  });
  test("temps partiel : complémentaires à 10 % jusqu'au dixième du contrat", () => {
    expect(ventilerSemaine(26 * 60, 24)).toMatchObject({ compl: 120, compl10: 120, compl25: 0 });
    expect(ventilerSemaine(30 * 60, 24)).toMatchObject({ compl: 360, compl10: 144, compl25: 216 });
  });
});

describe("jours fériés", () => {
  test("Pâques et fêtes mobiles", () => {
    expect(paques(2026)).toBe("2026-04-05");
    expect(paques(2027)).toBe("2027-03-28");
    expect(ferie("2027-03-29")).toBe("Lundi de Pâques");
    expect(ferie("2026-05-14")).toBe("Ascension");
  });
  test("22 mai en Martinique, jour ordinaire", () => {
    expect(ferie("2027-05-22")).toBe("Abolition de l'esclavage");
    expect(ferie("2026-12-09")).toBe("");
  });
});

// Décision du 09/12/2026 : un seul début et une seule fin de journée par journée
describe("un seul début et une seule fin par journée", () => {
  const mardi = "2026-12-15";
  const boutons = (docs, jour, hhmm) => {
    const now = A(jour, hhmm);
    const a = analyser(docs, { maintenantMs: now });
    const b = boutonsJournee(a, etatPointage(a, now), now);
    return { debut: b.debut, pause: b.pause, reprise: b.reprise, fin: b.fin, debutPris: b.debutPris && heureMq(b.debutPris.ms),
      finPrise: b.finPrise && heureMq(b.finPrise.ms) };
  };
  test("journée terminée : plus de début jusqu'au lendemain", () => {
    const d = [pt("debut", J, "7:00", { lieu: "depot-kerlys" }), pt("fin", J, "16:00", { lieu: "depot-kerlys" })];
    expect(boutons([], J, "7:00")).toMatchObject({ debut: true, debutPris: null });
    expect(boutons(d.slice(0, 1), J, "9:00")).toMatchObject({ debut: false, pause: true, fin: true, finPrise: null });
    expect(boutons(d, J, "17:00")).toEqual({ debut: false, pause: false, reprise: false, fin: false, debutPris: "7:00", finPrise: null });
    expect(boutons(d, mardi, "7:00")).toMatchObject({ debut: true, debutPris: null });
    // Fin de journée pendant la pause (requalifiée) : journée terminée aussi
    expect(boutons([d[0], pt("pause", J, "12:00"), pt("fin", J, "12:30")], J, "14:00")).toMatchObject({ debut: false, debutPris: "7:00" });
  });
  test("un début annulé ne compte pas", () => {
    const d = [pt("debut", J, "7:00", { id: "d7", lieu: "depot-kerlys" }),
      { id: "annul-d7", type: "annulation", annule: "d7", jour: J, motif: "pointé par erreur" }];
    expect(boutons(d, J, "8:00")).toMatchObject({ debut: true, debutPris: null });
    expect(dejaPointe(analyser(d, { maintenantMs: A(J, "8:00") }), J, "debut")).toBeNull();
  });
  test("nuit : la fin d'après minuit ferme la veille, un nouveau début ouvre aujourd'hui", () => {
    const d = [pt("debut", J, "20:00", { lieu: "depot-kerlys" }), pt("fin", mardi, "4:10", { lieu: "depot-kerlys" })];
    const a = analyser(d, { maintenantMs: A(mardi, "5:00") });
    expect(dejaPointe(a, J, "fin").ms).toBe(A(mardi, "4:10"));
    expect(dejaPointe(a, mardi, "fin")).toBeNull();
    expect(boutons(d, mardi, "5:00")).toMatchObject({ debut: true, debutPris: null });
    // Nuit en cours : la fin est permise (pas encore de fin dans la journée de la veille)
    expect(boutons(d.slice(0, 1), mardi, "2:00")).toMatchObject({ debut: false, fin: true, finPrise: null });
  });
  test("journée rouverte par une fin de pause après sa fin : pas de 2e « Fin de journée »", () => {
    const d = [pt("debut", J, "7:00", { lieu: "depot-kerlys" }), pt("fin", J, "12:00", { lieu: "depot-kerlys" }), pt("reprise", J, "13:00")];
    expect(boutons(d, J, "15:00")).toMatchObject({ pause: true, fin: false, finPrise: "12:00", debut: false });
  });
  test("cas rare : début sans fin, hors poste (pause expirée…) : pas de 2e début, le bureau corrige", () => {
    const a = analyser([pt("debut", J, "7:00", { lieu: "depot-kerlys" })], { maintenantMs: A(J, "15:00") });
    const b = boutonsJournee(a, { etat: "hors-poste", dejaCommence: true }, A(J, "15:00"));
    expect(b).toMatchObject({ debut: false, pause: false, reprise: false, fin: false });
    expect(heureMq(b.debutPris.ms)).toBe("7:00");
  });
  test("déclaration ou ajout : la journée où tomberait le pointage a-t-elle déjà le sien ?", () => {
    const d = [pt("debut", J, "7:00", { id: "d7", lieu: "depot-kerlys" }), pt("pause", J, "12:00"), pt("fin", J, "16:00", { id: "f16" })];
    const opt = { maintenantMs: A(J, "18:00") };
    expect(dejaDansJournee(d, "debut", A(J, "6:00"), opt)).toMatchObject({ jour: J, pointage: { id: "d7" } });
    expect(dejaDansJournee(d, "fin", A(J, "17:00"), opt)).toMatchObject({ jour: J, pointage: { id: "f16" } });
    expect(dejaDansJournee(d, "fin", A(J, "17:00"), { ...opt, ignorerId: "f16" })).toBeNull();
    expect(dejaDansJournee(d, "pause", A(J, "13:00"), opt)).toBeNull();
    expect(dejaDansJournee(d, "reprise", A(J, "13:00"), opt)).toBeNull();
    expect(dejaDansJournee(d, "debut", A(mardi, "7:00"), { maintenantMs: A(mardi, "8:00") })).toBeNull();
    expect(dejaDansJournee(d, "debut", NaN, opt)).toBeNull();
  });
});
