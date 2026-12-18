
## Image de fond

Aucun Firebase Storage requis : l'image importée est compressée en WebP (max ~450 Ko) et stockée dans `user/{uid}.theme.bgImage`. Republier `firestore.rules`.
Pour enregistrer un thème : `plan` = `premium` sur `user/{uid}`, ou document `moderators/{uid}`.
