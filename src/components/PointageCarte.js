import React, { useCallback, useEffect, useMemo, useState } from "react";
import { collection, getDocs } from "firebase/firestore";
import { db } from "../firebase";
import {
  MINUTE, JOUR, jourMq, heureMq, heureChamp, instantMq, ajouterJours, ajouterMois, lundiDe, jourSemaine,
  libelleJour, libelleJourLong, libelleMois, fmtDuree, ecartHorlogeMin,
} from "../pointage/tempsMq";
import {
  LIEUX, MOTIFS_DEROGATION, TEXTE_MAX, longueur, validerLieu, libelleLieu, depuisFile, fusionner, analyser,
  prochaineAction, oublisRecents, totalMinutes, alerteSemaine, ventilerSemaine, ferie,
} from "../pointage/calcul";
import {
  abonner, ajouterFile, envoyer, garderJournal, lireCache, lireFile, lireJournal, lireRefus, nouvelId, retirerRefus,
  verifierFile,
} from "../pointage/file";

// Carte « Mon pointage » (PR 1 « Ma journée ») : visible seulement si la fiche users porte un
// champ salarie. Ni géolocalisation ni photo. À la 1re prise de poste du jour, le lieu est
// obligatoire (dépôt Dillon, dépôt Eucharis ou dérogation avec motif). Rien n'est jamais bloqué.

const C = { vert: "#35B499", vertFonce: "#0e6b50", orange: "#E8845C", texte: "#1a1a1a", gris: "#777", bord: "#e0ddd8" };
const ORANGE = { background: "#f5e8d8", border: "0.5px solid #e8c9b8", color: "#6b4a31" };
const ROUGE = { background: "#fdecea", border: "0.5px solid #f5b7b1", color: "#c0392b" };
const encart = (ton) => ({ ...ton, borderRadius: 8, padding: "8px 10px", fontSize: 12, margin: "6px 0", lineHeight: 1.45 });
const gros = (fond) => ({ width: "100%", minHeight: 52, border: "none", borderRadius: 10, background: fond, color: "white",
  fontSize: 16, fontWeight: 700, cursor: "pointer", margin: "8px 0 4px" });
const second = { flex: 1, minHeight: 46, borderRadius: 10, border: `1px solid ${C.bord}`, background: "white", color: C.texte,
  fontSize: 14, cursor: "pointer" };
const lien = { background: "none", border: "none", padding: "6px 0", color: C.vert, fontSize: 13, fontWeight: 600,
  cursor: "pointer", textDecoration: "underline" };
const petitLien = { ...lien, fontSize: 12, padding: "2px 0", color: "inherit" };
const champ = { width: "100%", padding: "10px 12px", fontSize: 16, border: `1px solid ${C.bord}`, borderRadius: 8,
  boxSizing: "border-box", background: "white", color: C.texte, fontFamily: "inherit" };
const etiquette = { fontSize: 13, fontWeight: 600, color: C.texte, margin: "10px 0 6px" };
const pastille = { display: "inline-block", fontSize: 11, padding: "2px 8px", borderRadius: 20, margin: "2px 4px 2px 0", ...ORANGE };

const LIEU_VIDE = { lieu: "", motifDerogation: "", motifDerogationTexte: "" };
const LIBELLE_TYPE = { entree: "début", sortie: "fin" };
const BOUTON = { debut: "Je commence", reprise: "Je reprends", sortie: "J'arrête (pause ou fin de journée)" };
const normNom = (s) => (s || "").normalize("NFD").replace(/[̀-ͯ]/g, "").trim().toLowerCase();
const SALARIE_OK = /^[A-Za-z0-9_-]{1,40}$/;

// Si la carte plante, elle s'efface sans emporter l'écran des bons
class Garde extends React.Component {
  state = { plante: false };
  static getDerivedStateFromError() { return { plante: true }; }
  componentDidCatch(e) { console.warn("Carte de pointage :", e); }
  render() {
    if (!this.state.plante) return this.props.children;
    return <div style={encart(ORANGE)}>Le pointage est momentanément indisponible : recharge l'app. Si ça continue, note tes heures sur la feuille papier.</div>;
  }
}

export default function PointageCarte(props) {
  const sid = props.profil?.salarie;
  if (!sid) return null;   // décision du 09/12 : sans champ salarie, rien de nouveau à l'écran
  if (typeof sid !== "string" || !SALARIE_OK.test(sid) || !props.user?.uid) {
    return <div style={encart(ORANGE)}>Ta fiche salarié est incomplète : préviens la direction.</div>;
  }
  return <Garde><Carte {...props} sid={sid} /></Garde>;
}

function Option({ actif, onClick, titre, detail }) {
  return (
    <button type="button" onClick={onClick} style={{
      display: "block", width: "100%", textAlign: "left", minHeight: 44, padding: "8px 12px", margin: "0 0 6px",
      borderRadius: 10, cursor: "pointer", border: `${actif ? 2 : 1}px solid ${actif ? C.vert : C.bord}`,
      background: actif ? "#e1f5ee" : "white", color: C.texte, fontSize: 14, fontWeight: actif ? 700 : 500,
    }}>
      {actif ? "● " : "○ "}{titre}
      {detail && <span style={{ display: "block", fontSize: 11, fontWeight: 400, color: C.gris, marginTop: 2 }}>{detail}</span>}
    </button>
  );
}

// Choix du lieu de la 1re prise de poste du jour, motif obligatoire en cas de dérogation
function ChoixLieu({ valeur, onChange }) {
  const maj = (k, v) => onChange({ ...valeur, [k]: v });
  const texte = valeur.motifDerogationTexte || "";
  return (
    <div>
      <p style={etiquette}>Où commences-tu ?</p>
      {LIEUX.map((l) => <Option key={l.code} actif={valeur.lieu === l.code} onClick={() => maj("lieu", l.code)} titre={l.label} detail={l.detail} />)}
      {valeur.lieu === "derogation" && (
        <>
          <p style={etiquette}>Motif de la dérogation</p>
          {MOTIFS_DEROGATION.map((m) => <Option key={m.code} actif={valeur.motifDerogation === m.code} onClick={() => maj("motifDerogation", m.code)} titre={m.label} />)}
          {valeur.motifDerogation === "autre" && (
            <>
              <textarea value={texte} onChange={(e) => maj("motifDerogationTexte", e.target.value)} rows={2} maxLength={TEXTE_MAX * 2}
                placeholder="Précise en quelques mots (3 à 200 caractères)" style={{ ...champ, resize: "vertical" }} />
              <p style={{ fontSize: 11, color: C.gris, margin: "2px 0 0", textAlign: "right" }}>{longueur(texte.trim())}/{TEXTE_MAX}</p>
            </>
          )}
        </>
      )}
    </div>
  );
}

// « Déclarer l'heure » : oubli de pointage, 7 jours au plus, marqué « déclaré »
function Declaration({ valeur, onChange, premiere, erreur, maintenant, onValider, onAnnuler }) {
  const maj = (k, v) => onChange({ ...valeur, [k]: v });
  const auj = jourMq(maintenant);
  const jours = Array.from({ length: 8 }, (_, i) => ajouterJours(auj, -i));
  return (
    <div style={{ borderTop: `0.5px solid ${C.bord}`, marginTop: 8, paddingTop: 8 }}>
      <p style={{ ...etiquette, marginTop: 0 }}>Déclarer une heure oubliée</p>
      <p style={{ fontSize: 12, color: C.gris, margin: "0 0 6px" }}>7 jours au plus. Le pointage sera marqué « déclaré » et vérifié par la direction.</p>
      <div style={{ display: "flex", gap: 6 }}>
        {["entree", "sortie"].map((t) => (
          <div key={t} style={{ flex: 1 }}>
            <Option actif={valeur.type === t} onClick={() => maj("type", t)}
              titre={t === "entree" ? "Un début" : "Une fin"} detail={t === "entree" ? "Je commence / Je reprends" : "J'arrête"} />
          </div>
        ))}
      </div>
      <div style={{ display: "flex", gap: 6 }}>
        <select value={valeur.jour} onChange={(e) => maj("jour", e.target.value)} style={{ ...champ, flex: 2 }}>
          {jours.map((j, i) => <option key={j} value={j}>{i === 0 ? "Aujourd'hui" : i === 1 ? `Hier (${libelleJour(j)})` : libelleJour(j)}</option>)}
        </select>
        <input type="time" value={valeur.heure} onChange={(e) => maj("heure", e.target.value)} style={{ ...champ, flex: 1 }} />
      </div>
      <input type="text" value={valeur.motif} onChange={(e) => maj("motif", e.target.value)} maxLength={600}
        placeholder="Pourquoi n'as-tu pas pointé ? (obligatoire)" style={{ ...champ, marginTop: 6 }} />
      {premiere && <ChoixLieu valeur={valeur.choix} onChange={(c) => maj("choix", c)} />}
      {erreur && <p style={encart(ROUGE)}>{erreur}</p>}
      <div style={{ display: "flex", gap: 8, marginTop: 8 }}>
        <button type="button" style={second} onClick={onAnnuler}>Annuler</button>
        <button type="button" style={{ ...gros(C.vert), flex: 1, margin: 0, minHeight: 46, fontSize: 14 }} onClick={onValider}>Enregistrer</button>
      </div>
    </div>
  );
}

function Carte({ user, profil, sid, refreshTrigger = 0, bonsAujourdhui = 0 }) {
  const uid = user.uid;
  const mineur = profil.mineur === true;
  const heuresHebdo = Number(profil.heuresHebdo) || 0;
  const prenom = String(profil.prenom || user.displayName || "").split(" ")[0];

  const [maintenant, setMaintenant] = useState(() => Date.now());
  // Dernier état connu (cache en mémoire de file.js) : la carte est démontée à l'ouverture d'un bon
  const [serveur, setServeur] = useState(() => lireCache(sid, uid).serveur);   // null : jamais lu
  const [etat, setEtat] = useState("chargement");   // chargement | ok | erreur
  const [patience, setPatience] = useState(false);
  const [file, setFile] = useState(() => lireFile(sid));
  const [confirmes, setConfirmes] = useState(() => lireCache(sid, uid).confirmes);   // confirmés, pas encore relus
  const [refus, setRefus] = useState(() => lireRefus(sid));
  const [action, setAction] = useState(null);       // { type, premiere } : confirmation en cours
  const [choix, setChoix] = useState(LIEU_VIDE);
  const [erreur, setErreur] = useState("");
  const [info, setInfo] = useState("");
  const [declaration, setDeclaration] = useState(null);
  const [historique, setHistorique] = useState(false);
  const [ecartHorloge, setEcartHorloge] = useState(null);   // minutes, positif : le téléphone avance
  const [absent, setAbsent] = useState({ jour: null, valeur: null });   // absence dans indispos, pour ce jour-là
  const [version, setVersion] = useState(0);   // ↻ : l'historique relit aussi le serveur

  const charger = useCallback(async () => {
    const auj = jourMq(Date.now());
    try {
      const docs = await lireJournal(db, sid, ajouterJours(auj, -9), ajouterJours(auj, 1));
      garderJournal(sid, uid, docs);
      setServeur(docs);
      setConfirmes(lireCache(sid, uid).confirmes);
      setEtat("ok");
    } catch (e) {
      console.warn("Pointage : lecture du journal impossible", e);
      setEtat("erreur");
    }
  }, [sid, uid]);

  // Démarrage et ↻ : la file est vérifiée, puis le journal relu
  useEffect(() => { verifierFile(db, sid, uid); charger(); }, [sid, uid, refreshTrigger, charger]);

  useEffect(() => {
    const off = abonner((evt, s, item) => {
      if (s !== sid) return;
      setFile(lireFile(sid));
      setRefus(lireRefus(sid));
      if (evt === "confirme" && item) { setConfirmes(lireCache(sid, uid).confirmes); charger(); }
      if (evt === "refus" && item) setInfo("");
    });
    const enLigne = () => { verifierFile(db, sid, uid); charger(); };
    window.addEventListener("online", enLigne);
    return () => { off(); window.removeEventListener("online", enLigne); };
  }, [sid, uid, charger]);

  useEffect(() => {
    const t = setInterval(() => {
      setMaintenant(Date.now());
      if (lireFile(sid).length) verifierFile(db, sid, uid);
    }, 30000);
    return () => clearInterval(t);
  }, [sid, uid]);

  // Pas de réponse du serveur : on laisse pointer quand même au bout de 6 s
  useEffect(() => { const t = setTimeout(() => setPatience(true), 6000); return () => clearTimeout(t); }, []);

  // Horloge du téléphone comparée à l'en-tête Date du site (même origine, aucune donnée envoyée).
  // Age n'entre pas en compte : sur Vercel, Date est l'heure de l'envoi, même depuis le cache.
  useEffect(() => {
    let fini = false;
    const t0 = Date.now();
    fetch(`/manifest.json?horloge=${t0}`, { method: "HEAD", cache: "no-store" })
      .then((r) => {
        const e = ecartHorlogeMin(t0, Date.now(), r.headers.get("Date"));
        if (!fini && e != null) setEcartHorloge(e);
      })
      .catch(() => {});
    return () => { fini = true; };
  }, []);
  // Correction à retirer de l'heure du téléphone pour retrouver l'heure du serveur (oubli, refus)
  const corrHorloge = ecartHorloge != null && Math.abs(ecartHorloge) > 2 ? ecartHorloge * MINUTE : 0;

  const docs = useMemo(() => fusionner(serveur || [], [
    ...confirmes.map((c) => ({ ...depuisFile(c), enAttente: false })),
    ...file.map(depuisFile),
  ]), [serveur, confirmes, file]);
  const analyse = useMemo(() => analyser(docs, { maintenantMs: maintenant, mineur }), [docs, maintenant, mineur]);

  const auj = jourMq(maintenant);
  const prochaine = prochaineAction(analyse, maintenant);
  const jourAuj = analyse.jours.get(auj);
  const lundi = lundiDe(auj);
  const minutesSemaine = totalMinutes(analyse.jours, lundi, ajouterJours(lundi, 6));
  const oublis = oublisRecents(analyse, maintenant).slice(-3);
  const enAttente = file.filter((i) => maintenant - (i.ajouteLe || 0) > 10000).length;
  const alertes = [...(jourAuj ? jourAuj.alertes : []), alerteSemaine(minutesSemaine, mineur)].filter(Boolean);
  const pret = etat !== "chargement" || patience || serveur != null;

  // Carte orange : des bons aujourd'hui, pas encore pris son poste, pas absent dans indispos ce jour-là
  const doitCommencer = etat === "ok" && bonsAujourdhui > 0 && prochaine === "debut";
  useEffect(() => {
    if (!doitCommencer || absent.jour === auj) return;
    let fini = false;
    getDocs(collection(db, "indispos"))
      .then((s) => {
        if (fini) return;
        setAbsent({ jour: auj, valeur: s.docs.some((d) => {
          const i = d.data();
          return normNom(i.techNom) === normNom(prenom) && i.dateDebut <= auj && (i.dateFin || i.dateDebut) >= auj;
        }) });
      })
      .catch(() => { if (!fini) setAbsent({ jour: auj, valeur: false }); });
    return () => { fini = true; };
  }, [doitCommencer, absent.jour, auj, prenom]);
  const orange = doitCommencer && absent.jour === auj && absent.valeur === false;

  let statut = "Pas encore commencé aujourd'hui";
  if (analyse.enCours) {
    const e = analyse.enCours;
    statut = e.jour === auj
      ? `En poste depuis ${heureMq(e.debutMs)} · aujourd'hui ${fmtDuree(jourAuj.minutes)}`
      : `En poste depuis ${libelleJour(e.jour)} ${heureMq(e.debutMs)} · ${fmtDuree(e.ms / MINUTE)}`;
  } else if (prochaine === "reprise") {
    const sortie = jourAuj.pointages.filter((p) => !p.annule && p.type === "sortie").pop();
    statut = sortie
      ? `Hors poste depuis ${heureMq(sortie.ms)} · aujourd'hui ${fmtDuree(jourAuj.minutes)}`
      : `Aujourd'hui ${fmtDuree(jourAuj.minutes)}`;
  }

  const actualiser = () => { setMaintenant(Date.now()); setVersion((v) => v + 1); verifierFile(db, sid, uid); charger(); };

  const ouvrir = () => {
    setMaintenant(Date.now());
    setAction({ type: prochaine === "sortie" ? "sortie" : "entree", premiere: prochaine === "debut" });
    setChoix(LIEU_VIDE);
    setErreur("");
    setInfo("");
    setDeclaration(null);
  };

  const confirmer = () => {
    const t = Date.now();
    let champs = {};
    if (action.premiere) {
      const v = validerLieu(choix);
      if (!v.ok) { setErreur(v.erreur); return; }
      champs = v.champs;
    }
    const item = { id: nouvelId(db, sid), sid, source: "app", type: action.type, heureTelMs: t, jour: jourMq(t), par: uid, ajouteLe: t, ...champs };
    ajouterFile(sid, item);
    envoyer(db, sid, uid, item);
    setAction(null);
    setMaintenant(t);
    setInfo(`C'est noté : ${action.type === "sortie" ? "arrêt" : action.premiere ? "début" : "reprise"} à ${heureMq(t)}.`);
  };

  const ouvrirDeclaration = (init = {}) => {
    setAction(null);
    setInfo("");
    setErreur("");
    setDeclaration({ type: prochaine === "sortie" ? "sortie" : "entree", jour: auj, heure: "", motif: "", choix: LIEU_VIDE, depuisRefus: null, ...init });
  };

  // Déclaration d'un début : lieu demandé s'il n'y a pas d'entrée plus tôt ce jour-là
  const msDecl = declaration ? instantMq(declaration.jour, declaration.heure) : null;
  const jourDecl = declaration ? analyse.jours.get(declaration.jour) : null;
  const premiereDecl = !!declaration && declaration.type === "entree" &&
    !(jourDecl && jourDecl.pointages.some((p) => !p.annule && p.type === "entree" && (msDecl == null || p.ms < msDecl)));

  const declarer = () => {
    const v = declaration;
    const t = Date.now();
    const tServeur = t - corrHorloge;   // les règles comparent à l'heure du serveur
    const motif = (v.motif || "").trim();
    if (msDecl == null) { setErreur("Indique l'heure."); return; }
    if (msDecl > tServeur - MINUTE) { setErreur("Cette heure n'est pas encore passée."); return; }
    if (msDecl < tServeur - 7 * JOUR + 10 * MINUTE) { setErreur("Plus de 7 jours : demande à la direction de l'ajouter."); return; }
    if (longueur(motif) < 3 || longueur(motif) > 300) { setErreur("Explique en quelques mots pourquoi tu n'as pas pointé (3 à 300 caractères)."); return; }
    let champs = {};
    if (premiereDecl) {
      const r = validerLieu(v.choix);
      if (!r.ok) { setErreur(r.erreur); return; }
      champs = r.champs;
    }
    const item = { id: nouvelId(db, sid), sid, source: "oubli", type: v.type, heureMs: msDecl, jour: jourMq(msDecl), motif, par: uid, ajouteLe: t, ...champs };
    ajouterFile(sid, item);
    envoyer(db, sid, uid, item);
    if (v.depuisRefus) retirerRefus(sid, v.depuisRefus);
    setDeclaration(null);
    setErreur("");
    setMaintenant(t);
    setInfo(`Heure déclarée : ${LIBELLE_TYPE[v.type]} ${libelleJourLong(item.jour)} à ${heureMq(msDecl)}.`);
  };

  const hAction = heureMq(maintenant);
  const titreAction = !action ? "" : action.type === "sortie" ? `Arrêter à ${hAction} ?`
    : action.premiere ? `Commencer à ${hAction} ?` : `Reprendre à ${hAction} ?`;
  const ouiAction = !action ? "" : action.type === "sortie" ? "Oui, j'arrête" : action.premiere ? "Oui, je commence" : "Oui, je reprends";

  return (
    <div style={{
      background: orange ? "#fdf1e7" : "white", border: orange ? `1px solid ${C.orange}` : `0.5px solid ${C.bord}`,
      borderRadius: 12, padding: "12px 14px", marginBottom: 14, color: C.texte,
    }}>
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8 }}>
        <span style={{ fontSize: 12, fontWeight: 700, color: C.vert, textTransform: "uppercase", letterSpacing: "1px" }}>Mon pointage</span>
        <span style={{ display: "flex", alignItems: "center", gap: 8 }}>
          <span style={{ fontSize: 13, fontWeight: 600 }}>{prenom}</span>
          <button type="button" onClick={actualiser} title="Actualiser" style={{ ...lien, padding: "0 4px", fontSize: 15, textDecoration: "none", color: C.gris }}>↻</button>
        </span>
      </div>

      <p style={{ fontSize: 14, margin: "8px 0 0" }}>{statut}</p>
      {orange && <p style={{ fontSize: 13, fontWeight: 600, color: "#b5562f", margin: "4px 0 0" }}>Tu as des bons aujourd'hui : pense à pointer ton début.</p>}

      {!action && (
        <button type="button" disabled={!pret} onClick={ouvrir}
          style={{ ...gros(prochaine === "sortie" ? C.orange : C.vert), opacity: pret ? 1 : 0.5 }}>
          {pret ? BOUTON[prochaine] : "Chargement…"}
        </button>
      )}

      {action && (
        <div style={{ background: "#faf7f2", borderRadius: 10, padding: "10px 12px", margin: "8px 0 4px", border: `0.5px solid ${C.bord}` }}>
          <p style={{ fontSize: 16, fontWeight: 700, margin: 0 }}>{titreAction}</p>
          {action.premiere && <ChoixLieu valeur={choix} onChange={(c) => { setChoix(c); setErreur(""); }} />}
          {erreur && <p style={encart(ROUGE)}>{erreur}</p>}
          <div style={{ display: "flex", gap: 8, marginTop: 10 }}>
            <button type="button" style={second} onClick={() => { setAction(null); setErreur(""); }}>Annuler</button>
            <button type="button" onClick={confirmer}
              style={{ ...gros(action.type === "sortie" ? C.orange : C.vert), flex: 1, margin: 0, minHeight: 46, fontSize: 15 }}>{ouiAction}</button>
          </div>
        </div>
      )}

      {info && <p style={{ fontSize: 12, color: C.vertFonce, margin: "4px 0" }}>{info}</p>}

      <p style={{ fontSize: 13, color: C.gris, margin: "6px 0 0" }}>
        Semaine : <b style={{ color: C.texte }}>{fmtDuree(minutesSemaine)}</b>{heuresHebdo ? ` / ${heuresHebdo} h` : ""}
      </p>
      {alertes.length > 0 && <div style={{ marginTop: 4 }}>{alertes.map((a) => <span key={a} style={pastille}>{a}</span>)}</div>}

      {ecartHorloge != null && Math.abs(ecartHorloge) > 2 && (
        <p style={encart(ORANGE)}>L'heure de ton téléphone {ecartHorloge > 0 ? "avance" : "retarde"} de {Math.abs(ecartHorloge)} min : mets-la en automatique.</p>
      )}
      {oublis.map((o) => (
        <div key={`${o.type}-${o.ms}`} style={encart(ORANGE)}>
          {o.type === "non-close"
            ? `Pas de fin pointée ${libelleJourLong(o.jour)} (début ${heureMq(o.ms)}).`
            : `Fin pointée ${libelleJourLong(o.jour)} à ${heureMq(o.ms)} sans début.`}{" "}
          <button type="button" style={petitLien} onClick={() => ouvrirDeclaration({ type: o.type === "non-close" ? "sortie" : "entree", jour: o.jour })}>Déclarer l'heure</button>
        </div>
      ))}
      {refus.map((r) => {
        // Pointage direct : heure du téléphone ramenée à l'heure du serveur si l'horloge est fausse
        const t = r.heureMs ?? (r.heureTelMs - corrHorloge);
        return (
          <div key={r.id} style={encart(ROUGE)}>
            Pointage refusé : {LIBELLE_TYPE[r.type]} du {libelleJour(jourMq(t))} à {heureMq(t)}.{" "}
            {ecartHorloge >= 55 && `L'heure de ton téléphone avance de ${ecartHorloge} min : mets-la en automatique, puis déclare l'heure. `}
            <button type="button" style={petitLien} onClick={() => ouvrirDeclaration({
              type: r.type, jour: jourMq(t), heure: heureChamp(t), motif: r.motif || "Pointage refusé à l'envoi", depuisRefus: r.id,
              choix: { ...LIEU_VIDE, lieu: r.lieu || "", motifDerogation: r.motifDerogation || "", motifDerogationTexte: r.motifDerogationTexte || "" },
            })}>Déclarer l'heure</button>{" · "}
            <button type="button" style={petitLien} onClick={() => retirerRefus(sid, r.id)}>Ignorer</button>
          </div>
        );
      })}
      {enAttente > 0 && <p style={{ fontSize: 12, color: "#b5562f", margin: "4px 0 0" }}>{enAttente} pointage{enAttente > 1 ? "s" : ""} en attente de réseau</p>}
      {etat === "erreur" && <p style={{ fontSize: 12, color: C.gris, margin: "4px 0 0" }}>Pas de réseau : l'historique n'est peut-être pas à jour. Tu peux pointer quand même.</p>}

      {declaration && (
        <Declaration valeur={declaration} onChange={(v) => { setDeclaration(v); setErreur(""); }} premiere={premiereDecl}
          erreur={erreur} maintenant={maintenant - corrHorloge} onValider={declarer} onAnnuler={() => { setDeclaration(null); setErreur(""); }} />
      )}

      <div style={{ display: "flex", justifyContent: "space-between", flexWrap: "wrap", gap: 8, marginTop: 4 }}>
        <button type="button" style={lien} onClick={() => setHistorique((h) => !h)}>{historique ? "Masquer l'historique" : "Mon historique ›"}</button>
        {!declaration && <button type="button" style={{ ...lien, color: C.gris }} onClick={() => ouvrirDeclaration()}>J'ai oublié de pointer</button>}
      </div>
      {historique && <Historique sid={sid} recents={docs} version={`${version}-${refreshTrigger}`} maintenant={maintenant}
        mineur={mineur} heuresHebdo={heuresHebdo} />}
    </div>
  );
}

const BADGE = { retard: "envoyé en retard", declare: "déclaré", admin: "ajouté par l'admin" };

// Mon historique : semaine par semaine, avec un sélecteur de mois. Le mois est lu sur le serveur à
// l'ouverture, au changement de mois et sur ↻ ; les pointages récents de la carte (serveur,
// confirmés, en attente) s'y ajoutent, pour qu'un pointage confirmé ne disparaisse pas.
function Historique({ sid, recents, version, maintenant, mineur, heuresHebdo }) {
  const moisCourant = jourMq(maintenant).slice(0, 7);
  const [mois, setMois] = useState(moisCourant);
  const [lu, setLu] = useState(null);   // { cle: 1er jour du mois lu, docs, erreur }
  const premier = `${mois}-01`;
  const dernier = ajouterJours(`${ajouterMois(mois, 1)}-01`, -1);

  useEffect(() => {
    let fini = false;
    // Semaines complètes, avec un jour de marge de chaque côté (§ 4.4)
    lireJournal(db, sid, ajouterJours(lundiDe(premier), -1), ajouterJours(lundiDe(dernier), 7))
      .then((d) => { if (!fini) setLu({ cle: premier, docs: d, erreur: false }); })
      .catch(() => { if (!fini) setLu((x) => ({ cle: premier, docs: x && x.cle === premier ? x.docs : [], erreur: true })); });
    return () => { fini = true; };
  }, [sid, premier, dernier, version]);

  const docs = lu && lu.cle === premier ? lu.docs : null;
  const erreur = !!(lu && lu.cle === premier && lu.erreur);
  const analyse = useMemo(() => (docs ? analyser(fusionner(docs, recents), { maintenantMs: maintenant, mineur }) : null),
    [docs, recents, maintenant, mineur]);
  const semaines = [];
  for (let l = lundiDe(premier); l <= dernier; l = ajouterJours(l, 7)) semaines.push(l);

  return (
    <div style={{ borderTop: `0.5px solid ${C.bord}`, marginTop: 6, paddingTop: 8 }}>
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
        <button type="button" style={{ ...second, flex: "0 0 44px" }} onClick={() => setMois((m) => ajouterMois(m, -1))}>◀</button>
        <b style={{ fontSize: 14, textTransform: "capitalize" }}>{libelleMois(mois)}</b>
        <button type="button" disabled={mois >= moisCourant} style={{ ...second, flex: "0 0 44px", opacity: mois >= moisCourant ? 0.3 : 1 }}
          onClick={() => setMois((m) => ajouterMois(m, 1))}>▶</button>
      </div>
      {!analyse && <p style={{ fontSize: 12, color: C.gris }}>Chargement…</p>}
      {erreur && <p style={encart(ORANGE)}>Pas de réseau : l'historique n'est peut-être pas complet.</p>}
      {analyse && semaines.map((l) => {
        const total = totalMinutes(analyse.jours, l, ajouterJours(l, 6));
        const v = ventilerSemaine(total, heuresHebdo);
        const alerte = alerteSemaine(total, mineur);
        const jours = Array.from({ length: 7 }, (_, i) => ajouterJours(l, i)).map((j) => analyse.jours.get(j)).filter(Boolean);
        return (
          <div key={l} style={{ marginTop: 10 }}>
            <div style={{ display: "flex", justifyContent: "space-between", fontSize: 12, fontWeight: 700, color: C.gris, textTransform: "uppercase", letterSpacing: "0.5px" }}>
              <span>Semaine du {libelleJour(l)}</span>
              <span style={{ color: C.texte }}>{fmtDuree(total)}</span>
            </div>
            {(v.sup > 0 || v.compl > 0) && (
              <p style={{ fontSize: 11, color: C.gris, margin: "2px 0" }}>
                {v.sup > 0 && `dont ${fmtDuree(v.sup)} au-delà de 35 h${v.supPrevuesContrat > 0 ? ` (${fmtDuree(v.supPrevuesContrat)} prévues au contrat)` : ""}`}
                {v.compl > 0 && `${v.sup > 0 ? " · " : ""}dont ${fmtDuree(v.compl)} au-delà du contrat`} · indicatif
              </p>
            )}
            {alerte && <span style={pastille}>{alerte}</span>}
            {jours.length === 0 && <p style={{ fontSize: 12, color: C.gris, margin: "4px 0" }}>Aucun pointage.</p>}
            {jours.map((j) => <LigneJour key={j.jour} j={j} />)}
          </div>
        );
      })}
    </div>
  );
}

function LigneJour({ j }) {
  const periodes = j.periodes.map((p) => `${heureMq(p.debutMs)}–${p.enCours ? "en cours" : heureMq(p.finMs)}`).join(", ");
  const marques = [jourSemaine(j.jour) === 6 ? "dimanche" : "", ferie(j.jour)].filter(Boolean);
  const lieu = libelleLieu(j.premiereEntree);
  const notes = j.pointages.filter((p) => p.annule || p.badge || p.enAttente);
  return (
    <div style={{ padding: "6px 0", borderBottom: `0.5px solid ${C.bord}`, fontSize: 13 }}>
      <div>
        <b>{libelleJour(j.jour)}</b>{periodes ? ` : ${periodes}` : ""}{j.periodes.length > 0 && <b> = {fmtDuree(j.minutes)}</b>}
        {marques.map((m) => <span key={m} style={{ ...pastille, background: "#e8f0fe", color: "#185FA5", border: "none", marginLeft: 6 }}>{m}</span>)}
      </div>
      {lieu && <div style={{ fontSize: 11, color: C.gris }}>Début : {lieu}</div>}
      {j.anomalies.map((a) => (
        <div key={`${a.type}-${a.ms}`} style={{ fontSize: 11, color: "#c0392b" }}>
          {a.type === "non-close" && `Début ${heureMq(a.ms)} : pas de fin pointée`}
          {a.type === "sortie-sans-entree" && `Fin ${heureMq(a.ms)} sans début`}
          {a.type === "entree-en-double" && `Début ${heureMq(a.ms)} en double, ignoré`}
          {a.type === "doublon" && `${LIBELLE_TYPE[a.pointage.type]} ${heureMq(a.ms)} en double, ignoré`}
        </div>
      ))}
      {notes.map((p) => (
        <div key={p.id} style={{ fontSize: 11, color: p.annule ? C.gris : "#8B6A4E" }}>
          <span style={p.annule ? { textDecoration: "line-through" } : null}>{LIBELLE_TYPE[p.type]} {heureMq(p.ms)}</span>
          {p.annule && ` annulé${p.motifAnnulation ? ` : ${p.motifAnnulation}` : ""}`}
          {!p.annule && p.badge && ` ${BADGE[p.badge]}${p.badge !== "retard" && p.motif ? ` : ${p.motif}` : ""}`}
          {!p.annule && p.enAttente && " en attente de réseau"}
        </div>
      ))}
      {j.alertes.map((a) => <span key={a} style={pastille}>{a}</span>)}
    </div>
  );
}
