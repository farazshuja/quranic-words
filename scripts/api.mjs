// REST API for the local preview server: GET /api/cards-without-markdown-ur-cl
// returns the ids of all cards saved on Firebase for which no markdown_ur_cl
// value exists. The cards are read from the signed-in user's Firestore
// `users/{uid}/cards` collection (through the Firestore REST API, using the
// caller's Firebase ID token so the Firestore rules still apply), then
// compared with entries.json: a card counts as missing only when neither
// the card document nor the entries.json entry provides a markdown_ur_cl.
// The caller must be signed in; pass the signed-in user's Firebase ID token
// in the `Authorization: Bearer <token>` header. The app calls this API
// from `window.qwApi.cardsWithoutMarkdownUrCl()` after sign-in.

import {readFile} from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath} from 'node:url';

export const API_PATH = '/api/cards-without-markdown-ur-cl';
const root = path.resolve(fileURLToPath(new URL('../dist/', import.meta.url)));
const appRoot = path.resolve(root, '..');

export function uidFromToken(token) {
  try {
    const payload = token.split('.')[1];
    if (!payload) return null;
    const base64 = payload.replace(/-/g, '+').replace(/_/g, '/');
    const claims = JSON.parse(Buffer.from(base64, 'base64').toString('utf8'));
    return typeof claims.uid === 'string' ? claims.uid
      : typeof claims.sub === 'string' ? claims.sub
      : typeof claims.user_id === 'string' ? claims.user_id : null;
  } catch {
    return null;
  }
}

function fieldString(fields, key) {
  const value = fields?.[key];
  if (!value || typeof value !== 'object') return '';
  if (typeof value.stringValue === 'string') return value.stringValue;
  return '';
}

function fieldBool(fields, key) {
  const value = fields?.[key];
  if (!value || typeof value !== 'object') return false;
  return value.booleanValue === true;
}

// Cards without a markdown_ur_cl in either the card document or entries.json.
export function missingMarkdownUrClIds(cards, entries) {
  const entryById = new Map((entries || []).map(entry => [entry?.id, entry]));
  const missing = [];
  for (const card of cards || []) {
    if (!card || !card.id || card.deleted) continue;
    const entry = entryById.get(card.id);
    const hasCardValue = Boolean(card.markdown_ur_cl && String(card.markdown_ur_cl).trim());
    const hasEntryValue = Boolean(entry && entry.markdown_ur_cl && String(entry.markdown_ur_cl).trim());
    if (!hasCardValue && !hasEntryValue) missing.push(card.id);
  }
  return missing;
}

async function fetchFirebaseCards(token, projectId, uid) {
  const cards = [];
  let pageToken;
  do {
    const url = new URL(`https://firestore.googleapis.com/v1/projects/${projectId}/databases/(default)/documents/users/${uid}/cards`);
    url.searchParams.set('pageSize', '1000');
    if (pageToken) url.searchParams.set('pageToken', pageToken);
    const response = await fetch(url, {headers: {Authorization: `Bearer ${token}`}});
    if (!response.ok) throw new Error(`Firestore REST request failed (HTTP ${response.status})`);
    const data = await response.json();
    for (const document of data.documents || []) {
      const id = document.name ? document.name.split('/').pop() : null;
      if (!id) continue;
      const fields = document.fields || {};
      cards.push({id, deleted: fieldBool(fields, 'deleted'), markdown_ur_cl: fieldString(fields, 'markdown_ur_cl')});
    }
    pageToken = data.nextPageToken;
  } while (pageToken);
  return cards;
}

async function resolveEntriesPath() {
  for (const candidate of [path.join(appRoot, 'data', 'entries.json'), path.join(root, 'data', 'entries.json')]) {
    try { await readFile(candidate); return candidate; } catch { /* try the next candidate */ }
  }
  throw new Error('entries.json not found');
}

function sendJson(res, status, body) {
  res.writeHead(status, {'Content-Type': 'application/json'});
  res.end(JSON.stringify(body));
}

export async function handleApi(req, res) {
  try {
    if (req.method && req.method !== 'GET') { sendJson(res, 405, {error: 'Method not allowed'}); return; }
    const auth = req.headers.authorization || '';
    const match = /^Bearer\s+(.+)$/.exec(auth);
    if (!match) { sendJson(res, 401, {error: 'Missing Firebase ID token. Sign in on the app and pass the token as a Bearer token.'}); return; }
    const uid = uidFromToken(match[1]);
    if (!uid) { sendJson(res, 401, {error: 'The Bearer token is not a Firebase ID token.'}); return; }
    const config = JSON.parse(await readFile(path.join(appRoot, 'config.json'), 'utf8'));
    const projectId = config?.firebase?.projectId;
    if (!projectId) throw new Error('Firebase projectId is missing from config.json');
    const cards = await fetchFirebaseCards(match[1], projectId, uid);
    const entries = JSON.parse(await readFile(await resolveEntriesPath(), 'utf8'));
    const ids = missingMarkdownUrClIds(cards, entries);
    res.writeHead(200, {'Content-Type': 'application/json'});
    res.end(JSON.stringify(ids));
  } catch (error) {
    sendJson(res, 500, {error: error.message || 'Internal error'});
  }
}
