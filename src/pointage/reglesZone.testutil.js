// Pour les tests seulement : copie des deux blocs de règles Firestore du contrôle de zone (ajoutés
// le 10/12/2026, complétés après relecture le même jour, firestore-regles-zone.rules). Un document qui
// les passe est accepté par les règles.
// request.time vaut ici "serveur" (serverTimestamp() dans les tests).
const a = (d, k) => Object.prototype.hasOwnProperty.call(d, k);
const cles = (d) => Object.keys(d || {});
const hasOnly = (d, liste) => cles(d).every((k) => liste.includes(k));
const hasAll = (d, liste) => liste.every((k) => a(d, k));
const nombre = (x) => typeof x === "number" && Number.isFinite(x);
const estMap = (x) => !!x && typeof x === "object" && !Array.isArray(x);

function zoneDepotOk(z) {
  return estMap(z)
    && hasOnly(z, ["lat", "lng", "rayon"]) && hasAll(z, ["lat", "lng", "rayon"])
    && nombre(z.lat) && nombre(z.lng) && nombre(z.rayon)
    && z.lat >= 14.3 && z.lat <= 14.95
    && z.lng >= -61.3 && z.lng <= -60.75
    && z.rayon >= 50 && z.rayon <= 500;
}
function zonesOk(zs) {
  return estMap(zs)
    && hasOnly(zs, ["depot-kerlys", "depot-dillon3000"])
    && (!a(zs, "depot-kerlys") || zoneDepotOk(zs["depot-kerlys"]))
    && (!a(zs, "depot-dillon3000") || zoneDepotOk(zs["depot-dillon3000"]));
}

// match /config/pointageZone : create, update
export function reglageZoneOk(d, { role, uid }) {
  return role === "admin"
    && hasOnly(d, ["actif", "zones", "modifieLe", "par"]) && hasAll(d, ["actif", "zones", "modifieLe", "par"])
    && typeof d.actif === "boolean"
    && zonesOk(d.zones)
    && d.modifieLe === "serveur"
    && d.par === uid;
}

// match /pointages/{sid}/zones/{zid} : create. pointage : document pointages/{sid}/journal/{zid}
// après l'écriture (null s'il n'existe pas), heure en ms (heure du serveur au pointage direct) ;
// salarie, noteZoneLe : users/{uid} ; config : config/pointageZone (null s'il n'existe pas) ;
// maintenantMs : request.time
const SEPT_JOURS_MS = 7 * 24 * 3600 * 1000;
export function resultatZoneOk(d, { role, uid, salarie, sid, pointage, config, noteZoneLe, maintenantMs }) {
  const get = (p, k) => (p && a(p, k) ? p[k] : "");
  return role === "technicien" && salarie === sid
    && hasOnly(d, ["statut", "lieu", "nature", "jour", "par", "creeLe"]) && hasAll(d, ["statut", "lieu", "nature", "jour", "par", "creeLe"])
    && ["dans", "hors", "incertain", "refus", "indispo"].includes(d.statut)
    && ["debut", "fin"].includes(d.nature)
    && ["depot-kerlys", "depot-dillon3000"].includes(d.lieu)
    && d.par === uid
    && d.creeLe === "serveur"
    && !!pointage
    && get(pointage, "par") === uid
    && get(pointage, "source") === "app"
    && get(pointage, "nature") === d.nature
    && get(pointage, "lieu") === d.lieu
    && get(pointage, "jour") === d.jour
    // ajouts après relecture (10/12/2026)
    && nombre(pointage.heureMs) && nombre(maintenantMs) && maintenantMs < pointage.heureMs + SEPT_JOURS_MS
    && !!config && config.actif === true
    && typeof noteZoneLe === "string" && noteZoneLe.length === 10 && noteZoneLe <= d.jour;
}

// match /pointages/{sid}/zones/{zid} : update jamais ; delete par l'admin seul
export const modifierZoneOk = () => false;
export const supprimerZoneOk = ({ role }) => role === "admin";
