import React, { useEffect, useRef, useState } from "react";
import { collection, getDocs, query, where } from "firebase/firestore";
import { db } from "../../firebase";
import { ajouterJours, heureMq, jourMq, libelleJourLong } from "../../pointage/tempsMq";
import { annulerSortie, confirmerSortie, enregistrerSortie, essaiPasse, lireStock, noterRetours, Refus, suivreSortiesDuJour } from "../../materiel/donnees";
import {
  EQUIPEMENT, LIGNES_MAX, TECHNICIENS, accord, arrondi, chantierDuJour, chantiersDe, consommeDe, disponible, estEntamee, fmtJour, fmtNombre, fmtQte, idLigne,
  ligneSoldee, lireQuantite, manqueDe, nombre, quantitesPreparees, remisDe, resteDehors, retourDe, retoursEnRetard, sortieSoldee,
} from "../../materiel/logique";
import { Badge, Bouton, Champ, ChoixArticle, Fenetre, Lien, Message, Panneau, Table, useAction, useSuivi } from "./ui";

export default function Sorties({ ctx, jour, setJour }) {
  const { sorties, aujourdhui, action } = ctx;
  const duJour = useSuivi(suivreSortiesDuJour(db, jour), jour);
  const [fiche, setFiche] = useState(null);     // fiche à préparer ou à changer
  const [retour, setRetour] = useState(null);   // fiche dont on note les retours
  const [bons, setBons] = useState([]);
  // Chantiers du jour, pour rappel. Un chantier peut avoir commencé quelques jours plus tôt.
  useEffect(() => {
    let vivant = true;
    setBons([]);
    getDocs(query(collection(db, "bons"), where("datePrevue", ">=", ajouterJours(jour, -15)), where("datePrevue", "<=", jour)))
      .then((s) => vivant && setBons(s.docs.map((d) => ({ id: d.id, ...d.data() })))).catch(() => {});
    return () => { vivant = false; };
  }, [jour]);
  const visibles = duJour.docs.filter((s) => s.statut !== "annulee");
  const enRetard = retoursEnRetard(sorties, aujourdhui).filter((s) => s.jour !== jour);
  const oubliees = sorties.filter((s) => s.statut === "preparee" && s.jour < aujourdhui && s.jour !== jour);
  return (
    <>
      {[...oubliees, ...enRetard].length > 0 && (
        <Panneau titre="À terminer">
          {[...oubliees, ...enRetard].sort((a, b) => a.jour.localeCompare(b.jour)).map((s) => (
            <div key={s.id} style={{ padding: "4px 0" }}><b>{s.technicien}</b>, {fmtJour(s.jour)} : {s.statut === "preparee" ? "sortie jamais signée"
              : `retour à noter (${s.lignes.filter((l) => !ligneSoldee(s, l)).map((l) => l.nom).join(", ")})`} <Lien onClick={() => setJour(s.jour)}>voir</Lien></div>
          ))}
        </Panneau>
      )}
      <Panneau titre={libelleJourLong(jour)} droite={<>
        <Bouton genre="clair" onClick={() => setJour(ajouterJours(jour, -1))}>← Veille</Bouton>
        {jour !== aujourdhui && <Bouton genre="clair" onClick={() => setJour(aujourdhui)}>Aujourd'hui</Bouton>}
        <Bouton genre="clair" onClick={() => setJour(ajouterJours(jour, 1))}>Lendemain →</Bouton>
        {jour >= aujourdhui && <Bouton onClick={() => { action.effacer(); setFiche({ technicien: "", jour, lignes: [] }); }}>+ Nouvelle sortie</Bouton>}</>}>
        {duJour.pret && !visibles.length ? <div className="mat-vide">Aucune sortie ce jour-là.</div> : "Une fiche par technicien. Le stock baisse quand il signe."}
      </Panneau>
      {TECHNICIENS.flatMap((t) => visibles.filter((s) => s.technicien === t)).map((s) => (
        <Fiche key={s.id} s={s} ctx={ctx} chantiers={chantiersDe(bons, s.technicien, jour).map(chantierDuJour)}
          onModifier={() => { action.effacer(); setFiche(s); }} onRetour={() => { action.effacer(); setRetour(s); }} />
      ))}
      {fiche && <Preparer ctx={ctx} fiche={fiche} onFermer={() => setFiche(null)} />}
      {retour && <Retours ctx={ctx} s={retour} onFermer={() => setRetour(null)} />}
    </>
  );
}

function Fiche({ s, ctx, chantiers, onModifier, onRetour }) {
  const { action, qui } = ctx;
  const [aLaPlace, setALaPlace] = useState(false);
  const [annule, setAnnule] = useState(false);
  const etat = s.statut === "preparee" ? <Badge ton="marron">{estEntamee(s) ? "Signature à terminer" : "En attente de sa signature"}</Badge>
    : !estEntamee(s) ? <Badge ton="rouge">Rien reçu</Badge>
    : <Badge ton="vert">Reçu, {s.confirmeNom && s.confirmeNom !== s.technicien ? `noté par ${s.confirmeNom} ` : "signé "}{s.confirmeLe ? `${jourMq(s.confirmeLe) !== s.jour ? `le ${fmtJour(jourMq(s.confirmeLe))} ` : ""}à ${heureMq(s.confirmeLe).replace(":", "h")}` : ""}</Badge>;
  const manquants = s.statut === "preparee" ? [] : s.lignes.filter((l) => manqueDe(s, l) > 0);
  // Confirmation du technicien coupée en route : il reste des lignes dont on ne sait rien
  const reste = estEntamee(s) ? s.lignes.filter((l) => !remisDe(s, l)) : [];
  const confirmer = (recu) => action.faire(() => confirmerSortie(db, qui, s, recu ? Object.fromEntries(s.lignes.map((l) => [l.id, l.quantite])) : {}), "Sortie confirmée, le stock est à jour.");
  return (
    <Panneau titre={s.technicien} droite={etat} corps={false}>
      {(chantiers.length > 0 || manquants.length > 0 || s.manque) && (
        <div style={{ padding: "10px 14px 0", color: "#666" }}>{chantiers.map((c) => <div key={c}>{c}</div>)}
          {(manquants.length > 0 || s.manque) && <div style={{ color: "#b03a2e", marginTop: 4 }}>Il manquait : {[manquants.map((l) => `${l.nom} (${fmtQte(manqueDe(s, l), l.unite)})`).join(", "), s.manque].filter(Boolean).join(". ")}</div>}
        </div>
      )}
      <Table colonnes={["Article", "Sorti", "Rendu", "Consommé", "État au retour"]}>
        {s.lignes.map((l) => {
          const r = retourDe(s, l);
          const attente = s.statut === "preparee" || !ligneSoldee(s, l);
          const pasSorti = s.statut !== "preparee" && remisDe(s, l) <= 0;
          const conso = consommeDe(s, l);
          return (
            <tr key={l.id}><td>{l.nom}{l.bon && <span className="mat-note">{l.bon}</span>}</td><td>{fmtQte(s.statut === "preparee" ? l.quantite : remisDe(s, l), l.unite)}</td>
              <td>{pasSorti ? "" : r.n ? fmtQte(arrondi(r.rendu + r.abime), l.unite) : <span className="mat-note" style={{ display: "inline" }}>au retour</span>}</td>
              <td>{l.categorie === EQUIPEMENT ? (r.n && attente ? `${fmtQte(resteDehors(s, l), l.unite)} pas ${accord("rendu", resteDehors(s, l), l.unite)}` : "matériel") : conso === null ? "" : fmtQte(conso, l.unite)}</td>
              <td>{r.n > 0 && [r.rendu > 0 && l.categorie === EQUIPEMENT && "Bon", r.abime > 0 && `${fmtNombre(r.abime)} ${accord("abîmé", r.abime, l.unite)}`, r.perdu > 0 && `${fmtNombre(r.perdu)} ${accord("perdu", r.perdu, l.unite)}`].filter(Boolean).join(", ")}</td></tr>
          );
        })}
      </Table>
      <div className="mat-actions" style={{ padding: "0 14px 14px" }}>
        {s.statut === "preparee" && !estEntamee(s) && <Bouton genre="clair" onClick={onModifier}>Modifier</Bouton>}
        {s.statut === "preparee" && s.jour <= ctx.aujourdhui && (aLaPlace
          ? <>
              {reste.length > 0 && <span style={{ alignSelf: "center" }}>{s.technicien} a-t-il eu : {reste.map((l) => `${l.nom} (${fmtQte(l.quantite, l.unite)})`).join(", ")} ?</span>}
              <Bouton disabled={action.occupe} onClick={() => confirmer(true)}>Oui, {s.technicien} a tout reçu</Bouton>
              {reste.length > 0 && <Bouton genre="clair" disabled={action.occupe} onClick={() => confirmer(false)}>Non, il ne l'a pas eu</Bouton>}
            </>
          : <Bouton genre="clair" onClick={() => setALaPlace(true)}>Noter à sa place, sans signature</Bouton>)}
        {s.statut === "preparee" && !estEntamee(s) && (annule
          ? <Bouton genre="rouge" disabled={action.occupe} onClick={() => action.faire(() => annulerSortie(db, qui, s), "Sortie annulée.")}>Oui, annuler cette sortie</Bouton>
          : <Bouton genre="rouge" onClick={() => setAnnule(true)}>Annuler</Bouton>)}
        {s.statut === "remise" && !sortieSoldee(s) && <Bouton onClick={onRetour}>Noter les retours</Bouton>}
      </div>
    </Panneau>
  );
}

function Preparer({ ctx, fiche, onFermer }) {
  const { articles, preparees, qui, aujourdhui } = ctx;
  const [technicien, setTechnicien] = useState(fiche.technicien);
  const [jour, setJour] = useState(fiche.jour);
  const [lignes, setLignes] = useState(fiche.lignes.map((l) => ({ ...l, qte: fmtNombre(l.quantite) })));
  const essai = useRef({});
  const local = useAction();
  const ajouter = (id) => {
    const a = articles.find((x) => x.id === id);
    if (!a) return;
    if (lignes.length >= LIGNES_MAX) { local.alerter(`${LIGNES_MAX} articles au plus par fiche.`); return; }
    setLignes([...lignes, { id: idLigne(lignes), article: a.id, nom: a.nom, unite: a.unite, categorie: a.categorie, demande: "", bon: "", qte: "1" }]);
  };
  const enregistrer = async () => {
    if (!technicien) return local.alerter("Choisis le technicien.");
    if (!lignes.length) return local.alerter("Ajoute au moins un article.");
    if (!jour || (jour < jourMq(Date.now()) && !(fiche.id && jour === fiche.jour))) return local.alerter("Choisis un jour à partir d'aujourd'hui.");
    const lues = [];
    for (const { qte, ...l } of lignes) {
      const quantite = lireQuantite(qte, l.unite);
      if (quantite === null) return local.alerter(`${l.nom} : quantité à corriger.`);
      lues.push({ ...l, quantite });
    }
    const ok = await local.faire(async () => {
      const frais = await lireStock(db);
      if (essaiPasse(essai.current, { technicien, jour, lignes: lues }, frais.sorties)) return;
      const existante = !fiche.id && frais.sorties.find((s) => s.statut === "preparee" && s.technicien === technicien && s.jour === jour && !estEntamee(s));
      if (existante) throw new Refus(`${technicien} a déjà une fiche ce jour-là : modifie-la.`);
      // Ce que cette fiche réservait déjà reste disponible pour elle
      const autres = quantitesPreparees(frais.sorties.filter((s) => s.id !== fiche.id));
      for (const id of new Set(lues.map((l) => l.article))) {
        const voulu = arrondi(lues.filter((l) => l.article === id).reduce((t, l) => t + nombre(l.quantite), 0));
        const a = frais.articles.find((x) => x.id === id);
        const dispo = disponible(a || { id, enStock: 0 }, autres);
        if (voulu > dispo) throw new Refus(`${lues.find((l) => l.article === id).nom}, stock libre : ${fmtQte(Math.max(0, dispo), a?.unite)}. Si le stock est faux, corrige-le d'abord.`);
      }
      await enregistrerSortie(db, qui, fiche.id ? fiche : null, { technicien, jour, lignes: lues }, { essai: essai.current });
    });
    if (ok) { onFermer(); ctx.action.dire("Sortie préparée."); }
    return ok;
  };
  return (
    <Fenetre titre={fiche.id ? `Sortie de ${fiche.technicien}` : "Nouvelle sortie"} onFermer={onFermer}>
      <div className="mat-ligne">
        {!fiche.id && <Champ label="Technicien"><select value={technicien} onChange={(e) => setTechnicien(e.target.value)}><option value="">Choisir</option>{TECHNICIENS.map((t) => <option key={t}>{t}</option>)}</select></Champ>}
        <Champ label="Jour"><input type="date" min={aujourdhui} value={jour} onChange={(e) => setJour(e.target.value)} /></Champ>
      </div>
      {lignes.map((l, i) => (
        <div key={l.id} style={{ display: "flex", alignItems: "center", gap: 10, padding: "6px 0" }}>
          <span style={{ flex: 1 }}>{l.nom}{l.unite !== "unité" && ` (${l.unite})`}{l.demande && <span className="mat-note">{l.bon || "demandé"}</span>}</span>
          <input className="court" inputMode="decimal" aria-label={`Quantité ${l.nom}`} value={l.qte} onChange={(e) => setLignes(lignes.map((x, k) => (k === i ? { ...x, qte: e.target.value } : x)))} />
          <Lien onClick={() => setLignes(lignes.filter((_, k) => k !== i))}>Retirer</Lien>
        </div>
      ))}
      <Champ label="+ Ajouter un article"><ChoixArticle articles={articles} value="" onChange={ajouter} preparees={preparees} label="Ajouter un article" /></Champ>
      <Message message={local.message} />
      <Bouton disabled={local.occupe} onClick={enregistrer}>Enregistrer la sortie</Bouton>
    </Fenetre>
  );
}

// Retours : ce qui n'est pas rendu est consommé (consommable) ou reste dehors (équipement). s est la fiche à
// l'ouverture de la fenêtre. Un consommable laissé vide n'est pas noté : le technicien l'a encore.
function Retours({ ctx, s, onFermer }) {
  const lignes = s.lignes.filter((l) => !ligneSoldee(s, l));
  const [v, setV] = useState({});
  const local = useAction();
  const de = (l) => ({ rendu: l.categorie === EQUIPEMENT ? fmtNombre(resteDehors(s, l)) : "", abime: "0", perdu: "0", ...v[l.id] });
  const mettre = (l, champs) => setV({ ...v, [l.id]: { ...v[l.id], ...champs } });
  const enregistrer = async () => {
    const retours = {};
    for (const l of lignes) {
      const x = de(l);
      if (l.categorie !== EQUIPEMENT && !x.rendu.trim()) continue;
      const [rendu, abime, perdu] = [x.rendu, x.abime, x.perdu].map((q) => lireQuantite(q || "0", l.unite, { zero: true }));
      if ([rendu, abime, perdu].includes(null)) return local.alerter(`${l.nom} : quantité à corriger.`);
      if (arrondi(rendu + abime + perdu) > resteDehors(s, l)) return local.alerter(`${l.nom} : ${fmtQte(resteDehors(s, l), l.unite)} au plus en tout.`);
      // Équipement sans rien à noter : il reste dehors, on n'écrit rien
      if (l.categorie !== EQUIPEMENT || rendu + abime + perdu > 0) retours[l.id] = { rendu, abime, perdu };
    }
    if (!Object.keys(retours).length) return local.alerter("Rien à enregistrer : écris ce qui est rendu, ou 0 si tout est consommé.");
    if (await local.faire(() => noterRetours(db, ctx.qui, s, retours))) { onFermer(); ctx.action.dire("Retours notés, le stock est à jour."); }
    return true;
  };
  return (
    <Fenetre titre={`Retours de ${s.technicien}, ${fmtJour(s.jour)}`} onFermer={onFermer}>
      {!lignes.length && <p>Tout est noté.</p>}
      {lignes.map((l) => {
        const x = de(l);
        const champ = (cle, label) => <Champ label={label}><input inputMode="decimal" aria-label={`${label} ${l.nom}`} value={x[cle]} onChange={(e) => mettre(l, { [cle]: e.target.value })} /></Champ>;
        return (
          <div key={l.id} style={{ borderBottom: "0.5px solid #f0ede8", marginBottom: 10 }}>
            <b>{l.nom}</b>, {fmtQte(resteDehors(s, l), l.unite)} {l.categorie === EQUIPEMENT ? "à rendre" : accord("sorti", resteDehors(s, l), l.unite)}
            <div className="mat-ligne" style={{ marginTop: 6 }}>
              {champ("rendu", l.categorie === EQUIPEMENT ? "Rendu en bon état" : "Rendu")}
              {l.categorie === EQUIPEMENT && champ("abime", "Rendu abîmé")}
              {l.categorie === EQUIPEMENT && champ("perdu", "Perdu")}
            </div>
          </div>
        );
      })}
      <p className="mat-note" style={{ marginBottom: 12 }}>Consommable : écris ce qui est rendu, 0 si tout est consommé. Laisse vide si {s.technicien} s'en sert encore. Équipement : ce qui n'est pas rendu reste à rendre.</p>
      <Message message={local.message} />
      {lignes.length > 0 && <Bouton disabled={local.occupe} onClick={enregistrer}>Enregistrer les retours</Bouton>}
    </Fenetre>
  );
}
