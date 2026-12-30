import React, { useState, useEffect, lazy, Suspense } from "react";
import { db } from "../firebase";
import {
  collection, addDoc, getDocs, query, orderBy,
  Timestamp, doc, updateDoc, deleteDoc,
} from "firebase/firestore";
import logoBase64 from "../logoBase64";
import ContratModule from "./ContratModule";
import CarburantModule from "./CarburantModule";
import TachesModule from "./TachesModule";
import PlanningDashboard from "./PlanningDashboard";
import DevisModule from "./DevisModule";
import PrestationsEditor from "./PrestationsEditor";
import { suivreAValider } from "../materiel/donnees";

// Pointage (RH) et Matériel : chargés seulement à l'ouverture du menu
const PointageAdmin = lazy(() => import("./PointageAdmin"));
const MaterielEspace = lazy(() => import("./materiel/MaterielEspace"));
// Si le fichier d'un de ces menus ne se charge pas (nouvelle version en ligne, pas de réseau) ou si
// l'écran plante, seul ce menu affiche un message : le reste de l'admin reste utilisable. lazy
// garde l'échec en mémoire : il faut recharger la page.
class GardePointage extends React.Component {
  state = { plante: false };
  static getDerivedStateFromError() { return { plante: true }; }
  componentDidCatch(e) { console.warn("Menu admin :", e); }
  render() {
    if (!this.state.plante) return this.props.children;
    return (
      <div className="ca-empty">
        Cette page n'a pas pu se charger : recharge l'application.{" "}
        <button type="button" onClick={() => window.location.reload()} style={{marginLeft:8,padding:"6px 12px",borderRadius:8,border:"0.5px solid #ccc",background:"white",cursor:"pointer"}}>Recharger</button>
      </div>
    );
  }
}

const TYPES = [
  "Désinsectisation", "Dératisation", "Traitement anti-termites",
  "Traitement anti-chauves-souris", "Désinfection", "Étanchéité / Toiture",
];
// ── Entreprises : Cocon+ par défaut, Termit'iles en bleu ──
const TERMITILES = "Termit'iles";
const TERMITILES_BLUE = "#2E6FD8";
const TERMITILES_BG = "rgba(46,111,216,0.08)";
const isTermitiles = (b) => b?.entreprise === TERMITILES;
const DRIVE_WEBHOOK = "https://script.google.com/macros/s/AKfycbza4QR7FaxPNlYv_cFeOEhoRJfKX_HQzH2NSaKsX-lSZNZSMb-_ikfUKxzUZeb5S0J1/exec";
const EMPTY_FORM = {
  clientSociete:"",clientNom:"",clientPrenom:"",clientTel:"",clientEmail:"",
  adresseFacturation:"",adresseIntervention:"",demandeClient:"",numDevis:"",signataire:"",
  types:[],datePrevue:"",heurePrevue:"",techId:"",numVisite:"1",montantFacture:"",
  prestations:[],prestationsNonBloquantes:false,
};

const SCOPED_CSS = `
.ca-root{display:flex!important;height:100vh!important;overflow:hidden!important;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif!important;background:#f0ede8!important}
.ca-sidebar{width:210px!important;min-width:210px!important;background:#111d1b!important;display:flex!important;flex-direction:column!important;height:100vh!important;overflow-y:auto!important;flex-shrink:0!important;z-index:200!important;transition:transform .25s ease!important}
.ca-sidebar-overlay{display:none;position:fixed;inset:0;background:rgba(0,0,0,0.45);z-index:190}
.ca-logo-area{padding:20px 18px 16px!important;border-bottom:0.5px solid rgba(255,255,255,0.07)!important}
.ca-logo-mark{font-size:22px!important;font-weight:700!important;color:#35B499!important;letter-spacing:-0.5px!important;line-height:1!important;margin:0!important}
.ca-logo-sub{font-size:9px!important;color:rgba(255,255,255,0.28)!important;letter-spacing:2px!important;text-transform:uppercase!important;margin-top:3px!important}
.ca-nav{flex:1!important;padding:10px 0!important}
.ca-nav-sec{font-size:9px!important;color:rgba(255,255,255,0.22)!important;letter-spacing:1.8px!important;text-transform:uppercase!important;padding:14px 18px 5px!important}
.ca-nav-item{display:flex!important;align-items:center!important;gap:9px!important;padding:9px 18px!important;font-size:12px!important;cursor:pointer!important;position:relative!important;color:rgba(255,255,255,0.42)!important;background:transparent!important;border:none!important;width:100%!important;text-align:left!important;box-shadow:none!important;border-radius:0!important;transition:color .15s!important}
.ca-nav-item:hover{color:rgba(255,255,255,0.7)!important;background:rgba(255,255,255,0.04)!important}
.ca-nav-item.active{color:white!important;background:rgba(53,180,153,0.12)!important}
.ca-nav-bar{position:absolute!important;left:0!important;top:2px!important;bottom:2px!important;width:2.5px!important;background:#35B499!important;border-radius:0 2px 2px 0!important}
.ca-nav-pip{width:5px!important;height:5px!important;border-radius:50%!important;flex-shrink:0!important}
.ca-nav-badge{margin-left:auto!important;background:#35B499!important;color:white!important;font-size:9px!important;font-weight:600!important;padding:1px 7px!important;border-radius:20px!important}
.ca-user-area{padding:12px 18px!important;border-top:0.5px solid rgba(255,255,255,0.07)!important;display:flex!important;align-items:center!important;gap:8px!important}
.ca-avatar{width:28px!important;height:28px!important;border-radius:50%!important;background:#8B6A4E!important;display:flex!important;align-items:center!important;justify-content:center!important;font-size:10px!important;color:white!important;font-weight:600!important;flex-shrink:0!important}
.ca-user-name{font-size:11px!important;color:rgba(255,255,255,0.65)!important;font-weight:500!important;margin:0!important}
.ca-user-role{font-size:9px!important;color:rgba(255,255,255,0.3)!important;margin:0!important}
.ca-main{flex:1!important;display:flex!important;flex-direction:column!important;overflow:hidden!important;min-width:0!important}
.ca-topbar{height:48px!important;min-height:48px!important;background:white!important;border-bottom:0.5px solid #e0ddd8!important;display:flex!important;align-items:center!important;padding:0 16px!important;gap:0!important;flex-shrink:0!important;box-shadow:none!important}
.ca-hamburger{display:none;background:none;border:none;cursor:pointer;padding:6px;color:#1a1a1a;font-size:20px;margin-right:8px;flex-shrink:0}
.ca-topbar-title{font-size:14px!important;font-weight:600!important;color:#1a1a1a!important;margin:0!important;flex-shrink:0!important}
.ca-period-tabs{display:flex!important;gap:2px!important;margin-left:20px!important}
.ca-period-tab{font-size:12px!important;padding:5px 14px!important;border-radius:20px!important;cursor:pointer!important;color:#888!important;background:transparent!important;border:none!important;box-shadow:none!important;font-weight:400!important}
.ca-period-tab.active{background:#35B499!important;color:white!important;font-weight:500!important}
.ca-topbar-actions{margin-left:auto!important;display:flex!important;gap:8px!important;align-items:center!important}
.ca-btn{font-size:11px!important;padding:7px 14px!important;border-radius:8px!important;cursor:pointer!important;font-weight:500!important;border:none!important;line-height:1!important}
.ca-btn.teal{background:#35B499!important;color:white!important}
.ca-btn.outline{background:transparent!important;border:0.5px solid #ccc!important;color:#333!important}
.ca-btn.drive{background:#e8f5f3!important;color:#1f7a6e!important;border:0.5px solid #2a9d8f!important}
.ca-content{flex:1!important;overflow-y:auto!important;padding:20px 20px!important}
.ca-kpi-row{display:grid!important;gap:10px!important}
.ca-kpi{background:white!important;border-radius:10px!important;padding:13px 15px!important;border:0.5px solid #e0ddd8!important;position:relative!important;overflow:hidden!important;cursor:pointer!important}
.ca-kpi:hover{box-shadow:0 2px 12px rgba(0,0,0,0.07)!important}
.ca-kpi-accent{position:absolute!important;top:0!important;left:0!important;right:0!important;height:3px!important}
.ca-kpi-label{font-size:9.5px!important;color:#888!important;text-transform:uppercase!important;letter-spacing:0.8px!important;margin:0 0 6px!important;font-weight:500!important}
.ca-kpi-val{font-size:22px!important;font-weight:700!important;color:#1a1a1a!important;letter-spacing:-0.5px!important;margin:0!important;line-height:1.1!important}
.ca-actions{display:flex!important;gap:8px!important;margin-bottom:16px!important;flex-wrap:wrap!important}
.ca-panel{background:white!important;border-radius:10px!important;border:0.5px solid #e0ddd8!important;overflow:hidden!important;margin-bottom:14px!important}
.ca-panel-head{padding:11px 14px!important;border-bottom:0.5px solid #e8e5e0!important;display:flex!important;align-items:center!important;gap:8px!important;flex-wrap:wrap!important}
.ca-panel-title{font-size:12px!important;font-weight:600!important;color:#1a1a1a!important;margin:0!important}
.ca-panel-count{font-size:11px!important;color:#888!important;margin-left:auto!important}
.ca-table-wrap{overflow-x:auto!important;-webkit-overflow-scrolling:touch!important}
.ca-table{width:100%!important;border-collapse:collapse!important;font-size:12px!important;min-width:600px!important}
.ca-table th{text-align:left!important;font-size:9.5px!important;font-weight:500!important;color:#888!important;text-transform:uppercase!important;letter-spacing:0.8px!important;padding:8px 12px!important;border-bottom:0.5px solid #e8e5e0!important;white-space:nowrap!important;background:white!important}
.ca-table td{padding:9px 12px!important;border-bottom:0.5px solid #f0ede8!important;color:#1a1a1a!important;vertical-align:middle!important}
.ca-table tr:last-child td{border-bottom:none!important}
.ca-table tr:hover td{background:#fafaf8!important;cursor:pointer!important}
.ca-ref{font-size:11px!important;color:#35B499!important;font-weight:600!important}
.ca-ref.termitiles{color:#2E6FD8!important}
.ca-table tr.termitiles td{background:rgba(46,111,216,0.06)!important}
.ca-table tr.termitiles td:first-child{box-shadow:inset 3px 0 0 #2E6FD8!important}
.ca-ent-tag{display:inline-block!important;font-size:9px!important;font-weight:700!important;padding:1px 7px!important;border-radius:20px!important;background:#2E6FD8!important;color:white!important;white-space:nowrap!important}
.ca-badge{font-size:10px!important;font-weight:500!important;padding:3px 9px!important;border-radius:20px!important;white-space:nowrap!important;display:inline-block!important}
.ca-badge.planifie{background:#e1f5ee!important;color:#0e6b50!important}
.ca-badge.encours{background:#f5e8d8!important;color:#6b4a31!important}
.ca-badge.termine{background:#35B499!important;color:white!important}
.ca-btn-pdf{font-size:10px!important;padding:4px 10px!important;border-radius:6px!important;cursor:pointer!important;background:#e1f5ee!important;color:#0e6b50!important;border:0.5px solid #a0dece!important;font-weight:500!important;margin-right:4px!important}
.ca-btn-wa{font-size:10px!important;padding:4px 10px!important;border-radius:6px!important;cursor:pointer!important;background:#e8f9ee!important;color:#1a7a45!important;border:0.5px solid #a0d8b0!important;font-weight:500!important}
.ca-empty{padding:20px 14px!important;font-size:13px!important;color:#aaa!important;text-align:center!important}
.ca-msg{background:#e8f5f3!important;color:#1a7a65!important;padding:10px 16px!important;font-size:13px!important;font-weight:500!important;border-bottom:0.5px solid #b2ddd5!important}
.ca-form-zone{padding:16px!important;overflow-y:auto!important;flex:1!important}
.ca-drive-progress{margin-bottom:16px!important;padding:12px 16px!important;background:#e8f5f3!important;border-radius:10px!important;border:1px solid #2a9d8f!important}

/* ── RESPONSIVE TABLETTE (≤900px) ── */
@media (max-width:900px){
  .ca-sidebar{position:fixed!important;left:0!important;top:0!important;bottom:0!important;transform:translateX(-100%)!important;z-index:200!important}
  .ca-sidebar.open{transform:translateX(0)!important}
  .ca-sidebar-overlay.open{display:block!important}
  .ca-hamburger{display:flex!important;align-items:center!important;justify-content:center!important}
  .ca-period-tabs{display:none!important}
  .ca-topbar-title{font-size:13px!important}
  .ca-content{padding:14px!important}
  .ca-kpi-row{grid-template-columns:repeat(2,1fr)!important}
  .ca-actions .ca-btn.drive{display:none!important}
  .ca-form-zone{padding:12px!important}
}

/* ── RESPONSIVE MOBILE (≤600px) ── */
@media (max-width:600px){
  .ca-content{padding:10px!important}
  .ca-kpi-row{grid-template-columns:repeat(2,1fr)!important}
  .ca-kpi-val{font-size:18px!important}
  .ca-topbar{padding:0 10px!important;height:44px!important}
  .ca-actions{gap:6px!important}
  .ca-btn{font-size:10px!important;padding:6px 10px!important}
  .ca-panel-head{padding:9px 12px!important}
  .ca-form-zone{padding:10px!important}
}
`;

const scBadge=(s)=>s==="planifié"?"planifie":s==="en cours"?"encours":s==="terminé"?"termine":"";
const fmt=(ts)=>ts?new Date(ts.toDate()).toLocaleString("fr-FR"):"—";
const calcDuree=(a,f)=>{if(!a||!f)return"—";const d=f.toDate()-a.toDate();const h=Math.floor(d/3600000),m=Math.floor((d%3600000)/60000);return h>0?h+"h"+m.toString().padStart(2,"0"):m+" min";};
const fmtDate=(str)=>str?new Date(str+"T00:00:00").toLocaleDateString("fr-FR",{weekday:"short",day:"numeric",month:"short"}):"—";

export default function AdminDashboard({ user, onLogout, profil = null }) {
  const [bons,setBons]=useState([]);
  const [view,setView]=useState("dashboard");
  const [materielVu,setMaterielVu]=useState(false);   // Matériel déjà ouvert une fois : gardé en place, un bon en cours de saisie n'est pas perdu
  const [selected,setSelected]=useState(null);
  const [search,setSearch]=useState("");
  const [filter,setFilter]=useState("");
  const [confirmDelete,setConfirmDelete]=useState(false);
  const [editMode,setEditMode]=useState(false);
  const [editForm,setEditForm]=useState({});
  const [saving,setSaving]=useState(false);
  const [msg,setMsg]=useState("");
  const [driveProgress,setDriveProgress]=useState(null);
  const [driveSending,setDriveSending]=useState(false);
  const [period,setPeriod]=useState("jour");
  const [form,setForm]=useState({...EMPTY_FORM});
  const [taches,setTaches]=useState([]);
  const [contrats,setContrats]=useState([]);
  const [devis,setDevis]=useState([]);
  const [sidebarOpen,setSidebarOpen]=useState(false);
  // Édition rapide du n° de devis et du montant, possible sur tout bon (même terminé)
  const [factEdit,setFactEdit]=useState(null);
  useEffect(()=>{setFactEdit(null);},[selected?.id,editMode]);
  const today=new Date().toLocaleDateString("fr-CA",{timeZone:"America/Martinique"});

  useEffect(()=>{
    const id="ca-scoped-styles";
    if(!document.getElementById(id)){const el=document.createElement("style");el.id=id;el.textContent=SCOPED_CSS;document.head.appendChild(el);}
  },[]);
  // Bons de commande de matériel à valider (pastille du menu) ; rien si la lecture est refusée
  const [aValider,setAValider]=useState(0);
  useEffect(()=>suivreAValider(db)(l=>setAValider(l.length),()=>setAValider(0)),[]);
  useEffect(()=>{fetchBons();fetchTachesHome();fetchContratsHome();fetchDevisHome();},[]);

  const fetchBons=async()=>{const q=query(collection(db,"bons"),orderBy("createdAt","desc"));const snap=await getDocs(q);setBons(snap.docs.map(d=>({id:d.id,...d.data()})));};
  const fetchTachesHome = async () => {
    try {
      const snap = await getDocs(collection(db, "taches"));
      const all  = snap.docs.map(d => ({ id: d.id, ...d.data() }));
      setTaches(all);
    } catch(e) {}
  };

  const fetchContratsHome = async () => {
    try {
      const snap = await getDocs(collection(db, "contrats"));
      const all  = snap.docs.map(d => ({ id: d.id, ...d.data() }));
      setContrats(all);
    } catch(e) {}
  };

  const fetchDevisHome = async () => {
    try {
      const snap = await getDocs(collection(db, "devis"));
      const all  = snap.docs.map(d => ({ id: d.id, ...d.data() }));
      setDevis(all);
    } catch(e) {}
  };

  const refNum=()=>"INT-"+Date.now().toString().slice(-6);
  const flashMsg=(t)=>{setMsg(t);setTimeout(()=>setMsg(""),4000);};

  const createBon=async(e)=>{
    e.preventDefault();if(!form.types.length){alert("Sélectionnez au moins un type");return;}
    setSaving(true);
    try{
      await addDoc(collection(db,"bons"),{
        clientSociete:form.clientSociete||"",clientNom:form.clientNom,clientPrenom:form.clientPrenom,
        clientTel:form.clientTel,clientEmail:form.clientEmail,
        adresseFacturation:form.adresseFacturation,adresseIntervention:form.adresseIntervention,
        clientAdresse:form.adresseIntervention,demandeClient:form.demandeClient,
        numDevis:form.numDevis,signataire:form.signataire||"",
        types:form.types,type:form.types.join(", "),
        datePrevue:form.datePrevue,heurePrevue:form.heurePrevue,techNom:form.techId,
        ref:form.numDevis?"INT-"+form.numDevis.replace(/\D/g,"").slice(-5):refNum(),
        statut:"planifié",createdAt:Timestamp.now(),createdBy:user?.uid||"",
        heureArrivee:null,heureFin:null,obsCocon:"",obsClient:"",
        signatureTech:null,signatureClient:null,emailEnvoye:false,
        montantFacture:form.montantFacture?parseFloat(form.montantFacture):null,
        numVisite:form.numVisite||"1",
        prestations:(form.prestations||[]).filter(p=>p.label.trim()),
        prestationsNonBloquantes:!!form.prestationsNonBloquantes,
      });
      await fetchBons();setForm({...EMPTY_FORM});flashMsg("✅ Bon créé !");setView("dashboard");
    }catch(err){alert("Erreur : "+(err?.message||JSON.stringify(err)));}
    finally{setSaving(false);}
  };

  const deleteBon=async()=>{await deleteDoc(doc(db,"bons",selected.id));setConfirmDelete(false);setSelected(null);setView("list");fetchBons();};

  const terminerBon=async()=>{
    if(!selected) return;
    setSaving(true);
    const now=Timestamp.now();
    await updateDoc(doc(db,"bons",selected.id),{
      heureFin:now,
      statut:"terminé",
      // Pas d'email - terminé par admin
    });
    const updated={...selected,heureFin:now,statut:"terminé"};
    setSelected(updated);
    await fetchBons();
    setSaving(false);
    flashMsg("✅ Bon terminé par l'admin.");
  };

  const saveFact=async()=>{
    if(!selected||!factEdit) return;
    const num=(factEdit.numDevis||"").trim();
    // « 1 219,97 », « 1.219,97 », « 609,99 » ou « 609.99 » → nombre ; tout autre texte est refusé
    let raw=String(factEdit.montantFacture??"").replace(/[\s\u00a0\u202f]/g,"");
    if(raw.includes(",")) raw=raw.replace(/\./g,"").replace(",",".");
    if(raw!==""&&!/^\d+(\.\d{1,2})?$/.test(raw)){flashMsg("⚠️ Montant invalide");return;}
    const montant=raw===""?null:Number(raw);
    setSaving(true);
    try{
      await updateDoc(doc(db,"bons",selected.id),{numDevis:num,montantFacture:montant});
      setSelected({...selected,numDevis:num,montantFacture:montant});
      setFactEdit(null);
      await fetchBons();
      flashMsg("✅ N° devis et montant enregistrés");
    }catch(e){flashMsg("⚠️ Enregistrement impossible");}
    setSaving(false);
  };

  // Admin : cocher / décocher une prestation sur un bon déjà terminé (ex. clôture faite côté admin)
  const togglePrestationAdmin=async(idx)=>{
    if(!selected||selected.statut!=="terminé"||saving) return;
    const next=(selected.prestations||[]).map((p,i)=>i===idx?{...p,done:!p.done,nonRealise:false,motif:""}:p);
    setSaving(true);
    try{
      await updateDoc(doc(db,"bons",selected.id),{prestations:next});
      setSelected({...selected,prestations:next});
      await fetchBons();
    }catch(e){flashMsg("⚠️ Enregistrement impossible");}
    setSaving(false);
  };

  const saveEdit=async()=>{
    setSaving(true);
    await updateDoc(doc(db,"bons",selected.id),{
      clientSociete:editForm.clientSociete||"",clientNom:editForm.clientNom,clientPrenom:editForm.clientPrenom,
      clientTel:editForm.clientTel,clientEmail:editForm.clientEmail,
      adresseFacturation:editForm.adresseFacturation,adresseIntervention:editForm.adresseIntervention,
      clientAdresse:editForm.adresseIntervention,demandeClient:editForm.demandeClient,
      numDevis:editForm.numDevis,signataire:editForm.signataire||"",
      datePrevue:editForm.datePrevue,heurePrevue:editForm.heurePrevue,techNom:editForm.techId,
      types:editForm.types,type:editForm.types.join(", "),
      prestations:(editForm.prestations||[]).filter(p=>p.label.trim()),
      prestationsNonBloquantes:!!editForm.prestationsNonBloquantes,
    });
    setSelected({...selected,...editForm,techNom:editForm.techId,type:editForm.types.join(", "),prestations:(editForm.prestations||[]).filter(p=>p.label.trim()),prestationsNonBloquantes:!!editForm.prestationsNonBloquantes});
    setEditMode(false);fetchBons();setSaving(false);
  };

  const sendBonsToDrive=async()=>{
    const aEnvoyer=bons.filter(b=>b.statut==="terminé"&&!b.driveEnvoye);
    if(!aEnvoyer.length){alert("Tous les bons terminés ont déjà été envoyés !");return;}
    setDriveSending(true);setDriveProgress({total:aEnvoyer.length,done:0,errors:0});
    let done=0,errors=0;
    for(const bon of aEnvoyer){
      try{
        const uri=await downloadPDF(bon,false);
        const nom=(bon.ref+"_"+bon.clientNom+"_"+bon.datePrevue+".pdf").replace(/\s+/g,"_").replace(/[^a-zA-Z0-9_\-.]/g,"");
        await fetch(DRIVE_WEBHOOK,{method:"POST",mode:"no-cors",headers:{"Content-Type":"text/plain"},body:JSON.stringify({pdf:uri.split(",")[1],nom})});
        await updateDoc(doc(db,"bons",bon.id),{driveEnvoye:true});done++;
      }catch(e){errors++;}
      setDriveProgress({total:aEnvoyer.length,done:done+errors,errors});
    }
    await fetchBons();setDriveSending(false);setDriveProgress(null);
    flashMsg(errors===0?`✅ ${done} bon(s) envoyé(s) vers Drive !`:`⚠️ ${done} envoyé(s), ${errors} erreur(s)`);
  };

  const downloadPDF=async(bon,autoSave=true)=>{
    const{jsPDF}=await import("jspdf");const p=new jsPDF({orientation:"portrait",unit:"mm",format:"a4"});
    const W=210,ml=15,mr=195;
    try{p.addImage(logoBase64,"PNG",ml,5,28,22);}catch(e){}
    p.setFillColor(53,180,153);p.rect(45,0,W-45,28,"F");
    p.setTextColor(255,255,255);p.setFontSize(16);p.setFont("helvetica","bold");p.text("BON D'INTERVENTION",50,12);
    p.setFontSize(9);p.setFont("helvetica","normal");
    p.text("Cocon+ — 0596 73 66 66 | www.cocon-plus.fr",50,20);
    p.text("N° "+bon.ref,mr,12,{align:"right"});p.text("Le "+new Date().toLocaleDateString("fr-FR"),mr,20,{align:"right"});
    let y=35;
    const sec=(t)=>{p.setTextColor(53,180,153);p.setFontSize(9);p.setFont("helvetica","bold");p.text(t,ml,y);y+=3;p.setDrawColor(53,180,153);p.line(ml,y,mr,y);y+=5;p.setTextColor(60,60,60);p.setFont("helvetica","normal");p.setFontSize(10);};
    const row=(l,v)=>{if(y>260){p.addPage();y=20;}p.text(l+" : "+(v||"—"),ml,y);y+=6;};
    sec("INFORMATIONS");row("Référence",bon.ref);if(bon.numDevis)row("N° Devis",bon.numDevis);if(bon.numVisite)row("N° Visite",bon.numVisite);row("Collaborateur",bon.techNom);y+=2;
    sec("CLIENT");if(bon.clientSociete)row("Société",bon.clientSociete);row("Nom",bon.clientNom+" "+bon.clientPrenom);row("Téléphone",bon.clientTel);row("Email",bon.clientEmail);
    if(bon.adresseFacturation)row("Adresse facturation",bon.adresseFacturation);row("Adresse intervention",bon.adresseIntervention||bon.clientAdresse);y+=2;
    if(bon.demandeClient){sec("DEMANDE CLIENT");const d=p.splitTextToSize(bon.demandeClient,175);p.text(d,ml,y);y+=d.length*5+5;}
    if((bon.prestations||[]).length){
      sec("PRESTATIONS");
      bon.prestations.forEach(pr=>{
        if(y>250){p.addPage();y=20;}
        const mark=pr.done?"[X]":pr.nonRealise?"[!]":"[ ]";
        const txt=p.splitTextToSize(mark+" "+pr.label+(pr.nonRealise?" — NON RÉALISÉ"+(pr.motif?" : "+pr.motif:""):""),175);
        if(pr.nonRealise)p.setTextColor(192,57,43);
        p.text(txt,ml,y);y+=txt.length*5+1;
        if(pr.nonRealise)p.setTextColor(60,60,60);
      });
      const nbOk=bon.prestations.filter(pr=>pr.done).length;
      p.setFontSize(9);p.setTextColor(53,180,153);
      p.text(nbOk+"/"+bon.prestations.length+" prestation(s) réalisée(s)"+(bon.prestationsNonBloquantes&&nbOk<bon.prestations.length?" — chantier multi-jours, solde reporté":""),ml,y);
      p.setFontSize(10);p.setTextColor(60,60,60);y+=7;
    }
    sec("INTERVENTION");row("Type",bon.type);row("Prévu le",bon.datePrevue+" à "+bon.heurePrevue);
    row("Arrivée réelle",fmt(bon.heureArrivee));
    if(bon.geoArrivee)row("Position arrivée",`Lat:${bon.geoArrivee.lat?.toFixed(5)},Lng:${bon.geoArrivee.lng?.toFixed(5)}`);y+=2;
    if(y>235){p.addPage();y=20;}
    sec("COMPTE RENDU");const oC=p.splitTextToSize("Cocon+ : "+(bon.obsCocon||"—"),175);p.text(oC,ml,y);y+=oC.length*5+3;
    const oCl=p.splitTextToSize("Client : "+(bon.obsClient||"—"),175);p.text(oCl,ml,y);y+=oCl.length*5+5;
    if(y>235){p.addPage();y=20;}
    sec("SIGNATURES");p.setFontSize(9);p.text("Collaborateur",ml,y);p.text("Client",ml+90,y);y+=3;
    if(bon.signatureTech){try{p.addImage(bon.signatureTech,"PNG",ml,y,80,30);}catch(e){}}else{p.setDrawColor(200,200,200);p.rect(ml,y,80,30);}
    if(bon.signatureClient){try{p.addImage(bon.signatureClient,"PNG",ml+90,y,80,30);}catch(e){}}else{p.setDrawColor(200,200,200);p.rect(ml+90,y,80,30);}
    p.setFontSize(8);p.setTextColor(150,150,150);p.text("Cocon Plus SARL — Berges de Kerlys, 97200 Fort-de-France — SIRET : 47756829900028",W/2,285,{align:"center"});
    const nom=(bon.ref+"_"+(bon.clientSociete||bon.clientNom+"_"+bon.clientPrenom)+"_"+(bon.datePrevue||"")+".pdf").replace(/\s+/g,"_").replace(/[^a-zA-Z0-9_\-.]/g,"");
    if(autoSave)p.save(nom);return p.output("datauristring");
  };

  const demanderAvis=(bon)=>{
    const prenom=bon.clientPrenom||bon.clientNom||"client";
    const typeMinuscule=bon.type?bon.type.charAt(0).toLowerCase()+bon.type.slice(1):"intervention";
    const raw=(bon.clientTel||"").replace(/\s/g,"");
    const tel=raw.startsWith("+")?raw.slice(1):raw.startsWith("0696")?"596"+raw.slice(1):"596"+raw.slice(1);
    window.open(`https://web.whatsapp.com/send?phone=${tel}&text=${encodeURIComponent(`🌿 Bonjour ${prenom},\n\nNous venons de réaliser votre ${typeMinuscule} et espérons que tout s'est bien passé !\n\nUn avis Google nous aiderait beaucoup 🙏\n👉 https://g.page/r/CcTWB8zHSCPzEAE/review\n\nMerci pour votre confiance,\nCocon Plus SARL`)}`,"_blank");
  };

  const stats={
    planifie:bons.filter(b=>b.statut==="planifié").length,
    enCours:bons.filter(b=>b.statut==="en cours").length,
    termine:bons.filter(b=>b.statut==="terminé").length,
    aujourdhui:bons.filter(b=>b.datePrevue===today).length,
    semaine:bons.filter(b=>{const now=new Date(),s=new Date(now);s.setDate(now.getDate()-now.getDay());const e=new Date(s);e.setDate(s.getDate()+6);return new Date(b.datePrevue)>=s&&new Date(b.datePrevue)<=e;}).length,
  };

  const filteredBons=bons.filter(b=>{
    const q=search.toLowerCase();
    const ms=!q||(b.clientNom+" "+b.clientPrenom).toLowerCase().includes(q)||b.ref?.toLowerCase().includes(q)||b.numDevis?.toLowerCase().includes(q)||b.type?.toLowerCase().includes(q)||b.techNom?.toLowerCase().includes(q)||b.statut?.toLowerCase().includes(q)||(b.entreprise||"cocon+").toLowerCase().includes(q);
    const now=new Date(),s=new Date(now);s.setDate(now.getDate()-now.getDay());const e=new Date(s);e.setDate(s.getDate()+6);
    const mf=!filter||(filter==="planifié"&&b.statut==="planifié")||(filter==="en cours"&&b.statut==="en cours")||(filter==="terminé"&&b.statut==="terminé")||(filter==="aujourdhui"&&b.datePrevue===today)||(filter==="semaine"&&new Date(b.datePrevue)>=s&&new Date(b.datePrevue)<=e);
    return ms&&mf;
  });

  const BonsTable=({data,showDate=false})=>(
    <div className="ca-table-wrap">
      <table className="ca-table">
        <thead><tr><th>Réf.</th>{showDate&&<th>Date</th>}<th>Client</th><th>Type</th><th>Heure</th><th>Collaborateur</th><th>Montant</th><th>Statut</th><th></th></tr></thead>
        <tbody>
          {data.map(b=>(
            <tr key={b.id} className={isTermitiles(b)?"termitiles":""} onClick={()=>{setSelected(b);setView("detail");}}>
              <td><span className={`ca-ref${isTermitiles(b)?" termitiles":""}`}>{b.ref}</span>{isTermitiles(b)&&<span className="ca-ent-tag" style={{display:"block",width:"fit-content",marginTop:3}}>Termit'iles</span>}</td>
              {showDate&&<td style={{fontSize:11,color:"#888",whiteSpace:"nowrap"}}>{fmtDate(b.datePrevue)}</td>}
              <td>{b.clientSociete&&<span style={{display:"block",fontSize:10,color:"#35B499",fontWeight:600}}>{b.clientSociete}</span>}<span style={{fontWeight:500}}>{b.clientNom} {b.clientPrenom}</span><span style={{display:"block",fontSize:10,color:"#888"}}>{b.clientTel}</span></td>
              <td style={{fontSize:11,color:"#555"}}>{b.type}{(b.prestations||[]).length>0&&<span style={{display:"block",fontSize:10,fontWeight:600,marginTop:2,color:b.prestations.some(p=>p.nonRealise)?"#c0392b":b.prestations.every(p=>p.done)?"#35B499":"#8B6A4E"}}>📋 {b.prestations.filter(p=>p.done).length}/{b.prestations.length}{b.prestations.some(p=>p.nonRealise)?" ⚠️":""}</span>}</td>
              <td style={{fontSize:12,whiteSpace:"nowrap"}}>{b.heurePrevue}</td>
              <td style={{fontSize:12}}>{b.techNom}</td>
              <td style={{fontSize:12,fontWeight:500,color:b.montantFacture?"#35B499":"#ccc"}}>{b.montantFacture?parseFloat(b.montantFacture).toFixed(2)+" €":"—"}</td>
              <td><span className={`ca-badge ${scBadge(b.statut)}`}>{b.statut}</span></td>
              <td onClick={e=>e.stopPropagation()} style={{whiteSpace:"nowrap"}}>
                {b.statut==="terminé"&&<><button className="ca-btn-pdf" onClick={()=>downloadPDF(b)}>PDF</button>{b.clientTel&&<button className="ca-btn-wa" onClick={()=>demanderAvis(b)}>WA</button>}</>}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );

  const isInterventionView=["list","new","detail"].includes(view);

  const navigate=(v)=>{ setView(v); setSidebarOpen(false); if(v==="materiel") setMaterielVu(true); };

  const renderContent=()=>{
    if(view==="contrats") return <div style={{flex:1,overflow:"auto"}}><ContratModule/></div>;
    if(view==="carburant") return <div style={{flex:1,overflow:"auto"}}><CarburantModule user={user}/></div>;
    if(view==="taches") return <div style={{flex:1,overflow:"auto"}}><TachesModule/></div>;
    if(view==="planning") return <div style={{flex:1,overflow:"auto"}}><PlanningDashboard user={user} isAdmin={true}/></div>;
    if(view==="materiel") return null;   // affiché plus bas
    if(view==="pointage") return <div style={{flex:1,overflow:"auto"}}><GardePointage key="pointage"><Suspense fallback={<div className="ca-empty">Chargement…</div>}><PointageAdmin user={user}/></Suspense></GardePointage></div>;
    if(view==="devis") return <div style={{flex:1,overflow:"auto"}}><DevisModule onPlanifier={()=>{fetchBons();fetchDevisHome();flashMsg("✅ Bon d'intervention créé depuis le devis !");}}/></div>;

    if(view==="new") return(
      <div className="ca-form-zone">
        <div style={{display:"flex",alignItems:"center",gap:12,marginBottom:20}}>
          <button onClick={()=>navigate("dashboard")} style={{background:"none",border:"none",cursor:"pointer",fontSize:13,color:"#35B499",fontWeight:500}}>← Retour</button>
          <h2 style={{margin:0,fontSize:16,fontWeight:600}}>Nouveau bon d'intervention</h2>
        </div>
        <form onSubmit={createBon}>
          <div className="card" style={{marginBottom:16}}>
            <div className="card-title">Informations générales</div>
            <div className="row2"><div className="field"><label>N° Devis</label><input value={form.numDevis} onChange={e=>setForm({...form,numDevis:e.target.value})} placeholder="DEV-2026-001"/></div><div className="field"><label>Date prévue</label><input type="date" required value={form.datePrevue} onChange={e=>setForm({...form,datePrevue:e.target.value})}/></div></div>
            <div className="row2"><div className="field"><label>N° visite</label><input value={form.numVisite} onChange={e=>setForm({...form,numVisite:e.target.value})} placeholder="1"/></div><div className="field"><label>Montant facturé (€)</label><input type="number" step="0.01" value={form.montantFacture} onChange={e=>setForm({...form,montantFacture:e.target.value})}/></div></div>
            <div className="row2"><div className="field"><label>Heure prévue</label><input type="time" required value={form.heurePrevue} onChange={e=>setForm({...form,heurePrevue:e.target.value})}/></div><div className="field"><label>Collaborateur</label><select required value={form.techId} onChange={e=>setForm({...form,techId:e.target.value})}><option value="">-- Sélectionner --</option><option>Dimitri</option><option>Georges</option><option>Equipe</option></select></div></div>
          </div>
          <div className="card" style={{marginBottom:16}}>
            <div className="card-title">Client</div>
            <div className="field"><label>Société (optionnel)</label><input value={form.clientSociete} onChange={e=>setForm({...form,clientSociete:e.target.value})}/></div>
            <div className="row2"><div className="field"><label>Nom</label><input required value={form.clientNom} onChange={e=>setForm({...form,clientNom:e.target.value})}/></div><div className="field"><label>Prénom</label><input required value={form.clientPrenom} onChange={e=>setForm({...form,clientPrenom:e.target.value})}/></div></div>
            <div className="row2"><div className="field"><label>Téléphone</label><input value={form.clientTel} onChange={e=>setForm({...form,clientTel:e.target.value})}/></div><div className="field"><label>Email</label><input type="email" value={form.clientEmail} onChange={e=>setForm({...form,clientEmail:e.target.value})}/></div></div>
            <div className="field"><label>Adresse facturation</label><input value={form.adresseFacturation} onChange={e=>setForm({...form,adresseFacturation:e.target.value})}/></div>
            <div className="field"><label>Adresse intervention</label><input required value={form.adresseIntervention} onChange={e=>setForm({...form,adresseIntervention:e.target.value})}/></div>
            <div className="field"><label>Signataire (si différent)</label><input value={form.signataire} onChange={e=>setForm({...form,signataire:e.target.value})}/></div>
          </div>
          <div className="card" style={{marginBottom:16}}><div className="card-title">Demande client</div><div className="field"><textarea value={form.demandeClient} onChange={e=>setForm({...form,demandeClient:e.target.value})} placeholder="Contexte, motif…"/></div></div>
          <div className="card" style={{marginBottom:16}}>
            <div className="card-title">Prestations prévues (lignes du devis)</div>
            <PrestationsEditor prestations={form.prestations} onChange={p=>setForm(f=>({...f,prestations:p}))} nonBloquant={form.prestationsNonBloquantes} onNonBloquantChange={v=>setForm(f=>({...f,prestationsNonBloquantes:v}))}/>
          </div>
          <div className="card" style={{marginBottom:16}}>
            <div className="card-title">Type(s) d'intervention</div>
            <div className="types-grid">{TYPES.map(t=><button key={t} type="button" className={"type-btn"+(form.types.includes(t)?" active":"")} onClick={()=>setForm(f=>({...f,types:f.types.includes(t)?f.types.filter(x=>x!==t):[...f.types,t]}))}>{form.types.includes(t)?"✓ ":""}{t}</button>)}</div>
          </div>
          <button type="submit" className="btn-primary" style={{width:"100%",marginBottom:32}} disabled={saving}>{saving?"Création…":"Créer le bon"}</button>
        </form>
      </div>
    );

    if(view==="detail"&&selected&&editMode) return(
      <div className="ca-form-zone">
        <div style={{display:"flex",alignItems:"center",gap:12,marginBottom:20}}><button onClick={()=>setEditMode(false)} style={{background:"none",border:"none",cursor:"pointer",fontSize:13,color:"#35B499",fontWeight:500}}>← Annuler</button><h2 style={{margin:0,fontSize:16,fontWeight:600}}>Modifier — {selected.ref}</h2></div>
        <div className="card" style={{marginBottom:16}}>
          <div className="card-title">Informations générales</div>
          <div className="row2"><div className="field"><label>N° Devis</label><input value={editForm.numDevis} onChange={e=>setEditForm({...editForm,numDevis:e.target.value})}/></div><div className="field"><label>Date prévue</label><input type="date" value={editForm.datePrevue} onChange={e=>setEditForm({...editForm,datePrevue:e.target.value})}/></div></div>
          <div className="row2"><div className="field"><label>Heure</label><input type="time" value={editForm.heurePrevue} onChange={e=>setEditForm({...editForm,heurePrevue:e.target.value})}/></div><div className="field"><label>Collaborateur</label><select value={editForm.techId} onChange={e=>setEditForm({...editForm,techId:e.target.value})}><option>Dimitri</option><option>Georges</option><option>Equipe</option></select></div></div>
        </div>
        <div className="card" style={{marginBottom:16}}>
          <div className="card-title">Client</div>
          <div className="field"><label>Société</label><input value={editForm.clientSociete||""} onChange={e=>setEditForm({...editForm,clientSociete:e.target.value})}/></div>
          <div className="row2"><div className="field"><label>Nom</label><input value={editForm.clientNom} onChange={e=>setEditForm({...editForm,clientNom:e.target.value})}/></div><div className="field"><label>Prénom</label><input value={editForm.clientPrenom} onChange={e=>setEditForm({...editForm,clientPrenom:e.target.value})}/></div></div>
          <div className="row2"><div className="field"><label>Téléphone</label><input value={editForm.clientTel} onChange={e=>setEditForm({...editForm,clientTel:e.target.value})}/></div><div className="field"><label>Email</label><input value={editForm.clientEmail} onChange={e=>setEditForm({...editForm,clientEmail:e.target.value})}/></div></div>
          <div className="field"><label>Adresse facturation</label><input value={editForm.adresseFacturation} onChange={e=>setEditForm({...editForm,adresseFacturation:e.target.value})}/></div>
          <div className="field"><label>Adresse intervention</label><input value={editForm.adresseIntervention} onChange={e=>setEditForm({...editForm,adresseIntervention:e.target.value})}/></div>
          <div className="field"><label>Signataire</label><input value={editForm.signataire||""} onChange={e=>setEditForm({...editForm,signataire:e.target.value})}/></div>
          <div className="field"><label>Demande client</label><textarea value={editForm.demandeClient} onChange={e=>setEditForm({...editForm,demandeClient:e.target.value})}/></div>
        </div>
        <div className="card" style={{marginBottom:16}}>
          <div className="card-title">Prestations prévues (lignes du devis)</div>
          <PrestationsEditor prestations={editForm.prestations} onChange={p=>setEditForm(f=>({...f,prestations:p}))} nonBloquant={editForm.prestationsNonBloquantes} onNonBloquantChange={v=>setEditForm(f=>({...f,prestationsNonBloquantes:v}))}/>
        </div>
        <div className="card" style={{marginBottom:16}}><div className="card-title">Types d'intervention</div><div className="types-grid">{TYPES.map(t=><button key={t} type="button" className={"type-btn"+(editForm.types.includes(t)?" active":"")} onClick={()=>setEditForm(f=>({...f,types:f.types.includes(t)?f.types.filter(x=>x!==t):[...f.types,t]}))}>{editForm.types.includes(t)?"✓ ":""}{t}</button>)}</div></div>
        <button className="btn-primary" style={{width:"100%",marginBottom:32}} disabled={saving} onClick={saveEdit}>{saving?"Sauvegarde…":"Enregistrer"}</button>
      </div>
    );

    if(view==="detail"&&selected) return(
      <div className="ca-form-zone">
        {confirmDelete&&(<div style={{background:"#fdecea",border:"1px solid #f5c6cb",borderRadius:10,padding:"1rem",marginBottom:16,display:"flex",alignItems:"center",justifyContent:"space-between",gap:8,flexWrap:"wrap"}}><span style={{color:"#c0392b",fontSize:14,fontWeight:500}}>Confirmer la suppression ?</span><div style={{display:"flex",gap:8}}><button className="btn-outline" onClick={()=>setConfirmDelete(false)}>Annuler</button><button style={{background:"#c0392b",color:"white",border:"none",padding:"8px 16px",borderRadius:8,cursor:"pointer",fontSize:13}} onClick={deleteBon}>Supprimer</button></div></div>)}
        <div style={{display:"flex",alignItems:"center",gap:10,marginBottom:20,flexWrap:"wrap"}}>
          <button onClick={()=>{setView("list");setSelected(null);setConfirmDelete(false);}} style={{background:"none",border:"none",cursor:"pointer",fontSize:13,color:"#35B499",fontWeight:500}}>← Retour</button>
          <h2 style={{margin:0,fontSize:16,fontWeight:600,color:isTermitiles(selected)?TERMITILES_BLUE:undefined}}>{selected.ref}</h2>
          <span className={`ca-badge ${scBadge(selected.statut)}`}>{selected.statut}</span>
          {isTermitiles(selected)&&<span className="ca-ent-tag" style={{fontSize:10,padding:"3px 9px"}}>Termit'iles</span>}
          {selected.statut==="planifié"&&!editMode&&(<button style={{background:"#E1F5EE",color:"#1a7a65",border:"0.5px solid #35B499",padding:"6px 12px",borderRadius:8,cursor:"pointer",fontSize:12}} onClick={()=>{setEditForm({clientNom:selected.clientNom,clientPrenom:selected.clientPrenom,clientTel:selected.clientTel,clientEmail:selected.clientEmail,clientSociete:selected.clientSociete||"",adresseFacturation:selected.adresseFacturation||"",adresseIntervention:selected.adresseIntervention||selected.clientAdresse||"",demandeClient:selected.demandeClient||"",numDevis:selected.numDevis||"",signataire:selected.signataire||"",datePrevue:selected.datePrevue,heurePrevue:selected.heurePrevue,techId:selected.techNom,types:selected.types||[],prestations:(selected.prestations||[]).map(p=>({...p})),prestationsNonBloquantes:!!selected.prestationsNonBloquantes});setEditMode(true);}}>Modifier</button>)}
          <button style={{marginLeft:"auto",background:"#fdecea",color:"#c0392b",border:"0.5px solid #f5c6cb",padding:"6px 12px",borderRadius:8,cursor:"pointer",fontSize:12}} onClick={()=>setConfirmDelete(true)}>Supprimer</button>
        </div>
        <div className="card" style={{marginBottom:12,borderLeft:isTermitiles(selected)?`4px solid ${TERMITILES_BLUE}`:undefined}}>
          <div className="card-title">Informations générales</div>
          <div className="info-row"><span>Entreprise</span><b style={{color:isTermitiles(selected)?TERMITILES_BLUE:"#35B499"}}>{isTermitiles(selected)?"Termit'iles":"Cocon+"}</b></div>
          {selected.numDevis&&<div className="info-row"><span>N° Devis</span><b>{selected.numDevis}</b></div>}
          {selected.numVisite&&<div className="info-row"><span>N° Visite</span><b style={{color:"#2a9d8f"}}>{selected.numVisite}</b></div>}
          {selected.montantFacture!==null&&selected.montantFacture!==undefined&&selected.montantFacture!==""&&<div className="info-row"><span>Montant facturé</span><b style={{color:"#35B499"}}>{parseFloat(selected.montantFacture).toFixed(2)} €</b></div>}
          {factEdit?(
            <div style={{margin:"8px 0",padding:"10px 12px",background:"#f7faf9",border:"0.5px solid #cfeee5",borderRadius:8}}>
              <div className="row2">
                <div className="field"><label>N° Devis</label><input value={factEdit.numDevis} onChange={e=>setFactEdit({...factEdit,numDevis:e.target.value})} placeholder="2026xxxxx"/></div>
                <div className="field"><label>Montant facturé (€)</label><input type="text" inputMode="decimal" value={factEdit.montantFacture} onChange={e=>setFactEdit({...factEdit,montantFacture:e.target.value})} placeholder="0,00"/></div>
              </div>
              <div style={{display:"flex",gap:8,marginTop:8}}>
                <button className="btn-primary" disabled={saving} onClick={saveFact}>{saving?"Enregistrement…":"Enregistrer"}</button>
                <button onClick={()=>setFactEdit(null)} style={{background:"none",border:"0.5px solid #ccc",padding:"8px 14px",borderRadius:8,cursor:"pointer",fontSize:13}}>Annuler</button>
              </div>
            </div>
          ):(!editMode&&<div style={{margin:"2px 0 6px"}}><button onClick={()=>setFactEdit({numDevis:selected.numDevis||"",montantFacture:(selected.montantFacture!==null&&selected.montantFacture!==undefined&&selected.montantFacture!=="")?String(selected.montantFacture):""})} style={{background:"none",border:"none",color:"#35B499",cursor:"pointer",fontSize:12,padding:0}}>✏️ Modifier le N° devis / montant</button></div>)}
          <div className="info-row"><span>Référence</span><b>{selected.ref}</b></div>
          <div className="info-row"><span>Date prévue</span><b>{selected.datePrevue} à {selected.heurePrevue}</b></div>
          <div className="info-row"><span>Collaborateur</span><b>{selected.techNom}</b></div>
        </div>
        <div className="card" style={{marginBottom:12}}>
          <div className="card-title">Client</div>
          {selected.clientSociete&&<div className="info-row"><span>Société</span><b>{selected.clientSociete}</b></div>}
          <div className="info-row"><span>Nom</span><b>{selected.clientNom} {selected.clientPrenom}</b></div>
          <div className="info-row"><span>Téléphone</span><b>{selected.clientTel||"—"}</b></div>
          <div className="info-row"><span>Email</span><b>{selected.clientEmail||"—"}</b></div>
          {selected.signataire&&<div className="info-row"><span>Signataire</span><b>{selected.signataire}</b></div>}
          <div className="info-row"><span>Adresse facturation</span><b>{selected.adresseFacturation?<a href={`https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(selected.adresseFacturation)}`} target="_blank" rel="noreferrer" style={{color:"#2a9d8f",textDecoration:"underline"}}>{selected.adresseFacturation} 📍</a>:"—"}</b></div>
          <div className="info-row"><span>Adresse intervention</span><b>{selected.adresseIntervention||selected.clientAdresse?<a href={`https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(selected.adresseIntervention||selected.clientAdresse)}`} target="_blank" rel="noreferrer" style={{color:"#2a9d8f",textDecoration:"underline"}}>{selected.adresseIntervention||selected.clientAdresse} 📍</a>:"—"}</b></div>
        </div>
        {selected.demandeClient&&<div className="card" style={{marginBottom:12}}><div className="card-title">Demande client</div><p style={{fontSize:13,lineHeight:1.6,margin:0}}>{selected.demandeClient}</p></div>}
        {(selected.prestations||[]).length>0&&(
          <div className="card" style={{marginBottom:12}}>
            <div className="card-title" style={{display:"flex",alignItems:"center",justifyContent:"space-between"}}>
              <span>📋 Prestations ({selected.prestations.filter(p=>p.done).length}/{selected.prestations.length} réalisées){selected.prestationsNonBloquantes&&<span style={{fontSize:10,fontWeight:600,color:"#8B6A4E",background:"#f5e8d8",padding:"2px 8px",borderRadius:20,marginLeft:8}}>⏳ Multi-jours</span>}</span>
              {selected.prestations.some(p=>p.nonRealise)&&<span style={{fontSize:11,fontWeight:600,color:"#c0392b"}}>⚠️ {selected.prestations.filter(p=>p.nonRealise).length} non réalisée{selected.prestations.filter(p=>p.nonRealise).length>1?"s":""}</span>}
            </div>
            {selected.statut==="terminé"&&<p style={{fontSize:11,color:"#888",margin:"0 0 4px"}}>Admin : cliquez sur une case pour la cocher ou la décocher.</p>}
            {selected.prestations.map((p,i)=>(
              <div key={p.id||i} style={{padding:"8px 0",borderBottom:"0.5px solid #f0ede8"}}>
                <div style={{display:"flex",alignItems:"center",gap:10}}>
                  {selected.statut==="terminé"?(
                    <button onClick={()=>togglePrestationAdmin(i)} disabled={saving} title={p.done?"Décocher":"Cocher comme réalisée"} aria-label={(p.done?"Décocher : ":"Cocher : ")+p.label}
                      style={{width:20,height:20,borderRadius:5,flexShrink:0,display:"flex",alignItems:"center",justifyContent:"center",fontSize:12,fontWeight:700,color:"white",background:p.done?"#35B499":p.nonRealise?"#e74c3c":"#ddd",border:"none",padding:0,cursor:saving?"wait":"pointer"}}>
                      {p.done?"✓":p.nonRealise?"✗":""}
                    </button>
                  ):(
                  <span style={{width:20,height:20,borderRadius:5,flexShrink:0,display:"flex",alignItems:"center",justifyContent:"center",fontSize:12,fontWeight:700,color:"white",background:p.done?"#35B499":p.nonRealise?"#e74c3c":"#ddd"}}>
                    {p.done?"✓":p.nonRealise?"✗":""}
                  </span>
                  )}
                  <span style={{fontSize:13,flex:1,color:p.nonRealise?"#c0392b":"#1a1a1a",textDecoration:p.done?"line-through":"none"}}>{p.label}</span>
                </div>
                {p.nonRealise&&p.motif&&<p style={{fontSize:12,color:"#c0392b",margin:"4px 0 0 30px",background:"#fdecea",padding:"5px 10px",borderRadius:7}}>Motif : {p.motif}</p>}
              </div>
            ))}
          </div>
        )}
        <div className="card" style={{marginBottom:12}}>
          <div className="card-title">Intervention</div>
          <div className="info-row"><span>Type(s)</span><b>{selected.type}</b></div>
          <div className="info-row"><span>Arrivée réelle</span><b>{fmt(selected.heureArrivee)}</b></div>
          <div className="info-row"><span>Fin</span><b>{fmt(selected.heureFin)}</b></div>
          {selected.heureArrivee&&selected.heureFin&&<div className="info-row"><span>Durée</span><b style={{color:"#35B499"}}>{calcDuree(selected.heureArrivee,selected.heureFin)}</b></div>}
          {selected.geoArrivee&&<div className="info-row"><span>Position arrivée</span><b style={{fontSize:12}}>📍 {selected.geoArrivee.lat?.toFixed(4)}, {selected.geoArrivee.lng?.toFixed(4)}</b></div>}
        </div>
        <div className="card" style={{marginBottom:12}}><div className="card-title">Compte rendu</div><div className="info-row"><span>Cocon+</span><b>{selected.obsCocon||"—"}</b></div><div className="info-row"><span>Client</span><b>{selected.obsClient||"—"}</b></div></div>
        {selected.signatureTech&&<div className="card" style={{marginBottom:12}}><div className="card-title">Signatures</div><div className="row2"><div><p style={{fontSize:12,color:"#888",marginBottom:4}}>Collaborateur</p><img src={selected.signatureTech} alt="" style={{border:"1px solid #eee",borderRadius:8,maxWidth:"100%",height:80}}/></div>{selected.signatureClient&&<div><p style={{fontSize:12,color:"#888",marginBottom:4}}>Client</p><img src={selected.signatureClient} alt="" style={{border:"1px solid #eee",borderRadius:8,maxWidth:"100%",height:80}}/></div>}</div></div>}
        {(selected.statut==="en cours"||(selected.statut==="planifié"&&selected.datePrevue<=today))&&(
          <div style={{marginBottom:16,padding:"12px 16px",background:"#fff8f0",border:"0.5px solid #e8c9b8",borderRadius:10,display:"flex",alignItems:"center",justifyContent:"space-between",flexWrap:"wrap",gap:8}}>
            <div>
              <p style={{fontSize:13,fontWeight:500,color:"#6b4a31",margin:0}}>Clôturer cette intervention côté admin</p>
              <p style={{fontSize:11,color:"#888",margin:"2px 0 0"}}>Aucun email ne sera envoyé au client.</p>
            </div>
            <button disabled={saving} onClick={terminerBon}
              style={{background:"#35B499",color:"white",border:"none",padding:"10px 20px",borderRadius:8,cursor:"pointer",fontSize:13,fontWeight:600}}>
              {saving?"Clôture…":"✅ Terminer l'intervention"}
            </button>
          </div>
        )}
        {selected.statut==="terminé"&&<div style={{display:"flex",gap:10,flexWrap:"wrap",marginBottom:32}}><button className="btn-primary" style={{flex:1}} onClick={()=>downloadPDF(selected)}>Télécharger le PDF</button>{selected.clientTel&&<button onClick={()=>demanderAvis(selected)} style={{flex:1,display:"flex",alignItems:"center",justifyContent:"center",gap:8,background:"#25D366",color:"white",border:"none",padding:"12px 16px",borderRadius:10,cursor:"pointer",fontSize:14,fontWeight:600}}>💬 Demander un avis Google</button>}</div>}
      </div>
    );

    if(view==="list") return(
      <div className="ca-content">
        <div style={{display:"flex",alignItems:"center",gap:10,marginBottom:16,flexWrap:"wrap"}}>
          <button onClick={()=>setView("dashboard")} style={{background:"none",border:"none",cursor:"pointer",fontSize:13,color:"#35B499",fontWeight:500}}>← Tableau de bord</button>
          <h2 style={{margin:0,fontSize:16,fontWeight:600,flex:1}}>Tous les bons</h2>
          <button className="ca-btn teal" onClick={()=>setView("new")}>+ Nouveau</button>
        </div>
        {filter&&<div style={{display:"flex",alignItems:"center",gap:8,marginBottom:12}}><span style={{fontSize:12,color:"#888"}}>Filtre :</span><span style={{background:"#35B499",color:"white",fontSize:12,padding:"3px 10px",borderRadius:20}}>{filter}</span><button onClick={()=>setFilter("")} style={{background:"transparent",border:"none",color:"#888",cursor:"pointer",fontSize:12}}>✕</button></div>}
        <div style={{marginBottom:14}}><input type="text" placeholder="Rechercher par client, référence, type, entreprise…" value={search} onChange={e=>setSearch(e.target.value)} style={{width:"100%",padding:"9px 16px",fontSize:13,border:"0.5px solid #e0ddd8",borderRadius:8,background:"white",boxSizing:"border-box"}}/></div>
        <div className="ca-panel">{filteredBons.length===0?<div className="ca-empty">Aucun bon trouvé.</div>:<BonsTable data={filteredBons} showDate/>}</div>
      </div>
    );

    // ACCUEIL 360°
    const bonsDuJour=bons.filter(b=>b.datePrevue===today).sort((a,b)=>(a.heurePrevue||"").localeCompare(b.heurePrevue||""));
    const now2=new Date(),day2=now2.getDay(),diff2=day2===0?-6:1-day2;
    const mon2=new Date(now2);mon2.setDate(now2.getDate()+diff2);mon2.setHours(0,0,0,0);
    const sat2=new Date(mon2);sat2.setDate(mon2.getDate()+5);sat2.setHours(23,59,59,999);

    // Stats taches
    const tachesAfaire   = taches.filter(t=>t.statut!=="faite").length;
    const tachesRetard   = taches.filter(t=>t.statut!=="faite"&&t.echeance&&t.echeance<today).length;
    const tachesJour     = taches.filter(t=>t.statut!=="faite"&&t.echeance===today).length;
    const tachesTotRetard= tachesRetard + tachesJour;

    // Stats contrats
    const contratsActifs = contrats.filter(c=>c.statut==="actif").length;

    const caRecurrent = contrats.filter(c=>c.statut==="actif").reduce((acc,c)=>acc+(parseFloat(c.montantTTC||0)*parseInt(c.nbPassages||0)),0);
    const aRelancerContrats = contrats.filter(c=>{if(c.sc==="résilié") return false;const passages=(c.passages||[]).map(p=>p.date).filter(Boolean).sort();const base=passages.length>0?passages[passages.length-1]:c.dateDebut;if(!base)return false;const nb=parseInt(c.nbPassages)||4;const intDays=Math.round(365/nb);const next=new Date(base+"T00:00:00");next.setDate(next.getDate()+intDays);const diff=Math.ceil((next-new Date())/(1000*60*60*24));return diff<=15;}).length;

    // Stats bons mois
    const moisDebut=new Date(now2.getFullYear(),now2.getMonth(),1).toLocaleDateString("fr-CA");
    const bonsMois    = bons.filter(b=>b.datePrevue>=moisDebut);
    const caFacture   = bonsMois.filter(b=>b.statut==="terminé").reduce((acc,b)=>acc+(parseFloat(b.montantFacture||0)),0);
    const bonsMoisN   = bonsMois.length;
    const terminesMois= bonsMois.filter(b=>b.statut==="terminé").length;
    const taux        = bonsMoisN>0?Math.round(terminesMois/bonsMoisN*100):0;

    // Contrats alertes
    // Contrats dont le prochain passage est dans <= 15 jours ou en retard
    const contratsAlertes = contrats.filter(c=>{
      if(c.statut==="résilié") return false;
      const passages=(c.passages||[]).map(p=>p.date).filter(Boolean).sort();
      const base=passages.length>0?passages[passages.length-1]:c.dateDebut;
      if(!base) return false;
      const nb=parseInt(c.nbPassages)||4;
      const intDays=Math.round(365/nb);
      const next=new Date(base+"T00:00:00");
      next.setDate(next.getDate()+intDays);
      const diff=Math.ceil((next-new Date())/(1000*60*60*24));
      return diff<=15;
    }).slice(0,3);

    // Taches urgentes du jour
    const tachesUrgentes = taches
      .filter(t=>t.statut!=="faite"&&(t.echeance===today||t.echeance<today))
      .sort((a,b)=>a.echeance?.localeCompare(b.echeance||""))
      .slice(0,4);

    return(
      <div className="ca-content">

        {/* SECTION 1 : ACTIVITÉ COMMERCIALE */}
        <div style={{fontSize:"9px",color:"#888",textTransform:"uppercase",letterSpacing:"1.5px",fontWeight:500,marginBottom:8}}>Activité commerciale</div>
        <div style={{display:"grid",gridTemplateColumns:"repeat(4,1fr)",gap:10,marginBottom:16}}>
          {[
            {label:"CA facturé (mois)",      val:caFacture>0?caFacture.toLocaleString("fr-FR",{minimumFractionDigits:0,maximumFractionDigits:0})+" €":"—", accent:"#35B499", sub:`${terminesMois} interv. terminées`},
            {label:"Interventions (mois)",   val:bonsMoisN,    accent:"#2a9a82",  sub:`${stats.planifie} planifiées · ${stats.enCours} en cours`},
            {label:"CA récurrent contrats",  val:caRecurrent>0?Math.round(caRecurrent).toLocaleString("fr-FR")+" €":"—", accent:"#8B6A4E", sub:"contrats actifs · TTC/an"},
            {label:"Taux de complétion",     val:taux+" %",    accent:"#b4b2a9",  sub:"bons terminés / créés"},
          ].map(({label,val,accent,sub})=>(
            <div key={label} className="ca-kpi">
              <div className="ca-kpi-accent" style={{background:accent}}/>
              <p className="ca-kpi-label">{label}</p>
              <p className="ca-kpi-val">{val}</p>
              <p style={{fontSize:"9.5px",color:"#888",marginTop:4}}>{sub}</p>
            </div>
          ))}
        </div>

        {/* SECTION 2 : OPÉRATIONS & ALERTES */}
        <div style={{fontSize:"9px",color:"#888",textTransform:"uppercase",letterSpacing:"1.5px",fontWeight:500,marginBottom:8}}>Opérations &amp; alertes</div>
        <div style={{display:"grid",gridTemplateColumns:"repeat(5,1fr)",gap:10,marginBottom:16}}>
          {[
            {label:"Bons du jour",          val:stats.aujourdhui, accent:"#35B499", sub:bonsDuJour.filter(isTermitiles).length>0?`${stats.enCours} en cours · ${bonsDuJour.filter(isTermitiles).length} Termit'iles`:`${stats.enCours} en cours`, onClick:()=>{setFilter("aujourdhui");setView("list");}},
            {label:"Contrats actifs",      val:contratsActifs,      accent:"#35B499", sub:`sur ${contrats.length} au total`, onClick:()=>setView("contrats")},
            {label:"Passages à planifier", val:aRelancerContrats,   accent:"#8B6A4E", sub:aRelancerContrats>0?"Relances à faire":"À jour", onClick:()=>setView("contrats")},
            {label:"Tâches en retard",      val:tachesRetard,     accent:"#c0392b", sub:tachesRetard>0?"Action requise":"Aucun retard", onClick:()=>setView("taches")},
            {label:"Tâches du jour",        val:tachesTotRetard,  accent:"#8B6A4E", sub:tachesTotRetard>0?"dont retards":"Aucune urgence", onClick:()=>setView("taches")},
          ].map(({label,val,accent,sub,onClick})=>(
            <div key={label} className="ca-kpi" onClick={onClick} style={{cursor:"pointer"}}>
              <div className="ca-kpi-accent" style={{background:accent}}/>
              <p className="ca-kpi-label">{label}</p>
              <p className="ca-kpi-val">{val}</p>
              <p style={{fontSize:"9.5px",color:accent==="c0392b"?"#c0392b":"#888",marginTop:4}}>{sub}</p>
            </div>
          ))}
        </div>

        {/* SECTION 3 : WIDGETS 3 COLONNES */}
        <div style={{display:"grid",gridTemplateColumns:"1fr 1fr 1fr",gap:14}}>

          {/* Bons du jour */}
          <div className="ca-panel">
            <div className="ca-panel-head">
              <span style={{width:7,height:7,borderRadius:"50%",background:"#35B499",display:"inline-block",flexShrink:0}}/>
              <span className="ca-panel-title">Interventions du jour</span>
              <span className="ca-panel-count">{bonsDuJour.length} bon{bonsDuJour.length!==1?"s":""}</span>
            </div>
            {bonsDuJour.length===0?(
              <div className="ca-empty">Aucune intervention aujourd'hui.</div>
            ):(
              bonsDuJour.slice(0,5).map(b=>{
                const sc2=b.statut==="terminé"?"terminé":b.statut==="en cours"?"en cours":"planifié";
                const termit=isTermitiles(b);
                const dotColor=termit?TERMITILES_BLUE:sc2==="terminé"?"#35B499":sc2==="en cours"?"#8B6A4E":"#d4f0ea";
                const dotBorder=termit?TERMITILES_BLUE:sc2==="terminé"?"#35B499":sc2==="en cours"?"#8B6A4E":"#35B499";
                return(
                  <div key={b.id} style={{display:"flex",alignItems:"center",gap:10,padding:"8px 14px",borderBottom:".5px solid #f0ede8",cursor:"pointer",background:termit?TERMITILES_BG:"transparent",boxShadow:termit?`inset 3px 0 0 ${TERMITILES_BLUE}`:"none"}} onClick={()=>{setSelected(b);setView("detail");}}>
                    <div style={{width:7,height:7,borderRadius:"50%",background:dotColor,border:`1.5px solid ${dotBorder}`,flexShrink:0}}/>
                    <div style={{flex:1,minWidth:0}}>
                      <div style={{fontSize:11,fontWeight:500,color:"#1a1a1a",overflow:"hidden",textOverflow:"ellipsis",whiteSpace:"nowrap"}}>{b.clientSociete||b.clientNom+" "+b.clientPrenom}</div>
                      <div style={{fontSize:10,color:"#888"}}>{termit&&<span style={{color:TERMITILES_BLUE,fontWeight:700}}>Termit'iles · </span>}{b.type} · {b.heurePrevue}</div>
                    </div>
                    <span style={{fontSize:9,fontWeight:500,padding:"2px 7px",borderRadius:20,background:sc2==="terminé"?"#35B499":sc2==="en cours"?"#f5e8d8":"#e1f5ee",color:sc2==="terminé"?"white":sc2==="en cours"?"#6b4a31":"#0e6b50",whiteSpace:"nowrap"}}>{b.statut}</span>
                  </div>
                );
              })
            )}
            <div style={{padding:"8px 14px",borderTop:bonsDuJour.length>0?".5px solid #f0ede8":"none",display:"flex",justifyContent:"flex-end"}}>
              <span style={{fontSize:10,color:"#35B499",fontWeight:500,cursor:"pointer"}} onClick={()=>{setFilter("aujourdhui");setView("list");}}>Voir tous →</span>
            </div>
          </div>

          {/* Contrats alertes + Carburant */}
          <div style={{display:"flex",flexDirection:"column",gap:10}}>
            <div className="ca-panel" style={{flex:1}}>
              <div className="ca-panel-head">
                <span style={{width:7,height:7,borderRadius:"50%",background:"#8B6A4E",display:"inline-block",flexShrink:0}}/>
                <span className="ca-panel-title">Contrats à surveiller</span>
                <span className="ca-panel-count">{contratsAlertes.length} alerte{contratsAlertes.length!==1?"s":""}</span>
              </div>
              {contratsAlertes.length===0?(
                <div className="ca-empty">Aucune échéance proche.</div>
              ):(
                contratsAlertes.map(c=>{
                  const dj=Math.ceil((new Date(c.dateFin+"T00:00:00")-new Date())/(1000*60*60*24));
                  return(
                    <div key={c.id} style={{display:"flex",alignItems:"center",gap:10,padding:"8px 14px",borderBottom:".5px solid #f0ede8",background:dj<=7?"#fff8f4":"transparent",cursor:"pointer"}} onClick={()=>navigate("contrats")}>
                      <div style={{width:7,height:7,borderRadius:"50%",background:"#f5e8d8",border:"1.5px solid #8B6A4E",flexShrink:0}}/>
                      <div style={{flex:1,minWidth:0}}>
                        <div style={{fontSize:11,fontWeight:500,overflow:"hidden",textOverflow:"ellipsis",whiteSpace:"nowrap",color:"#1a1a1a"}}>{c.clientNom}</div>
                        <div style={{fontSize:10,color:"#8B6A4E",fontWeight:500}}>Passage à planifier</div>
                      </div>
                      <span style={{fontSize:9,fontWeight:500,padding:"2px 7px",borderRadius:20,background:"#f5e8d8",color:"#6b4a31",whiteSpace:"nowrap"}}>à planifier</span>
                    </div>
                  );
                })
              )}
            </div>
            <div className="ca-panel" style={{cursor:"pointer"}} onClick={()=>navigate("carburant")}>
              <div className="ca-panel-head" style={{borderBottom:"none"}}>
                <span style={{width:7,height:7,borderRadius:"50%",background:"#2a9a82",display:"inline-block",flexShrink:0}}/>
                <span className="ca-panel-title">Carburant — ce mois</span>
              </div>
              <div style={{padding:"0 14px 12px"}}>
                <div style={{display:"flex",alignItems:"baseline",gap:4,marginBottom:6}}>
                  <span style={{fontSize:18,fontWeight:700,color:"#1a1a1a",letterSpacing:"-0.5px"}}>Voir le module →</span>
                </div>
              </div>
            </div>
          </div>

          {/* Tâches du jour */}
          <div className="ca-panel">
            <div className="ca-panel-head">
              <span style={{width:7,height:7,borderRadius:"50%",background:"#c0392b",display:"inline-block",flexShrink:0}}/>
              <span className="ca-panel-title">Tâches du jour</span>
              <span className="ca-panel-count">{tachesTotRetard} restante{tachesTotRetard!==1?"s":""}</span>
            </div>
            {tachesTotRetard===0?(
              <div className="ca-empty">Tout est à jour 🎉</div>
            ):(
              tachesUrgentes.map(t=>(
                <div key={t.id} style={{display:"flex",alignItems:"center",gap:9,padding:"8px 14px",borderBottom:".5px solid #f0ede8",background:t.echeance<today?"#fff5f5":"transparent"}}>
                  <div style={{width:14,height:14,borderRadius:3,border:`1.5px solid ${t.echeance<today?"#c0392b":"#35B499"}`,flexShrink:0}}/>
                  <div style={{flex:1,minWidth:0}}>
                    <div style={{fontSize:11,fontWeight:500,color:t.echeance<today?"#c0392b":"#1a1a1a",overflow:"hidden",textOverflow:"ellipsis",whiteSpace:"nowrap"}}>{t.titre}</div>
                    <div style={{fontSize:10,color:t.echeance<today?"#c0392b":"#888",marginTop:1}}>
                      {t.echeance<today?`En retard · ${t.categorie}`:t.categorie+" · "+t.priorite}
                    </div>
                  </div>
                </div>
              ))
            )}
            <div style={{padding:"8px 14px",borderTop:tachesTotRetard>0?".5px solid #f0ede8":"none",display:"flex",justifyContent:"space-between",alignItems:"center"}}>
              <span style={{fontSize:10,color:"#888"}}>{tachesAfaire} tâche{tachesAfaire!==1?"s":""} au total</span>
              <span style={{fontSize:10,color:"#35B499",fontWeight:500,cursor:"pointer"}} onClick={()=>navigate("taches")}>Voir toutes →</span>
            </div>
          </div>

        </div>
      </div>
    );
  };

  const viewTitle={dashboard:"Accueil",devis:"Devis",contrats:"Contrats",taches:"Tâches",list:"Interventions",new:"Nouveau bon",detail:"Détail",carburant:"Carburant",facturation:"Facturation",planning:"Planning",pointage:"Pointage",materiel:"Matériel"}[view]||"";

  return(
    <div className="ca-root">
      <div className={`ca-sidebar${sidebarOpen?" open":""}`}>
        <div className="ca-logo-area"><p className="ca-logo-mark">Cocon+</p><p className="ca-logo-sub">Administration</p></div>
        <div className="ca-nav">
          <div className="ca-nav-sec">Pilotage</div>
          <button className={`ca-nav-item${view==="dashboard"?" active":""}`} onClick={()=>setView("dashboard")}>{view==="dashboard"&&<div className="ca-nav-bar"/>}<div className="ca-nav-pip" style={{background:"#35B499"}}/> Tableau de bord</button>
          <button className={`ca-nav-item${view==="devis"?" active":""}`} onClick={()=>navigate("devis")}>{view==="devis"&&<div className="ca-nav-bar"/>}<div className="ca-nav-pip" style={{background:"#5c35b4"}}/> Devis{devis.filter(d=>d.statut==="demande"||d.statut==="validé").length>0&&<span className="ca-nav-badge" style={{background:"#5c35b4"}}>{devis.filter(d=>d.statut==="demande"||d.statut==="validé").length}</span>}</button>
          <button className={`ca-nav-item${isInterventionView?" active":""}`} onClick={()=>navigate("list")}>{isInterventionView&&<div className="ca-nav-bar"/>}<div className="ca-nav-pip" style={{background:"#35B499"}}/> Interventions{(stats.planifie+stats.enCours)>0&&<span className="ca-nav-badge">{stats.planifie+stats.enCours}</span>}</button>
          <div className="ca-nav-sec">Opérations</div>
          <button className={`ca-nav-item${view==="contrats"?" active":""}`} onClick={()=>setView("contrats")}>{view==="contrats"&&<div className="ca-nav-bar"/>}<div className="ca-nav-pip" style={{background:"#8B6A4E"}}/> Contrats</button>
          <button className={`ca-nav-item${view==="taches"?" active":""}`} onClick={()=>setView("taches")}>{view==="taches"&&<div className="ca-nav-bar"/>}<div className="ca-nav-pip" style={{background:"rgba(192,57,43,0.7)"}}/> Tâches{taches.filter(t=>t.statut!=="faite"&&t.echeance<=today).length>0&&<span className="ca-nav-badge" style={{background:"#c0392b"}}>{taches.filter(t=>t.statut!=="faite"&&t.echeance<=today).length}</span>}</button>
          <button className={`ca-nav-item${view==="materiel"?" active":""}`} onClick={()=>navigate("materiel")}>{view==="materiel"&&<div className="ca-nav-bar"/>}<div className="ca-nav-pip" style={{background:"#D9A441"}}/> Matériel{aValider>0&&<span className="ca-nav-badge" style={{background:"#D9A441"}}>{aValider}</span>}</button>
          <button className={`ca-nav-item${view==="carburant"?" active":""}`} onClick={()=>setView("carburant")}>{view==="carburant"&&<div className="ca-nav-bar"/>}<div className="ca-nav-pip" style={{background:"rgba(255,255,255,0.25)"}}/> Carburant</button>
          <button className={`ca-nav-item${view==="planning"?" active":""}`} onClick={()=>navigate("planning")}>{view==="planning"&&<div className="ca-nav-bar"/>}<div className="ca-nav-pip" style={{background:"#5C8EE8"}}/> Planning</button>
          <button className={`ca-nav-item${view==="facturation"?" active":""}`} onClick={()=>navigate("facturation")}>{view==="facturation"&&<div className="ca-nav-bar"/>}<div className="ca-nav-pip" style={{background:"rgba(255,255,255,0.25)"}}/> Facturation</button>
          <div className="ca-nav-sec">RH</div>
          <button className={`ca-nav-item${view==="pointage"?" active":""}`} onClick={()=>navigate("pointage")}>{view==="pointage"&&<div className="ca-nav-bar"/>}<div className="ca-nav-pip" style={{background:"#E8845C"}}/> Pointage</button>
        </div>
        <div className="ca-user-area"><div className="ca-avatar">JM</div><div><p className="ca-user-name">Jean-Marc S.</p><p className="ca-user-role">Administrateur</p></div></div>
        {onLogout && <button onClick={onLogout} style={{margin:"0 12px 16px",padding:"8px 14px",background:"rgba(255,255,255,0.06)",border:"0.5px solid rgba(255,255,255,0.12)",borderRadius:8,color:"rgba(255,255,255,0.45)",fontSize:11,cursor:"pointer",width:"calc(100% - 24px)",textAlign:"left"}}>🚪 Déconnexion</button>}
      </div>
      {sidebarOpen && <div className="ca-sidebar-overlay open" onClick={()=>setSidebarOpen(false)}/>}
      <div className="ca-main">
        <div className="ca-topbar">
          <button className="ca-hamburger" onClick={()=>setSidebarOpen(o=>!o)}>☰</button>
          <span className="ca-topbar-title">{viewTitle}</span>
          {view==="dashboard"&&<div className="ca-period-tabs">{[["jour","Aujourd'hui"],["semaine","7 jours"],["mois","Ce mois"]].map(([k,l])=><button key={k} className={`ca-period-tab${period===k?" active":""}`} onClick={()=>setPeriod(k)}>{l}</button>)}</div>}
          <div className="ca-topbar-actions">
            {view==="dashboard"&&<button className="ca-btn teal" onClick={()=>setView("new")}>+ Nouveau bon</button>}
            {view==="list"&&<button className="ca-btn teal" onClick={()=>setView("new")}>+ Nouveau</button>}
            {view==="contrats"&&<button className="ca-btn teal">+ Nouveau contrat</button>}
          </div>
        </div>
        {msg&&<div className="ca-msg">{msg}</div>}
        {renderContent()}
        {materielVu&&<div style={{flex:1,overflow:"auto",display:view==="materiel"?"block":"none"}}><GardePointage key="materiel"><Suspense fallback={<div className="ca-empty">Chargement…</div>}><MaterielEspace user={user} profil={profil} admin/></Suspense></GardePointage></div>}
      </div>
    </div>
  );
}
