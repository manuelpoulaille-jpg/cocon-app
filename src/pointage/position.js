// Relevés de position du contrôle de zone (décisions du 10/12/2026). Seul accès au GPS du pointage.
// Toujours getCurrentPosition, jamais watchPosition, jamais en arrière-plan. Les coordonnées ne
// sortent pas de ces fonctions, sauf la moyenne de « Mesurer ici » (centre du dépôt, réglage admin).
// Rien n'est écrit dans la console.
import {
  OPTIONS_RELEVE, GARDE_RELEVE_MS, MESURE_DUREE_MS, statutPosition, statutErreur, moyenneMesures,
} from "./zone";

const geoDuNavigateur = () => (typeof navigator !== "undefined" ? navigator.geolocation : undefined);
const documentDuNavigateur = () => (typeof document !== "undefined" ? document : null);

// Suivi de la page dès l'appui sur le bouton, avant la relecture du réglage (relecture du
// 11/12/2026) : masquee() est vrai dès que l'app est passée en arrière-plan depuis (téléphone
// verrouillé pendant la relecture…), même revenue au premier plan ensuite. arreter() retire
// l'écoute : à appeler dans tous les cas.
export function suivrePage(page = documentDuNavigateur()) {
  const cachee = () => !!page && page.visibilityState === "hidden";
  let masquee = cachee();
  const surVisibilite = () => { if (cachee()) masquee = true; };
  if (page) page.addEventListener("visibilitychange", surVisibilite);
  return {
    masquee: () => masquee || cachee(),
    arreter: () => { if (page) page.removeEventListener("visibilitychange", surVisibilite); },
  };
}

// Technicien : UN SEUL relevé, après le pointage (déjà enregistré). Rend seulement le statut :
// 'dans', 'hors', 'incertain', 'refus' ou 'indispo'. Jamais d'échec.
//   zone : { lat, lng, rayon }, ou une fonction qui la rend au moment de la réponse (dernier réglage)
//   depuisMs : heure du pointage (horloge du téléphone, en ms) ; par défaut, le début du relevé
//   masquee  : vrai si l'app est passée en arrière-plan depuis le pointage (suivrePage)
// Le relevé est celui du moment du pointage (relectures du 10 et du 11/12/2026). Jamais en
// arrière-plan : si l'app n'est pas au premier plan au départ, y est passée depuis le pointage, ou
// y passe pendant le relevé (téléphone verrouillé…), « indisponible » sans attendre. Un relevé
// commencé, ou une réponse (position ou erreur) arrivée, plus de 30 s après le pointage (horloge
// du téléphone : les minuteries, elles, s'arrêtent pendant la veille) donne aussi « indisponible » :
// la position ne serait plus celle du pointage.
export function verifierPosition(zone, geo = geoDuNavigateur(), page = documentDuNavigateur(), { depuisMs, masquee } = {}) {
  return new Promise((resoudre) => {
    const origine = typeof depuisMs === "number" && Number.isFinite(depuisMs) ? depuisMs : Date.now();
    const cachee = () => (!!page && page.visibilityState === "hidden") || (typeof masquee === "function" && masquee());
    const tardive = () => Date.now() - origine > GARDE_RELEVE_MS;
    if (!geo || typeof geo.getCurrentPosition !== "function" || cachee() || tardive()) { resoudre("indispo"); return; }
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
    // 30 s après le pointage (la relecture du réglage, 3 s au plus, est comprise dedans)
    garde = setTimeout(() => finir("indispo"), Math.min(GARDE_RELEVE_MS, Math.max(0, origine + GARDE_RELEVE_MS - Date.now())));
    try {
      geo.getCurrentPosition(
        (pos) => {
          if (tardive() || cachee()) { finir("indispo"); return; }
          const z = typeof zone === "function" ? zone() : zone;
          finir(statutPosition(pos ? pos.coords : null, z));
        },
        (e) => finir(tardive() || cachee() ? "indispo" : statutErreur(e)),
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
