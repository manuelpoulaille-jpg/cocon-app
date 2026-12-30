import React, { useState, useEffect } from "react";
import { db } from "../firebase";
import { localiserAdresse, distanceKm, BASE_COCON } from "../geoMartinique";
import PrestationsEditor, { newPrestation } from "./PrestationsEditor";
import emailjs from "@emailjs/browser";
import {
  collection, getDocs, getDoc, addDoc, deleteDoc, doc, updateDoc, writeBatch, Timestamp,
} from "firebase/firestore";

const TECH_COLORS_MAP = {
  "Dimitri": "#35B499",
  "Georges": "#E8845C",
  "Equipe":  "#5C8EE8",
};
const TECH_COLORS_ARRAY = ["#35B499","#E8845C","#5C8EE8","#E85C9A","#8E5CE8","#C8A84B"];
const HOURS = Array.from({ length: 12 }, (_, i) => i + 7);
const TYPES_INTERVENTION = [
  "Dératisation","Désinsectisation","Désinfection",
  "Anti-termites","Anti-chauves-souris","Étanchéité","Rénovation toiture","Autre",
];
const TECHS_DEFAULT = ["Dimitri","Georges","Equipe"];

// ── Entreprises : Cocon+ par défaut, Termit'iles en bleu ──
const COCON = "Cocon+";
const TERMITILES = "Termit'iles";
const TERMITILES_BLUE = "#2E6FD8";
const isTermitiles = (b) => b?.entreprise === TERMITILES;
const nomEntreprise = (b) => (isTermitiles(b) ? TERMITILES : COCON);

const EntrepriseToggle = ({ value, onChange }) => (
  <div style={{display:"flex",gap:6,padding:4,borderRadius:10,background:"var(--color-background-secondary)"}}>
    {[COCON, TERMITILES].map(e => {
      const active = (value || COCON) === e;
      const color = e === TERMITILES ? TERMITILES_BLUE : "#35B499";
      return (
        <button key={e} type="button" onClick={() => onChange(e)}
          style={{flex:1,padding:"9px 10px",borderRadius:8,border:"none",cursor:"pointer",fontSize:13,
            fontWeight:active?700:500,background:active?color:"transparent",
            color:active?"white":"var(--color-text-secondary)",transition:"all .15s"}}>
          {e}
        </button>
      );
    })}
  </div>
);
const CELL_HEIGHT = 68;

const fmtDate = (d) =>
  d.toLocaleDateString("fr-CA", { timeZone: "America/Martinique" });

const getWeekFrom = (monday) =>
  Array.from({ length: 7 }, (_, i) => {
    const d = new Date(monday);
    d.setDate(monday.getDate() + i);
    return d;
  });

const getCurrentMonday = () => {
  // Récupère la date actuelle en Martinique sous forme "YYYY-MM-DD"
  const todayStr = new Date().toLocaleDateString("fr-CA", { timeZone: "America/Martinique" });
  // Utilise midi (T12:00:00) pour éviter tout décalage de jour lors des conversions timezone
  const today = new Date(todayStr + "T12:00:00");
  const day = today.getDay();
  const diff = day === 0 ? -6 : 1 - day;
  const monday = new Date(today);
  monday.setDate(today.getDate() + diff);
  return monday;
};

const extractVille = (adresse) => {
  if (!adresse) return "";
  const match = adresse.match(/972\d{2}\s+([^,\n]+)/i);
  return match ? match[1].trim() : "";
};

// Calcule la durée en heures entre deux heures "HH:MM"
const getDurationHours = (debut, fin) => {
  if (!debut || !fin) return 1;
  const [dh, dm] = debut.split(":").map(Number);
  const [fh, fm] = fin.split(":").map(Number);
  const duration = (fh * 60 + fm - dh * 60 - dm) / 60;
  return Math.max(0.25, duration);
};

// Calcule le décalage vertical en px depuis le début de la grille (7h = 0)
const getTopOffset = (heure) => {
  if (!heure) return 0;
  const [h, m] = heure.split(":").map(Number);
  return (h - 7 + m / 60) * CELL_HEIGHT;
};

const GRID_HEIGHT = 12 * CELL_HEIGHT; // 7h → 18h

// Calcule l'heure de fin par défaut (+2h)
const defaultHeureFinPrevue = (heurePrevue) => {
  if (!heurePrevue) return "10:00";
  const [h, m] = heurePrevue.split(":").map(Number);
  const fin = h + 2;
  return `${String(Math.min(fin, 20)).padStart(2,"0")}:${String(m).padStart(2,"0")}`;
};

// Liste toutes les dates (YYYY-MM-DD) entre début et fin, incluses
const getDateRange = (start, end) => {
  if (!start) return [];
  const days = [];
  const cur = new Date(start + "T12:00:00");
  const last = new Date((end || start) + "T12:00:00");
  while (cur <= last) {
    days.push(fmtDate(cur));
    cur.setDate(cur.getDate() + 1);
  }
  return days;
};

// Formate une date YYYY-MM-DD en libellé court (ex: "mar. 15 juil.")
const fmtDayShort = (dateStr) =>
  new Date(dateStr + "T12:00:00").toLocaleDateString("fr-FR", { weekday: "short", day: "numeric", month: "short" });

const statutBg = (s) =>
  ({ planifié:"#d4f0ea","en cours":"#fff0e0",terminé:"#35B499" }[s] || "#eee");

// ── Propositions de créneaux au client (lien WhatsApp → page publique ?rdv=<jeton>) ──
// Le jeton est l'identifiant du document rdvPropositions : il doit être impossible à deviner.
const genererToken = () => {
  const chars = "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789";
  const valeurs = new Uint32Array(24);
  window.crypto.getRandomValues(valeurs);
  return Array.from(valeurs, n => chars[n % chars.length]).join("");
};

const MAX_CRENEAUX = 4;

// Durée habituelle par type d'intervention (minutes) : fixe la fin des créneaux proposés
const DUREES_TYPE = {
  "Dératisation":60, "Désinsectisation":60, "Désinfection":90,
  "Anti-termites":300, "Rénovation toiture":300, "Étanchéité":300, "Anti-chauves-souris":300,
};
const DUREE_DEFAUT = 120;

// Journée de travail des équipes
const JOURNEE_DEBUT = "07:30";
const JOURNEE_FIN   = "14:00";
const JOURS_TRAVAILLES = [1, 2, 3, 4, 5]; // lundi → vendredi
const HORIZON_SUGGESTIONS = 21;           // jours examinés pour les suggestions

// Arrondit une heure "HH:MM" au quart d'heure (supérieur ou inférieur)
const arrondir15 = (heure, versLeHaut) => {
  const [h, m] = heure.split(":").map(Number);
  const t = versLeHaut ? Math.ceil((h * 60 + m) / 15) * 15 : Math.floor((h * 60 + m) / 15) * 15;
  return `${String(Math.floor(t / 60)).padStart(2,"0")}:${String(t % 60).padStart(2,"0")}`;
};
const DUREES_CHOIX = [30, 60, 90, 120, 180, 240, 300, 360, 480];

// Interventions longues : on essaie d'en faire une seule par jour et par famille
const FAMILLES_UNE_PAR_JOUR = [["Anti-termites"], ["Rénovation toiture","Étanchéité"], ["Anti-chauves-souris"]];
const familleDuType = (type) => FAMILLES_UNE_PAR_JOUR.find(f => f.includes(type));

const ajouterMinutes = (heure, minutes) => {
  const [h, m] = (heure || "08:00").split(":").map(Number);
  const total = Math.min(h * 60 + m + minutes, 23 * 60 + 59);
  return `${String(Math.floor(total / 60)).padStart(2,"0")}:${String(total % 60).padStart(2,"0")}`;
};

const retirerMinutes = (heure, minutes) => {
  const [h, m] = heure.split(":").map(Number);
  const total = Math.max(h * 60 + m - minutes, 0);
  return `${String(Math.floor(total / 60)).padStart(2,"0")}:${String(total % 60).padStart(2,"0")}`;
};

// 60 → "1h", 90 → "1h30", 30 → "30 min"
const fmtDuree = (minutes) => {
  const h = Math.floor(minutes / 60), m = minutes % 60;
  return h ? `${h}h${m ? String(m).padStart(2,"0") : ""}` : `${m} min`;
};

// Durée d'une proposition (les premières propositions n'avaient pas de dureeMinutes)
const dureeProposition = (p) => {
  if (p.dureeMinutes) return p.dureeMinutes;
  const c = (p.creneaux || [])[0];
  if (!c?.debut || !c?.fin) return DUREE_DEFAUT;
  const [dh, dm] = c.debut.split(":").map(Number), [fh, fm] = c.fin.split(":").map(Number);
  return fh * 60 + fm - dh * 60 - dm;
};

const avecDuree = (f, minutes) => ({
  ...f, dureeMinutes: minutes,
  creneaux: (f.creneaux || []).map(c => ({ ...c, fin: ajouterMinutes(c.debut, minutes) })),
});
const PROP_OUVERTES = ["en attente", "choisi", "aucun"];
const PROP_COULEUR = "#8B6A4E";

// E-mail de proposition : même compte EmailJS que les comptes rendus, modèle « Proposition de créneaux »
const EMAILJS_SERVICE              = "service_6ham4ay";
const EMAILJS_TEMPLATE_PROPOSITION = "template_proposition";
const EMAILJS_KEY                  = "JPyrwrjE8dQD_dT0a";

// Contrats d'entretien : prestation du contrat → type d'intervention du planning
const TYPE_DEPUIS_PRESTATION = {
  "Désinsectisation":"Désinsectisation", "Dératisation":"Dératisation", "Désinfection":"Désinfection",
  "Traitement anti-termites":"Anti-termites", "Traitement anti-chauves-souris":"Anti-chauves-souris",
  "Étanchéité de toiture":"Étanchéité",
};

// Les fiches contrat ont souvent « 0696… / 0596… » : on garde le portable (WhatsApp)
const telPrincipal = (tel) => {
  const nums = (tel || "").split(/[/,;]/).map(t => t.trim()).filter(Boolean);
  return nums.find(t => /^(\+?596|0)6/.test(t.replace(/\s/g, ""))) || nums[0] || "";
};

// Texte → HTML sûr pour le modèle EmailJS (variables en triple accolades)
const enHtml = (texte) => (texte || "")
  .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/\n/g, "<br>");

const fmtTimestamp = (ts) => ts?.toDate
  ? ts.toDate().toLocaleString("fr-FR", { timeZone:"America/Martinique", day:"numeric", month:"short", hour:"2-digit", minute:"2-digit" })
  : "";

// masquerMontants : vue « bureau », sans le CA prévisionnel.
export default function PlanningDashboard({ user, isAdmin: isAdminProp, onOpenBon, masquerMontants = false }) {
  const isAdmin = isAdminProp !== undefined ? isAdminProp : user?.role === "admin";

  const [weekOffset, setWeekOffset] = useState(0);

  const getMonday = (offset) => {
    const currentMonday = getCurrentMonday();
    const m = new Date(currentMonday);
    m.setDate(currentMonday.getDate() + offset * 7);
    return m;
  };

  const monday     = getMonday(weekOffset);
  const week1      = getWeekFrom(monday);
  const rangeStart = fmtDate(week1[0]);
  const rangeEnd   = fmtDate(week1[6]);

  const [bons, setBons]             = useState([]);
  const [indispos, setIndispos]     = useState([]);
  const [techColors, setTechColors] = useState({ ...TECH_COLORS_MAP });
  const [loading, setLoading]       = useState(true);
  const [saving, setSaving]         = useState(false);
  const [formStep, setFormStep]     = useState(null);
  const [form, setForm]             = useState({});
  const [selectedBon, setSelectedBon] = useState(null);
  const [editingBon,  setEditingBon]  = useState(null);
  const [waPanel,  setWaPanel]  = useState(false);
  const [waMessage, setWaMessage] = useState("");
  const [waNextWeekBons, setWaNextWeekBons] = useState([]);
  const [waCopied, setWaCopied] = useState(false);
  const [propositions, setPropositions] = useState([]);   // rdvPropositions encore ouvertes (admin)
  const [selectedProp, setSelectedProp] = useState(null);
  const [suggestions, setSuggestions]   = useState(null);  // créneaux suggérés selon la localisation
  const [propPrive, setPropPrive]       = useState(null);  // infos client de la proposition ouverte
  const [propEnvoi, setPropEnvoi]       = useState(null);  // { texte, tel, email, haut, bas, lien, bouton } : message à envoyer au client
  const [emailProp, setEmailProp]       = useState("");    // "", "sending", "sent" ou "error: …"
  const [contratsProp, setContratsProp] = useState(null);  // contrats d'entretien non résiliés (chargés à la 1re proposition)
  const [propErreur, setPropErreur]     = useState("");
  const [annulConfirm, setAnnulConfirm] = useState(false);
  const [copie, setCopie]               = useState("");
  const [tousBons, setTousBons]         = useState([]);
  const [indispoFormOpen, setIndispoFormOpen] = useState(false);
  const [indispoData, setIndispoData] = useState({ techNom:"",dateDebut:"",dateFin:"",motif:"Absent",jourUnique:false });

  useEffect(() => { fetchData(); }, [weekOffset]);

  const fetchData = async () => {
    setLoading(true);
    try {
      const bonsSnap = await getDocs(collection(db,"bons"));
      const allBons  = bonsSnap.docs.map(d => ({ id:d.id,...d.data() }));
      const filtered = allBons.filter(b => b.datePrevue >= rangeStart && b.datePrevue <= rangeEnd);
      setBons(filtered);
      setTousBons(allBons);
      const names = [...new Set(filtered.map(b=>b.techNom).filter(Boolean))];
      const colors = { ...TECH_COLORS_MAP };
      names.forEach((name,i) => { if (!colors[name]) colors[name] = TECH_COLORS_ARRAY[i % TECH_COLORS_ARRAY.length]; });
      setTechColors(colors);
      const indisposSnap = await getDocs(collection(db,"indispos"));
      setIndispos(indisposSnap.docs.map(d => ({ id:d.id,...d.data() })));
      if (isAdmin) {
        try {
          const propSnap = await getDocs(collection(db,"rdvPropositions"));
          setPropositions(propSnap.docs.map(d => ({ id:d.id,...d.data() })).filter(p => PROP_OUVERTES.includes(p.statut)));
        } catch(e) { console.error("Lecture des propositions de créneaux:", e); }
      }
    } catch(e) { console.error("Planning fetchData error:", e); }
    setLoading(false);
  };

  const techList = [...new Set([...TECHS_DEFAULT,...bons.map(b=>b.techNom).filter(Boolean)])];

  const getBonsForSlot = (day, hour) => {
    const dateStr = fmtDate(day);
    return bons.filter(b => {
      // Bon multi-jours : apparaît si dateStr est dans l'intervalle
      const start = b.datePrevue;
      const end   = b.dateFinPrevue || b.datePrevue;
      if (dateStr < start || dateStr > end) return false;
      // Pour l'heure : on ne filtre par heure que sur le jour de début
      if (dateStr === start) {
        const h = parseInt((b.heurePrevue||"0:00").split(":")[0]);
        return h === hour;
      }
      // Sur les jours suivants, afficher dans le premier créneau (7h)
      return hour === 7;
    });
  };

  const isToday      = (day) => fmtDate(day) === fmtDate(new Date());
  const isDayIndispo = (dateStr) => indispos.some(i => i.dateDebut <= dateStr && i.dateFin >= dateStr);

  const handleCellClick = (dateStr, hour) => {
    if (!isAdmin) return;
    const hStr = `${String(hour).padStart(2,"0")}:00`;
    setForm({ entreprise:COCON, datePrevue:dateStr, horaires:{ [dateStr]:{ debut:hStr, fin:defaultHeureFinPrevue(hStr) } } });
    setFormStep(1);
  };

  const handleAddButton = () => {
    const hStr = "08:00";
    const defaultDate = fmtDate(new Date());
    setForm({ entreprise:COCON, datePrevue:defaultDate, horaires:{ [defaultDate]:{ debut:hStr, fin:defaultHeureFinPrevue(hStr) } } });
    setFormStep(1);
  };

  const handleProposerButton = () => {
    setPropErreur("");
    setSuggestions(null);
    setForm({ mode:"proposition", entreprise:COCON, dureeMinutes:DUREE_DEFAUT,
      creneaux:[{ date:"", debut:JOURNEE_DEBUT, fin:ajouterMinutes(JOURNEE_DEBUT, DUREE_DEFAUT) }] });
    setFormStep(1);
    if (!contratsProp) {
      getDocs(collection(db,"contrats"))
        .then(snap => setContratsProp(snap.docs.map(d => ({ id:d.id, ...d.data() }))
          .filter(c => c.statut !== "résilié")
          .sort((a,b) => (a.clientNom || "").localeCompare(b.clientNom || ""))))
        .catch(e => { console.error("Lecture des contrats:", e); setContratsProp([]); });
    }
  };

  // Proposition pour un contrat d'entretien : client, adresse, type, prix et prestations repris du contrat
  const choisirContrat = (id) => {
    const c = (contratsProp || []).find(x => x.id === id);
    if (!c) {
      setForm(f => ({ ...f, contratId:"", contratRef:"", contratActif:false, prestationsContrat:"" }));
      return;
    }
    const prestations = c.prestations || [];
    const types = prestations.map(p => TYPE_DEPUIS_PRESTATION[p] || "Autre");
    const minutes = types.length ? Math.max(...types.map(t => DUREES_TYPE[t] || DUREE_DEFAUT)) : DUREE_DEFAUT;
    setForm(f => avecDuree({
      ...f,
      contratId:c.id, contratRef:c.ref || "", contratActif:c.statut === "actif",
      prestationsContrat:prestations.join(", "),
      type:types[0] || f.type || "",
      adresseIntervention:c.adresseIntervention || c.clientAdresse || f.adresseIntervention || "",
      clientSociete:c.clientResponsable ? c.clientNom : "",
      clientNom:c.clientResponsable || c.clientNom || "",
      clientPrenom:"",
      clientTel:telPrincipal(c.clientTel),
      clientEmail:c.clientEmail || "",
      adresseFacturation:c.clientAdresse || "",
      montantFacture:parseFloat(c.montantTTC) > 0 ? String(c.montantTTC) : "",
      demandeClient:`Contrat d'entretien ${c.ref || ""} (${c.nbPassages || "?"} passages/an) : ${prestations.join(", ")}`,
      prestations:prestations.map(p => newPrestation(`${p} — passage d'entretien`)),
    }, minutes));
  };

  // Ce qui gêne un créneau proposé : chevauchements, et intervention longue de la même famille le même jour
  const occupations = (c, type) => {
    if (!c.date || !c.debut || !c.fin) return { chevauchements:[], memeJour:[] };
    const chevauche = (debut, fin) => debut && fin && debut < c.fin && fin > c.debut;
    const slotsProposes = propositions
      .flatMap(p => (p.creneaux||[]).map((x, i) => ({ p, x, i })))
      .filter(({ p, x, i }) => x.date === c.date && (p.statut === "en attente" || p.choix === i));
    const bonsDuJour = tousBons.filter(b => b.datePrevue === c.date);
    const chevauchements = [
      ...bonsDuJour
        .filter(b => chevauche(b.heurePrevue, b.heureFinPrevue || defaultHeureFinPrevue(b.heurePrevue)))
        .map(b => `${b.heurePrevue}–${b.heureFinPrevue||"?"} ${b.clientNom} (${b.techNom})`),
      ...slotsProposes.filter(({ x }) => chevauche(x.debut, x.fin)).map(({ p, x }) => `${x.debut}–${x.fin} ${p.clientNom} (proposé)`),
    ];
    // Les retouches, courtes, ne comptent pas dans la limite d'une intervention longue par jour
    const famille = familleDuType(type);
    const memeJour = !famille ? [] : [
      ...bonsDuJour.filter(b => !b.isRetouche && famille.includes(b.type)).map(b => `${b.clientNom} (${b.type})`),
      ...[...new Map(slotsProposes.filter(({ p }) => famille.includes(p.type)).map(({ p }) => [p.id, p])).values()]
        .map(p => `${p.clientNom} (${p.type}, proposé)`),
    ];
    return { chevauchements, memeJour };
  };

  // ── Optimisation des trajets (propositions de créneaux) ──────────────────

  // Ce qui occupe l'équipe concernée ce jour-là (bons + créneaux proposés), trié par heure
  const tourneeDuJour = (date, techNom) => {
    const concerne = (t) => techNom === "Equipe" || !t || t === techNom || t === "Equipe";
    return [
      ...tousBons
        .filter(b => b.datePrevue === date && !isTermitiles(b) && concerne(b.techNom))
        .map(b => ({ debut:b.heurePrevue, fin:b.heureFinPrevue || defaultHeureFinPrevue(b.heurePrevue), nom:b.clientNom,
          type:b.type, isRetouche:b.isRetouche, lieu:localiserAdresse(b.adresseIntervention || b.clientAdresse) })),
      ...propositions
        .flatMap(p => (p.creneaux||[]).map((x, i) => ({ p, x, i })))
        .filter(({ p, x, i }) => x.date === date && (p.statut === "en attente" || p.choix === i) && concerne(p.techNom))
        .map(({ p, x }) => ({ debut:x.debut, fin:x.fin, nom:`${p.clientNom} (proposé)`, type:p.type, lieu:localiserAdresse(p.adresse) })),
    ].filter(o => o.debut).sort((a, b) => a.debut.localeCompare(b.debut));
  };

  // Kilomètres ajoutés à la tournée en plaçant le client entre l'intervention d'avant et celle d'après
  // (départ et retour au siège quand il n'y a rien avant ou après)
  const detour = (lieuClient, date, debut, fin, techNom) => {
    const tournee = tourneeDuJour(date, techNom).filter(o => o.lieu);
    const avant = [...tournee].reverse().find(o => o.fin <= debut);
    const apres = tournee.find(o => o.debut >= fin);
    const a = avant ? avant.lieu : BASE_COCON, b = apres ? apres.lieu : BASE_COCON;
    const km = distanceKm(a, lieuClient) + distanceKm(lieuClient, b) - distanceKm(a, b);
    return { km: Math.max(0, Math.round(km)), avant, apres };
  };

  const libelleDetour = (km) => km <= 1 ? "sur le trajet" : `détour ≈ ${km} km`;

  const raisonTrajet = (s) => {
    const lieu = (o) => o.lieu ? ` à ${o.lieu.commune}` : "";
    if (!s.avant && !s.apres) return "Journée libre : aller-retour depuis le siège";
    return [
      s.avant && `après ${s.avant.nom}${lieu(s.avant)} (fin ${fmtHeure(s.avant.fin)})`,
      s.apres && `avant ${s.apres.nom}${lieu(s.apres)} (${fmtHeure(s.apres.debut)})`,
    ].filter(Boolean).join(", ").replace(/^./, c => c.toUpperCase());
  };

  // Meilleur créneau de chaque jour ouvré à venir (le moins de détour), les 5 meilleurs jours
  const suggererCreneaux = (f) => {
    const lieuClient = localiserAdresse(f.adresseIntervention);
    if (!lieuClient || !f.type || !f.techNom) return [];
    const duree = f.dureeMinutes || DUREE_DEFAUT;
    const famille = familleDuType(f.type);
    const datesPrises = new Set((f.creneaux || []).map(c => c.date).filter(Boolean));
    const parJour = [];
    for (let n = 1; n <= HORIZON_SUGGESTIONS; n++) {
      const date = fmtDate(new Date(Date.now() + n * 86400000));
      if (!JOURS_TRAVAILLES.includes(new Date(date + "T12:00:00").getDay()) || datesPrises.has(date)) continue;
      if (f.techNom !== "Equipe" && indispos.some(i => i.techNom === f.techNom && i.dateDebut <= date && i.dateFin >= date)) continue;
      const tournee = tourneeDuJour(date, f.techNom);
      if (famille && tournee.some(o => !o.isRetouche && famille.includes(o.type))) continue;
      // Trous libres dans la journée de travail
      const trous = [];
      let curseur = JOURNEE_DEBUT;
      tournee.forEach(o => { if (o.debut > curseur) trous.push([curseur, o.debut]); if (o.fin > curseur) curseur = o.fin; });
      if (curseur < JOURNEE_FIN) trous.push([curseur, JOURNEE_FIN]);
      const candidats = trous.map(([libreDe, libreA]) => {
        // En début de journée, on arrive juste à temps pour enchaîner avec l'intervention suivante ; sinon juste après la précédente
        let debut = libreDe === JOURNEE_DEBUT && libreA !== JOURNEE_FIN
          ? arrondir15(retirerMinutes(libreA, duree), false) : arrondir15(libreDe, true);
        if (debut < JOURNEE_DEBUT) debut = JOURNEE_DEBUT;
        const fin = ajouterMinutes(debut, duree);
        return fin <= libreA ? { date, debut, fin, ...detour(lieuClient, date, debut, fin, f.techNom) } : null;
      }).filter(Boolean);
      if (candidats.length) parJour.push(candidats.sort((a, b) => a.km - b.km)[0]);
    }
    return parJour.sort((a, b) => a.km - b.km || a.date.localeCompare(b.date)).slice(0, 5);
  };

  const ouvrirProposition = async (p) => {
    setSelectedProp(p);
    setPropPrive(null);
    setPropErreur("");
    setAnnulConfirm(false);
    try {
      const snap = await getDoc(doc(db,"rdvPropositions",p.id,"prive","bon"));
      setPropPrive(snap.exists() ? snap.data() : {});
    } catch(e) { console.error("Lecture proposition:", e); setPropPrive({}); }
  };

  const handleBonClick = (e, bon) => {
    e.stopPropagation();
    setSelectedBon(bon);
  };

  // Recalcule la map des horaires par jour quand la plage de dates change,
  // en conservant les horaires déjà saisis pour les jours toujours présents.
  const syncHoraires = (f) => {
    const dates = getDateRange(f.datePrevue, f.dateFinPrevue || f.datePrevue);
    const horaires = {};
    dates.forEach((d, i) => {
      if (f.horaires && f.horaires[d]) { horaires[d] = f.horaires[d]; return; }
      if (i === 0) {
        horaires[d] = { debut: f.horaires?.[d]?.debut || "08:00", fin: f.horaires?.[d]?.fin || defaultHeureFinPrevue("08:00") };
      } else {
        horaires[d] = { debut: "08:00", fin: "17:00" };
      }
    });
    return horaires;
  };

  const createBon = async () => {
    if (!form.clientNom || !form.adresseIntervention) return;
    setSaving(true);
    try {
      const dates = getDateRange(form.datePrevue, form.dateFinPrevue || form.datePrevue);
      const joursTotal = dates.length;
      const baseRef = "INT-" + Date.now().toString().slice(-6);
      for (let i = 0; i < dates.length; i++) {
        const d = dates[i];
        const horaire = form.horaires?.[d] || { debut: "08:00", fin: "17:00" };
        const ref = joursTotal > 1 ? `${baseRef}-J${i + 1}` : baseRef;
        await addDoc(collection(db,"bons"), {
          ref, refBase: baseRef, jourNum: i + 1, joursTotal,
          entreprise: form.entreprise || COCON,
          clientSociete:form.clientSociete||"", clientNom:form.clientNom||"",
          clientPrenom:form.clientPrenom||"", clientTel:form.clientTel||"",
          clientEmail:form.clientEmail||"", adresseFacturation:form.adresseFacturation||"",
          adresseIntervention:form.adresseIntervention||"", clientAdresse:form.adresseIntervention||"",
          demandeClient:form.demandeClient||"", numDevis:form.numDevis||"",
          signataire:form.signataire||"", types:[form.type], type:form.type,
          datePrevue:d, heurePrevue:horaire.debut, heureFinPrevue:horaire.fin, techNom:form.techNom, techId:"",
          statut:"planifié", createdAt:Timestamp.now(),
          heureArrivee:null, heureFin:null, obsCocon:"", obsClient:"",
          signatureTech:null, signatureClient:null, emailEnvoye:false,
          // Le montant facturé n'est porté que par le bon du 1er jour, pour éviter de le compter plusieurs fois.
          montantFacture:(i === 0 && form.montantFacture) ? parseFloat(form.montantFacture) : null,
          numVisite:form.numVisite||"1",
          isRetouche:form.isRetouche||false,
          statutFacture:"a_facturer",
          // Lignes du devis à cocher par le technicien ; sur plusieurs jours, chaque bon du jour reste clôturable
          prestations:(form.prestations||[]).filter(p=>p.label.trim()).map(p=>({ ...p, label:p.label.trim() })),
          prestationsNonBloquantes:joursTotal > 1,
        });
      }
      // Bon créé depuis une proposition de créneaux : la proposition est close
      if (form.propositionToken) {
        try { await updateDoc(doc(db,"rdvPropositions",form.propositionToken), { statut:"planifié" }); }
        catch(e) { console.error("Clôture de la proposition:", e); }
      }
      setFormStep(null); setForm({}); await fetchData();
    } catch(e) { console.error("Erreur création bon:", e); }
    setSaving(false);
  };

  const [indispoError, setIndispoError] = useState("");

  const createIndispo = async () => {
    if (!indispoData.techNom||!indispoData.dateDebut) return;
    setSaving(true);
    setIndispoError("");
    try {
      const dataToSave = {
        techNom:   indispoData.techNom,
        dateDebut: indispoData.dateDebut,
        dateFin:   indispoData.jourUnique ? indispoData.dateDebut : indispoData.dateFin,
        motif:     indispoData.motif,
      };
      await addDoc(collection(db,"indispos"), dataToSave);
      setIndispoFormOpen(false);
      setIndispoData({ techNom:"",dateDebut:"",dateFin:"",motif:"Absent",jourUnique:false });
      setIndispoError("");
      await fetchData();
    } catch(e) {
      console.error("Erreur indispo:", e);
      setIndispoError("Erreur : " + (e?.message || "Vérifiez les règles Firestore pour la collection 'indispos'"));
    }
    setSaving(false);
  };

  const deleteIndispo = async (id) => {
    try { await deleteDoc(doc(db,"indispos",id)); await fetchData(); } catch(e) {}
  };

  const saveEditBon = async () => {
    if (!editingBon) return;
    setSaving(true);
    try {
      await updateDoc(doc(db,"bons",editingBon.id), {
        datePrevue:     editingBon.datePrevue,
        dateFinPrevue:  editingBon.dateFinPrevue || "",
        heurePrevue:    editingBon.heurePrevue,
        heureFinPrevue: editingBon.heureFinPrevue || "",
        techNom:        editingBon.techNom,
        type:           editingBon.type,
        types:          [editingBon.type],
        entreprise:     editingBon.entreprise || COCON,
      });
      setEditingBon(null);
      setSelectedBon(null);
      await fetchData();
    } catch(e) { console.error("Erreur modification bon:", e); }
    setSaving(false);
  };

  // ── Confirmation / rappel RDV (par bon) ──────────────────────────────────

  const fmtDateLong = (str) => str
    ? new Date(str + "T12:00:00").toLocaleDateString("fr-FR", { weekday:"long", day:"numeric", month:"long" })
    : "—";

  const formatTelWa = (telRaw) => {
    const raw = (telRaw || "").replace(/\s/g, "");
    if (raw.startsWith("+")) return raw.slice(1);
    if (raw.startsWith("0696") || raw.startsWith("0697")) return "596" + raw.slice(1); // Martinique
    if (raw.startsWith("0")) return "33" + raw.slice(1); // France métropolitaine
    return raw;
  };

  const applyBonPatch = (bonId, patch) => {
    setBons(prev => prev.map(b => b.id === bonId ? { ...b, ...patch } : b));
    setSelectedBon(prev => (prev && prev.id === bonId) ? { ...prev, ...patch } : prev);
  };

  const envoyerConfirmation = async (bon) => {
    const prenom  = bon.clientPrenom || bon.clientNom || "client";
    const tel     = formatTelWa(bon.clientTel);
    const adresse = bon.adresseIntervention || bon.clientAdresse || "";
    const texte = `Bonjour ${prenom},\n\nNous vous confirmons votre rendez-vous avec Cocon+ :\n\n📅 ${fmtDateLong(bon.datePrevue)}\n🕐 ${bon.heurePrevue}\n🔧 ${bon.type}${adresse ? `\n📍 ${adresse}` : ""}\n\nNotre équipe sera présente à l'heure prévue.\nPour toute question : 0596 73 66 66\n\nCocon Plus SARL`;
    window.open(`https://web.whatsapp.com/send?phone=${tel}&text=${encodeURIComponent(texte)}`, "_blank");
    try {
      await updateDoc(doc(db, "bons", bon.id), { confirmationEnvoyee: true, dateConfirmation: Timestamp.now() });
      applyBonPatch(bon.id, { confirmationEnvoyee: true });
    } catch(e) { console.error("Erreur confirmation:", e); }
  };

  const envoyerRappel = async (bon) => {
    const prenom  = bon.clientPrenom || bon.clientNom || "client";
    const tel     = formatTelWa(bon.clientTel);
    const adresse = bon.adresseIntervention || bon.clientAdresse || "";
    const texte = `Bonjour ${prenom},\n\nPetit rappel : votre rendez-vous Cocon+ est prévu le ${fmtDateLong(bon.datePrevue)} à ${bon.heurePrevue} pour ${bon.type}.${adresse ? `\n📍 ${adresse}` : ""}\n\nÀ très bientôt,\nCocon Plus SARL`;
    window.open(`https://web.whatsapp.com/send?phone=${tel}&text=${encodeURIComponent(texte)}`, "_blank");
    try {
      await updateDoc(doc(db, "bons", bon.id), { rappelEnvoye: true, dateRappel: Timestamp.now() });
      applyBonPatch(bon.id, { rappelEnvoye: true });
    } catch(e) { console.error("Erreur rappel:", e); }
  };

  // ── Propositions de créneaux au client ───────────────────────────────────

  const copierTexte = async (texte, quoi) => {
    try {
      await navigator.clipboard.writeText(texte);
    } catch(e) {
      const ta = document.createElement("textarea");
      ta.value = texte;
      document.body.appendChild(ta);
      ta.select();
      document.execCommand("copy");
      document.body.removeChild(ta);
    }
    setCopie(quoi);
    setTimeout(() => setCopie(""), 3000);
  };

  // Texte de la proposition en deux parties, autour du lien (WhatsApp) ou du bouton (e-mail)
  const partiesProposition = (p) => {
    const plusieurs = p.creneaux.length > 1;
    const puces = ["1️⃣","2️⃣","3️⃣","4️⃣"];
    const lignes = p.creneaux.map((c, i) => {
      const jour = fmtDateLong(c.date);
      return `${plusieurs ? puces[i] : "📅"} ${jour.charAt(0).toUpperCase() + jour.slice(1)} à ${fmtHeure(c.debut)}`;
    }).join("\n");
    // Contrat actif : « dans le cadre de votre contrat » ; contrat pas encore signé (brouillon) : « entretien régulier »
    const intro = p.contratRef
      ? `${p.contratActif ? "Dans le cadre de votre contrat d'entretien" : "Pour votre entretien régulier"}, voici ${plusieurs ? "nos propositions de créneaux" : "notre proposition de créneau"} pour votre prochain passage :\n`
      : `Cocon+ vous propose ${plusieurs ? "plusieurs créneaux" : "un créneau"} pour votre intervention :\n`;
    return {
      haut: `Bonjour ${p.salutation},\n\n`
        + intro
        + `🔧 ${p.prestationsContrat || p.type}\n⏱️ Durée : environ ${fmtDuree(dureeProposition(p))}${p.adresse ? `\n📍 ${p.adresse}` : ""}\n\n`
        + `${lignes}\n\n`
        + `${plusieurs ? "Choisissez celui qui vous convient le mieux ici" : "Dites-nous s'il vous convient ici"} :`,
      bas: `Nous vous rappellerons ensuite pour confirmer le rendez-vous.\n`
        + `Pour toute question : 0596 73 66 66\nCocon Plus SARL`,
      bouton: plusieurs ? "Choisir mon créneau" : "Répondre à la proposition",
    };
  };

  const lienProposition = (token) => `${window.location.origin}/?rdv=${token}`;

  const messageProposition = (p, token) => {
    const { haut, bas } = partiesProposition(p);
    return `${haut}\n👉 ${lienProposition(token)}\n\n${bas}`;
  };

  // Ouvre l'écran « Message au client » (WhatsApp et/ou e-mail)
  const preparerEnvoi = (p, token, tel, email) => {
    setEmailProp("");
    setPropEnvoi({
      texte: messageProposition(p, token), tel: tel || "", email: (email || "").trim(),
      ...partiesProposition(p), lien: lienProposition(token),
    });
  };

  const envoyerEmailProposition = async () => {
    setEmailProp("sending");
    try {
      await emailjs.send(EMAILJS_SERVICE, EMAILJS_TEMPLATE_PROPOSITION, {
        to_email: propEnvoi.email,
        message_haut: enHtml(propEnvoi.haut), message_bas: enHtml(propEnvoi.bas),
        lien: propEnvoi.lien, bouton: propEnvoi.bouton,
      }, EMAILJS_KEY);
      setEmailProp("sent");
    } catch(e) {
      setEmailProp("error: " + (e?.text || e?.message || JSON.stringify(e)));
    }
  };

  // Enregistre la proposition : partie publique (lue par le client) + partie privée (infos du futur bon)
  const createProposition = async () => {
    if (!form.clientNom || !form.adresseIntervention || !form.clientTel) return;
    setSaving(true);
    setPropErreur("");
    try {
      const token    = genererToken();
      const creneaux = [...form.creneaux].sort((a,b) => (a.date + a.debut).localeCompare(b.date + b.debut));
      const { mode, creneaux: _creneaux, dureeMinutes, ...infosBon } = form;
      const publique = {
        salutation: form.clientPrenom || form.clientNom,
        type: form.type, adresse: form.adresseIntervention, creneaux,
        dureeMinutes: dureeMinutes || DUREE_DEFAUT,
        statut:"en attente", choix:null, commentaireClient:"", reponduLe:null,
        createdAt: Timestamp.now(),
        // Le client ne peut plus répondre à partir du jour du dernier créneau
        expireLe: Timestamp.fromDate(new Date(`${creneaux[creneaux.length-1].date}T00:00:00-04:00`)),
        clientNom: form.clientNom, clientPrenom: form.clientPrenom || "", techNom: form.techNom,
        ...(form.contratId ? {
          contratRef: form.contratRef, contratActif: !!form.contratActif, prestationsContrat: form.prestationsContrat || "",
        } : {}),
      };
      const batch = writeBatch(db);
      batch.set(doc(db,"rdvPropositions",token,"prive","bon"), { ...infosBon, createdAt: Timestamp.now() });
      batch.set(doc(db,"rdvPropositions",token), publique);
      await batch.commit();
      preparerEnvoi(publique, token, form.clientTel, form.clientEmail);
      setFormStep(null); setForm({});
      await fetchData();
    } catch(e) {
      console.error("Erreur création proposition:", e);
      setPropErreur("La proposition n'a pas pu être créée : " + (e?.message || "vérifiez les règles Firestore de la collection 'rdvPropositions'"));
    }
    setSaving(false);
  };

  const annulerProposition = async (p) => {
    try {
      await updateDoc(doc(db,"rdvPropositions",p.id), { statut:"annulé" });
      setSelectedProp(null);
      await fetchData();
    } catch(e) { setPropErreur("Annulation impossible : " + (e?.message || "")); }
  };

  // Après l'appel au client : ouvre le formulaire de bon, prérempli avec ses infos et le créneau choisi
  const creerBonDepuisProposition = (p) => {
    const { createdAt, ...infosBon } = propPrive || {};
    const c = p.choix !== null && p.choix !== undefined ? p.creneaux[p.choix] : null;
    setForm({
      ...infosBon,
      entreprise: infosBon.entreprise || COCON,
      datePrevue: c ? c.date : "", dateFinPrevue: "",
      horaires: c ? { [c.date]: { debut:c.debut, fin:c.fin } } : {},
      propositionToken: p.id,
    });
    setSelectedProp(null);
    setFormStep(1);
  };

  // ── WhatsApp (messages groupés planning) ─────────────────────────────────

  const TECH_EMOJIS = { "Dimitri":"🟢", "Georges":"🟠", "Equipe":"🔵" };

  const fmtHeure = (h) => {
    if (!h) return "?h";
    const [hh, mm] = h.split(":").map(Number);
    return mm === 0 ? `${hh}h` : `${hh}h${String(mm).padStart(2,"0")}`;
  };

  const generateWAMessage = (period, nextWeekBons = []) => {
    const todayDate = new Date();
    const tomDate   = new Date(); tomDate.setDate(todayDate.getDate() + 1);
    const todayStr  = fmtDate(todayDate);
    const tomStr    = fmtDate(tomDate);

    // Génère toutes les dates entre dateDebut et dateFin incluses
    const expandDays = (dateDebut, dateFin) => {
      const days = [];
      const cur = new Date(dateDebut + "T12:00:00");
      const end = new Date((dateFin || dateDebut) + "T12:00:00");
      while (cur <= end) {
        days.push(fmtDate(cur));
        cur.setDate(cur.getDate() + 1);
      }
      return days;
    };

    // Construit une map jour → [bons] en expandant les multi-jours
    const buildDayMap = (bonsList, rangeStart, rangeEnd) => {
      const map = {};
      bonsList.forEach(b => {
        const days = expandDays(b.datePrevue, b.dateFinPrevue || b.datePrevue);
        days.forEach(d => {
          if (d < rangeStart || d > rangeEnd) return;
          if (!map[d]) map[d] = [];
          map[d].push({ ...b, _displayDate: d });
        });
      });
      return map;
    };

    let header = "";
    let dayMap  = {};
    let rangeS  = "";
    let rangeE  = "";
    let filteredBons = [];

    if (period === "today") {
      header = `📅 *Planning Cocon+ · ${todayDate.toLocaleDateString("fr-FR",{weekday:"long",day:"numeric",month:"long"})}*`;
      filteredBons = bons;
      rangeS = todayStr; rangeE = todayStr;
    } else if (period === "tomorrow") {
      header = `📅 *Planning Cocon+ · ${tomDate.toLocaleDateString("fr-FR",{weekday:"long",day:"numeric",month:"long"})}*`;
      filteredBons = bons;
      rangeS = tomStr; rangeE = tomStr;
    } else if (period === "next_week") {
      const nextM   = getMonday(weekOffset + 1);
      const w2      = getWeekFrom(nextM);
      rangeS = fmtDate(w2[0]); rangeE = fmtDate(w2[6]);
      const d1 = w2[0].toLocaleDateString("fr-FR",{day:"numeric",month:"long"});
      const d2 = w2[6].toLocaleDateString("fr-FR",{day:"numeric",month:"long"});
      const nwLabel = weekOffset === 0 ? "semaine prochaine" : weekOffset === -1 ? "semaine en cours" : `semaine du ${d1}`;
      header = `📅 *Planning Cocon+ · ${nwLabel.charAt(0).toUpperCase()+nwLabel.slice(1)} · ${d1} – ${d2}*`;
      filteredBons = nextWeekBons;
    } else {
      rangeS = rangeStart; rangeE = rangeEnd;
      const d1 = week1[0].toLocaleDateString("fr-FR",{day:"numeric",month:"long"});
      const d2 = week1[6].toLocaleDateString("fr-FR",{day:"numeric",month:"long"});
      const weekLabel = weekOffset === 0 ? "semaine en cours" : weekOffset === 1 ? "semaine prochaine" : weekOffset === -1 ? "semaine dernière" : `semaine du ${d1}`;
      header = `📅 *Planning Cocon+ · ${weekLabel.charAt(0).toUpperCase()+weekLabel.slice(1)} · ${d1} – ${d2}*`;
      filteredBons = bons;
    }

    dayMap = buildDayMap(filteredBons, rangeS, rangeE);
    const days = Object.keys(dayMap).sort();

    if (days.length === 0) return `${header}\n\nAucune intervention prévue.`;

    const lines = [header, ""];
    const isMultiPeriod = period === "week" || period === "next_week";

    days.forEach(dateStr => {
      const dayBons = dayMap[dateStr].sort((a,b) => (a.heurePrevue||"").localeCompare(b.heurePrevue||""));

      if (isMultiPeriod) {
        const d = new Date(dateStr + "T12:00:00");
        const dayLabel = d.toLocaleDateString("fr-FR",{weekday:"short",day:"numeric",month:"short"});
        lines.push(`*${dayLabel.charAt(0).toUpperCase() + dayLabel.slice(1)}*`);
      }

      dayBons.forEach(b => {
        const techEmoji = TECH_EMOJIS[b.techNom] || "⚫";
        const prefix    = (b.isRetouche ? `${techEmoji}🔧` : techEmoji) + (isTermitiles(b) ? "🟦" : "");
        const estPremierJour = b._displayDate === b.datePrevue;
        const heure     = estPremierJour ? fmtHeure(b.heurePrevue) : "↪";
        const heureFin  = estPremierJour && b.heureFinPrevue ? ` → ${fmtHeure(b.heureFinPrevue)}` : "";
        const client    = b.clientSociete || `${b.clientNom} ${b.clientPrenom||""}`.trim();
        const ville     = extractVille(b.adresseIntervention||b.clientAdresse||"");
        const villeStr  = ville ? ` · ${ville}` : "";
        const jourStr   = b.joursTotal > 1 ? ` (J${b.jourNum}/${b.joursTotal})` : "";
        const entStr    = isTermitiles(b) ? " · *Termit'iles*" : "";
        lines.push(`${prefix} ${heure}${heureFin} ${client} → ${b.type}${villeStr}${jourStr}${entStr}`);
      });

      if (isMultiPeriod) lines.push("");
    });

    // Résumé — compter les bons uniques (pas les jours expanded)
    const uniqueBons = [...new Map(filteredBons.filter(b => {
      const bdays = expandDays(b.datePrevue, b.dateFinPrevue || b.datePrevue);
      return bdays.some(d => d >= rangeS && d <= rangeE);
    }).map(b => [b.id, b])).values()];
    const nbRetouches = uniqueBons.filter(b => b.isRetouche).length;
    const nbTermitiles = uniqueBons.filter(isTermitiles).length;
    const resumeBase = isMultiPeriod
      ? `${uniqueBons.length} intervention${uniqueBons.length>1?"s":""} · ${days.length} jour${days.length>1?"s":""}`
      : `${uniqueBons.length} intervention${uniqueBons.length>1?"s":""}`;
    const resumeRetouche = (nbRetouches > 0 ? ` (dont ${nbRetouches} retouche${nbRetouches>1?"s":""})` : "")
      + (nbTermitiles > 0 ? ` · ${nbTermitiles} Termit'iles` : "");

    lines.push("━━━━━━━━━━━━━");
    lines.push(resumeBase + resumeRetouche);
    lines.push(`🔗 ${window.location.origin}`);
    lines.push("");
    lines.push("*Légende*");
    lines.push(`${TECH_EMOJIS["Dimitri"]||"🟢"} Dimitri · ${TECH_EMOJIS["Georges"]||"🟠"} Georges · ${TECH_EMOJIS["Equipe"]||"🔵"} Equipe`);
    lines.push("🔧 Retouche · 🟦 Termit'iles");
    lines.push("");
    lines.push("_Cocon+ · 0596 73 66 66_");

    return lines.join("\n");
  };

  const handleWAPeriod = async (period) => {
    let nextWeekBons = [];
    if (period === "next_week") {
      const nextM   = getMonday(weekOffset + 1);
      const w2      = getWeekFrom(nextM);
      const w2start = fmtDate(w2[0]);
      const w2end   = fmtDate(w2[6]);
      try {
        const snap = await getDocs(collection(db,"bons"));
        const all  = snap.docs.map(d => ({ id:d.id,...d.data() }));
        nextWeekBons = all.filter(b => b.datePrevue >= w2start && b.datePrevue <= w2end);
      } catch(e) {}
    }
    const msg = generateWAMessage(period, nextWeekBons);
    setWaMessage(msg);
  };

  const openWhatsApp = async () => {
    try {
      await navigator.clipboard.writeText(waMessage);
      setWaCopied(true);
      setTimeout(() => setWaCopied(false), 4000);
    } catch(e) {
      // Fallback si clipboard non dispo
      const ta = document.createElement("textarea");
      ta.value = waMessage;
      document.body.appendChild(ta);
      ta.select();
      document.execCommand("copy");
      document.body.removeChild(ta);
      setWaCopied(true);
      setTimeout(() => setWaCopied(false), 4000);
    }
    window.open("https://web.whatsapp.com", "_blank");
  };

  const selectStyle = {
    width:"100%", padding:"10px 12px", fontSize:14,
    border:"0.5px solid var(--color-border-tertiary)", borderRadius:8,
    background:"var(--color-background-primary)", color:"var(--color-text-primary)",
  };

  const appliquerDuree = (minutes) => setForm(f => avecDuree(f, minutes));

  // Collaborateur, type, retouche : commun au bon et à la proposition de créneaux
  const carteIntervention = (
    <div className="card">
      <div className="card-title">Intervention</div>
      <div className="field"><label>Collaborateur *</label>
        <select style={selectStyle} value={form.techNom||""} onChange={e=>setForm(f=>({...f,techNom:e.target.value}))}>
          <option value="">Choisir…</option>
          {techList.map(t=><option key={t} value={t}>{t}</option>)}
        </select>
      </div>
      <div className="field"><label>Type d'intervention *</label>
        <select style={selectStyle} value={form.type||""} onChange={e=>{
          const type = e.target.value;
          setForm(f => f.mode === "proposition" ? avecDuree({ ...f, type }, DUREES_TYPE[type] || DUREE_DEFAUT) : { ...f, type });
        }}>
          <option value="">Choisir un type…</option>
          {TYPES_INTERVENTION.map(t=><option key={t} value={t}>{t}</option>)}
        </select>
      </div>
      <div style={{display:"flex",alignItems:"center",gap:10,padding:"12px 0",borderTop:"0.5px solid var(--color-border-tertiary)",marginTop:4}}>
        <input type="checkbox" id="planIsRetouche" checked={!!form.isRetouche} onChange={e=>setForm(f=>({...f,isRetouche:e.target.checked}))} style={{width:16,height:16,accentColor:"#E8845C",cursor:"pointer"}}/>
        <label htmlFor="planIsRetouche" style={{fontSize:13,fontWeight:500,color:"#E8845C",cursor:"pointer"}}>🔧 Retouche (retour sur intervention précédente)</label>
      </div>
    </div>
  );

  // ── ÉTAPE 1 : PROPOSITION DE CRÉNEAUX ─────────────────────────────────────
  if (formStep === 1 && form.mode === "proposition") {
    const creneaux = form.creneaux || [];
    const demain = fmtDate(new Date(Date.now() + 86400000));
    const duree = form.dureeMinutes || DUREE_DEFAUT;
    const creneauxOk = creneaux.length > 0 && creneaux.every(c => c.date >= demain && c.debut && c.fin && c.fin > c.debut);
    const canGoNext = creneauxOk && form.techNom && form.type;

    // La fin de chaque créneau découle de l'heure d'arrivée + la durée estimée (jamais montrée au client)
    const majCreneau = (i, champ, valeur) => setForm(f => ({
      ...f,
      creneaux: f.creneaux.map((c, j) => {
        if (j !== i) return c;
        const maj = { ...c, [champ]: valeur };
        if (champ === "debut") maj.fin = ajouterMinutes(valeur, f.dureeMinutes || DUREE_DEFAUT);
        return maj;
      }),
    }));
    const ajouterCreneau = () => setForm(f => {
      const debut = (f.creneaux[f.creneaux.length - 1] || {}).debut || JOURNEE_DEBUT;
      return { ...f, creneaux: [...f.creneaux, { date:"", debut, fin:ajouterMinutes(debut, f.dureeMinutes || DUREE_DEFAUT) }] };
    });
    const choixDurees = [...new Set([...DUREES_CHOIX, duree])].sort((a,b) => a - b);
    const arriveeMax = retirerMinutes(JOURNEE_FIN, duree); // pour finir avant la fin de journée
    const retirerCreneau = (i) => setForm(f => ({ ...f, creneaux: f.creneaux.filter((_, j) => j !== i) }));
    const lieuClient = localiserAdresse(form.adresseIntervention);
    const peutSuggerer = lieuClient && form.type && form.techNom;
    const remplis = creneaux.filter(c => c.date);
    const ajouterSuggestion = (sug) => setForm(f => {
      const deja = f.creneaux.filter(c => c.date);
      if (deja.length >= MAX_CRENEAUX || deja.some(c => c.date === sug.date)) return f;
      return { ...f, creneaux: [...deja, { date:sug.date, debut:sug.debut, fin:sug.fin }] };
    });

    return (
      <div className="container">
        <div className="page-header">
          <button className="btn-back" onClick={()=>{ setFormStep(null); setForm({}); }}>← Retour</button>
          <h2>Proposer des créneaux</h2>
          <span style={{fontSize:11,color:"var(--color-text-secondary)",background:"var(--color-background-secondary)",padding:"3px 10px",borderRadius:20}}>Étape 1 / 2</span>
        </div>
        <div className="card" style={{borderLeft:isTermitiles(form)?`4px solid ${TERMITILES_BLUE}`:undefined}}>
          <div className="card-title">Attribuée à</div>
          <EntrepriseToggle value={form.entreprise} onChange={e=>setForm(f=>({...f,entreprise:e}))} />
        </div>
        <div className="card">
          <div className="card-title">Contrat d'entretien (optionnel)</div>
          <select style={selectStyle} value={form.contratId||""} onChange={e => choisirContrat(e.target.value)}>
            <option value="">{contratsProp ? "Aucun : intervention ponctuelle" : "Chargement des contrats…"}</option>
            {(contratsProp||[]).map(c => (
              <option key={c.id} value={c.id}>{c.clientNom} · {c.ref}{c.statut === "brouillon" ? " (brouillon)" : ""}</option>
            ))}
          </select>
          {form.contratId && (
            <p style={{fontSize:11,color:"var(--color-text-secondary)",marginTop:6,lineHeight:1.5}}>
              Client, adresse, type ({form.prestationsContrat || "—"}), prix et prestations repris du contrat.
              Le message commencera par « {form.contratActif ? "Dans le cadre de votre contrat d'entretien" : "Pour votre entretien régulier"}, voici nos propositions… ».
            </p>
          )}
        </div>
        <div className="card">
          <div className="card-title">Lieu de l'intervention</div>
          <div className="field" style={{marginBottom:4}}><label>Adresse d'intervention, avec le code postal</label>
            <input value={form.adresseIntervention||""} onChange={e=>setForm(f=>({...f,adresseIntervention:e.target.value}))} placeholder="12 rue des Fleurs, 97200 Fort-de-France" />
          </div>
          {form.adresseIntervention && (
            <p style={{fontSize:11,color:lieuClient?"#1a7a65":"#a04000",fontWeight:600}}>
              {lieuClient ? `📍 ${lieuClient.commune}` : "⚠️ Commune non reconnue : ajoutez le code postal (972…) pour optimiser les trajets."}
            </p>
          )}
        </div>
        {carteIntervention}
        <div className="card">
          <div className="card-title">Créneaux proposés au client</div>
          <p style={{fontSize:11,color:"var(--color-text-secondary)",marginBottom:6}}>
            {MAX_CRENEAUX} créneaux maximum, à partir de demain. Le client voit l'heure d'arrivée et la durée approximative, jamais l'heure de fin. Il choisit, puis vous le rappelez pour confirmer.
          </p>
          <div className="field"><label>Durée estimée de l'intervention</label>
            <select style={selectStyle} value={duree} onChange={e => appliquerDuree(Number(e.target.value))}>
              {choixDurees.map(m => <option key={m} value={m}>{fmtDuree(m)}{m === DUREES_TYPE[form.type] ? " (habituel)" : ""}</option>)}
            </select>
          </div>

          {/* Suggestions selon la localisation : les jours où l'équipe passe déjà près du client */}
          <button type="button" className="btn-outline" style={{width:"100%",marginBottom:6,opacity:peutSuggerer?1:0.5}}
            disabled={!peutSuggerer} onClick={() => setSuggestions(suggererCreneaux(form))}>
            ✨ Suggérer les créneaux les plus proches
          </button>
          {!peutSuggerer && (
            <p style={{fontSize:11,color:"var(--color-text-secondary)",marginBottom:8}}>Renseignez l'adresse, le collaborateur et le type pour obtenir des suggestions.</p>
          )}
          {suggestions && (
            <div style={{background:"#f0f9f6",border:"0.5px solid #a0dece",borderRadius:8,padding:"6px 10px",marginBottom:10}}>
              {suggestions.length === 0 ? (
                <p style={{fontSize:12,color:"var(--color-text-secondary)",padding:"6px 0"}}>Aucun créneau libre trouvé sur les {HORIZON_SUGGESTIONS} prochains jours.</p>
              ) : suggestions.map((sug, k) => {
                const dejaAjoute = remplis.some(c => c.date === sug.date);
                return (
                  <div key={sug.date} style={{display:"flex",alignItems:"center",gap:8,padding:"7px 0",borderBottom:k<suggestions.length-1?"0.5px solid #cfe9e1":"none"}}>
                    <div style={{flex:1,minWidth:0}}>
                      <p style={{fontSize:12,fontWeight:700,color:"var(--color-text-primary)"}}>
                        <span style={{textTransform:"capitalize"}}>{fmtDayShort(sug.date)}</span> à {fmtHeure(sug.debut)} · <span style={{color:sug.km<=10?"#1a7a65":sug.km<=25?"#8a6d1f":"#a04000"}}>{libelleDetour(sug.km)}</span>
                      </p>
                      <p style={{fontSize:11,color:"var(--color-text-secondary)"}}>{raisonTrajet(sug)}</p>
                    </div>
                    <button type="button" disabled={dejaAjoute || remplis.length >= MAX_CRENEAUX} onClick={() => ajouterSuggestion(sug)}
                      style={{flexShrink:0,background:dejaAjoute?"#e1f5ee":"white",border:"0.5px solid #a0dece",borderRadius:6,padding:"4px 10px",fontSize:11,fontWeight:600,color:"#1a7a65",cursor:dejaAjoute?"default":"pointer"}}>
                      {dejaAjoute ? "✓ Ajouté" : "+ Ajouter"}
                    </button>
                  </div>
                );
              })}
            </div>
          )}
          {creneaux.map((c, i) => {
            const { chevauchements, memeJour } = occupations(c, form.type);
            return (
              <div key={i} style={{padding:"10px 0",borderBottom:i<creneaux.length-1?"0.5px solid var(--color-border-tertiary)":"none"}}>
                <div style={{display:"flex",justifyContent:"space-between",alignItems:"center",marginBottom:6}}>
                  <p style={{fontSize:12,fontWeight:600,color:"var(--color-text-primary)",textTransform:"capitalize"}}>
                    Créneau {i+1}{c.date ? ` — ${fmtDayShort(c.date)}` : ""}
                  </p>
                  {creneaux.length > 1 && (
                    <button type="button" onClick={()=>retirerCreneau(i)} style={{background:"none",border:"none",color:"#e74c3c",cursor:"pointer",fontSize:12}}>✕ Retirer</button>
                  )}
                </div>
                <div className="field"><label>Date *</label>
                  <input type="date" min={demain} value={c.date} onChange={e=>majCreneau(i,"date",e.target.value)} />
                </div>
                <div className="field" style={{marginBottom:0}}><label>Heure d'arrivée *</label>
                  <input type="time" value={c.debut} onChange={e=>majCreneau(i,"debut",e.target.value)} />
                </div>
                <p style={{fontSize:11,color:"var(--color-text-secondary)",marginTop:4}}>
                  Bloqué dans le planning jusqu'à {c.fin} (environ {fmtDuree(duree)})
                </p>
                {lieuClient && c.date && c.debut && (() => {
                  const d = detour(lieuClient, c.date, c.debut, c.fin, form.techNom);
                  return (
                    <p style={{fontSize:11,marginTop:4,color:d.km<=10?"#1a7a65":d.km<=25?"#8a6d1f":"#a04000"}}>
                      🚗 {libelleDetour(d.km).replace(/^./, x => x.toUpperCase())} · {raisonTrajet(d)}
                    </p>
                  );
                })()}
                {(c.debut < JOURNEE_DEBUT || c.fin > JOURNEE_FIN) && (
                  <p style={{fontSize:11,color:"#a04000",marginTop:6,lineHeight:1.5}}>
                    ⚠️ Hors de la journée de travail ({fmtHeure(JOURNEE_DEBUT)} – {fmtHeure(JOURNEE_FIN)}){arriveeMax >= JOURNEE_DEBUT ? ` : pour ${fmtDuree(duree)}, arriver au plus tard à ${fmtHeure(arriveeMax)}` : ""}.
                  </p>
                )}
                {chevauchements.length > 0 && (
                  <p style={{fontSize:11,color:"#a04000",marginTop:6,lineHeight:1.5}}>⚠️ Déjà prévu sur ce créneau : {chevauchements.join(" · ")}</p>
                )}
                {memeJour.length > 0 && (
                  <p style={{fontSize:11,color:"#a04000",marginTop:6,lineHeight:1.5}}>
                    ⚠️ Déjà une intervention {familleDuType(form.type).join(" / ")} ce jour-là : {memeJour.join(" · ")}. On essaie d'en faire une seule par jour.
                  </p>
                )}
              </div>
            );
          })}
          {creneaux.length < MAX_CRENEAUX && (
            <button type="button" className="btn-outline" style={{width:"100%",marginTop:10}} onClick={ajouterCreneau}>+ Ajouter un créneau</button>
          )}
        </div>
        <button className="btn-primary" style={{width:"100%",opacity:canGoNext?1:0.4}} disabled={!canGoNext} onClick={()=>setFormStep(2)}>
          Suivant — Informations client →
        </button>
      </div>
    );
  }

  // ── ÉTAPE 1 ───────────────────────────────────────────────────────────────
  if (formStep === 1) {
    const joursForm = getDateRange(form.datePrevue, form.dateFinPrevue || form.datePrevue);
    const horairesOk = joursForm.length > 0 && joursForm.every(d => form.horaires?.[d]?.debut && form.horaires?.[d]?.fin);
    const canGoNext = form.datePrevue && form.techNom && form.type && horairesOk;

    const updateHoraire = (d, field, value) => {
      setForm(f => ({ ...f, horaires: { ...f.horaires, [d]: { ...f.horaires?.[d], [field]: value } } }));
    };

    return (
      <div className="container">
        <div className="page-header">
          <button className="btn-back" onClick={()=>{ setFormStep(null); setForm({}); }}>← Retour</button>
          <h2>Nouvelle intervention</h2>
          <span style={{fontSize:11,color:"var(--color-text-secondary)",background:"var(--color-background-secondary)",padding:"3px 10px",borderRadius:20}}>Étape 1 / 2</span>
        </div>
        <div className="card" style={{borderLeft:isTermitiles(form)?`4px solid ${TERMITILES_BLUE}`:undefined}}>
          <div className="card-title">Attribuée à</div>
          <EntrepriseToggle value={form.entreprise} onChange={e=>setForm(f=>({...f,entreprise:e}))} />
        </div>
        <div className="card">
          <div className="card-title">Dates</div>
          <div className="row2">
            <div className="field"><label>Date de début *</label>
              <input type="date" value={form.datePrevue||""} onChange={e=>setForm(f=>{
                const next = { ...f, datePrevue:e.target.value, dateFinPrevue:f.dateFinPrevue&&f.dateFinPrevue<e.target.value?e.target.value:f.dateFinPrevue };
                next.horaires = syncHoraires(next);
                return next;
              })} />
            </div>
            <div className="field"><label>Date de fin <span style={{fontSize:10,color:"var(--color-text-secondary)",fontWeight:400}}>(optionnel, si plusieurs jours)</span></label>
              <input type="date" min={form.datePrevue||""} value={form.dateFinPrevue||""} onChange={e=>setForm(f=>{
                const next = { ...f, dateFinPrevue:e.target.value };
                next.horaires = syncHoraires(next);
                return next;
              })} />
            </div>
          </div>
          {joursForm.length > 1 && (
            <p style={{fontSize:11,color:"#35B499",fontWeight:600,marginTop:2}}>
              📅 {joursForm.length} jours — un bon distinct sera créé pour chaque jour
            </p>
          )}
        </div>

        {joursForm.length > 0 && (
          <div className="card">
            <div className="card-title">Horaires par jour</div>
            {joursForm.map((d, i) => (
              <div key={d} style={{padding:"10px 0",borderBottom:i<joursForm.length-1?"0.5px solid var(--color-border-tertiary)":"none"}}>
                <p style={{fontSize:12,fontWeight:600,color:"var(--color-text-primary)",marginBottom:6,textTransform:"capitalize"}}>
                  {joursForm.length > 1 ? `Jour ${i+1} — ` : ""}{fmtDayShort(d)}
                </p>
                <div className="row2">
                  <div className="field" style={{marginBottom:0}}><label>Heure de début *</label>
                    <input type="time" value={form.horaires?.[d]?.debut||""} onChange={e=>{
                      updateHoraire(d, "debut", e.target.value);
                      if (!form.horaires?.[d]?.fin) updateHoraire(d, "fin", defaultHeureFinPrevue(e.target.value));
                    }} />
                  </div>
                  <div className="field" style={{marginBottom:0}}><label>Heure de fin *</label>
                    <input type="time" value={form.horaires?.[d]?.fin||""} min={form.horaires?.[d]?.debut||""} onChange={e=>updateHoraire(d, "fin", e.target.value)} />
                  </div>
                </div>
              </div>
            ))}
          </div>
        )}

        {carteIntervention}
        <button className="btn-primary" style={{width:"100%",opacity:canGoNext?1:0.4}} disabled={!canGoNext} onClick={()=>setFormStep(2)}>
          Suivant — Informations client →
        </button>
      </div>
    );
  }

  // ── ÉTAPE 2 ───────────────────────────────────────────────────────────────
  if (formStep === 2) {
    const estProposition = form.mode === "proposition";
    const canSubmit = form.clientNom && form.adresseIntervention && (!estProposition || form.clientTel);
    const joursRecap = getDateRange(form.datePrevue, form.dateFinPrevue || form.datePrevue);
    const dateLabel = new Date(form.datePrevue+"T12:00:00").toLocaleDateString("fr-FR",{weekday:"long",day:"numeric",month:"long"});
    return (
      <div className="container">
        <div className="page-header">
          <button className="btn-back" onClick={()=>setFormStep(1)}>← Étape 1</button>
          <h2>Informations client</h2>
          <span style={{fontSize:11,color:"var(--color-text-secondary)",background:"var(--color-background-secondary)",padding:"3px 10px",borderRadius:20}}>Étape 2 / 2</span>
        </div>
        <div className="card readonly" style={{marginBottom:12}}>
          <div className="card-title">Récapitulatif <span className="locked-badge">🔒 Étape 1</span></div>
          {estProposition ? (
            form.creneaux.map((c,i) => (
              <div className="info-row" key={i}><span style={{textTransform:"capitalize"}}>Créneau {i+1} · {fmtDayShort(c.date)}</span><b>{c.debut} → {c.fin}</b></div>
            ))
          ) : joursRecap.length > 1 ? (
            <>
              <div className="info-row"><span>Durée</span><b>{joursRecap.length} jours → {joursRecap.length} bons liés (J1…J{joursRecap.length})</b></div>
              {joursRecap.map((d,i) => (
                <div className="info-row" key={d}><span style={{textTransform:"capitalize"}}>{fmtDayShort(d)}</span><b>{form.horaires?.[d]?.debut} → {form.horaires?.[d]?.fin}</b></div>
              ))}
            </>
          ) : (
            <div className="info-row"><span>Date</span><b style={{textTransform:"capitalize"}}>{dateLabel} · {form.horaires?.[form.datePrevue]?.debut} → {form.horaires?.[form.datePrevue]?.fin}</b></div>
          )}
          <div className="info-row"><span>Entreprise</span><b style={{color:isTermitiles(form)?TERMITILES_BLUE:"#35B499"}}>{nomEntreprise(form)}</b></div>
          <div className="info-row"><span>Type</span><b>{form.type}</b></div>
          <div className="info-row"><span>Collaborateur</span><b>{form.techNom}</b></div>
        </div>
        <div className="card">
          <div className="card-title">Client</div>
          <div className="field"><label>Société (optionnel)</label>
            <input value={form.clientSociete||""} onChange={e=>setForm(f=>({...f,clientSociete:e.target.value}))} />
          </div>
          <div className="row2">
            <div className="field"><label>Nom *</label><input value={form.clientNom||""} onChange={e=>setForm(f=>({...f,clientNom:e.target.value}))} /></div>
            <div className="field"><label>Prénom</label><input value={form.clientPrenom||""} onChange={e=>setForm(f=>({...f,clientPrenom:e.target.value}))} /></div>
          </div>
          <div className="row2">
            <div className="field"><label>Téléphone{estProposition ? " * (WhatsApp)" : ""}</label><input type="tel" value={form.clientTel||""} onChange={e=>setForm(f=>({...f,clientTel:e.target.value}))} /></div>
            <div className="field"><label>Email{estProposition ? " (envoi par e-mail)" : ""}</label><input type="email" value={form.clientEmail||""} onChange={e=>setForm(f=>({...f,clientEmail:e.target.value}))} /></div>
          </div>
          <div className="field"><label>Adresse facturation</label>
            <input value={form.adresseFacturation||""} onChange={e=>setForm(f=>({...f,adresseFacturation:e.target.value}))} />
          </div>
          <div className="field"><label>Adresse intervention *</label>
            <input value={form.adresseIntervention||""} onChange={e=>setForm(f=>({...f,adresseIntervention:e.target.value}))} placeholder="12 rue des Fleurs, 97200 Fort-de-France" />
          </div>
          <div className="field"><label>Signataire (si différent)</label>
            <input value={form.signataire||""} onChange={e=>setForm(f=>({...f,signataire:e.target.value}))} />
          </div>
        </div>
        <div className="card">
          <div className="card-title">Compléments</div>
          <div className="row2">
            <div className="field"><label>N° Devis</label><input value={form.numDevis||""} onChange={e=>setForm(f=>({...f,numDevis:e.target.value}))} placeholder="DEV-2026-001" /></div>
            <div className="field"><label>N° Visite</label><input value={form.numVisite||"1"} onChange={e=>setForm(f=>({...f,numVisite:e.target.value}))} /></div>
          </div>
          <div className="field"><label>Montant facturé (€)</label>
            <input type="number" step="0.01" value={form.montantFacture||""} onChange={e=>setForm(f=>({...f,montantFacture:e.target.value}))} />
          </div>
          <div className="field"><label>Demande client</label>
            <textarea value={form.demandeClient||""} onChange={e=>setForm(f=>({...f,demandeClient:e.target.value}))} placeholder="Contexte, motif…" rows={3} />
          </div>
        </div>
        <div className="card">
          <div className="card-title">📋 Prestations à réaliser (lignes du devis)</div>
          <PrestationsEditor prestations={form.prestations} onChange={p=>setForm(f=>({...f,prestations:p}))} />
        </div>
        {propErreur && estProposition && (
          <p style={{color:"#e74c3c",fontSize:12,marginBottom:10,padding:"8px 12px",background:"#fdecea",borderRadius:8,lineHeight:1.5}}>⚠️ {propErreur}</p>
        )}
        <button className="btn-primary" style={{width:"100%",marginBottom:32,opacity:canSubmit?1:0.4}} disabled={saving||!canSubmit} onClick={estProposition ? createProposition : createBon}>
          {saving ? "Création…" : estProposition ? "🗓️ Créer la proposition" : "✅ Créer le bon d'intervention"}
        </button>
      </div>
    );
  }

  // ── MESSAGE DE PROPOSITION À ENVOYER AU CLIENT ────────────────────────────
  if (propEnvoi) {
    const urlWa = `https://web.whatsapp.com/send?phone=${formatTelWa(propEnvoi.tel)}&text=${encodeURIComponent(propEnvoi.texte)}`;
    return (
      <div className="container">
        <div className="page-header">
          <button className="btn-back" onClick={() => setPropEnvoi(null)}>← Planning</button>
          <h2>Message au client</h2>
        </div>
        <p style={{fontSize:13,color:"var(--color-text-secondary)",marginBottom:12}}>
          Envoyez ce message au client sur WhatsApp (particulier) ou par e-mail (entreprise). Son choix apparaîtra dans le planning (📞 à confirmer).
        </p>
        <div style={{background:"#e9f5e9",border:"0.5px solid #c3e6cb",borderRadius:12,padding:"14px",marginBottom:14,fontSize:13,lineHeight:1.6,color:"#1a1a1a",whiteSpace:"pre-wrap",wordBreak:"break-word"}}>
          {propEnvoi.texte}
        </div>
        {propEnvoi.tel && (
          <button onClick={() => window.open(urlWa, "_blank")}
            style={{width:"100%",background:"#25D366",color:"white",border:"none",borderRadius:10,padding:"14px",fontSize:15,fontWeight:700,cursor:"pointer",marginBottom:10}}>
            💬 Ouvrir WhatsApp ({propEnvoi.tel})
          </button>
        )}
        {propEnvoi.email ? (
          <>
            <button onClick={envoyerEmailProposition} disabled={emailProp === "sending" || emailProp === "sent"}
              style={{width:"100%",background:"#35B499",color:"white",border:"none",borderRadius:10,padding:"14px",fontSize:15,fontWeight:700,cursor:"pointer",marginBottom:10,opacity:emailProp === "sent" ? 0.6 : 1}}>
              {emailProp === "sending" ? "Envoi de l'e-mail…" : emailProp === "sent" ? `✅ E-mail envoyé à ${propEnvoi.email}` : `📧 Envoyer par e-mail (${propEnvoi.email})`}
            </button>
            {emailProp.startsWith("error") && (
              <p style={{color:"#e74c3c",fontSize:12,marginTop:-4,marginBottom:10,wordBreak:"break-all"}}>⚠️ E-mail non envoyé : {emailProp.slice(7)}</p>
            )}
          </>
        ) : (
          <p style={{fontSize:12,color:"var(--color-text-secondary)",marginBottom:10}}>📧 Pas d'adresse e-mail pour ce client : envoi par WhatsApp uniquement.</p>
        )}
        <button className="btn-outline" style={{width:"100%",marginBottom:10}} onClick={() => copierTexte(propEnvoi.texte, "message")}>
          {copie === "message" ? "✅ Message copié" : "📋 Copier le message"}
        </button>
        <button className="btn-outline" style={{width:"100%"}} onClick={() => setPropEnvoi(null)}>← Retour au planning</button>
      </div>
    );
  }

  // ── PANNEAU PROPOSITION DE CRÉNEAUX ───────────────────────────────────────
  if (selectedProp) {
    const p = selectedProp;
    const choisi = p.choix !== null && p.choix !== undefined ? p.creneaux[p.choix] : null;
    const tel = propPrive?.clientTel || "";
    const statutProp = {
      "en attente": { label:"⏳ En attente du client", bg:"#fbf3dc", color:"#8a6d1f" },
      "choisi":     { label:"📞 À confirmer par téléphone", bg:"#fff4e6", color:PROP_COULEUR },
      "aucun":      { label:"❌ Aucun créneau ne convient", bg:"#fdebd0", color:"#a04000" },
    }[p.statut] || { label:p.statut, bg:"#eee", color:"#555" };
    return (
      <div className="container">
        <div className="page-header">
          <button className="btn-back" onClick={() => setSelectedProp(null)}>← Retour</button>
          <h2>Proposition de créneaux</h2>
          <span className="badge" style={{background:statutProp.bg,color:statutProp.color}}>{statutProp.label}</span>
        </div>

        <div className="card" style={{marginBottom:12}}>
          <div style={{fontSize:15,fontWeight:700,color:"var(--color-text-primary)",marginBottom:2}}>{p.clientNom} {p.clientPrenom}</div>
          {propPrive?.clientSociete && <div style={{fontSize:11,color:"#35B499",fontWeight:600,marginBottom:2}}>{propPrive.clientSociete}</div>}
          <div style={{fontSize:12,color:"var(--color-text-secondary)",marginBottom:8}}>{p.type} · {p.techNom}</div>
          <div className="info-row"><span>Téléphone</span>
            <b>{tel ? <a href={`tel:${tel.replace(/\s/g,"")}`} style={{color:"#35B499",textDecoration:"none"}}>📞 {tel}</a> : (propPrive ? "—" : "…")}</b>
          </div>
          {p.adresse && <div className="info-row"><span>Adresse</span><b>{p.adresse}</b></div>}
          {propPrive?.numDevis && <div className="info-row"><span>N° Devis</span><b>{propPrive.numDevis}</b></div>}
          {p.contratRef && <div className="info-row"><span>Contrat</span><b>{p.contratRef}{p.contratActif ? "" : " (brouillon)"}</b></div>}
          <div className="info-row"><span>Envoyée le</span><b>{fmtTimestamp(p.createdAt)}</b></div>
          {p.reponduLe && <div className="info-row"><span>Réponse du client</span><b>{fmtTimestamp(p.reponduLe)}</b></div>}
        </div>

        <div className="card" style={{marginBottom:12}}>
          <div className="card-title">Créneaux proposés</div>
          {p.creneaux.map((c, i) => {
            const estChoisi = p.choix === i;
            return (
              <div key={i} style={{display:"flex",justifyContent:"space-between",alignItems:"center",padding:"8px 10px",marginBottom:6,borderRadius:8,
                background:estChoisi?"#fff4e6":"var(--color-background-secondary)",border:estChoisi?`1.5px solid ${PROP_COULEUR}`:"0.5px solid transparent"}}>
                <span style={{fontSize:13,textTransform:"capitalize",color:"var(--color-text-primary)",fontWeight:estChoisi?700:400}}>{fmtDayShort(c.date)} · {c.debut} → {c.fin}</span>
                {estChoisi && <span style={{fontSize:11,fontWeight:700,color:PROP_COULEUR}}>✅ Choisi par le client</span>}
              </div>
            );
          })}
          {p.statut === "aucun" && (
            <p style={{fontSize:12,color:"#a04000",marginTop:6}}>
              Le client n'a retenu aucun créneau{p.commentaireClient ? <> : <i>« {p.commentaireClient} »</i></> : "."}
            </p>
          )}
        </div>

        {propErreur && <p style={{color:"#e74c3c",fontSize:12,marginBottom:10}}>⚠️ {propErreur}</p>}

        <div style={{display:"flex",flexDirection:"column",gap:10}}>
          {p.statut !== "en attente" && (
            <p style={{fontSize:12,color:"var(--color-text-secondary)",margin:0}}>
              {choisi ? "Appelez le client pour confirmer ce créneau, puis créez le bon." : "Appelez le client pour convenir d'une date, puis créez le bon."}
            </p>
          )}
          <button className="btn-primary" disabled={!propPrive} onClick={() => creerBonDepuisProposition(p)}>
            {choisi ? "✅ Confirmé avec le client : créer le bon" : "📋 Créer le bon (date convenue par téléphone)"}
          </button>
          {p.statut === "en attente" && (tel || propPrive?.clientEmail) && (
            <button className="btn-outline" onClick={() => preparerEnvoi(p, p.id, tel, propPrive?.clientEmail)}>
              💬 Renvoyer le message au client
            </button>
          )}
          {!annulConfirm ? (
            <button className="btn-outline" style={{color:"#c0392b"}} onClick={() => setAnnulConfirm(true)}>
              Annuler la proposition
            </button>
          ) : (
            <div style={{display:"flex",gap:8}}>
              <button className="btn-outline" style={{flex:1}} onClick={() => setAnnulConfirm(false)}>Garder</button>
              <button className="btn-outline" style={{flex:1,color:"white",background:"#c0392b",border:"none"}} onClick={() => annulerProposition(p)}>
                Confirmer l'annulation
              </button>
            </div>
          )}
        </div>
      </div>
    );
  }

  // ── PANNEAU WHATSAPP ──────────────────────────────────────────────────────
  if (waPanel) {
    const nextMonday = getMonday(weekOffset + 1);
    const week2 = getWeekFrom(nextMonday);
    const weekLabel = weekOffset === 0 ? "Semaine en cours" : weekOffset === 1 ? "Semaine prochaine" : weekOffset === -1 ? "Semaine dernière" : `Sem. du ${week1[0].toLocaleDateString("fr-FR",{day:"numeric",month:"short"})}`;
    const nextWeekLabel = weekOffset === 0 ? "Semaine prochaine" : weekOffset === -1 ? "Semaine en cours" : `Sem. du ${week2[0].toLocaleDateString("fr-FR",{day:"numeric",month:"short"})}`;
    const periods = [
      { key:"today",     label:"Aujourd'hui",   icon:"📅", sub: new Date().toLocaleDateString("fr-FR",{weekday:"long",day:"numeric",month:"long"}) },
      { key:"tomorrow",  label:"Demain",         icon:"📆", sub: (() => { const d = new Date(); d.setDate(d.getDate()+1); return d.toLocaleDateString("fr-FR",{weekday:"long",day:"numeric",month:"long"}); })() },
      { key:"week",      label:weekLabel,        icon:"🗓️",  sub: `${week1[0].toLocaleDateString("fr-FR",{day:"numeric",month:"short"})} → ${week1[6].toLocaleDateString("fr-FR",{day:"numeric",month:"short"})}` },
      { key:"next_week", label:nextWeekLabel,    icon:"📋", sub: `${week2[0].toLocaleDateString("fr-FR",{day:"numeric",month:"short"})} → ${week2[6].toLocaleDateString("fr-FR",{day:"numeric",month:"short"})}` },
    ];
    return (
      <div className="container">
        <div className="page-header">
          <button className="btn-back" onClick={() => { setWaPanel(false); setWaMessage(""); }}>← Retour</button>
          <h2>Envoyer le planning</h2>
        </div>

        {/* Sélection période */}
        {!waMessage && (
          <>
            <p style={{fontSize:13,color:"var(--color-text-secondary)",marginBottom:16}}>
              Choisissez la période à partager avec l'équipe :
            </p>
            {periods.map(({ key, label, icon, sub }) => (
              <div key={key} onClick={() => handleWAPeriod(key)}
                style={{background:"var(--color-background-primary)",border:"0.5px solid var(--color-border-tertiary)",borderRadius:12,padding:"14px 16px",marginBottom:10,cursor:"pointer",display:"flex",alignItems:"center",gap:14,transition:"background .15s"}}
                onMouseEnter={e=>e.currentTarget.style.background="var(--color-background-secondary)"}
                onMouseLeave={e=>e.currentTarget.style.background="var(--color-background-primary)"}>
                <div style={{fontSize:28}}>{icon}</div>
                <div>
                  <div style={{fontSize:14,fontWeight:600,color:"var(--color-text-primary)"}}>{label}</div>
                  <div style={{fontSize:11,color:"var(--color-text-secondary)",textTransform:"capitalize"}}>{sub}</div>
                </div>
                <div style={{marginLeft:"auto",fontSize:18,color:"#35B499"}}>→</div>
              </div>
            ))}
          </>
        )}

        {/* Prévisualisation du message */}
        {waMessage && (
          <>
            <div style={{background:"#e9f5e9",border:"0.5px solid #c3e6cb",borderRadius:12,padding:"14px",marginBottom:14,fontFamily:"monospace",fontSize:12,lineHeight:1.7,color:"#1a1a1a",whiteSpace:"pre-wrap",wordBreak:"break-word",maxHeight:360,overflowY:"auto"}}>
              {waMessage}
            </div>
            <button onClick={openWhatsApp}
              style={{width:"100%",background:"#25D366",color:"white",border:"none",borderRadius:10,padding:"14px",fontSize:15,fontWeight:700,cursor:"pointer",marginBottom:10,display:"flex",alignItems:"center",justifyContent:"center",gap:10}}>
              💬 Copier &amp; Ouvrir WhatsApp
            </button>
            {waCopied && (
              <div style={{background:"#e8f5f3",border:"0.5px solid #35B499",borderRadius:10,padding:"12px 16px",marginBottom:10,display:"flex",alignItems:"center",gap:10}}>
                <span style={{fontSize:18}}>✅</span>
                <div>
                  <p style={{fontSize:13,fontWeight:600,color:"#1a7a65",margin:0}}>Message copié !</p>
                  <p style={{fontSize:12,color:"#35B499",margin:"2px 0 0"}}>Collez-le dans WhatsApp avec <b>Ctrl+V</b> (ou ⌘+V sur Mac)</p>
                </div>
              </div>
            )}
            <button className="btn-outline" style={{width:"100%"}} onClick={() => setWaMessage("")}>
              ← Choisir une autre période
            </button>
          </>
        )}
      </div>
    );
  }

  // ── PANNEAU BON EXISTANT ──────────────────────────────────────────────────
  if (selectedBon && !editingBon) {
    const ville    = extractVille(selectedBon.adresseIntervention||selectedBon.clientAdresse||"");
    const color    = techColors[selectedBon.techNom] || "#35B499";
    const termine  = selectedBon.statut === "terminé";
    const duration = getDurationHours(selectedBon.heurePrevue, selectedBon.heureFinPrevue);
    return (
      <div className="container">
        <div className="page-header">
          <button className="btn-back" onClick={() => setSelectedBon(null)}>← Retour</button>
          <h2>Intervention</h2>
          <span className="badge" style={{background:selectedBon.statut==="terminé"?"#35B499":selectedBon.statut==="en cours"?"#e8c9b8":"#d4f0ea",color:selectedBon.statut==="terminé"?"white":selectedBon.statut==="en cours"?"#6b4a31":"#1a7a65"}}>
            {selectedBon.statut}
          </span>
          {isTermitiles(selectedBon)&&<span style={{fontSize:11,fontWeight:700,padding:"3px 10px",borderRadius:20,background:TERMITILES_BLUE,color:"white"}}>Termit'iles</span>}
          {selectedBon.isRetouche&&<span style={{fontSize:11,fontWeight:700,padding:"3px 10px",borderRadius:20,background:"#fdebd0",color:"#a04000"}}>🔧 Retouche</span>}
          {selectedBon.confirmationEnvoyee&&<span style={{fontSize:11,fontWeight:700,padding:"3px 10px",borderRadius:20,background:"#e1f5ee",color:"#0e6b50"}}>✅ Confirmé</span>}
          {selectedBon.rappelEnvoye&&<span style={{fontSize:11,fontWeight:700,padding:"3px 10px",borderRadius:20,background:"#fff4e6",color:"#8B6A4E"}}>🔔 Rappelé</span>}
        </div>

        {/* Résumé */}
        <div className="card" style={{marginBottom:12,background:isTermitiles(selectedBon)?"rgba(46,111,216,0.06)":undefined,border:isTermitiles(selectedBon)?`0.5px solid ${TERMITILES_BLUE}`:undefined}}>
          <div style={{display:"flex",alignItems:"center",gap:10,marginBottom:10}}>
            <div style={{width:4,borderRadius:2,alignSelf:"stretch",background:color,flexShrink:0}}/>
            <div style={{flex:1}}>
              <div style={{fontSize:15,fontWeight:700,color:"var(--color-text-primary)",marginBottom:2}}>
                {selectedBon.clientNom} {selectedBon.clientPrenom}
              </div>
              {selectedBon.clientSociete && <div style={{fontSize:11,color:"#35B499",fontWeight:600,marginBottom:2}}>{selectedBon.clientSociete}</div>}
              <div style={{fontSize:12,color:"var(--color-text-secondary)"}}>{selectedBon.type}</div>
            </div>
          </div>
          <div className="info-row"><span>Date</span><b>{selectedBon.datePrevue}{selectedBon.dateFinPrevue && selectedBon.dateFinPrevue !== selectedBon.datePrevue ? ` → ${selectedBon.dateFinPrevue}` : ""}</b></div>
          <div className="info-row">
            <span>Créneau</span>
            <b>{selectedBon.heurePrevue}{selectedBon.heureFinPrevue ? ` → ${selectedBon.heureFinPrevue}` : ""}{selectedBon.heureFinPrevue ? ` (${duration % 1 === 0 ? duration+"h" : duration.toFixed(1)+"h"})` : ""}</b>
          </div>
          <div className="info-row"><span>Entreprise</span><b style={{color:isTermitiles(selectedBon)?TERMITILES_BLUE:"#35B499"}}>{nomEntreprise(selectedBon)}</b></div>
          <div className="info-row"><span>Collaborateur</span><b style={{color}}>{selectedBon.techNom}</b></div>
          {ville && <div className="info-row"><span>Ville</span><b>📍 {ville}</b></div>}
          <div className="info-row"><span>Réf.</span><b style={{color:"#35B499",fontSize:11}}>{selectedBon.ref}</b></div>
          {selectedBon.joursTotal > 1 && (
            <div className="info-row"><span>Intervention liée</span><b>Jour {selectedBon.jourNum} / {selectedBon.joursTotal} — réf. groupe {selectedBon.refBase}</b></div>
          )}
        </div>

        {/* Coordonnées du client, telles qu'elles sont sur le bon (admin et bureau) */}
        <div className="card" style={{marginBottom:12}}>
          <div className="card-title">Client</div>
          {[
            ["Téléphone", selectedBon.clientTel],
            ["E-mail",    selectedBon.clientEmail],
            ["Adresse",   selectedBon.adresseIntervention || selectedBon.clientAdresse],
          ].map(([label, val]) => (
            <div className="info-row" key={label}><span style={{flexShrink:0}}>{label}</span><b style={{textAlign:"right",marginLeft:12,overflowWrap:"anywhere"}}>{val || "—"}</b></div>
          ))}
          {selectedBon.demandeClient && (
            <div style={{paddingTop:10,fontSize:13,lineHeight:1.6,color:"var(--color-text-primary)",whiteSpace:"pre-line",overflowWrap:"anywhere"}}>
              <span style={{display:"block",fontSize:11,color:"var(--color-text-secondary)",marginBottom:4}}>Demande du client</span>
              {selectedBon.demandeClient}
            </div>
          )}
        </div>

        {/* Communication client */}
        {isAdmin && selectedBon.statut === "planifié" && (
          <div className="card" style={{marginBottom:12,background:"#f0f9f6",border:"0.5px solid #a0dece"}}>
            <div className="card-title" style={{color:"#1a7a65"}}>Communication client</div>
            <div style={{display:"flex",gap:8,flexWrap:"wrap"}}>
              <button
                disabled={!selectedBon.clientTel}
                onClick={() => envoyerConfirmation(selectedBon)}
                style={{
                  flex:1, minWidth:150,
                  background: selectedBon.confirmationEnvoyee ? "#e1f5ee" : "#25D366",
                  color: selectedBon.confirmationEnvoyee ? "#0e6b50" : "white",
                  border: selectedBon.confirmationEnvoyee ? "0.5px solid #a0dece" : "none",
                  padding:"10px 14px", borderRadius:8,
                  cursor: selectedBon.clientTel ? "pointer" : "not-allowed",
                  fontSize:13, fontWeight:600,
                  opacity: selectedBon.clientTel ? 1 : 0.5,
                }}>
                {selectedBon.confirmationEnvoyee ? "✅ Confirmation envoyée" : "📩 Confirmer le RDV"}
              </button>
              <button
                disabled={!selectedBon.clientTel}
                onClick={() => envoyerRappel(selectedBon)}
                style={{
                  flex:1, minWidth:150,
                  background: selectedBon.rappelEnvoye ? "#fff4e6" : "#25D366",
                  color: selectedBon.rappelEnvoye ? "#8B6A4E" : "white",
                  border: selectedBon.rappelEnvoye ? "0.5px solid #e8c9b8" : "none",
                  padding:"10px 14px", borderRadius:8,
                  cursor: selectedBon.clientTel ? "pointer" : "not-allowed",
                  fontSize:13, fontWeight:600,
                  opacity: selectedBon.clientTel ? 1 : 0.5,
                }}>
                {selectedBon.rappelEnvoye ? "🔔 Rappel envoyé" : "🔔 Envoyer rappel"}
              </button>
            </div>
            {!selectedBon.clientTel && (
              <p style={{fontSize:11,color:"#c0392b",marginTop:8}}>Aucun numéro de téléphone renseigné</p>
            )}
          </div>
        )}

        {/* Actions */}
        <div style={{display:"flex",flexDirection:"column",gap:10}}>
          {!termine && isAdmin && (
            <button className="btn-primary" onClick={() => setEditingBon({ ...selectedBon })}>
              ✏️ Modifier le créneau
            </button>
          )}
          {onOpenBon && (
            <button className="btn-outline" onClick={() => { onOpenBon(selectedBon); setSelectedBon(null); }}>
              📋 Voir le bon complet
            </button>
          )}
          {termine && (
            <p style={{fontSize:12,color:"#888",textAlign:"center",fontStyle:"italic"}}>
              Ce bon est terminé — modification non disponible.
            </p>
          )}
        </div>
      </div>
    );
  }

  // ── FORMULAIRE MODIFICATION CRÉNEAU ───────────────────────────────────────
  if (editingBon) {
    const canSave = editingBon.datePrevue && editingBon.heurePrevue && editingBon.heureFinPrevue && editingBon.techNom && editingBon.type;
    return (
      <div className="container">
        <div className="page-header">
          <button className="btn-back" onClick={() => setEditingBon(null)}>← Retour</button>
          <h2>Modifier le créneau</h2>
        </div>

        <div className="card readonly" style={{marginBottom:12}}>
          <div className="card-title">Bon concerné <span className="locked-badge">🔒 Infos client</span></div>
          <div className="info-row"><span>Client</span><b>{editingBon.clientNom} {editingBon.clientPrenom}</b></div>
          <div className="info-row"><span>Réf.</span><b style={{color:"#35B499"}}>{editingBon.ref}</b></div>
        </div>

        {editingBon.joursTotal > 1 && (
          <div className="card readonly" style={{marginBottom:12,padding:"10px 14px"}}>
            <p style={{fontSize:11,color:"#35B499",fontWeight:600,margin:0}}>
              📅 Jour {editingBon.jourNum} sur {editingBon.joursTotal} de cette intervention (réf. groupe {editingBon.refBase})
            </p>
          </div>
        )}
        <div className="card">
          <div className="card-title">Attribuée à</div>
          <EntrepriseToggle value={editingBon.entreprise} onChange={e=>setEditingBon(b=>({...b,entreprise:e}))} />
        </div>
        <div className="card">
          <div className="card-title">Créneau</div>
          <div className="field"><label>Date *</label>
            <input type="date"
              value={editingBon.datePrevue||""}
              onChange={e=>setEditingBon(b=>({...b,datePrevue:e.target.value}))} />
          </div>
          <div className="row2">
            <div className="field"><label>Heure de début *</label>
              <input type="time" value={editingBon.heurePrevue||""}
                onChange={e=>setEditingBon(b=>({...b,heurePrevue:e.target.value,heureFinPrevue:defaultHeureFinPrevue(e.target.value)}))} />
            </div>
            <div className="field"><label>Heure de fin *</label>
              <input type="time" value={editingBon.heureFinPrevue||""} min={editingBon.heurePrevue||""}
                onChange={e=>setEditingBon(b=>({...b,heureFinPrevue:e.target.value}))} />
            </div>
          </div>
          <div className="field"><label>Collaborateur *</label>
            <select style={selectStyle} value={editingBon.techNom||""} onChange={e=>setEditingBon(b=>({...b,techNom:e.target.value}))}>
              <option value="">Choisir…</option>
              {techList.map(t=><option key={t} value={t}>{t}</option>)}
            </select>
          </div>
          <div className="field"><label>Type d'intervention *</label>
            <select style={selectStyle} value={editingBon.type||""} onChange={e=>setEditingBon(b=>({...b,type:e.target.value}))}>
              <option value="">Choisir un type…</option>
              {TYPES_INTERVENTION.map(t=><option key={t} value={t}>{t}</option>)}
            </select>
          </div>
        </div>

        <button className="btn-primary" style={{width:"100%",opacity:canSave?1:0.4,marginBottom:10}}
          disabled={saving||!canSave} onClick={saveEditBon}>
          {saving?"Sauvegarde…":"✅ Enregistrer les modifications"}
        </button>
        <button className="btn-outline" style={{width:"100%"}} onClick={() => setEditingBon(null)}>
          Annuler
        </button>
      </div>
    );
  }

  // ── INDISPO FORM ──────────────────────────────────────────────────────────
  if (indispoFormOpen) {
    const canSave = indispoData.techNom && indispoData.dateDebut && (indispoData.jourUnique || indispoData.dateFin);
    return (
      <div className="container">
        <div className="page-header">
          <button className="btn-back" onClick={()=>setIndispoFormOpen(false)}>← Retour</button>
          <h2>Indisponibilité</h2>
        </div>
        <div className="card">
          <div className="field"><label>Collaborateur *</label>
            <select style={selectStyle} value={indispoData.techNom} onChange={e=>setIndispoData(d=>({...d,techNom:e.target.value}))}>
              <option value="">Choisir…</option>
              {techList.map(t=><option key={t} value={t}>{t}</option>)}
            </select>
          </div>

          {/* Toggle jour unique */}
          <div onClick={()=>setIndispoData(d=>({...d,jourUnique:!d.jourUnique,dateFin:""}))}
            style={{display:"flex",alignItems:"center",gap:12,padding:"12px 0",borderBottom:"0.5px solid var(--color-border-tertiary)",cursor:"pointer",marginBottom:4}}>
            <div style={{width:44,height:24,borderRadius:12,background:indispoData.jourUnique?"#35B499":"#ddd",position:"relative",transition:"background .2s",flexShrink:0}}>
              <div style={{position:"absolute",top:2,left:indispoData.jourUnique?20:2,width:20,height:20,borderRadius:"50%",background:"white",transition:"left .2s",boxShadow:"0 1px 3px rgba(0,0,0,0.2)"}}/>
            </div>
            <div>
              <div style={{fontSize:13,fontWeight:500,color:"var(--color-text-primary)"}}>Jour unique</div>
              <div style={{fontSize:11,color:"var(--color-text-secondary)"}}>Jour férié, absence ponctuelle</div>
            </div>
          </div>

          <div className="field"><label>{indispoData.jourUnique?"Date *":"Du *"}</label>
            <input type="date" value={indispoData.dateDebut} onChange={e=>setIndispoData(d=>({...d,dateDebut:e.target.value}))} />
          </div>
          {!indispoData.jourUnique && (
            <div className="field"><label>Au *</label>
              <input type="date" value={indispoData.dateFin} min={indispoData.dateDebut} onChange={e=>setIndispoData(d=>({...d,dateFin:e.target.value}))} />
            </div>
          )}
          <div className="field"><label>Motif</label>
            <select style={selectStyle} value={indispoData.motif} onChange={e=>setIndispoData(d=>({...d,motif:e.target.value}))}>
              {["Absent","Formation","Jour férié","Autre"].map(m=><option key={m} value={m}>{m}</option>)}
            </select>
            <p style={{fontSize:11,color:"#888",marginTop:4}}>Congés, arrêt maladie, absence d'un salarié : à noter dans RH › Pointage (l'équipe ne voit que « Absent »).</p>
          </div>
        </div>

        {indispos.length > 0 && (
          <div className="card">
            <div className="card-title">Indisponibilités en cours</div>
            {indispos.map(i=>{
              const jourUnique = i.dateDebut === i.dateFin;
              return (
                <div key={i.id} style={{display:"flex",justifyContent:"space-between",alignItems:"center",padding:"10px 0",borderBottom:"0.5px solid var(--color-border-tertiary)"}}>
                  <div>
                    <p style={{fontSize:13,fontWeight:600,color:"var(--color-text-primary)",marginBottom:2}}>{i.techNom}</p>
                    <p style={{fontSize:11,color:"var(--color-text-secondary)"}}>
                      {i.motif} · {jourUnique ? i.dateDebut : `${i.dateDebut} → ${i.dateFin}`}
                      {jourUnique && <span style={{marginLeft:6,fontSize:9,background:"#e8f0fe",color:"#185FA5",padding:"1px 6px",borderRadius:20,fontWeight:600}}>Jour unique</span>}
                    </p>
                  </div>
                  {String(i.id).startsWith("rh-")
                    ? <span style={{fontSize:11,color:"#888",padding:"4px 8px"}}>Géré dans RH › Pointage</span>
                    : <button onClick={()=>deleteIndispo(i.id)} style={{background:"none",border:"none",cursor:"pointer",color:"#e74c3c",fontSize:16,padding:"4px 8px"}}>🗑</button>}
                </div>
              );
            })}
          </div>
        )}

        <button className="btn-primary" style={{width:"100%",opacity:canSave?1:0.4}}
          disabled={saving||!canSave} onClick={createIndispo}>
          {saving?"Enregistrement…":"Enregistrer"}
        </button>
        {indispoError && (
          <p style={{color:"#e74c3c",fontSize:12,marginTop:10,padding:"8px 12px",background:"#fdecea",borderRadius:8,lineHeight:1.5}}>
            ⚠️ {indispoError}
          </p>
        )}
      </div>
    );
  }

  // ── GRILLE (composant interne — positionnement absolu) ────────────────────
  const WeekGrid = ({ days, label }) => (
    <div style={{marginBottom:24}}>
      <div style={{fontSize:11,fontWeight:600,color:"var(--color-text-secondary)",textTransform:"uppercase",letterSpacing:"1.2px",marginBottom:8,display:"flex",alignItems:"center",gap:10}}>
        {label}
        <span style={{fontSize:10,fontWeight:400,color:"var(--color-text-secondary)"}}>
          {days[0].toLocaleDateString("fr-FR",{day:"numeric",month:"short"})} – {days[6].toLocaleDateString("fr-FR",{day:"numeric",month:"short",year:"numeric"})}
        </span>
      </div>
      <div style={{overflowX:"auto",borderRadius:12,border:"0.5px solid var(--color-border-tertiary)",background:"var(--color-background-primary)"}}>
        <div style={{minWidth:700}}>

          {/* ── En-tête jours ── */}
          <div style={{display:"grid",gridTemplateColumns:`52px repeat(7, minmax(90px,1fr))`,borderBottom:"0.5px solid var(--color-border-tertiary)",background:"var(--color-background-secondary)"}}>
            <div style={{width:52}}/>
            {days.map(day => {
              const today   = isToday(day);
              const dateStr = fmtDate(day);
              const count   = bons.filter(b => { const s = b.datePrevue; const e = b.dateFinPrevue || b.datePrevue; return dateStr >= s && dateStr <= e; }).length;
              return (
                <div key={dateStr} style={{padding:"8px 4px",textAlign:"center",borderLeft:"0.5px solid var(--color-border-tertiary)"}}>
                  <div style={{fontSize:10,color:today?"#35B499":"var(--color-text-secondary)",fontWeight:500,textTransform:"capitalize",marginBottom:3}}>
                    {day.toLocaleDateString("fr-FR",{weekday:"short"})}
                  </div>
                  <div style={{fontSize:16,fontWeight:800,color:today?"white":"var(--color-text-primary)",background:today?"#35B499":"transparent",borderRadius:"50%",width:28,height:28,display:"flex",alignItems:"center",justifyContent:"center",margin:"0 auto 4px"}}>
                    {day.getDate()}
                  </div>
                  {count > 0 && <div style={{fontSize:9,color:today?"#35B499":"var(--color-text-secondary)",fontWeight:600}}>{count} bon{count>1?"s":""}</div>}
                </div>
              );
            })}
          </div>

          {/* ── Corps : colonne heure + colonnes jours ── */}
          <div style={{display:"grid",gridTemplateColumns:`52px repeat(7, minmax(90px,1fr))`}}>

            {/* Colonne heures */}
            <div style={{position:"relative",height:GRID_HEIGHT,borderRight:"0.5px solid var(--color-border-tertiary)"}}>
              {HOURS.map((hour, i) => (
                <div key={hour} style={{
                  position:"absolute", top: i * CELL_HEIGHT,
                  right:6, fontSize:10, color:"var(--color-text-secondary)",
                  lineHeight:`${CELL_HEIGHT}px`,
                }}>
                  {String(hour).padStart(2,"0")}h
                </div>
              ))}
            </div>

            {/* Colonnes jours */}
            {days.map(day => {
              const dateStr = fmtDate(day);
              const dayBons = bons.filter(b => {
                const start = b.datePrevue;
                const end   = b.dateFinPrevue || b.datePrevue;
                return dateStr >= start && dateStr <= end;
              });
              const today   = isToday(day);
              const indispo = isDayIndispo(dateStr);

              return (
                <div key={dateStr} style={{
                  position:"relative", height:GRID_HEIGHT,
                  borderLeft:"0.5px solid var(--color-border-tertiary)",
                  background: indispo
                    ? "repeating-linear-gradient(45deg,transparent,transparent 5px,rgba(0,0,0,0.025) 5px,rgba(0,0,0,0.025) 10px)"
                    : today ? "rgba(53,180,153,0.03)" : "transparent",
                }}>
                  {/* Lignes horizontales par heure (cliquables) */}
                  {HOURS.map((hour, i) => (
                    <div key={hour}
                      onClick={() => handleCellClick(dateStr, hour)}
                      style={{
                        position:"absolute", top: i * CELL_HEIGHT, left:0, right:0, height: CELL_HEIGHT,
                        borderBottom:"0.5px solid var(--color-border-tertiary)",
                        cursor: isAdmin ? "pointer" : "default",
                        display:"flex", alignItems:"center", justifyContent:"center",
                      }}>
                      {isAdmin && !indispo && dayBons.length === 0 && (
                        <div style={{fontSize:18,color:"#35B499",opacity:0.12,pointerEvents:"none"}}>+</div>
                      )}
                    </div>
                  ))}

                  {/* Créneaux proposés aux clients (admin) : hachurés tant que le client n'a pas choisi */}
                  {isAdmin && propositions
                    .flatMap(p => (p.creneaux||[]).map((c, i) => ({ p, c, i })))
                    .filter(({ p, c, i }) => c.date === dateStr && (p.statut === "en attente" || (p.statut === "choisi" && p.choix === i)))
                    .map(({ p, c, i }) => {
                      const choisi = p.statut === "choisi";
                      const blockH = Math.max(28, getDurationHours(c.debut, c.fin) * CELL_HEIGHT - 4);
                      // Un bon occupe déjà ce créneau : la proposition passe sur la moitié droite pour rester visible
                      const surBon = dayBons.some(b => b.datePrevue === dateStr && b.heurePrevue < c.fin
                        && (b.heureFinPrevue || defaultHeureFinPrevue(b.heurePrevue)) > c.debut);
                      return (
                        <div key={`${p.id}-${i}`}
                          onClick={e => { e.stopPropagation(); ouvrirProposition(p); }}
                          style={{
                            position:"absolute", top:getTopOffset(c.debut) + 2, left:surBon ? "52%" : 3, right:3, height:blockH,
                            background: choisi ? "#fff4e6" : "repeating-linear-gradient(45deg,#faf6f0,#faf6f0 6px,#f1e8dc 6px,#f1e8dc 12px)",
                            border: choisi ? `1.5px solid ${PROP_COULEUR}` : "1.5px dashed #c9b49c",
                            borderRadius:6, padding:"4px 6px", fontSize:10, lineHeight:1.4,
                            overflow:"hidden", cursor:"pointer", zIndex: surBon ? 3 : choisi ? 2 : 1,
                          }}>
                          <div style={{fontWeight:700,color:PROP_COULEUR,whiteSpace:"nowrap",overflow:"hidden",textOverflow:"ellipsis"}}>
                            {choisi ? "📞 À confirmer" : `🗓️ Proposé ${i+1}/${p.creneaux.length}`}
                          </div>
                          <div style={{color:"var(--color-text-primary)",whiteSpace:"nowrap",overflow:"hidden",textOverflow:"ellipsis"}}>
                            {c.debut} → {c.fin} · {p.clientNom} {p.clientPrenom}
                          </div>
                        </div>
                      );
                    })}

                  {/* Bons positionnés absolument selon heure */}
                  {dayBons.map(b => {
                    const ville      = extractVille(b.adresseIntervention||b.clientAdresse||"");
                    const termit     = isTermitiles(b);
                    const color      = termit ? "white" : (techColors[b.techNom]||"#35B499");
                    const isMultiDay = b.dateFinPrevue && b.dateFinPrevue !== b.datePrevue;
                    const isFirstDay = b.datePrevue === dateStr;
                    const topOffset  = isFirstDay ? getTopOffset(b.heurePrevue) : 2;
                    const duration   = isFirstDay ? getDurationHours(b.heurePrevue, b.heureFinPrevue) : getDurationHours("07:00","18:00");
                    const blockH     = isFirstDay ? Math.max(28, duration * CELL_HEIGHT - 4) : GRID_HEIGHT - 4;

                    // Calcul jour X/N pour multi-jours (nouveaux bons : champs jourNum/joursTotal ;
                    // anciens bons multi-jours "à l'ancienne" : calcul via dateFinPrevue en repli)
                    let dayLabel = null;
                    if (b.joursTotal > 1) {
                      dayLabel = `Jour ${b.jourNum}/${b.joursTotal}`;
                    } else if (isMultiDay) {
                      const start = new Date(b.datePrevue + "T12:00:00");
                      const cur   = new Date(dateStr + "T12:00:00");
                      const end   = new Date(b.dateFinPrevue + "T12:00:00");
                      const total = Math.round((end - start) / 86400000) + 1;
                      const idx   = Math.round((cur - start) / 86400000) + 1;
                      dayLabel = `Jour ${idx}/${total}`;
                    }

                    return (
                      <div key={b.id}
                        onClick={e => handleBonClick(e, b)}
                        style={{
                          position:"absolute",
                          top: topOffset + 2,
                          left: 3, right: 3,
                          height: blockH,
                          background: termit ? TERMITILES_BLUE : b.isRetouche ? "#fff4ee" : statutBg(b.statut),
                          borderLeft:`3px solid ${b.isRetouche ? "#E8845C" : termit ? "#173E8C" : color}`,
                          borderRadius:"0 6px 6px 0",
                          padding:"4px 6px",
                          fontSize:10, lineHeight:1.4,
                          overflow:"hidden",
                          cursor:"pointer",
                          zIndex:2,
                          transition:"opacity .15s",
                        }}
                        onMouseEnter={e=>{e.currentTarget.style.opacity="0.75";}}
                        onMouseLeave={e=>{e.currentTarget.style.opacity="1";}}>
                        {termit && (
                          <div style={{fontSize:8,fontWeight:800,color:"white",textTransform:"uppercase",letterSpacing:"0.5px",opacity:0.9}}>Termit'iles</div>
                        )}
                        <div style={{fontWeight:700,color:termit?"white":"var(--color-text-primary)",overflow:"hidden",textOverflow:"ellipsis",whiteSpace:"nowrap"}}>
                          {isFirstDay ? `${b.heurePrevue}${b.heureFinPrevue?` → ${b.heureFinPrevue}`:""}` : "—"} · {b.clientNom} {b.clientPrenom}
                        </div>
                        {b.isRetouche && (
                          <div style={{fontSize:9,fontWeight:700,color:"#E8845C",marginTop:1}}>🔧 Retouche</div>
                        )}
                        {dayLabel && (
                          <div style={{fontSize:9,fontWeight:700,color:b.isRetouche?"#E8845C":color,marginTop:1}}>{dayLabel}</div>
                        )}
                        {blockH > 40 && (
                          <div style={{color:termit?"rgba(255,255,255,0.85)":"var(--color-text-secondary)",overflow:"hidden",textOverflow:"ellipsis",whiteSpace:"nowrap",fontSize:9}}>
                            {b.type}
                          </div>
                        )}
                        {blockH > 55 && ville && (
                          <div style={{color,fontWeight:600,fontSize:9,overflow:"hidden",textOverflow:"ellipsis",whiteSpace:"nowrap"}}>
                            📍 {ville}
                          </div>
                        )}
                        {blockH > 68 && (
                          <span style={{display:"inline-flex",alignItems:"center",gap:4,marginTop:2}}>
                            <span style={{fontSize:8,padding:"1px 6px",borderRadius:20,
                              background:b.statut==="terminé"?"#35B499":b.statut==="en cours"?"#e8c9b8":"#d4f0ea",
                              color:b.statut==="terminé"?"white":b.statut==="en cours"?"#6b4a31":"#1a7a65",
                              fontWeight:700,textTransform:"uppercase",letterSpacing:"0.3px"}}>
                              {b.statut}
                            </span>
                            {b.confirmationEnvoyee && <span title="Confirmé" style={{fontSize:9}}>✅</span>}
                            {b.rappelEnvoye && <span title="Rappelé" style={{fontSize:9}}>🔔</span>}
                          </span>
                        )}
                      </div>
                    );
                  })}
                </div>
              );
            })}
          </div>
        </div>
      </div>
    </div>
  );

  // ── VUE PRINCIPALE ────────────────────────────────────────────────────────
  const isCurrentWeek = weekOffset === 0;
  const weekLabel = weekOffset === 0 ? "Semaine en cours"
    : weekOffset === 1 ? "Semaine prochaine"
    : weekOffset === -1 ? "Semaine dernière"
    : weekOffset > 0 ? `Dans ${weekOffset} semaines`
    : `Il y a ${Math.abs(weekOffset)} semaines`;

  return (
    <div className="container">
      <div className="page-header" style={{display:"flex",alignItems:"center",justifyContent:"space-between",flexWrap:"wrap",gap:8}}>
        <h2>Planning</h2>
        <div style={{display:"flex",gap:8}}>
          {isAdmin && (
            <button onClick={() => { setWaPanel(true); setWaMessage(""); }}
              style={{background:"#25D366",color:"white",border:"none",borderRadius:8,padding:"9px 14px",fontSize:13,fontWeight:600,cursor:"pointer",display:"flex",alignItems:"center",gap:6}}>
              💬 WA
            </button>
          )}
          {isAdmin && (
            <button className="btn-outline" style={{padding:"9px 14px",fontSize:13,width:"auto"}} onClick={handleProposerButton}>
              🗓️ Proposer
            </button>
          )}
          {isAdmin && (
            <button className="btn-primary" style={{padding:"9px 18px",fontSize:13}} onClick={handleAddButton}>
              + Ajouter
            </button>
          )}
        </div>
      </div>

      {/* ── Navigation semaine ── */}
      <div style={{display:"flex",alignItems:"center",justifyContent:"space-between",marginBottom:14,gap:8}}>
        <button onClick={()=>setWeekOffset(o=>o-1)}
          style={{background:"var(--color-background-secondary)",border:"0.5px solid var(--color-border-tertiary)",borderRadius:8,padding:"8px 14px",fontSize:13,cursor:"pointer",color:"var(--color-text-primary)",fontWeight:500}}>
          ← Précédente
        </button>
        <div style={{textAlign:"center"}}>
          <div style={{fontSize:13,fontWeight:700,color:"var(--color-text-primary)"}}>{weekLabel}</div>
          <div style={{fontSize:11,color:"var(--color-text-secondary)"}}>
            {week1[0].toLocaleDateString("fr-FR",{day:"numeric",month:"short"})} – {week1[6].toLocaleDateString("fr-FR",{day:"numeric",month:"short",year:"numeric"})}
          </div>
        </div>
        <div style={{display:"flex",gap:6}}>
          {!isCurrentWeek && (
            <button onClick={()=>setWeekOffset(0)}
              style={{background:"#35B499",color:"white",border:"none",borderRadius:8,padding:"8px 12px",fontSize:12,cursor:"pointer",fontWeight:600}}>
              Aujourd'hui
            </button>
          )}
          <button onClick={()=>setWeekOffset(o=>o+1)}
            style={{background:"var(--color-background-secondary)",border:"0.5px solid var(--color-border-tertiary)",borderRadius:8,padding:"8px 14px",fontSize:13,cursor:"pointer",color:"var(--color-text-primary)",fontWeight:500}}>
            Suivante →
          </button>
        </div>
      </div>

      <div style={{display:"grid",gridTemplateColumns:`repeat(${masquerMontants?2:3},1fr)`,gap:8,marginBottom:14}}>
        {[
          {label:"Interventions",val:bons.length,color:"#35B499",fmt:v=>v},
          {label:"Terminées",val:bons.filter(b=>b.statut==="terminé").length,color:"#35B499",fmt:v=>v},
          ...(masquerMontants ? [] : [
            {label:"CA prévisionnel",val:bons.reduce((acc,b)=>acc+(parseFloat(b.montantFacture||0)),0),color:"#8B6A4E",fmt:v=>v>0?v.toLocaleString("fr-FR",{minimumFractionDigits:0,maximumFractionDigits:0})+" €":"—"},
          ]),
        ].map(({label,val,color,fmt})=>(
          <div key={label} style={{background:"var(--color-background-secondary)",borderRadius:10,padding:"10px",textAlign:"center"}}>
            <p style={{fontSize:val>9999?15:20,fontWeight:800,color,lineHeight:1.1}}>{fmt(val)}</p>
            <p style={{fontSize:10,color:"var(--color-text-secondary)"}}>{label}</p>
          </div>
        ))}
      </div>

      <div style={{display:"flex",gap:14,marginBottom:14,flexWrap:"wrap",alignItems:"center"}}>
        {Object.entries(techColors).map(([name,color])=>(
          <div key={name} style={{display:"flex",alignItems:"center",gap:5}}>
            <div style={{width:8,height:8,borderRadius:"50%",background:color}}/>
            <span style={{fontSize:11,color:"var(--color-text-secondary)"}}>{name}</span>
          </div>
        ))}
        <div style={{display:"flex",alignItems:"center",gap:5}}>
          <div style={{width:10,height:10,borderRadius:3,background:TERMITILES_BLUE}}/>
          <span style={{fontSize:11,color:TERMITILES_BLUE,fontWeight:600}}>Termit'iles</span>
        </div>
        {isAdmin && (
          <span style={{fontSize:11,color:PROP_COULEUR}}>🗓️ Proposé au client · 📞 Choisi, à confirmer</span>
        )}
        {onOpenBon && (
          <span style={{fontSize:10,color:"var(--color-text-secondary)",marginLeft:"auto",fontStyle:"italic"}}>
            Cliquez sur un bon pour l'ouvrir
          </span>
        )}
      </div>

      {loading && <p style={{textAlign:"center",color:"var(--color-text-secondary)",fontSize:13,padding:"2rem 0"}}>Chargement…</p>}
      {!loading && <WeekGrid days={week1} label={weekLabel} />}

      {isAdmin && !loading && propositions.length > 0 && (
        <div className="card" style={{marginTop:8}}>
          <div className="card-title">Propositions de créneaux en cours ({propositions.length})</div>
          {[...propositions]
            .sort((a,b) => ["choisi","aucun","en attente"].indexOf(a.statut) - ["choisi","aucun","en attente"].indexOf(b.statut))
            .map(p => {
              const c = p.statut === "choisi" ? p.creneaux[p.choix] : null;
              const ligne = p.statut === "choisi" ? `📞 A choisi le ${fmtDayShort(c.date)} · ${c.debut} → ${c.fin} : à rappeler pour confirmer`
                : p.statut === "aucun" ? "❌ Aucun créneau ne convient : à rappeler"
                : `⏳ ${p.creneaux.length} créneau${p.creneaux.length>1?"x":""} proposé${p.creneaux.length>1?"s":""}, en attente du client`;
              return (
                <div key={p.id} onClick={() => ouvrirProposition(p)}
                  style={{display:"flex",justifyContent:"space-between",alignItems:"center",gap:10,padding:"10px 0",borderBottom:"0.5px solid var(--color-border-tertiary)",cursor:"pointer"}}>
                  <div style={{minWidth:0}}>
                    <p style={{fontSize:13,fontWeight:600,color:"var(--color-text-primary)",marginBottom:2}}>
                      {p.clientNom} {p.clientPrenom} <span style={{fontWeight:400,color:"var(--color-text-secondary)"}}>· {p.type}</span>
                    </p>
                    <p style={{fontSize:11,color:p.statut==="en attente"?"var(--color-text-secondary)":p.statut==="choisi"?PROP_COULEUR:"#a04000",fontWeight:p.statut==="en attente"?400:600}}>{ligne}</p>
                  </div>
                  <span style={{color:"#35B499",fontSize:16,flexShrink:0}}>→</span>
                </div>
              );
            })}
        </div>
      )}

      {isAdmin && !loading && (
        <div style={{marginTop:8,paddingTop:16,borderTop:"0.5px solid var(--color-border-tertiary)"}}>
          <button className="btn-outline" style={{width:"100%"}} onClick={()=>setIndispoFormOpen(true)}>
            🚫 Gérer les indisponibilités
          </button>
        </div>
      )}
    </div>
  );
}
