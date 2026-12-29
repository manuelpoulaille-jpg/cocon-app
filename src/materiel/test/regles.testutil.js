/* eslint-disable */
// Pour les tests seulement : copie exacte, dans le fichier des règles publiées, des rôles et du bloc
// « Matériel ». Toute modification des règles se fait là-bas puis se recopie ici.
export default `rules_version = '2';
service cloud.firestore {
  match /databases/{database}/documents {

    // ── Rôles lus dans users/{uid}.role : "admin", "technicien", "bureau" ──
    // Un compte connecté sans fiche users (ou avec un autre rôle) n'a accès à rien.
    function connecte() {
      return request.auth != null;
    }
    function aUnProfil() {
      return connecte() && exists(/databases/$(database)/documents/users/$(request.auth.uid));
    }
    function role() {
      return get(/databases/$(database)/documents/users/$(request.auth.uid)).data.get('role', '');
    }
    function estAdmin()  { return aUnProfil() && role() == 'admin'; }
    function estTech()   { return aUnProfil() && role() == 'technicien'; }
    function estBureau() { return aUnProfil() && role() == 'bureau'; }
    function estEquipe() { return estAdmin() || estTech() || estBureau(); }
    function champsModifies() {
      return request.resource.data.diff(resource.data).affectedKeys();
    }

    function nv() { return request.resource.data; }
    function dateOk(j) {
      return j is string && j.matches('^20[0-9]{2}-(0[1-9]|1[0-2])-(0[1-9]|[12][0-9]|3[01])$');
    }

    // ══ MATÉRIEL : demandes, bons de commande, sorties, stock (ajouté le 29/12/2026) ══
    // Technicien : envoie ses demandes, confirme ce qu'il reçoit (le stock baisse à ce moment-là).
    //   Il ne lit ni les bons de commande (prix) ni le journal, et ne touche pas au stock autrement.
    // Bureau : traite les demandes, prépare les bons, note livraisons, sorties et retours. Ne valide
    //   pas un bon, ne fixe pas les seuils. Une correction de stock laisse toujours une ligne au journal.
    // Admin : tout cela, plus la validation, le refus d'une demande et les seuils.
    // Rien ne se supprime. Un bon validé ne change plus : ni article, ni prix, ni fournisseur.
    // Le stock (materielArticles.enStock et abime) ne bouge qu'avec une ligne du journal
    // (materielMouvements) écrite dans la même transaction, un seul article à la fois : l'article, la
    // fiche ou le bon portent l'identifiant de cette ligne (dernierMouvement), et la ligne vérifie les deux.
    // Ce bloc réutilise nv(), champsModifies(), dateOk() et les rôles définis plus haut.
    function estGestion() { return estAdmin() || estBureau(); }
    function monPrenom() {
      return get(/databases/$(database)/documents/users/$(request.auth.uid)).data.get('prenom', '').trim().lower().split(' ')[0];
    }
    // Le technicien connecté est celui de la fiche (« Dimitri » = prénom de son compte)
    function estCeTechnicien(nom) { return estTech() && monPrenom() == nom.lower(); }
    function texteEntre(t, mini, maxi) { return t is string && t.size() >= mini && t.size() <= maxi; }
    // Écart de calcul toléré sur les quantités à virgule
    function egal(a, b) { return a - b < 0.0005 && b - a < 0.0005; }
    function majOk() { return nv().majPar == request.auth.uid && nv().majLe == request.time; }
    // Fiches et bons : numéro de version, pour ne jamais écraser le travail d'un autre écran
    function suiteOk() { return majOk() && nv().version == resource.data.version + 1; }
    function creationOk() {
      return nv().creePar == request.auth.uid && nv().creeLe == request.time && texteEntre(nv().creeNom, 0, 80);
    }
    function mouvementApres(mid) {
      return getAfter(/databases/$(database)/documents/materielMouvements/$(mid)).data;
    }
    // La ligne du journal citée par la fiche est écrite maintenant, pas reprise d'avant
    function mouvementNeuf() {
      return nv().dernierMouvement is string
        && nv().dernierMouvement != resource.data.get('dernierMouvement', '')
        && mouvementApres(nv().dernierMouvement).creeLe == request.time;
    }

    match /materielArticles/{aid} {
      function contenuOk() {
        return texteEntre(nv().nom, 1, 80)
          && nv().categorie in ['Consommable', 'Équipement']
          && nv().unite in ['unité', 'paire', 'litre', 'kg', 'tube', 'rouleau', 'boîte']
          && nv().seuil is number && nv().seuil >= 0 && nv().seuil <= 10000
          && nv().actif is bool;
      }
      allow read: if estEquipe();
      allow create: if estGestion()
        && nv().keys().hasOnly(['nom', 'categorie', 'unite', 'seuil', 'actif', 'enStock', 'abime', 'dernierMouvement', 'creeLe', 'creePar', 'creeNom'])
        && nv().keys().hasAll(['nom', 'categorie', 'unite', 'seuil', 'actif', 'enStock', 'abime', 'dernierMouvement', 'creeLe', 'creePar', 'creeNom'])
        && contenuOk()
        && nv().enStock == 0 && nv().abime == 0 && nv().dernierMouvement == ''
        && (estAdmin() || nv().seuil == 0)
        && creationOk();
      // Fiche de l'article. L'unité ne change que si le stock est vide.
      allow update: if estGestion()
        && champsModifies().hasOnly(['nom', 'categorie', 'unite', 'seuil', 'actif'])
        && contenuOk()
        && (nv().unite == resource.data.unite || (resource.data.enStock == 0 && resource.data.abime == 0))
        && (estAdmin() || nv().seuil == resource.data.seuil);
      // Stock : seulement avec la ligne du journal qui l'explique (droits vérifiés sur cette ligne)
      allow update: if estEquipe()
        && champsModifies().hasOnly(['enStock', 'abime', 'dernierMouvement'])
        && mouvementNeuf()
        && mouvementApres(nv().dernierMouvement).article == aid
        && egal(nv().enStock, resource.data.enStock + mouvementApres(nv().dernierMouvement).delta)
        && egal(nv().abime, resource.data.abime + mouvementApres(nv().dernierMouvement).deltaAbime);
      allow delete: if false;
    }

    // Journal du stock : ajout seul
    match /materielMouvements/{mid} {
      function sortieAvant() { return get(/databases/$(database)/documents/materielSorties/$(nv().sortie)).data; }
      function sortieApres() { return getAfter(/databases/$(database)/documents/materielSorties/$(nv().sortie)).data; }
      function commandeAvant() { return get(/databases/$(database)/documents/materielCommandes/$(nv().commande)).data; }
      function commandeApres() { return getAfter(/databases/$(database)/documents/materielCommandes/$(nv().commande)).data; }
      function ligneOk(l) { return nv().rang is int && l[nv().rang].id == nv().ligne && l[nv().rang].article == nv().article; }

      // Sortie confirmée : une seule fois par ligne, au plus la quantité préparée
      function sortieOk() {
        let avant = sortieAvant();
        let apres = sortieApres();
        return (estGestion() || estCeTechnicien(avant.technicien))
          && avant.statut == 'preparee'
          && ligneOk(avant.lignes)
          && !(nv().ligne in avant.remis)
          && apres.dernierMouvement == mid
          && nv().delta < 0 && nv().deltaAbime == 0
          && -nv().delta <= avant.lignes[nv().rang].quantite
          && egal(apres.remis[nv().ligne], -nv().delta);
      }
      // Retour : rendu, abîmé et perdu ne dépassent jamais ce qui est sorti
      function retourOk() {
        let avant = sortieAvant();
        let apres = sortieApres();
        let r0 = avant.retours.get(nv().ligne, {'rendu': 0, 'abime': 0, 'perdu': 0, 'n': 0});
        let r1 = apres.retours[nv().ligne];
        return estGestion()
          && avant.statut == 'remise'
          && ligneOk(avant.lignes)
          && apres.dernierMouvement == mid
          && nv().delta >= 0 && nv().deltaAbime >= 0 && nv().perdu is number && nv().perdu >= 0
          && r1.n == r0.n + 1
          && egal(r1.rendu, r0.rendu + nv().delta)
          && egal(r1.abime, r0.abime + nv().deltaAbime)
          && egal(r1.perdu, r0.perdu + nv().perdu)
          && r1.rendu + r1.abime + r1.perdu <= avant.remis[nv().ligne] + 0.0005;
      }
      // Livraison d'un bon validé puis commandé : au plus la quantité commandée
      function entreeOk() {
        let avant = commandeAvant();
        let apres = commandeApres();
        return estGestion()
          && avant.statut == 'commandee'
          && ligneOk(avant.lignes)
          && apres.dernierMouvement == mid
          && nv().delta > 0 && nv().deltaAbime == 0
          && egal(apres.recu[nv().ligne], avant.recu.get(nv().ligne, 0) + nv().delta)
          && apres.recu[nv().ligne] <= avant.lignes[nv().rang].quantite + 0.0005;
      }
      function correctionOk() {
        return estGestion()
          && texteEntre(nv().get('motif', ''), 3, 200)
          && (nv().delta != 0 || nv().deltaAbime != 0)
          && !nv().keys().hasAny(['sortie', 'commande', 'ligne', 'rang', 'perdu']);
      }
      allow read: if estGestion();
      allow create: if estEquipe()
        && nv().keys().hasOnly(['type', 'article', 'nom', 'unite', 'delta', 'deltaAbime', 'perdu', 'motif', 'sortie', 'commande', 'ligne', 'rang', 'technicien', 'par', 'parNom', 'creeLe'])
        && nv().keys().hasAll(['type', 'article', 'nom', 'unite', 'delta', 'deltaAbime', 'par', 'parNom', 'creeLe'])
        && nv().delta is number && nv().deltaAbime is number
        && nv().delta >= -10000 && nv().delta <= 10000 && nv().deltaAbime >= -10000 && nv().deltaAbime <= 10000
        && texteEntre(nv().nom, 1, 80) && texteEntre(nv().parNom, 0, 80)
        && nv().par == request.auth.uid
        && nv().creeLe == request.time
        // l'article est mis à jour en même temps, par cette ligne et aucune autre
        && getAfter(/databases/$(database)/documents/materielArticles/$(nv().article)).data.dernierMouvement == mid
        && ((nv().type == 'sortie' && sortieOk())
            || (nv().type == 'retour' && retourOk())
            || (nv().type == 'entree' && entreeOk())
            || (nv().type == 'correction' && correctionOk()));
      allow update, delete: if false;
    }

    // Demandes des techniciens : un document par article demandé
    match /materielDemandes/{did} {
      allow read: if estEquipe();
      allow create: if estCeTechnicien(nv().technicien)
        && nv().keys().hasOnly(['technicien', 'article', 'nom', 'unite', 'quantite', 'jour', 'chantier', 'remarque', 'statut', 'commande', 'sortie', 'livraisonPrevue', 'motif', 'par', 'creeLe', 'majLe', 'majPar'])
        && nv().technicien in ['Dimitri', 'Georges']
        && texteEntre(nv().article, 0, 80) && texteEntre(nv().nom, 1, 80) && texteEntre(nv().unite, 1, 20)
        && nv().quantite is number && nv().quantite > 0 && nv().quantite <= 10000
        && dateOk(nv().jour)
        && texteEntre(nv().chantier, 0, 200) && texteEntre(nv().remarque, 0, 200)
        && nv().statut == 'envoyee'
        && nv().commande == '' && nv().sortie == '' && nv().livraisonPrevue == '' && nv().motif == ''
        && nv().par == request.auth.uid && nv().creeLe == request.time && majOk();
      // Le technicien : annule tant que rien n'est commencé
      allow update: if estCeTechnicien(resource.data.technicien) && majOk()
        && resource.data.statut == 'envoyee' && nv().statut == 'annulee'
        && champsModifies().hasOnly(['statut', 'majLe', 'majPar']);
      // Le technicien, quand il confirme sa fiche : reçue, ou de nouveau à traiter si elle manquait
      allow update: if estCeTechnicien(resource.data.technicien) && majOk()
        && resource.data.statut == 'prete'
        && nv().statut in ['remise', 'commande', 'envoyee']
        && champsModifies().hasOnly(['statut', 'sortie', 'remiseLe', 'majLe', 'majPar'])
        && (nv().statut == 'remise' ? nv().remiseLe == request.time : nv().sortie == '');
      // Le bureau et l'admin : dans un bon, dans une fiche, remise
      allow update: if estGestion() && majOk()
        && resource.data.statut in ['envoyee', 'commande', 'prete']
        && nv().statut in ['envoyee', 'commande', 'prete', 'remise']
        && champsModifies().hasOnly(['statut', 'commande', 'sortie', 'livraisonPrevue', 'remiseLe', 'majLe', 'majPar'])
        && (nv().livraisonPrevue == '' || dateOk(nv().livraisonPrevue));
      // Refus : l'admin seul, avec un motif lu par le technicien
      allow update: if estAdmin() && majOk()
        && resource.data.statut == 'envoyee' && nv().statut == 'refusee'
        && champsModifies().hasOnly(['statut', 'motif', 'refuseeNom', 'majLe', 'majPar'])
        && texteEntre(nv().motif, 3, 200) && texteEntre(nv().refuseeNom, 0, 80);
      allow delete: if false;
    }

    // Fiches de sortie, une par technicien et par jour (ou plusieurs)
    match /materielSorties/{sid} {
      function lignesOk() { return nv().lignes is list && nv().lignes.size() >= 1 && nv().lignes.size() <= 30; }
      function remettant() { return estGestion() || estCeTechnicien(resource.data.technicien); }
      allow read: if estEquipe();
      allow create: if estGestion()
        && nv().keys().hasOnly(['technicien', 'jour', 'lignes', 'statut', 'remis', 'retours', 'version', 'creeLe', 'creePar', 'creeNom', 'majLe', 'majPar'])
        && nv().technicien in ['Dimitri', 'Georges']
        && dateOk(nv().jour) && lignesOk()
        && nv().statut == 'preparee'
        && nv().remis.size() == 0 && nv().retours.size() == 0
        && nv().version == 1 && creationOk() && majOk();
      // Changée ou annulée tant que rien n'est remis
      allow update: if estGestion() && suiteOk()
        && resource.data.statut == 'preparee' && resource.data.remis.size() == 0
        && nv().statut in ['preparee', 'annulee']
        && champsModifies().hasOnly(['jour', 'lignes', 'statut', 'version', 'majLe', 'majPar'])
        && dateOk(nv().jour) && lignesOk();
      // Une ligne reçue, avec sa ligne du journal
      allow update: if remettant() && suiteOk()
        && resource.data.statut == 'preparee'
        && champsModifies().hasOnly(['remis', 'dernierMouvement', 'version', 'majLe', 'majPar'])
        && mouvementNeuf()
        && mouvementApres(nv().dernierMouvement).type == 'sortie'
        && mouvementApres(nv().dernierMouvement).sortie == sid
        && nv().remis.diff(resource.data.remis).affectedKeys().hasOnly([mouvementApres(nv().dernierMouvement).ligne]);
      // Confirmation, quand au moins une ligne est reçue
      allow update: if remettant() && suiteOk()
        && resource.data.statut == 'preparee' && nv().statut == 'remise'
        && resource.data.remis.size() > 0
        && champsModifies().hasOnly(['statut', 'confirmeLe', 'confirmePar', 'confirmeNom', 'manque', 'version', 'majLe', 'majPar'])
        && nv().confirmeLe == request.time && nv().confirmePar == request.auth.uid
        && texteEntre(nv().confirmeNom, 0, 80) && texteEntre(nv().manque, 0, 200);
      // Un retour, avec sa ligne du journal
      allow update: if estGestion() && suiteOk()
        && resource.data.statut == 'remise' && nv().statut in ['remise', 'rendue']
        && champsModifies().hasOnly(['retours', 'statut', 'dernierMouvement', 'version', 'majLe', 'majPar'])
        && mouvementNeuf()
        && mouvementApres(nv().dernierMouvement).type == 'retour'
        && mouvementApres(nv().dernierMouvement).sortie == sid
        && nv().retours.diff(resource.data.retours).affectedKeys().hasOnly([mouvementApres(nv().dernierMouvement).ligne]);
      allow delete: if false;
    }

    // Bons de commande (prix) : jamais lus par un technicien
    match /materielCommandes/{cid} {
      function contenuOk() {
        return texteEntre(nv().fournisseur, 1, 80)
          && (nv().livraisonPrevue == '' || dateOk(nv().livraisonPrevue))
          && nv().lignes is list && nv().lignes.size() <= 30
          && nv().port is number && nv().port >= 0 && nv().port <= 100000
          && (nv().statut == 'brouillon' || nv().lignes.size() >= 1);
      }
      function change(champs) { return champsModifies().hasOnly(champs.concat(['version', 'majLe', 'majPar'])); }
      function de(statuts) { return resource.data.statut in statuts; }
      allow read: if estGestion();
      allow create: if estGestion()
        && cid.matches('^BC-20[0-9]{2}-[0-9]{3,4}$')
        && nv().keys().hasOnly(['fournisseur', 'livraisonPrevue', 'port', 'lignes', 'statut', 'recu', 'version', 'envoyeeLe', 'creeLe', 'creePar', 'creeNom', 'majLe', 'majPar'])
        && nv().statut in ['brouillon', 'a-valider']
        && contenuOk()
        && nv().recu.size() == 0
        && nv().version == 1 && creationOk() && majOk();
      // Contenu : le bureau sur un brouillon ; l'admin aussi quand le bon attend sa validation
      allow update: if estGestion() && suiteOk()
        && (de(['brouillon']) || (de(['a-valider']) && estAdmin()))
        && nv().statut in ['brouillon', 'a-valider']
        && change(['fournisseur', 'livraisonPrevue', 'port', 'lignes', 'statut', 'envoyeeLe', 'renvoi', 'renvoiNom'])
        && (estAdmin() || !champsModifies().hasAny(['renvoi', 'renvoiNom']))
        && texteEntre(nv().get('renvoi', ''), 0, 200)
        && contenuOk();
      // Le bureau reprend un bon pas encore validé
      allow update: if estGestion() && suiteOk()
        && de(['a-valider']) && nv().statut == 'brouillon' && change(['statut']);
      // Validation : l'admin seul
      allow update: if estAdmin() && suiteOk()
        && de(['a-valider']) && nv().statut == 'validee'
        && change(['statut', 'valideeLe', 'valideePar', 'valideeNom'])
        && nv().valideeLe == request.time && nv().valideePar == request.auth.uid
        && texteEntre(nv().valideeNom, 0, 80);
      // Commandé au fournisseur, ou date de livraison changée ensuite
      allow update: if estGestion() && suiteOk()
        && de(['validee', 'commandee']) && nv().statut == 'commandee'
        && change(['statut', 'commandeeLe', 'livraisonPrevue'])
        && (nv().livraisonPrevue == '' || dateOk(nv().livraisonPrevue));
      // Livraison, avec sa ligne du journal
      allow update: if estGestion() && suiteOk()
        && de(['commandee']) && nv().statut in ['commandee', 'recue']
        && change(['recu', 'statut', 'recueLe', 'dernierMouvement'])
        && mouvementNeuf()
        && mouvementApres(nv().dernierMouvement).type == 'entree'
        && mouvementApres(nv().dernierMouvement).commande == cid
        && nv().recu.diff(resource.data.recu).affectedKeys().hasOnly([mouvementApres(nv().dernierMouvement).ligne]);
      // Clôture d'un bon livré en partie
      allow update: if estGestion() && suiteOk()
        && de(['commandee']) && nv().statut == 'recue'
        && resource.data.recu.size() > 0
        && change(['statut', 'recueLe', 'cloture']);
      // Annulation : le bureau avant la validation, l'admin ensuite, jamais après une livraison
      allow update: if estGestion() && suiteOk()
        && nv().statut == 'annulee'
        && (de(['brouillon', 'a-valider']) || (de(['validee', 'commandee']) && estAdmin()))
        && resource.data.recu.size() == 0
        && change(['statut', 'annuleeLe']);
      allow delete: if false;
    }

    match /{document=**} {
      allow read, write: if false;
    }
  }
}
`;
