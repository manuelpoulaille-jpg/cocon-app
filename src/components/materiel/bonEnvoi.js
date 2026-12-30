import { auth, db } from "../../firebase";
import { Refus, lireBon, noterMail } from "../../materiel/donnees";
import { construireBon } from "./pdfBon";

// Script Google du compte de l'entreprise (doPost) : il envoie le PDF au bureau, toujours à la même
// adresse. L'adresse ci-dessous n'est pas un secret : le script relit le bon dans la base avec le compte
// connecté, et n'envoie rien à qui n'y a pas droit. Vide : pas de mail, et l'application n'en parle pas.
export const reglagesMail = { script: "" };

export async function telechargerBon(id) { (await construireBon(await lireBon(db, id))).save(`${id}.pdf`); }

// Envoie le bon signé au bureau, puis le note. Le script reconnaît un bon déjà envoyé : un deuxième appel
// ne fait pas un deuxième mail.
export async function envoyerMail(id) {
  const pdf = (await construireBon(await lireBon(db, id))).output("datauristring").split(",")[1];
  const jeton = await auth.currentUser.getIdToken();
  let reponse = null;
  try {
    // Sans en-tête : le navigateur envoie alors directement, sans question préalable que Google refuserait
    reponse = await (await fetch(reglagesMail.script, { method: "POST", body: JSON.stringify({ bon: id, jeton, pdf }) })).json();
  } catch (e) { console.warn("Matériel :", e); }
  if (!reponse?.ok) throw new Refus("Le mail au bureau n'est pas parti. Le bon, lui, est bien enregistré dans l'application.");
  await noterMail(db, id);
}
