import React, { useRef, useState } from "react";
import { db } from "../../firebase";
import { JOUR, enMs, jourMq } from "../../pointage/tempsMq";
import { accepterAchat, mettreAuxAchats, noterEntree, refuserAchat, retirerAchat } from "../../materiel/donnees";
import { BUREAU, DIRECTION, ETATS_ACHAT, aAcheter, arrondi, fmtJour, fmtNombre, fmtQte, lireQuantite, nombre, resteAchat, sousSeuil } from "../../materiel/logique";
import { Badge, Bouton, Champ, Fenetre, Lien, Message, Panneau, Table, useAction } from "./ui";
import { Refuser } from "./Bons";

// Ce qui manque en stock. La direction décide et achète en dehors de l'application ; à l'arrivée, l'entrée
// se note ici et le stock monte.
export default function Achats({ ctx }) {
  const { achats, refuses, articles, demandes, quantites, admin, action, qui } = ctx;
  const [fenetre, setFenetre] = useState(null);   // { type: "refus" | "entree" | "seuil", x }
  const parDate = (a, b) => (a.jour || "9999").localeCompare(b.jour || "9999") || a.nom.localeCompare(b.nom);
  const aDecider = achats.filter((x) => x.statut === "a-decider").sort(parDate);
  const acceptes = achats.filter((x) => x.statut === "accepte").sort(parDate);
  const bas = articles.filter(sousSeuil);
  const ouvrir = (type, x) => { action.effacer(); setFenetre({ type, x }); };
  const fermer = () => setFenetre(null);
  const pourQui = (x) => {
    const d = demandes.find((y) => y.id === x.demande);
    if (!x.technicien) return `Stock bas${x.creeNom ? `, ajouté par ${x.creeNom}` : ""}`;
    return `${x.technicien}${d?.remarque ? ` : ${d.remarque}` : ""}`;
  };
  const retirer = (x) => action.faire(() => retirerAchat(db, qui, x), x.demande ? `${x.nom} : retiré des achats, le bon est de nouveau à traiter.` : `${x.nom} : retiré des achats.`);
  const lienRetirer = (x) => <Lien disabled={action.occupe} onClick={() => retirer(x)}>{x.demande ? "remettre à traiter" : "retirer"}</Lien>;
  // Dernier refus d'un achat pour le stock : sans technicien, c'est ici que le motif se lit
  const refusDe = (a) => refuses.filter((x) => x.article === a.id && !x.demande && enMs(x.decideLe) > Date.now() - 60 * JOUR)
    .sort((x, y) => enMs(y.decideLe) - enMs(x.decideLe))[0];
  return (
    <>
      <Panneau titre="À décider" corps={false}>
        {!aDecider.length ? <div className="mat-vide">Aucun achat à décider.</div> : (
          <Table colonnes={["Article", "Quantité", "Bon", "Pour le", ""]}>
            {aDecider.map((x) => (
              <tr key={x.id}>
                <td>{x.nom}<span className="mat-note">{pourQui(x)}</span></td><td>{fmtQte(x.quantite, x.unite)}</td><td>{x.bon}</td><td>{fmtJour(x.jour)}</td>
                <td>
                  {admin ? (
                    <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
                      <Bouton disabled={action.occupe} onClick={() => action.faire(() => accepterAchat(db, qui, x), `Achat accepté : ${x.nom}.`)}>D'accord pour l'achat</Bouton>
                      <Bouton genre="rouge" disabled={action.occupe} onClick={() => ouvrir("refus", x)}>Refuser</Bouton>
                    </div>
                  ) : <Badge {...ETATS_ACHAT["a-decider"]} />}
                  <div>{lienRetirer(x)}</div>
                </td>
              </tr>
            ))}
          </Table>
        )}
      </Panneau>
      {acceptes.length > 0 && (
        <Panneau titre="Achats acceptés, en attente de livraison" corps={false}>
          <Table colonnes={["Article", "Quantité", "Bon", "Accepté", ""]}>
            {acceptes.map((x) => (
              <tr key={x.id}>
                <td>{x.nom}<span className="mat-note">{pourQui(x)}</span></td>
                <td>{fmtQte(x.quantite, x.unite)}{nombre(x.recu) > 0 && <span className="mat-note">{fmtNombre(x.recu)} déjà là, reste {fmtNombre(resteAchat(x))}</span>}</td>
                <td>{x.bon}</td><td>par {x.decideNom || DIRECTION}, le {fmtJour(jourMq(x.decideLe))}</td>
                <td><Bouton onClick={() => ouvrir("entree", x)}>Noter l'entrée</Bouton>
                  {admin && !nombre(x.recu) && <div style={{ display: "flex", gap: 14 }}>{lienRetirer(x)}<Lien onClick={() => ouvrir("refus", x)}>refuser</Lien></div>}</td>
              </tr>
            ))}
          </Table>
        </Panneau>
      )}
      {bas.length > 0 && (
        <Panneau titre="Sous le seuil">
          {bas.map((a) => (
            <div key={a.id} style={{ display: "flex", gap: 12, alignItems: "center", flexWrap: "wrap", padding: "5px 0" }}>
              <span>{a.nom} : {fmtQte(a.enStock, a.unite)} en stock, seuil {fmtNombre(a.seuil)}</span>
              {aAcheter([a], quantites).length ? <Lien onClick={() => ouvrir("seuil", a)}>Ajouter aux achats</Lien>
                : <Badge ton="marron">{quantites.accepte.get(a.id) ? "achat accepté" : "achat à décider"}</Badge>}
              {aAcheter([a], quantites).length > 0 && refusDe(a) && <span style={{ color: "#b03a2e" }}>Refusé par {refusDe(a).decideNom || DIRECTION} le {fmtJour(jourMq(refusDe(a).decideLe))} : {refusDe(a).motif}</span>}
            </div>
          ))}
        </Panneau>
      )}
      {fenetre?.type === "refus" && (
        <Refuser titre={`Refuser l'achat : ${fenetre.x.nom}`} lecteur={fenetre.x.technicien || BUREAU} onFermer={fermer} refuser={(motif) => refuserAchat(db, qui, fenetre.x, motif)} />
      )}
      {fenetre?.type === "entree" && <Entree key={fenetre.x.id} x={fenetre.x} ctx={ctx} onFermer={fermer} />}
      {fenetre?.type === "seuil" && <Ajouter key={fenetre.x.id} a={fenetre.x} ctx={ctx} onFermer={fermer} />}
    </>
  );
}

// x est l'achat à l'ouverture de la fenêtre : s'il change entre-temps, l'entrée est refusée
function Entree({ x, ctx, onFermer }) {
  const [quantite, setQuantite] = useState(fmtNombre(resteAchat(x)));
  const [fini, setFini] = useState(false);
  const local = useAction();
  const q = lireQuantite(quantite, x.unite, { zero: nombre(x.recu) > 0 });
  const manque = q === null ? 0 : arrondi(resteAchat(x) - q);
  const enregistrer = async () => {
    if (q === null) return local.alerter("Quantité à corriger.");
    if (!q && !fini) return local.alerter("Rien à noter : écris ce qui est arrivé.");
    const ok = await local.faire(() => noterEntree(db, ctx.qui, x, q, fini && manque > 0));
    if (ok) { onFermer(); ctx.action.dire(q ? `${x.nom} : ${fmtQte(q, x.unite)} en plus dans le stock.` : `${x.nom} : achat terminé.`); }
    return ok;
  };
  return (
    <Fenetre titre={`Noter l'entrée : ${x.nom}`} onFermer={onFermer}>
      <p style={{ margin: "0 0 12px" }}>Accepté : {fmtQte(x.quantite, x.unite)}{nombre(x.recu) > 0 && `, déjà arrivé : ${fmtNombre(x.recu)}`}</p>
      <Champ label={`Arrivé aujourd'hui${x.unite !== "unité" ? ` (${x.unite})` : ""}`}><input inputMode="decimal" value={quantite} onChange={(e) => setQuantite(e.target.value)} /></Champ>
      {manque > 0 && <label style={{ display: "flex", gap: 8, alignItems: "center", marginBottom: 14 }}><input type="checkbox" checked={fini} onChange={(e) => setFini(e.target.checked)} /> Il manque {fmtQte(manque, x.unite)}, et ça n'arrivera pas</label>}
      <Message message={local.message} />
      <Bouton disabled={local.occupe} onClick={enregistrer}>Enregistrer l'entrée</Bouton>
    </Fenetre>
  );
}

function Ajouter({ a, ctx, onFermer }) {
  const [quantite, setQuantite] = useState(fmtNombre(arrondi(Math.max(1, a.seuil - nombre(a.enStock)))));
  const essai = useRef({});
  const local = useAction();
  const enregistrer = async () => {
    const q = lireQuantite(quantite, a.unite);
    if (q === null) return local.alerter("Quantité à corriger.");
    const ok = await local.faire(() => mettreAuxAchats(db, ctx.qui, { article: a, quantite: q }, { admin: ctx.admin, essai: essai.current }));
    if (ok) { onFermer(); ctx.action.dire(ctx.admin ? `${a.nom} : ajouté aux achats acceptés.` : `${a.nom} : ajouté aux achats, ${DIRECTION} décide.`); }
    return ok;
  };
  return (
    <Fenetre titre={`Ajouter aux achats : ${a.nom}`} onFermer={onFermer}>
      <p style={{ margin: "0 0 12px" }}>{fmtQte(a.enStock, a.unite)} en stock, seuil {fmtNombre(a.seuil)}</p>
      <Champ label={`Quantité à acheter${a.unite !== "unité" ? ` (${a.unite})` : ""}`}><input inputMode="decimal" value={quantite} onChange={(e) => setQuantite(e.target.value)} /></Champ>
      <Message message={local.message} />
      <Bouton disabled={local.occupe} onClick={enregistrer}>Ajouter aux achats</Bouton>
    </Fenetre>
  );
}
