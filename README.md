# GeoPixelsBotClean-FR

Version française de GhostPixel Bot Clean pour GeoPixels. La version **1.1.20** construit et surveille les images fantômes, suit leur progression et aide à gérer les couleurs et l’énergie. Le script Tampermonkey fonctionne sans serveur supplémentaire. Voir l’[historique des versions](CHANGELOG.md).

## Installation

Installez Tampermonkey, puis ouvrez [le script du dépôt français](https://raw.githubusercontent.com/Daneisra/GeoPixelsBotClean-FR/main/ghostpixel-bot-clean.user.js). Pour tester une version locale, collez le contenu de [`ghostpixel-bot-clean.user.js`](ghostpixel-bot-clean.user.js) dans l’éditeur Tampermonkey et enregistrez-le. Si vous utilisez déjà une autre version de GhostPixel Bot Clean, gardez un seul script actif sur GeoPixels.

## Utilisation

1. Connectez-vous à GeoPixels, puis chargez et positionnez votre image fantôme.
2. Ouvrez le panneau flottant **GhostPixel** et cliquez sur **Synchroniser** pour afficher la progression, l’énergie et le temps estimé.
3. Choisissez les couleurs dans **Palette et filtres**, les zones à traiter sur la carte et l’ordre de traitement dans **Stratégie de dessin**.
4. En mode **Construction**, cliquez sur **Démarrer** pour peindre. Le panneau indique si le prochain groupe attend une recharge et affiche une notification à la fin des envois.

Les boutons **Conseil couleurs manquantes** et **Conseil capacité énergétique** affichent une proposition d’achat dans le panneau. Effectuez les achats manuellement dans le profil GeoPixels.

### Palette et filtres

Alternez entre **Couleurs du modèle** et **Couleurs du compte**. Chaque ligne affiche un aperçu, le code HEX, la disponibilité et le nombre de pixels du modèle. Après le calcul de la sélection, elle indique aussi le nombre de pixels retenus. La palette s’affiche par pages de vingt couleurs. La recherche par code HEX exact et le bouton **Actualiser** restent disponibles.

La lecture accepte les identifiants numériques, leur équivalent en texte et les codes HEX, dans un tableau ou une liste séparée par des virgules. La réponse du compte a priorité. Si elle omet la liste, le script peut utiliser le profil de la page ou la palette native `Colors` lorsqu’ils sont rattachés au compte actif. La transparence figure séparément des couleurs détenues.

Le panneau distingue **chargement**, **synchronisée**, **indisponible** et **erreur de lecture**. Le diagnostic indique la source retenue, le format détecté, l’état de `Colors` et, s’il est disponible, le code HTTP. Il ne contient ni identifiant de compte ni donnée de session. En cas de problème, cliquez sur **Actualiser** et relevez le diagnostic du panneau. La même fiche est accessible dans la console par `ghostBot.paletteDebug()`.

- **Priorité** fait passer une couleur avant les couleurs sans priorité. **Exclure** la retire de la sélection. Pour peindre ou surveiller uniquement les couleurs prioritaires, activez **Limiter la sélection aux couleurs prioritaires** dans **Règles de sélection**. Une liste prioritaire enregistrée en v1.1.14 ou avant conserve son ancien filtrage lors de la mise à jour. Vous pouvez désactiver ce filtre en gardant vos priorités.
- **Inclure les couleurs de base gratuites** applique la palette de démarrage publiée par GeoPixels. La liste des couleurs détenues vient du compte et est relue après les achats. Les couleurs non détenues sont indiquées comme manquantes uniquement lorsque le compte a pu être vérifié.
- **Inclure les pixels transparents** traite la transparence séparément de la palette de base. En Construction, l’option peut effacer des pixels déjà peints.

Les compteurs se recalculent à partir du modèle et des observations en cache lorsque les filtres changent. Pendant la peinture ou la surveillance, ils se recalculent au prochain passage. Si GeoPixels change le format de sa palette de base, les couleurs détenues restent visibles et leur type est indiqué comme inconnu. Le filtre d’exclusion des couleurs de base demande une palette de base vérifiée.

### Stratégie de dessin

Dans la section repliable **Stratégie de dessin**, le menu propose dix ordres. La grille numérotée de 5 × 5 illustre le parcours sur un exemple.

- **Haut vers bas** et **Bas vers haut** parcourent les rangées de gauche à droite. **Gauche vers droite** et **Droite vers gauche** parcourent les colonnes du haut vers le bas.
- **Centre vers extérieur** et **Extérieur vers centre** utilisent la distance au centre du rectangle qui encadre les pixels sélectionnés.
- **Contours en priorité** traite les bords de la sélection et les transitions entre deux couleurs avant les intérieurs.
- **Par couleur** regroupe les pixels par couleur, de la moins fréquente à la plus fréquente.
- **Priorité intelligente** privilégie les petites régions de même couleur, puis départage selon la rareté. **Aléatoire** conserve le même ordre entre les sessions tant que la sélection reste identique.

Les exclusions et les zones déterminent les pixels retenus. Les corrections prioritaires et les priorités de couleurs s’appliquent ensuite, selon les options choisies. L’énergie détermine quand peindre et combien de pixels envoyer par groupe.

La stratégie est sauvegardée. À la mise à jour, l’ancienne option activée devient **Priorité intelligente** et l’option désactivée devient **Par couleur**. Le script conserve l’ordre calculé tant que le modèle, la sélection et la stratégie restent identiques. L’aperçu apparaît à la première ouverture de la section et se met à jour au changement de stratégie.

### Maintenance du modèle

Sélectionnez **Maintenance** puis cliquez sur **Démarrer** pour surveiller le modèle et les zones sélectionnés. Le contrôle inclut les couleurs que vous ne possédez pas. La première lecture établit la référence. Les suivantes utilisent les modifications renvoyées par GeoPixels et affichent le nombre de pixels modifiés depuis le contrôle précédent, jusqu’à cinq exemples avec leurs coordonnées, l’heure du dernier contrôle réussi et l’état de la surveillance. Le mode Maintenance ne lance ni placement ni achat automatique.

Dans **Surveillance du modèle**, réglez l’intervalle entre 10 et 3 600 secondes. La valeur par défaut est de 30 secondes. Vous pouvez aussi activer **Surveiller automatiquement après la construction**. Le script bascule alors seulement après confirmation de tous les pixels sélectionnés. Le mode choisi et les réglages sont conservés. Pour arrêter la surveillance ou reprendre la construction, cliquez sur **Arrêter**, puis choisissez le mode souhaité avant de redémarrer. La surveillance s’exécute tant que l’onglet reste ouvert.

### Gestion de l’énergie

Dans **Réglages de l’énergie**, le mode **Salves** attend 100 % de la capacité du compte au démarrage et à chaque reprise par défaut. Les seuils se règlent séparément en pourcentage ou en unités d’énergie. Un seuil ne peut déclencher une salve que si au moins une unité reste disponible après déduction de la réserve.

La réserve est à zéro par défaut. La taille de groupe `0` utilise l’énergie disponible dans la salve, dans la limite de 5 000 pixels par requête. La salve dépense au plus le budget disponible à son ouverture. À la fin de ce budget, le script attend le seuil de reprise. Le mode **Continu** peint dès que de l’énergie dépasse la réserve et applique la même limite de taille de groupe.

Le panneau affiche **Chargement…** jusqu’à la première lecture de l’énergie actuelle et maximale du compte. Il indique ensuite la phase de la salve, le seuil attendu et le nombre de pixels prévus pour le prochain groupe ou son attente de recharge. Arrêtez la peinture pour modifier ces réglages. La capacité est actualisée en cours de peinture, et le script attend une lecture valide avant tout envoi. Si l’heure du serveur est indisponible, le script se limite à l’énergie déclarée dans la dernière réponse.

Si le résultat d’un envoi est incertain, le script s’arrête. Le bouton **Démarrer** resynchronise alors la carte avant de reprendre. En cas de limitation des envois, le délai indiqué par GeoPixels est respecté avant la reprise. Utilisez un seul onglet pour peindre avec un même compte, car l’énergie est partagée entre les onglets.

### Améliorations — assistance manuelle

Les [conditions de GeoPixels](https://geopixels.net/TOS.html), sections 1(c), 1(d) et 2, limitent l’usage des scripts et interdisent les interactions automatisées avec le service. La boutique native reste l’interface d’achat. À partir de la v1.1.20, le module d’améliorations est un assistant local en lecture seule. Les raccourcis d’achat historiques ont la même fonction de conseil. Le transport d’achat automatique a été retiré. Le moteur de construction existant est hors qualification sur le service public et son utilisation est également soumise aux conditions de GeoPixels.

#### Procédure

1. Rechargez tous les onglets GeoPixels après l’installation de la v1.1.20. Les préférences et l’historique sont conservés. Une ancienne autorisation d’envoi est migrée sous verrou vers une information historique afin que la v1.1.20 ne réactive pas d’achats automatiques.
2. Ouvrez **Améliorations — assistance manuelle**, choisissez les améliorations, leur ordre, la politique budgétaire et la réserve.
3. Cliquez sur **Diagnostiquer les améliorations**. Le panneau affiche le solde, les dépenses historiques confirmées et incertaines, l’autorisation historique, l’état du module, la couche active, le tarif affiché, l’amélioration envisagée et les éventuels blocages. Le diagnostic utilise les données déjà disponibles et ne déclenche aucun achat, aucune requête de lecture supplémentaire ni aucune modification du journal.
4. Si le profil natif est indicatif ou périmé, actualisez le profil GeoPixels et vérifiez les données dans la boutique. Effectuez vous-même l’achat dans **Profil → Améliorations**. Le conseil peut fonctionner pendant que la peinture est inactive.
5. Le résultat HTTP d’un achat natif observé dans l’onglet est indiqué séparément. Après une réponse perdue ou un refus, vérifiez l’état du compte avant toute nouvelle opération. Les achats natifs externes peuvent modifier le solde, la capacité et la palette. Ils ne sont pas ajoutés aux dépenses historiques du userscript.

Les politiques **Désactivé**, **Limité** et **Illimité** déterminent les propositions du conseil. La réserve est déduite du solde disponible. En mode Limité, les dépenses historiques confirmées et incertaines sont comptées dans le plafond. Ce calcul est indicatif pour les achats manuels, dont la décision et la validation relèvent de la boutique native.

#### Compatibilité des améliorations et des couches

Vérification du client public au 26 décembre 2026. La boutique affiche les prix ci-dessous. Le conseil lit les prix et les quantités présents dans les cartes de la boutique et signale les formats non reconnus.

| Amélioration World | Tarif affiché | Condition de conseil |
|---|---:|---|
| Capacité +5 | 50 Pixels | Capacité actuelle valide, budget suffisant, aucune répétition d’un achat historique incertain. Aucun plafond de capacité n’a été identifié dans le client public. |
| Vitesse −1 s | 500 Pixels | Minimum affiché de 15 s. Le minimum et la quantité sont relus dans la boutique. |
| Recharge +20 | 10 Pixels | Énergie World valide. Une ancienne recharge indéterminée reste protégée contre une répétition. |
| Couleur supplémentaire | 100 Pixels | Couleur absente de la palette détenue, identifiée dans le modèle ou indiquée dans le conseil ponctuel. La gratuité est retenue lorsque la boutique affiche son avis de couleur gratuite. |

La palette du modèle réutilise l’analyse et les zones existantes. Les pixels non observés sur la carte sont explicitement signalés afin de ne pas présenter une couleur comme nécessaire à un pixel vérifié.

Le [client principal](https://geopixels.net/js/index.js?c=19), le [module du profil](https://geopixels.net/js/userProfile.js?c=5) et le [module événementiel](https://geopixels.net/js/eventLayer.js?c=1) distinguent la couche World de la couche Christmas. Les champs du compte World sont les suivants. `pixels` est une monnaie interne divisée par cinq, `colors` représente la palette, et `energy`, `maxEnergy`, `energyRate` et `checkedTick` décrivent les ressources. L’événement possède des entrées distinctes dans `eventEnergy`. Les cartes de la boutique et la commande native examinée concernent les améliorations World. Aucune commande d’amélioration Christmas autorisée n’a été identifiée. Le conseil affiche la couche sélectionnée et conserve le calcul World séparé. La construction existante s’arrête si la couche active devient un événement.

#### Journal historique et vérification

Le journal local par compte conserve `spent`, `pending`, `history`, les dépenses indéterminées, la suspension et les délais de refus.

- **Vérifier la transaction** compare les observations d’une lecture serveur déjà obtenue aux valeurs initiales et attendues. Un profil de page indicatif ne peut pas justifier une clôture.
- Si la réponse HTTP 200, le débit exact et l’effet attendu sont établis, la dépense est comptabilisée une seule fois.
- Si **Confirmer l’achat vérifié** est proposé, une confirmation explicite est requise. Avec HTTP 200, un effet durable compatible peut permettre un rapprochement malgré des gains ou dépenses intermédiaires. Lorsque la réponse est inconnue, un débit exact et un effet durable exact sont requis.
- **Archiver le résultat indéterminé** conserve les valeurs initiales, les observations et la date de clôture sans ajouter le coût aux dépenses confirmées. La suspension persiste après rechargement. Une réponse HTTP connue autre que 200 reste exclue de l’archivage manuel.
- **Réactiver l’assistance** lève la suspension du conseil après confirmation explicite, sous le verrou inter-onglets, sans rétablir l’ancienne autorisation d’envoi.

La lecture des tarifs et le conseil restent séparés de la mutation du journal. Lorsqu’une opération historique reste incertaine, le conseil protège la même couleur, une recharge incertaine et une capacité ou vitesse dont l’évolution durable attendue n’est pas observée. Le journal est conservé en cas de refus, d’erreur de stockage et de changement de compte.

#### Audit de la v1.1.19 et qualification

La reproduction contrôlée de la base `93cdbb8` identifie trois chemins de déclenchement. À l’arrêt, le calcul du prochain achat n’était pas appelé. Avec un dessin terminé ou sans pixel accessible confirmé restant, la capacité et les autres améliorations énergétiques étaient ignorées. Avec un pixel restant vérifié, le simulateur de la v1.1.19 réussissait une nouvelle augmentation de 1 300 à 1 305. L’archive 1 285 → 1 290 n’était donc pas un plafond de capacité. Le contexte exact de peinture du compte réel n’a pas été observé.

La confirmation ancienne exigeait un débit exact, qui peut devenir invérifiable après des gains légitimes. Le client public traite HTTP 200 comme une réponse favorable et resynchronise le profil. Aucun reçu individuel exploitable pour les anciennes transactions n’a été identifié. Les réponses et observations natives sont distinguées du journal historique. Une réponse native perdue avec rechargement ne constitue pas un reçu d’achat.

Le cas fourni est reproduit avec 1 300 de capacité, 1 278 Pixels, 15 350 Pixels confirmés et 50 Pixels incertains. Le conseil propose 1 305 pour le tarif de 50 Pixels, même à l’arrêt. Cette recette est effectuée sur un compte fictif. La base a passé ses 80 tests et trois reproductions ciblées. La suite actuelle comporte 93 tests et conserve les régressions de peinture, de palette, d’énergie, de stratégie et de maintenance. Les tests de l’ancien envoi d’achat sont adaptés à l’assistance manuelle, aux observations natives simulées et aux journaux hérités. Lancez `node --test tests/energy.test.cjs`. Aucun achat réel n’a été effectué.

### Grands modèles et progression

Le panneau sépare les pixels confirmés, incorrects, vides et non observés. Les pixels non observés restent dans le total restant et ne sont pas envoyés. Les tuiles sont actualisées par deltas quand un historique complet est disponible. Pendant une séquence d’envois, le script synchronise à intervalles de 30 secondes et avant de reprendre après une attente de recharge. Une réponse de placement sans confirmation déclenche une nouvelle lecture des tuiles concernées au redémarrage. Une modification externe détectée après confirmation peut être traitée au démarrage suivant.

Le temps estimé utilise le débit des groupes confirmés et tient compte du temps d’attente écoulé. L’estimation apparaît dès que deux groupes et deux secondes ont été observés, si tous les pixels restants sont connus. Les grands compteurs sont espacés par milliers. Le bouton **Arrêter** reste accessible pendant le défilement des réglages.

#### Mesures locales

Le [banc d’essai](tests/benchmark.cjs) utilise un modèle synthétique de 1 500 × 1 500 pixels, la priorité intelligente activée et des réponses réseau simulées. Les tuiles sont fournies sous forme de pixels déjà décodés. Les résultats mesurent le travail du userscript sous Node.js 22.23 et excluent la latence réseau, le décodage WebP et le rendu de la carte.

| Traitement | v1.1.12 | v1.1.13 |
| --- | ---: | ---: |
| Analyse et tri initiaux | 14,60 s | 2,62 s |
| Mise à jour à partir de quatre tuiles complètes | 1,86 s | 188 ms |
| Synchronisation par delta | 642 ms | 1 ms |
| 20 mises à jour de progression | 12,83 s | < 1 ms |
| 20 sélections de groupes de 5 000 pixels | 12,96 s | 71 ms |

Dans la même simulation, l’analyse d’un modèle de 4 millions de pixels a pris 4,60 s, avec un intervalle maximal de 16 ms entre les passages de la boucle d’événements pendant l’analyse. La mémoire du cache augmente avec la surface du modèle. Un changement de modèle, de filtres ou de palette peut nécessiter une nouvelle sélection et un nouveau tri.

Pour reproduire la comparaison dans PowerShell, enregistrez le script de la v1.1.12 puis exécutez le même scénario sur les deux fichiers.

```powershell
git show a995066:ghostpixel-bot-clean.user.js | Set-Content -Encoding UTF8 v1.1.12.user.js
node tests/benchmark.cjs v1.1.12.user.js
node tests/benchmark.cjs
```

On peut aussi mesurer une stratégie précise avec `node tests/benchmark.cjs ghostpixel-bot-clean.user.js 1500 center-out`. Le banc d’essai vérifie la réutilisation du même ordre après la synchronisation et mesure vingt lectures du cache.

Sur le même modèle de 2,25 millions de pixels, la préparation en **Priorité intelligente** a pris 2,75 s en v1.1.16 et 2,71 s en v1.1.17. En v1.1.17, elle a pris 0,73 s en **Haut vers bas**, 2,42 s en **Centre vers extérieur** et 1,23 s en **Aléatoire**. Vingt lectures ont réutilisé le même ordre en 25 à 33 ms pour les stratégies mesurées.

## Stockage et session

Les réglages du panneau sont enregistrés dans le stockage local de GeoPixels. Les grands modèles utilisent IndexedDB lorsque l’espace disponible dans le stockage local est insuffisant. Le script utilise la session du site pour les fonctionnalités existantes de synchronisation et de construction. Le module d’améliorations observe les données disponibles localement et les réponses natives afin de proposer un conseil d’achat.

Le bouton **Connecter le moniteur** est facultatif. Il transmet l’identifiant du compte et le jeton de session à GhostPixel Monitor sur `127.0.0.1:47631` lorsque vous cliquez dessus.

## Origine et licence

Adaptation française par Daneisra à partir de la version `1.1.9-clean` de [GeoPixelsBotClean](https://github.com/Fox3225/GeoPixelsBotClean), signé Fox3225 et Codex. Distribué sous [licence GNU GPL-3.0](LICENSE).
