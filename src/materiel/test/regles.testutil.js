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

    // ══ MATÉRIEL : bons de commande internes, achats, sorties, stock (29/12/2026, revu le 30/12/2026) ══
    // Technicien : signe ses bons, confirme et signe ce qu'il reçoit (le stock baisse à ce moment-là).
    //   Il ne lit ni les bons et les fiches de l'autre, ni les achats, ni le journal, et ne touche pas au
    //   stock autrement.
    // Bureau : prépare les sorties, met un article dans les achats, note entrées et retours. N'accepte pas
    //   un achat, ne refuse rien, ne fixe pas les seuils. Une correction de stock laisse une ligne au journal.
    // Admin : tout cela, plus la décision sur les achats, le refus d'un article et les seuils.
    // Rien ne se supprime. Un bon signé ne change plus : ni article, ni quantité, ni signature.
    // Le stock (materielArticles.enStock et abime) ne bouge qu'avec une ligne du journal
    // (materielMouvements) écrite dans la même transaction, un seul article à la fois : l'article, la
    // fiche ou l'achat portent l'identifiant de cette ligne (dernierMouvement), et la ligne vérifie les deux.
    // Ce bloc réutilise nv(), champsModifies(), dateOk() et les rôles définis plus haut.
    function estGestion() { return estAdmin() || estBureau(); }
    function monPrenom() {
      return get(/databases/$(database)/documents/users/$(request.auth.uid)).data.get('prenom', '').trim().lower();
    }
    // Le technicien connecté est celui de la fiche (« Dimitri » = prénom de son compte)
    function estCeTechnicien(nom) { return estTech() && monPrenom().split(' ')[0] == nom.lower(); }
    // Son nom écrit comme sur les fiches : comparaison simple, que Firestore sait vérifier pour une liste
    function monNom() {
      let p = monPrenom().split(' ')[0];
      return p == 'dimitri' ? 'Dimitri' : p == 'georges' ? 'Georges' : '';
    }
    // Nom affiché à côté d'une action : celui du compte connecté, jamais celui d'un autre
    function nomDuCompte(n) {
      return n is string && n.size() <= 80
        && (monPrenom() == '' ? n in ['Direction', 'Bureau'] : n.lower().split(' ')[0] == monPrenom().split(' ')[0]);
    }
    function texteEntre(t, mini, maxi) { return t is string && t.size() >= mini && t.size() <= maxi; }
    // Écart de calcul toléré sur les quantités à virgule
    function egal(a, b) { return a - b < 0.0005 && b - a < 0.0005; }
    function majOk() { return nv().majPar == request.auth.uid && nv().majLe == request.time; }
    // Fiches et achats : numéro de version, pour ne jamais écraser le travail d'un autre écran
    function suiteOk() { return majOk() && nv().version == resource.data.version + 1; }
    function creationOk() {
      return nv().creePar == request.auth.uid && nv().creeLe == request.time && nomDuCompte(nv().creeNom);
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
      function achatAvant() { return get(/databases/$(database)/documents/materielAchats/$(nv().achat)).data; }
      function achatApres() { return getAfter(/databases/$(database)/documents/materielAchats/$(nv().achat)).data; }
      // Champs communs, plus ceux du type de mouvement et aucun autre
      function champs(enPlus) {
        return nv().keys().hasOnly(['type', 'article', 'nom', 'unite', 'delta', 'deltaAbime', 'par', 'parNom', 'creeLe'].concat(enPlus));
      }
      function ligneOk(l) {
        return nv().rang is int && l[nv().rang].id == nv().ligne && l[nv().rang].article == nv().article
          && l[nv().rang].unite == nv().unite;
      }
      // L'article est mis à jour en même temps, par cette ligne et aucune autre ; nom et unité sont les siens
      function articleOk() {
        let a = getAfter(/databases/$(database)/documents/materielArticles/$(nv().article)).data;
        return a.dernierMouvement == mid && a.nom == nv().nom && a.unite == nv().unite;
      }

      // Sortie confirmée : une seule fois par ligne, au plus la quantité préparée
      function sortieOk() {
        let avant = sortieAvant();
        let apres = sortieApres();
        return (estGestion() || estCeTechnicien(avant.technicien))
          && champs(['sortie', 'ligne', 'rang', 'technicien'])
          && avant.statut == 'preparee'
          && nv().technicien == avant.technicien
          && ligneOk(avant.lignes)
          && !(nv().ligne in avant.remis)
          && apres.dernierMouvement == mid
          && nv().delta < 0 && nv().deltaAbime == 0
          && -nv().delta <= avant.lignes[nv().rang].quantite
          && egal(apres.remis[nv().ligne], -nv().delta);
      }
      // Retour : rendu, abîmé et perdu ne dépassent jamais ce qui est sorti. Un retour vide ne vaut que
      // pour un consommable (tout est consommé).
      function retourOk() {
        let avant = sortieAvant();
        let apres = sortieApres();
        let r0 = avant.retours.get(nv().ligne, {'rendu': 0, 'abime': 0, 'perdu': 0, 'n': 0});
        let r1 = apres.retours[nv().ligne];
        return estGestion()
          && champs(['sortie', 'ligne', 'rang', 'technicien', 'perdu'])
          && avant.statut == 'remise'
          && nv().technicien == avant.technicien
          && ligneOk(avant.lignes)
          && apres.dernierMouvement == mid
          && nv().delta >= 0 && nv().deltaAbime >= 0 && nv().perdu is number && nv().perdu >= 0
          && (nv().delta + nv().deltaAbime + nv().perdu > 0 || avant.lignes[nv().rang].categorie == 'Consommable')
          && r1.n == r0.n + 1
          && egal(r1.rendu, r0.rendu + nv().delta)
          && egal(r1.abime, r0.abime + nv().deltaAbime)
          && egal(r1.perdu, r0.perdu + nv().perdu)
          && r1.rendu + r1.abime + r1.perdu <= avant.remis[nv().ligne] + 0.0005;
      }
      // Achat accepté puis arrivé : la quantité est celle qui est vraiment là, même au-dessus de la demande
      function entreeOk() {
        let avant = achatAvant();
        let apres = achatApres();
        return estGestion()
          && champs(['achat'])
          && avant.statut == 'accepte'
          && avant.article == nv().article && avant.unite == nv().unite
          && apres.dernierMouvement == mid
          && nv().delta > 0 && nv().deltaAbime == 0
          && egal(apres.recu, avant.recu + nv().delta);
      }
      function correctionOk() {
        return estGestion()
          && champs(['motif'])
          && texteEntre(nv().motif, 3, 200)
          && (nv().delta != 0 || nv().deltaAbime != 0);
      }
      allow read: if estGestion();
      allow create: if estEquipe()
        && nv().delta is number && nv().deltaAbime is number
        && nv().delta >= -10000 && nv().delta <= 10000 && nv().deltaAbime >= -10000 && nv().deltaAbime <= 10000
        && nv().par == request.auth.uid && nomDuCompte(nv().parNom)
        && nv().creeLe == request.time
        && articleOk()
        && ((nv().type == 'sortie' && sortieOk())
            || (nv().type == 'retour' && retourOk())
            || (nv().type == 'entree' && entreeOk())
            || (nv().type == 'correction' && correctionOk()));
      allow update, delete: if false;
    }

    // Bons de commande internes. Le bon, son numéro, sa signature et ses articles sont écrits dans la même
    // transaction ; les droits sont vérifiés sur le bon, et les autres documents vérifient qu'ils en font partie.
    function bonApres(bid) { return getAfter(/databases/$(database)/documents/materielBons/$(bid)).data; }
    // Bon signé à l'instant par la personne connectée
    function bonNeuf(bid) { return bonApres(bid).par == request.auth.uid && bonApres(bid).creeLe == request.time; }

    match /materielBons/{bid} {
      function numeroSuivant(annee, bid) {
        return getAfter(/databases/$(database)/documents/materielCompteurs/$(annee)).data.dernier == bid;
      }
      // Taille d'une ligne. Son contenu exact est vérifié avec l'article écrit en même temps.
      function ligneOk(l, i) {
        return l.size() <= i || (l[i].size() == 5
          && (l[i].demande + l[i].article + l[i].nom + l[i].unite).size() <= 200
          && l[i].quantite > 0 && l[i].quantite <= 10000);
      }
      function lignesOk(l) {
        return ligneOk(l, 0) && ligneOk(l, 1) && ligneOk(l, 2) && ligneOk(l, 3)
          && ligneOk(l, 4) && ligneOk(l, 5) && ligneOk(l, 6) && ligneOk(l, 7);
      }
      allow get: if estEquipe() && (resource == null || estGestion() || resource.data.par == request.auth.uid);
      allow list: if estGestion() || (estTech() && resource.data.par == request.auth.uid);
      allow create: if bid.matches('^BC-20[0-9]{2}-([0-9]{3}|[1-9][0-9]{3})$')
        && nv().keys().hasOnly(['technicien', 'jour', 'chantier', 'remarque', 'lignes', 'nom', 'mail', 'par', 'creeLe'])
        && estCeTechnicien(nv().technicien) && nv().technicien in ['Dimitri', 'Georges']
        && nomDuCompte(nv().nom)
        && dateOk(nv().jour)
        && texteEntre(nv().chantier, 0, 200) && texteEntre(nv().remarque, 0, 200)
        && nv().lignes is list && nv().lignes.size() >= 1 && nv().lignes.size() <= 8 && lignesOk(nv().lignes)
        && getAfter(/databases/$(database)/documents/materielDemandes/$(nv().lignes[0].demande)).data.bon == bid
        && nv().mail == false
        && nv().par == request.auth.uid && nv().creeLe == request.time
        // Numéro suivant de l'année, et signature jointe
        && numeroSuivant(bid.split('-')[1], bid)
        && existsAfter(/databases/$(database)/documents/materielSignatures/$(bid));
      // Une seule chose s'ajoute ensuite : le mail au bureau est parti
      allow update: if (estGestion() || (estTech() && resource.data.par == request.auth.uid))
        && champsModifies().hasOnly(['mail', 'mailLe'])
        && resource.data.mail == false && nv().mail == true && nv().mailLe == request.time;
      allow delete: if false;
    }

    // Dernier numéro de bon, un document par année. Il avance d'un seul, avec le bon qui porte ce numéro.
    match /materielCompteurs/{annee} {
      function numero(n) { return 'BC-' + annee + '-' + (n < 10 ? '00' : n < 100 ? '0' : '') + string(n); }
      allow get: if estEquipe();
      allow create: if annee.matches('^20[0-9]{2}$')
        && nv().keys().hasOnly(['n', 'dernier']) && nv().n == 1 && nv().dernier == numero(1) && bonNeuf(nv().dernier);
      allow update: if champsModifies().hasOnly(['n', 'dernier'])
        && nv().n == resource.data.n + 1 && nv().dernier == numero(nv().n) && bonNeuf(nv().dernier);
      allow delete: if false;
    }

    // Signatures : celle d'un bon (même identifiant que le bon) ou d'une remise (celui de la fiche de sortie).
    // Écrite une fois, par celui qui signe, lue par lui et par le bureau.
    match /materielSignatures/{gid} {
      function sortieApres() { return getAfter(/databases/$(database)/documents/materielSorties/$(gid)).data; }
      allow get: if estEquipe() && (resource == null || estGestion() || resource.data.par == request.auth.uid);
      allow create: if nv().keys().hasOnly(['objet', 'image', 'par', 'creeLe'])
        && nv().par == request.auth.uid && nv().creeLe == request.time
        && texteEntre(nv().image, 100, 40000) && nv().image.matches('^data:image/(jpeg|png);base64,[A-Za-z0-9+/=]+$')
        && (nv().objet == 'bon' ? bonNeuf(gid)
            : nv().objet == 'sortie' && sortieApres().confirmePar == request.auth.uid && sortieApres().confirmeLe == request.time);
      allow update, delete: if false;
    }

    // Où en est chaque article d'un bon : un document par article
    match /materielDemandes/{did} {
      function fiche(sid) { return getAfter(/databases/$(database)/documents/materielSorties/$(sid)).data; }
      // Remise : ce que dit la ligne de la fiche où cet article était préparé, ni plus ni moins
      function remiseOk() {
        let s = fiche(nv().sortie);
        let l = s.lignes[nv().rangSortie];
        return resource.data.statut == 'prete' && nv().sortie == resource.data.sortie
          && nv().remiseLe == request.time
          && l.demande == did && l.unite == nv().uniteRemise && s.remis[l.id] == nv().quantiteRemise;
      }
      function pasRemise() { return !champsModifies().hasAny(['remiseLe', 'quantiteRemise', 'uniteRemise', 'rangSortie']); }
      function preparee() {
        let s = fiche(nv().sortie);
        return s.statut == 'preparee' && s.technicien == resource.data.technicien;
      }
      // Pas reçu : seulement si sa confirmation est commencée ou finie. Au-delà de 5 articles, elle s'écrit en
      // plusieurs fois et la fiche ne le montre pas encore quand rien n'a été reçu.
      function confirmee() {
        let s = fiche(resource.data.sortie);
        return s.statut != 'preparee' || s.remis.size() > 0 || s.lignes.size() > 5;
      }
      function refus() {
        return nv().statut == 'refusee' && texteEntre(nv().motif, 3, 200) && texteEntre(nv().refuseeNom, 0, 80);
      }
      // Copie exacte d'une ligne du bon signé
      function ligneDuBon(bon) {
        return bon.par == request.auth.uid && bon.creeLe == request.time
          && nv().technicien == bon.technicien && nv().jour == bon.jour
          && nv().chantier == bon.chantier && nv().remarque == bon.remarque
          && nv().rang is int
          && bon.lignes[nv().rang] == {'demande': did, 'article': nv().article, 'nom': nv().nom, 'unite': nv().unite, 'quantite': nv().quantite};
      }
      allow get: if estEquipe() && (resource == null || estGestion() || resource.data.par == request.auth.uid);
      allow list: if estGestion() || (estTech() && resource.data.par == request.auth.uid);
      allow create: if nv().keys().hasOnly(['technicien', 'article', 'nom', 'unite', 'quantite', 'jour', 'chantier', 'remarque', 'bon', 'rang', 'statut', 'achat', 'sortie', 'motif', 'par', 'creeLe', 'majLe', 'majPar'])
        && texteEntre(nv().article, 0, 80) && texteEntre(nv().nom, 1, 80)
        && nv().unite in ['unité', 'paire', 'litre', 'kg', 'tube', 'rouleau', 'boîte']
        && nv().quantite is number && nv().quantite > 0 && nv().quantite <= 10000
        && nv().statut == 'envoyee' && nv().achat == '' && nv().sortie == '' && nv().motif == ''
        && nv().par == request.auth.uid && nv().creeLe == request.time && majOk()
        && ligneDuBon(bonApres(nv().bon));
      // Le technicien : annule tant que rien n'est commencé
      allow update: if estCeTechnicien(resource.data.technicien) && majOk()
        && resource.data.statut == 'envoyee' && resource.data.get('achat', '') == '' && nv().statut == 'annulee'
        && champsModifies().hasOnly(['statut', 'majLe', 'majPar']);
      // Le technicien, quand il confirme sa fiche : reçu, ou de nouveau à traiter s'il manquait
      allow update: if estCeTechnicien(resource.data.technicien) && majOk()
        && resource.data.statut == 'prete'
        && champsModifies().hasOnly(['statut', 'sortie', 'remiseLe', 'quantiteRemise', 'uniteRemise', 'rangSortie', 'majLe', 'majPar'])
        && (nv().statut == 'remise' ? remiseOk() : nv().statut == 'envoyee' && nv().sortie == '' && pasRemise() && confirmee());
      // Le bureau et l'admin : dans les achats, dans une fiche, remis, ou de nouveau à traiter
      allow update: if estGestion() && majOk()
        && champsModifies().hasOnly(['statut', 'achat', 'article', 'sortie', 'remiseLe', 'quantiteRemise', 'uniteRemise', 'rangSortie', 'majLe', 'majPar'])
        && texteEntre(nv().get('achat', ''), 0, 80) && texteEntre(nv().sortie, 0, 80) && texteEntre(nv().article, 0, 80)
        && (nv().statut == 'remise' ? remiseOk() : pasRemise())
        && (nv().statut == 'achat' ? resource.data.statut == 'envoyee' && nv().sortie == ''
              && getAfter(/databases/$(database)/documents/materielAchats/$(nv().achat)).data.demande == did
            : nv().statut == 'prete' ? resource.data.statut == 'envoyee' && preparee()
            : nv().statut == 'envoyee' ? resource.data.statut in ['achat', 'prete'] && nv().sortie == ''
            : nv().statut == 'remise');
      // Refus : l'admin seul, avec un motif lu par le technicien
      allow update: if estAdmin() && majOk()
        && resource.data.statut in ['envoyee', 'achat'] && refus()
        && champsModifies().hasOnly(['statut', 'motif', 'refuseeNom', 'majLe', 'majPar']);
      allow delete: if false;
    }

    // Achats : ce qui manque en stock. Décidé par l'admin, acheté en dehors de l'application (ni
    // fournisseur ni prix ici), puis entré en stock.
    match /materielAchats/{hid} {
      function change(champs) { return champsModifies().hasOnly(champs.concat(['version', 'majLe', 'majPar'])); }
      function de(statuts) { return resource.data.statut in statuts; }
      function decisionOk() {
        return estAdmin() && nv().decideLe == request.time && nv().decidePar == request.auth.uid && nomDuCompte(nv().decideNom);
      }
      // Ce qui est arrivé, avec sa ligne du journal
      function entree() {
        return nv().statut in ['accepte', 'recu']
          && change(['recu', 'statut', 'recuLe', 'dernierMouvement'])
          && nv().get('recuLe', request.time) == request.time
          && mouvementNeuf()
          && mouvementApres(nv().dernierMouvement).type == 'entree'
          && mouvementApres(nv().dernierMouvement).achat == hid;
      }
      // Arrivé en partie : le reste n'arrivera pas
      function cloture() {
        return nv().statut == 'recu' && resource.data.recu > 0
          && change(['statut', 'recuLe']) && nv().recuLe == request.time;
      }
      allow read: if estGestion();
      allow create: if estGestion()
        && nv().keys().hasOnly(['article', 'nom', 'unite', 'quantite', 'recu', 'demande', 'bon', 'technicien', 'jour', 'statut', 'motif', 'decideLe', 'decidePar', 'decideNom', 'version', 'creeLe', 'creePar', 'creeNom', 'majLe', 'majPar'])
        && texteEntre(nv().article, 1, 80) && texteEntre(nv().nom, 1, 80)
        && nv().unite in ['unité', 'paire', 'litre', 'kg', 'tube', 'rouleau', 'boîte']
        && nv().quantite is number && nv().quantite > 0 && nv().quantite <= 10000 && nv().recu == 0
        && texteEntre(nv().demande, 0, 80) && texteEntre(nv().bon, 0, 20) && texteEntre(nv().technicien, 0, 80)
        && (nv().jour == '' || dateOk(nv().jour)) && nv().motif == ''
        && (nv().statut == 'accepte' ? decisionOk() : nv().statut == 'a-decider' && !nv().keys().hasAny(['decideLe', 'decidePar', 'decideNom']))
        && nv().version == 1 && creationOk() && majOk();
      allow update: if estGestion() && suiteOk()
        && (nv().statut == 'refuse' ? decisionOk() && de(['a-decider', 'accepte']) && resource.data.recu == 0
              && change(['statut', 'motif', 'decideLe', 'decidePar', 'decideNom']) && texteEntre(nv().motif, 3, 200)
            : de(['a-decider']) ? (nv().statut == 'accepte' ? decisionOk() && change(['statut', 'decideLe', 'decidePar', 'decideNom'])
                : nv().statut == 'annule' && change(['statut']))
            : de(['accepte']) && (champsModifies().hasAny(['recu']) ? entree()
                // Finalement inutile (retrouvé en stock, erreur) : l'admin, tant que rien n'est arrivé
                : nv().statut == 'annule' ? estAdmin() && resource.data.recu == 0 && change(['statut'])
                : cloture()));
      allow delete: if false;
    }

    // Fiches de sortie, une par technicien et par jour (ou plusieurs)
    match /materielSorties/{sid} {
      function lignesOk() { return nv().lignes is list && nv().lignes.size() >= 1 && nv().lignes.size() <= 30; }
      function change(champs) { return champsModifies().hasOnly(champs.concat(['version', 'majLe', 'majPar'])); }
      // La ligne du journal qui explique ce changement
      function mouvementOk(type) {
        return mouvementNeuf()
          && mouvementApres(nv().dernierMouvement).type == type
          && mouvementApres(nv().dernierMouvement).sortie == sid;
      }
      // Changée ou annulée tant que rien n'est remis
      function preparation() {
        return estGestion()
          && resource.data.remis.size() == 0
          && change(['jour', 'lignes', 'statut'])
          && dateOk(nv().jour) && lignesOk();
      }
      // Une ligne reçue, avec sa ligne du journal
      function ligneRecue() {
        return change(['remis', 'dernierMouvement'])
          && mouvementOk('sortie')
          && nv().remis.diff(resource.data.remis).affectedKeys().hasOnly([mouvementApres(nv().dernierMouvement).ligne]);
      }
      // Confirmation, signée par le technicien. Si le bureau confirme à sa place, il ne peut pas joindre de
      // signature. S'il n'a rien reçu du tout, la fiche se ferme : il n'y a rien à signer ni à rendre.
      function confirmation() {
        return nv().statut == (resource.data.remis.size() > 0 ? 'remise' : 'rendue')
          && existsAfter(/databases/$(database)/documents/materielSignatures/$(sid)) == (resource.data.remis.size() > 0 && !estGestion())
          && change(['statut', 'confirmeLe', 'confirmePar', 'confirmeNom', 'manque'])
          && nv().confirmeLe == request.time && nv().confirmePar == request.auth.uid
          && nomDuCompte(nv().confirmeNom) && texteEntre(nv().manque, 0, 200);
      }
      // Un retour, avec sa ligne du journal
      function retourNote() {
        return estGestion()
          && nv().statut in ['remise', 'rendue']
          && change(['retours', 'statut', 'dernierMouvement'])
          && mouvementOk('retour')
          && nv().retours.diff(resource.data.retours).affectedKeys().hasOnly([mouvementApres(nv().dernierMouvement).ligne]);
      }
      allow get: if estEquipe() && (resource == null || estGestion() || resource.data.technicien == monNom());
      allow list: if estGestion() || (estTech() && resource.data.technicien == monNom());
      allow create: if estGestion()
        && nv().keys().hasOnly(['technicien', 'jour', 'lignes', 'statut', 'remis', 'retours', 'version', 'creeLe', 'creePar', 'creeNom', 'majLe', 'majPar'])
        && nv().technicien in ['Dimitri', 'Georges']
        && dateOk(nv().jour) && lignesOk()
        && nv().statut == 'preparee'
        && nv().remis.size() == 0 && nv().retours.size() == 0
        && nv().version == 1 && creationOk() && majOk();
      allow update: if (estGestion() || estCeTechnicien(resource.data.technicien)) && suiteOk()
        && (resource.data.statut == 'preparee'
              ? (nv().statut == 'annulee' ? preparation()
                 : nv().statut == 'preparee' ? (champsModifies().hasAny(['remis']) ? ligneRecue() : preparation())
                 : confirmation())
              : resource.data.statut == 'remise' && retourNote());
      allow delete: if false;
    }

    match /{document=**} {
      allow read, write: if false;
    }

  }
}
`;
