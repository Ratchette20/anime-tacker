
## Image de fond

Aucun Firebase Storage requis : l'image importée est compressée en WebP (max ~450 Ko) et stockée dans `user/{uid}.theme.bgImage`. Republier `firestore.rules`.
Pour enregistrer un thème : `plan` = `premium` sur `user/{uid}`, ou document `moderators/{uid}`.

## Hébergement d'images gratuit (Cloudinary)

1. Crée un compte gratuit sur cloudinary.com, note le **Cloud name**.
2. Settings → Upload → Upload presets → Add : Signing Mode = **Unsigned**, nom au choix.
3. Dans `site/config.js` : `IMAGE_HOSTING = { cloudName: "…", uploadPreset: "…" }`.
Les images importées sont alors hébergées là-bas et Firestore ne garde que le lien.
