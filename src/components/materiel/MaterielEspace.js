import React, { useState } from "react";
import { db } from "../../firebase";
import { ajouterJours, jourMq } from "../../pointage/tempsMq";
import {
  suivreAchatsOuverts, suivreArticles, suivreBonsSansMail, suivreDemandesDepuis, suivreDemandesOuvertes, suivreSortiesOuvertes,
} from "../../materiel/donnees";
import {
  equipementsDehors, fmtJour, fmtQte, parBon, quantitesAchats, quantitesPreparees, retoursEnRetard, sousSeuil,
} from "../../materiel/logique";
import { Chargement, Message, Panne, Panneau, Style, useAction, useAujourdhui, useSuivi } from "./ui";
import Bons from "./Bons";
import Achats from "./Achats";
import Sorties from "./Sorties";
import Stock from "./Stock";

// Matériel, côté bureau et direction. admin : décision sur les achats, refus d'un article, seuils.
export default function MaterielEspace({ user, profil, admin = false }) {
  const aujourdhui = useAujourdhui();
  const nom = (profil?.prenom || "").trim() || (admin ? "Direction" : "Bureau");
  const qui = { uid: user.uid, nom };

  const [onglet, setOnglet] = useState(admin ? "accueil" : "bons");
  const [jourChoisi, setJour] = useState(null);                       // null : aujourd'hui, même après minuit
  const [depuis] = useState(() => ajouterJours(jourMq(Date.now()), -60));
  const articles = useSuivi(suivreArticles(db));
  const ouvertes = useSuivi(suivreDemandesOuvertes(db));
  const recentes = useSuivi(suivreDemandesDepuis(db, depuis));        // pour les bons terminés
  const sorties = useSuivi(suivreSortiesOuvertes(db));
  const achats = useSuivi(suivreAchatsOuverts(db));
  const sansMail = useSuivi(suivreBonsSansMail(db));
  const action = useAction();

  const suivis = [articles, ouvertes, recentes, sorties, achats, sansMail];
  const erreur = suivis.find((x) => x.erreur)?.erreur;
  if (erreur) return <Panne erreur={erreur} />;
  if (!suivis.every((x) => x.pret)) return <div className="mat"><Style /><Chargement /></div>;

  const demandes = [...new Map([...recentes.docs, ...ouvertes.docs].map((d) => [d.id, d])).values()];
  const aTraiter = parBon(demandes.filter((d) => d.statut === "envoyee"));
  const aller = (o) => { action.effacer(); setOnglet(o); };
  const ctx = {
    qui, admin, action, aujourdhui, demandes, aTraiter,
    articles: articles.docs, sorties: sorties.docs, achats: achats.docs, sansMail: sansMail.docs,
    preparees: quantitesPreparees(sorties.docs), quantites: quantitesAchats(achats.docs),
    ouvrirJour: (j) => { setJour(j === aujourdhui ? null : j); aller("sorties"); },
  };
  const compte = (l) => (l.length ? ` (${l.length})` : "");
  const onglets = [
    ...(admin ? [["accueil", "Vue d'ensemble"]] : []),
    ["bons", `Bons de commande${compte(aTraiter)}`],
    ...(admin ? [] : [["achats", `À acheter${compte(achats.docs)}`]]),
    ["sorties", "Sorties et retours"], ["stock", "Stock"],
  ];
  return (
    <div className="mat"><Style />
      <div className="mat-onglets" role="tablist">
        {onglets.map(([k, label]) => (
          <button key={k} type="button" role="tab" aria-selected={onglet === k} className={`mat-onglet ${onglet === k ? "actif" : ""}`}
            onClick={() => aller(k)}>{label}</button>
        ))}
      </div>
      <Message message={action.message} />
      {onglet === "accueil" && <Accueil ctx={ctx} aller={aller} />}
      {onglet === "bons" && <Bons ctx={ctx} />}
      {onglet === "achats" && <Achats ctx={ctx} />}
      {onglet === "sorties" && <Sorties ctx={ctx} jour={jourChoisi || aujourdhui} setJour={(j) => setJour(j === aujourdhui ? null : j)} />}
      {onglet === "stock" && <Stock ctx={ctx} />}
    </div>
  );
}

// Écran d'arrivée de la direction : ce qui attend une décision, et les achats
function Accueil({ ctx, aller }) {
  const { achats, articles, sorties, aTraiter, aujourdhui, ouvrirJour } = ctx;
  const dehors = equipementsDehors(sorties, aujourdhui);
  const enRetard = retoursEnRetard(sorties, aujourdhui);
  const kpis = [
    ["Achats à décider", achats.filter((x) => x.statut === "a-decider").length],
    ["Articles sous le seuil", articles.filter(sousSeuil).length, () => aller("stock")],
    ["Bons à traiter", aTraiter.length, () => aller("bons")],
    ["Matériel pas rendu", dehors.length, () => (enRetard.length ? ouvrirJour(enRetard[0].jour) : aller("sorties"))],
  ];
  return (
    <>
      <div className="mat-kpis">{kpis.map(([label, n, fn]) => <button key={label} type="button" className="mat-kpi" disabled={!fn} onClick={fn}>{label}<b>{n}</b></button>)}</div>
      <Achats ctx={ctx} />
      {dehors.length > 0 && (
        <Panneau titre="Pas rendu">
          {dehors.map(({ sortie, ligne, reste }) => (
            <div key={sortie.id + ligne.id} style={{ padding: "4px 0" }}>{ligne.nom}{reste > 1 ? ` (${fmtQte(reste, ligne.unite)})` : ""}, sortie le {fmtJour(sortie.jour)} avec {sortie.technicien}</div>
          ))}
        </Panneau>
      )}
    </>
  );
}
