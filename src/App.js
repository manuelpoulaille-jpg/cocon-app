import React, { useState, useEffect } from "react";
import { auth, db } from "./firebase";
import { signInWithEmailAndPassword, signOut, onAuthStateChanged, sendPasswordResetEmail } from "firebase/auth";
import { doc, getDoc } from "firebase/firestore";
import AdminDashboard from "./components/AdminDashboard";
import BureauDashboard from "./components/BureauDashboard";
import TechDashboard from "./components/TechDashboard";
import MaterielTech from "./components/materiel/MaterielTech";
import { Garde } from "./components/materiel/ui";
import PropositionRdv from "./components/PropositionRdv";
import { confirmerDeconnexion } from "./pointage/file";
import "./App.css";

export default function App() {
  const [user, setUser]           = useState(null);
  const [role, setRole]           = useState(null);
  const [profil, setProfil]       = useState(null);   // fiche users/{uid} (prenom, salarie…)
  const [loading, setLoading]     = useState(true);
  const [email, setEmail]         = useState("");
  const [password, setPassword]   = useState("");
  const [error, setError]         = useState("");
  const [info, setInfo]           = useState("");
  const [sendingReset, setSendingReset] = useState(false);
  const [loggingIn, setLoggingIn] = useState(false);
  const [tab, setTab]             = useState("interventions");
  const [materielVu, setMaterielVu] = useState(false);   // onglet Matériel déjà ouvert une fois
  const [refreshTrigger, setRefreshTrigger] = useState(0);

  useEffect(() => {
    const unsub = onAuthStateChanged(auth, async (u) => {
      if (u) {
        const snap = await getDoc(doc(db, "users", u.uid));
        if (snap.exists()) setRole(snap.data().role);
        setProfil(snap.exists() ? snap.data() : null);
        setUser(u);
      } else {
        setUser(null);
        setRole(null);
        setProfil(null);
        // Poste partagé : ne pas laisser les identifiants du compte précédent à l'écran.
        setPassword("");
        setError("");
        setInfo("");
      }
      setLoading(false);
    });
    return unsub;
  }, []);

  const login = async (e) => {
    e.preventDefault();
    setError("");
    setInfo("");
    setLoggingIn(true);
    try {
      await signInWithEmailAndPassword(auth, email, password);
      setPassword("");
    } catch (err) {
      setError("Email ou mot de passe incorrect.");
    }
    setLoggingIn(false);
  };

  // Mot de passe oublié / premier accès : Firebase envoie un lien pour choisir son mot de passe.
  // Même message que le compte existe ou non, pour ne pas révéler les adresses inscrites.
  const resetPassword = async () => {
    if (sendingReset) return;
    setError("");
    setInfo("");
    if (!email) { setError("Saisissez d'abord votre adresse e-mail."); return; }
    setSendingReset(true);
    try {
      auth.languageCode = "fr";
      await sendPasswordResetEmail(auth, email);
    } catch (err) {
      const code = err?.code;
      if (code === "auth/invalid-email") { setError("Adresse e-mail invalide."); return; }
      // auth/user-not-found reste silencieux (même réponse que si le compte existe).
      if (code !== "auth/user-not-found") {
        setError(code === "auth/too-many-requests"
          ? "Trop de demandes, réessayez dans quelques minutes."
          : "L'e-mail n'a pas pu être envoyé. Vérifiez votre connexion et réessayez.");
        return;
      }
    } finally {
      setSendingReset(false);
    }
    setInfo("Si un compte existe pour cette adresse, un e-mail pour choisir votre mot de passe vient d'être envoyé. Pensez à regarder dans les spams.");
  };

  // Déconnexion : prévenir si des pointages attendent encore le réseau (téléphone partagé)
  const deconnexion = () => { if (confirmerDeconnexion(profil?.salarie)) signOut(auth); };

  // ── PAGE PUBLIQUE : le client choisit un créneau proposé (lien ?rdv=…) ─────

  const rdvToken = new URLSearchParams(window.location.search).get("rdv");
  if (rdvToken) return <PropositionRdv token={rdvToken} />;

  // ── CHARGEMENT ────────────────────────────────────────────────────────────

  if (loading) return (
    <div className="loading-screen">
      <div className="logo-big">C+</div>
      <p>Chargement…</p>
    </div>
  );

  // ── CONNEXION ─────────────────────────────────────────────────────────────

  if (!user) return (
    <div className="login-page">
      <div className="login-card">
        <div className="login-header">
          <img src="/logo.png" alt="Cocon+" style={{height:80,objectFit:"contain",marginBottom:4,background:"white",borderRadius:12,padding:"4px 8px"}} />
          <h1>Cocon+</h1>
          <p>La maison protégée</p>
        </div>
        <form onSubmit={login}>
          {error && <div className="error-msg">{error}</div>}
          {info && <div style={{background:"#e1f5ee",color:"#0e6b50",border:"0.5px solid #a0dece",borderRadius:8,padding:"10px 12px",fontSize:13,marginBottom:12}}>{info}</div>}
          <div className="field">
            <label>Email</label>
            <input type="email" value={email} onChange={e => setEmail(e.target.value)} placeholder="votre@email.com" required />
          </div>
          <div className="field">
            <label>Mot de passe</label>
            <input type="password" value={password} onChange={e => setPassword(e.target.value)} placeholder="••••••••" required />
          </div>
          <button type="submit" className="btn-primary" disabled={loggingIn}>
            {loggingIn ? "Connexion…" : "Se connecter"}
          </button>
          <button type="button" onClick={resetPassword} disabled={sendingReset || loggingIn}
            style={{display:"block",margin:"12px auto 0",background:"none",border:"none",cursor:"pointer",fontSize:12,color:"#35B499",textDecoration:"underline"}}>
            {sendingReset ? "Envoi…" : "Mot de passe oublié ou premier accès ?"}
          </button>
        </form>
      </div>
    </div>
  );

  // ── ADMIN : plein écran, pas de header ────────────────────────────────────

  if (role === "admin") {
    return <AdminDashboard user={user} profil={profil} onLogout={deconnexion} />;
  }

  // ── BUREAU : demandes de devis + planning en consultation, sans montants ──

  if (role === "bureau") {
    return <BureauDashboard user={user} profil={profil} onLogout={deconnexion} />;
  }

  // ── TECHNICIEN : layout mobile avec header + bottom nav ───────────────────

  // displayName n'est pas rempli par la console : repli sur users/{uid}.prenom
  const prenom    = user?.displayName?.split(" ")[0] || profil?.prenom?.split(" ")[0] || "Équipe";
  const initiales = (user?.displayName || user?.email || "?").slice(0, 2).toUpperCase();

  return (
    <div style={{display:"flex",flexDirection:"column",height:"100vh",overflow:"hidden",background:"#f0ede8"}}>

      {/* ── Header dark ── */}
      <header style={{
        background:"#111d1b", padding:"12px 16px",
        display:"flex", alignItems:"center", justifyContent:"space-between",
        flexShrink:0, zIndex:10,
      }}>
        <span style={{fontSize:17,fontWeight:700,color:"#35B499",letterSpacing:"-0.5px"}}>
          Cocon+
        </span>
        <div style={{display:"flex",alignItems:"center",gap:8}}>
          {/* Rafraîchir */}
          <button
            onClick={() => setRefreshTrigger(t => t + 1)}
            style={{width:30,height:30,borderRadius:8,border:"0.5px solid rgba(255,255,255,0.12)",background:"rgba(255,255,255,0.06)",display:"flex",alignItems:"center",justifyContent:"center",cursor:"pointer",fontSize:15,color:"rgba(255,255,255,0.55)"}}
            title="Rafraîchir"
          >↻</button>
          {/* Nom + Avatar */}
          <span style={{fontSize:11,color:"rgba(255,255,255,0.55)"}}>{prenom}</span>
          <div style={{width:28,height:28,borderRadius:"50%",background:"#35B499",display:"flex",alignItems:"center",justifyContent:"center",fontSize:10,fontWeight:700,color:"white"}}>
            {initiales}
          </div>
          {/* Déconnexion */}
          <button
            onClick={deconnexion}
            style={{width:30,height:30,borderRadius:8,border:"0.5px solid rgba(231,76,60,0.35)",background:"rgba(255,255,255,0.06)",display:"flex",alignItems:"center",justifyContent:"center",cursor:"pointer",fontSize:14,color:"rgba(231,76,60,0.75)"}}
            title="Déconnexion"
          >⏻</button>
        </div>
      </header>

      {/* ── Contenu principal ── */}
      <main style={{flex:1,overflowY:"auto"}}>
        {/* Les deux restent en place, l'un sous l'autre : ni bon ouvert ni demande en cours de saisie perdus */}
        <div style={{display:tab==="materiel"?"none":"block"}}>
          <TechDashboard
            user={user}
            tab={tab}
            refreshTrigger={refreshTrigger}
            profil={profil}
          />
        </div>
        {materielVu && (
          <div style={{display:tab==="materiel"?"block":"none"}}>
            <Garde><MaterielTech user={user} profil={profil} /></Garde>
          </div>
        )}
      </main>

      {/* ── Navigation bas ── */}
      <nav style={{
        display:"flex", background:"white",
        borderTop:"0.5px solid #e0ddd8", flexShrink:0, zIndex:10,
      }}>
        {[
          { key:"interventions", label:"Interventions", icon:"📋" },
          { key:"planning",      label:"Planning",      icon:"📅" },
          { key:"materiel",      label:"Matériel",      icon:"🧰" },
        ].map(({ key, label, icon }) => {
          const active = tab === key;
          return (
            <button
              key={key}
              onClick={() => { setTab(key); if (key === "materiel") setMaterielVu(true); }}
              style={{
                flex:1, display:"flex", flexDirection:"column", alignItems:"center",
                padding:"10px 8px 8px", gap:3, cursor:"pointer",
                border:"none", background:"transparent",
              }}
            >
              <span style={{fontSize:20,color:active?"#35B499":"#aaa"}}>{icon}</span>
              <span style={{fontSize:9,fontWeight:active?600:400,color:active?"#35B499":"#aaa"}}>{label}</span>
              {active && <div style={{width:4,height:4,borderRadius:"50%",background:"#35B499",marginTop:2}}/>}
            </button>
          );
        })}
      </nav>

    </div>
  );
}
