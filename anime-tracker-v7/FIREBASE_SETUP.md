# Firebase

Les clés se trouvent uniquement dans `config.js`. `background.js` les lit depuis ce fichier.

## Structure Firestore

```
user/{uid}                      profil : displayName, email, createdAt, plan (free | premium),
                                theme {accent, accent2}, totalAnimes, totalEpisodes, updatedAt
user/{uid}/animes/{animeKey}    un document par animé et par saison (ou par film)
user/{uid}/signalements/{id}    historique des signalements : type (image | issue), title, season,
                                details, imageKey, currentImage, status, createdAt

image/globale/items/{titleKey}  toutes les images : image, title, season, autoSource, uploadedAt,
                                updatedAt (millisecondes, obligatoire)
image/signalee/items/{titleKey} images à vérifier par Gemini : title, season, currentImage,
                                reason (wrong | missing), status (pending | resolved),
                                requestCount, requestedAt, lastRequestAt

url/{site}                      anime-sama, voir-anime : domain (ex. "anime-sama.to"), updatedAt
```

`uid` est l'identifiant Firebase Auth de l'utilisateur (le « token » du schéma).

## Mise en place

1. Firebase Console, Authentication : activer Email/Mot de passe.
2. Firestore Database : créer la base, puis coller `firestore.rules` dans l'onglet Règles et publier.
3. Les documents `url/anime-sama` et `url/voir-anime` sont créés automatiquement par l'extension au premier lancement (`anime-sama.to` et `voiranime.cx`). Le bot les met ensuite à jour.
4. Recharger l'extension. Les anciennes données `users_anime/{uid}/animes` sont lues une fois à la première synchronisation et copiées dans `user/{uid}/animes` (les règles fournies gardent la lecture de l'ancien chemin ; l'ancienne collection n'est pas supprimée).

## Rôles

- Extension : lit `url`, `image/globale`, écrit `image/signalee` et `user/{uid}`. Elle ne peut créer une image globale que si elle n'existe pas encore (images d'Anime-Sama).
- Bot des URL : écrit `url/{site}` avec `domain` et `updatedAt` (Admin SDK).
- Agent Gemini : lit `image/signalee/items` où `status == "pending"`, écrit `image/globale/items/{titleKey}` (champ `image`), puis passe `status` à `resolved`.
- Premium : passer `plan` à `premium` et renseigner `theme.accent` (hexadécimal `#rrggbb`) depuis la console. Le client ne peut pas modifier ces champs.

## Synchronisation

Toutes les 30 minutes (alarme), au démarrage, à la connexion et à l'ouverture du popup : fusion des animés, récupération des images globales en lot, envoi de ce qui manque.

## Images en direct

L'extension interroge `image/globale/items` pour les documents dont `updatedAt` est plus récent que sa dernière vérification : toutes les minutes en arrière-plan, toutes les 5 secondes quand le popup est ouvert. Pour corriger une image (à la main ou avec le bot), écrire `image` et mettre `updatedAt` à l'heure actuelle en millisecondes : tous les utilisateurs qui suivent cet animé voient la nouvelle image.

Coût : environ 1 lecture par minute et par utilisateur en arrière-plan (quota gratuit : 50 000 lectures par jour).

```python
db.collection("image").document("globale").collection("items").document(title_key).set({
    "title": title, "season": 1, "image": url,
    "autoSource": "gemini", "updatedAt": int(time.time() * 1000)
}, merge=True)
db.collection("image").document("signalee").collection("items").document(title_key).update({"status": "resolved"})
```

## Fichiers modèles

Au premier lancement, si la base est vide, l'extension crée des documents `_template` : `image/globale/items/_template`, `image/signalee/items/_template`, `user/{uid}/animes/_template` et `user/{uid}/signalements/_template`. Ils montrent la structure et sont ignorés par la synchronisation. Le bot doit ignorer les clés qui commencent par `_` et ne traiter que `status == "pending"`.

## Plusieurs sites

Chaque épisode est enregistré par site et par langue (clé `site__langue`, par exemple `anime-sama__vostfr` et `franime__vf`). Le popup affiche une ligne par site, avec ses langues et son épisode.

## Modérateurs et thème premium

```
moderators/{uid}                un document par modérateur (champs libres), créé à la main dans la console
user/{uid}.theme                accent, accent2, bg, surface, text (#rrggbb), bgImage (https), bgDim (0-90),
                                bgBlur (0-20), radius, buttonStyle, density, font
```

- Un modérateur peut lire les comptes, changer `plan` et `theme`, corriger les images (`image/globale`, `image/signalee`) et modifier `url/*`. Pour en créer un : Firestore, collection `moderators`, ID du document = uid du compte (visible dans Authentication).
- Un compte premium peut modifier son propre `theme` (champs limités à la liste ci-dessus par les règles). Un compte gratuit ne peut rien modifier.
- Le thème est appliqué dans l'extension uniquement si `plan == "premium"`. Le popup le relit à l'ouverture puis toutes les minutes.
- Le mini site de test est dans le dossier `site/` (fichiers statiques, à héberger n'importe où, par exemple GitHub Pages). Ses clés sont dans `site/config.js`. `site/styles.css` et `site/theme.js` sont des copies de `utils/theme.js` et `styles.css` de l'extension : les recopier après toute modification.

## Images de boutons

`user/{uid}.theme` accepte aussi `btnPlay`, `btnFlag`, `btnClose`, `btnAvatar` et `btnPrimary` : un lien https ou une image encodée (`data:image/...;base64,`, moins de 40 000 caractères). Le site réduit automatiquement les images importées (128 px, 400 px pour les boutons larges) et les enregistre dans le document du compte.
