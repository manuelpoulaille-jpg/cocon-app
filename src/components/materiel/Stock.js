import React, { useRef, useState } from "react";
import { db } from "../../firebase";
import { chargerListeDepart, corrigerStock, creerArticle, modifierArticle, suivreMouvements, Refus } from "../../materiel/donnees";
import {
  CONSOMMABLE, EQUIPEMENT, LISTE_DEPART, TEXTE_MAX, TYPES_MOUVEMENT, accord, arrondi, etatStock, fmtMoment, fmtNombre, fmtQte, libelleMouvement,
  lireQuantite, manquantsDepart, nombre, norm, parNom, resteDehors,
} from "../../materiel/logique";
import { Badge, Bouton, Champ, ChampsArticle, Fenetre, Lien, Message, Panneau, Table, useAction, useSuivi } from "./ui";

export default function Stock({ ctx }) {
  const { articles, sorties, quantites, preparees, action, qui } = ctx;
  const [filtre, setFiltre] = useState("Tout");
  const [fenetre, setFenetre] = useState(null);   // { type: "article" | "correction", a }
  const mouvements = useSuivi(suivreMouvements(db));
  const visibles = articles.filter((a) => (filtre === "Tout" ? true : a.actif !== false && a.categorie === filtre)).sort((a, b) => (a.actif === false) - (b.actif === false) || parNom(a, b));
  const dehors = (a) => sorties.filter((s) => s.statut === "remise").flatMap((s) => s.lignes
    .filter((l) => l.article === a.id && l.categorie === EQUIPEMENT && resteDehors(s, l) > 0).map((l) => `${fmtNombre(resteDehors(s, l))} ${accord("sorti", resteDehors(s, l), l.unite)} avec ${s.technicien}`));
  const manquants = articles.length < LISTE_DEPART.length ? manquantsDepart(articles).length : 0;
  const ouvrir = (type, a) => { action.effacer(); setFenetre({ type, a }); };
  return (
    <>
      <Panneau corps={false} titre="Articles" droite={<>
        {[[CONSOMMABLE, "Consommables"], [EQUIPEMENT, "Équipement"], ["Tout", "Tout"]].map(([k, l]) => <button key={k} type="button" className={`mat-onglet ${filtre === k ? "actif" : ""}`} onClick={() => setFiltre(k)}>{l}</button>)}
        <Bouton onClick={() => ouvrir("article", null)}>+ Nouvel article</Bouton></>}>
        {manquants > 0 && (
          <div className="mat-vide">{!articles.length && <p style={{ marginBottom: 12 }}>Aucun article pour le moment.</p>}
            <Bouton disabled={action.occupe} onClick={() => action.faire(() => chargerListeDepart(db, qui), "Liste ajoutée. Compte maintenant chaque article avec « Corriger ».")}>Ajouter la liste de départ ({manquants} {accord("article", manquants)})</Bouton></div>
        )}
        {visibles.length > 0 && (
          <Table colonnes={["Article", "En stock", "Seuil", "Achat accepté", "", ""]}>
            {visibles.map((a) => {
              const etat = etatStock(a, quantites);
              const reserve = preparees.get(a.id) || 0;
              const notes = [reserve > 0 && `dont ${fmtNombre(reserve)} déjà ${accord("préparé", reserve, a.unite)}`, ...dehors(a), nombre(a.abime) > 0 && `${fmtNombre(a.abime)} ${accord("abîmé", a.abime, a.unite)}, à réparer`, a.actif === false && "plus utilisé"].filter(Boolean);
              const accepte = quantites.arrivage.get(a.id);
              return (
                <tr key={a.id} style={a.actif === false ? { opacity: 0.55 } : undefined}>
                  <td>{a.nom}</td><td>{fmtQte(a.enStock, a.unite)}</td><td>{a.seuil ? fmtNombre(a.seuil) : ""}</td><td>{accepte ? fmtQte(accepte, a.unite) : ""}</td>
                  <td>{a.actif !== false && etat && <Badge {...etat} />}{notes.map((n) => <span key={n} className="mat-note">{n}</span>)}</td>
                  <td style={{ whiteSpace: "nowrap" }}><Lien onClick={() => ouvrir("correction", a)}>Corriger</Lien>{"  "}<Lien onClick={() => ouvrir("article", a)}>Modifier</Lien></td>
                </tr>
              );
            })}
          </Table>
        )}
      </Panneau>
      <Panneau titre="Entrées et sorties" corps={false}>
        {mouvements.erreur && <div className="mat-vide">Le journal n'a pas pu se charger.</div>}
        {mouvements.pret && !mouvements.erreur && !mouvements.docs.length && <div className="mat-vide">Rien pour le moment.</div>}
        {mouvements.docs.map((m) => (
          <div key={m.id} style={{ display: "flex", gap: 12, alignItems: "center", padding: "9px 14px", borderBottom: "0.5px solid #f0ede8" }}>
            <span style={{ width: 84, flexShrink: 0 }}><Badge {...TYPES_MOUVEMENT[m.type]} /></span>
            <span>{m.nom}, {libelleMouvement(m)}<span className="mat-note">{[m.technicien, m.achat && "achat arrivé", fmtMoment(m.creeLe), m.parNom && m.parNom !== m.technicien && `par ${m.parNom}`, m.motif].filter(Boolean).join(", ")}</span></span>
          </div>
        ))}
        <p className="mat-note" style={{ padding: 14 }}>Chaque ligne garde le nom et l'heure. Une erreur se corrige par une nouvelle ligne, jamais en effaçant.</p>
      </Panneau>
      {fenetre?.type === "article" && <FicheArticle ctx={ctx} a={fenetre.a} onFermer={() => setFenetre(null)} />}
      {fenetre?.type === "correction" && <Correction ctx={ctx} a={fenetre.a} onFermer={() => setFenetre(null)} />}
    </>
  );
}

function FicheArticle({ ctx, a, onFermer }) {
  const { admin, qui, articles, sorties, achats } = ctx;
  const [v, setV] = useState(a ? { nom: a.nom, categorie: a.categorie, unite: a.unite } : { nom: "", categorie: CONSOMMABLE, unite: "unité" });
  const [seuil, setSeuil] = useState(a?.seuil ? fmtNombre(a.seuil) : "");
  const [actif, setActif] = useState(a ? a.actif !== false : true);
  const essai = useRef({});
  const local = useAction();
  // L'unité ne change plus dès que l'article a du stock, ou figure sur une fiche ou un achat en cours
  const utilise = a && (nombre(a.enStock) !== 0 || nombre(a.abime) !== 0 || sorties.some((s) => s.lignes.some((l) => l.article === a.id))
    || achats.some((x) => x.article === a.id));
  const enregistrer = async () => {
    const s = seuil.trim() ? lireQuantite(seuil, v.unite, { zero: true }) : 0;
    if (!v.nom.trim()) return local.alerter("Écris le nom de l'article.");
    if (s === null) return local.alerter("Seuil à corriger.");
    const ok = await local.faire(async () => {
      if (articles.some((x) => x.id !== a?.id && norm(x.nom) === norm(v.nom))) throw new Refus("Un article porte déjà ce nom.");
      const champs = { ...v, nom: v.nom.trim(), ...(admin ? { seuil: s } : {}) };
      if (a) await modifierArticle(db, a, { ...champs, actif });
      else await creerArticle(db, qui, champs, { essai: essai.current });
    });
    if (ok) onFermer();
    return ok;
  };
  return (
    <Fenetre titre={a ? a.nom : "Nouvel article"} onFermer={onFermer}>
      <ChampsArticle v={v} onChange={setV} uniteFixe={!!utilise} />
      {admin && <Champ label="Seuil : en dessous, l'article est à acheter (vide = pas d'alerte)"><input inputMode="decimal" value={seuil} onChange={(e) => setSeuil(e.target.value)} /></Champ>}
      {a && <label style={{ display: "flex", gap: 8, alignItems: "center", marginBottom: 14 }}><input type="checkbox" checked={!actif} onChange={(e) => setActif(!e.target.checked)} /> Ne plus utiliser cet article</label>}
      <Message message={local.message} />
      <Bouton disabled={local.occupe} onClick={enregistrer}>Enregistrer</Bouton>
    </Fenetre>
  );
}

// On tape ce qu'on a compté : l'app calcule l'écart et l'écrit dans le journal. a est l'article à
// l'ouverture de la fenêtre : si son stock bouge entre-temps, la correction est refusée.
function Correction({ ctx, a, onFermer }) {
  const [compte, setCompte] = useState(fmtNombre(nombre(a.enStock)));
  const [abime, setAbime] = useState(fmtNombre(nombre(a.abime)));
  const [motif, setMotif] = useState("");
  const reserve = ctx.preparees.get(a.id) || 0;
  const local = useAction();
  const enregistrer = async () => {
    const [c, b] = [lireQuantite(compte, a.unite, { zero: true }), lireQuantite(abime, a.unite, { zero: true })];
    if (c === null || b === null) return local.alerter("Quantité à corriger.");
    const [delta, deltaAbime] = [arrondi(c - nombre(a.enStock)), arrondi(b - nombre(a.abime))];
    if (!delta && !deltaAbime) return local.alerter("Rien ne change : c'est déjà le stock noté.");
    if (motif.trim().length < 3) return local.alerter("Écris pourquoi (inventaire, réparé, erreur de saisie…).");
    if (await local.faire(() => corrigerStock(db, ctx.qui, a, { delta, deltaAbime, motif }))) onFermer();
    return true;
  };
  return (
    <Fenetre titre={`Corriger : ${a.nom}`} onFermer={onFermer}>
      {reserve > 0 && <p style={{ margin: "0 0 12px", color: "#6b4a31" }}>{fmtQte(reserve, a.unite)} dans une sortie préparée, pas encore signée : à compter aussi.</p>}
      <div className="mat-ligne">
        <Champ label={`Compté en bon état${a.unite !== "unité" ? ` (${a.unite})` : ""}`}><input inputMode="decimal" value={compte} onChange={(e) => setCompte(e.target.value)} /></Champ>
        <Champ label="Compté abîmé"><input inputMode="decimal" value={abime} onChange={(e) => setAbime(e.target.value)} /></Champ>
      </div>
      <Champ label="Pourquoi"><input value={motif} maxLength={TEXTE_MAX} onChange={(e) => setMotif(e.target.value)} placeholder="Inventaire" /></Champ>
      <Message message={local.message} />
      <Bouton disabled={local.occupe} onClick={enregistrer}>Enregistrer la correction</Bouton>
    </Fenetre>
  );
}
