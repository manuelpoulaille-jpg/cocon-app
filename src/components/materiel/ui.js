import React, { useEffect, useRef, useState } from "react";
import { messageErreur } from "../../materiel/donnees";
import { CATEGORIES, CONSOMMABLE, NOM_MAX, SIGNATURE_MAX, UNITES, accord, disponible, fmtNombre, fmtQte, parNom } from "../../materiel/logique";
import { jourMq } from "../../pointage/tempsMq";

// Éléments communs aux écrans « Matériel » (technicien, bureau, direction)
const CSS = `
.mat{padding:16px;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif;color:#1a1a1a;font-size:13px}
.mat *{box-sizing:border-box}
.mat fieldset{border:0;margin:0;padding:0;min-width:0}
.mat-onglets{display:flex;gap:6px;flex-wrap:wrap;margin-bottom:14px}
.mat-onglet{padding:8px 14px;border-radius:8px;border:0.5px solid #d8d4cd;background:white;color:#555;font-size:12px;cursor:pointer}
.mat-onglet.actif{background:#35B499;border-color:#35B499;color:white;font-weight:600}
.mat-panneau{background:white;border:0.5px solid #e0ddd8;border-radius:10px;margin-bottom:14px;overflow:hidden}
.mat-tete{display:flex;align-items:center;gap:8px;flex-wrap:wrap;padding:11px 14px;border-bottom:0.5px solid #e8e5e0}
.mat-titre{font-size:13px;font-weight:600;margin:0}
.mat-droite{margin-left:auto;display:flex;gap:8px;flex-wrap:wrap;align-items:center}
.mat-corps{padding:14px}
.mat-table-zone{overflow-x:auto;-webkit-overflow-scrolling:touch}
.mat-table{width:100%;border-collapse:collapse;font-size:12px;min-width:620px}
.mat-table th{text-align:left;font-size:10px;font-weight:500;color:#888;text-transform:uppercase;letter-spacing:.6px;padding:8px 12px;border-bottom:0.5px solid #e8e5e0;white-space:nowrap}
.mat-table td{padding:9px 12px;border-bottom:0.5px solid #f0ede8;vertical-align:middle}
.mat-table tr:last-child td{border-bottom:none}
.mat-table .num{text-align:right;white-space:nowrap}
.mat-note{display:block;font-size:11px;color:#888;margin-top:2px}
.mat-vide{padding:20px 14px;color:#999;text-align:center}
.mat-btn{padding:8px 14px;border-radius:8px;border:none;background:#35B499;color:white;font-size:12px;font-weight:600;cursor:pointer;line-height:1.2}
.mat-btn.clair{background:white;color:#333;border:0.5px solid #ccc;font-weight:500}
.mat-btn.rouge{background:white;color:#c0392b;border:0.5px solid #e0a9a2;font-weight:500}
.mat-btn.large{width:100%;padding:13px;font-size:14px;border-radius:10px}
.mat-btn:disabled{opacity:.55;cursor:default}
.mat-lien{background:none;border:none;color:#1f7a6e;font-size:11px;text-decoration:underline;cursor:pointer;padding:4px 0}
.mat-lien+.mat-lien{margin-left:12px}
.mat-badge{display:inline-block;font-size:11px;font-weight:500;padding:3px 9px;border-radius:20px;white-space:nowrap}
.mat-champ{display:block;margin-bottom:12px}
.mat-champ>span{display:block;font-size:12px;color:#666;font-weight:500;margin-bottom:4px}
.mat input:not([type=checkbox]),.mat select,.mat textarea{width:100%;padding:9px 10px;font-size:14px;border:1px solid #ddd;border-radius:8px;background:white;color:#1a1a1a;font-family:inherit}
.mat textarea{min-height:60px;resize:vertical}
.mat input.court{width:90px;flex:none}
.mat-ligne{display:grid;grid-template-columns:repeat(auto-fit,minmax(150px,1fr));gap:12px}
.mat-actions{display:flex;gap:8px;flex-wrap:wrap;margin-top:12px}
.mat-msg{padding:10px 14px;border-radius:8px;margin-bottom:12px;background:#e1f5ee;color:#0e6b50}
.mat-msg.erreur{background:#fdecea;color:#b03a2e}
.mat-haut{position:sticky;top:8px;z-index:20}
.mat-haut .mat-msg{box-shadow:0 3px 14px rgba(0,0,0,.16)}
.mat-voile{position:fixed;inset:0;background:rgba(0,0,0,.45);display:flex;align-items:flex-start;justify-content:center;padding:24px 12px;overflow-y:auto;z-index:300}
.mat-fenetre{background:white;border-radius:12px;width:100%;max-width:560px;padding:18px}
.mat-fenetre h3{font-size:15px;margin:0 0 14px}
.mat-kpis{display:grid;grid-template-columns:repeat(auto-fit,minmax(150px,1fr));gap:10px;margin-bottom:14px}
.mat-kpi{background:white;border:0.5px solid #e0ddd8;border-radius:10px;padding:13px 15px;text-align:left;cursor:pointer;font-family:inherit;color:inherit}
.mat-kpi b{display:block;font-size:22px;margin-top:4px}
.mat-pas{display:flex;align-items:center;gap:8px}
.mat-pas button{width:44px;height:44px;border-radius:10px;border:1px solid #ddd;background:white;font-size:20px;cursor:pointer;flex-shrink:0}
.mat-pas input{text-align:center}
.mat-signature{display:block;width:100%;max-width:420px;height:auto;border:1.5px dashed #b9b4ab;border-radius:10px;background:white;touch-action:none;cursor:crosshair}
@media (max-width:640px){
.mat-table{min-width:0;font-size:13px}
.mat-table,.mat-table tbody,.mat-table tr,.mat-table td{display:block}
.mat-table thead,.mat-table td:empty{display:none}
.mat-table tr{padding:10px 14px;border-bottom:0.5px solid #f0ede8}
.mat-table tr:last-child{border-bottom:none}
.mat-table td{padding:2px 0;border:none}
.mat-table td:first-child{font-weight:600}
.mat-table td:first-child .mat-note{font-weight:400}
.mat-table td[data-titre]:not(:first-child)::before{content:attr(data-titre) " : ";color:#888}
.mat-table td:last-child:not([data-titre]){padding-top:7px}
}
`;
export const Style = () => <style>{CSS}</style>;

const TONS = {
  gris: ["#efedea", "#666"], marron: ["#f5e8d8", "#6b4a31"], vert: ["#e1f5ee", "#0e6b50"],
  plein: ["#35B499", "white"], rouge: ["#fdecea", "#b03a2e"],
};
export const Badge = ({ ton = "gris", label, children }) => (
  <span className="mat-badge" style={{ background: TONS[ton][0], color: TONS[ton][1] }}>{label}{children}</span>
);
export const Panneau = ({ titre, droite, corps = true, children }) => (
  <section className="mat-panneau">
    {(titre || droite) && <div className="mat-tete"><h2 className="mat-titre">{titre}</h2>{droite && <div className="mat-droite">{droite}</div>}</div>}
    {corps ? <div className="mat-corps">{children}</div> : children}
  </section>
);
// Sur téléphone, chaque ligne devient un bloc : les boutons du bout ne sont plus cachés à droite, et le
// titre de la colonne est écrit devant la valeur
const titrer = (tr, colonnes) => React.cloneElement(tr, {}, React.Children.toArray(tr.props.children).map((td, i) => (
  colonnes[i] && !td.props.colSpan ? React.cloneElement(td, { "data-titre": colonnes[i].replace("#", "") }) : td)));
export const Table = ({ colonnes, children }) => (
  <div className="mat-table-zone"><table className="mat-table">
    <thead><tr>{colonnes.map((c, i) => <th key={i} className={c.startsWith("#") ? "num" : ""}>{c.replace("#", "")}</th>)}</tr></thead>
    <tbody>{React.Children.map(children, (tr) => titrer(tr, colonnes))}</tbody>
  </table></div>
);
export const Champ = ({ label, children }) => <label className="mat-champ"><span>{label}</span>{children}</label>;
export const Bouton = ({ genre = "", ...p }) => <button type="button" className={`mat-btn ${genre}`} {...p} />;
export const Lien = (p) => <button type="button" className="mat-lien" {...p} />;

export function Fenetre({ titre, onFermer, fermer = "Fermer", children }) {
  return (
    <div className="mat-voile" role="dialog" aria-label={titre}>
      <div className="mat-fenetre"><h3>{titre}</h3>{children}
        <div className="mat-actions"><Bouton genre="clair" onClick={onFermer}>{fermer}</Bouton></div>
      </div>
    </div>
  );
}

export const Chargement = () => <div className="mat-vide">Chargement… Si ça dure, vérifie le réseau.</div>;

// Lecture refusée ou impossible. Firestore ne la relance pas de lui-même.
export const Panne = ({ erreur }) => (
  <div className="mat"><Style /><Message message={{ texte: messageErreur(erreur), erreur: true }} /><Lien onClick={() => window.location.reload()}>Recharger l'application</Lien></div>
);

// Si l'écran Matériel plante, seul cet onglet affiche un message : le reste de l'application continue
export class Garde extends React.Component {
  state = { plante: false };
  static getDerivedStateFromError() { return { plante: true }; }
  componentDidCatch(e) { console.warn("Matériel :", e); }
  render() {
    if (!this.state.plante) return this.props.children;
    return <div className="mat"><Style /><Panneau>Cette page n'a pas pu s'afficher. <Lien onClick={() => window.location.reload()}>Recharger l'application</Lien></Panneau></div>;
  }
}

// Jour en cours en Martinique. Suit le passage de minuit, même si l'application est restée ouverte.
export function useAujourdhui() {
  const [jour, setJour] = useState(() => jourMq(Date.now()));
  useEffect(() => {
    const voir = () => setJour(jourMq(Date.now()));
    const minuterie = setInterval(voir, 60000);
    document.addEventListener("visibilitychange", voir);
    return () => { clearInterval(minuterie); document.removeEventListener("visibilitychange", voir); };
  }, []);
  return jour;
}

// Suivi en direct d'une liste. cle : la lecture recommence quand elle change.
export function useSuivi(suivre, cle = "") {
  const [etat, setEtat] = useState({ cle: null, docs: [], pret: false, erreur: null });
  useEffect(() => suivre(
    (docs) => setEtat({ cle, docs, pret: true, erreur: null }),
    (erreur) => { console.warn("Matériel :", erreur); setEtat({ cle, docs: [], pret: true, erreur }); },
  ), [cle]);
  return etat.cle === cle ? etat : { docs: [], pret: false, erreur: null };
}

// Enregistrement en cours, message de réussite ou d'erreur. faire() rend vrai si tout est enregistré.
export function useAction() {
  const [occupe, setOccupe] = useState(false);
  const [message, setMessage] = useState(null);
  const enCours = useRef(false);
  const faire = async (action, reussite = "") => {
    if (enCours.current) return false;   // double appui
    enCours.current = true;
    setOccupe(true); setMessage(null);
    try {
      await action();
      if (reussite) setMessage({ texte: reussite });
      return true;
    } catch (e) {
      console.warn("Matériel :", e);
      setMessage({ texte: messageErreur(e), erreur: true });
      return false;
    } finally { enCours.current = false; setOccupe(false); }
  };
  const alerter = (texte) => { setMessage({ texte, erreur: true }); return false; };
  return { occupe, message, faire, alerter, dire: (texte) => setMessage({ texte }), effacer: () => setMessage(null) };
}
export const Message = ({ message }) => (message
  ? <div className={`mat-msg ${message.erreur ? "erreur" : ""}`} role={message.erreur ? "alert" : "status"}>{message.texte}</div> : null);

export const actifs = (articles) => articles.filter((a) => a.actif !== false).sort(parNom);
const enStock = (a, preparees) => {
  const libre = disponible(a, preparees);
  return libre === a.enStock ? `${fmtQte(a.enStock, a.unite)} en stock`
    : `${fmtNombre(Math.max(0, libre))} ${accord("disponible", libre)} sur ${fmtQte(a.enStock, a.unite)}`;
};
// Liste des articles en usage. preparees : le stock s'affiche à côté du nom (bureau seulement), moins ce
// qui attend déjà dans une fiche de sortie.
export function ChoixArticle({ articles, value, onChange, preparees, libre, label = "Article" }) {
  return (
    <select aria-label={label} value={value} onChange={(e) => onChange(e.target.value)}>
      <option value="">Choisir un article</option>
      {CATEGORIES.map((c) => (
        <optgroup key={c} label={c === CONSOMMABLE ? "Consommables" : "Équipement"}>
          {actifs(articles).filter((a) => a.categorie === c).map((a) => (
            <option key={a.id} value={a.id}>{a.nom}{preparees ? ` (${enStock(a, preparees)})` : ""}</option>
          ))}
        </optgroup>
      ))}
      {libre && <option value="libre">{libre}</option>}
    </select>
  );
}
export const ChampsArticle = ({ v, onChange, uniteFixe }) => (
  <>
    <Champ label="Nom de l'article"><input value={v.nom} maxLength={NOM_MAX} onChange={(e) => onChange({ ...v, nom: e.target.value })} /></Champ>
    <div className="mat-ligne">
      <Champ label="Catégorie"><select value={v.categorie} onChange={(e) => onChange({ ...v, categorie: e.target.value })}>{CATEGORIES.map((c) => <option key={c}>{c}</option>)}</select></Champ>
      <Champ label="Compté en"><select value={v.unite} disabled={uniteFixe} onChange={(e) => onChange({ ...v, unite: e.target.value })}>{UNITES.map((u) => <option key={u}>{u}</option>)}</select></Champ>
    </div>
  </>
);

// Signature au doigt ou à la souris. onChange reçoit l'image, ou "" tant qu'il n'y a pas de vrai trait :
// un appui par erreur ne compte pas comme une signature.
// Le cadre garde les proportions de l'image à l'écran, sinon la signature serait étirée sur le bon.
const [LARGEUR, HAUTEUR, TRAIT_MINI] = [600, 330, 80];
export function Signature({ onChange, disabled }) {
  const zone = useRef(null);
  const trait = useRef({ dernier: null, longueur: 0, doigt: null });
  const vider = () => {
    const c = zone.current.getContext("2d");
    c.fillStyle = "white"; c.fillRect(0, 0, LARGEUR, HAUTEUR);
    c.lineWidth = 3.5; c.lineCap = "round"; c.lineJoin = "round"; c.strokeStyle = "#1a1a1a";
    trait.current = { dernier: null, longueur: 0, doigt: null };
  };
  useEffect(vider, []);
  const point = (e) => {
    const b = zone.current.getBoundingClientRect();
    return [((e.clientX - b.left) * LARGEUR) / (b.width || LARGEUR), ((e.clientY - b.top) * HAUTEUR) / (b.height || HAUTEUR)];
  };
  // Un seul doigt à la fois : la paume ou l'autre pouce posés sur le cadre ne tracent rien
  const debut = (e) => {
    if (disabled || trait.current.dernier) return;
    e.currentTarget.setPointerCapture?.(e.pointerId);
    Object.assign(trait.current, { dernier: point(e), doigt: e.pointerId });
  };
  const bouge = (e) => {
    const { dernier, doigt } = trait.current;
    if (!dernier || e.pointerId !== doigt) return;
    const [x, y] = point(e);
    const c = zone.current.getContext("2d");
    c.beginPath(); c.moveTo(...dernier); c.lineTo(x, y); c.stroke();
    trait.current.longueur += Math.hypot(x - dernier[0], y - dernier[1]);
    trait.current.dernier = [x, y];
  };
  const fin = (e) => {
    if (!trait.current.dernier || e.pointerId !== trait.current.doigt) return;
    trait.current.dernier = null;
    if (trait.current.longueur >= TRAIT_MINI) onChange(imageLegere(zone.current));
  };
  return (
    <div className="mat-champ">
      <span>Ta signature</span>
      <canvas ref={zone} className="mat-signature" width={LARGEUR} height={HAUTEUR} aria-label="Ta signature"
        onPointerDown={debut} onPointerMove={bouge} onPointerUp={fin} onPointerCancel={fin} />
      <Lien disabled={disabled} onClick={() => { vider(); onChange(""); }}>Effacer</Lien>
    </div>
  );
}
// Les règles d'accès limitent la taille de l'image : on baisse la qualité d'une signature très chargée
function imageLegere(canevas) {
  const image = [0.6, 0.4, 0.2, 0.1].map((q) => () => canevas.toDataURL("image/jpeg", q));
  for (const essai of image) { const i = essai(); if (i.length <= SIGNATURE_MAX) return i; }
  return "";
}
