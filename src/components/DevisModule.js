import React, { useState, useEffect, useCallback, useRef } from "react";
import { db } from "../firebase";
import {
  collection, getDoc, getDocs, addDoc, updateDoc, deleteDoc,
  doc, Timestamp, orderBy, query,
} from "firebase/firestore";

const TYPES = [
  "Désinsectisation", "Dératisation", "Traitement anti-termites",
  "Traitement anti-chauves-souris", "Désinfection", "Étanchéité / Toiture",
];

const SOURCES = ["Téléphone", "WhatsApp", "Email", "Sur place", "Site web", "Autre"];

const TECHS = ["Dimitri", "Georges", "Equipe"];

const STATUT_CONFIG = {
  "demande": { bg:"#f0eeff", color:"#5c35b4", border:"0.5px solid #c5b8f0", label:"Demande"  },
  "validé":  { bg:"#fff8f0", color:"#8B6A4E", border:"0.5px solid #e8c9b8", label:"Validé"   },
  "planifié":{ bg:"#e1f5ee", color:"#0e6b50", border:"0.5px solid #a0dece", label:"Planifié" },
};

const StatutBadge = ({ s }) => {
  const cfg = STATUT_CONFIG[s] || { bg:"#eee", color:"#333", border:"none", label:s };
  return (
    <span style={{
      fontSize:10, fontWeight:600, padding:"3px 10px", borderRadius:20,
      background:cfg.bg, color:cfg.color, border:cfg.border,
      whiteSpace:"nowrap", display:"inline-block",
    }}>{cfg.label}</span>
  );
};

// notes : demande du client, recopiée sur le bon (lue et signée par le client).
// notesInternes : réservées au bureau et à l'admin, jamais recopiées sur le bon ni dans le message à copier.
const EMPTY_FORM = {
  clientNom:"", clientPrenom:"", clientSociete:"", clientTel:"", clientEmail:"",
  adresseIntervention:"", adresseFacturation:"",
  type:"", source:"Téléphone", numDevis:"", notes:"", notesInternes:"", statut:"demande",
  lignes:[],
};

// Champs repris dans « Modifier la demande » (ni statut, ni montant : réservés à l'admin)
const champsModifiables = (d) => ({
  clientNom:d.clientNom||"", clientPrenom:d.clientPrenom||"", clientSociete:d.clientSociete||"",
  clientTel:d.clientTel||"", clientEmail:d.clientEmail||"",
  adresseIntervention:d.adresseIntervention||"", adresseFacturation:d.adresseFacturation||"",
  source:d.source||"Téléphone", type:d.type||"",
  notes:d.notes||"", notesInternes:d.notesInternes||"",
  lignes:d.lignes ? [...d.lignes] : [],
});

// ── Éditeur de lignes du devis (deviendront les prestations à cocher du bon) ──
function LignesEditor({ lignes, onChange }) {
  const [draft, setDraft] = useState("");
  const add = () => {
    const l = draft.trim();
    if (!l) return;
    onChange([...(lignes||[]), l]);
    setDraft("");
  };
  return (
    <div>
      {(lignes||[]).length === 0 && (
        <p style={{ fontSize:11, color:"#aaa", fontStyle:"italic", margin:"0 0 8px" }}>
          Chaque ligne deviendra une prestation à cocher par le technicien sur le bon d'intervention.
        </p>
      )}
      {(lignes||[]).map((l, i) => (
        <div key={i} style={{ display:"flex", alignItems:"center", gap:8, padding:"6px 0", borderBottom:"0.5px solid #f0ede8" }}>
          <span style={{ fontSize:11, color:"#35B499", fontWeight:700, width:18, flexShrink:0 }}>{i+1}.</span>
          <input value={l}
            onChange={e => onChange(lignes.map((x, j) => j===i ? e.target.value : x))}
            style={{ ...inlineField, flex:1 }}/>
          <button type="button" onClick={() => onChange(lignes.filter((_, j) => j!==i))}
            style={{ background:"none", border:"none", cursor:"pointer", color:"#e74c3c", fontSize:15, padding:"2px 6px", flexShrink:0 }}>✕</button>
        </div>
      ))}
      <div style={{ display:"flex", gap:8, marginTop:8 }}>
        <input value={draft} onChange={e => setDraft(e.target.value)}
          onKeyDown={e => { if (e.key === "Enter") { e.preventDefault(); add(); } }}
          placeholder="Ex : Traitement des combles…"
          style={{ ...inlineField, flex:1 }}/>
        <button type="button" onClick={add} disabled={!draft.trim()}
          style={{ fontSize:12, padding:"7px 12px", borderRadius:7, border:"none", background:"#35B499", color:"white", cursor:"pointer", fontWeight:600, opacity:draft.trim()?1:0.4, flexShrink:0 }}>＋</button>
      </div>
    </div>
  );
}

const fieldStyle = {
  width:"100%", padding:"9px 12px", fontSize:13,
  border:"0.5px solid #e0ddd8", borderRadius:8,
  background:"white", color:"#1a1a1a", boxSizing:"border-box",
};

const inlineField = {
  width:"100%", padding:"7px 10px", fontSize:12,
  border:"0.5px solid #e0ddd8", borderRadius:7,
  background:"white", color:"#1a1a1a", boxSizing:"border-box",
};

const labelStyle = { fontSize:11, color:"#888", display:"block", marginBottom:4 };
const aideStyle  = { fontSize:11, color:"#8B6A4E", margin:"4px 0 0", lineHeight:1.4 };

const CHAMPS_CLIENT = [
  ["clientNom",           "Nom *",                                  "text",  false],
  ["clientPrenom",        "Prénom",                                 "text",  false],
  ["clientSociete",       "Société",                                "text",  false],
  ["clientTel",           "Téléphone",                              "tel",   false],
  ["clientEmail",         "E-mail",                                 "email", false],
  ["source",              "Source",                                 "liste", false],
  ["adresseIntervention", "Adresse d'intervention",                 "text",  true ],
  ["adresseFacturation",  "Adresse de facturation (si différente)", "text",  true ],
];

// Contact et adresses : commun à « Nouvelle demande » et à « Modifier la demande »
function ChampsClient({ valeurs, onChange }) {
  return (
    <div style={{ display:"grid", gridTemplateColumns:"1fr 1fr", gap:10 }}>
      {CHAMPS_CLIENT.map(([key, label, type, large]) => (
        <div key={key} style={large ? { gridColumn:"span 2" } : undefined}>
          <label htmlFor={`devis-${key}`} style={labelStyle}>{label}</label>
          {type === "liste" ? (
            <select id={`devis-${key}`} value={valeurs[key] || "Téléphone"} onChange={e => onChange(key, e.target.value)}
              style={{ ...fieldStyle, padding:"9px 12px" }}>
              {SOURCES.map(s => <option key={s} value={s}>{s}</option>)}
            </select>
          ) : (
            <input id={`devis-${key}`} type={type} value={valeurs[key] || ""} onChange={e => onChange(key, e.target.value)} style={fieldStyle}/>
          )}
        </div>
      ))}
    </div>
  );
}

// Les deux zones de texte : ce que le client lira sur le bon, et ce qui reste au bureau
function ChampsNotes({ valeurs, onChange, planifie = false }) {
  return (
    <>
      <div style={{ marginBottom:12 }}>
        <label htmlFor="devis-notes" style={labelStyle}>Demande du client</label>
        <textarea id="devis-notes" value={valeurs.notes || ""} onChange={e => onChange("notes", e.target.value)} rows={4}
          placeholder="Problème, depuis quand, où, accès, disponibilités…"
          style={{ ...fieldStyle, resize:"vertical" }}/>
        <p style={aideStyle}>
          {planifie
            ? "Le bon est déjà créé : un ajout fait ici n'y sera pas."
            : "Recopiée sur le bon d'intervention : le client la lit et la signe."}
        </p>
      </div>
      <div>
        <label htmlFor="devis-notesInternes" style={labelStyle}>Notes internes</label>
        <textarea id="devis-notesInternes" value={valeurs.notesInternes || ""} onChange={e => onChange("notesInternes", e.target.value)} rows={2}
          placeholder="Question ou remarque pour le bureau"
          style={{ ...fieldStyle, resize:"vertical", background:"#fffdf5" }}/>
        <p style={aideStyle}>Jamais sur le bon : ni le client ni les techniciens ne les voient.</p>
      </div>
    </>
  );
}

const buildMessageWA = (d) => {
  const date = d.createdAt?.toDate
    ? d.createdAt.toDate().toLocaleDateString("fr-FR")
    : new Date().toLocaleDateString("fr-FR");
  return [
    "🌿 *Nouvelle demande de devis*",
    "",
    `👤 ${[d.clientSociete, [d.clientNom, d.clientPrenom].filter(Boolean).join(" ")].filter(Boolean).join(" — ")}`,
    d.clientTel ? `📞 ${d.clientTel}` : null,
    d.adresseIntervention ? `📍 ${d.adresseIntervention}` : null,
    `🔧 ${d.type}`,
    `📡 Source : ${d.source || "—"}`,
    d.notes ? `📝 "${d.notes}"` : null,
    "",
    `Reçu le ${date}`,
  ].filter(l => l !== null).join("\n");
};

// mode "bureau" : saisie et suivi des demandes seulement. Pas de montant, pas de
// suppression, pas de changement de statut ni de planification (réservés à l'admin).
export default function DevisModule({ onPlanifier, mode = "admin" }) {
  const bureau = mode === "bureau";
  const [devis,         setDevis]         = useState([]);
  const [loading,       setLoading]       = useState(true);
  const [saving,        setSaving]        = useState(false);
  const [filter,        setFilter]        = useState("demande");
  const [view,          setView]          = useState("list");
  const [selected,      setSelected]      = useState(null);
  const [form,          setForm]          = useState({ ...EMPTY_FORM });
  const [editMode,      setEditMode]      = useState(false);
  const [editForm,      setEditForm]      = useState({});
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [planFormOpen,  setPlanFormOpen]  = useState(false);
  const [planForm,      setPlanForm]      = useState({ datePrevue:"", heurePrevue:"08:00", techNom:"", multiJours:false });
  const [copiedId,      setCopiedId]      = useState(null);

  const copierMessageWA = async (d) => {
    const msg = buildMessageWA(d);
    try {
      await navigator.clipboard.writeText(msg);
    } catch (e) {
      // Fallback si l'API clipboard n'est pas disponible (contexte non sécurisé, vieux navigateur…)
      const ta = document.createElement("textarea");
      ta.value = msg;
      ta.style.position = "fixed";
      ta.style.opacity = "0";
      document.body.appendChild(ta);
      ta.select();
      try { document.execCommand("copy"); } catch (e2) {}
      document.body.removeChild(ta);
    }
    setCopiedId(d.id);
    setTimeout(() => setCopiedId(id => id === d.id ? null : id), 2000);
  };

  /* ── Fetch ────────────────────────────────────────────────────────────── */

  // Renvoie la liste lue (null si la lecture échoue)
  const fetchDevis = useCallback(async () => {
    setLoading(true);
    let liste = null;
    try {
      const q    = query(collection(db, "devis"), orderBy("createdAt", "desc"));
      const snap = await getDocs(q);
      liste = snap.docs.map(d => ({ id:d.id, ...d.data() }));
      setDevis(liste);
    } catch(e) { console.error("fetchDevis:", e); }
    setLoading(false);
    return liste;
  }, []);

  useEffect(() => { fetchDevis(); }, [fetchDevis]);

  /* ── Stats ────────────────────────────────────────────────────────────── */

  const stats = {
    demandes:  devis.filter(d => d.statut === "demande").length,
    valides:   devis.filter(d => d.statut === "validé").length,
    planifies: devis.filter(d => d.statut === "planifié").length,
  };

  const filtered = filter === "tous"
    ? devis
    : devis.filter(d => d.statut === filter);

  /* ── Actions ──────────────────────────────────────────────────────────── */

  const createDevis = async () => {
    if (!form.clientNom && !form.clientSociete) return;
    if (!form.type) return;
    setSaving(true);
    try {
      await addDoc(collection(db, "devis"), {
        ...form, statut: bureau ? "demande" : (form.statut || "demande"), createdAt: Timestamp.now(),
      });
      setForm({ ...EMPTY_FORM });
      setView("list");
      await fetchDevis();
    } catch(e) {
      console.error("createDevis:", e);
      alert("Erreur création : " + (e?.message || JSON.stringify(e)));
    }
    setSaving(false);
  };

  // « Modifier » part de la fiche enregistrée, pas de la liste (qui peut dater du matin) : le statut
  // affiché est le vrai, donc aussi ce que l'écran dit du bon. Lecture impossible : fiche à l'écran.
  const ficheOuverte = useRef(null);
  ficheOuverte.current = view === "detail" ? selected?.id : null;
  const ouvrirModification = async () => {
    const { id } = selected;
    let fiche = selected;
    try {
      const snap = await getDoc(doc(db, "devis", id));
      if (snap.exists()) fiche = { id, ...snap.data() };
    } catch(e) { console.warn("Demande non relue :", e); }
    if (ficheOuverte.current !== id) return; // une autre fiche a été ouverte entre-temps
    setSelected(fiche);
    setEditForm(champsModifiables(fiche));
    setEditMode(true);
  };

  const saveEdit = async () => {
    // Seuls les champs changés ici sont écrits : la fiche peut dater d'avant une saisie de l'autre
    // poste (admin ou bureau), et tout réécrire effacerait cette saisie sans le dire.
    // source : comparée à la valeur enregistrée, car le formulaire propose « Téléphone » quand elle manque.
    const { id } = selected;
    const avant = { ...champsModifiables(selected), source: selected.source || "" };
    const changes = Object.fromEntries(
      Object.entries(editForm).filter(([k, v]) => JSON.stringify(v) !== JSON.stringify(avant[k]))
    );
    if (Object.keys(changes).length === 0) { setEditMode(false); return; }
    setSaving(true);
    try {
      await updateDoc(doc(db, "devis", id), changes);
      setSelected(s => ({ ...s, ...changes }));
      setEditMode(false);
      // La fiche reprend ce qui est enregistré, y compris la saisie de l'autre poste
      const frais = (await fetchDevis())?.find(d => d.id === id);
      if (frais) setSelected(s => s?.id === id ? frais : s);
    } catch(e) { alert("Erreur : " + (e?.message || e)); }
    setSaving(false);
  };

  const deleteDevis = async () => {
    try {
      await deleteDoc(doc(db, "devis", selected.id));
      setConfirmDelete(false);
      setSelected(null);
      setView("list");
      await fetchDevis();
    } catch(e) { alert("Erreur suppression : " + (e?.message || e)); }
  };

  const valider = async (d) => {
    try {
      await updateDoc(doc(db, "devis", d.id), {
        statut: "validé",
        dateValidation: new Date().toLocaleDateString("fr-CA"),
      });
      if (selected?.id === d.id)
        setSelected(s => ({ ...s, statut:"validé", dateValidation: new Date().toLocaleDateString("fr-CA") }));
      await fetchDevis();
    } catch(e) { alert("Erreur : " + (e?.message || e)); }
  };

  const remettreEnDemande = async (d) => {
    try {
      await updateDoc(doc(db, "devis", d.id), { statut:"demande" });
      if (selected?.id === d.id) setSelected(s => ({ ...s, statut:"demande" }));
      await fetchDevis();
    } catch(e) { alert("Erreur : " + (e?.message || e)); }
  };

  const startPlanification = (d) => {
    setSelected(d);
    setEditMode(false);
    setConfirmDelete(false);
    setView("detail");
    setPlanForm({ datePrevue:"", heurePrevue:"08:00", techNom:"", multiJours:false });
    setPlanFormOpen(true);
  };

  const confirmerPlanification = async () => {
    if (!selected || !planForm.datePrevue || !planForm.heurePrevue || !planForm.techNom) return;
    setSaving(true);
    try {
      const ref = selected.numDevis
        ? "INT-" + selected.numDevis.replace(/\D/g, "").slice(-5)
        : "INT-" + Date.now().toString().slice(-6);

      const bonPayload = {
        clientSociete:        selected.clientSociete || "",
        clientNom:             selected.clientNom || "",
        clientPrenom:          selected.clientPrenom || "",
        clientTel:             selected.clientTel || "",
        clientEmail:           selected.clientEmail || "",
        adresseFacturation:    selected.adresseFacturation || "",
        adresseIntervention:   selected.adresseIntervention || "",
        clientAdresse:         selected.adresseIntervention || "",
        demandeClient:         selected.notes || "",
        numDevis:              selected.numDevis || "",
        signataire:            "",
        types:                 [selected.type],
        type:                  selected.type,
        datePrevue:            planForm.datePrevue,
        heurePrevue:           planForm.heurePrevue,
        techNom:               planForm.techNom,
        ref,
        statut:                "planifié",
        createdAt:              Timestamp.now(),
        createdBy:              "",
        heureArrivee:           null,
        heureFin:               null,
        obsCocon:               "",
        obsClient:              "",
        signatureTech:          null,
        signatureClient:        null,
        emailEnvoye:            false,
        montantFacture:         selected.montant ? parseFloat(selected.montant) : null,
        numVisite:              "1",
        devisId:                selected.id,
        prestationsNonBloquantes: !!planForm.multiJours,
        prestations:            (selected.lignes || []).filter(l => (l||"").trim()).map((label, i) => ({
          id: "p" + Date.now() + "_" + i,
          label: label.trim(),
          done: false,
          nonRealise: false,
          motif: "",
        })),
      };

      const bonRef = await addDoc(collection(db, "bons"), bonPayload);
      await updateDoc(doc(db, "devis", selected.id), { statut: "planifié", bonId: bonRef.id });

      setSelected(s => ({ ...s, statut: "planifié", bonId: bonRef.id }));
      setPlanFormOpen(false);
      await fetchDevis();
      if (onPlanifier) onPlanifier({ id: bonRef.id, ...bonPayload });
    } catch(e) {
      alert("Erreur lors de la création du bon : " + (e?.message || e));
    }
    setSaving(false);
  };

  const saveInline = async (key, val) => {
    const { id } = selected;
    setSelected(s => ({ ...s, [key]:val }));
    // La liste suit aussi : sinon la fiche rouverte montre l'ancienne valeur, et « Modifier » la réécrirait
    setDevis(liste => liste.map(d => d.id === id ? { ...d, [key]:val } : d));
    await updateDoc(doc(db, "devis", id), { [key]:val });
  };

  const openDetail = (d) => {
    setSelected(d);
    setEditMode(false);
    setConfirmDelete(false);
    setPlanFormOpen(false);
    setView("detail");
  };

  /* ── Vue : formulaire nouvelle demande ───────────────────────────────── */

  if (view === "new") return (
    <div style={{ padding:20, maxWidth:520 }}>
      <div style={{ display:"flex", alignItems:"center", gap:12, marginBottom:20 }}>
        <button onClick={() => { setView("list"); setForm({...EMPTY_FORM}); }}
          style={{ background:"none", border:"none", cursor:"pointer", fontSize:13, color:"#35B499", fontWeight:600 }}>
          ← Retour
        </button>
        <h2 style={{ margin:0, fontSize:16, fontWeight:700, color:"#1a1a1a" }}>Nouvelle demande</h2>
      </div>

      <div style={{ background:"white", borderRadius:10, border:"0.5px solid #e0ddd8", padding:16, marginBottom:14 }}>
        <p style={{ fontSize:10, fontWeight:600, color:"#888", textTransform:"uppercase", letterSpacing:"0.8px", margin:"0 0 12px" }}>Contact</p>
        <ChampsClient valeurs={form} onChange={(k, v) => setForm(f => ({ ...f, [k]:v }))}/>
      </div>

      <div style={{ background:"white", borderRadius:10, border:"0.5px solid #e0ddd8", padding:16, marginBottom:14 }}>
        <p style={{ fontSize:10, fontWeight:600, color:"#888", textTransform:"uppercase", letterSpacing:"0.8px", margin:"0 0 12px" }}>Demande</p>
        <div style={{ marginBottom:10 }}>
          <label style={{ fontSize:11, color:"#888", display:"block", marginBottom:4 }}>Type d'intervention *</label>
          <select value={form.type} onChange={e => setForm(f => ({...f, type:e.target.value}))}
            style={{ ...fieldStyle, padding:"9px 12px" }}>
            <option value="">Choisir…</option>
            {TYPES.map(t => <option key={t} value={t}>{t}</option>)}
          </select>
        </div>
        <ChampsNotes valeurs={form} planifie={form.statut === "planifié"} onChange={(k, v) => setForm(f => ({ ...f, [k]:v }))}/>
      </div>

      <div style={{ background:"white", borderRadius:10, border:"0.5px solid #e0ddd8", padding:16, marginBottom:14 }}>
        <p style={{ fontSize:10, fontWeight:600, color:"#888", textTransform:"uppercase", letterSpacing:"0.8px", margin:"0 0 12px" }}>Lignes du devis (prestations)</p>
        <LignesEditor lignes={form.lignes} onChange={l => setForm(f => ({...f, lignes:l}))}/>
      </div>

      {!bureau && (
      <div style={{ background:"white", borderRadius:10, border:"0.5px solid #e0ddd8", padding:16, marginBottom:14 }}>
        <p style={{ fontSize:10, fontWeight:600, color:"#888", textTransform:"uppercase", letterSpacing:"0.8px", margin:"0 0 12px" }}>Statut initial</p>
        <div style={{ display:"flex", gap:8 }}>
          {[
            { val:"demande",  label:"Demande",   desc:"Devis pas encore fait",      color:"#5c35b4", bg:"#f0eeff" },
            { val:"validé",   label:"Validé",    desc:"Client a accepté, à planifier", color:"#8B6A4E", bg:"#fff8f0" },
            { val:"planifié", label:"Planifié",  desc:"Intervention déjà créée",    color:"#0e6b50", bg:"#e1f5ee" },
          ].map(({ val, label, desc, color, bg }) => (
            <div key={val} onClick={() => setForm(f => ({...f, statut:val}))}
              style={{
                flex:1, padding:"10px", borderRadius:9, cursor:"pointer",
                border: form.statut === val ? `2px solid ${color}` : "0.5px solid #e0ddd8",
                background: form.statut === val ? bg : "white",
                textAlign:"center", transition:"all .15s",
              }}>
              <p style={{ fontSize:12, fontWeight:700, color, margin:"0 0 3px" }}>{label}</p>
              <p style={{ fontSize:10, color:"#aaa", margin:0, lineHeight:1.3 }}>{desc}</p>
            </div>
          ))}
        </div>
      </div>
      )}

      <button onClick={createDevis}
        disabled={saving || (!form.clientNom && !form.clientSociete) || !form.type}
        style={{
          width:"100%", padding:"13px", borderRadius:10, border:"none",
          background:"#35B499", color:"white", cursor:"pointer",
          fontSize:14, fontWeight:700,
          opacity:((!form.clientNom && !form.clientSociete) || !form.type) ? 0.4 : 1,
        }}>
        {saving ? "Enregistrement…" : "Enregistrer la demande"}
      </button>
    </div>
  );

  /* ── Vue : détail ─────────────────────────────────────────────────────── */

  if (view === "detail" && selected) {

    /* Formulaire d'édition */
    if (editMode) return (
      <div style={{ padding:20, maxWidth:520 }}>
        <div style={{ display:"flex", alignItems:"center", gap:12, marginBottom:20 }}>
          <button onClick={() => setEditMode(false)}
            style={{ background:"none", border:"none", cursor:"pointer", fontSize:13, color:"#35B499", fontWeight:600 }}>
            ← Annuler
          </button>
          <h2 style={{ margin:0, fontSize:16, fontWeight:700, color:"#1a1a1a" }}>Modifier la demande</h2>
        </div>

        {selected.statut === "planifié" && (
          <p style={{ margin:"0 0 14px", padding:"10px 12px", borderRadius:8, background:"#fff4e6", border:"0.5px solid #e8c9b8", fontSize:12, color:"#8B6A4E", lineHeight:1.5 }}>
            Rendez-vous déjà planifié : une correction faite ici ne change pas le bon d'intervention.
            {bureau ? " Prévenir aussi l'administrateur." : " Corriger aussi le bon."}
          </p>
        )}

        <div style={{ background:"white", borderRadius:10, border:"0.5px solid #e0ddd8", padding:16, marginBottom:14 }}>
          <p style={{ fontSize:10, fontWeight:600, color:"#888", textTransform:"uppercase", letterSpacing:"0.8px", margin:"0 0 12px" }}>Contact</p>
          <ChampsClient valeurs={editForm} onChange={(k, v) => setEditForm(f => ({ ...f, [k]:v }))}/>
        </div>

        <div style={{ background:"white", borderRadius:10, border:"0.5px solid #e0ddd8", padding:16, marginBottom:14 }}>
          <p style={{ fontSize:10, fontWeight:600, color:"#888", textTransform:"uppercase", letterSpacing:"0.8px", margin:"0 0 12px" }}>Demande</p>
          <div style={{ marginBottom:10 }}>
            <label style={{ fontSize:11, color:"#888", display:"block", marginBottom:4 }}>Type</label>
            <select value={editForm.type||""} onChange={e => setEditForm(f => ({...f, type:e.target.value}))}
              style={{ ...fieldStyle, padding:"9px 12px" }}>
              {TYPES.map(t => <option key={t} value={t}>{t}</option>)}
            </select>
          </div>
          <ChampsNotes valeurs={editForm} planifie={selected.statut === "planifié"} onChange={(k, v) => setEditForm(f => ({ ...f, [k]:v }))}/>
        </div>

        <div style={{ background:"white", borderRadius:10, border:"0.5px solid #e0ddd8", padding:16, marginBottom:14 }}>
          <p style={{ fontSize:10, fontWeight:600, color:"#888", textTransform:"uppercase", letterSpacing:"0.8px", margin:"0 0 12px" }}>Lignes du devis (prestations)</p>
          <LignesEditor lignes={editForm.lignes} onChange={l => setEditForm(f => ({...f, lignes:l}))}/>
        </div>

        <button onClick={saveEdit} disabled={saving}
          style={{ width:"100%", padding:"13px", borderRadius:10, border:"none", background:"#35B499", color:"white", cursor:"pointer", fontSize:14, fontWeight:700 }}>
          {saving ? "Sauvegarde…" : "Enregistrer"}
        </button>
      </div>
    );

    return (
      <div style={{ padding:20, maxWidth:520 }}>

        {/* Confirmation suppression */}
        {confirmDelete && !bureau && (
          <div style={{ background:"#fdecea", border:"1px solid #f5c6cb", borderRadius:10, padding:"12px 16px", marginBottom:16, display:"flex", alignItems:"center", justifyContent:"space-between", gap:8, flexWrap:"wrap" }}>
            <span style={{ color:"#c0392b", fontSize:13, fontWeight:600 }}>Supprimer cette demande ?</span>
            <div style={{ display:"flex", gap:8 }}>
              <button onClick={() => setConfirmDelete(false)}
                style={{ padding:"7px 14px", borderRadius:8, border:"0.5px solid #e0ddd8", background:"white", cursor:"pointer", fontSize:12 }}>
                Annuler
              </button>
              <button onClick={deleteDevis}
                style={{ padding:"7px 14px", borderRadius:8, border:"none", background:"#c0392b", color:"white", cursor:"pointer", fontSize:12, fontWeight:600 }}>
                Supprimer
              </button>
            </div>
          </div>
        )}

        {/* En-tête */}
        <div style={{ display:"flex", alignItems:"center", gap:10, marginBottom:20, flexWrap:"wrap" }}>
          <button onClick={() => { setView("list"); setSelected(null); setConfirmDelete(false); setPlanFormOpen(false); }}
            style={{ background:"none", border:"none", cursor:"pointer", fontSize:13, color:"#35B499", fontWeight:600 }}>
            ← Retour
          </button>
          <h2 style={{ margin:0, fontSize:16, fontWeight:700, color:"#1a1a1a", flex:1 }}>
            {selected.clientSociete || selected.clientNom}
          </h2>
          <StatutBadge s={selected.statut}/>
          {/* Modifier */}
          <button onClick={ouvrirModification}
            style={{ padding:"6px 12px", borderRadius:8, border:"0.5px solid #e0ddd8", background:"white", cursor:"pointer", fontSize:12, color:"#555" }}>
            ✏️ Modifier
          </button>
          {/* Supprimer */}
          {!bureau && (
            <button onClick={() => setConfirmDelete(true)}
              style={{ padding:"6px 12px", borderRadius:8, border:"0.5px solid #f5c6cb", background:"#fdecea", cursor:"pointer", fontSize:12, color:"#c0392b" }}>
              🗑
            </button>
          )}
        </div>

        {/* Fiche contact */}
        <div style={{ background:"white", borderRadius:10, border:"0.5px solid #e0ddd8", padding:16, marginBottom:12 }}>
          {[
            ["Nom",       [[selected.clientNom, selected.clientPrenom].filter(Boolean).join(" "), selected.clientSociete].filter(Boolean).join(" — ")],
            ["Téléphone", selected.clientTel || "—"],
            // Au statut « validé », ces trois champs sont modifiables juste en dessous
            ["E-mail",                 selected.statut === "validé" ? null : selected.clientEmail || "—"],
            ["Adresse d'intervention", selected.statut === "validé" ? null : selected.adresseIntervention || "—"],
            ["Adresse de facturation", selected.statut === "validé" ? null : selected.adresseFacturation || null],
            ["Source",    selected.source    || "—"],
            ["Type",      selected.type      || "—"],
            ["Reçu le",   selected.createdAt?.toDate ? selected.createdAt.toDate().toLocaleDateString("fr-FR") : "—"],
            ["Validé le", selected.dateValidation || null],
          ].filter(([,v]) => v !== null).map(([label, val]) => (
            <div key={label} style={{ display:"flex", justifyContent:"space-between", alignItems:"center", padding:"8px 0", borderBottom:"0.5px solid #f0ede8", fontSize:13 }}>
              <span style={{ color:"#888", flexShrink:0 }}>{label}</span>
              <b style={{ color:"#1a1a1a", textAlign:"right", marginLeft:12, overflowWrap:"anywhere" }}>{val}</b>
            </div>
          ))}
          {selected.statut === "planifié" && (
            <p style={aideStyle}>Coordonnées notées à la demande. Celles du rendez-vous sont dans l'onglet Planning.</p>
          )}
          {selected.notes && (
            <div style={{ paddingTop:10, fontSize:13, color:"#555", lineHeight:1.6, whiteSpace:"pre-line", overflowWrap:"anywhere" }}>
              <span style={labelStyle}>{selected.statut === "planifié" ? "Demande du client" : "Demande du client (recopiée sur le bon)"}</span>
              {selected.notes}
            </div>
          )}
          {selected.notesInternes && (
            <div style={{ marginTop:10, padding:"8px 10px", borderRadius:8, background:"#fffdf5", border:"0.5px solid #e8c9b8", fontSize:13, color:"#555", lineHeight:1.6, whiteSpace:"pre-line", overflowWrap:"anywhere" }}>
              <span style={labelStyle}>Notes internes (jamais sur le bon)</span>
              {selected.notesInternes}
            </div>
          )}
          {(selected.lignes||[]).length > 0 && (
            <div style={{ paddingTop:10 }}>
              <span style={{ fontSize:11, color:"#888", display:"block", marginBottom:6 }}>Lignes du devis ({selected.lignes.length})</span>
              {selected.lignes.map((l, i) => (
                <div key={i} style={{ display:"flex", gap:8, alignItems:"baseline", fontSize:13, color:"#1a1a1a", padding:"3px 0" }}>
                  <span style={{ color:"#35B499", fontWeight:700, fontSize:11, flexShrink:0 }}>{i+1}.</span>
                  <span>{l}</span>
                </div>
              ))}
            </div>
          )}
        </div>

        {/* Champs complets éditables sur validé */}
        {selected.statut === "validé" && (
          <div style={{ background:"white", borderRadius:10, border:"0.5px solid #e8c9b8", padding:16, marginBottom:12 }}>
            <p style={{ fontSize:10, fontWeight:600, color:"#8B6A4E", textTransform:"uppercase", letterSpacing:"0.8px", margin:"0 0 12px" }}>
              Compléter pour la planification
            </p>
            <div style={{ display:"grid", gridTemplateColumns:"1fr 1fr", gap:10 }}>
              {[
                ["clientEmail",   "Email",           "email" ],
                ["clientPrenom",  "Prénom",          "text"  ],
                ["numDevis",      "N° devis MediaBat","text" ],
                ...(bureau ? [] : [["montant", "Montant TTC (€)", "number"]]),
              ].map(([key, label, type]) => (
                <div key={key}>
                  <label style={{ fontSize:11, color:"#888", display:"block", marginBottom:4 }}>{label}</label>
                  <input type={type} value={selected[key] || ""}
                    onChange={async e => saveInline(key, e.target.value)}
                    style={inlineField}/>
                </div>
              ))}
              <div style={{ gridColumn:"span 2" }}>
                <label style={{ fontSize:11, color:"#888", display:"block", marginBottom:4 }}>Adresse facturation</label>
                <input value={selected.adresseFacturation || ""}
                  onChange={async e => saveInline("adresseFacturation", e.target.value)}
                  style={inlineField}/>
              </div>
              <div style={{ gridColumn:"span 2" }}>
                <label style={{ fontSize:11, color:"#888", display:"block", marginBottom:4 }}>Adresse intervention</label>
                <input value={selected.adresseIntervention || ""}
                  onChange={async e => saveInline("adresseIntervention", e.target.value)}
                  style={inlineField}/>
              </div>
              <div style={{ gridColumn:"span 2" }}>
                <label style={{ fontSize:11, color:"#888", display:"block", marginBottom:4 }}>Demande du client (recopiée sur le bon)</label>
                <textarea value={selected.notes || ""}
                  onChange={async e => saveInline("notes", e.target.value)}
                  rows={2} style={{ ...inlineField, resize:"vertical" }}/>
              </div>
            </div>
            <p style={{ fontSize:10, color:"#aaa", margin:"10px 0 0", fontStyle:"italic" }}>
              Se sauvegarde automatiquement · pré-remplit le bon d'intervention
            </p>
          </div>
        )}

        {/* Changer le statut librement */}
        {!bureau && (
        <div style={{ background:"white", borderRadius:10, border:"0.5px solid #e0ddd8", padding:16, marginBottom:12 }}>
          <p style={{ fontSize:10, fontWeight:600, color:"#888", textTransform:"uppercase", letterSpacing:"0.8px", margin:"0 0 12px" }}>Statut</p>
          <div style={{ display:"flex", gap:8 }}>
            {[
              { val:"demande",  label:"Demande",   color:"#5c35b4", bg:"#f0eeff" },
              { val:"validé",   label:"Validé",    color:"#8B6A4E", bg:"#fff8f0" },
              { val:"planifié", label:"Planifié",  color:"#0e6b50", bg:"#e1f5ee" },
            ].map(({ val, label, color, bg }) => (
              <div key={val}
                onClick={async () => {
                  if (selected.statut === val) return;
                  await updateDoc(doc(db, "devis", selected.id), { statut: val });
                  setSelected(s => ({ ...s, statut: val }));
                  await fetchDevis();
                }}
                style={{
                  flex:1, padding:"10px 6px", borderRadius:9, cursor:"pointer", textAlign:"center",
                  border: selected.statut === val ? `2px solid ${color}` : "0.5px solid #e0ddd8",
                  background: selected.statut === val ? bg : "white",
                  transition:"all .15s",
                }}>
                <p style={{ fontSize:12, fontWeight:700, color: selected.statut === val ? color : "#aaa", margin:0 }}>{label}</p>
              </div>
            ))}
          </div>
        </div>
        )}

        {/* Actions */}
        <div style={{ display:"flex", gap:8, flexWrap:"wrap" }}>
          {selected.statut === "demande" && (
            <>
              <button onClick={() => copierMessageWA(selected)} style={{
                flex:1, padding:"11px", borderRadius:9,
                border: copiedId === selected.id ? "0.5px solid #35B499" : "0.5px solid #a0d8b0",
                background: copiedId === selected.id ? "#35B499" : "#e8f9ee",
                color: copiedId === selected.id ? "white" : "#1a7a45",
                cursor:"pointer", fontSize:13, fontWeight:700, transition:"all .15s",
              }}>
                {copiedId === selected.id ? "✅ Message copié !" : "📋 Copier le message"}
              </button>
              {!bureau && (
                <button onClick={() => valider(selected)} style={{
                  flex:1, padding:"11px", borderRadius:9, border:"none",
                  background:"#35B499", color:"white", cursor:"pointer", fontSize:13, fontWeight:700,
                }}>
                  ✓ Marquer validé
                </button>
              )}
            </>
          )}
          {selected.statut === "validé" && !planFormOpen && !bureau && (
            <>
              <button onClick={() => { setPlanForm({ datePrevue:"", heurePrevue:"08:00", techNom:"", multiJours:false }); setPlanFormOpen(true); }} style={{
                flex:1, padding:"11px", borderRadius:9, border:"none",
                background:"#35B499", color:"white", cursor:"pointer", fontSize:13, fontWeight:700,
              }}>
                📅 Planifier l'intervention
              </button>
              <button onClick={() => remettreEnDemande(selected)} style={{
                padding:"11px 14px", borderRadius:9, border:"0.5px solid #e0ddd8",
                background:"transparent", color:"#aaa", cursor:"pointer", fontSize:12,
              }}>
                ← Demande
              </button>
            </>
          )}
          {selected.statut === "validé" && planFormOpen && !bureau && (
            <div style={{
              width:"100%", background:"#f7fdfb", border:"0.5px solid #a0dece",
              borderRadius:10, padding:16,
            }}>
              <p style={{ fontSize:11, fontWeight:700, color:"#0e6b50", textTransform:"uppercase", letterSpacing:"0.8px", margin:"0 0 12px" }}>
                Créer le bon d'intervention
              </p>
              <div style={{ display:"grid", gridTemplateColumns:"1fr 1fr", gap:10, marginBottom:10 }}>
                <div>
                  <label style={{ fontSize:11, color:"#888", display:"block", marginBottom:4 }}>Date prévue *</label>
                  <input type="date" value={planForm.datePrevue}
                    onChange={e => setPlanForm(f => ({...f, datePrevue:e.target.value}))}
                    style={inlineField}/>
                </div>
                <div>
                  <label style={{ fontSize:11, color:"#888", display:"block", marginBottom:4 }}>Heure prévue *</label>
                  <input type="time" value={planForm.heurePrevue}
                    onChange={e => setPlanForm(f => ({...f, heurePrevue:e.target.value}))}
                    style={inlineField}/>
                </div>
                <div style={{ gridColumn:"span 2" }}>
                  <label style={{ fontSize:11, color:"#888", display:"block", marginBottom:4 }}>Collaborateur *</label>
                  <select value={planForm.techNom}
                    onChange={e => setPlanForm(f => ({...f, techNom:e.target.value}))}
                    style={{ ...inlineField, padding:"9px 12px" }}>
                    <option value="">Choisir…</option>
                    {TECHS.map(t => <option key={t} value={t}>{t}</option>)}
                  </select>
                </div>
              </div>
              {(selected.lignes||[]).length > 0 && (
                <div onClick={() => setPlanForm(f => ({...f, multiJours:!f.multiJours}))}
                  style={{ display:"flex", alignItems:"flex-start", gap:10, margin:"0 0 12px", padding:"10px 12px", borderRadius:8, cursor:"pointer", background:planForm.multiJours?"#fff8f0":"#fafaf8", border:planForm.multiJours?"0.5px solid #e8c9b8":"0.5px solid #e0ddd8" }}>
                  <div style={{ width:18, height:18, borderRadius:5, border:"2px solid #8B6A4E", background:planForm.multiJours?"#8B6A4E":"transparent", display:"flex", alignItems:"center", justifyContent:"center", flexShrink:0, marginTop:1 }}>
                    {planForm.multiJours && <span style={{ color:"white", fontSize:11, fontWeight:"bold" }}>✓</span>}
                  </div>
                  <div>
                    <p style={{ fontSize:12, fontWeight:600, color:"#6b4a31", margin:0 }}>⏳ Chantier sur plusieurs jours — clôture non bloquée</p>
                    <p style={{ fontSize:11, color:"#888", margin:"2px 0 0" }}>Le technicien pourra clôturer ce bon même si des lignes du devis restent à faire.</p>
                  </div>
                </div>
              )}
              {!selected.adresseIntervention && (
                <p style={{ fontSize:11, color:"#c0392b", margin:"0 0 10px" }}>
                  ⚠️ Aucune adresse d'intervention renseignée ci-dessus — le bon sera créé sans adresse.
                </p>
              )}
              <div style={{ display:"flex", gap:8 }}>
                <button onClick={() => setPlanFormOpen(false)} style={{
                  padding:"10px 14px", borderRadius:9, border:"0.5px solid #e0ddd8",
                  background:"white", color:"#888", cursor:"pointer", fontSize:12,
                }}>
                  Annuler
                </button>
                <button
                  onClick={confirmerPlanification}
                  disabled={saving || !planForm.datePrevue || !planForm.heurePrevue || !planForm.techNom}
                  style={{
                    flex:1, padding:"11px", borderRadius:9, border:"none",
                    background:"#35B499", color:"white", cursor:"pointer", fontSize:13, fontWeight:700,
                    opacity:(saving || !planForm.datePrevue || !planForm.heurePrevue || !planForm.techNom) ? 0.4 : 1,
                  }}>
                  {saving ? "Création…" : "✅ Créer le bon"}
                </button>
              </div>
            </div>
          )}
          {selected.statut === "planifié" && (
            <p style={{ color:"#35B499", fontSize:13, fontWeight:700, margin:0, padding:"8px 0" }}>
              ✅ Intervention planifiée
            </p>
          )}
        </div>
      </div>
    );
  }

  /* ── Vue : liste ──────────────────────────────────────────────────────── */

  return (
    <div style={{ padding:20 }}>

      {/* Alerte validés en attente */}
      {stats.valides > 0 && !bureau && (
        <div style={{
          background:"#fff8f0", border:"0.5px solid #e8c9b8",
          borderRadius:10, padding:"12px 16px", marginBottom:16,
          display:"flex", alignItems:"center", gap:12, flexWrap:"wrap",
        }}>
          <span style={{ fontSize:20 }}>⚠️</span>
          <div style={{ flex:1 }}>
            <p style={{ fontSize:13, fontWeight:700, color:"#6b4a31", margin:0 }}>
              {stats.valides} devis validé{stats.valides > 1 ? "s" : ""} à planifier
            </p>
            <p style={{ fontSize:11, color:"#8B6A4E", margin:"2px 0 0" }}>
              Ouvre le devis et clique "Planifier l'intervention".
            </p>
          </div>
          <button onClick={() => setFilter("validé")} style={{
            padding:"8px 14px", borderRadius:8, border:"none",
            background:"#8B6A4E", color:"white", cursor:"pointer",
            fontSize:12, fontWeight:600, flexShrink:0,
          }}>Voir →</button>
        </div>
      )}

      {/* KPIs */}
      <div style={{ display:"grid", gridTemplateColumns:"repeat(3,1fr)", gap:10, marginBottom:20 }}>
        {[
          { label:"Demandes",  val:stats.demandes,  accent:"#5c35b4", f:"demande"  },
          { label:"Validés",   val:stats.valides,   accent:"#8B6A4E", f:"validé"   },
          { label:"Planifiés", val:stats.planifies, accent:"#35B499", f:"planifié" },
        ].map(({ label, val, accent, f }) => (
          <div key={label} onClick={() => setFilter(f)} style={{
            background:"white", borderRadius:10, padding:"13px 15px",
            border: filter === f ? `1.5px solid ${accent}` : "0.5px solid #e0ddd8",
            position:"relative", overflow:"hidden", cursor:"pointer",
          }}>
            <div style={{ position:"absolute", top:0, left:0, right:0, height:3, background:accent }}/>
            <p style={{ fontSize:"9.5px", color:"#888", textTransform:"uppercase", letterSpacing:"0.8px", margin:"0 0 5px", fontWeight:500 }}>{label}</p>
            <p style={{ fontSize:22, fontWeight:700, color:"#1a1a1a", letterSpacing:"-0.5px", margin:0 }}>{val}</p>
          </div>
        ))}
      </div>

      {/* Filtres + Nouveau */}
      <div style={{ display:"flex", gap:6, marginBottom:14, alignItems:"center", flexWrap:"wrap" }}>
        {[["tous","Tous"],["demande","Demandes"],["validé","Validés"],["planifié","Planifiés"]].map(([f,l]) => (
          <button key={f} onClick={() => setFilter(f)} style={{
            padding:"6px 14px", borderRadius:20,
            border: filter === f ? "none" : "0.5px solid #e0ddd8",
            cursor:"pointer", fontSize:12, fontWeight: filter === f ? 600 : 400,
            background: filter === f ? "#35B499" : "white",
            color: filter === f ? "white" : "#555",
          }}>{l}</button>
        ))}
        <button onClick={() => setView("new")} style={{
          marginLeft:"auto", padding:"8px 16px", borderRadius:8, border:"none",
          background:"#35B499", color:"white", cursor:"pointer", fontSize:12, fontWeight:700,
        }}>+ Nouvelle demande</button>
      </div>

      {/* Tableau */}
      {loading ? (
        <p style={{ textAlign:"center", color:"#aaa", padding:"3rem 0" }}>Chargement…</p>
      ) : filtered.length === 0 ? (
        <div style={{ background:"white", borderRadius:10, border:"0.5px solid #e0ddd8", padding:"32px", textAlign:"center", color:"#aaa", fontSize:13 }}>
          Aucune entrée pour ce filtre.
        </div>
      ) : (
        <div style={{ background:"white", borderRadius:10, border:"0.5px solid #e0ddd8", overflow:"hidden" }}>
          <div style={{ overflowX:"auto", WebkitOverflowScrolling:"touch" }}>
            <table style={{ width:"100%", borderCollapse:"collapse", fontSize:12, minWidth:560 }}>
              <thead>
                <tr style={{ borderBottom:"0.5px solid #e8e5e0" }}>
                  {["Contact","Type","Source","N° devis",...(bureau ? [] : ["Montant"]),"Statut",""].map(h => (
                    <th key={h} style={{
                      textAlign:"left", fontSize:"9.5px", fontWeight:500, color:"#888",
                      textTransform:"uppercase", letterSpacing:"0.8px",
                      padding:"8px 12px", whiteSpace:"nowrap", background:"white",
                    }}>{h}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {filtered.map(d => (
                  <tr key={d.id} onClick={() => openDetail(d)}
                    style={{ borderBottom:"0.5px solid #f0ede8", cursor:"pointer" }}>
                    <td style={{ padding:"10px 12px" }}>
                      {d.clientSociete && (
                        <span style={{ display:"block", fontSize:10, color:"#35B499", fontWeight:600 }}>{d.clientSociete}</span>
                      )}
                      <span style={{ fontWeight:500 }}>{d.clientNom}</span>
                      <span style={{ display:"block", fontSize:10, color:"#888" }}>{d.clientTel || "—"}</span>
                    </td>
                    <td style={{ padding:"10px 12px", fontSize:11, color:"#555", maxWidth:130, overflow:"hidden", textOverflow:"ellipsis", whiteSpace:"nowrap" }}>
                      {d.type}
                    </td>
                    <td style={{ padding:"10px 12px", fontSize:11, color:"#888" }}>
                      {d.source || "—"}
                    </td>
                    <td style={{ padding:"10px 12px", fontSize:11, color:"#888" }}>
                      {d.numDevis || "—"}
                    </td>
                    {!bureau && (
                      <td style={{ padding:"10px 12px", fontSize:12, fontWeight:600, whiteSpace:"nowrap", color: d.montant ? "#35B499" : "#ccc" }}>
                        {d.montant ? parseFloat(d.montant).toFixed(2) + " €" : "—"}
                      </td>
                    )}
                    <td style={{ padding:"10px 12px" }}>
                      <StatutBadge s={d.statut}/>
                    </td>
                    <td style={{ padding:"10px 12px", whiteSpace:"nowrap" }}
                      onClick={e => e.stopPropagation()}>
                      {d.statut === "demande" && (
                        <button onClick={() => copierMessageWA(d)} style={{
                          fontSize:10, padding:"4px 9px", borderRadius:6,
                          border: copiedId === d.id ? "0.5px solid #35B499" : "0.5px solid #a0d8b0",
                          background: copiedId === d.id ? "#35B499" : "#e8f9ee",
                          color: copiedId === d.id ? "white" : "#1a7a45",
                          cursor:"pointer", fontWeight:600, transition:"all .15s",
                        }}>{copiedId === d.id ? "✅ Copié" : "📋 Copier"}</button>
                      )}
                      {d.statut === "validé" && !bureau && (
                        <button onClick={() => startPlanification(d)} style={{
                          fontSize:10, padding:"4px 10px", borderRadius:6, border:"none",
                          background:"#35B499", color:"white", cursor:"pointer", fontWeight:700,
                        }}>Planifier →</button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
}
