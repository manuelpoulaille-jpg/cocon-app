import React, { useState } from "react";
import { db } from "../../firebase";
import { jourMq } from "../../pointage/tempsMq";
import { renvoyerCommande, suivreArticles, suivreCommandes, suivreDemandesOuvertes, suivreSortiesOuvertes, validerCommande } from "../../materiel/donnees";
import {
  BUREAU, TEXTE_MAX, aCommander, demandeArrivee, disponible, equipementsDehors, fmtJour, fmtPrix, fmtQte, quantitesCommandees, quantitesPreparees,
  retoursEnRetard, sousSeuil, totalCommande,
} from "../../materiel/logique";
import { Badge, Bouton, Champ, Chargement, Fenetre, Message, Panne, Panneau, Style, useAction, useAujourdhui, useSuivi } from "./ui";
import Demandes from "./Demandes";
import Commandes from "./Commandes";
import Sorties from "./Sorties";
import Stock from "./Stock";

// Matériel, côté bureau et direction. admin : validation des commandes, refus d'une demande, seuils.
export default function MaterielEspace({ user, profil, admin = false }) {
  const aujourdhui = useAujourdhui();
  const annee = Number(aujourdhui.slice(0, 4));
  const nom = (profil?.prenom || "").trim() || (admin ? "Direction" : "Bureau");
  const qui = { uid: user.uid, nom, nomComplet: [profil?.prenom, profil?.nom].filter(Boolean).join(" ").trim() || nom };

  const [onglet, setOnglet] = useState(admin ? "accueil" : "demandes");
  const [bon, setBon] = useState({ ouvert: null, attente: null });   // ouvert : numéro affiché, « nouveau » ou null
  const [bonModifie, setBonModifie] = useState(false);                // saisie pas encore enregistrée
  const [jourChoisi, setJour] = useState(null);                       // null : aujourd'hui, même après minuit
  const articles = useSuivi(suivreArticles(db));
  const demandes = useSuivi(suivreDemandesOuvertes(db));
  const sorties = useSuivi(suivreSortiesOuvertes(db));
  // Le suivi part de l'année d'ouverture et comprend déjà les bons de la suivante : le relancer à minuit le
  // 31 décembre effacerait un bon en cours de saisie
  const [depart] = useState(annee);
  const commandes = useSuivi(suivreCommandes(db, depart));
  const action = useAction();

  const erreur = articles.erreur || demandes.erreur || sorties.erreur || commandes.erreur;
  if (erreur) return <Panne erreur={erreur} />;
  if (![articles, demandes, sorties, commandes].every((x) => x.pret)) return <div className="mat"><Style /><Chargement /></div>;

  const preparees = quantitesPreparees(sorties.docs);
  const dispo = (id) => disponible(articles.docs.find((a) => a.id === id), preparees);
  const aTraiter = demandes.docs.filter((d) => d.statut === "envoyee" || demandeArrivee(d, commandes.docs, dispo));
  const quantites = quantitesCommandees(commandes.docs);
  const aller = (o) => { action.effacer(); setOnglet(o); };
  // Change de bon. Une saisie pas enregistrée n'est jamais perdue sans question (voir Commandes).
  const ouvrirBon = (id, sur = false) => setBon((b) => (bonModifie && !sur && id !== b.ouvert ? { ...b, attente: { id } } : { ouvert: id, attente: null }));
  const ctx = {
    qui, admin, action, aujourdhui, annee, aTraiter, quantites,
    articles: articles.docs, demandes: demandes.docs, sorties: sorties.docs, commandes: commandes.docs,
    preparees, bonModifie, bonEnSaisie: bonModifie ? bon.ouvert : null,
    ouvrirBon: (id) => { ouvrirBon(id); setOnglet("commandes"); },
    ouvrirJour: (j) => { setJour(j === aujourdhui ? null : j); setOnglet("sorties"); },
  };
  // Ce qui attend la personne connectée : la direction valide ; le bureau corrige un bon renvoyé et passe
  // la commande d'un bon validé
  const bons = commandes.docs.filter((c) => (admin ? c.statut === "a-valider" : c.statut === "validee" || (c.statut === "brouillon" && c.renvoi)));
  const compte = (l) => (l.length ? ` (${l.length})` : "");
  const onglets = [
    ...(admin ? [["accueil", "Vue d'ensemble"]] : []),
    ["demandes", `Demandes${compte(aTraiter)}`], ["commandes", `Bons de commande${compte(bons)}`],
    ["sorties", "Sorties et retours"], ["stock", `Stock${compte(aCommander(articles.docs, quantites))}`],
  ];
  return (
    <div className="mat"><Style />
      <div className="mat-onglets" role="tablist">
        {onglets.map(([k, label]) => (
          <button key={k} type="button" role="tab" aria-selected={onglet === k} className={`mat-onglet ${onglet === k ? "actif" : ""}`}
            onClick={() => aller(k)}>{label}</button>
        ))}
      </div>
      {onglet !== "accueil" && !(onglet === "commandes" && bon.ouvert) && <Message message={action.message} />}
      {onglet === "accueil" && <Accueil ctx={ctx} aller={aller} />}
      {onglet === "demandes" && <Demandes ctx={ctx} />}
      {/* Gardé en place sous les autres onglets : un bon en cours de saisie n'est pas perdu */}
      <div style={{ display: onglet === "commandes" ? "block" : "none" }}>
        <Commandes ctx={ctx} bon={bon} ouvrir={ouvrirBon} rester={() => setBon({ ...bon, attente: null })} onModifie={setBonModifie} />
      </div>
      {onglet === "sorties" && <Sorties ctx={ctx} jour={jourChoisi || aujourdhui} setJour={(j) => setJour(j === aujourdhui ? null : j)} />}
      {onglet === "stock" && <Stock ctx={ctx} />}
    </div>
  );
}

// Écran d'arrivée de la direction : ce qui attend une décision
function Accueil({ ctx, aller }) {
  const { commandes, articles, sorties, aTraiter, aujourdhui, quantites, action, qui, ouvrirBon, ouvrirJour } = ctx;
  const [renvoi, setRenvoi] = useState(null);
  const [texte, setTexte] = useState("");
  const [agi, setAgi] = useState(null);   // dernier bon touché : son erreur s'affiche au-dessus de ses boutons
  const aValider = commandes.filter((c) => c.statut === "a-valider");
  const dehors = equipementsDehors(sorties, aujourdhui);
  const enRetard = retoursEnRetard(sorties, aujourdhui);
  const surPlace = (c) => agi === c.id && action.message?.erreur;
  // Valider ou renvoyer porterait sur l'ancienne version, et la saisie en cours serait perdue
  const enSaisie = (c) => {
    setAgi(c.id);
    if (ctx.bonEnSaisie !== c.id) return false;
    action.alerter("Ce bon a des changements pas enregistrés : ouvre-le avec « Modifier » pour les enregistrer ou les abandonner.");
    return true;
  };
  const kpis = [
    ["Commande à valider", aValider.length, () => aller("commandes")],
    ["Articles sous le seuil", articles.filter(sousSeuil).length, () => aller("stock")],
    ["Demandes à traiter", aTraiter.length, () => aller("demandes")],
    ["Matériel pas rendu", dehors.length, () => (enRetard.length ? ouvrirJour(enRetard[0].jour) : aller("sorties"))],
  ];
  return (
    <>
      {!aValider.some(surPlace) && <Message message={action.message} />}
      <div className="mat-kpis">{kpis.map(([label, n, fn]) => <button key={label} type="button" className="mat-kpi" onClick={fn}>{label}<b>{n}</b></button>)}</div>
      {!aValider.length && <Panneau>Aucune commande à valider.</Panneau>}
      {aValider.map((c) => (
        <Panneau key={c.id} titre={c.id} droite={<Badge ton="marron">À valider</Badge>}>
          <p style={{ margin: "0 0 8px" }}>{c.fournisseur}{c.creeNom ? `, préparé par ${c.creeNom}` : ""}{c.envoyeeLe ? ` le ${fmtJour(jourMq(c.envoyeeLe))}` : ""}</p>
          {c.lignes.map((l) => <div key={l.id} style={{ padding: "3px 0" }}>{l.nom}, {fmtQte(l.quantite, l.unite)}</div>)}
          <p style={{ fontSize: 18, fontWeight: 700, margin: "10px 0 0" }}>{fmtPrix(totalCommande(c))} HT</p>
          {surPlace(c) && !renvoi && <Message message={action.message} />}
          <div className="mat-actions">
            <Bouton disabled={action.occupe} onClick={() => enSaisie(c) || action.faire(() => validerCommande(db, qui, c), `${c.id} est validé. ${BUREAU} peut l'envoyer au fournisseur.`)}>Valider la commande</Bouton>
            <Bouton genre="clair" onClick={() => ouvrirBon(c.id)}>Modifier</Bouton>
            <Bouton genre="rouge" onClick={() => { if (enSaisie(c)) return; action.effacer(); setTexte(""); setRenvoi(c); }}>Renvoyer à {BUREAU}</Bouton>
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
        <Fenetre titre={`Renvoyer ${renvoi.id} à ${BUREAU}`} onFermer={() => setRenvoi(null)}>
          <Champ label="Ce qu'il faut changer"><textarea value={texte} maxLength={TEXTE_MAX} onChange={(e) => setTexte(e.target.value)} /></Champ>
          <Message message={action.message} />
          <Bouton disabled={action.occupe || !texte.trim()} onClick={async () => { if (await action.faire(() => renvoyerCommande(db, qui, renvoi, texte), `${renvoi.id} est renvoyé à ${BUREAU}.`)) setRenvoi(null); }}>Renvoyer</Bouton>
        </Fenetre>
      )}
    </>
  );
}
