import React, { useState } from "react";
import { db } from "../../firebase";
import { jourMq } from "../../pointage/tempsMq";
import {
  annulerCommande, cloturerCommande, enregistrerCommande, noterCommandee, noterLivraison, renvoyerCommande, reprendreCommande, validerCommande,
} from "../../materiel/donnees";
import {
  ETATS_COMMANDE, LIGNES_MAX, TEXTE_MAX, aCommander, arrondi, derniereLigne, erreurCommande, fmtJour, fmtMoment, fmtNombre, fmtPrix, fmtQte,
  idLigne, lirePrix, lireQuantite, nombre, recuDe, resteARecevoir, totalCommande, totalLigne,
} from "../../materiel/logique";
import { Badge, Bouton, Champ, ChoixArticle, Fenetre, Lien, Message, Panneau, Table, useAction } from "./ui";

const infos = (c) => (c.statut === "commandee" ? [`commandé le ${fmtJour(jourMq(c.commandeeLe))}`, c.livraisonPrevue && `livraison prévue le ${fmtJour(c.livraisonPrevue)}`].filter(Boolean).join(", ")
  : c.statut === "recue" ? `${c.cloture ? "clôturé, livré en partie" : "reçu"} le ${fmtJour(jourMq(c.recueLe))}`
  : c.statut === "validee" ? `par ${c.valideeNom} le ${fmtMoment(c.valideeLe)}` : "");

export default function Commandes({ ctx, ouvert, setOuvert }) {
  const { commandes, action } = ctx;
  const bon = commandes.find((c) => c.id === ouvert);
  const ouvrir = (id) => { action.effacer(); setOuvert(id); };
  const liste = commandes.slice().sort((a, b) => b.id.localeCompare(a.id));
  return (
    <>
      {ouvert === "nouveau" && <Editeur key="nouveau" ctx={ctx} bon={null} onFini={ouvrir} />}
      {bon && (bon.statut === "brouillon" || (bon.statut === "a-valider" && ctx.admin)
        ? <Editeur key={`${bon.id}-${bon.version}`} ctx={ctx} bon={bon} onFini={ouvrir} />
        : <Lecture key={bon.id} ctx={ctx} bon={bon} />)}
      <Panneau titre={bon || ouvert === "nouveau" ? "Les autres bons" : "Bons de commande"} corps={false}
        droite={ouvert !== "nouveau" && <Bouton onClick={() => ouvrir("nouveau")}>+ Nouveau bon</Bouton>}>
        {!liste.filter((c) => c.id !== ouvert).length ? <div className="mat-vide">Aucun bon de commande.</div> : (
          <Table colonnes={["Bon", "Fournisseur", "#Total HT", "État", ""]}>
            {liste.filter((c) => c.id !== ouvert).map((c) => (
              <tr key={c.id}><td><b>{c.id}</b></td><td>{c.fournisseur}</td><td className="num">{fmtPrix(totalCommande(c))}</td>
                <td><Badge {...ETATS_COMMANDE[c.statut]} /><span className="mat-note">{infos(c)}</span></td>
                <td><Bouton genre="clair" onClick={() => ouvrir(c.id)}>{c.statut === "commandee" ? "Noter la livraison" : "Ouvrir"}</Bouton></td></tr>
            ))}
          </Table>
        )}
      </Panneau>
    </>
  );
}

const Annuler = ({ ctx, bon }) => {
  const [sur, setSur] = useState(false);
  const { action, qui } = ctx;
  if (!sur) return <Bouton genre="rouge" onClick={() => setSur(true)}>Annuler ce bon</Bouton>;
  return <Bouton genre="rouge" disabled={action.occupe} onClick={() => action.faire(() => annulerCommande(db, qui, bon), `${bon.id} est annulé. Ses demandes sont de nouveau à traiter.`)}>Oui, annuler {bon.id}</Bouton>;
};

// Bon à remplir : lignes avec quantités et prix tapés au clavier
function Editeur({ ctx, bon, onFini }) {
  const { articles, commandes, demandes, quantites, action, qui, admin, annee } = ctx;
  const [f, setF] = useState(() => ({
    fournisseur: bon?.fournisseur || "", livraisonPrevue: bon?.livraisonPrevue || "", port: bon?.port ? fmtNombre(bon.port) : "",
    lignes: (bon?.lignes || []).map((l) => ({ ...l, qte: fmtNombre(l.quantite), prix: l.prixHT === null ? "" : l.prixHT.toFixed(2).replace(".", ",") })),
  }));
  const [ajout, setAjout] = useState("");
  const [renvoi, setRenvoi] = useState(null);
  const ligne = (i, champs) => setF({ ...f, lignes: f.lignes.map((l, k) => (k === i ? { ...l, ...champs } : l)) });
  const lignePour = (lignes, a, quantite, pour) => {
    const connue = derniereLigne(commandes, a.id, f.fournisseur);
    return { id: idLigne(lignes), article: a.id, nom: a.nom, unite: a.unite, reference: connue?.reference || "", pour, demandes: [], qte: fmtNombre(quantite), prix: connue ? connue.prixHT.toFixed(2).replace(".", ",") : "" };
  };
  const bas = aCommander(articles, quantites).filter((a) => !f.lignes.some((l) => l.article === a.id));
  const ajouterBas = () => setF({ ...f, lignes: bas.reduce((l, a) => (l.length < LIGNES_MAX ? [...l, lignePour(l, a, Math.max(1, Math.ceil(a.seuil - nombre(a.enStock))), "Stock bas")] : l), f.lignes) });
  const ajouter = (id) => {
    const a = articles.find((x) => x.id === id);
    setAjout("");
    if (!a) return;
    if (f.lignes.some((l) => l.article === id)) { action.alerter(`${a.nom} est déjà dans le bon : change sa quantité.`); return; }
    if (f.lignes.length >= LIGNES_MAX) { action.alerter(`${LIGNES_MAX} articles au plus par bon.`); return; }
    setF({ ...f, lignes: [...f.lignes, lignePour(f.lignes, a, 1, "")] });
  };
  // Valeurs lues dans les champs : NaN si elles sont illisibles, pour ne rien enregistrer de faux
  const lu = {
    fournisseur: f.fournisseur, livraisonPrevue: f.livraisonPrevue, port: f.port.trim() ? lirePrix(f.port) : 0,
    lignes: f.lignes.map(({ qte, prix, ...l }) => ({ ...l, quantite: lireQuantite(qte, l.unite), prixHT: prix.trim() ? lirePrix(prix) ?? NaN : null })),
  };
  const enregistrer = async (envoyer) => {
    const probleme = lu.port === null ? "Frais de port à corriger." : erreurCommande(lu, envoyer);
    if (probleme) return action.alerter(probleme);
    let id = null;
    const ok = await action.faire(async () => { id = await enregistrerCommande(db, qui, bon, lu, { envoyer, annee, connues: commandes }); },
      envoyer ? (admin ? "Bon enregistré, prêt à être validé." : "Bon envoyé pour validation.") : "Brouillon enregistré.");
    if (ok) onFini2(id);
    return ok;
  };
  const onFini2 = (id) => { if (!bon) onFini(id); };
  const demandeurs = (l) => l.demandes.map((id) => demandes.find((d) => d.id === id)).filter(Boolean);
  const aValider = bon?.statut === "a-valider";
  const change = !bon || JSON.stringify([lu.fournisseur, lu.livraisonPrevue, lu.port, lu.lignes.map((l) => [l.article, l.quantite, l.prixHT, l.reference])])
    !== JSON.stringify([bon.fournisseur, bon.livraisonPrevue, bon.port, bon.lignes.map((l) => [l.article, l.quantite, l.prixHT, l.reference])]);
  return (
    <Panneau titre={bon ? `Bon de commande ${bon.id}` : "Nouveau bon de commande"} droite={<Badge {...ETATS_COMMANDE[bon?.statut || "brouillon"]} />}>
      {bon?.renvoi && bon.statut === "brouillon" && <Message message={{ texte: `${bon.renvoiNom || "Direction"} : ${bon.renvoi}`, erreur: true }} />}
      <div className="mat-ligne">
        <Champ label="Fournisseur"><input value={f.fournisseur} maxLength={80} list="mat-fournisseurs-bon" onChange={(e) => setF({ ...f, fournisseur: e.target.value })} />
          <datalist id="mat-fournisseurs-bon">{[...new Set(commandes.map((c) => c.fournisseur))].map((x) => <option key={x} value={x} />)}</datalist></Champ>
        <Champ label="Livraison souhaitée"><input type="date" value={f.livraisonPrevue} onChange={(e) => setF({ ...f, livraisonPrevue: e.target.value })} /></Champ>
      </div>
      <Table colonnes={["Article", "Référence", "Pour", "Quantité", "Prix HT", "#Total HT", ""]}>
        {f.lignes.map((l, i) => (
          <tr key={l.id}>
            <td>{l.nom}{l.unite !== "unité" && <span className="mat-note">en {l.unite}</span>}</td>
            <td><input aria-label={`Référence ${l.nom}`} value={l.reference} maxLength={60} onChange={(e) => ligne(i, { reference: e.target.value })} /></td>
            <td>{l.pour}{demandeurs(l).map((d) => <span key={d.id} className="mat-note">{d.technicien} : {fmtQte(d.quantite, d.unite)}</span>)}</td>
            <td><input className="court" inputMode="decimal" aria-label={`Quantité ${l.nom}`} value={l.qte} onChange={(e) => ligne(i, { qte: e.target.value })} /></td>
            <td><input className="court" inputMode="decimal" aria-label={`Prix HT ${l.nom}`} value={l.prix} onChange={(e) => ligne(i, { prix: e.target.value })} /></td>
            <td className="num">{fmtPrix(totalLigne(lu.lignes[i]))}</td>
            <td><Lien onClick={() => setF({ ...f, lignes: f.lignes.filter((_, k) => k !== i) })}>Retirer</Lien></td>
          </tr>
        ))}
        <tr><td>Frais de port</td><td /><td /><td /><td><input className="court" inputMode="decimal" aria-label="Frais de port" value={f.port} onChange={(e) => setF({ ...f, port: e.target.value })} /></td><td className="num">{fmtPrix(lu.port)}</td><td /></tr>
        <tr><td><b>Total HT</b></td><td /><td /><td /><td /><td className="num"><b>{fmtPrix(totalCommande(lu))}</b></td><td /></tr>
      </Table>
      <div style={{ maxWidth: 420, marginTop: 12 }}>
        <Champ label="+ Ajouter une ligne"><ChoixArticle articles={articles} value={ajout} onChange={ajouter} avecStock label="Ajouter une ligne" /></Champ>
      </div>
      {bas.length > 0 && <Lien onClick={ajouterBas}>Ajouter les articles sous le seuil ({bas.length})</Lien>}
      <Message message={action.message} />
      <div className="mat-actions">
        {!aValider && <Bouton genre="clair" disabled={action.occupe} onClick={() => enregistrer(false)}>Enregistrer le brouillon</Bouton>}
        {(!aValider || change) && <Bouton disabled={action.occupe} onClick={() => enregistrer(true)}>{aValider ? "Enregistrer les modifications" : admin ? "Enregistrer pour validation" : "Envoyer pour validation"}</Bouton>}
        {aValider && !change && <Bouton disabled={action.occupe} onClick={() => action.faire(() => validerCommande(db, qui, bon), `${bon.id} est validé.`)}>Valider la commande</Bouton>}
        {aValider && <Bouton genre="clair" onClick={() => setRenvoi("")}>Renvoyer</Bouton>}
        {bon && <Annuler ctx={ctx} bon={bon} />}
      </div>
      {renvoi !== null && (
        <Fenetre titre={`Renvoyer ${bon.id}`} onFermer={() => setRenvoi(null)}>
          <Champ label="Ce qu'il faut changer"><textarea value={renvoi} maxLength={TEXTE_MAX} onChange={(e) => setRenvoi(e.target.value)} /></Champ>
          <Bouton disabled={action.occupe || !renvoi.trim()} onClick={() => action.faire(() => renvoyerCommande(db, qui, bon, renvoi), `${bon.id} est renvoyé au bureau.`)}>Renvoyer</Bouton>
        </Fenetre>
      )}
    </Panneau>
  );
}

// Bon envoyé, validé, commandé, reçu ou annulé : plus rien ne change, sauf son suivi
function Lecture({ ctx, bon }) {
  const { action, qui, admin } = ctx;
  const [date, setDate] = useState(bon.livraisonPrevue || "");
  const [livraison, setLivraison] = useState(null);
  const pdf = () => action.faire(async () => { const { telechargerCommande } = await import("./pdfCommande"); await telechargerCommande(bon); });
  const enPdf = ["validee", "commandee", "recue"].includes(bon.statut);
  const entame = bon.lignes.some((l) => recuDe(bon, l) > 0);
  return (
    <Panneau titre={`Bon de commande ${bon.id}`} droite={<Badge {...ETATS_COMMANDE[bon.statut]} />}>
      <p style={{ margin: "0 0 10px" }}>{bon.fournisseur}{infos(bon) && `, ${infos(bon)}`}</p>
      {bon.statut === "commandee" && bon.valideeNom && <p className="mat-note" style={{ marginBottom: 10 }}>Validé par {bon.valideeNom} le {fmtMoment(bon.valideeLe)}</p>}
      <Table colonnes={["Article", "Référence", "Quantité", "Reçu", "#Prix HT", "#Total HT"]}>
        {bon.lignes.map((l) => (
          <tr key={l.id}><td>{l.nom}</td><td>{l.reference}</td><td>{fmtQte(l.quantite, l.unite)}</td><td>{recuDe(bon, l) ? fmtQte(recuDe(bon, l), l.unite) : ""}</td>
            <td className="num">{l.prixHT === null ? "" : fmtPrix(l.prixHT)}</td><td className="num">{fmtPrix(totalLigne(l))}</td></tr>
        ))}
        {bon.port > 0 && <tr><td>Frais de port</td><td /><td /><td /><td /><td className="num">{fmtPrix(bon.port)}</td></tr>}
        <tr><td><b>Total HT</b></td><td /><td /><td /><td /><td className="num"><b>{fmtPrix(totalCommande(bon))}</b></td></tr>
      </Table>
      {bon.statut === "validee" && <p style={{ margin: "12px 0" }}>Télécharge le PDF, envoie-le au fournisseur, puis note ici que la commande est passée.</p>}
      {["validee", "commandee"].includes(bon.statut) && (
        <div style={{ maxWidth: 260, marginTop: 12 }}><Champ label="Livraison prévue le"><input type="date" value={date} onChange={(e) => setDate(e.target.value)} /></Champ></div>
      )}
      <div className="mat-actions">
        {enPdf && <Bouton genre="clair" disabled={action.occupe} onClick={pdf}>Télécharger le PDF</Bouton>}
        {bon.statut === "a-valider" && <Bouton genre="clair" disabled={action.occupe} onClick={() => action.faire(() => reprendreCommande(db, qui, bon), "Le bon est de nouveau un brouillon.")}>Reprendre pour modifier</Bouton>}
        {bon.statut === "validee" && <Bouton disabled={action.occupe} onClick={() => action.faire(() => noterCommandee(db, qui, bon, date), "Commande notée.")}>La commande est passée</Bouton>}
        {bon.statut === "commandee" && <Bouton disabled={action.occupe} onClick={() => { action.effacer(); setLivraison({}); }}>Noter la livraison</Bouton>}
        {bon.statut === "commandee" && date !== (bon.livraisonPrevue || "") && <Bouton genre="clair" disabled={action.occupe} onClick={() => action.faire(() => noterCommandee(db, qui, bon, date), "Date changée.")}>Changer la date</Bouton>}
        {bon.statut === "commandee" && entame && <Bouton genre="clair" disabled={action.occupe} onClick={() => action.faire(() => cloturerCommande(db, qui, bon), "Bon clôturé.")}>Clôturer sans attendre le reste</Bouton>}
        {(bon.statut === "a-valider" || (admin && ["validee", "commandee"].includes(bon.statut) && !entame)) && <Annuler ctx={ctx} bon={bon} />}
      </div>
      {livraison && <Livraison bon={bon} qui={qui} saisie={livraison} setSaisie={setLivraison} ctx={ctx} />}
    </Panneau>
  );
}

function Livraison({ bon, qui, saisie, setSaisie, ctx }) {
  const local = useAction();
  const lignes = bon.lignes.filter((l) => resteARecevoir(bon, l) > 0);
  const valeur = (l) => saisie[l.id] ?? fmtNombre(resteARecevoir(bon, l));
  const enregistrer = async () => {
    const recus = {};
    for (const l of lignes) {
      const q = lireQuantite(valeur(l), l.unite, { zero: true });
      if (q === null || q > arrondi(resteARecevoir(bon, l))) return local.alerter(`${l.nom} : ${fmtQte(resteARecevoir(bon, l), l.unite)} au plus. Ce qui est livré en trop se note dans l'onglet Stock.`);
      recus[l.id] = q;
    }
    if (!Object.values(recus).some((q) => q > 0)) return local.alerter("Note au moins un article reçu.");
    if (await local.faire(() => noterLivraison(db, qui, bon, recus))) { setSaisie(null); ctx.action.faire(async () => {}, "Livraison notée, le stock est à jour."); }
    return true;
  };
  return (
    <Fenetre titre={`Livraison de ${bon.id}`} onFermer={() => setSaisie(null)}>
      <Message message={local.message} />
      <p style={{ margin: "0 0 12px" }}>Note ce qui est vraiment arrivé. Mets 0 pour ce qui manque.</p>
      {lignes.map((l) => (
        <Champ key={l.id} label={`${l.nom}, ${fmtQte(resteARecevoir(bon, l), l.unite)} attendu`}><input inputMode="decimal" value={valeur(l)} onChange={(e) => setSaisie({ ...saisie, [l.id]: e.target.value })} /></Champ>
      ))}
      <Bouton disabled={local.occupe} onClick={enregistrer}>Enregistrer la livraison</Bouton>
    </Fenetre>
  );
}
