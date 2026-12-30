import React, { useEffect, useRef, useState } from "react";
import { db } from "../../firebase";
import { jourMq } from "../../pointage/tempsMq";
import {
  annulerCommande, cloturerCommande, enregistrerCommande, noterCommandee, noterLivraison, renvoyerCommande, reprendreCommande, validerCommande,
} from "../../materiel/donnees";
import {
  BUREAU, DIRECTION, ETATS_COMMANDE, LIGNES_MAX, TEXTE_MAX, aCommander, arrondi, derniereLigne, erreurCommande, erreurDate, fmtJour, fmtMoment, fmtNombre, fmtPrix, fmtQte,
  idLigne, lirePrix, lireQuantite, nombre, recuDe, resteARecevoir, totalCommande, totalLigne,
} from "../../materiel/logique";
import { Badge, Bouton, Champ, ChoixArticle, Fenetre, Lien, Message, Panneau, Table, useAction } from "./ui";

const infos = (c) => (c.statut === "commandee" ? [`commandé le ${fmtJour(jourMq(c.commandeeLe))}`, c.livraisonPrevue && `livraison prévue le ${fmtJour(c.livraisonPrevue)}`].filter(Boolean).join(", ")
  : c.statut === "recue" ? `${c.cloture ? "clôturé, livré en partie" : "reçu"} le ${fmtJour(jourMq(c.recueLe))}`
  : c.statut === "validee" ? `par ${c.valideeNom} le ${fmtMoment(c.valideeLe)}` : "");

// Bon renvoyé par la direction : signalé dans la liste, avec son message
const renvoye = (c) => c.statut === "brouillon" && !!c.renvoi;
const etatDe = (c) => (renvoye(c) ? { label: "À corriger", ton: "rouge" } : ETATS_COMMANDE[c.statut]);
const messageRenvoi = (c) => `${c.renvoiNom || "Direction"} : ${c.renvoi}`;

// bon : { ouvert, attente }. attente : bon demandé alors qu'une saisie n'est pas enregistrée.
export default function Commandes({ ctx, bon: { ouvert, attente }, ouvrir, rester, onModifie }) {
  const { commandes, action } = ctx;
  const bon = commandes.find((c) => c.id === ouvert);
  const choisir = (id) => { action.effacer(); ouvrir(id); };
  const autres = commandes.filter((c) => c.id !== ouvert).sort((a, b) => b.id.localeCompare(a.id));
  const fermer = <Bouton genre="clair" onClick={() => choisir(null)}>Fermer</Bouton>;
  // La liste est sous le bon : en ouvrir un autre remonte en haut. Pas après « Brouillon enregistré. ».
  const haut = useRef(null);
  useEffect(() => { if (ouvert && !action.message) haut.current?.scrollIntoView?.({ block: "start" }); }, [ouvert]);
  // Parti à la validation sur un autre écran pendant une saisie : l'éditeur reste, et le dit
  const aRemplir = (c) => c.statut === "brouillon" || (c.statut === "a-valider" && ctx.admin) || (ctx.bonModifie && c.statut !== "annulee");
  return (
    <>
      <div ref={haut} />
      {ouvert === "nouveau" && <Editeur key="nouveau" ctx={ctx} bon={null} fermer={fermer} onModifie={onModifie} onCree={(id) => ouvrir(id, true)} />}
      {bon && (aRemplir(bon)
        ? <Editeur key={bon.id} ctx={ctx} bon={bon} fermer={fermer} onModifie={onModifie} />
        : <Lecture key={bon.id} ctx={ctx} bon={bon} fermer={fermer} />)}
      <Panneau titre={bon || ouvert === "nouveau" ? "Les autres bons" : "Bons de commande"} corps={false}
        droite={ouvert !== "nouveau" && <Bouton onClick={() => choisir("nouveau")}>+ Nouveau bon</Bouton>}>
        {!autres.length ? <div className="mat-vide">Aucun {commandes.length ? "autre bon" : "bon de commande"}.</div> : (
          <Table colonnes={["Bon", "Fournisseur", "#Total HT", "État", ""]}>
            {autres.map((c) => (
              <tr key={c.id}><td><b>{c.id}</b></td><td>{c.fournisseur}</td><td className="num">{fmtPrix(totalCommande(c))}</td>
                <td><Badge {...etatDe(c)} /><span className="mat-note">{renvoye(c) ? messageRenvoi(c) : infos(c)}</span></td>
                <td><Bouton genre="clair" onClick={() => choisir(c.id)}>{c.statut === "commandee" ? "Noter la livraison" : "Ouvrir"}</Bouton></td></tr>
            ))}
          </Table>
        )}
      </Panneau>
      {attente && (
        <Fenetre titre={`${bon ? bon.id : "Le nouveau bon"} n'est pas enregistré`} onFermer={rester} fermer="Continuer à le remplir">
          <p style={{ margin: "0 0 14px" }}>Si tu le fermes maintenant, ce que tu viens d'écrire est perdu.</p>
          <Bouton genre="rouge" onClick={() => { action.effacer(); ouvrir(attente.id, true); }}>Fermer sans enregistrer</Bouton>
        </Fenetre>
      )}
    </>
  );
}

const Annuler = ({ ctx, bon }) => {
  const [sur, setSur] = useState(false);
  const { action, qui } = ctx;
  if (!sur) return <Bouton genre="rouge" onClick={() => setSur(true)}>Annuler ce bon</Bouton>;
  return <Bouton genre="rouge" disabled={action.occupe} onClick={() => action.faire(() => annulerCommande(db, qui, bon), `${bon.id} est annulé. Ses demandes sont de nouveau à traiter.`)}>Oui, annuler {bon.id}</Bouton>;
};

const enPrix = (p) => p.toFixed(2).replace(".", ",");
const champsDe = (bon) => ({
  fournisseur: bon?.fournisseur || "", livraisonPrevue: bon?.livraisonPrevue || "", port: bon?.port ? fmtNombre(bon.port) : "",
  lignes: (bon?.lignes || []).map((l) => ({ ...l, qte: fmtNombre(l.quantite), prix: typeof l.prixHT === "number" ? enPrix(l.prixHT) : "" })),
});
const texteDe = (s) => (s || "").trim();
const contenuDe = (b) => JSON.stringify([texteDe(b?.fournisseur), b?.livraisonPrevue || "", b?.port ?? 0,
  (b?.lignes || []).map((l) => [l.article, l.quantite, l.prixHT, texteDe(l.reference), l.demandes || []])]);

// Bon à remplir : lignes avec quantités et prix tapés au clavier. Si le bon change ailleurs pendant la saisie,
// rien n'est écrasé : la nouvelle version s'affiche tout de suite s'il n'y a rien de tapé, sinon on demande.
function Editeur({ ctx, bon: enDirect, fermer, onModifie, onCree }) {
  const { articles, commandes, demandes, quantites, preparees, action, qui, admin, annee } = ctx;
  const [bon, setBon] = useState(enDirect);
  const [f, setF] = useState(() => champsDe(enDirect));
  const [ajout, setAjout] = useState("");
  const [renvoi, setRenvoi] = useState(null);
  const essai = useRef({});       // nouveau bon : voir enregistrerCommande
  const envoye = useRef(null);    // dernier contenu parti d'ici
  const ligne = (i, champs) => setF({ ...f, lignes: f.lignes.map((l, k) => (k === i ? { ...l, ...champs } : l)) });
  const lignePour = (lignes, a, quantite, pour) => {
    const connue = derniereLigne(commandes, a.id, f.fournisseur);
    return { id: idLigne(lignes), article: a.id, nom: a.nom, unite: a.unite, reference: connue?.reference || "", pour, demandes: [], qte: fmtNombre(quantite), prix: connue ? enPrix(connue.prixHT) : "" };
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
  // Valeurs lues dans les champs : NaN si elles sont illisibles, pour ne rien enregistrer de faux. L'unité est
  // celle de l'article aujourd'hui : elle a pu changer depuis l'ajout de la ligne, et la livraison serait refusée.
  const uniteDe = (l) => articles.find((a) => a.id === l.article)?.unite || l.unite;
  const lu = {
    fournisseur: f.fournisseur, livraisonPrevue: f.livraisonPrevue, port: f.port.trim() ? lirePrix(f.port) : 0,
    lignes: f.lignes.map(({ qte, prix, ...l }) => ({ ...l, unite: uniteDe(l), quantite: lireQuantite(qte, uniteDe(l)), prixHT: prix.trim() ? lirePrix(prix) ?? NaN : null })),
  };
  const saisi = contenuDe(lu);
  const change = saisi !== contenuDe(bon);
  const ailleurs = !!enDirect && enDirect.version !== bon.version;
  const reprendre = () => { setBon(enDirect); setF(champsDe(enDirect)); };
  useEffect(() => {
    if (!ailleurs) return;
    const modifiable = admin || enDirect.statut === "brouillon";
    if (modifiable && enDirect.statut === envoye.current?.statut && contenuDe(enDirect) === envoye.current.saisi) setBon(enDirect);   // notre propre enregistrement : ce qui est tapé depuis reste
    else if (!change || saisi === contenuDe(enDirect)) reprendre();
  }, [enDirect?.version, saisi]);
  useEffect(() => { onModifie(change); return () => onModifie(false); }, [change]);
  const enregistrer = async (envoyer) => {
    const probleme = lu.port === null ? "Frais de port à corriger." : erreurCommande(lu, envoyer);
    if (probleme) return action.alerter(probleme);
    let id = null;
    envoye.current = { saisi, statut: envoyer ? "a-valider" : "brouillon" };
    const ok = await action.faire(async () => { id = await enregistrerCommande(db, qui, bon, lu, { envoyer, annee, connues: commandes, essai: essai.current, admin }); },
      envoyer ? (admin ? "Bon enregistré, prêt à être validé." : `Bon envoyé à ${DIRECTION} pour validation.`) : "Brouillon enregistré.");
    if (ok && !bon) onCree(id);
    return ok;
  };
  const demandeurs = (l) => l.demandes.map((id) => demandes.find((d) => d.id === id)).filter(Boolean);
  const aValider = bon?.statut === "a-valider";
  return (
    <Panneau titre={bon ? `Bon de commande ${bon.id}` : "Nouveau bon de commande"} droite={<><Badge {...(bon ? etatDe(bon) : ETATS_COMMANDE.brouillon)} />{fermer}</>}>
      {bon && renvoye(bon) && <Message message={{ texte: messageRenvoi(bon), erreur: true }} />}
      {ailleurs && change && <div className="mat-msg erreur" role="alert">Ce bon vient de changer sur un autre écran. <Lien onClick={reprendre}>Afficher la nouvelle version</Lien> (ce que tu viens d'écrire ici sera perdu).</div>}
      <fieldset disabled={action.occupe}>
      <div className="mat-ligne">
        <Champ label="Fournisseur"><input value={f.fournisseur} maxLength={80} list="mat-fournisseurs-bon" onChange={(e) => setF({ ...f, fournisseur: e.target.value })} />
          <datalist id="mat-fournisseurs-bon">{[...new Set(commandes.map((c) => c.fournisseur))].map((x) => <option key={x} value={x} />)}</datalist></Champ>
        <Champ label="Livraison souhaitée"><input type="date" value={f.livraisonPrevue} onChange={(e) => setF({ ...f, livraisonPrevue: e.target.value })} /></Champ>
      </div>
      <Table colonnes={["Article", "Référence", "Pour", "Quantité", "Prix HT", "#Total HT", ""]}>
        {f.lignes.map((l, i) => (
          <tr key={l.id}>
            <td>{l.nom}{uniteDe(l) !== "unité" && <span className="mat-note">en {uniteDe(l)}</span>}</td>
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
        <Champ label="+ Ajouter une ligne"><ChoixArticle articles={articles} value={ajout} onChange={ajouter} preparees={preparees} label="Ajouter une ligne" /></Champ>
      </div>
      {bas.length > 0 && <Lien onClick={ajouterBas}>Ajouter les articles sous le seuil ({bas.length})</Lien>}
      </fieldset>
      <Message message={action.message} />
      <div className="mat-actions">
        {!aValider && <Bouton genre="clair" disabled={action.occupe} onClick={() => enregistrer(false)}>Enregistrer le brouillon</Bouton>}
        {(!aValider || change) && <Bouton disabled={action.occupe} onClick={() => enregistrer(true)}>{aValider ? "Enregistrer les modifications" : admin ? "Enregistrer pour validation" : `Envoyer à ${DIRECTION} pour validation`}</Bouton>}
        {aValider && !change && <Bouton disabled={action.occupe} onClick={() => action.faire(() => validerCommande(db, qui, bon), `${bon.id} est validé. ${BUREAU} peut l'envoyer au fournisseur.`)}>Valider la commande</Bouton>}
        {aValider && <Bouton genre="rouge" onClick={() => { action.effacer(); setRenvoi(""); }}>Renvoyer à {BUREAU}</Bouton>}
        {bon && <Annuler ctx={ctx} bon={bon} />}
      </div>
      {renvoi !== null && (
        <Fenetre titre={`Renvoyer ${bon.id} à ${BUREAU}`} onFermer={() => setRenvoi(null)}>
          <Champ label="Ce qu'il faut changer"><textarea value={renvoi} maxLength={TEXTE_MAX} onChange={(e) => setRenvoi(e.target.value)} /></Champ>
          <Message message={action.message} />
          <Bouton disabled={action.occupe || !renvoi.trim()} onClick={async () => { if (await action.faire(() => renvoyerCommande(db, qui, bon, renvoi), `${bon.id} est renvoyé à ${BUREAU}.`)) setRenvoi(null); }}>Renvoyer</Bouton>
        </Fenetre>
      )}
    </Panneau>
  );
}

// Bon envoyé, validé, commandé, reçu ou annulé : plus rien ne change, sauf son suivi
function Lecture({ ctx, bon, fermer }) {
  const { action, qui, admin } = ctx;
  const [date, setDate] = useState(bon.livraisonPrevue || "");
  const [livraison, setLivraison] = useState(null);
  useEffect(() => setDate(bon.livraisonPrevue || ""), [bon.livraisonPrevue]);   // date changée sur un autre écran
  const commander = (reussite) => {
    if (!date) return action.alerter("Écris la date de livraison prévue, même approximative : le technicien la voit sur sa demande.");
    return erreurDate(date) ? action.alerter(erreurDate(date)) : action.faire(() => noterCommandee(db, qui, bon, date), reussite);
  };
  const pdf = () => action.faire(async () => { const { telechargerCommande } = await import("./pdfCommande"); await telechargerCommande(bon); });
  const enPdf = ["validee", "commandee", "recue"].includes(bon.statut);
  const entame = bon.lignes.some((l) => recuDe(bon, l) > 0);
  return (
    <Panneau titre={`Bon de commande ${bon.id}`} droite={<><Badge {...ETATS_COMMANDE[bon.statut]} />{fermer}</>}>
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
      <Message message={action.message} />
      <div className="mat-actions">
        {enPdf && <Bouton genre="clair" disabled={action.occupe} onClick={pdf}>Télécharger le PDF</Bouton>}
        {bon.statut === "a-valider" && <Bouton genre="clair" disabled={action.occupe} onClick={() => action.faire(() => reprendreCommande(db, qui, bon), "Le bon est de nouveau un brouillon.")}>Reprendre pour modifier</Bouton>}
        {bon.statut === "validee" && <Bouton disabled={action.occupe} onClick={() => commander("Commande notée.")}>La commande est passée</Bouton>}
        {bon.statut === "commandee" && <Bouton disabled={action.occupe} onClick={() => { action.effacer(); setLivraison({}); }}>Noter la livraison</Bouton>}
        {bon.statut === "commandee" && date !== (bon.livraisonPrevue || "") && <Bouton genre="clair" disabled={action.occupe} onClick={() => commander("Date changée.")}>Changer la date</Bouton>}
        {bon.statut === "commandee" && entame && <Bouton genre="clair" disabled={action.occupe} onClick={() => action.faire(() => cloturerCommande(db, qui, bon), "Bon clôturé. Les demandes pas livrées sont de nouveau à traiter.")}>Clôturer sans attendre le reste</Bouton>}
        {(bon.statut === "a-valider" || (admin && ["validee", "commandee"].includes(bon.statut) && !entame)) && <Annuler ctx={ctx} bon={bon} />}
      </div>
      {livraison && <Livraison bon={bon} qui={qui} saisie={livraison} setSaisie={setLivraison} ctx={ctx} />}
    </Panneau>
  );
}

// Le bon est gardé tel qu'il était à l'ouverture : si l'enregistrement est coupé en route, le même bouton
// reprend avec les mêmes quantités, sans rien compter deux fois.
function Livraison({ bon: enDirect, qui, saisie, setSaisie, ctx }) {
  const [bon] = useState(enDirect);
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
    if (await local.faire(() => noterLivraison(db, qui, bon, recus))) { setSaisie(null); ctx.action.dire("Livraison notée, le stock est à jour."); }
    return true;
  };
  return (
    <Fenetre titre={`Livraison de ${bon.id}`} onFermer={() => setSaisie(null)}>
      <p style={{ margin: "0 0 12px" }}>Note ce qui est vraiment arrivé. Mets 0 pour ce qui manque.</p>
      {lignes.map((l) => (
        <Champ key={l.id} label={`${l.nom} (attendu : ${fmtQte(resteARecevoir(bon, l), l.unite)})`}><input inputMode="decimal" value={valeur(l)} onChange={(e) => setSaisie({ ...saisie, [l.id]: e.target.value })} /></Champ>
      ))}
      <Message message={local.message} />
      <Bouton disabled={local.occupe} onClick={enregistrer}>Enregistrer la livraison</Bouton>
    </Fenetre>
  );
}
