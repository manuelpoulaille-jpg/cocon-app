import React, { useRef, useState } from "react";
import { db } from "../../firebase";
import { enMs, jourMq } from "../../pointage/tempsMq";
import { Refus, creerArticle, enregistrerSortie, lireStock, mettreAuxAchats, refuserDemande } from "../../materiel/donnees";
import {
  CONSOMMABLE, DIRECTION, LIGNES_MAX, TEXTE_MAX, accord, disponible, estEntamee, etatBon, etatDemande, fmtJour, fmtMoment, fmtNombre, fmtQte, idLigne,
  lireQuantite, norm, parBon, quantitesPreparees, recuDe,
} from "../../materiel/logique";
import { Badge, Bouton, Champ, ChampsArticle, ChoixArticle, Fenetre, Lien, Message, Panneau, Table, useAction } from "./ui";
import { envoyerMail, reglagesMail, telechargerBon } from "./bonEnvoi";

// L'article du stock demandé. Écrit à la main, il est reconnu à son nom : le stock a pu être rempli depuis.
const articleDe = (articles, d) => articles.find((x) => x.actif !== false && (d.article ? x.id === d.article : norm(x.nom) === norm(d.nom)));

// Bons de commande internes signés par les techniciens. L'app compare chaque article au stock et propose
// de le préparer ou de le mettre dans les achats.
export default function Bons({ ctx }) {
  const { demandes, articles, preparees, sorties, achats, admin, action, qui, aujourdhui, sansMail } = ctx;
  const [fenetre, setFenetre] = useState(null);   // { type: "sortie" | "achat" | "refus", d }
  const [tous, setTous] = useState(false);
  const parDate = (a, b) => a.jour.localeCompare(b.jour) || (enMs(a.creeLe) || 0) - (enMs(b.creeLe) || 0);
  const bons = parBon(demandes).sort(parDate);
  const fini = (b) => Math.max(...b.demandes.map((d) => enMs(d.majLe) || 0));
  const un = (b, ...statuts) => b.demandes.some((d) => statuts.includes(d.statut));
  const aTraiter = bons.filter((b) => un(b, "envoyee"));
  const enCours = bons.filter((b) => !un(b, "envoyee") && un(b, "achat", "prete"));
  const finis = bons.filter((b) => !un(b, "envoyee", "achat", "prete")).sort((a, b) => fini(b) - fini(a));
  const ouvrir = (type, d) => { action.effacer(); setFenetre({ type, d }); };
  const pdf = (b) => action.faire(() => telechargerBon(b.id));
  const liens = (b) => (
    <>
      <Lien disabled={action.occupe} onClick={() => pdf(b)}>Voir le PDF</Lien>
      {reglagesMail.script && un(b, "envoyee") && sansMail.some((x) => x.id === b.id)
        && <Lien disabled={action.occupe} onClick={() => action.faire(() => envoyerMail(b.id), `${b.id} est envoyé par mail au bureau.`)}>Mail pas parti : l'envoyer</Lien>}
    </>
  );
  // Sans fenêtre quand tout est clair : article connu, assez en stock, jour pas passé
  const preparer = (d, a) => {
    const jour = d.jour < aujourdhui ? aujourdhui : d.jour;
    return action.faire(() => ajouterALaSortie(ctx, d, a, d.quantite, jour), `${a.nom} : dans la sortie de ${d.technicien}, le ${fmtJour(jour)}.`);
  };
  const ouEnEst = (d) => {
    if (d.statut === "prete") return `à remettre le ${fmtJour(sorties.find((s) => s.id === d.sortie)?.jour || d.jour)}`;
    if (d.statut === "refusee") return d.motif;
    if (d.statut === "remise") {
      const { q, unite, manque } = recuDe(d);
      return `${manque > 0 ? `${fmtNombre(q)} sur ${fmtNombre(d.quantite)}, ` : unite !== d.unite ? `${fmtQte(q, unite)}, ` : ""}${fmtMoment(d.remiseLe)}`;
    }
    const achat = achats.find((x) => x.id === d.achat);
    return achat?.statut === "accepte" ? "accepté, en attente de livraison" : "";
  };
  const suivi = (d) => <><Badge {...etatDemande(d)} /> <span className="mat-note" style={{ display: "inline" }}>{ouEnEst(d)}</span></>;
  return (
    <>
      {!aTraiter.length && <Panneau>Aucun bon à traiter.</Panneau>}
      {aTraiter.map((b) => (
        <Panneau key={b.id} corps={false} titre={<>{b.id} <Badge ton="marron">À traiter</Badge></>} droite={liens(b)}>
          <div style={{ padding: "10px 14px 0", color: "#666" }}>
            {b.technicien}, signé le {fmtMoment(b.creeLe)}, pour le {fmtJour(b.jour)}{b.chantier && `. ${b.chantier}`}
            {b.remarque && <div style={{ color: "#1a1a1a", margin: "4px 0" }}>{b.remarque}</div>}
          </div>
          <Table colonnes={["Article", "Demandé", "En stock", ""]}>
            {b.demandes.map((d) => {
              const a = articleDe(articles, d);
              const dispo = a ? disponible(a, preparees) : 0;
              const reserve = a ? preparees.get(a.id) || 0 : 0;
              // Écrit à la main sans unité, compté en litres ou en boîtes au stock : la quantité est à choisir
              const memeUnite = a && a.unite === d.unite;
              const assez = a && (memeUnite ? dispo >= d.quantite : dispo > 0);
              if (d.statut !== "envoyee") return <tr key={d.id}><td>{d.nom}</td><td>{fmtQte(d.quantite, d.unite)}</td><td colSpan={2}>{suivi(d)}</td></tr>;
              return (
                <tr key={d.id}>
                  <td>{d.nom}{!a && <span className="mat-note">{d.article ? "Cet article n'est plus utilisé" : "Écrit par le technicien, pas dans la liste du stock"}</span>}
                    {a && norm(a.nom) !== norm(d.nom) && <span className="mat-note">{a.nom}</span>}{d.achat && <span className="mat-note">Acheté et arrivé</span>}</td>
                  <td>{fmtQte(d.quantite, d.unite)}</td>
                  <td><Badge ton={assez ? "vert" : "rouge"}>{a ? fmtQte(a.enStock, a.unite) : "0"}</Badge>
                    {reserve > 0 && <span className="mat-note">dont {fmtNombre(reserve)} déjà {accord("préparé", reserve)}</span>}</td>
                  <td>
                    {assez ? <Bouton disabled={action.occupe} onClick={() => (memeUnite ? preparer(d, a) : ouvrir("sortie", d))}>Préparer</Bouton> : <Bouton onClick={() => ouvrir("achat", d)}>Mettre dans « À acheter »</Bouton>}
                    <div>{assez ? <Lien onClick={() => ouvrir("sortie", d)}>changer la quantité ou le jour</Lien> : <Lien onClick={() => ouvrir("sortie", d)}>ou préparer quand même</Lien>}
                      {assez && <> <Lien onClick={() => ouvrir("achat", d)}>ou acheter</Lien></>}
                      {admin && <> <Lien onClick={() => ouvrir("refus", d)}>refuser</Lien></>}</div>
                  </td>
                </tr>
              );
            })}
          </Table>
        </Panneau>
      ))}
      {[["En cours", enCours], ["Terminés", tous ? finis : finis.slice(0, 15)]].filter(([, l]) => l.length).map(([titre, l]) => (
        <Panneau key={titre} titre={titre} corps={false}>
          {l.map((b) => (
            <div key={b.id} style={{ padding: "11px 14px", borderBottom: "0.5px solid #f0ede8" }}>
              <div style={{ display: "flex", gap: 10, alignItems: "center", flexWrap: "wrap" }}><b>{b.id}</b><span>{b.technicien}, pour le {fmtJour(b.jour)}</span><Badge {...etatBon(b.demandes)} />{liens(b)}</div>
              {b.demandes.map((d) => <div key={d.id} style={{ padding: "3px 0" }}>{d.nom}, {fmtQte(d.quantite, d.unite)} {suivi(d)}</div>)}
            </div>
          ))}
        </Panneau>
      ))}
      {!tous && finis.length > 15 && <div className="mat-vide"><Lien onClick={() => setTous(true)}>Voir les {finis.length - 15} autres bons terminés</Lien></div>}
      {fenetre && fenetre.type !== "refus" && <Traiter key={fenetre.d.id + fenetre.type} {...fenetre} ctx={ctx} onFermer={() => setFenetre(null)} />}
      {fenetre?.type === "refus" && (
        <Refuser titre={`Refuser : ${fenetre.d.nom}`} lecteur={fenetre.d.technicien} onFermer={() => setFenetre(null)} refuser={(motif) => refuserDemande(db, qui, fenetre.d, motif)} />
      )}
    </>
  );
}

// Dans la fiche de sortie du technicien pour ce jour-là, ou une nouvelle
async function ajouterALaSortie({ qui }, d, a, quantite, jour) {
  const { articles, sorties } = await lireStock(db);
  // Fiche entamée : sa signature s'est arrêtée en route, et l'article noté « pas reçu » est à préparer ailleurs
  const deja = sorties.find((s) => s.statut === "preparee" && !estEntamee(s) && s.lignes.some((l) => l.demande === d.id));
  if (deja) throw new Refus(`${d.nom} est déjà dans la sortie de ${deja.technicien} du ${fmtJour(deja.jour)} : rien n'a été ajouté.`);
  const dispo = disponible(articles.find((x) => x.id === a.id) || a, quantitesPreparees(sorties));
  if (quantite > dispo) throw new Refus(`${a.nom}, stock libre : ${fmtQte(Math.max(0, dispo), a.unite)}. Baisse la quantité, ou mets l'article dans « À acheter ».`);
  const f = sorties.find((s) => s.statut === "preparee" && s.technicien === d.technicien && s.jour === jour && !estEntamee(s) && s.lignes.length < LIGNES_MAX);
  const lignes = f ? f.lignes : [];
  await enregistrerSortie(db, qui, f || null, {
    technicien: d.technicien, jour,
    lignes: [...lignes, { id: idLigne(lignes), article: a.id, nom: a.nom, unite: a.unite, categorie: a.categorie, quantite, demande: d.id, bon: d.bon }],
  });
}

// lecteur : la personne qui lira le motif
export function Refuser({ titre, lecteur, refuser, onFermer }) {
  const [motif, setMotif] = useState("");
  const local = useAction();
  return (
    <Fenetre titre={titre} onFermer={onFermer}>
      <Champ label={`Pourquoi (lu par ${lecteur})`}><textarea value={motif} maxLength={TEXTE_MAX} onChange={(e) => setMotif(e.target.value)} /></Champ>
      <Message message={local.message} />
      <Bouton disabled={local.occupe || motif.trim().length < 3} onClick={async () => { if (await local.faire(() => refuser(motif))) onFermer(); }}>Refuser</Bouton>
    </Fenetre>
  );
}

// Préparer autrement que d'un clic, ou mettre dans les achats. Un article écrit à la main par le
// technicien est d'abord rattaché à un article du stock, ou créé.
function Traiter({ type, d, ctx, onFermer }) {
  const { qui, admin, articles, preparees, aujourdhui, action } = ctx;
  const [article, setArticle] = useState(() => articleDe(articles, d)?.id || "");
  const [neuf, setNeuf] = useState({ nom: d.nom, categorie: CONSOMMABLE, unite: d.unite });
  const [saisie, setQuantite] = useState(null);   // null : la quantité demandée, si l'unité est la même
  const [jour, setJour] = useState(d.jour < aujourdhui ? aujourdhui : d.jour);
  const [essai, essaiArticle] = [useRef({}), useRef({})];
  const local = useAction();
  const a = articles.find((x) => x.id === article);
  const { unite } = a || neuf;
  const quantite = saisie ?? (unite === d.unite ? fmtNombre(d.quantite) : "");
  const sortie = type === "sortie";
  const enregistrer = async () => {
    const q = lireQuantite(quantite, unite);
    if (!a && article !== "libre") return local.alerter("Choisis l'article du stock.");
    if (q === null) return local.alerter(quantite ? "Quantité à corriger." : `Écris la quantité${unite !== "unité" ? ` (${unite})` : ""}.`);
    if (!a && !neuf.nom.trim()) return local.alerter("Écris le nom de l'article.");
    if (sortie && jour < jourMq(Date.now())) return local.alerter("Choisis un jour à partir d'aujourd'hui.");
    const ok = await local.faire(async () => {
      let art = a;
      if (!art) {
        const meme = articles.find((x) => norm(x.nom) === norm(neuf.nom));
        if (meme) {
          throw new Refus(meme.actif === false ? `« ${meme.nom} » n'est plus utilisé. Remets-le en service dans Stock, « Modifier », ou change le nom.`
            : `« ${meme.nom} » existe déjà : choisis-le dans la liste.`);
        }
        const id = await creerArticle(db, qui, neuf, { essai: essaiArticle.current });
        art = { ...neuf, id, nom: neuf.nom.trim() };
        setArticle(id);   // si la suite échoue, l'article n'est pas créé une deuxième fois
      }
      if (sortie) await ajouterALaSortie(ctx, d, art, q, jour);
      else await mettreAuxAchats(db, qui, { article: art, quantite: q, demande: d }, { admin, essai: essai.current });
    });
    if (ok) {
      onFermer();
      action.dire(sortie ? `Dans la sortie de ${d.technicien}, le ${fmtJour(jour)}.` : admin ? "Ajouté aux achats acceptés." : `Ajouté aux achats : ${DIRECTION} décide.`);
    }
    return ok;
  };
  const q0 = lireQuantite(quantite, unite);
  return (
    <Fenetre titre={sortie ? `Préparer pour ${d.technicien}` : "Mettre dans « À acheter »"} onFermer={onFermer}>
      <p style={{ margin: "0 0 12px" }}>{d.bon} : {d.nom}, {fmtQte(d.quantite, d.unite)}, pour le {fmtJour(d.jour)}</p>
      <Champ label="Article du stock"><ChoixArticle articles={articles} value={article} onChange={setArticle} preparees={preparees} libre={sortie ? null : "Nouvel article"} /></Champ>
      {article === "libre" && <ChampsArticle v={neuf} onChange={setNeuf} />}
      <Champ label={`Quantité${unite !== "unité" ? ` (${unite})` : ""}`}><input inputMode="decimal" value={quantite} onChange={(e) => setQuantite(e.target.value)} /></Champ>
      {sortie && unite === d.unite && q0 !== null && q0 < d.quantite && <p className="mat-note" style={{ margin: "-6px 0 12px" }}>C'est moins que demandé. {d.technicien} devra refaire un bon pour le reste.</p>}
      {sortie && <Champ label="Jour de la sortie"><input type="date" min={aujourdhui} value={jour} onChange={(e) => setJour(e.target.value || jourMq(Date.now()))} /></Champ>}
      <Message message={local.message} />
      <Bouton disabled={local.occupe} onClick={enregistrer}>{sortie ? "Préparer" : "Mettre dans « À acheter »"}</Bouton>
    </Fenetre>
  );
}
