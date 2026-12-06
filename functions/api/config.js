import { json } from '../_shared/http.js';
import { devAuth } from '../_shared/auth.js';

export function onRequestGet({ request, env }) {
  const firebase = env.FIREBASE_PROJECT_ID && env.FIREBASE_API_KEY ? {
    apiKey: env.FIREBASE_API_KEY,
    authDomain: env.FIREBASE_AUTH_DOMAIN || `${env.FIREBASE_PROJECT_ID}.firebaseapp.com`,
    projectId: env.FIREBASE_PROJECT_ID,
    appId: env.FIREBASE_APP_ID || undefined,
  } : null;
  return json({
    firebase,
    turnstileSiteKey: env.TURNSTILE_SITE_KEY || null,
    devAuth: devAuth(request, env),
  }, 200, { 'cache-control': 'public, max-age=300' });
}
