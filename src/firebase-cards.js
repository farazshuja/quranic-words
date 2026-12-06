import {initializeApp} from 'https://www.gstatic.com/firebasejs/11.10.0/firebase-app.js';
import {getAuth, GoogleAuthProvider, onAuthStateChanged, signInWithPopup, signInWithRedirect, signOut as firebaseSignOut} from 'https://www.gstatic.com/firebasejs/11.10.0/firebase-auth.js';
import {getFirestore, collection, doc, getDocs, setDoc, onSnapshot} from 'https://www.gstatic.com/firebasejs/11.10.0/firebase-firestore.js';
import {mergeDecks, mergeStudies, adoptSeed} from './core.js';

const ALLOWED_EMAIL = 'farazshuja@gmail.com';
// How long a write may stay unanswered before the study lists mark the study
// out of sync. A normal round trip never reaches this; a stalled connection,
// an offline device or a rejected write does.
const PENDING_GRACE_MS = 2000;

export class FirebaseCards {
  constructor({config, storage = localStorage, onChange = () => {}, seed = null}) {
    Object.assign(this, {storage, onChange, seed});
    const app = initializeApp(config);
    this.auth = getAuth(app); this.db = getFirestore(app);
    this.deck = {}; this.studies = {}; this.lastVerse = null; this.lastVerseUpdatedAt = 0; this.synced = false;
    // Real-time connection state and unsaved writes. `pending` maps
    // `{collection}/{id}` to {startedAt, failed}; entries are removed as soon
    // as Firestore confirms them, so a lingering one means out of sync.
    this.streams = {studies:false, cards:false}; this.unsubscribes = null;
    this.pending = new Map();
    this.user = null; this.ready = false; this.busy = false; this.status = 'Connecting to Firebase…';
    this.authReady = new Promise(resolve => {
      onAuthStateChanged(this.auth, async user => {
        if (user && user.email?.toLowerCase() === ALLOWED_EMAIL) {
          this.user = {sub:user.uid, name:user.displayName || user.email, email:user.email};
          this.ready = true;
          this.loadBackup();
          this.adopt(this.seed);
          try { await this.sync(); }
          catch (error) { this.status = `${error.message} Your local copy is still available.`; }
        } else {
          if (user) await firebaseSignOut(this.auth);
          this.user = null; this.ready = true; this.deck = {}; this.studies = {};
          this.stopRealtime();
          this.status = user ? `Access is currently limited to ${ALLOWED_EMAIL}.` : 'Sign in to sync your cards and studies.';
        }
        this.emit(); resolve();
      }, error => {this.ready = true; this.status = error.message; this.emit(); resolve();});
    });
  }
  get authorized() { return this.ready && !!this.user; }
  get mode() { return 'firebase'; }
  get busy() { return this._busy || false; }
  set busy(value) { this._busy = value; }
  // True only when the real-time streams are receiving from the server; the
  // first snapshot from Firestore's offline cache reports fromCache and keeps
  // this false so an offline device is visibly out of sync.
  get listening() { return !!this.unsubscribes && this.streams.studies && this.streams.cards; }
  track(path, id) { this.pending.set(`${path}/${id}`, {startedAt:Date.now(), failed:false}); }
  untrack(path, id) { this.pending.delete(`${path}/${id}`); }
  fail(path, id) { const item = this.pending.get(`${path}/${id}`); if (item) item.failed = true; }
  // Which studies carry unsaved or stale-too-long writes, i.e. entries that
  // show the out-of-sync dot with a sync button. `disconnected` means the
  // device cannot stream changes at all, so every study may be behind.
  syncState() {
    const now = Date.now();
    const pendingStudies = [];
    for (const [key, item] of this.pending)
      if (key.startsWith('studies/') && (item.failed || now - item.startedAt > PENDING_GRACE_MS))
        pendingStudies.push(key.slice('studies/'.length));
    return {listening:this.listening, disconnected:!this.listening, pendingStudies, offline:!navigator.onLine};
  }
  emit() { this.onChange(this); }
  backup() {
    try { this.storage.setItem(this.cacheKey, JSON.stringify({version:1, cards:this.deck, studies:this.studies})); this.backupAvailable = true; }
    catch { this.backupAvailable = false; this.status = 'Browser storage is unavailable; keep this page open while Firebase syncs.'; }
  }
  loadBackup() {
    try {
      const cached = JSON.parse(this.storage.getItem(this.cacheKey) || '{}');
      this.deck = mergeDecks(cached.cards || {});
      this.studies = cached.studies && typeof cached.studies === 'object' ? cached.studies : {};
    } catch { this.deck = {}; this.studies = {}; }
  }
  // Merge cards/studies saved anonymously in this browser so the first sync
  // uploads them instead of the local work being lost.
  adopt(seed = null) {
    if (!seed) return;
    ({deck:this.deck, studies:this.studies} = adoptSeed(this.deck, this.studies, seed));
  }
  async signIn(seed = this.seed) {
    await this.authReady;
    if (this.busy) return;
    this.busy = true; this.emit();
    try {
      const provider = new GoogleAuthProvider();
      provider.setCustomParameters({login_hint:ALLOWED_EMAIL, prompt:'select_account'});
      let result;
      try {
        result = await signInWithPopup(this.auth, provider);
      } catch (error) {
        // Installed PWAs and some browsers block popups; a redirect still works.
        if (['auth/popup-blocked', 'auth/popup-closed-by-user', 'auth/cancelled-popup-request', 'auth/operation-not-supported-in-this-environment'].includes(error.code)) {
          this.seed = seed;
          await signInWithRedirect(this.auth, provider);
          return;
        }
        throw error;
      }
      if (result.user.email?.toLowerCase() !== ALLOWED_EMAIL) {
        await firebaseSignOut(this.auth);
        throw new Error(`Only ${ALLOWED_EMAIL} can use Cards and Study right now.`);
      }
      this.user = {sub:result.user.uid, name:result.user.displayName || result.user.email, email:result.user.email};
      this.ready = true;
      this.loadBackup();
      this.adopt(seed);
      this.busy = false;
      await this.sync();
    } finally { this.busy = false; this.emit(); }
  }
  async signOut() {
    this.stopRealtime();
    await firebaseSignOut(this.auth);
    this.user = null; this.deck = {}; this.studies = {}; this.lastVerse = null; this.lastVerseUpdatedAt = 0;
    this.pending = new Map(); this.synced = false; this.status = 'Signed out.'; this.emit();
  }
  // Real-time streams: grades, studies, saved cards and the reading position
  // made on any device appear on all the others within a second. Listeners
  // only pull; uploading stays with the write paths and sync(), so an echo
  // can never bounce writes around.
  startRealtime() {
    if (!this.user) return;
    // Keep streams that already serve the signed-in user running; resubscribing
    // on every sync() would make the out-of-sync dots flicker for nothing.
    if (this.unsubscribes && this.streamUid === this.user.sub) return;
    if (this.unsubscribes) this.stopRealtime();
    this.streamUid = this.user.sub;
    const uid = this.user.sub;
    const studiesCol = collection(this.db, 'users', uid, 'studies');
    const cardsCol = collection(this.db, 'users', uid, 'cards');
    const reading = doc(this.db, 'users', uid, 'metadata', 'reading');
    const failed = scope => () => { if (this.streams[scope]) {this.streams[scope] = false; this.emit();} };
    const unsubscribes = [
      onSnapshot(studiesCol, snapshot => {
        let changed = false;
        for (const change of snapshot.docChanges()) {
          if (change.type === 'removed' && this.studies[change.doc.id] && !this.pending.has(`studies/${change.doc.id}`)) {
            delete this.studies[change.doc.id]; changed = true;
          }
        }
        for (const snapshotDoc of snapshot.docs) {
          if (snapshotDoc.metadata.hasPendingWrites()) continue; // our own write echoing back
          const id = snapshotDoc.id, remote = snapshotDoc.data();
          const local = this.studies[id];
          const merged = mergeStudies(local, remote);
          if (!merged) continue;
          this.studies[id] = merged;
          this.backup();
          // Upload the merge only when this device contributed a newer grade
          // than the cloud copy, or something here never reached the cloud.
          const contributed = local && Object.entries(local.progress || {}).some(([cardId, card]) => {
            const remoteCard = remote.progress?.[cardId];
            return !remoteCard || (Number.isFinite(card.updatedAt) && card.updatedAt > (remoteCard.updatedAt || 0));
          });
          if (this.pending.has(`studies/${id}`) || contributed) {
            void setDoc(doc(this.db, 'users', uid, 'studies', id), merged)
              .then(() => this.untrack('studies', id), () => this.fail('studies', id));
          }
          if (!local || local !== merged) changed = true;
        }
        const streamChanged = !snapshot.metadata.fromCache !== this.streams.studies;
        if (!snapshot.metadata.fromCache) this.streams.studies = true;
        this.synced = this.synced || !snapshot.metadata.fromCache;
        if (changed || streamChanged || !this.synced) this.emit();
      }, failed('studies')),
      onSnapshot(cardsCol, snapshot => {
        let changed = false;
        for (const snapshotDoc of snapshot.docs) {
          if (snapshotDoc.metadata.hasPendingWrites()) continue;
          const card = snapshotDoc.data(), local = this.deck[snapshotDoc.id];
          if (!local || (card.updatedAt || 0) > (local.updatedAt || 0)) {this.deck[snapshotDoc.id] = {...card}; changed = true;}
        }
        if (changed) {this.backup(); this.emit();}
        if (!snapshot.metadata.fromCache) this.streams.cards = true;
        this.synced = this.synced || !snapshot.metadata.fromCache;
      }, failed('cards')),
      onSnapshot(reading, snapshotDoc => {
        if (snapshotDoc.metadata.hasPendingWrites()) return;
        const data = snapshotDoc.data();
        if (data?.lastVerse && (data.updatedAt || 0) > (this.lastVerseUpdatedAt || 0)) {
          this.lastVerse = data.lastVerse; this.lastVerseUpdatedAt = data.updatedAt || 0; this.emit();
        }
      })
    ];
    this.unsubscribes = unsubscribes;
  }
  stopRealtime() {
    for (const unsubscribe of this.unsubscribes || []) try {unsubscribe();} catch { /* already detached */ }
    this.unsubscribes = null; this.streamUid = null;
    this.streams = {studies:false, cards:false};
  }
  async sync() {
    if (!this.authorized || this.busy) return;
    this.busy = true; this.status = 'Syncing cards and studies with Firebase…'; this.emit();
    try {
      const uid = this.user.sub;
      const cardsCol = collection(this.db, 'users', uid, 'cards');
      const studiesCol = collection(this.db, 'users', uid, 'studies');
      const [cardsSnapshot, studiesSnapshot] = await Promise.all([getDocs(cardsCol), getDocs(studiesCol)]);
      const remoteDeck = {}, remoteStudies = {};
      cardsSnapshot.forEach(snapshot => {remoteDeck[snapshot.id] = snapshot.data();});
      studiesSnapshot.forEach(snapshot => {remoteStudies[snapshot.id] = snapshot.data();});
      const localDeck = this.deck, localStudies = {...this.studies};
      this.deck = mergeDecks(this.deck, remoteDeck);
      const pending = [];
      // Cards: upload when this device contributed a newer document, or when a
      // write here never reached the cloud and a retry is due.
      for (const [id, card] of Object.entries(localDeck)) {
        if (!remoteDeck[id] || (card.updatedAt || 0) > (remoteDeck[id].updatedAt || 0) || this.pending.has(`cards/${id}`)) {
          pending.push(setDoc(doc(this.db, 'users', uid, 'cards', id), card)
            .then(() => this.untrack('cards', id), () => this.fail('cards', id)));
        }
      }
      // Studies merge per card grade, so grades made on another device while
      // this one was open are never dropped by a newer whole-document write.
      for (const id of new Set([...Object.keys(this.studies), ...Object.keys(remoteStudies)])) {
        const local = localStudies[id], remote = remoteStudies[id];
        const merged = mergeStudies(local, remote);
        if (merged) this.studies[id] = merged;
        // Upload when this device contributed a newer document, a grade the
        // cloud copy lacks, a fresher grade for a card the cloud already has,
        // or a previously failed write that must reach the cloud.
        const localNewerGrade = local && Object.entries(local.progress || {}).some(([cardId, card]) => {
          const remoteCard = remote?.progress?.[cardId];
          return !remoteCard || (Number.isFinite(card.updatedAt) && card.updatedAt > (remoteCard.updatedAt || 0));
        });
        if (local && (!remote || (local.updatedAt || 0) > (remote.updatedAt || 0) || localNewerGrade || this.pending.has(`studies/${id}`)))
          pending.push(setDoc(doc(this.db, 'users', uid, 'studies', id), merged)
            .then(() => this.untrack('studies', id), () => this.fail('studies', id)));
      }
      const metadata = await getDocs(collection(this.db, 'users', uid, 'metadata'));
      metadata.forEach(item => {const data = item.data(); if (item.id === 'reading' && data.lastVerse) {this.lastVerse = data.lastVerse; this.lastVerseUpdatedAt = data.updatedAt || 0;}});
      if (this.lastVerse) pending.push(setDoc(doc(this.db, 'users', uid, 'metadata', 'reading'), {lastVerse:this.lastVerse, updatedAt:this.lastVerseUpdatedAt})
        .then(() => this.untrack('metadata', 'reading')));
      await Promise.all(pending);
      this.backup(); this.synced = true;
      this.startRealtime(); // attach the live streams (a no-op while they already run)
      this.status = 'Up to date.';
    } catch (error) {
      this.status = `${error.message} ${this.backupAvailable === false ? 'Keep this page open to preserve local changes.' : 'Your browser backup remains available.'}`;
      this.emit();
      throw error;
    } finally { this.busy = false; this.emit(); }
  }
  async write(path, id, data) {
    if (!this.authorized) throw new Error('Sign in with the allowed Google account to save data.');
    this.track(path, id);
    this.busy = true; this.status = 'Saving to Firebase…'; this.emit();
    try {
      await setDoc(doc(this.db, 'users', this.user.sub, path, id), data);
      this.untrack(path, id);
      this.backup(); this.status = 'Up to date.';
    } catch (error) {
      this.fail(path, id);
      this.status = `${error.message} Your browser backup remains available.`;
      this.emit();
      throw error;
    }
    finally {this.busy = false; this.emit();}
  }
  mutate(id, card) { this.deck[id] = card; this.backup(); this.emit(); void this.write('cards', id, card).catch(error => {this.status = error.message; this.emit();}); }
  mutateStudy(id, study) { this.studies[id] = study; this.backup(); this.emit(); void this.write('studies', id, study).catch(error => {this.status = error.message; this.emit();}); }
  setLastVerse(reference) {
    if (!this.authorized || this.lastVerse === reference) return;
    this.lastVerse = reference; this.lastVerseUpdatedAt = Date.now();
    void this.write('metadata', 'reading', {lastVerse:reference, updatedAt:this.lastVerseUpdatedAt}).catch(error => {this.status = error.message; this.emit();});
  }
}
