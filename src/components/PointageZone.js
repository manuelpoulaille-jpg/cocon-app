import React, { useEffect, useRef, useState } from "react";
import {
  ZONES, RAYON_DEFAUT_M, RAYON_MIN_M, RAYON_MAX_M, MESURE_DUREE_MS, BADGES_ZONE, libelleDepot, zoneDe, controleActif,
  lireCoordonnees, validerRayon, verdictMesure,
} from "../pointage/zone";
import { mesurerCentre } from "../pointage/position";

// RH › Pointage, section « Contrôle de zone » (décisions du 10/12/2026). Désactivé par défaut.
// L'admin règle le centre et le rayon de chaque dépôt (« Mesurer ici » sur place, ou « lat, lng »
// collé depuis Google Maps), puis active le contrôle après avoir coché les 3 conditions. Le réglage
// est le document config/pointageZone : aucune coordonnée de dépôt dans le code. Ni carte ni
// coordonnées des salariés : seuls les résultats (au dépôt, hors zone…) sont montrés, gardés 2 mois.

export const CSS_ZONE = `
.pa-b-zone-dans{background:#e1f5ee;color:#0e6b50;border:0.5px solid #a0dece}
.pa-b-zone-hors{background:#fdecea;color:#c0392b;border:0.5px solid #f5b7b1}
.pa-b-zone-incertain,.pa-b-zone-refus,.pa-b-zone-indispo{background:#f1efeb;color:#6b6258;border:0.5px solid #ddd6cc}
.pa-zone-ligne{display:flex;flex-wrap:wrap;gap:6px 10px;align-items:center;padding:8px 0;border-bottom:0.5px solid #f0ede8}
.pa-zone-ligne:last-child{border-bottom:none}
.pa-case{display:flex;gap:8px;align-items:flex-start;margin:6px 0;font-size:13px;cursor:pointer}
.pa-case input{margin-top:2px;width:16px;height:16px;flex-shrink:0}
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

// reglage : { etat: 'chargement' | 'ok' | 'erreur' | 'refuse', config }
// onEnregistrer({ actif, zones }) : écrit config/pointageZone (lève une erreur si refusé)
export default function ControleZone({ reglage, onEnregistrer, messageErreur, geo }) {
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

  const ecrire = async (v, ok) => {
    setEnvoi(true);
    setErreur("");
    setInfo("");
    try {
      await onEnregistrer(v);
      if (!monte.current) return;
      setInfo(ok);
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
    mesurerCentre(geo).then(({ moyenne, refus }) => {
      if (!monte.current) return;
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
          Techniciens seulement. Au début et à la fin de journée déclarés au dépôt, l'app relève une seule fois la position, après le
          pointage : jamais bloquant. Seul le résultat est gardé (au dépôt, hors zone, position imprécise, refusée ou indisponible),
          2 mois. Ni carte ni coordonnées des salariés.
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
                      <input id="pa-zone-coord" type="text" className="pa-champ" inputMode="decimal" value={edition.texte} placeholder="14.xxxxx, -61.xxxxx"
                        onChange={(e) => { setEdition({ ...edition, texte: e.target.value }); setErreur(""); }} />
                    </>
                  )}
                  {edition.source === "rayon" && <b>Rayon : {libelleDepot(lieu)}</b>}
                  {(edition.source !== "mesure" || edition.mesure === "ok") && (
                    <>
                      <label className="pa-etiq" htmlFor="pa-zone-rayon">Rayon en mètres ({RAYON_MIN_M} à {RAYON_MAX_M}, {RAYON_DEFAUT_M} conseillé)</label>
                      <input id="pa-zone-rayon" type="number" className="pa-champ" min={RAYON_MIN_M} max={RAYON_MAX_M} step={10} value={edition.rayon}
                        onChange={(e) => { setEdition({ ...edition, rayon: e.target.value }); setErreur(""); }} />
                    </>
                  )}
                  {erreur && <p className="pa-erreur">{erreur}</p>}
                  <div style={{ display: "flex", gap: 8, marginTop: 10 }}>
                    <button type="button" className="pa-btn" style={{ flex: 1 }} disabled={envoi} onClick={() => { setEdition(null); setErreur(""); }}>Annuler</button>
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
      </div>
    </div>
  );
}
