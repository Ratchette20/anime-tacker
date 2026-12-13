# Firebase

Les clés se trouvent uniquement dans `config.js`. `background.js` les lit depuis ce fichier.

## Structure Firestore

```
user/{uid}                      profil : displayName, email, createdAt, plan (free | premium),
                                theme {accent, accent2}, totalAnimes, totalEpisodes, updatedAt
user/{uid}/animes/{animeKey}    un document par animé et par saison (ou par film)
user/{uid}/signalements/{id}    historique des signalements : type (image | issue), title, season,
                                details, imageKey, currentImage, status, createdAt

image/globale/items/{titleKey}  toutes les images : image, title, season, autoSource, uploadedAt
image/signalee/items/{titleKey} images à vérifier par Gemini : title, season, currentImage,
                                reason (wrong | missing), status (pending | resolved),
                                requestCount, requestedAt, lastRequestAt

url/{site}                      anime-sama, voir-anime : domain (ex. "anime-sama.to"), updatedAt
```

`uid` est l'identifiant Firebase Auth de l'utilisateur (le « token » du schéma).

## Mise en place

1. Firebase Console, Authentication : activer Email/Mot de passe.
2. Firestore Database : créer la base, puis coller `firestore.rules` dans l'onglet Règles et publier.
3. Créer les documents `url/anime-sama` et `url/voir-anime` avec un champ texte `domain`.
4. Recharger l'extension. Les anciennes données `users_anime` ne sont pas migrées côté serveur : les données locales sont renvoyées automatiquement dans `user/{uid}/animes` à la première synchronisation.

## Rôles

- Extension : lit `url`, `image/globale`, écrit `image/signalee` et `user/{uid}`. Elle ne peut créer une image globale que si elle n'existe pas encore (images d'Anime-Sama).
- Bot des URL : écrit `url/{site}` avec `domain` et `updatedAt` (Admin SDK).
- Agent Gemini : lit `image/signalee/items` où `status == "pending"`, écrit `image/globale/items/{titleKey}` (champ `image`), puis passe `status` à `resolved`.
- Premium : passer `plan` à `premium` et renseigner `theme.accent` (hexadécimal `#rrggbb`) depuis la console. Le client ne peut pas modifier ces champs.

## Synchronisation

Toutes les 30 minutes (alarme), au démarrage, à la connexion et à l'ouverture du popup : fusion des animés, récupération des images globales en lot, envoi de ce qui manque.
