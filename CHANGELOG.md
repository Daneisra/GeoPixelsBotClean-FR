# Historique des versions

## 1.1.20 · 2026-12-26

- Audit complet du déclenchement de la v1.1.19, des quatre cartes de la boutique, du journal et des conditions publiques GeoPixels. Reproduction contrôlée de la capacité 1 300, du solde 1 278 et des dépenses historiques.
- Remplacement de l’envoi automatique d’achats par une assistance manuelle dans la boutique native, conformément aux conditions publiques de la plateforme. Migration de l’autorisation d’envoi en information historique sous verrou.
- Diagnostic local indépendant de la peinture, tarifs et incréments relus dans la boutique, budget et réserves, état du compte et du journal, dernière lecture serveur et réponse native observée.
- Séparation World et Christmas. Observation passive des lectures natives et invalidation des observations après une tentative d’achat native. Conservation des anciennes transactions et clôture explicite sous verrou sur preuves vérifiées.
- Base v1.1.19 validée par 80 tests et trois reproductions ciblées. Suite v1.1.20 de 93 tests, interface Edge et grand modèle qualifiés sur données fictives. Aucun achat réel.

## 1.1.19 · 2026-12-26

- Archivage manuel des achats historiques au résultat indéterminé après lecture du compte et confirmation explicite.
- Conservation de l’historique, des valeurs initiales, des observations et de la date de clôture. Dépenses confirmées et dépenses incertaines affichées séparément.
- Révocation de l’autorisation et suspension persistante lors de l’archivage. Réautorisation distincte pour les futures opérations, avec protection des transactions archivées et prise en compte du coût incertain dans le plafond limité.
- Reproduction du cas réel (capacité 1 285 → 1 290, solde 294 → 810 Pixels, 50 Pixels incertains) et neuf tests supplémentaires de migration, de persistance, de verrouillage et de refus réseau. Vérification du panneau après rechargement dans Edge avec un compte fictif.

## 1.1.18 · 2026-12-25

- Audit du client public GeoPixels et vérification des tarifs, de la palette et des ressources du compte.
- Diagnostic des transactions en attente avec statut HTTP, heure de lecture, prix et valeurs avant, attendues et observées.
- Vérification manuelle sans nouvel achat et rapprochement explicite lorsque les preuves le permettent. Préservation des transactions incertaines, du budget cumulé et des réglages.
- Journalisation locale des résultats des achats et des rapprochements. Verrouillage des achats manuels du userscript pendant une transaction incertaine et respect du délai de refus.
- Contrôle de l’identité lors de la lecture du compte et confirmation des recharges à partir de l’énergie déclarée par le serveur.
- Huit tests supplémentaires couvrant les transactions incertaines, les refus, le stockage et les changements de compte. Vérification du panneau dans un navigateur avec des données fictives.

## 1.1.17 · 2026-11-26

- Dix stratégies de dessin comprenant quatre directions, deux ordres radiaux, les contours, le regroupement par couleur, la priorité intelligente et l’ordre aléatoire.
- Section repliable avec description et aperçu numéroté, calculé à la demande.
- Réutilisation du plan de peinture existant, de ses observations et de ses filtres. Migration et sauvegarde de la stratégie.

## 1.1.16 · 2026-11-25

- Correction de la synchronisation de la palette du compte pour les listes texte et les valeurs HEX.
- Récupération depuis le profil ou la palette native lorsque la source peut être rattachée au compte actif.
- Diagnostic de chargement, d’indisponibilité ou d’erreur sans données de session. Nouvelle lecture et recalcul de la sélection avec **Actualiser**.
- Transparence séparée des couleurs détenues et calcul des tarifs automatiques fondé sur le nombre de couleurs normalisées.

## 1.1.15 · 2026-11-25

- Palette interactive du modèle et du compte avec aperçu, HEX, disponibilité, compteurs, recherche et pagination.
- Synchronisation des couleurs détenues au chargement et après vérification d’un achat. Lecture de la palette de base actuelle de GeoPixels.
- Priorités et exclusions choisies directement dans la palette. Filtrage exclusif indépendant et reprise des anciens réglages.
- Compteurs actualisés après modification de la sélection et réglage de transparence distinct des couleurs de base.

## 1.1.14 · 2026-11-24

- Modes Construction et Maintenance avec intervalle de surveillance configurable et réglages persistants.
- Surveillance incrémentale des pixels sélectionnés. Le panneau affiche les modifications, quelques coordonnées, le dernier contrôle et l’état de la surveillance.
- Basculement automatique facultatif en Maintenance après vérification du dessin terminé.
- Affichage « Chargement… » avant la lecture des ressources réelles et indication explicite quand le prochain groupe attend la recharge.

## 1.1.13

- Traitement par blocs des grands modèles, cache des tuiles et mise à jour incrémentale de la progression.
- Compteurs distincts pour les pixels confirmés, incorrects, vides et non observés.
- Panneau compact, sections repliables et estimation fondée sur le débit observé.

## 1.1.12

- Améliorations automatiques avec autorisation explicite, ordre de priorité, réserve et plafond de dépenses.
- Vérification du débit et de l’amélioration après achat. Suspension en cas de résultat incertain.

## 1.1.11

- Modes énergétiques Salves et Continu avec seuils, réserve et taille de groupe configurables.
- Lecture de l’énergie avant envoi et resynchronisation après un résultat incertain.

## 1.1.10

- Première version française du userscript, des notifications et du guide d’installation.
- Correctifs sur la restauration des grands modèles et le journal de diagnostic.
