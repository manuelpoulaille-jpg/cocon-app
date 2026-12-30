import React, { useEffect, useRef, useState } from "react";
import { collection, getDocs, query, where } from "firebase/firestore";
import { db } from "../../firebase";
import { ajouterJours, enMs, libelleJourLong } from "../../pointage/tempsMq";
import {
  Refus, annulerDemande, confirmerSortie, envoyerDemande, suivreArticles, suivreMesDemandes, suivreSortiesDuJour, suivreSortiesOuvertes,
} from "../../materiel/donnees";
import {
  NOM_MAX, TECHNICIENS, TEXTE_MAX, arrondi, chantiersDe, estEntamee, etatDemande, fmtJour, fmtMoment, fmtQte, fmtNombre, libelleChantier,
  lireQuantite, norm, prenomDe, remisDe,
} from "../../materiel/logique";
import { Badge, Bouton, Champ, Chargement, ChoixArticle, Lien, Message, Panne, Panneau, Style, useAction, useAujourdhui, useSuivi } from "./ui";

// Onglet « Matériel » du technicien : ce qu'il reçoit aujourd'hui, ses demandes, une nouvelle demande.
// Ni prix ni quantité en stock ici.
export default function MaterielTech({ user, profil }) {
  const technicien = TECHNICIENS.find((t) => norm(t) === norm(prenomDe(profil?.prenom)));
  if (!technicien) {
    return <div className="mat"><Style /><Panneau>Connecte-toi avec ton compte à ton nom pour demander du matériel.</Panneau></div>;
  }
  return <Espace qui={{ uid: user.uid, nom: technicien }} technicien={technicien} />;
}

function Espace({ qui, technicien }) {
  const [formulaire, setFormulaire] = useState(false);
  const aujourdhui = useAujourdhui();
  const articles = useSuivi(suivreArticles(db));
  const demandes = useSuivi(suivreMesDemandes(db, qui.uid));
  const ouvertes = useSuivi(suivreSortiesOuvertes(db));
  const duJour = useSuivi(suivreSortiesDuJour(db, aujourdhui), aujourdhui);
  const action = useAction();
  const erreur = articles.erreur || demandes.erreur || ouvertes.erreur || duJour.erreur;

  // Fiches à confirmer (d'aujourd'hui, ou oubliées les jours d'avant), à venir, et déjà reçues aujourd'hui
  const miennes = ouvertes.docs.filter((s) => s.technicien === technicien && s.statut === "preparee").sort((a, b) => a.jour.localeCompare(b.jour));
  const recues = duJour.docs.filter((s) => s.technicien === technicien && ["remise", "rendue"].includes(s.statut));

  // « C'est enregistré. » s'efface seul : l'écran reste ouvert d'un jour à l'autre, il ne doit pas rester
  // au-dessus de la fiche suivante
  useEffect(() => {
    if (!action.message || action.message.erreur) return undefined;
    const minuterie = setTimeout(action.effacer, 8000);
    return () => clearTimeout(minuterie);
  }, [action.message]);

  if (erreur) return <Panne erreur={erreur} />;
  if (formulaire) {
    return (
      <div className="mat"><Style />
        <Demander qui={qui} technicien={technicien} articles={articles.docs} aujourdhui={aujourdhui} action={action}
          onFini={() => setFormulaire(false)} />
      </div>
    );
  }
  const liste = demandes.docs.slice().sort((a, b) => (enMs(b.creeLe) ?? Infinity) - (enMs(a.creeLe) ?? Infinity)).slice(0, 30);
  return (
    <div className="mat"><Style />
      <Message message={action.message} />
      {miennes.filter((s) => s.jour <= aujourdhui).map((s) => <Recevoir key={s.id} sortie={s} qui={qui} onFini={() => action.dire("C'est enregistré.")} onRefus={action.alerter} />)}
      {recues.map((s) => (
        <Panneau key={s.id} titre="Matériel du jour" droite={estEntamee(s) ? <Badge ton="vert">Reçu, {fmtMoment(s.confirmeLe)}</Badge> : <Badge ton="rouge">Rien reçu, noté {fmtMoment(s.confirmeLe)}</Badge>}>
          {!estEntamee(s) && "Le bureau voit que tu n'as rien eu."}
          {s.lignes.filter((l) => remisDe(s, l) > 0).map((l) => <Ligne key={l.id} nom={l.nom} droite={fmtQte(remisDe(s, l), l.unite)} />)}
        </Panneau>
      ))}
      {miennes.filter((s) => s.jour > aujourdhui).map((s) => (
        <Panneau key={s.id} titre={`Prêt pour ${libelleJourLong(s.jour)}`}>
          {s.lignes.map((l) => <Ligne key={l.id} nom={l.nom} droite={fmtQte(l.quantite, l.unite)} />)}
        </Panneau>
      ))}
      <Panneau titre="Mes demandes" corps={false} droite={<Bouton disabled={!articles.pret} onClick={() => { action.effacer(); setFormulaire(true); }}>+ Demander</Bouton>}>
        {!demandes.pret ? <Chargement /> : !liste.length && <div className="mat-vide">Aucune demande pour le moment.</div>}
        {liste.map((d) => <Demande key={d.id} d={d} qui={qui} />)}
      </Panneau>
    </div>
  );
}

const Ligne = ({ nom, droite }) => (
  <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 12, padding: "9px 0", borderBottom: "0.5px solid #f0ede8", fontSize: 14 }}>
    <span>{nom}</span><b style={{ whiteSpace: "nowrap" }}>{droite}</b>
  </div>
);

function Demande({ d, qui }) {
  const action = useAction();
  const etat = etatDemande(d);
  const q = fmtQte(d.quantite, d.unite);
  const manque = d.statut === "remise" ? arrondi(d.quantite - (d.quantiteRemise ?? d.quantite)) : 0;
  const detail = d.statut === "remise" ? `${manque > 0 ? `${fmtNombre(d.quantiteRemise)} sur ${q}` : q}, reçue le ${fmtMoment(d.remiseLe)}`
    : d.statut === "commande" && d.livraisonPrevue ? `${q}, livraison prévue le ${fmtJour(d.livraisonPrevue)}`
    : d.statut === "refusee" ? `${d.refuseeNom || "Direction"} : ${d.motif}`
    : `${q}, pour le ${fmtJour(d.jour)}`;
  return (
    <div style={{ padding: "11px 14px", borderBottom: "0.5px solid #f0ede8" }}>
      <div style={{ display: "flex", justifyContent: "space-between", gap: 10 }}><b style={{ fontSize: 14 }}>{d.nom}</b><Badge {...etat} /></div>
      <span className="mat-note" style={{ fontSize: 12 }}>{detail}</span>
      {manque > 0 && <span className="mat-note">Il en manquait {fmtQte(manque, d.unite)} : refais une demande si tu en as encore besoin.</span>}
      {d.statut === "envoyee" && <Lien disabled={action.occupe} onClick={() => action.faire(() => annulerDemande(db, qui, d))}>Annuler la demande</Lien>}
      <Message message={action.message} />
    </div>
  );
}

// Fiche préparée par le bureau : le technicien confirme ce qu'il a en main
function Recevoir({ sortie, qui, onFini, onRefus }) {
  const action = useAction();
  const [detail, setDetail] = useState(false);
  const [quantites, setQuantites] = useState({});
  const [manque, setManque] = useState("");
  const [commence, setCommence] = useState(false);
  // Confirmation coupée en route, l'application a été rechargée : ce qu'il avait tapé est perdu. On lui
  // redemande chaque quantité au lieu de supposer qu'il a tout reçu.
  const reprise = estEntamee(sortie) && !commence;
  const saisie = detail || reprise;
  const aFaire = sortie.lignes.filter((l) => !remisDe(sortie, l));
  const valeur = (l) => quantites[l.id] ?? (reprise ? "" : fmtNombre(l.quantite));
  const tout = () => Object.fromEntries(aFaire.map((l) => [l.id, l.quantite]));
  const confirmer = async (recus, texte) => {
    if (!reprise) setCommence(true);   // reprise : la saisie reste ouverte jusqu'au bout
    const envoi = () => confirmerSortie(db, qui, sortie, recus, texte).catch((e) => {
      if (e instanceof Refus) onRefus(e.message);   // la fiche a changé : ce panneau va disparaître, pas le message
      throw e;
    });
    if (await action.faire(envoi)) onFini();
  };
  const partiel = () => {
    const recus = {};
    for (const l of aFaire) {
      const q = lireQuantite(valeur(l), l.unite, { zero: true });
      if (q === null || q > l.quantite) return action.alerter(`${l.nom} : quantité à corriger (${fmtQte(l.quantite, l.unite)} au plus).`);
      recus[l.id] = q;
    }
    return confirmer(recus, manque);
  };
  return (
    <Panneau titre="Matériel du jour">
      <p style={{ margin: "0 0 8px", color: "#666" }}>{libelleJourLong(sortie.jour)}{sortie.creeNom ? `, remis par ${sortie.creeNom}` : ""}</p>
      {sortie.lignes.map((l) => (
        <Ligne key={l.id} nom={l.nom} droite={saisie && !remisDe(sortie, l)
          ? <span style={{ display: "flex", alignItems: "center", gap: 6 }}>
              <input className="court" inputMode="decimal" aria-label={`Reçu : ${l.nom}`} value={valeur(l)}
                onChange={(e) => setQuantites({ ...quantites, [l.id]: e.target.value })} /> sur {fmtQte(l.quantite, l.unite)}
            </span>
          : `${fmtQte(remisDe(sortie, l) || l.quantite, l.unite)}${remisDe(sortie, l) ? ", noté" : ""}`} />
      ))}
      {saisie ? (
        <>
          <p style={{ margin: "10px 0", color: reprise ? "#6b4a31" : "#666" }}>{reprise ? "Ta confirmation s'est arrêtée en route. Écris ce que tu as reçu pour le reste, 0 si tu ne l'as pas eu."
            : "Corrige les quantités. Mets 0 pour ce que tu n'as pas eu."}</p>
          <Champ label="Ce qui manque (facultatif)"><textarea value={manque} maxLength={TEXTE_MAX} onChange={(e) => setManque(e.target.value)} /></Champ>
          <Message message={action.message} />
          <Bouton genre="large" disabled={action.occupe} onClick={partiel}>{action.occupe ? "Enregistrement…" : "Confirmer ce que j'ai reçu"}</Bouton>
          {!reprise && <><div style={{ height: 8 }} /><Bouton genre="clair large" disabled={action.occupe} onClick={() => setDetail(false)}>Retour</Bouton></>}
        </>
      ) : (
        <div style={{ marginTop: 14 }}>
          <Message message={action.message} />
          <Bouton genre="large" disabled={action.occupe} onClick={() => confirmer(tout(), "")}>{action.occupe ? "Enregistrement…" : "J'ai tout reçu"}</Bouton>
          <div style={{ height: 8 }} />
          <Bouton genre="clair large" disabled={action.occupe} onClick={() => setDetail(true)}>Il manque quelque chose</Bouton>
        </div>
      )}
      <p className="mat-note" style={{ marginTop: 10 }}>Ta confirmation est enregistrée avec ton nom et l'heure. Elle remplace la signature sur papier.</p>
    </Panneau>
  );
}

const VIDE = { article: "", libre: "", quantite: "1" };
function Demander({ qui, technicien, articles, aujourdhui, action, onFini }) {
  const [lignes, setLignes] = useState([VIDE]);
  const [jour, setJour] = useState(ajouterJours(aujourdhui, 1));
  const [chantier, setChantier] = useState("");
  const [remarque, setRemarque] = useState("");
  const [bons, setBons] = useState([]);
  const essai = useRef({});
  // Chantiers des prochaines semaines : facultatif, la demande part aussi sans eux
  useEffect(() => {
    getDocs(query(collection(db, "bons"), where("datePrevue", ">=", ajouterJours(aujourdhui, -15))))
      .then((s) => setBons(s.docs.map((d) => ({ id: d.id, ...d.data() })))).catch(() => {});
  }, []);
  const chantiers = [...new Set(chantiersDe(bons, technicien, jour).map(libelleChantier))].filter(Boolean);
  const changer = (i, champs) => setLignes(lignes.map((l, k) => (k === i ? { ...l, ...champs } : l)));
  const uniteDe = (l) => articles.find((a) => a.id === l.article)?.unite || "unité";
  const pas = (i, sens) => {
    const q = lireQuantite(lignes[i].quantite, uniteDe(lignes[i]), { zero: true }) ?? 0;
    changer(i, { quantite: fmtNombre(Math.max(1, q + sens)) });
  };
  const envoyer = async () => {
    const pretes = [];
    for (const l of lignes) {
      const a = articles.find((x) => x.id === l.article);
      const nom = a ? a.nom : l.libre.trim();
      if (!nom) return action.alerter("Choisis un article, ou écris son nom.");
      const quantite = lireQuantite(l.quantite, uniteDe(l));
      if (quantite === null) return action.alerter(`${nom} : quantité à corriger.`);
      pretes.push({ article: a ? a.id : "", nom, unite: uniteDe(l), quantite });
    }
    if (!jour || jour < aujourdhui) return action.alerter("Choisis un jour à partir d'aujourd'hui.");
    const ok = await action.faire(() => envoyerDemande(db, qui, {
      technicien, lignes: pretes, jour, chantier: chantiers.includes(chantier) ? chantier : "", remarque,
    }, essai.current), pretes.length > 1 ? "Demandes envoyées." : "Demande envoyée.");
    if (ok) onFini();
    return ok;
  };
  return (
    <Panneau titre="Demander du matériel" droite={<Bouton genre="clair" onClick={() => { action.effacer(); onFini(); }}>Retour</Bouton>}>
      {lignes.map((l, i) => (
        <div key={i} style={{ borderBottom: "0.5px solid #f0ede8", marginBottom: 12 }}>
          <Champ label="Article"><ChoixArticle articles={articles} value={l.article} libre="Autre article (à écrire)" onChange={(article) => changer(i, { article })} /></Champ>
          {l.article === "libre" && <Champ label="Nom de l'article"><input value={l.libre} maxLength={NOM_MAX} onChange={(e) => changer(i, { libre: e.target.value })} /></Champ>}
          <div className="mat-champ"><span>Quantité{uniteDe(l) !== "unité" ? ` (${uniteDe(l)})` : ""}</span>
            <div className="mat-pas">
              <button type="button" aria-label="Moins" onClick={() => pas(i, -1)}>−</button>
              <input inputMode="decimal" aria-label="Quantité" value={l.quantite} onChange={(e) => changer(i, { quantite: e.target.value })} />
              <button type="button" aria-label="Plus" onClick={() => pas(i, 1)}>+</button>
            </div>
          </div>
          {lignes.length > 1 && <Lien onClick={() => setLignes(lignes.filter((_, k) => k !== i))}>Retirer cet article</Lien>}
        </div>
      ))}
      {lignes.length < 8 && <p style={{ margin: "0 0 14px" }}><Lien onClick={() => setLignes([...lignes, VIDE])}>+ Ajouter un article</Lien></p>}
      <Champ label="Pour quel jour ?"><input type="date" min={aujourdhui} value={jour} onChange={(e) => setJour(e.target.value)} /></Champ>
      {chantiers.length > 0 && (
        <Champ label="Pour quel chantier ? (facultatif)">
          <select value={chantiers.includes(chantier) ? chantier : ""} onChange={(e) => setChantier(e.target.value)}><option value="">Aucun en particulier</option>{chantiers.map((c) => <option key={c}>{c}</option>)}</select>
        </Champ>
      )}
      <Champ label="Remarque (facultatif)"><textarea value={remarque} maxLength={TEXTE_MAX} onChange={(e) => setRemarque(e.target.value)} /></Champ>
      <Message message={action.message} />
      <Bouton genre="large" disabled={action.occupe} onClick={envoyer}>{action.occupe ? "Envoi…" : "Envoyer la demande"}</Bouton>
    </Panneau>
  );
}
