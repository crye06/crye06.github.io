// Freshline CRM settings.
//
// 1. Paste your Firebase web app config below, between the curly braces after "firebase:".
//    (Firebase console > Project settings > Your apps > SDK setup and configuration > Config)
// 2. Only the Google accounts listed in allowedEmails can sign in.
//    The same emails must be in your Firestore rules (see firestore.rules in this folder).
//
// None of this is secret. Your data is protected by Google sign-in and the Firestore rules.

window.FRESHLINE_CRM_CONFIG = {
  firebase: null,

  allowedEmails: [
    "ryecaydin00@gmail.com",
    "freshlinecleaningco@gmail.com"
  ]
};
