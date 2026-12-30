import React, { useEffect, useRef, useState } from "react";
import { collection, getDocs, query, where } from "firebase/firestore";
import { db } from "../../firebase";
import { JOUR, ajouterJours, enMs, libelleJourLong } from "../../pointage/tempsMq";
import {
  Refus, annulerBon, confirmerSortie, envoyerBon, suivreArticles, suivreMesBons, suivreMesDemandes, suivreMesSortiesDuJour, suivreMesSortiesPreparees,
} from "../../materiel/donnees";
import {
  BON_LIGNES_MAX, BUREAU, DEMANDE_OUVERTE, DIRECTION, NOM_MAX, TECHNICIENS, TEXTE_MAX, bonIntact, chantiersDe, estEntamee, etatBon, etatDemande, fmtMoment,
  fmtQte, fmtNombre, libelleChantier, lireQuantite, norm, parBon, prenomDe, recuDe, remisDe,
} from "../../materiel/logique";
import { Badge, Bouton, Champ, Chargement, ChoixArticle, Lien, Message, Panne, Panneau, Signature, Style, useAction, useAujourdhui, useSuivi } from "./ui";
import { envoyerMail, reglagesMail, telechargerBon } from "./bonEnvoi";

// Onglet « Matériel » du technicien : ce qu'il reçoit aujourd'hui, ses bons de commande, un nouveau bon.
// Pas de quantité en stock ici.
export default function MaterielTech({ user, profil }) {
  const technicien = TECHNICIENS.find((t) => norm(t) === norm(prenomDe(profil?.prenom)));
  if (!technicien) {
    return <div className="mat"><Style /><Panneau>Connecte-toi avec ton compte à ton nom pour commander du matériel.</Panneau></div>;
  }
  const nomComplet = [profil.prenom, profil.nom].filter(Boolean).join(" ").trim();
  return <Espace qui={{ uid: user.uid, nom: technicien, nomComplet }} technicien={technicien} />;
}

function Espace({ qui, technicien }) {
  const [formulaire, setFormulaire] = useState(false);
  const aujourdhui = useAujourdhui();
  const articles = useSuivi(suivreArticles(db));
  const demandes = useSuivi(suivreMesDemandes(db, qui.uid));
  const mesBons = useSuivi(suivreMesBons(db, qui.uid));
  const ouvertes = useSuivi(suivreMesSortiesPreparees(db, technicien));
  const duJour = useSuivi(suivreMesSortiesDuJour(db, technicien, aujourdhui), aujourdhui);
  const action = useAction();
  const erreur = articles.erreur || demandes.erreur || mesBons.erreur || ouvertes.erreur || duJour.erreur;
  const bons = parBon(demandes.docs).sort((a, b) => (enMs(b.creeLe) ?? Infinity) - (enMs(a.creeLe) ?? Infinity));
  const mail = useMail(mesBons.docs, bons);

  // Fiches à confirmer (d'aujourd'hui, ou oubliées les jours d'avant), à venir, et déjà reçues aujourd'hui
  const miennes = ouvertes.docs.slice().sort((a, b) => a.jour.localeCompare(b.jour));
  const recues = duJour.docs.filter((s) => ["remise", "rendue"].includes(s.statut));

  // Un message s'efface seul : l'écran reste ouvert d'un jour à l'autre, il ne doit pas rester au-dessus de
  // la fiche suivante. Une erreur reste plus longtemps, et jusqu'à la correction pendant la saisie d'un bon.
  useEffect(() => {
    if (!action.message || (action.message.erreur && formulaire)) return undefined;
    const minuterie = setTimeout(action.effacer, action.message.erreur ? 30000 : 8000);
    return () => clearTimeout(minuterie);
  }, [action.message, formulaire]);

  if (erreur) return <Panne erreur={erreur} />;
  if (formulaire) {
    return (
      <div className="mat"><Style />
        <Commander qui={qui} technicien={technicien} articles={articles.docs} aujourdhui={aujourdhui} action={action}
          onFini={() => setFormulaire(false)} />
      </div>
    );
  }
  return (
    <div className="mat"><Style />
      <div className="mat-haut"><Message message={action.message} /></div>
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
      <Panneau titre="Mes bons" corps={false} droite={<Bouton disabled={!articles.pret} onClick={() => { action.effacer(); setFormulaire(true); }}>+ Commander</Bouton>}>
        {!demandes.pret ? <Chargement /> : !bons.length && <div className="mat-vide">Aucun bon pour le moment.</div>}
        {bons.filter((b, i) => i < 20 || b.demandes.some((d) => DEMANDE_OUVERTE.includes(d.statut))).map((b) => <MonBon key={b.id} b={b} qui={qui} mail={mail(b.id)} />)}
      </Panneau>
    </div>
  );
}

// Le mail au bureau part tout seul dès que le bon signé apparaît dans la liste. Coupé en route (réseau,
// téléphone verrouillé), il repart au retour du réseau ou de l'application, et de plus en plus rarement tant
// que ça échoue. Un bon annulé, ou que le bureau a déjà traité, n'a plus besoin de mail.
function useMail(mesBons, bons) {
  const [etats, setEtats] = useState({});         // numéro du bon → "envoi" ou "echec"
  const [reveil, setReveil] = useState(0);
  const essais = useRef(new Map());               // numéro du bon → { nb, le, enCours }
  const minuteries = useRef(new Set());
  useEffect(() => {
    const voir = () => { if (document.visibilityState !== "hidden") setReveil((n) => n + 1); };
    window.addEventListener("online", voir);
    document.addEventListener("visibilitychange", voir);
    return () => { window.removeEventListener("online", voir); document.removeEventListener("visibilitychange", voir); minuteries.current.forEach(clearTimeout); };
  }, []);
  const envoyer = async (id) => {
    const essai = essais.current.get(id) || { nb: 0 };
    if (essai.enCours) return;
    essais.current.set(id, { nb: essai.nb + 1, le: Date.now(), enCours: true });
    setEtats((e) => ({ ...e, [id]: "envoi" }));
    let fini = "";
    try { await envoyerMail(id); } catch (e) {
      console.warn("Matériel :", e);
      fini = "echec";
      minuteries.current.add(setTimeout(() => setReveil((n) => n + 1), 60000 * 2 ** essai.nb));
    }
    essais.current.get(id).enCours = false;
    setEtats((e) => ({ ...e, [id]: fini }));
  };
  const attendu = (id) => bons.some((b) => b.id === id && b.demandes.some((d) => d.statut === "envoyee"));
  useEffect(() => {
    if (!reglagesMail.script) return;
    mesBons.filter((b) => !b.mail && attendu(b.id) && enMs(b.creeLe) > Date.now() - 7 * JOUR && !(Date.now() - essais.current.get(b.id)?.le < 20000))
      .forEach((b) => { envoyer(b.id); });
  }, [mesBons, bons.length, reveil]);
  return (id) => (etats[id] && attendu(id) ? { etat: etats[id], renvoyer: () => envoyer(id) } : null);
}

const Ligne = ({ nom, droite }) => (
  <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 12, padding: "9px 0", borderBottom: "0.5px solid #f0ede8", fontSize: 14 }}>
    <span>{nom}</span><b style={{ whiteSpace: "nowrap" }}>{droite}</b>
  </div>
);

// Où en est un article : « prêt au dépôt », « à acheter », « Manuel : motif du refus »
function detailDemande(d, intact) {
  const q = fmtQte(d.quantite, d.unite);
  if (d.statut === "refusee") return `${q} : refusé. ${d.refuseeNom || DIRECTION} : ${d.motif}`;
  if (d.statut !== "remise") return intact || d.statut === "annulee" ? q : `${q} : ${etatDemande(d).label.toLowerCase()}`;
  const { q: recu, unite, manque } = recuDe(d);
  return manque > 0 ? `${fmtNombre(recu)} sur ${q}, reçu le ${fmtMoment(d.remiseLe)}. Refais un bon s'il t'en faut encore.` : `${fmtQte(recu, unite)}, reçu le ${fmtMoment(d.remiseLe)}`;
}
function MonBon({ b, qui, mail }) {
  const action = useAction();
  const [sur, setSur] = useState(false);
  const intact = bonIntact(b.demandes);
  return (
    <div style={{ padding: "12px 14px", borderBottom: "0.5px solid #f0ede8" }}>
      <div style={{ display: "flex", justifyContent: "space-between", gap: 10, marginBottom: 4 }}><b style={{ fontSize: 14 }}>{b.id}</b><Badge {...etatBon(b.demandes)} /></div>
      {b.demandes.map((d) => <div key={d.id} style={{ fontSize: 13, padding: "2px 0" }}>{d.nom}, {detailDemande(d, intact)}</div>)}
      <span className="mat-note">Signé le {fmtMoment(b.creeLe)}, pour {libelleJourLong(b.jour)}{b.chantier ? `. ${b.chantier}` : ""}</span>
      {mail?.etat === "envoi" && <span className="mat-note">Envoi du mail au bureau…</span>}
      {mail?.etat === "echec" && <span className="mat-note">Le mail au bureau n'est pas parti, mais {BUREAU} voit ton bon dans l'application. <Lien onClick={mail.renvoyer}>Renvoyer le mail</Lien></span>}
      <div style={{ display: "flex", gap: 16 }}>
        <Lien disabled={action.occupe} onClick={() => action.faire(() => telechargerBon(b.id))}>Voir le PDF</Lien>
        {intact && (sur
          ? <Lien disabled={action.occupe} onClick={() => action.faire(() => annulerBon(db, qui, b.demandes))}>Oui, annuler ce bon</Lien>
          : <Lien onClick={() => setSur(true)}>Annuler</Lien>)}
      </div>
      <Message message={action.message} />
    </div>
  );
}

// Fiche préparée par le bureau : le technicien signe ce qu'il a en main
function Recevoir({ sortie, qui, onFini, onRefus }) {
  const action = useAction();
  const [detail, setDetail] = useState(false);
  const [quantites, setQuantites] = useState({});
  const [manque, setManque] = useState("");
  const [signature, setSignature] = useState("");
  const [commence, setCommence] = useState(false);
  // Confirmation coupée en route, l'application a été rechargée : ce qu'il avait tapé est perdu. On lui
  // redemande chaque quantité au lieu de supposer qu'il a tout reçu.
  const reprise = estEntamee(sortie) && !commence;
  const saisie = detail || reprise;
  const aFaire = sortie.lignes.filter((l) => !remisDe(sortie, l));
  const cle = (l) => `${l.id} ${l.article}`;   // le bureau peut remplacer un article par un autre sur la même ligne
  const valeur = (l) => quantites[cle(l)] ?? (reprise ? "" : fmtNombre(l.quantite));
  const tout = () => Object.fromEntries(aFaire.map((l) => [l.id, l.quantite]));
  const confirmer = async (recus, texte) => {
    const recu = estEntamee(sortie) || Object.values(recus).some((q) => q > 0);
    if (recu && !signature) return action.alerter("Signe dans le cadre avant de valider.");
    if (!reprise) setCommence(true);   // reprise : la saisie reste ouverte jusqu'au bout
    const envoi = () => confirmerSortie(db, qui, sortie, recus, texte, signature).catch((e) => {
      if (e instanceof Refus) onRefus(e.message);   // la fiche a changé : ce panneau va disparaître, pas le message
      throw e;
    });
    if (await action.faire(envoi)) onFini();
    return true;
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
  const bons = [...new Set(sortie.lignes.map((l) => l.bon).filter(Boolean))].join(", ");
  return (
    <Panneau titre="Matériel à recevoir">
      <p style={{ margin: "0 0 8px", color: "#666" }}>{[libelleJourLong(sortie.jour), sortie.creeNom && `remis par ${sortie.creeNom}`, bons].filter(Boolean).join(", ")}</p>
      {sortie.lignes.map((l) => (
        <Ligne key={l.id} nom={l.nom} droite={saisie && !remisDe(sortie, l)
          ? <span style={{ display: "flex", alignItems: "center", gap: 6 }}>
              <input className="court" inputMode="decimal" aria-label={`Reçu : ${l.nom}`} value={valeur(l)}
                onChange={(e) => setQuantites({ ...quantites, [cle(l)]: e.target.value })} /> sur {fmtQte(l.quantite, l.unite)}
            </span>
          : `${fmtQte(remisDe(sortie, l) || l.quantite, l.unite)}${remisDe(sortie, l) ? ", noté" : ""}`} />
      ))}
      {saisie && (
        <>
          <p style={{ margin: "10px 0", color: reprise ? "#6b4a31" : "#666" }}>{!reprise ? "Corrige les quantités. Mets 0 pour ce que tu n'as pas eu."
            : aFaire.length ? "Ta signature s'est arrêtée en route. Écris ce que tu as reçu pour le reste, 0 si tu ne l'as pas eu, puis signe de nouveau."
            : "Ta signature s'est arrêtée en route : signe de nouveau."}</p>
          <Champ label="Ce qui manque (facultatif)"><textarea value={manque} maxLength={TEXTE_MAX} onChange={(e) => setManque(e.target.value)} /></Champ>
        </>
      )}
      <div style={{ marginTop: 14 }}><Signature onChange={setSignature} disabled={action.occupe} /></div>
      <Message message={action.message} />
      {saisie ? (
        <>
          <Bouton genre="large" disabled={action.occupe} onClick={partiel}>{action.occupe ? "Enregistrement…" : "Je signe ce que j'ai reçu"}</Bouton>
          {!reprise && <><div style={{ height: 8 }} /><Bouton genre="clair large" disabled={action.occupe} onClick={() => setDetail(false)}>Retour</Bouton></>}
        </>
      ) : (
        <>
          <Bouton genre="large" disabled={action.occupe} onClick={() => confirmer(tout(), "")}>{action.occupe ? "Enregistrement…" : "J'ai tout reçu, je signe"}</Bouton>
          <div style={{ height: 8 }} />
          <Bouton genre="clair large" disabled={action.occupe} onClick={() => setDetail(true)}>Il manque quelque chose</Bouton>
        </>
      )}
    </Panneau>
  );
}

// Nouveau bon : les articles, le jour et le chantier, puis la signature sur un deuxième écran
function Commander({ qui, technicien, articles, aujourdhui, action, onFini }) {
  const [lignes, setLignes] = useState([]);   // { cle, article (id ou "" si écrit à la main), libre, quantite }
  const [jour, setJour] = useState(ajouterJours(aujourdhui, 1));
  const [chantier, setChantier] = useState("");
  const [remarque, setRemarque] = useState("");
  const [bon, setBon] = useState(null);       // contenu relu et prêt à signer
  const [signature, setSignature] = useState("");
  const [bons, setBons] = useState([]);
  const essai = useRef({});
  const suivant = useRef(0);
  // Chantiers des prochaines semaines : facultatif, le bon part aussi sans eux
  useEffect(() => {
    getDocs(query(collection(db, "bons"), where("datePrevue", ">=", ajouterJours(aujourdhui, -15))))
      .then((s) => setBons(s.docs.map((d) => ({ id: d.id, ...d.data() })))).catch(() => {});
  }, []);
  const chantiers = [...new Set(chantiersDe(bons, technicien, jour).map(libelleChantier))].filter(Boolean);
  const changer = (cle, champs) => setLignes(lignes.map((l) => (l.cle === cle ? { ...l, ...champs } : l)));
  const articleDe = (l) => articles.find((a) => a.id === l.article);
  const uniteDe = (l) => articleDe(l)?.unite || "unité";
  const pas = (l, sens) => {
    const q = lireQuantite(l.quantite, uniteDe(l), { zero: true }) ?? 0;
    if (sens < 0 && q > 0 && q <= 1) return;   // 0,5 litre : « moins » n'en fait pas 1
    changer(l.cle, { quantite: fmtNombre(Math.max(1, q + sens)) });
  };
  const ajouter = (id) => {
    if (!id) return;
    action.effacer();
    const deja = lignes.find((l) => l.article === id);
    if (deja) { pas(deja, 1); return; }
    suivant.current += 1;
    setLignes([...lignes, { cle: suivant.current, article: id === "libre" ? "" : id, libre: "", quantite: "1" }]);
  };
  const continuer = () => {
    const pretes = [];
    for (const l of lignes) {
      const a = articleDe(l);
      const nom = a ? a.nom : l.libre.trim();
      if (!nom) return action.alerter("Écris le nom de l'article.");
      const quantite = lireQuantite(l.quantite, uniteDe(l));
      if (quantite === null) return action.alerter(`${nom} : quantité à corriger.`);
      pretes.push({ article: a ? a.id : "", nom, unite: uniteDe(l), quantite });
    }
    if (!pretes.length) return action.alerter("Choisis au moins un article.");
    if (!jour || jour < aujourdhui) return action.alerter("Choisis un jour à partir d'aujourd'hui.");
    action.effacer();
    setSignature("");
    setBon({ technicien, lignes: pretes, jour, chantier: chantiers.includes(chantier) ? chantier : "", remarque: remarque.trim() });
    return true;
  };
  const envoyer = async () => {
    if (!signature) return action.alerter("Signe dans le cadre avant d'envoyer.");
    let numero = "";
    const ok = await action.faire(async () => {
      numero = await envoyerBon(db, qui, { ...bon, signature }, { annee: aujourdhui.slice(0, 4), essai: essai.current });
    });
    if (ok) { action.dire(`${numero} est signé et envoyé au bureau.`); onFini(); }
    return ok;
  };
  if (bon) {
    return (
      <Panneau titre="Signer le bon">
        <div style={{ background: "#f7f5f2", borderRadius: 10, padding: 12, marginBottom: 14, fontSize: 14, lineHeight: 1.6 }}>
          <b>Pour {libelleJourLong(bon.jour)}</b>
          {bon.lignes.map((l, i) => <div key={i}>{l.nom} : {fmtQte(l.quantite, l.unite)}</div>)}
          {[bon.chantier, bon.remarque].filter(Boolean).map((t) => <div key={t} style={{ color: "#666" }}>{t}</div>)}
        </div>
        <Signature onChange={setSignature} disabled={action.occupe} />
        <Message message={action.message} />
        <Bouton genre="large" disabled={action.occupe} onClick={envoyer}>{action.occupe ? "Envoi…" : "Signer et envoyer"}</Bouton>
        <div style={{ height: 8 }} />
        <Bouton genre="clair large" disabled={action.occupe} onClick={() => { action.effacer(); setBon(null); }}>Modifier</Bouton>
        <p className="mat-note" style={{ marginTop: 10 }}>Le bon part au bureau avec ton nom, la date et l'heure.</p>
      </Panneau>
    );
  }
  return (
    <Panneau titre="Nouveau bon de commande" droite={<Bouton genre="clair" onClick={() => { action.effacer(); onFini(); }}>Retour</Bouton>}>
      {lignes.map((l) => (
        <div key={l.cle} style={{ border: "0.5px solid #e0ddd8", borderRadius: 10, padding: 12, marginBottom: 10 }}>
          <div style={{ display: "flex", justifyContent: "space-between", gap: 10, marginBottom: 8 }}>
            {articleDe(l) ? <b style={{ fontSize: 14 }}>{articleDe(l).nom}</b>
              : <input value={l.libre} maxLength={NOM_MAX} aria-label="Nom de l'article" placeholder="Nom de l'article" onChange={(e) => changer(l.cle, { libre: e.target.value })} />}
            <Lien onClick={() => setLignes(lignes.filter((x) => x.cle !== l.cle))}>Retirer</Lien>
          </div>
          <div className="mat-pas">
            <button type="button" aria-label="Moins" onClick={() => pas(l, -1)}>−</button>
            <input inputMode="decimal" aria-label="Quantité" value={l.quantite} onChange={(e) => changer(l.cle, { quantite: e.target.value })} />
            <button type="button" aria-label="Plus" onClick={() => pas(l, 1)}>+</button>
            {uniteDe(l) !== "unité" && <span style={{ fontSize: 14 }}>{uniteDe(l)}</span>}
          </div>
        </div>
      ))}
      {lignes.length < BON_LIGNES_MAX
        ? <Champ label={lignes.length ? "+ Ajouter un article" : "Article"}><ChoixArticle articles={articles} value="" libre="Autre article (à écrire)" onChange={ajouter} label="Ajouter un article" /></Champ>
        : <p className="mat-note" style={{ marginBottom: 14 }}>{BON_LIGNES_MAX} articles au plus par bon. Pour la suite, fais un deuxième bon.</p>}
      <Champ label="Pour quel jour ?"><input type="date" min={aujourdhui} value={jour} onChange={(e) => setJour(e.target.value)} /></Champ>
      {chantiers.length > 0 && (
        <Champ label="Pour quel chantier ? (facultatif)">
          <select value={chantiers.includes(chantier) ? chantier : ""} onChange={(e) => setChantier(e.target.value)}><option value="">Aucun en particulier</option>{chantiers.map((c) => <option key={c}>{c}</option>)}</select>
        </Champ>
      )}
      <Champ label="Remarque (facultatif)"><textarea value={remarque} maxLength={TEXTE_MAX} onChange={(e) => setRemarque(e.target.value)} /></Champ>
      <Message message={action.message} />
      <Bouton genre="large" onClick={continuer}>Continuer</Bouton>
    </Panneau>
  );
}
