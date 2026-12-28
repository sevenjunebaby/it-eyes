import type { Resources } from './en.js';
export const fr: Resources = {
  app: { adminTitle: 'IT EYES — Administration', trayTitle: 'IT EYES' },
  common: { language: 'Langue', save: 'Enregistrer', cancel: 'Annuler', back: 'Retour', search: 'Rechercher', loading: 'Chargement…', never: 'jamais', yes: 'Oui', no: 'Non', error: 'Erreur' },
  login: {
    title: 'Connexion administrateur', username: "Nom d'utilisateur", password: 'Mot de passe', totp: "Code de l'application d'authentification (ou code de secours)",
    submit: 'Se connecter', failed: 'Échec de la connexion. Vérifiez vos informations.', locked: 'Compte verrouillé. Réessayez après {{until}}.',
    notConfigured: "Cette application n'est pas encore configurée. Placez le fichier admin ici : {{path}}",
  },
  nav: { dashboard: 'Tableau de bord', pending: 'Nouveaux PC', audit: "Journal d'audit", settings: 'Paramètres', logout: 'Se déconnecter' },
  dashboard: {
    title: 'Tous les PC', filterAll: 'Tous', filterOnline: 'En ligne', filterOffline: 'Hors ligne', filterProblems: 'À surveiller',
    colUser: 'Utilisateur', colPc: 'Nom du PC', colIp: 'IP', colStatus: 'État', colCpu: 'CPU', colRam: 'RAM', colDisk: 'Disque libre',
    colOs: 'Windows', colBoot: 'Dernier démarrage', colProblems: 'Problèmes', online: 'En ligne', offline: 'Hors ligne', empty: 'Aucun PC pour le moment.',
    summary: 'Total : {{total}} · En ligne : {{online}} · Rouge : {{red}} · Orange : {{orange}}',
  },
  health: {
    offline: 'PC hors ligne', diskLow: 'Espace disque faible sur {{p}}', cpuHigh: 'CPU élevé', ramHigh: 'Mémoire très utilisée', openProblems: 'Problèmes ouverts',
  },
  device: {
    history: '7 derniers jours', cpu: 'CPU %', ram: 'RAM %', disk: 'Disque libre min. %', software: 'Logiciels installés',
    swName: 'Nom', swVersion: 'Version', swPublisher: 'Éditeur', swInstalled: 'Installé le', enrolled: 'Inscrit le', lastSeen: 'Vu pour la dernière fois',
    revoke: 'Révoquer ce PC', revokeConfirm: 'Révoquer {{name}} ? Il sera déconnecté et devra être réinscrit.', noData: 'Pas encore de données.',
  },
  pending: {
    title: "PC en attente d'approbation", explain: "N'approuvez que les PC que vous avez installés. Comparez l'empreinte avec celle affichée sur le PC.",
    approve: 'Approuver', reject: 'Refuser', fingerprint: 'Empreinte', requested: 'Demandé le', empty: 'Aucun PC en attente.',
  },
  audit: { title: "Journal d'audit", time: 'Heure', actor: 'Qui', action: 'Action', target: 'Cible', details: 'Détails' },
  tray: {
    statusConnected: 'Connecté au support informatique', statusDisconnected: 'Non connecté au support informatique', statusPending: "En attente d'approbation par l'informatique",
    openPrivacy: 'Ce que collecte IT EYES', quit: 'Fermer',
  },
  privacy: {
    title: 'IT EYES sur ce PC',
    intro: "Votre entreprise utilise IT EYES pour que l'équipe informatique trouve et règle rapidement les problèmes de PC.",
    collectTitle: 'Ce qui est collecté',
    collect1: 'État du PC : processeur, mémoire, espace disque, version de Windows, heure de démarrage, adresse réseau.',
    collect2: 'La liste des programmes installés.',
    collect3: 'Les avertissements de Windows (par exemple erreurs de disque ou de mise à jour).',
    collect4: "Les messages et captures d'écran que vous choisissez d'envoyer à l'informatique.",
    notTitle: "Ce qui n'est jamais collecté",
    not1: "Aucune frappe clavier, aucune webcam, aucun micro, aucun enregistrement d'écran.",
    screenTitle: 'Qui peut voir votre écran',
    screen1: "Uniquement l'administrateur informatique ({{admin}}).",
    screen2: 'Un bandeau avec son nom est toujours affiché pendant qu’il voit votre écran.',
    screen3: "Pour prendre le contrôle de votre PC, il doit d'abord vous le demander. Si personne n'est devant le PC, un avis est affiché et la raison est enregistrée.",
    logTitle: 'Tout est enregistré',
    log1: "Chaque affichage d'écran, prise de contrôle, commande et transfert de fichier est inscrit dans un journal d'audit.",
    accept: "J'ai compris",
  },
};
