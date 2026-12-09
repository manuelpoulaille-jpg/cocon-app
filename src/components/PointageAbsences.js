import React, { useEffect, useState } from "react";
import { ajouterJours, jourMq, libelleJour, libelleMois } from "../pointage/tempsMq";
import {
  NATURES_ABSENCE, ORDRE_ABSENCES, AIDE_ABSENCE, SAISIE_ABSENCE_VIDE, NOTE_MAX, FENETRE_JOURS, jourValide, jourOuvre,
  jusquaVendredi, parts, absencesDuJour, occupationDuJour, joursOuvresAbsence, saisieVersChamps, saisieDepuisAbsence,
  prolongation, avecDates, choixDu, moisDeLaPeriode, validerAbsence, idPlanning, versPlanning, nomPlanning, libellePeriode,
  libelleAbsence, libellePartie, libelleJoursOuvres, fmtJours,
} from "../pointage/absences";
import { auteur, horodatage, bonsPendantAbsence, indispoDuJour, motifAdminOk, MOTIF_ADMIN_MIN, MOTIF_MAX } from "../pointage/decompte";

// Absences RH (congés, arrêt maladie, absence justifiée, absence injustifiée) : saisie et lecture
// par l'admin seul, dans RH › Pointage. Ni le salarié ni l'équipe ne les voient ; le planning
// ne reçoit, pour un technicien, qu'une copie au motif neutre « Absent ». Rien n'est effacé :
// une erreur s'annule (barrée, avec le motif) ; « Corriger » annule et remplace en une écriture.
//
// ctx (préparé par PointageAdmin) : { s (salarié), toutes, actives (preparerAbsences), indispos
// (avec leur id), salaries, bons, moisBons (mois dont les bons sont lus), lireBons(mois[]),
// analyse, actions: { noter, annuler, corriger }, messageErreur, envoi (une écriture d'absence est
// en cours : rien d'autre ne s'enregistre, rien ne se ferme) }

export const CSS_ABSENCES = `
.pa-b-conges{background:${NATURES_ABSENCE.conges.fond};color:${NATURES_ABSENCE.conges.texte}}
.pa-b-maladie{background:${NATURES_ABSENCE.maladie.fond};color:${NATURES_ABSENCE.maladie.texte}}
.pa-b-justifiee{background:${NATURES_ABSENCE.justifiee.fond};color:${NATURES_ABSENCE.justifiee.texte}}
.pa-b-injustifiee{background:${NATURES_ABSENCE.injustifiee.fond};color:${NATURES_ABSENCE.injustifiee.texte}}
.pa-b-absence{background:#e3edfb;color:#2E6FD8}
.pa-types{display:grid;grid-template-columns:1fr 1fr;gap:8px}
.pa-type{min-height:44px;font-size:14px}
.pa-jour.abs{background:#f3f6fb}
.pa-barre{text-decoration:line-through;color:#888}
.pa-avert{background:#fff4e5;border:0.5px solid #f3c48b;color:#8a4b0f;border-radius:8px;padding:7px 10px;font-size:12px;margin:8px 0 0}
.pa-case{display:flex;gap:8px;align-items:center;font-size:13px;margin:6px 0 0;cursor:pointer}
`;

export const BadgeAbsence = ({ nature, partie }) => (
  <span className={`pa-badge pa-b-${nature}`}>{NATURES_ABSENCE[nature]?.label}{partie ? ` ${partie}` : ""}</span>
);

const copieAuPlanning = (ctx, a) => (ctx.indispos || []).some((i) => i.id === idPlanning(a.id));
const technicien = (s) => s && s.role === "technicien";

// ── Ligne d'une absence ──────────────────────────────────────────────────────
// plage : { premier, dernier, mois } du mois affiché (« dont 3 j en décembre »), facultatif.
// partie : « (journée) », « (matin) », « (après-midi) » dans le détail d'un jour.
export function LigneAbsence({ ctx, a, plage = null, partie = "", boutons = true, onAction, children }) {
  const qui = (par) => auteur(par, ctx.salaries);
  if (a.annulee) {
    const remplacante = a.remplaceePar ? ctx.toutes.find((x) => x.id === a.remplaceePar) : null;
    return (
      <div className="pa-pt annule">
        <div>
          <b className="pa-barre">{a.label} · {libellePeriode(a)}{partie ? ` ${partie}` : ""}</b>{" "}
          <span className="pa-badge pa-b-annule">annulée</span>
        </div>
        <div className="pa-rouge" style={{ fontSize: 12 }}>
          Annulée par {qui(a.annulation.par)} ({horodatage(a.annulation.leMs)}) : « {a.annulation.motif} »
        </div>
        {remplacante && <div className="pa-gris">Remplacée par : {libelleAbsence(remplacante)}</div>}
        {children}
      </div>
    );
  }
  const jours = joursOuvresAbsence(a);
  // Absence qui déborde du mois affiché : ses jours dans le mois (pas pour « À venir »)
  const deborde = plage && a.du <= plage.dernier && a.au >= plage.premier && (a.du < plage.premier || a.au > plage.dernier);
  const dansMois = deborde ? joursOuvresAbsence(a, plage.premier, plage.dernier) : null;
  const origine = a.remplace ? ctx.toutes.find((x) => x.id === a.remplace) : null;
  const details = [`Noté par ${qui(a.par)} le ${horodatage(a.creeLeMs)}`];
  if (a.nature === "justifiee" && typeof a.payee === "boolean") details.push(a.payee ? "payée" : "non payée");
  if (technicien(ctx.s)) details.push(copieAuPlanning(ctx, a) ? "Planning : « Absent »" : "Planning non bloqué");
  return (
    <div className="pa-pt">
      <div>
        <BadgeAbsence nature={a.nature} /> <b>{libellePeriode(a)}{partie ? ` ${partie}` : ""}</b>
        {" · "}{libelleJoursOuvres(jours)}
        {dansMois != null && ` (dont ${fmtJours(dansMois)} en ${libelleMois(plage.mois).split(" ")[0]})`}
      </div>
      <div className="pa-gris">{details.join(" · ")}</div>
      {a.note && <div>Note : « {a.note} »</div>}
      {a.remplace && <div className="pa-gris">Remplace : {origine ? libelleAbsence(origine) : "une absence"}</div>}
      {boutons && (
        <div style={{ display: "flex", gap: 6, marginTop: 6, flexWrap: "wrap" }}>
          {a.nature === "maladie" && <button type="button" className="pa-btn" onClick={() => onAction("prolonger", a)}>Prolonger</button>}
          <button type="button" className="pa-btn" onClick={() => onAction("corriger", a)}>Corriger</button>
          <button type="button" className="pa-btn rouge" onClick={() => onAction("annuler", a)}>Annuler</button>
        </div>
      )}
      {children}
    </div>
  );
}

// Envoi en cours depuis plus de 15 s : prévenir (hors ligne)
function useLent(envoi) {
  const [lent, setLent] = useState(false);
  useEffect(() => {
    if (!envoi) { setLent(false); return undefined; }
    const t = setTimeout(() => setLent(true), 15000);
    return () => clearTimeout(t);
  }, [envoi]);
  return lent;
}

const MESSAGE_LENT = "Pas encore de réponse du serveur : vérifie le réseau et garde la page ouverte.";

const MOIS_BONS_MAX = 14;   // une absence dure 366 jours au plus

// ── Formulaire : noter, corriger, prolonger ──────────────────────────────────
// mode : 'noter' | 'corriger' | 'prolonger' ; origine : absence corrigée ou prolongée ;
// initiale : saisie de départ ; indispo : ancienne indispo du planning dont on vient (facultatif)
export function FormAbsence({ ctx, mode, origine = null, initiale, indispo = null, onFermer, onSucces }) {
  const s = ctx.s;
  const [saisie, setSaisie] = useState(() => ({ ...SAISIE_ABSENCE_VIDE, ...initiale }));
  const [motif, setMotif] = useState("");
  const [erreur, setErreur] = useState("");
  const [envoi, setEnvoi] = useState(false);
  const lent = useLent(envoi);
  const correction = mode === "corriger";
  const maj = (champs) => { setSaisie((v) => ({ ...v, ...champs })); setErreur(""); };
  // Dates : les demi-journées choisies suivent le passage d'un jour à plusieurs (avecDates)
  const dates = (f) => { setSaisie(f); setErreur(""); };

  const titre = correction ? `Corriger l'absence « ${libelleAbsence(origine)} » · ${s.prenom}`
    : mode === "prolonger" ? `Prolonger l'arrêt maladie · ${s.prenom}` : `Noter une absence · ${s.prenom}`;
  const texteBouton = correction ? "Enregistrer la correction" : mode === "prolonger" ? "Enregistrer la prolongation" : "Enregistrer l'absence";
  const options = () => ({
    actives: ctx.actives, ignorerId: correction ? origine.id : null, origine: correction ? origine : null, motif, analyse: ctx.analyse,
  });

  // Résumé et avertissements en direct (rien n'est bloqué par eux)
  const datesOk = jourValide(saisie.du) && jourValide(saisie.au) && saisie.du <= saisie.au;
  const champs = datesOk ? saisieVersChamps(saisie) : null;
  const unJour = jourValide(saisie.du) && saisie.du === saisie.au;
  const resume = [];
  const avertissements = [];

  // Bons des mois de l'absence pas encore lus (congés posés à l'avance) : lus ici, avant l'avertissement
  const auj = jourMq(Date.now());
  const dansFenetre = !!champs && champs.du >= ajouterJours(auj, -FENETRE_JOURS) && champs.au <= ajouterJours(auj, FENETRE_JOURS);
  const moisManquants = dansFenetre && technicien(s) ? moisDeLaPeriode(champs.du, champs.au).filter((m) => !ctx.moisBons?.has(m)) : [];
  const cleMois = moisManquants.length <= MOIS_BONS_MAX ? moisManquants.join(",") : "";
  const lireBons = ctx.lireBons;
  const [bonsIllisibles, setBonsIllisibles] = useState("");
  useEffect(() => {
    if (!cleMois || !lireBons) return undefined;
    let fini = false;
    lireBons(cleMois.split(",")).catch((e) => {
      console.warn("Absences : bons illisibles", e);
      if (!fini) setBonsIllisibles(cleMois);
    });
    return () => { fini = true; };
  }, [cleMois, lireBons]);
  if (champs && !(champs.du === champs.au && champs.debut === "apres-midi" && champs.fin === "midi")) {
    resume.push(`${libelleJoursOuvres(joursOuvresAbsence(champs))} : ${libellePeriode(champs)} (samedis, dimanches et fériés non comptés)`);
    if (technicien(s)) {
      if (versPlanning(s, champs)) {
        const quand = champs.du === champs.au ? `le ${libelleJour(champs.du)}` : `du ${libelleJour(champs.du)} au ${libelleJour(champs.au)}`;
        resume.push(`Planning : ${nomPlanning(s.prenom)} apparaîtra « Absent » ${quand}. L'équipe ne voit jamais le type.`);
      } else {
        resume.push("Demi-journée : le planning n'est pas bloqué.");
      }
      const b = bonsPendantAbsence(ctx.bons, s.prenom, champs);
      if (b.nb > 0) {
        const un = b.nb === 1;
        avertissements.push(`${b.nb} bon${un ? "" : "s"} prévu${un ? "" : "s"} pour ${s.prenom} pendant cette absence (${b.jours.map(libelleJour).join(", ")}) : pense à ${un ? "le" : "les"} déplacer dans le planning.`);
      }
      if (moisManquants.length) {
        const noms = moisManquants.map(libelleMois).join(", ");
        if (!cleMois || bonsIllisibles === cleMois) avertissements.push(`Bons de ${noms} non vérifiés : regarde le planning.`);
        else resume.push(`Bons de ${noms} : vérification…`);
      }
    }
    if (saisie.nature) {
      const v = validerAbsence(saisie, Date.now(), { ...options(), origine: null });
      if (v.ok) avertissements.unshift(...v.avertissements);
    }
  }
  if (indispo && indispo.motif === "Maladie") {
    avertissements.push("L'ancienne ligne « Maladie » du planning est visible par l'équipe : supprime-la dans Planning › Gérer les indisponibilités.");
  }

  const enregistrer = async () => {
    const v = validerAbsence(saisie, Date.now(), options());
    if (!v.ok) { setErreur(v.erreur); return; }
    setEnvoi(true);
    setErreur("");
    let message = "";
    try {
      if (correction) {
        await ctx.actions.corriger(s, origine, v, motif);
        message = `Correction enregistrée : ${libelleAbsence(origine)} → ${libelleAbsence(v.champs)}.`;
      } else {
        await ctx.actions.noter(s, v);
        message = mode === "prolonger"
          ? `Prolongation enregistrée : ${libelleAbsence(v.champs)}.`
          : `Absence enregistrée : ${libelleAbsence(v.champs)} (${libelleJoursOuvres(v.jours)}).${versPlanning(s, v.champs) ? " Planning : « Absent »." : ""}`;
      }
    } catch (e) {
      console.warn("Absences : écriture refusée", e);
      setErreur(ctx.messageErreur(e));
      setEnvoi(false);
      return;
    }
    setEnvoi(false);
    onSucces(message);
  };

  return (
    <div className="pa-form">
      <b>{titre}</b>
      {correction && (
        <div className="pa-gris pa-petit">L'absence d'origine est annulée et la nouvelle enregistrée en une seule écriture. L'origine reste visible, barrée.</div>
      )}

      <span className="pa-etiq">Type d'absence</span>
      <div className="pa-types">
        {ORDRE_ABSENCES.map((n) => (
          <button key={n} type="button" className={`pa-btn pa-type${saisie.nature === n ? " vert" : ""}`} aria-pressed={saisie.nature === n}
            onClick={() => maj({ nature: n, payee: n === "justifiee" ? saisie.payee : null })}>{NATURES_ABSENCE[n].label}</button>
        ))}
      </div>
      {saisie.nature && <div className="pa-gris pa-petit" style={{ marginTop: 4 }}>{AIDE_ABSENCE[saisie.nature]}</div>}

      <div className="pa-g2">
        <div>
          <label className="pa-etiq" htmlFor="pa-abs-du">Du</label>
          <input id="pa-abs-du" type="date" className="pa-champ" value={saisie.du}
            onChange={(e) => { const du = e.target.value; dates((v) => choixDu(v, du)); }} />
        </div>
        <div>
          <label className="pa-etiq" htmlFor="pa-abs-au">Au (dernier jour d'absence)</label>
          <input id="pa-abs-au" type="date" className="pa-champ" value={saisie.au} min={saisie.du || undefined}
            onChange={(e) => { const au = e.target.value; dates((v) => avecDates(v, v.du, au)); }} />
        </div>
      </div>
      <div style={{ display: "flex", gap: 6, marginTop: 6, flexWrap: "wrap" }}>
        <button type="button" className="pa-btn" disabled={!jourValide(saisie.du)}
          onClick={() => dates((v) => avecDates(v, v.du, v.du))}>Ce jour seulement</button>
        <button type="button" className="pa-btn" disabled={!jourValide(saisie.du)}
          onClick={() => dates((v) => avecDates(v, v.du, jusquaVendredi(v.du)))}>Jusqu'à vendredi</button>
      </div>

      {unJour ? (
        <>
          <span className="pa-etiq">Durée</span>
          <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
            {[["journee", "Journée entière"], ["matin", "Matin seulement"], ["apres-midi", "Après-midi seulement"]].map(([m, l]) => (
              <button key={m} type="button" className={`pa-btn${saisie.moment === m ? " vert" : ""}`} aria-pressed={saisie.moment === m}
                onClick={() => maj({ moment: m })}>{l}</button>
            ))}
          </div>
        </>
      ) : datesOk && (
        <>
          <label className="pa-case">
            <input type="checkbox" checked={!!saisie.apresMidiDebut} onChange={(e) => maj({ apresMidiDebut: e.target.checked })} />
            Le premier jour, absent seulement l'après-midi
          </label>
          <label className="pa-case">
            <input type="checkbox" checked={!!saisie.matinFin} onChange={(e) => maj({ matinFin: e.target.checked })} />
            Le dernier jour, absent seulement le matin
          </label>
        </>
      )}

      {saisie.nature === "justifiee" && (
        <>
          <span className="pa-etiq">Payée ?</span>
          <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
            <button type="button" className={`pa-btn${saisie.payee === true ? " vert" : ""}`} aria-pressed={saisie.payee === true}
              onClick={() => maj({ payee: true })}>Oui, payée</button>
            <button type="button" className={`pa-btn${saisie.payee === false ? " vert" : ""}`} aria-pressed={saisie.payee === false}
              onClick={() => maj({ payee: false })}>Non, retenue sur salaire</button>
          </div>
        </>
      )}

      <label className="pa-etiq" htmlFor="pa-abs-note">Note (facultatif)</label>
      <input id="pa-abs-note" type="text" className="pa-champ" maxLength={NOTE_MAX * 2} value={saisie.note}
        placeholder="Ex. : avis d'arrêt reçu le 9/12, convocation… Jamais de diagnostic ni de détail médical."
        onChange={(e) => maj({ note: e.target.value })} />

      {correction && (
        <>
          <label className="pa-etiq" htmlFor="pa-abs-motif">Motif de la correction (obligatoire, {MOTIF_ADMIN_MIN} caractères au moins)</label>
          <input id="pa-abs-motif" type="text" className="pa-champ" maxLength={MOTIF_MAX * 2} value={motif}
            placeholder="Ex. : mauvaises dates, avis de prolongation… et tes initiales"
            onChange={(e) => { setMotif(e.target.value); setErreur(""); }} />
        </>
      )}

      {resume.length > 0 && <div className="pa-gris" style={{ marginTop: 8 }}>{resume.map((r) => <div key={r}>{r}</div>)}</div>}
      {avertissements.length > 0 && <div className="pa-avert">{avertissements.map((a) => <div key={a}>{a}</div>)}</div>}

      {erreur && <p className="pa-erreur">{erreur}</p>}
      {lent && <p className="pa-erreur">{MESSAGE_LENT}</p>}
      <div style={{ display: "flex", gap: 8, marginTop: 10 }}>
        <button type="button" className="pa-btn" style={{ flex: 1 }} onClick={onFermer} disabled={envoi}>Fermer</button>
        <button type="button" className="pa-btn vert" style={{ flex: 1 }} onClick={enregistrer} disabled={envoi || ctx.envoi}>{envoi ? "Enregistrement…" : texteBouton}</button>
      </div>
    </div>
  );
}

// ── Annulation d'une absence ─────────────────────────────────────────────────
export function FormAnnulationAbsence({ ctx, a, onFermer, onSucces }) {
  const [motif, setMotif] = useState("");
  const [erreur, setErreur] = useState("");
  const [envoi, setEnvoi] = useState(false);
  const lent = useLent(envoi);
  const confirmer = async () => {
    if (!motifAdminOk(motif)) { setErreur(`Motif obligatoire : ${MOTIF_ADMIN_MIN} à ${MOTIF_MAX} caractères.`); return; }
    const copie = copieAuPlanning(ctx, a);
    setEnvoi(true);
    setErreur("");
    try {
      await ctx.actions.annuler(ctx.s, a, motif);
    } catch (e) {
      console.warn("Absences : annulation refusée", e);
      setErreur(ctx.messageErreur(e));
      setEnvoi(false);
      return;
    }
    setEnvoi(false);
    onSucces(`Absence annulée : ${libelleAbsence(a)}. Elle reste visible, barrée.${copie ? " Planning libéré." : ""}`);
  };
  return (
    <div className="pa-form">
      <b>Annuler l'absence « {libelleAbsence(a)} »</b>
      <div className="pa-gris pa-petit">L'absence reste en base, barrée, avec ce motif. Le salarié ne la voit pas. Le blocage du planning est retiré.</div>
      <label className="pa-etiq" htmlFor="pa-abs-annul">Motif (obligatoire, {MOTIF_ADMIN_MIN} caractères au moins)</label>
      <input id="pa-abs-annul" type="text" className="pa-champ" maxLength={MOTIF_MAX * 2} value={motif}
        placeholder="Ex. : saisie en double, finalement venu travailler… et tes initiales"
        onChange={(e) => { setMotif(e.target.value); setErreur(""); }} />
      {erreur && <p className="pa-erreur">{erreur}</p>}
      {lent && <p className="pa-erreur">{MESSAGE_LENT}</p>}
      <div style={{ display: "flex", gap: 8, marginTop: 10 }}>
        <button type="button" className="pa-btn" style={{ flex: 1 }} onClick={onFermer} disabled={envoi}>Fermer</button>
        <button type="button" className="pa-btn vert" style={{ flex: 1 }} onClick={confirmer} disabled={envoi || ctx.envoi}>{envoi ? "Enregistrement…" : "Confirmer l'annulation"}</button>
      </div>
    </div>
  );
}

// Formulaire ouvert sous une ligne (corriger, prolonger, annuler) ou en tête (noter).
// ouvert : { mode, a, initiale, indispo, n } ; n change à chaque ouverture (formulaire neuf)
function Formulaire({ ctx, ouvert, onFermer, onSucces }) {
  if (ouvert.mode === "annuler") return <FormAnnulationAbsence key={ouvert.n} ctx={ctx} a={ouvert.a} onFermer={onFermer} onSucces={onSucces} />;
  return (
    <FormAbsence key={ouvert.n} ctx={ctx} mode={ouvert.mode} origine={ouvert.a || null} initiale={ouvert.initiale}
      indispo={ouvert.indispo || null} onFermer={onFermer} onSucces={onSucces} />
  );
}

let numeroForm = 0;
// Ouverture d'un formulaire depuis un bouton d'une ligne
function ouvrirPour(type, a) {
  numeroForm += 1;
  if (type === "annuler") return { mode: "annuler", a, n: numeroForm };
  if (type === "prolonger") return { mode: "prolonger", a, initiale: prolongation(a), n: numeroForm };
  return { mode: "corriger", a, initiale: saisieDepuisAbsence(a), n: numeroForm };
}
function ouvrirNoter(initiale, indispo = null) {
  numeroForm += 1;
  return { mode: "noter", initiale: { ...SAISIE_ABSENCE_VIDE, ...initiale }, indispo, n: numeroForm };
}

// ── Bloc « Absences » du décompte (salarié et mois choisis) ─────────────────
export function BlocAbsences({ ctx, d, auj }) {
  const [ouvert, setOuvert] = useState(null);
  const [info, setInfo] = useState("");
  const mois = d.mois;
  const moisCourant = auj.slice(0, 7);
  // Autre salarié ou autre mois : formulaire fermé (pendant une écriture, PointageAdmin bloque ces choix)
  useEffect(() => { setOuvert(null); setInfo(""); }, [ctx.s.sid, mois]);
  const plage = { premier: d.premier, dernier: d.dernier, mois };
  const lignes = ctx.toutes.filter((a) => a.du <= d.dernier && a.au >= d.premier);
  const aVenir = mois === moisCourant ? ctx.actives.filter((a) => a.du > d.dernier).slice(0, 5) : [];
  const fermer = () => setOuvert(null);
  const succes = (m) => { setOuvert(null); setInfo(m); };
  const action = (type, a) => { setInfo(""); setOuvert(ouvrirPour(type, a)); };
  const sous = (a) => ouvert && ouvert.a && ouvert.a.id === a.id
    ? <Formulaire ctx={ctx} ouvert={ouvert} onFermer={fermer} onSucces={succes} /> : null;
  const ligne = (a) => (
    <LigneAbsence key={a.id} ctx={ctx} a={a} plage={plage} boutons={!ouvert} onAction={action}>{sous(a)}</LigneAbsence>
  );
  const jourDefaut = mois === moisCourant ? auj : `${mois}-01`;
  return (
    <div style={{ borderTop: "0.5px solid #e8e5e0" }}>
      <div className="pa-tete">
        <p className="pa-titre">Absences ({d.absencesDuMois.length})</p>
        <p className="pa-sous">{libelleMois(mois)}</p>
        <div className="pa-droite">
          {!ouvert && (
            <button type="button" className="pa-btn vert" onClick={() => { setInfo(""); setOuvert(ouvrirNoter({ du: jourDefaut, au: jourDefaut })); }}>
              + Noter une absence
            </button>
          )}
        </div>
      </div>
      <div className="pa-corps">
        {ctx.erreurLecture && <div className="pa-rouge" style={{ marginBottom: 6 }}>Absences illisibles (règles Firestore pas encore publiées ?) : ↻ pour réessayer.</div>}
        {info && <p className="pa-ok">{info}</p>}
        {ouvert && ouvert.mode === "noter" && <Formulaire ctx={ctx} ouvert={ouvert} onFermer={fermer} onSucces={succes} />}
        {lignes.length === 0 && !ctx.erreurLecture && <div className="pa-gris" style={{ marginBottom: 6 }}>Aucune absence notée ce mois-ci.</div>}
        {lignes.map(ligne)}
        {aVenir.length > 0 && (
          <>
            <div className="pa-gris" style={{ margin: "8px 0 4px" }}>À venir</div>
            {aVenir.map(ligne)}
          </>
        )}
        <div className="pa-gris pa-petit" style={{ marginTop: 6 }}>
          Visible par toi seul : l'équipe et le salarié ne voient jamais le type. Le planning n'affiche que « Absent ». Rien n'est effacé : une erreur s'annule, avec un motif.
        </div>
      </div>
    </div>
  );
}

// ── Absences dans le détail d'un jour ────────────────────────────────────────
// etat (tenu par le détail) : null, { type: 'types', moment } (les 4 boutons) ou
// { type: 'form', ouvert } (un formulaire). masquer : un formulaire de pointage est ouvert.
// pointe : au moins un pointage non annulé ce jour-là.
export function AbsencesDuJour({ ctx, jour, pointe, etat, setEtat, masquer, onInfo }) {
  const entrees = absencesDuJour(ctx.actives, jour);
  const annulees = ctx.toutes.filter((a) => a.annulee && (parts(a, jour).matin || parts(a, jour).apresMidi));
  const occ = occupationDuJour(ctx.actives, jour);
  const libre = !occ.matin ? "matin" : !occ.apresMidi ? "apres-midi" : null;
  const indispo = indispoDuJour(ctx.indispos, ctx.s.prenom, jour);
  const ouvert = etat && etat.type === "form" ? etat.ouvert : null;
  const ouvertParDefaut = entrees.length === 0 && jourOuvre(jour) && !pointe;
  const voirTypes = !masquer && !ouvert && ((ouvertParDefaut && !etat) || (etat && etat.type === "types"));

  const fermer = () => setEtat(null);
  const succes = (m) => { setEtat(null); onInfo(m); };
  const action = (type, a) => { onInfo(""); setEtat({ type: "form", ouvert: ouvrirPour(type, a) }); };
  const choisir = (nature) => {
    onInfo("");
    // Demi-journée déjà notée : la nouvelle absence prend la demi-journée libre
    const moment = (etat && etat.moment) || (entrees.length ? libre : null) || "journee";
    let initiale = { nature, du: jour, au: jour, moment };
    const reprise = indispo && ((nature === "conges" && indispo.motif === "Congé") || (nature === "maladie" && indispo.motif === "Maladie"));
    if (reprise) initiale = { nature, du: indispo.dateDebut, au: indispo.dateFin || indispo.dateDebut, moment: "journee" };
    setEtat({ type: "form", ouvert: ouvrirNoter(initiale, indispo) });
  };
  const sous = (a) => (ouvert && ouvert.a && ouvert.a.id === a.id
    ? <Formulaire ctx={ctx} ouvert={ouvert} onFermer={fermer} onSucces={succes} /> : null);
  const periodeIndispo = indispo && (indispo.dateFin && indispo.dateFin !== indispo.dateDebut
    ? `du ${libelleJour(indispo.dateDebut)} au ${libelleJour(indispo.dateFin)}` : `le ${libelleJour(indispo.dateDebut)}`);

  return (
    <div style={{ margin: "0 0 8px" }}>
      {ctx.erreurLecture && <div className="pa-rouge" style={{ marginBottom: 6 }}>Absences illisibles (règles Firestore pas encore publiées ?) : ↻ pour réessayer.</div>}
      {entrees.map((e) => (
        <LigneAbsence key={e.a.id} ctx={ctx} a={e.a} partie={libellePartie(e) || "(journée)"}
          boutons={!ouvert && !masquer} onAction={action}>{sous(e.a)}</LigneAbsence>
      ))}
      {entrees.length > 0 && libre && !ouvert && !masquer && !etat && (
        <button type="button" className="pa-btn" style={{ marginBottom: 8 }} onClick={() => { onInfo(""); setEtat({ type: "types", moment: libre }); }}>
          Noter une autre absence ce jour-là
        </button>
      )}
      {voirTypes && (
        <div className="pa-form">
          <b>Absent ce jour-là ?</b>
          <div className="pa-types" style={{ marginTop: 8 }}>
            {ORDRE_ABSENCES.map((n) => (
              <button key={n} type="button" className="pa-btn pa-type" onClick={() => choisir(n)}>{NATURES_ABSENCE[n].label}</button>
            ))}
          </div>
          <div className="pa-gris pa-petit" style={{ marginTop: 6 }}>Visible par toi seul. Au planning, un technicien absent apparaît « Absent », sans le motif.</div>
          {indispo && (
            <div className="pa-gris pa-petit">Planning : « {indispo.motif || "Absent"} » {periodeIndispo} (pas noté dans les absences).</div>
          )}
          {etat && etat.type === "types" && (
            <button type="button" className="pa-btn" style={{ marginTop: 8 }} onClick={fermer}>Fermer</button>
          )}
        </div>
      )}
      {ouvert && ouvert.mode === "noter" && <Formulaire ctx={ctx} ouvert={ouvert} onFermer={fermer} onSucces={succes} />}
      {annulees.map((a) => <LigneAbsence key={a.id} ctx={ctx} a={a} boutons={false} />)}
    </div>
  );
}
