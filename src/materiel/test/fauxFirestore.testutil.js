// Pour les tests seulement : Firestore en mémoire, qui applique le texte des règles à chaque lecture et
// à chaque écriture. S'utilise à la place du vrai module :
//   jest.mock("firebase/firestore", () => require("<chemin>/materiel/test/fauxFirestore.testutil"));
import { analyser, autorise } from "./moteurRegles.testutil";
import REGLES from "./regles.testutil";

const regles = analyser(REGLES);
export const faux = {
  docs: new Map(),        // chemin → données
  uid: null,              // compte connecté
  maintenant: Date.UTC(2027, 0, 12, 11, 0),
  coupure: null,          // fonction appelée avant chaque écriture : lève une erreur pour simuler une panne
  ecritures: 0,           // nombre de lots et de transactions acceptés
  derniersRefus: [],
  expressions: 0,         // plus gros calcul demandé aux règles pour une seule écriture
  rejouer: 0,             // nombre de transactions écrites dont la réponse se perd : Firestore les rejoue
  perdre: 0,              // nombre d'écritures acceptées dont la réponse n'arrive jamais : erreur « unavailable »
  retenir: false,         // vrai : les listes en direct prennent du retard, jusqu'à livrer()
  horsLigne: false,       // vrai : les listes arrivent vides du cache, sans réponse du serveur
};
const abonnes = new Set();
let n = 0;

export class Timestamp {
  constructor(ms) { this.ms = ms; }
  static fromMillis(ms) { return new Timestamp(ms); }
  static now() { return new Timestamp(faux.maintenant); }
  toMillis() { return this.ms; }
  toDate() { return new Date(this.ms); }
}
const SERVEUR = { __serveur: true };
export const serverTimestamp = () => SERVEUR;

export function reinitialiser(uid = null, docs = {}) {
  faux.docs = new Map(Object.entries(docs));
  faux.uid = uid; faux.coupure = null; faux.ecritures = 0; faux.derniersRefus = []; faux.expressions = 0; faux.horsLigne = false; faux.rejouer = 0; faux.perdre = 0; faux.retenir = false;
  abonnes.clear();
}
export const lireTout = (coll) => [...faux.docs].filter(([c]) => c.startsWith(`${coll}/`)).map(([c, d]) => ({ id: c.slice(coll.length + 1), ...d }));
export const lireUn = (coll, id) => faux.docs.get(`${coll}/${id}`);

const erreur = (code) => Object.assign(new Error(code), { code });
const contexte = (uid, avant, apres, acces) => ({
  request: { auth: uid ? { uid } : null, time: new Timestamp(faux.maintenant) },
  avant: (c) => avant.get(c), apres: (c) => apres.get(c), acces, erreurs: [],
});
function verifierLecture(op, chemin, data) {
  const ctx = contexte(faux.uid, faux.docs, faux.docs, new Set());
  ctx.resource = data ? { data } : null;
  if (!autorise(regles, op, chemin, ctx)) throw erreur("permission-denied");
}

// ── Références ────────────────────────────────────────────────────────────────
export const getFirestore = () => ({});
export const collection = (base, ...p) => ({ coll: [base?.chemin, ...p].filter(Boolean).join("/"), filtres: [] });
export const doc = (base, ...p) => {
  if (!p.length) { n += 1; const id = `auto${String(n).padStart(4, "0")}`; return { id, chemin: `${base.coll}/${id}` }; }
  const chemin = [base?.chemin || base?.coll, ...p].filter(Boolean).join("/");
  return { id: chemin.split("/").pop(), chemin };
};
export const documentId = () => "__id__";
export const where = (champ, op, v) => ({ type: "where", champ, op, v });
export const orderBy = (champ, sens = "asc") => ({ type: "orderBy", champ, sens });
export const limit = (k) => ({ type: "limit", k });
export const query = (base, ...f) => ({ ...base, filtres: [...base.filtres, ...f] });

const val = (x) => (x?.toMillis ? x.toMillis() : x);
const OPS = { "==": (x, y) => x === y, "in": (x, y) => y.includes(x), ">=": (x, y) => x >= y, "<=": (x, y) => x <= y, ">": (x, y) => x > y, "<": (x, y) => x < y };
const photo = (id, d) => ({ id, exists: () => d !== undefined, data: () => (d === undefined ? undefined : { ...d }), metadata: { hasPendingWrites: false, fromCache: false } });
function executer(q) {
  // Une requête à plusieurs champs demanderait un index à créer à la main : interdit ici, sauf si tout est « == »
  const criteres = q.filtres.filter((f) => f.type !== "limit");
  if (new Set(criteres.map((f) => f.champ)).size > 1 && criteres.some((f) => f.op !== "==")) throw erreur("failed-precondition");
  let l = lireTout(q.coll).filter((d) => !d.id.includes("/"));
  q.filtres.forEach((f) => {
    const lire = (d) => val(f.champ === "__id__" ? d.id : d[f.champ]);
    if (f.type === "where") l = l.filter((d) => lire(d) !== undefined && OPS[f.op](lire(d), val(f.v)));
    if (f.type === "orderBy") l = l.filter((d) => lire(d) !== undefined).sort((x, y) => (lire(x) < lire(y) ? -1 : 1) * (f.sens === "desc" ? -1 : 1));
    if (f.type === "limit") l = l.slice(0, f.k);
  });
  // Comme en ligne, la liste est refusée si ses filtres ne suffisent pas à prouver le droit, même quand tous
  // les documents trouvés seraient lisibles : on vérifie aussi un document qui n'a que les champs filtrés
  const prouve = Object.fromEntries(q.filtres.filter((f) => f.type === "where" && f.op === "==").map((f) => [f.champ, f.v]));
  [{ id: "aucun", ...prouve }, ...l].forEach(({ id, ...d }) => verifierLecture("list", `${q.coll}/${id}`, d));
  const docs = faux.horsLigne ? [] : l.map(({ id, ...d }) => photo(id, d));
  return { docs, size: docs.length, empty: !docs.length, forEach: (fn) => docs.forEach(fn), metadata: { fromCache: faux.horsLigne } };
}

export async function getDoc(ref) { verifierLecture("get", ref.chemin, faux.docs.get(ref.chemin)); return photo(ref.id, faux.docs.get(ref.chemin)); }
export async function getDocs(q) { return executer(q); }
export const getDocsFromServer = getDocs;
export const getDocFromServer = getDoc;
export function onSnapshot(q, ...suite) {
  const [cb, err] = suite.filter((x) => typeof x === "function");
  const abo = () => { let r; try { r = q.chemin ? photo(q.id, faux.docs.get(q.chemin)) : executer(q); } catch (e) { abonnes.delete(abo); if (err) err(e); return; } cb(r); };
  abonnes.add(abo);
  Promise.resolve().then(() => abonnes.has(abo) && abo());
  return () => abonnes.delete(abo);
}

// ── Écritures ─────────────────────────────────────────────────────────────────
function preparer(x, dansListe = false) {
  if (x === undefined) throw new Error("valeur undefined refusée par Firestore");
  if (x === SERVEUR) { if (dansListe) throw new Error("serverTimestamp refusé dans une liste"); return new Timestamp(faux.maintenant); }
  if (Array.isArray(x)) return x.map((v) => { if (Array.isArray(v)) throw new Error("liste dans une liste refusée"); return preparer(v, true); });
  if (x && typeof x === "object" && !x.toMillis) return Object.fromEntries(Object.entries(x).map(([k, v]) => [k, preparer(v, dansListe)]));
  if (typeof x === "number" && !Number.isFinite(x)) throw new Error("nombre invalide");
  return x;
}
function fusionner(avant, champs) {
  const d = { ...avant };
  Object.entries(champs).forEach(([chemin, v]) => {
    const p = chemin.split(".");
    let o = d;
    p.slice(0, -1).forEach((k) => { o[k] = { ...(o[k] || {}) }; o = o[k]; });
    o[p[p.length - 1]] = preparer(v);
  });
  return d;
}
function valider(ecritures) {
  if (faux.coupure) faux.coupure(ecritures);
  faux.maintenant += 1000;
  const apres = new Map(faux.docs);
  ecritures.forEach((e) => {
    const avant = apres.get(e.chemin);
    if (e.op === "update" && !avant) throw erreur("not-found");
    if (e.op === "delete") apres.delete(e.chemin);
    else apres.set(e.chemin, e.op === "set" ? preparer(e.data) : fusionner(avant, e.data));
  });
  let total = 0;   // les documents relus s'additionnent, écriture par écriture
  [...new Set(ecritures.map((e) => e.chemin))].forEach((chemin) => {
    const [avant, d] = [faux.docs.get(chemin), apres.get(chemin)];
    const op = !d ? "delete" : avant ? "update" : "create";
    const acces = new Set();
    const ctx = contexte(faux.uid, faux.docs, apres, acces);
    ctx.resource = avant ? { data: avant } : null;
    ctx.request.resource = d ? { data: d } : null;
    const ok = autorise(regles, op, chemin, ctx);
    faux.expressions = Math.max(faux.expressions, ctx.expressions);
    if (ctx.expressions > 950) throw new Error(`${chemin} : ${ctx.expressions} calculs dans les règles (1 000 au plus)`);
    if (acces.size > 10) throw new Error(`${chemin} : ${acces.size} documents relus par les règles (10 au plus)`);
    total += acces.size;
    if (!ok) { faux.derniersRefus.push({ op, chemin, data: d, erreurs: ctx.erreurs }); throw erreur("permission-denied"); }
  });
  if (total > 20) throw new Error(`${total} documents relus par les règles (20 au plus par transaction)`);
  faux.docs = apres;
  faux.ecritures += 1;
  if (!faux.retenir) livrer();
}
export const livrer = () => { faux.retenir = false; [...abonnes].forEach((f) => f()); };
const ajout = (l) => ({
  set: (ref, data) => { l.push({ op: "set", chemin: ref.chemin, data }); },
  update: (ref, data) => { l.push({ op: "update", chemin: ref.chemin, data }); },
  delete: (ref) => { l.push({ op: "delete", chemin: ref.chemin }); },
});
export function writeBatch() { const l = []; return { ...ajout(l), commit: async () => valider(l) }; }
export async function runTransaction(_db, fn) {
  const l = [];
  const r = await fn({
    ...ajout(l),
    get: async (ref) => { if (l.length) throw new Error("lecture après une écriture dans une transaction"); return getDoc(ref); },
  });
  if (l.length) {
    valider(l);
    if (faux.perdre > 0) { faux.perdre -= 1; throw Object.assign(new Error("réponse perdue"), { code: "unavailable" }); }
    if (faux.rejouer > 0) { faux.rejouer -= 1; return runTransaction(_db, fn); }
  }
  return r;
}
export const setDoc = async (ref, data) => valider([{ op: "set", chemin: ref.chemin, data }]);
export const updateDoc = async (ref, data) => valider([{ op: "update", chemin: ref.chemin, data }]);
export const deleteDoc = async (ref) => valider([{ op: "delete", chemin: ref.chemin }]);
export const addDoc = async (c, data) => { const ref = doc(c); await setDoc(ref, data); return ref; };
