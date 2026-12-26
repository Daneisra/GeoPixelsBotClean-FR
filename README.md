# GeoPixelsBotClean-FR

Version française de GhostPixel Bot Clean pour GeoPixels. La version **1.1.19** construit et surveille les images fantômes, suit leur progression et aide à gérer les couleurs et l’énergie. Le script Tampermonkey fonctionne sans serveur supplémentaire. Voir l’[historique des versions](CHANGELOG.md).

## Installation

Installez Tampermonkey, puis ouvrez [le script du dépôt français](https://raw.githubusercontent.com/Daneisra/GeoPixelsBotClean-FR/main/ghostpixel-bot-clean.user.js). Pour tester une version locale, collez le contenu de [`ghostpixel-bot-clean.user.js`](ghostpixel-bot-clean.user.js) dans l’éditeur Tampermonkey et enregistrez-le. Si vous utilisez déjà une autre version de GhostPixel Bot Clean, gardez un seul script actif sur GeoPixels.

## Utilisation

1. Connectez-vous à GeoPixels, puis chargez et positionnez votre image fantôme.
2. Ouvrez le panneau flottant **GhostPixel** et cliquez sur **Synchroniser** pour afficher la progression, l’énergie et le temps estimé.
3. Choisissez les couleurs dans **Palette et filtres**, les zones à traiter sur la carte et l’ordre de traitement dans **Stratégie de dessin**.
4. En mode **Construction**, cliquez sur **Démarrer** pour peindre. Le panneau indique si le prochain groupe attend une recharge et affiche une notification à la fin des envois.

Le bouton **Acheter les couleurs manquantes** vérifie les pixels restants dans les zones sélectionnées et demande confirmation avant chaque lot de cinq couleurs au maximum. Le bouton **Augmenter la capacité d’énergie** utilise le solde de pixels disponible pour acheter des unités de capacité.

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

### Améliorations automatiques

Dans **Améliorations automatiques**, cochez les achats souhaités et remontez les plus importants avec les flèches. Choisissez ensuite une politique et cliquez sur **Autoriser les achats**. L’autorisation est enregistrée pour le compte GeoPixels actif. Toute modification des réglages d’achat demande une nouvelle autorisation. Les achats sont désactivés par défaut et s’exécutent pendant la peinture, y compris pendant l’attente d’une salve.

- **Désactivé** suspend les achats automatiques.
- **Limité** fixe un plafond cumulé par compte, conservé entre les sessions.
- **Illimité** utilise les Pixels disponibles au-delà de la réserve. Une réserve de `0` permet de dépenser le solde disponible. Si l’amélioration prioritaire dépasse le budget, le script attend que le solde le permette.

Le script lit les tarifs affichés dans la [boutique GeoPixels](https://geopixels.net/) et les données du compte. Il achète une unité à la fois. La vitesse s’arrête au minimum affiché. Pour les couleurs, il tient compte des déblocages gratuits du profil et vérifie sur la carte qu’au moins un pixel sélectionné en a besoin. La recharge de 20 points peut dépasser la capacité lorsque GeoPixels le permet. L’automatisation dépense uniquement les Pixels du jeu.

Le panneau affiche le solde lu, l’ordre actif, le prochain achat, les dépenses confirmées et les blocages. Une confirmation automatique exige une réponse HTTP 200, le débit exact en Pixels et l’effet attendu sur le compte. Pour une recharge, la vérification utilise l’énergie déclarée par le serveur. Une tentative incertaine reste en suspens après rechargement et bloque les achats du userscript, y compris les boutons d’achat manuel, jusqu’à sa confirmation ou à son archivage suivi d’une réautorisation explicite.

#### Vérifier une transaction suspendue

1. Ouvrez **Améliorations automatiques**. Le diagnostic indique le type d’achat, le prix enregistré, le statut HTTP connu, le solde et l’amélioration avant l’envoi, attendus et observés.
2. Cliquez sur **Vérifier la transaction** pour relire le compte, même lorsque la peinture ou les achats automatiques sont arrêtés. Si le débit et l’effet sont confirmés, le journal enregistre la dépense.
3. Si **Confirmer l’achat vérifié** apparaît, les observations permettent un rapprochement manuel. Avec une réponse HTTP 200, une capacité, une vitesse ou une couleur compatible peut être rapprochée malgré un solde divergent. Lorsque la réponse a été perdue, un débit exact et un effet durable exact sont requis. Confirmez uniquement si vous avez vérifié que cette transaction précise a bien abouti.
4. Si les preuves restent insuffisantes, **Archiver le résultat indéterminé** permet de clôturer une transaction après une lecture valide du compte. L’avertissement récapitule la transaction et demande une confirmation explicite. Le statut **Résultat indéterminé** conserve les valeurs initiales, les observations, la réponse connue et la date de clôture. Le coût d’une transaction en attente ou archivée au résultat indéterminé est affiché séparément des dépenses confirmées. Les coûts archivés comptent par prudence dans le plafond de la politique Limité.
5. L’archivage retire l’autorisation des achats et suspend aussi les achats manuels du userscript. La suspension persiste après rechargement. Pour reprendre, arrêtez la peinture, vérifiez les réglages, puis cliquez sur **Réautoriser les achats** et confirmez de nouveau. La reprise utilise les informations actuelles du compte.

La commande historique archivée reste dans le journal. Une nouvelle augmentation de capacité ou de vitesse est autorisée seulement si les données réelles attestent un niveau au moins aussi avancé que celui attendu par l’achat archivé. Si un déblocage de couleur a été archivé, une nouvelle demande pour cette couleur reste bloquée. Une recharge d’énergie archivée au résultat indéterminé empêche une nouvelle recharge achetée, car son effet est temporaire et ne peut pas être vérifié durablement. Une réponse HTTP connue autre que 200, une lecture indisponible ou un compte différent empêchent l’archivage. Rechargez les onglets GeoPixels après la mise à jour pour bénéficier des mêmes protections partout.

Les boutons de vérification, d’archivage et de réautorisation effectuent une lecture du compte et n’envoient aucun achat. La dépense rapprochée est comptabilisée une seule fois sous le verrou inter-onglets. Les dépenses cumulées et les transactions en attente des versions précédentes sont conservées. À partir de la v1.1.18, le journal local conserve également le détail des transactions résolues, leur mode de confirmation et les observations utilisées. Le dernier résultat est visible dans le panneau. Le journal reste dans le stockage du navigateur, par compte. Une erreur de lecture ou d’écriture du journal suspend les achats.

Si la boutique ne fournit plus de tarif lisible ou si le navigateur ne fournit pas le verrou inter-onglets, les achats automatiques sont suspendus. Effectuez les achats dans la boutique native après l’arrêt de la peinture et la résolution de toute transaction en attente. Les achats effectués directement sur le site peuvent modifier les données pendant la vérification.

#### Audit du client public au 25 décembre 2026

Le [client principal](https://geopixels.net/js/index.js?c=19) et le [module du profil](https://geopixels.net/js/userProfile.js?c=5) utilisent toujours les données du compte `pixels` (cinq unités internes par Pixel), `colors`, `energy`, `maxEnergy`, `energyRate` et `checkedTick`. La boutique publique affiche toujours 50 Pixels pour +5 de capacité, 10 pour +20 d’énergie, 500 pour −1 seconde jusqu’à 15 secondes et 100 par couleur payante. Le décompte de couleurs gratuites reste fondé sur 35 entrées, transparence comprise. L’événement hivernal ajoute une couche avec une énergie indépendante.

Le client public traite HTTP 200 comme un achat favorable, puis resynchronise le compte. Les lectures publiques examinées ne fournissent pas de reçu individuel exploitable pour les achats automatiques. Une divergence du solde après des gains ou d’autres dépenses, une évolution des améliorations ou une réponse réseau perdue peuvent donc maintenir le journal en attente. La transaction réelle à l’origine du blocage signalé ne peut être identifiée qu’avec les données locales du compte. Les tests simulent les achats et les erreurs réseau sans effectuer d’achat réel.

Les tests locaux se lancent avec `node --test tests/energy.test.cjs`. Ils simulent GeoPixels et Tampermonkey, y compris les réponses réseau et les achats, en utilisant uniquement des comptes fictifs.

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

Les réglages du panneau sont enregistrés dans le stockage local de GeoPixels. Les grands modèles utilisent IndexedDB lorsque l’espace disponible dans le stockage local est insuffisant. Le script utilise la session du site pour synchroniser, peindre et effectuer les achats.

Le bouton **Connecter le moniteur** est facultatif. Il transmet l’identifiant du compte et le jeton de session à GhostPixel Monitor sur `127.0.0.1:47631` lorsque vous cliquez dessus.

## Origine et licence

Adaptation française par Daneisra à partir de la version `1.1.9-clean` de [GeoPixelsBotClean](https://github.com/Fox3225/GeoPixelsBotClean), signé Fox3225 et Codex. Distribué sous [licence GNU GPL-3.0](LICENSE).
