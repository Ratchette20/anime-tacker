const Config = (() => {
  const CONNECTION_ENABLED = true;

  const FIREBASE_CONFIG = {
    apiKey:            "AIzaSyCNTOWxHmQ7jlskBYXTUpw6VIUX1IVIfHA",
    authDomain:        "anime-tracker-1894a.firebaseapp.com",
    projectId:         "anime-tracker-1894a",
    storageBucket:     "anime-tracker-1894a.firebasestorage.app",
    messagingSenderId: "12245205507",
    appId:             "1:12245205507:web:bf72b5c146c857e20c8436"
  };

  const SITE_URL = "https://track-my-anime.blogspot.com";

  const isConnected = () => CONNECTION_ENABLED;

  return { FIREBASE_CONFIG, SITE_URL, CONNECTION_ENABLED, isConnected };
})();
