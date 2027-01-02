import {initializeApp} from 'https://www.gstatic.com/firebasejs/11.10.0/firebase-app.js';
import {getAuth, GoogleAuthProvider, onAuthStateChanged, signInWithPopup, signInWithRedirect, signOut as firebaseSignOut} from 'https://www.gstatic.com/firebasejs/11.10.0/firebase-auth.js';
import {getFirestore, collection, doc, getDocs, setDoc, onSnapshot} from 'https://www.gstatic.com/firebasejs/11.10.0/firebase-firestore.js';
import {mergeDecks, mergeStudies, adoptSeed} from './core.js';

const ALLOWED_EMAIL = 'farazshuja@gmail.com';

export class FirebaseCards {
  constructor({config, storage = localStorage, onChange = () => {}, seed = null}) {
    Object.assign(this, {storage, onChange, seed});
    const app = initializeApp(config);
    this.auth = getAuth(app); this.db = getFirestore(app);
    this.deck = {}; this.studies = {}; this.lastVerse = null; this.lastVerseUpdatedAt = 0; this.synced = false;
    this.streams = {studies:false, cards:false}; this.unsubscribes = null; this.streamUid = null;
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
  get cacheKey() { return this.user ? `qw.firebase.${this.user.sub}` : null; }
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
    this.user = null; this.deck = {}; this.studies = {}; this.lastVerse = null; this.lastVerseUpdatedAt = 0; this.synced = false; this.status = 'Signed out.'; this.emit();
  }
  // Real-time streams: a grade, a saved card or a reading position made on any
  // device reaches the signed-in user's other devices within a second. Grade
  // merges are per card, so progress made in parallel on two devices is kept.
  // Listeners only pull; uploads stay with the write paths and sync(), so an
  // echo of our own write can never bounce writes around.
  startRealtime() {
    if (!this.user) return;
    // Keep streams that already serve the signed-in user running; resubscribing
    // on every sync() would re-render the page for nothing.
    if (this.unsubscribes && this.streamUid === this.user.sub) return;
    if (this.unsubscribes) this.stopRealtime();
    this.streamUid = this.user.sub;
    const uid = this.user.sub;
    const failed = scope => () => { if (this.streams[scope]) {this.streams[scope] = false; this.emit();} };
    this.unsubscribes = [
      onSnapshot(collection(this.db, 'users', uid, 'studies'), snapshot => {
        let changed = false;
        for (const change of snapshot.docChanges()) {
          if (change.type === 'removed' && this.studies[change.doc.id]) {delete this.studies[change.doc.id]; changed = true;}
        }
        for (const snapshotDoc of snapshot.docs) {
          if (snapshotDoc.metadata.hasPendingWrites) continue; // our own write echoing back
          const id = snapshotDoc.id, remote = snapshotDoc.data();
          const local = this.studies[id];
          const merged = mergeStudies(local, remote);
          if (!merged) continue;
          this.studies[id] = merged;
          this.backup();
          // Push the merge back when this device contributed something the
          // cloud copy lacks: a newer document (for example the General card
          // list after hearts were saved here) or a grade the cloud lacks.
          const contributed = local && ((local.updatedAt || 0) > (remote.updatedAt || 0) || Object.entries(local.progress || {}).some(([cardId, card]) => {
            const remoteCard = remote.progress?.[cardId];
            return !remoteCard || (Number.isFinite(card.updatedAt) && card.updatedAt > (remoteCard.updatedAt || 0));
          }));
          if (contributed) void setDoc(doc(this.db, 'users', uid, 'studies', id), merged).catch(() => {this.status = 'A grade could not be uploaded; it stays on this device until the next sync.'; this.emit();});
          if (!local || local !== merged) changed = true;
        }
        if (!snapshot.metadata.fromCache) this.streams.studies = true;
        this.synced = this.synced || !snapshot.metadata.fromCache;
        if (changed) this.emit();
      }, failed('studies')),
      onSnapshot(collection(this.db, 'users', uid, 'cards'), snapshot => {
        let changed = false;
        for (const snapshotDoc of snapshot.docs) {
          if (snapshotDoc.metadata.hasPendingWrites) continue;
          const card = snapshotDoc.data(), local = this.deck[snapshotDoc.id];
          if (!local || (card.updatedAt || 0) > (local.updatedAt || 0)) {this.deck[snapshotDoc.id] = {...card}; changed = true;}
        }
        if (!snapshot.metadata.fromCache) this.streams.cards = true;
        if (changed) {this.backup(); this.emit();}
      }, failed('cards')),
      onSnapshot(doc(this.db, 'users', uid, 'metadata', 'reading'), snapshotDoc => {
        if (snapshotDoc.metadata.hasPendingWrites) return;
        const data = snapshotDoc.data();
        if (data?.lastVerse && (data.updatedAt || 0) > (this.lastVerseUpdatedAt || 0)) {
          this.lastVerse = data.lastVerse; this.lastVerseUpdatedAt = data.updatedAt || 0; this.emit();
        }
      })
    ];
  }
  stopRealtime() {
    for (const unsubscribe of this.unsubscribes || []) try {unsubscribe();} catch { /* already detached */ }
    this.unsubscribes = null; this.streamUid = null; this.streams = {studies:false, cards:false};
  }
  async sync() {
    if (!this.authorized || this.busy) return;
    this.busy = true; this.status = 'Syncing cards and studies with Firebase…'; this.emit();
    try {
      const root = collection(this.db, 'users', this.user.sub, 'cards');
      const studiesRoot = collection(this.db, 'users', this.user.sub, 'studies');
      const [cardsSnapshot, studiesSnapshot] = await Promise.all([getDocs(root), getDocs(studiesRoot)]);
      const remoteDeck = {}, remoteStudies = {};
      cardsSnapshot.forEach(snapshot => {remoteDeck[snapshot.id] = snapshot.data();});
      studiesSnapshot.forEach(snapshot => {remoteStudies[snapshot.id] = snapshot.data();});
      const localDeck = this.deck, localStudies = {...this.studies};
      this.deck = mergeDecks(this.deck, remoteDeck);
      const pending = [];
      for (const [id, card] of Object.entries(localDeck)) if (!remoteDeck[id] || (card.updatedAt || 0) > (remoteDeck[id].updatedAt || 0)) pending.push(setDoc(doc(this.db, 'users', this.user.sub, 'cards', id), card));
      // Studies merge per card grade, so grades made on another device while
      // this one was open are never dropped by a newer whole-document write.
      for (const id of new Set([...Object.keys(this.studies), ...Object.keys(remoteStudies)])) {
        const local = localStudies[id], remote = remoteStudies[id];
        const merged = mergeStudies(local, remote);
        if (merged) this.studies[id] = merged;
        // Upload when this device contributed a newer document, a grade the
        // cloud copy lacks, or a fresher grade for a card the cloud already has.
        const localNewerGrade = local && Object.entries(local.progress || {}).some(([cardId, card]) => {
          const remoteCard = remote?.progress?.[cardId];
          return !remoteCard || (Number.isFinite(card.updatedAt) && card.updatedAt > (remoteCard.updatedAt || 0));
        });
        if (local && (!remote || (local.updatedAt || 0) > (remote.updatedAt || 0) || localNewerGrade))
          pending.push(setDoc(doc(this.db, 'users', this.user.sub, 'studies', id), merged));
      }
      const metadata = await getDocs(collection(this.db, 'users', this.user.sub, 'metadata'));
      metadata.forEach(item => {const data = item.data(); if (item.id === 'reading' && data.lastVerse) {this.lastVerse = data.lastVerse; this.lastVerseUpdatedAt = data.updatedAt || 0;}});
      if (this.lastVerse) pending.push(setDoc(doc(this.db, 'users', this.user.sub, 'metadata', 'reading'), {lastVerse:this.lastVerse, updatedAt:this.lastVerseUpdatedAt}));
      await Promise.all(pending);
      this.backup(); this.synced = true; this.status = 'Up to date.';
    } catch (error) {
      this.status = `${error.message} ${this.backupAvailable === false ? 'Keep this page open to preserve local changes.' : 'Your browser backup remains available.'}`;
      throw error;
    } finally { this.busy = false; this.startRealtime(); this.emit(); }
  }
  // REST API (see scripts/api.mjs): ids of this user's Firebase cards that
  // have no markdown_ur_cl value, compared with entries.json.
  async cardsWithoutMarkdownUrCl() {
    const user = this.auth?.currentUser;
    if (!user) throw new Error('Sign in with Google to read the Firebase cards.');
    const token = await user.getIdToken();
    const response = await fetch('/api/cards-without-markdown-ur-cl', {headers: {Authorization: `Bearer ${token}`}});
    if (!response.ok) throw new Error(`The cards API failed (HTTP ${response.status}).`);
    return response.json();
  }
  async write(path, id, data) {
    if (!this.authorized) throw new Error('Sign in with the allowed Google account to save data.');
    this.busy = true; this.status = 'Saving to Firebase…'; this.emit();
    try {
      await setDoc(doc(this.db, 'users', this.user.sub, path, id), data);
      this.backup(); this.status = 'Up to date.';
    } catch (error) { this.status = `${error.message} Your browser backup remains available.`; throw error; }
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
