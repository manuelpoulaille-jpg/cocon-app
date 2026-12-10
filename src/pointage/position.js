// Relevés de position du contrôle de zone (décisions du 10/12/2026). Seul accès au GPS du pointage.
// Toujours getCurrentPosition, jamais watchPosition, jamais en arrière-plan. Les coordonnées ne
// sortent pas de ces fonctions, sauf la moyenne de « Mesurer ici » (centre du dépôt, réglage admin).
// Rien n'est écrit dans la console.
import {
  OPTIONS_RELEVE, GARDE_RELEVE_MS, MESURE_DUREE_MS, statutPosition, statutErreur, moyenneMesures,
} from "./zone";

const geoDuNavigateur = () => (typeof navigator !== "undefined" ? navigator.geolocation : undefined);
const documentDuNavigateur = () => (typeof document !== "undefined" ? document : null);

// Technicien : UN SEUL relevé, après le pointage (déjà enregistré). Rend seulement le statut :
// 'dans', 'hors', 'incertain', 'refus' ou 'indispo'. Jamais d'échec.
//   zone : { lat, lng, rayon }, ou une fonction qui la rend au moment de la réponse (dernier réglage)
// Jamais en arrière-plan (relecture du 10/12/2026) : si l'app n'est pas au premier plan au départ,
// ou passe en arrière-plan pendant le relevé (téléphone verrouillé…), « indisponible » sans attendre.
// Une réponse arrivée plus de 30 s après la demande (horloge du téléphone : les minuteries, elles,
// s'arrêtent pendant la veille) est ignorée : la position ne serait plus celle du pointage.
export function verifierPosition(zone, geo = geoDuNavigateur(), page = documentDuNavigateur()) {
  return new Promise((resoudre) => {
    const cachee = () => !!page && page.visibilityState === "hidden";
    if (!geo || typeof geo.getCurrentPosition !== "function" || cachee()) { resoudre("indispo"); return; }
    const t0 = Date.now();
    let termine = false;
    let garde = null;
    const surVisibilite = () => { if (cachee()) finir("indispo"); };
    function finir(statut) {
      if (termine) return;
      termine = true;
      clearTimeout(garde);
      if (page) page.removeEventListener("visibilitychange", surVisibilite);
      resoudre(statut);
    }
    if (page) page.addEventListener("visibilitychange", surVisibilite);
    // Le délai de 20 s ne court qu'après l'autorisation : sans réponse du tout, « indisponible »
    garde = setTimeout(() => finir("indispo"), GARDE_RELEVE_MS);
    try {
      geo.getCurrentPosition(
        (pos) => {
          if (Date.now() - t0 > GARDE_RELEVE_MS || cachee()) { finir("indispo"); return; }
          const z = typeof zone === "function" ? zone() : zone;
          finir(statutPosition(pos ? pos.coords : null, z));
        },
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
// annule() : vrai dès que l'admin a annulé (ou quitté) la mesure ; plus aucun relevé n'est demandé.
export function mesurerCentre(geo = geoDuNavigateur(), { dureeMs = MESURE_DUREE_MS, annule = () => false } = {}) {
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
      resoudre({ moyenne: annule() ? null : moyenneMesures(releves), refus });
    };
    garde = setTimeout(terminer, dureeMs + 5000);
    const suivant = () => {
      if (termine) return;
      const reste = fin - Date.now();
      if (reste <= 0 || annule()) { terminer(); return; }
      try {
        geo.getCurrentPosition(
          (pos) => {
            if (termine) return;
            if (annule()) { terminer(); return; }
            const c = pos && pos.coords;
            if (c) releves.push({ lat: c.latitude, lng: c.longitude, precision: c.accuracy });
            setTimeout(suivant, 1000);
          },
          (e) => {
            if (termine) return;
            if (annule()) { terminer(); return; }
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
