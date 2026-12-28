# IT EYES : guide d'installation

IT EYES comprend trois installateurs. Aucun ne demande Node.js, une connexion internet ou la ligne de commande.

| Installateur | Sur quel PC | Ce qu'il installe |
|---|---|---|
| `IT-EYES-Server-Setup-<version>.exe` | Un PC Windows toujours allumé (le serveur) | Le serveur IT EYES et MeshCentral (assistance à distance), comme service Windows **IT EYES Server** |
| `IT-EYES-Admin-Setup-<version>.exe` | Votre PC | L'application **IT EYES Admin** |
| `IT-EYES-Employee-Setup-<version>.exe` | Chaque PC d'employé | Le service **IT EYES Collector** et l'application de la barre des tâches **IT EYES** |

Téléchargez-les depuis la Release GitHub. `SHA256SUMS.txt` donne leurs empreintes. Pour en vérifier une, dans PowerShell :
`Get-FileHash .\IT-EYES-Server-Setup-1.0.0.exe`.

> Les installateurs ne sont pas signés. Windows SmartScreen peut donc afficher « Windows a protégé votre ordinateur ». Cliquez sur **Informations complémentaires**, puis **Exécuter quand même**. La signature demande un certificat payant, que ce projet n'utilise pas.

## Avant de commencer

- **PC serveur :** Windows 10 ou 11 (64 bits), toujours allumé, avec une **adresse IP fixe**. Faites une réservation DHCP dans le routeur.
- **Réseau :** mettez le réseau du serveur en **Privé** ou **Domaine**, pas Public (Paramètres › Réseau › Propriétés). La règle de pare-feu n'ouvre IT EYES que sur les réseaux Privé et Domaine, et seulement pour le sous-réseau local.
- **Ports utilisés :** TCP **8443** (IT EYES) et **4430** (assistance à distance). Rien n'est ouvert vers internet.
- **Téléphone :** une application d'authentification (Aegis, Microsoft Authenticator, Google Authenticator, 2FAS…).

## 1. Installer le serveur

1. Sur le PC serveur, lancez `IT-EYES-Server-Setup-<version>.exe` en tant qu'administrateur.
2. **Adresse du serveur :** vérifiez l'adresse IP proposée. C'est l'adresse de ce PC sur le réseau de l'entreprise.
3. **Compte administrateur :** saisissez votre nom d'utilisateur, votre nom (les employés le voient quand vous les aidez) et un mot de passe solide : au moins 14 caractères, avec 3 types parmi minuscule, majuscule, chiffre et symbole.
4. Cliquez sur **Installer**. À la fin, laissez **Ouvrir la fiche de configuration** coché.
5. Sur la fiche :
   - **Scannez le QR code** avec votre application d'authentification.
   - **Notez ou imprimez les codes de secours.** Chaque code remplace une fois le code à 6 chiffres si vous perdez votre téléphone.
6. L'installation crée un dossier **IT EYES setup** sur votre bureau. Il contient :
   - `admin-bundle.json` : votre certificat administrateur. **Secret.**
   - `enroll.json` : il permet aux PC de demander à rejoindre IT EYES. Il reste valable 30 jours et sert pour 40 PC.
   - `IT EYES first setup.html` : la fiche de configuration. **Secrète.**

Une fois copié ce dont vous avez besoin (étapes 2 et 3), **supprimez ce dossier**.

Relancer l'installateur plus tard (par exemple pour une nouvelle version) garde toutes les données, les clés et le compte administrateur.

## 2. Installer l'application Admin sur votre PC

1. Lancez `IT-EYES-Admin-Setup-<version>.exe`.
2. Copiez `admin-bundle.json` sur votre PC (clé USB), ouvrez **IT EYES Admin** et cliquez sur **Importer le fichier admin**. Supprimez ensuite la copie.
3. Connectez-vous avec votre mot de passe et le code à 6 chiffres de votre téléphone.

## 3. Installer l'application Employé sur chaque PC

**Un seul PC, à la main :** placez `enroll.json` à côté de `IT-EYES-Employee-Setup-<version>.exe` et lancez l'installateur. Il trouve le fichier tout seul.

**Beaucoup de PC, installation silencieuse :** placez les deux fichiers sur un partage lisible seulement par les administrateurs. Lancez ensuite cette commande sur chaque PC, en tant qu'administrateur (par exemple avec un script de démarrage GPO, PDQ Deploy, ou à la main) :

```
\\serveur\partage\IT-EYES-Employee-Setup-1.0.0.exe /VERYSILENT /SUPPRESSMSGBOXES /NORESTART /ENROLL="\\serveur\partage\enroll.json"
```

L'installateur renvoie le code 0 quand tout s'est bien passé. Sans fichier d'inscription, une installation silencieuse sur un nouveau PC s'arrête avec une erreur et ne change rien.

**Approuvez ensuite chaque PC.** Dans IT EYES Admin, chaque nouveau PC apparaît dans **Nouveaux PC**. Vérifiez son nom, et l'empreinte si vous le souhaitez, puis cliquez sur **Approuver**. Les PC inconnus sont toujours refusés.

À la première connexion d'un employé, l'application lui explique ce qui est collecté et qui peut voir son écran.

Environ une minute après l'approbation, l'agent d'assistance à distance (MeshCentral) s'installe tout seul depuis votre serveur, jamais depuis internet.

**Autres fichiers d'inscription** (plus de 40 PC, ou après 30 jours) : dans IT EYES Admin, allez dans **Paramètres › Ajouter des PC › Créer le fichier d'inscription**.

## 4. Optionnel : l'assistant IA (Ollama)

1. Installez Ollama sur le PC serveur depuis ollama.com. C'est la seule étape qui demande internet, et une seule fois.
2. Téléchargez un modèle, par exemple : `ollama pull qwen2.5:7b-instruct`. Prenez un modèle plus petit, comme `qwen2.5:3b-instruct`, si le serveur a moins de 16 Go de RAM.
3. Dans **Paramètres › Assistant IA**, saisissez le nom du modèle.

Tout le reste fonctionne sans Ollama. L'IA ne fait que proposer : elle n'envoie jamais de message et n'exécute jamais de commande d'elle-même.

## Sauvegardes

Le serveur fait une sauvegarde chaque nuit (02:00 par défaut) et garde les 14 dernières. Changez le dossier dans **Paramètres › Sauvegarde** : un autre disque ou un partage NAS est préférable. Utilisez **Sauvegarder maintenant** avant un gros changement.

**Restaurer sur le même PC serveur :**

1. Arrêtez le service : `services.msc` › **IT EYES Server** › Arrêter.
2. Copiez le dossier `server` de la sauvegarde sur `C:\ProgramData\IT EYES\server`.
3. Copiez `it-eyes.db` de la sauvegarde dans ce dossier.
4. Redémarrez le service.

Les clés d'une sauvegarde sont protégées par Windows pour **ce PC** (DPAPI). Pour passer à un nouveau PC serveur, gardez l'ancien jusqu'à ce que le nouveau soit prêt, puis demandez la procédure de migration dans les issues du projet.

## Mises à jour

1. Installez le nouveau `IT-EYES-Server-Setup-<version>.exe` par-dessus l'ancien. Vos données sont conservées.
2. Le nouveau serveur contient les nouveaux installateurs Employé et Admin.
3. **Les PC se mettent à jour seuls, en silence**, 5 au maximum à la fois, avec vérification SHA-256. Vous pouvez désactiver cela dans **Paramètres**.
4. IT EYES Admin affiche un bouton **Installer admin <version>** dans **Paramètres › Mises à jour**.

## Désinstaller

Passez par **Paramètres › Applications** de Windows.

- **Application Employé :** la désinstallation enlève le service Collector, l'application de la barre des tâches, l'identité du PC et l'agent MeshCentral.
- **Serveur :** la désinstallation garde `C:\ProgramData\IT EYES\server`. Supprimez ce dossier à la main pour tout effacer.

## Où sont les choses

| Quoi | Où |
|---|---|
| Données du serveur, clés, base de données | `C:\ProgramData\IT EYES\server` (lisible seulement par SYSTEM et les administrateurs) |
| Journaux | `C:\ProgramData\IT EYES\logs` |
| Sauvegardes | `C:\ProgramData\IT EYES\backups`, ou le dossier choisi |
| Identité du PC | `C:\ProgramData\IT EYES\collector` |

## Règles de confidentialité intégrées

- Pas d'enregistrement des frappes, pas de webcam, pas de micro, pas d'enregistrement d'écran.
- Quand vous voyez ou contrôlez un écran, l'employé voit une bannière avec votre nom.
- Le contrôle total, le terminal et les fichiers demandent d'abord l'accord de l'employé. Le mode « personne devant le PC » exige un motif écrit, affiche quand même un avis et est enregistré.
- Chaque visualisation, session de contrôle, session terminal ou fichiers (début, fin, durée) et chaque commande sont inscrits dans le journal d'audit.
- Les anciennes mesures et les anciens journaux sont supprimés automatiquement. Vous réglez leur durée de conservation dans **Paramètres**.
