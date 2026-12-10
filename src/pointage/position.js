// Relevés de position du contrôle de zone (décisions du 10/12/2026). Seul accès au GPS du pointage.
// Toujours getCurrentPosition, jamais watchPosition, jamais en arrière-plan. Les coordonnées ne
// sortent pas de ces fonctions, sauf la moyenne de « Mesurer ici » (centre du dépôt, réglage admin).
// Rien n'est écrit dans la console.
import {
  OPTIONS_RELEVE, GARDE_RELEVE_MS, MESURE_DUREE_MS, statutPosition, statutErreur, moyenneMesures,
} from "./zone";

const geoDuNavigateur = () => (typeof navigator !== "undefined" ? navigator.geolocation : undefined);

// Technicien : UN SEUL relevé, après le pointage (déjà enregistré). Rend seulement le statut :
// 'dans', 'hors', 'incertain', 'refus' ou 'indispo'. Jamais d'échec.
export function verifierPosition(zone, geo = geoDuNavigateur()) {
  return new Promise((resoudre) => {
    if (!geo || typeof geo.getCurrentPosition !== "function") { resoudre("indispo"); return; }
    let termine = false;
    let garde = null;
    const finir = (statut) => {
      if (termine) return;
      termine = true;
      clearTimeout(garde);
      resoudre(statut);
    };
    // Le délai de 20 s ne court qu'après l'autorisation : sans réponse du tout, « indisponible »
    garde = setTimeout(() => finir("indispo"), GARDE_RELEVE_MS);
    try {
      geo.getCurrentPosition(
        (pos) => finir(statutPosition(pos ? pos.coords : null, zone)),
        (e) => finir(statutErreur(e)),
        { ...OPTIONS_RELEVE },
      );
    } catch (e) {
      finir("indispo");
    }
  });
}

// Admin, sur place au dépôt : relevés successifs pendant ~15 s (un à la fois, getCurrentPosition),
// puis moyenne pondérée par la précision. Rend { moyenne (null si aucun relevé), refus }.
export function mesurerCentre(geo = geoDuNavigateur(), { dureeMs = MESURE_DUREE_MS } = {}) {
  return new Promise((resoudre) => {
    if (!geo || typeof geo.getCurrentPosition !== "function") { resoudre({ moyenne: null, refus: false }); return; }
    const releves = [];
    const fin = Date.now() + dureeMs;
    let termine = false;
    let refus = false;
    let garde = null;
    const terminer = () => {
      if (termine) return;
      termine = true;
      clearTimeout(garde);
      resoudre({ moyenne: moyenneMesures(releves), refus });
    };
    garde = setTimeout(terminer, dureeMs + 5000);
    const suivant = () => {
      if (termine) return;
      const reste = fin - Date.now();
      if (reste <= 0) { terminer(); return; }
      try {
        geo.getCurrentPosition(
          (pos) => {
            const c = pos && pos.coords;
            if (c) releves.push({ lat: c.latitude, lng: c.longitude, precision: c.accuracy });
            setTimeout(suivant, 1000);
          },
          (e) => {
            if (e && e.code === 1) { refus = true; terminer(); return; }
            setTimeout(suivant, 1000);
          },
          { enableHighAccuracy: true, timeout: Math.max(1000, reste), maximumAge: 0 },
        );
      } catch (e) {
        terminer();
      }
    };
    suivant();
  });
}
