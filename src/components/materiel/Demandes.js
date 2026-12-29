import React, { useState } from "react";
import { db } from "../../firebase";
import { enMs, jourMq } from "../../pointage/tempsMq";
import { LOT, Refus, creerArticle, enregistrerCommande, enregistrerSortie, refuserDemande, remettreATraiter } from "../../materiel/donnees";
import {
  CONSOMMABLE, TEXTE_MAX, accord, arrondi, articleDemande, derniereLigne, disponible, estEntamee, etatDemande, fmtJour, fmtMoment, fmtNombre,
  fmtQte, idLigne, lireQuantite, norm,
} from "../../materiel/logique";
import { Badge, Bouton, Champ, ChampsArticle, ChoixArticle, Fenetre, Lien, Message, Panneau, Table, useAction } from "./ui";

// Demandes des techniciens : l'app compare au stock et propose de préparer la sortie ou de commander
export default function Demandes({ ctx }) {
  const { aTraiter, demandes, articles, preparees, commandes, admin, action, qui } = ctx;
  const [fenetre, setFenetre] = useState(null);   // { type: "sortie" | "commande" | "refus", d }
  const parDate = (a, b) => a.jour.localeCompare(b.jour) || (enMs(a.creeLe) || 0) - (enMs(b.creeLe) || 0);
  const enCours = demandes.filter((d) => ["commande", "prete"].includes(d.statut) && !aTraiter.includes(d)).sort(parDate);
  const ouEnEst = (d) => (d.statut === "prete" ? `à remettre le ${fmtJour(ctx.sorties.find((s) => s.id === d.sortie)?.jour || d.jour)}`
    : `${d.commande}${d.livraisonPrevue ? `, livraison prévue le ${fmtJour(d.livraisonPrevue)}` : ""}`);
  return (
    <>
      <Panneau titre="À traiter" corps={false}>
        {!aTraiter.length ? <div className="mat-vide">Aucune demande à traiter.</div> : (
          <Table colonnes={["Demandé par", "Article", "Quantité", "Pour le", "En stock", "Remarque", ""]}>
            {aTraiter.slice().sort(parDate).map((d) => {
              const a = articles.find((x) => x.id === articleDemande(d, commandes));
              const dispo = a ? disponible(a, preparees) : 0;
              const arrivee = d.statut === "commande";
              const sortie = arrivee || (a && dispo >= d.quantite);
              const reserve = a ? preparees.get(a.id) || 0 : 0;
              const bon = arrivee && commandes.find((c) => c.id === d.commande);
              const ouvrir = (type) => { action.effacer(); setFenetre({ type, d }); };
              return (
                <tr key={d.id}>
                  <td><b>{d.technicien}</b><span className="mat-note">{fmtMoment(d.creeLe)}</span></td>
                  <td>{d.nom}{!a && <span className="mat-note">Article ajouté par le technicien</span>}{arrivee && <span className="mat-note">{bon ? `Livré avec ${d.commande}` : `${d.commande} introuvable`}</span>}</td>
                  <td>{fmtQte(d.quantite, d.unite)}</td>
                  <td>{fmtJour(d.jour)}</td>
                  <td><Badge ton={a && dispo >= d.quantite ? "vert" : "rouge"}>{a ? fmtQte(a.enStock, a.unite) : "0"}</Badge>
                    {reserve > 0 && <span className="mat-note">dont {fmtNombre(reserve)} déjà {accord("préparé", reserve)}</span>}</td>
                  <td>{d.remarque}{d.chantier && <span className="mat-note">{d.chantier}</span>}</td>
                  <td>
                    <Bouton onClick={() => ouvrir(sortie ? "sortie" : "commande")}>{sortie ? "Préparer la sortie" : "Ajouter à une commande"}</Bouton>
                    {arrivee ? <div><Lien disabled={action.occupe} onClick={() => action.faire(() => remettreATraiter(db, qui, d), "La demande est de nouveau à traiter : tu peux la commander.")}>remettre à traiter</Lien></div> : <div><Lien onClick={() => ouvrir(sortie ? "commande" : "sortie")}>{sortie ? "ou commander" : "ou préparer la sortie"}</Lien>
                      {admin && <> <Lien onClick={() => ouvrir("refus")}>refuser</Lien></>}</div>}
                  </td>
                </tr>
              );
            })}
          </Table>
        )}
      </Panneau>
      {enCours.length > 0 && (
        <Panneau titre="En cours" corps={false}>
          <Table colonnes={["Demandé par", "Article", "Quantité", "Pour le", "Où ça en est"]}>
            {enCours.map((d) => (
              <tr key={d.id}><td><b>{d.technicien}</b></td><td>{d.nom}</td><td>{fmtQte(d.quantite, d.unite)}</td><td>{fmtJour(d.jour)}</td>
                <td><Badge {...etatDemande(d)} /> <span className="mat-note" style={{ display: "inline" }}>{ouEnEst(d)}</span></td></tr>
            ))}
          </Table>
        </Panneau>
      )}
      {fenetre && fenetre.type !== "refus" && <Traiter key={fenetre.d.id + fenetre.type} {...fenetre} ctx={ctx} onFermer={() => setFenetre(null)} />}
      {fenetre?.type === "refus" && <Refuser d={fenetre.d} ctx={ctx} onFermer={() => setFenetre(null)} />}
    </>
  );
}

function Refuser({ d, ctx, onFermer }) {
  const [motif, setMotif] = useState("");
  const local = useAction();
  return (
    <Fenetre titre={`Refuser : ${d.nom}`} onFermer={onFermer}>
      <Champ label={`Pourquoi (lu par ${d.technicien})`}><textarea value={motif} maxLength={TEXTE_MAX} onChange={(e) => setMotif(e.target.value)} /></Champ>
      <Message message={local.message} />
      <Bouton disabled={local.occupe || motif.trim().length < 3} onClick={async () => { if (await local.faire(() => refuserDemande(db, ctx.qui, d, motif))) onFermer(); }}>Refuser la demande</Bouton>
    </Fenetre>
  );
}

// Préparer la sortie, ou ajouter à un bon de commande. Un article écrit à la main par le technicien est
// d'abord rattaché à un article du stock, ou créé.
function Traiter({ type, d, ctx, onFermer }) {
  const { qui, articles, preparees, sorties, commandes, aujourdhui, annee, bonModifie } = ctx;
  const [article, setArticle] = useState(() => articles.find((a) => a.id === articleDemande(d, commandes) && a.actif !== false)?.id || "");
  const [neuf, setNeuf] = useState({ nom: d.nom, categorie: CONSOMMABLE, unite: d.unite });
  const [quantite, setQuantite] = useState(fmtNombre(d.quantite));
  const [jour, setJour] = useState(d.jour < aujourdhui ? aujourdhui : d.jour);
  const brouillons = commandes.filter((c) => c.statut === "brouillon").sort((x, y) => y.id.localeCompare(x.id));
  const [choix, setBon] = useState(brouillons[0]?.id || "");
  const bon = brouillons.some((c) => c.id === choix) ? choix : "";   // parti à la validation entre-temps : nouveau bon
  const [fournisseur, setFournisseur] = useState("");
  const local = useAction();
  const a = articles.find((x) => x.id === article);
  const enregistrer = async () => {
    const q = lireQuantite(quantite, a ? a.unite : neuf.unite);
    if (q === null) return local.alerter("Quantité à corriger.");
    if (!a && article !== "libre") return local.alerter("Choisis l'article du stock.");
    if (!a && !neuf.nom.trim()) return local.alerter("Écris le nom de l'article.");
    if (type === "sortie" && jour < jourMq(Date.now())) return local.alerter("Choisis un jour à partir d'aujourd'hui.");
    if (type === "commande" && bonModifie) return local.alerter("Un bon de commande est ouvert avec des changements pas enregistrés. Enregistre-le d'abord, dans l'onglet Bons de commande.");
    if (type === "commande" && !bon && !fournisseur.trim()) return local.alerter("Écris le nom du fournisseur.");
    let numero = null;
    const ok = await local.faire(async () => {
      let art = a;
      if (!art) {
        if (type === "sortie") throw new Refus("Cet article n'est pas en stock : ajoute-le d'abord à une commande, ou note-le dans l'onglet Stock.");
        const meme = articles.find((x) => norm(x.nom) === norm(neuf.nom));
        if (meme) throw new Refus(`« ${meme.nom} » existe déjà : choisis-le dans la liste.`);
        const id = await creerArticle(db, qui, neuf);
        art = { ...neuf, id, nom: neuf.nom.trim(), enStock: 0, abime: 0 };
        setArticle(id);   // si la suite échoue, l'article n'est pas créé une deuxième fois
      }
      if (type === "sortie") {
        if (q > disponible(art, preparees)) throw new Refus(`Stock libre : ${fmtQte(Math.max(0, disponible(art, preparees)), art.unite)}. Baisse la quantité, ou commande.`);
        const f = sorties.find((s) => s.statut === "preparee" && s.technicien === d.technicien && s.jour === jour && !estEntamee(s) && s.lignes.length < 30);
        const lignes = f ? f.lignes : [];
        await enregistrerSortie(db, qui, f || null, {
          technicien: d.technicien, jour,
          lignes: [...lignes, { id: idLigne(lignes), article: art.id, nom: art.nom, unite: art.unite, categorie: art.categorie, quantite: q, demande: d.id }],
        });
      } else {
        const c = commandes.find((x) => x.id === bon) || null;
        const base = c || { fournisseur, livraisonPrevue: "", port: 0, lignes: [] };
        const pour = `Demande de ${d.technicien}`;
        // Une ligne se retire d'un bloc : pas plus de demandes dessus que ce qui s'enregistre en une fois
        const i = base.lignes.findIndex((l) => l.article === art.id && l.demandes.length < LOT);
        const connue = derniereLigne(commandes, art.id, base.fournisseur);
        const lignes = i >= 0
          ? base.lignes.map((l, k) => (k === i ? { ...l, quantite: arrondi(l.quantite + q), demandes: [...l.demandes, d.id], pour: l.pour.includes(pour) ? l.pour : [l.pour, pour].filter(Boolean).join(", ") } : l))
          : [...base.lignes, { id: idLigne(base.lignes), article: art.id, nom: art.nom, unite: art.unite, reference: connue?.reference || "", pour, quantite: q, prixHT: connue ? connue.prixHT : null, demandes: [d.id] }];
        numero = await enregistrerCommande(db, qui, c, { ...base, lignes }, { annee, connues: commandes });
      }
    });
    if (ok) { onFermer(); if (numero) ctx.ouvrirBon(numero); else ctx.action.dire(`Sortie préparée pour ${d.technicien}, le ${fmtJour(jour)}.`); }
    return ok;
  };
  const q0 = lireQuantite(quantite, (a || neuf).unite);
  return (
    <Fenetre titre={type === "sortie" ? `Préparer la sortie pour ${d.technicien}` : "Ajouter à une commande"} onFermer={onFermer}>
      <p style={{ margin: "0 0 12px" }}>Demande : {d.nom}, {fmtQte(d.quantite, d.unite)}, pour le {fmtJour(d.jour)}</p>
      <Champ label="Article du stock"><ChoixArticle articles={articles} value={article} onChange={setArticle} preparees={preparees} libre={type === "commande" ? "Nouvel article" : null} /></Champ>
      {article === "libre" && <ChampsArticle v={neuf} onChange={setNeuf} />}
      <Champ label={`Quantité${(a || neuf).unite !== "unité" ? ` (${(a || neuf).unite})` : ""}`}><input inputMode="decimal" value={quantite} onChange={(e) => setQuantite(e.target.value)} /></Champ>
      {type === "sortie" && q0 !== null && q0 < d.quantite && <p className="mat-note" style={{ margin: "-6px 0 12px" }}>C'est moins que demandé. {d.technicien} devra refaire une demande pour le reste.</p>}
      {type === "sortie" && <Champ label="Jour de la sortie"><input type="date" min={aujourdhui} value={jour} onChange={(e) => setJour(e.target.value || jourMq(Date.now()))} /></Champ>}
      {type === "commande" && (
        <>
          <Champ label="Bon de commande"><select value={bon} onChange={(e) => setBon(e.target.value)}>
            {brouillons.map((c) => <option key={c.id} value={c.id}>{c.id}, {c.fournisseur}</option>)}<option value="">Nouveau bon</option></select></Champ>
          {!bon && <Champ label="Fournisseur"><input value={fournisseur} maxLength={80} list="mat-fournisseurs" onChange={(e) => setFournisseur(e.target.value)} />
            <datalist id="mat-fournisseurs">{[...new Set(commandes.map((c) => c.fournisseur))].map((f) => <option key={f} value={f} />)}</datalist></Champ>}
        </>
      )}
      <Message message={local.message} />
      <Bouton disabled={local.occupe} onClick={enregistrer}>{type === "sortie" ? "Préparer la sortie" : "Ajouter au bon"}</Bouton>
    </Fenetre>
  );
}
