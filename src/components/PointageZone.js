import React, { useEffect, useRef, useState } from "react";
import {
  ZONES, RAYON_DEFAUT_M, RAYON_MIN_M, RAYON_MAX_M, MESURE_DUREE_MS, BADGES_ZONE, CONSERVATION_JOURS, libelleDepot, zoneDe,
  controleActif, lireCoordonnees, validerRayon, verdictMesure, noteValide, libelleNatureZone,
} from "../pointage/zone";
import { mesurerCentre } from "../pointage/position";
import { libelleJour } from "../pointage/tempsMq";

// RH › Pointage, section « Contrôle de zone » (décisions du 10/12/2026). Désactivé par défaut.
// L'admin règle le centre et le rayon de chaque dépôt (« Mesurer ici » sur place, ou « lat, lng »
// collé depuis Google Maps), puis active le contrôle après avoir coché les 3 conditions. Le réglage
// est le document config/pointageZone : aucune coordonnée de dépôt dans le code. Ni carte ni
// coordonnées des salariés : seuls les résultats (au dépôt, hors zone…) sont montrés, gardés 2 mois.
// Relecture du 10/12/2026 : la vérification n'a lieu, pour chaque technicien, qu'à partir de la
// date de remise de sa note d'information, notée ici (users/{uid}.noteZoneLe) ; « Arrêter pour lui »
// l'efface (opposition acceptée…). Ses résultats se listent et se suppriment ici (droits d'accès et
// d'effacement).

export const CSS_ZONE = `
.pa-b-zone-dans{background:#e1f5ee;color:#0e6b50;border:0.5px solid #a0dece}
.pa-b-zone-hors{background:#fdecea;color:#c0392b;border:0.5px solid #f5b7b1}
.pa-b-zone-incertain,.pa-b-zone-refus,.pa-b-zone-indispo{background:#f1efeb;color:#6b6258;border:0.5px solid #ddd6cc}
.pa-zone-ligne{display:flex;flex-wrap:wrap;gap:6px 10px;align-items:center;padding:8px 0;border-bottom:0.5px solid #f0ede8}
.pa-zone-ligne:last-child{border-bottom:none}
.pa-case{display:flex;gap:8px;align-items:flex-start;margin:6px 0;font-size:13px;cursor:pointer}
.pa-case input{margin-top:2px;width:16px;height:16px;flex-shrink:0}
.pa-zone-res{display:flex;flex-wrap:wrap;gap:4px 8px;align-items:center;padding:4px 0 4px 12px;font-size:12px}
`;

// Résultat du contrôle de zone d'un pointage, à côté de son lieu (détail du jour)
export function BadgeZone({ z }) {
  if (!z || !BADGES_ZONE[z.statut]) return null;
  return <>{" "}<span className={`pa-badge pa-b-zone-${z.statut}`}>📍 {BADGES_ZONE[z.statut]}</span></>;
}

export const CONDITIONS_ZONE = [
  { code: "note", texte: "Chaque technicien a signé la note d'information" },
  { code: "registre", texte: "Le registre RGPD est à jour" },
  { code: "aipd", texte: "L'analyse d'impact (AIPD) est faite" },
];
const SANS_CASE = { note: false, registre: false, aipd: false };

const jjmmaaaa = (j) => j.split("-").reverse().join("/");

// Un technicien : date de remise de la note, arrêt, liste de ses résultats (2 mois) et suppression
function LigneTechnicien({ s, resultats, auj, messageErreur, onNote, onSupprimerResultat }) {
  const [mode, setMode] = useState(null);   // null | 'note' | 'arret' | 'resultats'
  const [date, setDate] = useState(auj);
  const [aSupprimer, setASupprimer] = useState(null);   // id du résultat dont la suppression est demandée
  const [envoi, setEnvoi] = useState(false);
  const [erreur, setErreur] = useState("");
  const monte = useRef(true);
  useEffect(() => { monte.current = true; return () => { monte.current = false; }; }, []);
  const note = noteValide(s.noteZoneLe, auj) ? s.noteZoneLe : null;
  const tries = resultats.slice().sort((a, b) => b.jour.localeCompare(a.jour) || a.nature.localeCompare(b.nature));

  const agir = async (f, apres) => {
    setEnvoi(true);
    setErreur("");
    try {
      await f();
      if (monte.current) apres();
    } catch (e) {
      if (monte.current) setErreur(messageErreur(e));
    }
    if (monte.current) setEnvoi(false);
  };
  const enregistrerNote = () => {
    if (!noteValide(date, auj)) { setErreur("Date de remise : aujourd'hui ou avant."); return; }
    agir(() => onNote(s, date), () => setMode(null));
  };

  return (
    <div className="pa-zone-ligne" data-tech={s.sid}>
      <b style={{ minWidth: 130 }}>{s.prenom}</b>
      <span className={note ? "" : "pa-gris"} style={{ flex: 1 }}>
        {note ? `Note remise le ${jjmmaaaa(note)}` : "Note pas remise : aucune vérification pour lui"}
      </span>
      {!mode && (
        <span style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
          {(note || tries.length > 0) && (
            <button type="button" className="pa-btn" onClick={() => { setMode("resultats"); setErreur(""); }}>Résultats ({tries.length})</button>
          )}
          {note
            ? <button type="button" className="pa-btn" onClick={() => { setMode("arret"); setErreur(""); }}>Arrêter pour lui</button>
            : <button type="button" className="pa-btn" onClick={() => { setMode("note"); setDate(auj); setErreur(""); }}>Note remise…</button>}
        </span>
      )}
      {mode === "note" && (
        <div className="pa-form" style={{ width: "100%" }}>
          <label className="pa-etiq" htmlFor={`pa-zone-note-${s.sid}`}>Note d'information remise à {s.prenom} le (contre signature)</label>
          <input id={`pa-zone-note-${s.sid}`} type="date" className="pa-champ" max={auj} value={date}
            onChange={(e) => { setDate(e.target.value); setErreur(""); }} />
          {erreur && <p className="pa-erreur">{erreur}</p>}
          <div style={{ display: "flex", gap: 8, marginTop: 10 }}>
            <button type="button" className="pa-btn" style={{ flex: 1 }} disabled={envoi} onClick={() => { setMode(null); setErreur(""); }}>Annuler</button>
            <button type="button" className="pa-btn vert" style={{ flex: 1 }} disabled={envoi} onClick={enregistrerNote}>Enregistrer la date</button>
          </div>
        </div>
      )}
      {mode === "arret" && (
        <div className="pa-form" style={{ width: "100%" }}>
          <b>Arrêter la vérification pour {s.prenom} ?</b>
          <div className="pa-gris pa-petit">
            Opposition acceptée, ou note à refaire : sa date de remise est effacée, plus aucune vérification pour lui. Ses résultats déjà gardés restent
            jusqu'à leur suppression (2 mois), sauf si tu les supprimes.
          </div>
          {erreur && <p className="pa-erreur">{erreur}</p>}
          <div style={{ display: "flex", gap: 8, marginTop: 10 }}>
            <button type="button" className="pa-btn" style={{ flex: 1 }} disabled={envoi} onClick={() => { setMode(null); setErreur(""); }}>Non</button>
            <button type="button" className="pa-btn rouge" style={{ flex: 1 }} disabled={envoi} onClick={() => agir(() => onNote(s, null), () => setMode(null))}>Oui, arrêter</button>
          </div>
        </div>
      )}
      {mode === "resultats" && (
        <div style={{ width: "100%" }}>
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
            <span className="pa-gris pa-petit">Résultats de {s.prenom}, {CONSERVATION_JOURS} derniers jours (à lui communiquer sur demande)</span>
            <button type="button" className="pa-btn" disabled={envoi} onClick={() => { setMode(null); setASupprimer(null); setErreur(""); }}>Fermer</button>
          </div>
          {tries.length === 0 && <div className="pa-zone-res pa-gris">Aucun résultat.</div>}
          {tries.map((z) => (
            <div key={z.id} className="pa-zone-res">
              <span>{libelleJour(z.jour)} · {libelleNatureZone(z.nature)} · {libelleDepot(z.lieu)} · {BADGES_ZONE[z.statut] || z.statut}</span>
              {aSupprimer !== z.id && (
                <button type="button" className="pa-btn" disabled={envoi} onClick={() => { setASupprimer(z.id); setErreur(""); }}>Supprimer</button>
              )}
              {aSupprimer === z.id && (
                <>
                  <b>Supprimer ce résultat ?</b>
                  <button type="button" className="pa-btn" disabled={envoi} onClick={() => setASupprimer(null)}>Non</button>
                  <button type="button" className="pa-btn rouge" disabled={envoi}
                    onClick={() => agir(() => onSupprimerResultat(s.sid, z.id), () => setASupprimer(null))}>Oui, supprimer</button>
                </>
              )}
            </div>
          ))}
          {erreur && <p className="pa-erreur">{erreur}</p>}
        </div>
      )}
    </div>
  );
}

// reglage : { etat: 'chargement' | 'ok' | 'erreur' | 'refuse', config }
// onEnregistrer({ actif, zones }) : écrit config/pointageZone (lève une erreur si refusé)
// techniciens : salariés au rôle technicien ({ uid, sid, prenom, noteZoneLe }) ; resultatsDe(sid) : leurs résultats
// onNote(s, jour | null) : écrit (ou efface) users/{uid}.noteZoneLe ; onSupprimerResultat(sid, id)
export default function ControleZone({
  reglage, onEnregistrer, messageErreur, geo, techniciens = [], resultatsDe = () => [], auj = "", onNote, onSupprimerResultat,
}) {
  const config = reglage.config;
  const actif = controleActif(config);
  const zones = Object.fromEntries(ZONES.map((l) => [l, zoneDe(config, l)]));
  const uneZone = ZONES.some((l) => zones[l]);
  const lisible = reglage.etat === "ok";

  const [cases, setCases] = useState(SANS_CASE);
  const [edition, setEdition] = useState(null);   // { lieu, source: 'mesure' | 'colle' | 'rayon', texte, rayon, centre, mesure }
  const [erreur, setErreur] = useState("");
  const [info, setInfo] = useState("");
  const [envoi, setEnvoi] = useState(false);
  const monte = useRef(true);
  useEffect(() => { monte.current = true; return () => { monte.current = false; }; }, []);
  // « Mesurer ici » : chaque mesure a son numéro ; Annuler, Fermer ou une nouvelle mesure l'abandonnent
  // (plus aucun relevé, résultat ignoré)
  const mesure = useRef(0);
  const fermer = () => { mesure.current += 1; setEdition(null); setErreur(""); };

  const ecrire = async (v, ok) => {
    setEnvoi(true);
    setErreur("");
    setInfo("");
    try {
      await onEnregistrer(v);
      if (!monte.current) return;
      setInfo(ok);
      mesure.current += 1;
      setEdition(null);
      // Activé ou désactivé : les 3 cases seront à recocher pour la prochaine activation
      if ((v.actif === true) !== actif) setCases(SANS_CASE);
    } catch (e) {
      if (monte.current) setErreur(messageErreur(e));
    }
    if (monte.current) setEnvoi(false);
  };

  const mesurer = (e) => {
    setErreur("");
    setEdition({ ...e, centre: null, mesure: "en-cours" });
    mesure.current += 1;
    const n = mesure.current;
    const abandonnee = () => !monte.current || mesure.current !== n;
    mesurerCentre(geo, { annule: abandonnee }).then(({ moyenne, refus }) => {
      if (abandonnee()) return;
      const v = verdictMesure(moyenne, { refus });
      setEdition((x) => (x && x.lieu === e.lieu && x.source === "mesure" ? { ...x, mesure: v.ok ? "ok" : "echec", centre: v.ok ? v : null } : x));
      if (!v.ok) setErreur(v.erreur);
    });
  };

  const ouvrir = (lieu, source) => {
    setErreur("");
    setInfo("");
    const z = zones[lieu];
    const e = { lieu, source, texte: "", rayon: String(z ? z.rayon : RAYON_DEFAUT_M), centre: null, mesure: null };
    setEdition(e);
    if (source === "mesure") mesurer(e);
  };

  const enregistrerZone = () => {
    const e = edition;
    const r = validerRayon(e.rayon);
    if (!r.ok) { setErreur(r.erreur); return; }
    let centre = null;
    if (e.source === "colle") {
      const c = lireCoordonnees(e.texte);
      if (!c.ok) { setErreur(c.erreur); return; }
      centre = c;
    } else if (e.source === "mesure") {
      centre = e.centre;
    } else {
      centre = zones[e.lieu];
    }
    if (!centre) { setErreur("Mesure pas encore faite."); return; }
    const nouvelles = { ...config?.zones, [e.lieu]: { lat: centre.lat, lng: centre.lng, rayon: r.rayon } };
    ecrire({ actif, zones: nouvelles }, `Zone du ${libelleDepot(e.lieu)} enregistrée (rayon ${r.rayon} m).`);
  };

  const toutesCochees = CONDITIONS_ZONE.every((c) => cases[c.code]);

  return (
    <div className="pa-panel" id="pa-zone">
      <div className="pa-tete">
        <p className="pa-titre">Contrôle de zone</p>
        <p className="pa-sous">{!lisible ? "" : actif ? "Activé" : "Désactivé"}</p>
        <div className="pa-droite"><span className="pa-gris pa-petit">Résultats de zone gardés 2 mois</span></div>
      </div>
      <div className="pa-corps">
        <p className="pa-gris pa-petit" style={{ margin: "0 0 6px" }}>
          Techniciens seulement, à partir de la remise de leur note d'information (notée plus bas). Au début et à la fin de journée
          déclarés au dépôt, l'app relève une seule fois la position, après le pointage : jamais bloquant. Seul le résultat est gardé
          (au dépôt, hors zone, position imprécise, refusée ou indisponible), 2 mois. Ni carte ni coordonnées des salariés.
          Départ d'un technicien : garde sa fiche et son champ salarie (avec dateSortie) au moins 2 mois, sinon ses résultats
          resteraient au-delà de 2 mois.
        </p>
        {reglage.etat === "chargement" && <p className="pa-gris">Chargement…</p>}
        {reglage.etat === "erreur" && <p className="pa-rouge">Réglage illisible : vérifie le réseau, puis ↻.</p>}
        {reglage.etat === "refuse" && (
          <p className="pa-rouge">Lecture du réglage refusée : les règles du contrôle de zone (firestore-regles-zone.rules) ne sont pas encore publiées.</p>
        )}
        {info && <p className="pa-ok">{info}</p>}

        {lisible && ZONES.map((lieu) => {
          const z = zones[lieu];
          const ouverte = edition && edition.lieu === lieu;
          return (
            <div key={lieu} className="pa-zone-ligne">
              <b style={{ minWidth: 130 }}>{libelleDepot(lieu)}</b>
              <span className={z ? "" : "pa-gris"} style={{ flex: 1 }}>
                {z ? `Zone réglée : rayon ${z.rayon} m` : "Pas réglée : aucune vérification pour ce dépôt"}
              </span>
              {!ouverte && (
                <span style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
                  <button type="button" className="pa-btn" disabled={envoi || !!edition} onClick={() => ouvrir(lieu, "mesure")}>Mesurer ici</button>
                  <button type="button" className="pa-btn" disabled={envoi || !!edition} onClick={() => ouvrir(lieu, "colle")}>Coller « lat, lng »</button>
                  {z && <button type="button" className="pa-btn" disabled={envoi || !!edition} onClick={() => ouvrir(lieu, "rayon")}>Modifier le rayon</button>}
                </span>
              )}
              {ouverte && (
                <div className="pa-form" style={{ width: "100%" }}>
                  {edition.source === "mesure" && (
                    <>
                      <b>Mesurer ici : {libelleDepot(lieu)}</b>
                      <div className="pa-gris pa-petit">
                        À faire sur place, au milieu du dépôt, à découvert si possible. Plusieurs relevés pendant {MESURE_DUREE_MS / 1000} s.
                      </div>
                      {edition.mesure === "en-cours" && <p style={{ margin: "8px 0 0" }}>Mesure en cours… ne bouge pas.</p>}
                      {edition.mesure === "ok" && edition.centre && (
                        <p style={{ margin: "8px 0 0" }}>
                          Mesure réussie : précision ± {Math.round(edition.centre.precision)} m ({edition.centre.n} relevé{edition.centre.n > 1 ? "s" : ""}).
                        </p>
                      )}
                    </>
                  )}
                  {edition.source === "colle" && (
                    <>
                      <b>Coller « lat, lng » : {libelleDepot(lieu)}</b>
                      <div className="pa-gris pa-petit">Dans Google Maps, appui long (ou clic droit) sur le dépôt, puis copier les chiffres « 14.…, -61.… ».</div>
                      <label className="pa-etiq" htmlFor="pa-zone-coord">Latitude, longitude</label>
                      <input id="pa-zone-coord" type="text" className="pa-champ" inputMode="text" autoComplete="off" spellCheck={false}
                        value={edition.texte} placeholder="14.xxxxx, -61.xxxxx"
                        onChange={(e) => { setEdition({ ...edition, texte: e.target.value }); setErreur(""); }} />
                    </>
                  )}
                  {edition.source === "rayon" && <b>Rayon : {libelleDepot(lieu)}</b>}
                  {(edition.source !== "mesure" || edition.mesure === "ok") && (
                    <>
                      <label className="pa-etiq" htmlFor="pa-zone-rayon">
                        Rayon en mètres ({RAYON_MIN_M} à {RAYON_MAX_M}, {RAYON_DEFAUT_M} au moins conseillé : plus petit, plus de faux « hors zone »)
                      </label>
                      <input id="pa-zone-rayon" type="number" className="pa-champ" min={RAYON_MIN_M} max={RAYON_MAX_M} step={10} value={edition.rayon}
                        onChange={(e) => { setEdition({ ...edition, rayon: e.target.value }); setErreur(""); }} />
                    </>
                  )}
                  {erreur && <p className="pa-erreur">{erreur}</p>}
                  <div style={{ display: "flex", gap: 8, marginTop: 10 }}>
                    <button type="button" className="pa-btn" style={{ flex: 1 }} disabled={envoi} onClick={fermer}>Annuler</button>
                    {edition.source === "mesure" && edition.mesure === "echec" && (
                      <button type="button" className="pa-btn" style={{ flex: 1 }} onClick={() => mesurer(edition)}>Recommencer</button>
                    )}
                    {(edition.source !== "mesure" || edition.mesure === "ok") && (
                      <button type="button" className="pa-btn vert" style={{ flex: 1 }} disabled={envoi} onClick={enregistrerZone}>
                        {envoi ? "Enregistrement…" : "Enregistrer la zone"}
                      </button>
                    )}
                  </div>
                </div>
              )}
            </div>
          );
        })}

        {lisible && !actif && (
          <div style={{ marginTop: 10 }}>
            <p className="pa-etiq" style={{ marginTop: 0 }}>Avant d'activer</p>
            {CONDITIONS_ZONE.map((c) => (
              <label key={c.code} className="pa-case">
                <input type="checkbox" checked={cases[c.code]} onChange={(e) => setCases({ ...cases, [c.code]: e.target.checked })} />
                <span>{c.texte}</span>
              </label>
            ))}
            {!uneZone && <p className="pa-gris pa-petit" style={{ margin: "4px 0" }}>Règle d'abord la zone d'au moins un dépôt.</p>}
            <button type="button" className="pa-btn vert" style={{ marginTop: 6 }} disabled={!toutesCochees || !uneZone || envoi || !!edition}
              onClick={() => ecrire({ actif: true, zones: config?.zones }, "Contrôle de zone activé.")}>Activer le contrôle de zone</button>
          </div>
        )}
        {lisible && actif && (
          <div style={{ marginTop: 10, display: "flex", gap: 10, alignItems: "center", flexWrap: "wrap" }}>
            <span>Les techniciens voient sur leur carte que la position est vérifiée au début et à la fin de journée au dépôt.</span>
            <button type="button" className="pa-btn rouge" disabled={envoi || !!edition}
              onClick={() => ecrire({ actif: false, zones: config?.zones }, "Contrôle de zone désactivé.")}>Désactiver</button>
          </div>
        )}
        {!edition && erreur && <p className="pa-erreur">{erreur}</p>}

        {lisible && (
          <div style={{ marginTop: 12 }}>
            <p className="pa-etiq" style={{ marginTop: 0 }}>Note d'information des techniciens</p>
            <p className="pa-gris pa-petit" style={{ margin: "0 0 4px" }}>
              Pas de vérification pour un technicien tant que la remise de sa note (contre signature) n'est pas notée ici.
            </p>
            {techniciens.length === 0 && <p className="pa-gris pa-petit">Aucun technicien.</p>}
            {techniciens.map((s) => (
              <LigneTechnicien key={s.sid} s={s} resultats={resultatsDe(s.sid)} auj={auj} messageErreur={messageErreur}
                onNote={onNote} onSupprimerResultat={onSupprimerResultat} />
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
