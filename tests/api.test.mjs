import test from 'node:test';
import assert from 'node:assert/strict';
import {uidFromToken, missingMarkdownUrClIds} from '../scripts/api.mjs';

const b64url = obj => Buffer.from(JSON.stringify(obj)).toString('base64url');

test('uidFromToken reads the uid from a Firebase ID token', () => {
  const token = ['header', b64url({uid:'user-1', email:'farazshuja@gmail.com'}), 'signature'].join('.');
  assert.equal(uidFromToken(token), 'user-1');
  // Real Firebase ID tokens carry the uid in the sub claim.
  const subToken = ['header', b64url({sub:'user-2'}), 'signature'].join('.');
  assert.equal(uidFromToken(subToken), 'user-2');
  assert.equal(uidFromToken('not-a-token'), null);
});

test('missingMarkdownUrClIds compares Firebase cards with entries.json', () => {
  const entries = [
    {id:'a', markdown_ur:'x'},
    {id:'b', markdown_ur:'x', markdown_ur_cl:'cl'},
    {id:'c', markdown_ur:'x'}
  ];
  const cards = [
    {id:'a', markdown_ur_cl:''},        // the entries.json entry also lacks cl -> missing
    {id:'b', markdown_ur_cl:''},        // the entries.json entry has cl -> not missing
    {id:'c', markdown_ur_cl:'cl value'},// the card has cl -> not missing
    {id:'d'},                          // unknown to entries.json -> missing
    {id:'e', deleted:true}             // deleted cards are skipped
  ];
  assert.deepEqual(missingMarkdownUrClIds(cards, entries), ['a', 'd']);
});
