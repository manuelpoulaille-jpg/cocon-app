import React, { useState } from "react";
import { db } from "../../firebase";
import { jourMq } from "../../pointage/tempsMq";
import { messageErreur, renvoyerCommande, suivreArticles, suivreCommandes, suivreDemandesOuvertes, suivreSortiesOuvertes, validerCommande } from "../../materiel/donnees";
import {
  TEXTE_MAX, aCommander, demandeArrivee, equipementsDehors, fmtJour, fmtPrix, fmtQte, quantitesCommandees, quantitesPreparees,
  retoursEnRetard, sousSeuil, totalCommande,
} from "../../materiel/logique";
import { Badge, Bouton, Champ, Fenetre, Message, Panneau, Style, useAction, useSuivi } from "./ui";
import Demandes from "./Demandes";
import Commandes from "./Commandes";
import Sorties from "./Sorties";
import Stock from "./Stock";

// Matériel, côté bureau et direction. admin : validation des commandes, refus d'une demande, seuils.
export default function MaterielEspace({ user, profil, admin = false }) {
  const aujourdhui = jourMq(Date.now());
  const annee = Number(aujourdhui.slice(0, 4));
  const nom = (profil?.prenom || "").trim() || (admin ? "Direction" : "Bureau");
  const qui = { uid: user.uid, nom, nomComplet: [profil?.prenom, profil?.nom].filter(Boolean).join(" ").trim() || nom };

  const [onglet, setOnglet] = useState(admin ? "accueil" : "demandes");
  const [bonOuvert, setBonOuvert] = useState(null);   // numéro du bon affiché, « nouveau » ou null
  const [jour, setJour] = useState(aujourdhui);
  const articles = useSuivi(suivreArticles(db));
  const demandes = useSuivi(suivreDemandesOuvertes(db));
  const sorties = useSuivi(suivreSortiesOuvertes(db));
  const commandes = useSuivi(suivreCommandes(db, annee), annee);
  const action = useAction();

  const erreur = articles.erreur || demandes.erreur || sorties.erreur || commandes.erreur;
  if (erreur) return <div className="mat"><Style /><Message message={{ texte: messageErreur(erreur), erreur: true }} /></div>;
  if (![articles, demandes, sorties, commandes].every((x) => x.pret)) return <div className="mat"><Style /><div className="mat-vide">Chargement…</div></div>;

  const aTraiter = demandes.docs.filter((d) => d.statut === "envoyee" || demandeArrivee(d, commandes.docs));
  const quantites = quantitesCommandees(commandes.docs);
  const aller = (o) => { action.effacer(); setOnglet(o); };
  const ctx = {
    qui, admin, action, aujourdhui, annee, aTraiter, quantites,
    articles: articles.docs, demandes: demandes.docs, sorties: sorties.docs, commandes: commandes.docs,
    preparees: quantitesPreparees(sorties.docs),
    ouvrirBon: (id) => { setBonOuvert(id); setOnglet("commandes"); },
    ouvrirJour: (j) => { setJour(j); setOnglet("sorties"); },
  };
  const onglets = [
    ...(admin ? [["accueil", "Vue d'ensemble"]] : []),
    ["demandes", `Demandes${aTraiter.length ? ` (${aTraiter.length})` : ""}`],
    ["commandes", "Bons de commande"], ["sorties", "Sorties et retours"], ["stock", "Stock"],
  ];
  return (
    <div className="mat"><Style />
      <div className="mat-onglets" role="tablist">
        {onglets.map(([k, label]) => (
          <button key={k} type="button" role="tab" aria-selected={onglet === k} className={`mat-onglet ${onglet === k ? "actif" : ""}`}
            onClick={() => { if (k === "commandes") setBonOuvert(null); aller(k); }}>{label}</button>
        ))}
      </div>
      <Message message={action.message} />
      {onglet === "accueil" && <Accueil ctx={ctx} aller={aller} />}
      {onglet === "demandes" && <Demandes ctx={ctx} />}
      {onglet === "commandes" && <Commandes ctx={ctx} ouvert={bonOuvert} setOuvert={setBonOuvert} />}
      {onglet === "sorties" && <Sorties ctx={ctx} jour={jour} setJour={setJour} />}
      {onglet === "stock" && <Stock ctx={ctx} />}
    </div>
  );
}

// Écran d'arrivée de la direction : ce qui attend une décision
function Accueil({ ctx, aller }) {
  const { commandes, articles, sorties, aTraiter, aujourdhui, quantites, action, qui, ouvrirBon, ouvrirJour } = ctx;
  const [renvoi, setRenvoi] = useState(null);
  const [texte, setTexte] = useState("");
  const aValider = commandes.filter((c) => c.statut === "a-valider");
  const dehors = equipementsDehors(sorties, aujourdhui);
  const enRetard = retoursEnRetard(sorties, aujourdhui);
  const kpis = [
    ["Commande à valider", aValider.length, () => aller("commandes")],
    ["Articles sous le seuil", articles.filter(sousSeuil).length, () => aller("stock")],
    ["Demandes à traiter", aTraiter.length, () => aller("demandes")],
    ["Matériel pas rendu", dehors.length, () => (enRetard.length ? ouvrirJour(enRetard[0].jour) : aller("sorties"))],
  ];
  return (
    <>
      <div className="mat-kpis">{kpis.map(([label, n, fn]) => <button key={label} type="button" className="mat-kpi" onClick={fn}>{label}<b>{n}</b></button>)}</div>
      {!aValider.length && <Panneau>Aucune commande à valider.</Panneau>}
      {aValider.map((c) => (
        <Panneau key={c.id} titre={c.id} droite={<Badge ton="marron">À valider</Badge>}>
          <p style={{ margin: "0 0 8px" }}>{c.fournisseur}{c.creeNom ? `, préparé par ${c.creeNom}` : ""}{c.envoyeeLe ? ` le ${fmtJour(jourMq(c.envoyeeLe))}` : ""}</p>
          {c.lignes.map((l) => <div key={l.id} style={{ padding: "3px 0" }}>{l.nom}, {fmtQte(l.quantite, l.unite)}</div>)}
          <p style={{ fontSize: 18, fontWeight: 700, margin: "10px 0 0" }}>{fmtPrix(totalCommande(c))} HT</p>
          <div className="mat-actions">
            <Bouton disabled={action.occupe} onClick={() => action.faire(() => validerCommande(db, qui, c), `${c.id} est validé.`)}>Valider la commande</Bouton>
            <Bouton genre="clair" onClick={() => ouvrirBon(c.id)}>Modifier</Bouton>
            <Bouton genre="clair" onClick={() => { setTexte(""); setRenvoi(c); }}>Renvoyer</Bouton>
          </div>
        </Panneau>
      ))}
      {dehors.length > 0 && (
        <Panneau titre="Pas rendu">
          {dehors.map(({ sortie, ligne, reste }) => (
            <div key={sortie.id + ligne.id} style={{ padding: "4px 0" }}>{ligne.nom}{reste > 1 ? ` (${fmtQte(reste, ligne.unite)})` : ""}, sortie le {fmtJour(sortie.jour)} avec {sortie.technicien}</div>
          ))}
        </Panneau>
      )}
      {aCommander(articles, quantites).length > 0 && (
        <Panneau titre="À commander">{aCommander(articles, quantites).map((a) => <div key={a.id} style={{ padding: "4px 0" }}>{a.nom} : {fmtQte(a.enStock, a.unite)} en stock, seuil {fmtQte(a.seuil, a.unite)}</div>)}</Panneau>
      )}
      {renvoi && (
        <Fenetre titre={`Renvoyer ${renvoi.id}`} onFermer={() => setRenvoi(null)}>
          <Message message={action.message} />
          <Champ label="Ce qu'il faut changer"><textarea value={texte} maxLength={TEXTE_MAX} onChange={(e) => setTexte(e.target.value)} /></Champ>
          <Bouton disabled={action.occupe || !texte.trim()} onClick={async () => { if (await action.faire(() => renvoyerCommande(db, qui, renvoi, texte), `${renvoi.id} est renvoyé au bureau.`)) setRenvoi(null); }}>Renvoyer</Bouton>
        </Fenetre>
      )}
    </>
  );
}
