
## Image de fond

Aucun Firebase Storage requis : l'image importée est compressée en WebP (max ~450 Ko) et stockée dans `user/{uid}.theme.bgImage`. Republier `firestore.rules`.
Pour enregistrer un thème : `plan` = `premium` sur `user/{uid}`, ou document `moderators/{uid}`.

## Hébergement d'images gratuit (Cloudinary)

1. Crée un compte gratuit sur cloudinary.com, note le **Cloud name**.
2. Settings → Upload → Upload presets → Add : Signing Mode = **Unsigned**, nom au choix.
3. Dans `site/config.js` : `IMAGE_HOSTING = { cloudName: "…", uploadPreset: "…" }`.
Les images qui rentrent dans la limite (450 Ko fond, 40 Ko boutons) restent dans Firestore ; seules les plus lourdes partent chez Cloudinary (le lien seul est enregistré).
