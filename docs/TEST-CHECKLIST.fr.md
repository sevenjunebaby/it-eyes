# IT EYES : liste de tests (3 vrais PC)

Il vous faut :
- **S**, le PC serveur.
- **A**, votre PC administrateur.
- **E1** et **E2**, deux PC d'employés. Chacun est utilisé par un utilisateur Windows normal (sans droits administrateur).

Cochez chaque case. Si une étape échoue, notez l'heure et regardez dans `C:\ProgramData\IT EYES\logs`.

## A. Installation

- [ ] Sur **S**, `IT-EYES-Server-Setup` s'installe. La fiche de configuration s'ouvre, et vous scannez le QR code.
- [ ] Sur **S**, `services.msc` affiche **IT EYES Server** *En cours d'exécution*, en démarrage *Automatique (début différé)*.
- [ ] Sur **A**, IT EYES Admin importe `admin-bundle.json`, et vous vous connectez avec le mot de passe et le code.
- [ ] Saisissez 5 fois un mauvais code. Le compte se verrouille 15 minutes. Une fois le verrouillage terminé, un code de secours permet encore d'entrer.
- [ ] Sur **E1**, une installation silencieuse fonctionne :
      `IT-EYES-Employee-Setup.exe /VERYSILENT /ENROLL="…\enroll.json"`. Elle renvoie le code 0.
- [ ] Sur **E2**, une installation normale fonctionne (enroll.json à côté de l'installateur).
- [ ] **E1** et **E2** apparaissent dans **Nouveaux PC**. Approuvez-les. Ils passent au vert sur le tableau de bord en moins de 2 minutes.
- [ ] Un PC non approuvé (ou révoqué) n'affiche jamais de données.
- [ ] Sur **E1**, l'employé se connecte : l'écran de confidentialité explique ce qui est collecté. Cliquez sur OK.
- [ ] Sur **E1**, l'employé ne peut pas voir les données des autres utilisateurs ou des autres PC. L'application n'affiche que ses propres conversations.

## B. Tableau de bord

- [ ] Le tableau de bord affiche, pour chaque PC :
  - [ ] l'utilisateur
  - [ ] le nom du PC
  - [ ] l'IP
  - [ ] en ligne / hors ligne
  - [ ] CPU, RAM et disque
  - [ ] la version de Windows
  - [ ] le dernier démarrage
  - [ ] les problèmes ouverts
- [ ] La recherche et les filtres fonctionnent.
- [ ] La page d'un PC montre l'historique sur 7 jours et les logiciels installés.
- [ ] Passez l'application admin en English, puis en العربية. L'arabe s'affiche de droite à gauche.

## C. Scénario « terminé » (disque plein → ticket → chat → accord → correction → fermé)

1. [ ] Sur **E1**, remplissez le disque C: jusqu'à moins de 10 % (ou moins de 10 Go) libres. Par exemple, en administrateur :
   `fsutil file createnew C:\fill.bin 50000000000` (adaptez la taille).
2. [ ] En 2 minutes environ, un ticket **Espace disque faible** s'ouvre pour E1, à l'état **Nouveau**.
3. [ ] L'employé sur **E1** reçoit **une seule** notification Windows. Gardez le disque plein 30 minutes : aucune autre notification n'arrive.
4. [ ] Un clic sur la notification ouvre le chat. Le **premier message** est le problème, en langage simple, dans la langue de l'employé.
5. [ ] L'employé répond et joint une capture d'écran (il voit un aperçu avant l'envoi).
6. [ ] Sur **A**, le ticket montre la réponse et la capture. Répondez. L'état devient **En cours**.
7. [ ] Dans le ticket, cliquez sur **Contrôle total**.
   - [ ] **E1** affiche une demande d'accord avec votre nom.
   - [ ] Après l'accord de l'employé, une bannière avec votre nom reste visible pendant toute la session.
8. [ ] Supprimez `C:\fill.bin`, puis fermez la fenêtre distante. La bannière disparaît.
9. [ ] En 2 minutes environ, le ticket passe tout seul à **Résolu**. L'employé voit « Le problème est résolu ✓ ».
10. [ ] Le **Journal d'audit** montre, dans l'ordre :
    - [ ] ticket ouvert
    - [ ] messages du chat
    - [ ] demande à distance
    - [ ] session démarrée
    - [ ] session terminée
    - [ ] ticket résolu

## D. Assistance à distance

- [ ] **Voir l'écran** : E1 voit un avis et la bannière. Vous ne pouvez pas utiliser la souris ni le clavier.
- [ ] **Terminal** et **Fichiers** demandent tous les deux l'accord de l'employé. Chaque session terminal et fichiers (début, fin, durée) est dans le journal d'audit IT EYES. MeshCentral garde le détail fichier par fichier dans son propre journal.
- [ ] **Personne devant le PC** :
  - [ ] Impossible de démarrer sans un motif d'au moins 10 caractères.
  - [ ] La bannière affiche le motif.
  - [ ] Le journal d'audit l'enregistre.
- [ ] L'employé refuse → aucune session ne démarre.
- [ ] **Redémarrer le PC** demande une confirmation, puis redémarre E2, et le redémarrage est enregistré.

## E. Autres problèmes (au moins 3)

- [ ] Arrêtez le service **Spouleur d'impression** sur E2 → un ticket « service arrêté ». Relancez-le → résolu.
- [ ] Désactivez le pare-feu Windows (ou la protection en temps réel de Defender) sur E2 → ticket. Réactivez-le → résolu.
- [ ] Débranchez le réseau de E2 plus de 5 minutes → E2 apparaît hors ligne (ticket après 96 h par défaut).
- [ ] Gardez le CPU à 100 % plus de 10 minutes → un ticket CPU.

## F. Chat et annonces

- [ ] Sur E2, l'employé clique sur **J'ai besoin d'aide** et écrit un message → un nouveau ticket apparaît sur A.
- [ ] Envoyez une annonce à tous → E1 et E2 la reçoivent.

## G. Assistant IA (optionnel, Ollama sur S)

- [ ] Ollama arrêté : le panneau IA dit qu'Ollama n'est pas lancé, et tout le reste fonctionne.
- [ ] Ollama lancé : **Demander à l'IA** donne les causes, les vérifications, un correctif PowerShell, un niveau de risque et un brouillon de réponse.
- [ ] Rien n'est envoyé ni exécuté avant votre clic. **Exécuter sur le PC** demande une confirmation, deux fois pour un script risqué.
- [ ] Un message contenant `password=Test1234` n'arrive pas au modèle. Vérifiez avec
      `GET /api/admin/tickets/<id>/ai/input`, ou cherchez `[REDACTED]`.

## H. Sauvegarde, mise à jour, désinstallation

- [ ] **Paramètres › Sauvegarde › Sauvegarder maintenant** crée un dossier dans le dossier de sauvegarde.
- [ ] Installez une version plus récente du serveur par-dessus l'ancienne. Les données sont toujours là, et les PC se mettent à jour seuls en moins de 6 heures (vérifiez la version sur le tableau de bord).
- [ ] Désinstallez l'application Employé sur E2. Les services *IT EYES Collector* et *Mesh Agent* ont disparu.

## I. Confidentialité

- [ ] Aucun programme sur E1 n'utilise la webcam ou le micro. Les voyants de la caméra et du micro restent éteints.
- [ ] Les programmes IT EYES n'apparaissent pas dans Paramètres Windows › Confidentialité › Caméra ou Microphone.
- [ ] Depuis un PC hors du réseau local (ou un téléphone en 4G), les ports 8443 et 4430 du serveur ne répondent pas.

## J. Ce que seul un vrai PC peut montrer (la CI ne peut pas le tester)

- Les notifications Windows de l'application, et le clic qui ouvre le chat.
- La capture d'écran.
- La fenêtre de bannière sur un vrai bureau.
- La demande d'accord et la barre de confidentialité de MeshCentral.
- Le vrai bureau à distance, le terminal et les fichiers.
- Le redémarrage de l'application de la barre des tâches après une mise à jour silencieuse.
- La température et le SMART sur du vrai matériel.
