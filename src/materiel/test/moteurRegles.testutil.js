// Pour les tests seulement : lit et exécute le texte des règles Firestore (la partie du langage utilisée
// dans nos fichiers). Volontairement plus sévère que Firestore : une erreur refuse l'accès, et une
// fonction ou une syntaxe inconnue fait échouer le test au lieu d'être ignorée.

export class SyntaxeRegles extends Error {}
class ErreurRegle extends Error {}
const echec = (m) => { throw new ErreurRegle(m); };
const inconnu = (m) => { throw new SyntaxeRegles(m); };

// ── Lecture du texte ──────────────────────────────────────────────────────────
function decouper(texte) {
  const jetons = [];
  const re = /\s+|\/\/[^\n]*|('(?:[^'\\]|\\.)*'|"(?:[^"\\]|\\.)*")|(\d+(?:\.\d+)?)|([A-Za-z_]\w*)|(==|!=|<=|>=|&&|\|\||\$\(|[-+*/%<>!?:;,.(){}[\]=$])/gy;
  while (re.lastIndex < texte.length) {
    const debut = re.lastIndex;
    const m = re.exec(texte);
    if (!m) inconnu(`caractère inattendu : ${texte.slice(debut, debut + 40)}`);
    const colle = jetons.length > 0 && jetons[jetons.length - 1].fin === debut;
    if (m[1]) jetons.push({ t: "str", v: m[1].slice(1, -1), fin: re.lastIndex, colle });
    else if (m[2]) jetons.push({ t: "num", v: Number(m[2]), fin: re.lastIndex, colle });
    else if (m[3]) jetons.push({ t: "id", v: m[3], fin: re.lastIndex, colle });
    else if (m[4]) jetons.push({ t: m[4], v: m[4], fin: re.lastIndex, colle });
  }
  return [...jetons, { t: "fin" }];
}

export function analyser(texte) {
  const js = decouper(texte);
  let i = 0;
  const voir = (t, n = 0) => js[i + n].t === t || (js[i + n].t === "id" && js[i + n].v === t);
  const prendre = (t) => (voir(t) ? js[i++] : inconnu(`« ${t} » attendu, « ${js[i].v} » trouvé (${js.slice(Math.max(0, i - 6), i + 3).map((x) => x.v).join(" ")})`));
  const si = (t) => (voir(t) ? js[i++] : null);
  const nom = () => (js[i].t === "id" ? js[i++].v : inconnu(`nom attendu, « ${js[i].v} » trouvé`));

  const NIVEAUX = [["||"], ["&&"], ["==", "!="], ["<", "<=", ">", ">=", "in", "is"], ["+", "-"], ["*", "/", "%"]];
  const expr = () => {
    const c = binaire(0);
    if (!si("?")) return c;
    const oui = expr(); prendre(":");
    return { k: "si", c, oui, non: expr() };
  };
  function binaire(n) {
    if (n === NIVEAUX.length) return unaire();
    let g = binaire(n + 1);
    for (;;) {
      const op = NIVEAUX[n].find((o) => voir(o));
      if (!op) return g;
      i += 1;
      g = op === "is" ? { k: "is", g, type: nom() } : { k: "bin", op, g, d: binaire(n + 1) };
    }
  }
  function unaire() {
    if (si("!")) return { k: "non", x: unaire() };
    if (si("-")) return { k: "moins", x: unaire() };
    let x = primaire();
    for (;;) {
      if (si(".")) x = { k: "champ", x, nom: nom() };
      else if (si("[")) { x = { k: "index", x, i: expr() }; prendre("]"); }
      else if (voir("(")) x = { k: "appel", f: x, args: args() };
      else return x;
    }
  }
  function args() {
    prendre("(");
    const l = [];
    while (!voir(")")) { l.push(expr()); if (!si(",")) break; }
    prendre(")");
    return l;
  }
  function primaire() {
    const j = js[i];
    if (j.t === "str" || j.t === "num") { i += 1; return { k: "val", v: j.v }; }
    if (si("(")) { const e = expr(); prendre(")"); return e; }
    if (si("[")) {
      const l = [];
      while (!voir("]")) { l.push(expr()); if (!si(",")) break; }
      prendre("]");
      return { k: "liste", l };
    }
    if (si("{")) {
      const l = [];
      while (!voir("}")) { const c = prendre("str").v; prendre(":"); l.push([c, expr()]); if (!si(",")) break; }
      prendre("}");
      return { k: "map", l };
    }
    if (voir("/")) return chemin();
    if (j.t === "id") {
      i += 1;
      if (j.v === "true" || j.v === "false") return { k: "val", v: j.v === "true" };
      if (j.v === "null") return { k: "val", v: null };
      return { k: "var", nom: j.v };
    }
    return inconnu(`expression inattendue : « ${j.v} »`);
  }
  // /databases/$(database)/documents/users/$(uid)
  function chemin() {
    const parts = [];
    while (si("/")) {
      if (si("$(")) { parts.push(expr()); prendre(")"); } else parts.push({ k: "val", v: nom() });
    }
    return { k: "chemin", parts };
  }
  // match /materielArticles/{aid} ou /{document=**}
  function motif() {
    const parts = [];
    while (si("/")) {
      if (si("{")) {
        const p = { nom: nom() };
        if (si("=")) { prendre("*"); prendre("*"); p.tout = true; }
        prendre("}"); parts.push(p);
      } else parts.push({ fixe: nom() });
    }
    return parts;
  }
  function bloc(parts) {
    const b = { parts, fonctions: {}, allows: [], blocs: [] };
    prendre("{");
    while (!si("}")) {
      if (si("match")) b.blocs.push(bloc(motif()));
      else if (si("function")) {
        const f = { nom: nom(), params: [], lets: [] };
        prendre("(");
        while (!voir(")")) { f.params.push(nom()); if (!si(",")) break; }
        prendre(")"); prendre("{");
        while (si("let")) { const n = nom(); prendre("="); f.lets.push([n, expr()]); prendre(";"); }
        if (f.lets.length > 10) inconnu(`${f.nom} : plus de 10 let`);
        if (f.params.length > 7) inconnu(`${f.nom} : plus de 7 arguments`);
        prendre("return"); f.corps = expr(); si(";"); prendre("}");
        b.fonctions[f.nom] = f;
      } else {
        prendre("allow");
        const ops = [nom()];
        while (si(",")) ops.push(nom());
        prendre(":"); prendre("if");
        b.allows.push({ ops, c: expr() }); prendre(";");
      }
    }
    return b;
  }
  prendre("rules_version"); prendre("="); prendre("str"); prendre(";");
  prendre("service"); prendre("cloud"); prendre("."); prendre("firestore");
  const racine = bloc([]);
  prendre("fin");
  return racine;
}

// ── Valeurs ───────────────────────────────────────────────────────────────────
class Ensemble { constructor(l) { this.l = [...new Set(l)]; } }
class Ecart { constructor(l) { this.l = l; } }
const estTemps = (x) => !!x && typeof x.toMillis === "function";
const estMap = (x) => !!x && typeof x === "object" && !Array.isArray(x) && !estTemps(x) && !(x instanceof Ensemble) && !(x instanceof Ecart);
const a = (m, k) => Object.prototype.hasOwnProperty.call(m, k);
export function egaux(x, y) {
  if (estTemps(x) && estTemps(y)) return x.toMillis() === y.toMillis();
  if (Array.isArray(x) && Array.isArray(y)) return x.length === y.length && x.every((v, i) => egaux(v, y[i]));
  if (estMap(x) && estMap(y)) return Object.keys(x).length === Object.keys(y).length && Object.keys(x).every((k) => a(y, k) && egaux(x[k], y[k]));
  return x === y;
}
const TYPES = {
  string: (x) => typeof x === "string", bool: (x) => typeof x === "boolean", number: (x) => typeof x === "number",
  int: (x) => Number.isInteger(x), float: (x) => typeof x === "number" && !Number.isInteger(x),
  list: Array.isArray, map: estMap, timestamp: estTemps,
};
const elements = (x) => (Array.isArray(x) ? x : x instanceof Ensemble ? x.l : echec("liste attendue"));
const contient = (l, v) => l.some((x) => egaux(x, v));
const deListe = {
  size: (x) => elements(x).length,
  hasOnly: (x, l) => elements(x).every((v) => contient(elements(l), v)),
  hasAll: (x, l) => elements(l).every((v) => contient(elements(x), v)),
  hasAny: (x, l) => elements(l).some((v) => contient(elements(x), v)),
};
const METHODES = {
  string: {
    size: (s) => s.length, lower: (s) => s.toLowerCase(), trim: (s) => s.trim(),
    split: (s, r) => s.split(new RegExp(r)), matches: (s, r) => new RegExp(`^(?:${r})$`).test(s),
  },
  liste: { ...deListe, concat: (x, l) => [...x, ...l] },
  ensemble: deListe,
  map: {
    size: (m) => Object.keys(m).length, keys: (m) => Object.keys(m),
    get: (m, k, d) => (a(m, k) ? m[k] : d),
    diff: (m, n) => new Ecart([...new Set([...Object.keys(m), ...Object.keys(n)])].filter((k) => !(a(m, k) && a(n, k) && egaux(m[k], n[k])))),
  },
  ecart: { affectedKeys: (e) => new Ensemble(e.l) },
};
const famille = (x) => (typeof x === "string" ? "string" : Array.isArray(x) ? "liste" : x instanceof Ensemble ? "ensemble" : x instanceof Ecart ? "ecart" : estMap(x) ? "map" : null);

// ── Exécution ─────────────────────────────────────────────────────────────────
// contexte : { request, resource, avant(chemin), apres(chemin), acces: Set des documents relus }
// acces compte à part exists, get et getAfter du même document : c'est la lecture la plus prudente des
// limites de Firestore. expressions : nombre d'éléments calculés (Firestore s'arrête à 1 000).
export function autorise(racine, op, chemin, contexte) {
  const segments = ["databases", "(default)", "documents", ...chemin.split("/")];
  const essais = [];
  const parcourir = (b, reste, portee) => {
    const vars = {};
    let k = 0;
    for (const p of b.parts) {
      if (p.tout) { vars[p.nom] = reste.slice(k).join("/"); k = reste.length; break; }
      if (k >= reste.length || (p.fixe && p.fixe !== reste[k])) return;
      if (p.nom) vars[p.nom] = reste[k];
      k += 1;
    }
    const ici = { parent: portee, vars, fonctions: b.fonctions };
    if (k === reste.length) b.allows.filter((x) => x.ops.some((o) => o === op || (o === "read" && ["get", "list"].includes(op)) || (o === "write" && ["create", "update", "delete"].includes(op)))).forEach((x) => essais.push([x.c, ici]));
    b.blocs.forEach((x) => parcourir(x, reste.slice(k), ici));
  };
  parcourir(racine, segments, { parent: null, fonctions: {}, vars: { request: contexte.request, resource: contexte.resource } });
  return essais.some(([c, portee]) => {
    try { return evaluer(c, portee, contexte, 0) === true; } catch (e) {
      if (e instanceof ErreurRegle) { (contexte.erreurs || []).push(e.message); return false; }
      throw e;
    }
  });
}

function trouver(portee, quoi, nom) {
  for (let p = portee; p; p = p.parent) if (a(p[quoi], nom)) return { v: p[quoi][nom], portee: p };
  return null;
}
const nombres = (x, y) => (typeof x === "number" && typeof y === "number" ? null : echec("nombres attendus"));
const comparables = (x, y) => ((typeof x === "number" && typeof y === "number") || (typeof x === "string" && typeof y === "string") || (estTemps(x) && estTemps(y)) ? null : echec("valeurs pas comparables"));
const brut = (x) => (estTemps(x) ? x.toMillis() : x);

function evaluer(n, portee, ctx, prof) {
  ctx.expressions = (ctx.expressions || 0) + 1;
  const ev = (x) => evaluer(x, portee, ctx, prof);
  const bool = (x) => { const v = ev(x); return typeof v === "boolean" ? v : echec("booléen attendu"); };
  switch (n.k) {
    case "val": return n.v;
    case "liste": return n.l.map(ev);
    case "map": return Object.fromEntries(n.l.map(([c, x]) => [c, ev(x)]));
    case "var": { const v = trouver(portee, "vars", n.nom); return v ? v.v : inconnu(`variable inconnue : ${n.nom}`); }
    case "non": return !bool(n.x);
    case "moins": { const v = ev(n.x); return typeof v === "number" ? -v : echec("nombre attendu"); }
    case "si": return bool(n.c) ? ev(n.oui) : ev(n.non);
    case "is": return (TYPES[n.type] || inconnu(`type inconnu : ${n.type}`))(ev(n.g));
    case "chemin": return n.parts.map((p) => { const v = ev(p); return typeof v === "string" && v ? v : echec("chemin invalide"); }).slice(3).join("/");
    case "champ": {
      const x = ev(n.x);
      return estMap(x) && a(x, n.nom) ? x[n.nom] : echec(`champ absent : ${n.nom}`);
    }
    case "index": {
      const x = ev(n.x); const k = ev(n.i);
      if (Array.isArray(x)) return Number.isInteger(k) && k >= 0 && k < x.length ? x[k] : echec("index hors de la liste");
      return estMap(x) && a(x, k) ? x[k] : echec(`clé absente : ${k}`);
    }
    case "bin": {
      if (n.op === "&&") return bool(n.g) && bool(n.d);
      if (n.op === "||") return bool(n.g) || bool(n.d);
      const x = ev(n.g); const y = ev(n.d);
      switch (n.op) {
        case "==": return egaux(x, y);
        case "!=": return !egaux(x, y);
        case "in": return estMap(y) ? a(y, x) : contient(elements(y), x);
        case "+": if (typeof x === "string" && typeof y === "string") return x + y; nombres(x, y); return x + y;
        case "-": nombres(x, y); return x - y;
        case "<": comparables(x, y); return brut(x) < brut(y);
        case "<=": comparables(x, y); return brut(x) <= brut(y);
        case ">": comparables(x, y); return brut(x) > brut(y);
        case ">=": comparables(x, y); return brut(x) >= brut(y);
        default: return inconnu(`opérateur non pris en charge : ${n.op}`);
      }
    }
    case "appel": {
      if (n.f.k === "champ") {
        const x = ev(n.f.x);
        const m = (METHODES[famille(x)] || {})[n.f.nom];
        if (!m) { if (famille(x)) inconnu(`méthode non prise en charge : ${famille(x)}.${n.f.nom}`); echec(`${n.f.nom} sur une valeur absente`); }
        return m(x, ...n.args.map(ev));
      }
      const { nom } = n.f;
      if (["get", "getAfter", "exists", "existsAfter"].includes(nom)) {
        const c = ev(n.args[0]);
        ctx.acces.add(`${nom} ${c}`);
        const d = (nom.endsWith("After") ? ctx.apres : ctx.avant)(c);
        if (nom.startsWith("exists")) return !!d;
        return d ? { data: d } : echec(`document absent : ${c}`);
      }
      if (nom === "string") { const v = ev(n.args[0]); return ["number", "boolean", "string"].includes(typeof v) ? String(v) : echec("valeur pas convertible en texte"); }
      const f = trouver(portee, "fonctions", nom);
      if (!f) return inconnu(`fonction inconnue : ${nom}`);
      if (prof >= 9) inconnu("appels imbriqués sur plus de 10 niveaux");
      const dedans = { parent: f.portee, fonctions: {}, vars: Object.fromEntries(f.v.params.map((p, k) => [p, ev(n.args[k])])) };
      f.v.lets.forEach(([v, e]) => { dedans.vars[v] = evaluer(e, dedans, ctx, prof + 1); });
      return evaluer(f.v.corps, dedans, ctx, prof + 1);
    }
    default: return inconnu(`expression : ${n.k}`);
  }
}
