#!/usr/bin/env node
// SPDX-License-Identifier: MIT
// Test vectors for the `add` command of the `contacts` extension (extensions/contacts.md, "add").
// Uses only Node 22 built-ins. Run: node test-vectors/generate-contacts-add.mjs
// Writes test-vectors/contacts-add-v1.json next to this file.
//
// checkAdd and AddressBook below are a reference implementation of the rules. The generator
// asserts that every vector gets the outcome it is written for, and that every refused vector
// breaks exactly the rule it names.

import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import assert from 'node:assert/strict';

const here = dirname(fileURLToPath(import.meta.url));
const chars = (s) => [...s].length; // Unicode code points
const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const has = (o, k) => Object.hasOwn(o, k);

// --- the rules ------------------------------------------------------------------------
const ID = /^[A-Za-z0-9_-]{1,64}$/;
const CONTROL = /[\p{Cc}\p{Zl}\p{Zp}]/u;
const KEY = /^[a-z][a-z0-9-]{0,39}$/;
const FIELD_NAMES = ['name', 'organization', 'title', 'street', 'postalCode', 'city', 'region', 'country', 'email', 'phone'];
// HTML's "valid e-mail address", as for the `email` field of a form template.
const EMAIL = /^[a-zA-Z0-9.!#$%&'*+/=?^_`{|}~-]+@[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?(?:\.[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?)*$/;
// The countries of form-templates-v1.json: one list for both.
const templates = JSON.parse(readFileSync(join(here, 'form-templates-v1.json'), 'utf8'));
const COUNTRIES = new Set([...templates.countries.officiallyAssigned, ...templates.countries.alsoAccepted]);
assert.equal(COUNTRIES.size, 250);

const LIMIT = { name: 200, givenName: 100, familyName: 100, organization: 100, title: 100, street: 200, postalCode: 20, city: 100, region: 100, email: 254, phone: 40, extraLabel: 60, extraValue: 200 };
const MAX_ENTRIES = 5;
const MAX_EXTRAS = 10;
const LABELS = { addresses: ['work', 'home', 'other'], emails: ['work', 'home', 'other'], phones: ['work', 'mobile', 'home', 'other'] };
const CARD_MEMBERS = ['name', 'givenName', 'familyName', 'organization', 'title', 'addresses', 'emails', 'phones', 'extras'];
const ADDRESS_MEMBERS = ['label', 'street', 'postalCode', 'city', 'region', 'country'];

class Refused extends Error {
  constructor(rule, at) {
    super(rule);
    this.rule = rule;
    this.at = at;
  }
}
const fail = (rule, at) => {
  throw new Refused(rule, at);
};

function members(obj, at, allowed, required = []) {
  if (!isObject(obj)) fail('wrong-type', at);
  for (const k of Object.keys(obj)) if (!allowed.includes(k)) fail('unknown-member', `${at}/${k}`);
  for (const k of required) if (!has(obj, k)) fail('missing-member', `${at}/${k}`);
}

/** A string member: absent, or trimmed text within `max`; empty or white space only counts as absent. */
function string(obj, key, at, max) {
  if (!has(obj, key)) return undefined;
  const v = obj[key];
  if (typeof v !== 'string') fail('wrong-type', `${at}/${key}`);
  if (!v.isWellFormed()) fail('string-lone-surrogate', `${at}/${key}`);
  if (CONTROL.test(v)) fail('string-control-character', `${at}/${key}`);
  const s = v.trim().normalize('NFC');
  if (s === '') return undefined;
  if (chars(s) > max) fail('string-too-long', `${at}/${key}`);
  return s;
}

function list(card, key, max) {
  if (!has(card, key)) return [];
  const v = card[key];
  if (!Array.isArray(v)) fail('wrong-type', `/card/${key}`);
  if (v.length > max) fail('too-many-entries', `/card/${key}`);
  return v;
}

function label(entry, at, kind) {
  const l = string(entry, 'label', at, 100);
  if (l === undefined) fail('label-missing', `${at}/label`);
  if (!LABELS[kind].includes(l)) fail('label-unknown', `${at}/label`);
  return l;
}

/** The arguments of `add`, as a provider checks them; returns the card it would keep (no ref, no mark). */
function checkAdd(args) {
  members(args, '', ['id', 'card'], ['id', 'card']);
  if (typeof args.id !== 'string' || !ID.test(args.id)) fail('id-invalid', '/id');
  const card = args.card;
  members(card, '/card', CARD_MEMBERS);
  const out = {};
  for (const key of ['name', 'givenName', 'familyName', 'organization', 'title']) {
    const s = string(card, key, '/card', LIMIT[key]);
    if (s !== undefined) out[key] = s;
  }
  if (!out.name && !out.givenName && !out.familyName && !out.organization) fail('card-without-name', '/card');
  if (!out.name && (out.givenName || out.familyName)) out.name = [out.givenName, out.familyName].filter(Boolean).join(' ');

  out.addresses = list(card, 'addresses', MAX_ENTRIES).map((a, i) => {
    const at = `/card/addresses/${i}`;
    members(a, at, ADDRESS_MEMBERS);
    const kept = { label: label(a, at, 'addresses') };
    for (const key of ['street', 'postalCode', 'city', 'region']) {
      const s = string(a, key, at, LIMIT[key]);
      if (s !== undefined) kept[key] = s;
    }
    const country = string(a, 'country', at, 100);
    if (country !== undefined && !COUNTRIES.has(country)) fail('value-not-a-country', `${at}/country`);
    if (country !== undefined) kept.country = country;
    if (Object.keys(kept).length === 1) fail('address-empty', at);
    return kept;
  });
  for (const [kind, max] of [['emails', LIMIT.email], ['phones', LIMIT.phone]]) {
    out[kind] = list(card, kind, MAX_ENTRIES).map((e, i) => {
      const at = `/card/${kind}/${i}`;
      members(e, at, ['label', 'value']);
      const l = label(e, at, kind);
      const value = string(e, 'value', at, max);
      if (value === undefined) fail('value-missing', `${at}/value`);
      if (kind === 'emails' && !EMAIL.test(value)) fail('value-not-an-email', `${at}/value`);
      return { label: l, value };
    });
  }
  const keys = new Set();
  out.extras = list(card, 'extras', MAX_EXTRAS).map((x, i) => {
    const at = `/card/extras/${i}`;
    members(x, at, ['key', 'value', 'label'], ['key']);
    if (typeof x.key !== 'string' || !KEY.test(x.key) || FIELD_NAMES.includes(x.key)) fail('extra-key-invalid', `${at}/key`);
    if (keys.has(x.key)) fail('extra-key-twice', `${at}/key`);
    keys.add(x.key);
    const value = string(x, 'value', at, LIMIT.extraValue);
    if (value === undefined) fail('value-missing', `${at}/value`);
    const l = string(x, 'label', at, LIMIT.extraLabel);
    return { key: x.key, value, ...(l !== undefined ? { label: l } : {}) };
  });
  return out;
}

const outcome = (args) => {
  try {
    return { ok: true, card: checkAdd(args) };
  } catch (e) {
    if (e instanceof Refused) return { ok: false, rule: e.rule, at: e.at };
    throw e;
  }
};

/** One consumer's view of an address book: the ids it added, and the limit per hour. */
class AddressBook {
  constructor(limitPerHour) {
    this.limit = limitPerHour;
    this.cards = [];
    this.ids = new Map(); // id → index of the card it added
    this.addedThisHour = 0;
  }
  add(args) {
    const checked = outcome(args);
    if (!checked.ok) return { refused: 'card-invalid', at: checked.at };
    if (this.ids.has(args.id)) return { card: this.ids.get(args.id) };
    if (this.addedThisHour >= this.limit) return { refused: 'too-many-cards' };
    this.cards.push(checked.card);
    this.addedThisHour++;
    this.ids.set(args.id, this.cards.length - 1);
    return { card: this.cards.length - 1 };
  }
}

// --- cards -----------------------------------------------------------------------------
const MINIMAL = { id: 'c-1', card: { name: 'Erika Mustermann' } };
const FULL = {
  id: 'c-2026-0042',
  card: {
    name: 'Max Mustermann',
    givenName: 'Max',
    familyName: 'Mustermann',
    organization: 'Muster & Co. KG',
    title: 'Buyer',
    addresses: [
      { label: 'work', street: 'Beispielweg 7', postalCode: '54321', city: 'Beispielhausen', region: 'Musterland', country: 'DE' },
      { label: 'home', city: 'Musterstadt' },
    ],
    emails: [{ label: 'work', value: 'max.mustermann@example.org' }],
    phones: [{ label: 'mobile', value: '+49 170 0000000' }],
    extras: [
      { key: 'customer-number', label: 'Customer number', value: '10042' },
      { key: 'department', value: 'Purchasing' },
    ],
  },
};
const variant = (base, change) => {
  const v = structuredClone(base);
  change(v);
  return v;
};
const ASTRAL = '\u{1D11E}'; // one code point, two UTF-16 code units

const cards = [];
function vector(name, description, args, expected) {
  assert.ok(!cards.some((it) => it.name === name), `${name}: a second vector of that name`);
  const got = outcome(args);
  if (expected.rule) {
    assert.equal(got.ok, false, `${name}: should be refused`);
    assert.equal(got.rule, expected.rule, `${name}: refused for ${got.rule} at ${got.at}, not ${expected.rule}`);
    cards.push({ name, description, args, expected: 'refused', rule: got.rule, at: got.at, ...(got.at.startsWith('/card') ? { reason: 'card-invalid' } : {}) });
  } else {
    assert.equal(got.ok, true, `${name}: refused for ${got.rule} at ${got.at}`);
    if (expected.cardName !== undefined) assert.equal(got.card.name, expected.cardName, `${name}: the card's name`);
    cards.push({ name, description, args, expected: 'accepted', ...(expected.cardName !== undefined ? { cardName: expected.cardName } : {}) });
  }
}
const accepted = (name, description, args, extra = {}) => vector(name, description, args, extra);
const refused = (name, description, rule, args) => vector(name, description, args, { rule });

accepted('minimal', 'A name and nothing else.', MINIMAL);
accepted('full', 'Every member of the card, two addresses, two extra fields, one without a label.', FULL);
accepted('organization-only', 'An organization without a name.', { id: 'c-2', card: { organization: 'Beispiel GmbH' } });
accepted('name-from-parts', 'Given and family name without a name: the name is made from them.',
  { id: 'c-3', card: { givenName: 'Max', familyName: 'Mustermann' } }, { cardName: 'Max Mustermann' });
accepted('family-name-only', 'A family name alone is a name.', { id: 'c-4', card: { familyName: 'Mustermann' } }, { cardName: 'Mustermann' });
accepted('empty-strings-absent', 'Empty and blank optional strings count as absent; the organization still names the card.',
  { id: 'c-5', card: { name: '  ', title: '', organization: 'Beispiel GmbH', addresses: [{ label: 'work', city: 'Musterstadt', region: '' }] } });
accepted('trimmed', 'Values are trimmed before their limits are checked: 100 characters and spaces around them.',
  { id: 'c-6', card: { organization: `  ${'O'.repeat(100)}  ` } });
accepted('astral-at-limit', '100 characters outside the BMP (200 UTF-16 code units) for a 100-character member.',
  { id: 'c-7', card: { organization: ASTRAL.repeat(100) } });
accepted('id-64', 'An id of 64 characters, all of the allowed kinds.', variant(MINIMAL, (v) => { v.id = `${'A'.repeat(30)}${'z'.repeat(30)}09_-`; }));
accepted('id-uuid', 'A UUID is an id.', variant(MINIMAL, (v) => { v.id = '0f8fad5b-d9cb-469f-a165-70867728950e'; }));
accepted('five-of-each', 'Five addresses, five e-mail addresses, five phone numbers, ten extra fields.', {
  id: 'c-8',
  card: {
    name: 'Erika Mustermann',
    addresses: Array.from({ length: 5 }, (_, i) => ({ label: 'other', city: `Musterstadt ${i + 1}` })),
    emails: Array.from({ length: 5 }, (_, i) => ({ label: 'other', value: `erika${i + 1}@example.org` })),
    phones: Array.from({ length: 5 }, (_, i) => ({ label: 'other', value: `+49 123 45678${i}` })),
    extras: Array.from({ length: 10 }, (_, i) => ({ key: `extra-${i + 1}`, value: `${i + 1}` })),
  },
});
accepted('country-xk', 'XK, not officially assigned, but accepted.', variant(FULL, (v) => { v.card.addresses[0].country = 'XK'; }));
accepted('email-without-dot', 'A domain without a dot: HTML\'s rule accepts it.', variant(FULL, (v) => { v.card.emails[0].value = 'max@localhost'; }));

refused('not-an-object', 'The arguments are a list.', 'wrong-type', [MINIMAL]);
refused('id-missing', 'No id.', 'missing-member', { card: { name: 'Erika Mustermann' } });
refused('card-missing', 'No card.', 'missing-member', { id: 'c-1' });
refused('member-beside-card', 'A ref beside the card.', 'unknown-member', variant(MINIMAL, (v) => { v.ref = 'k2v8d3f1q9'; }));
refused('id-65', 'An id of 65 characters.', 'id-invalid', variant(MINIMAL, (v) => { v.id = 'a'.repeat(65); }));
refused('id-empty', 'An empty id.', 'id-invalid', variant(MINIMAL, (v) => { v.id = ''; }));
refused('id-dot', 'A dot in the id.', 'id-invalid', variant(MINIMAL, (v) => { v.id = 'c.1'; }));
refused('id-number', 'An id as a JSON number.', 'id-invalid', variant(MINIMAL, (v) => { v.id = 42; }));
refused('card-ref', 'The card carries a ref.', 'unknown-member', variant(MINIMAL, (v) => { v.card.ref = 'k2v8d3f1q9'; }));
refused('card-truncated', 'The card carries truncated.', 'unknown-member', variant(MINIMAL, (v) => { v.card.truncated = true; }));
refused('card-apps', 'The card carries apps, which only its owner sets.', 'unknown-member', variant(MINIMAL, (v) => { v.card.apps = [{ link: 'web+ucep:peer?v=1&peer=12D3KooWNwxuvbxdgRfVHKgGBXjfEc6VMVT2pKZoKzsqAvNT5jie&ext=invoice', label: 'Invoices' }]; }));
refused('card-unknown-member', 'A member The card does not list.', 'unknown-member', variant(MINIMAL, (v) => { v.card.birthday = '1970-01-01'; }));
refused('card-without-name', 'Only an e-mail address.', 'card-without-name', { id: 'c-1', card: { emails: [{ label: 'work', value: 'erika@example.org' }] } });
refused('card-blank-names', 'Name and organization of white space only.', 'card-without-name', { id: 'c-1', card: { name: ' ', organization: ' ' } });
refused('name-201', 'A name of 201 characters.', 'string-too-long', { id: 'c-1', card: { name: 'N'.repeat(201) } });
refused('organization-astral-101', '101 characters outside the BMP.', 'string-too-long', { id: 'c-1', card: { organization: ASTRAL.repeat(101) } });
refused('postal-code-21', 'A postal code of 21 characters.', 'string-too-long', variant(FULL, (v) => { v.card.addresses[0].postalCode = '1'.repeat(21); }));
refused('phone-41', 'A phone number of 41 characters.', 'string-too-long', variant(FULL, (v) => { v.card.phones[0].value = '1'.repeat(41); }));
refused('extra-value-201', 'An extra field of 201 characters.', 'string-too-long', variant(FULL, (v) => { v.card.extras[0].value = 'x'.repeat(201); }));
refused('extra-label-61', 'An extra field\'s label of 61 characters.', 'string-too-long', variant(FULL, (v) => { v.card.extras[0].label = 'l'.repeat(61); }));
refused('line-feed', 'A line feed in the street.', 'string-control-character', variant(FULL, (v) => { v.card.addresses[0].street = 'Beispielweg 7\nHinterhaus'; }));
refused('line-separator', 'U+2028 in the name.', 'string-control-character', variant(MINIMAL, (v) => { v.card.name = 'Erika Mustermann'; }));
refused('lone-surrogate', 'A lone surrogate in the title.', 'string-lone-surrogate', variant(FULL, (v) => { v.card.title = 'Buyer \ud800'; }));
refused('name-number', 'A name as a JSON number.', 'wrong-type', variant(MINIMAL, (v) => { v.card.name = 42; }));
refused('emails-object', 'emails as an object, not a list.', 'wrong-type', variant(FULL, (v) => { v.card.emails = { label: 'work', value: 'max@example.org' }; }));
refused('six-addresses', 'Six addresses.', 'too-many-entries', variant(FULL, (v) => { v.card.addresses = Array.from({ length: 6 }, () => ({ label: 'work', city: 'Musterstadt' })); }));
refused('eleven-extras', 'Eleven extra fields.', 'too-many-entries', variant(FULL, (v) => { v.card.extras = Array.from({ length: 11 }, (_, i) => ({ key: `extra-${i + 1}`, value: 'x' })); }));
refused('address-label-only', 'An address with nothing besides its label.', 'address-empty', variant(FULL, (v) => { v.card.addresses[1] = { label: 'home' }; }));
refused('address-blank', 'An address whose only field is blank.', 'address-empty', variant(FULL, (v) => { v.card.addresses[1] = { label: 'home', city: '  ' }; }));
refused('address-unknown-member', 'A house number apart from the street.', 'unknown-member', variant(FULL, (v) => { v.card.addresses[0].houseNumber = '7'; }));
refused('label-missing', 'An e-mail address without a label.', 'label-missing', variant(FULL, (v) => { delete v.card.emails[0].label; }));
refused('label-mobile-email', 'mobile is a label of phone numbers only.', 'label-unknown', variant(FULL, (v) => { v.card.emails[0].label = 'mobile'; }));
refused('label-upper-case', 'Work, not work.', 'label-unknown', variant(FULL, (v) => { v.card.addresses[0].label = 'Work'; }));
refused('email-no-value', 'An e-mail address without a value.', 'value-missing', variant(FULL, (v) => { delete v.card.emails[0].value; }));
refused('phone-blank', 'A phone number of white space.', 'value-missing', variant(FULL, (v) => { v.card.phones[0].value = '   '; }));
refused('email-no-domain', 'An e-mail address without a domain.', 'value-not-an-email', variant(FULL, (v) => { v.card.emails[0].value = 'max@'; }));
refused('country-lower-case', 'A country code in lower case.', 'value-not-a-country', variant(FULL, (v) => { v.card.addresses[0].country = 'de'; }));
refused('country-name', 'A country name instead of a code.', 'value-not-a-country', variant(FULL, (v) => { v.card.addresses[0].country = 'Germany'; }));
refused('country-user-assigned', 'ZZ, a user-assigned code.', 'value-not-a-country', variant(FULL, (v) => { v.card.addresses[0].country = 'ZZ'; }));
refused('extra-key-upper-case', 'An extra key with a capital letter.', 'extra-key-invalid', variant(FULL, (v) => { v.card.extras[0].key = 'Customer-number'; }));
refused('extra-key-field-name', 'An extra key that names a field of the card.', 'extra-key-invalid', variant(FULL, (v) => { v.card.extras[0].key = 'email'; }));
refused('extra-key-41', 'An extra key of 41 characters.', 'extra-key-invalid', variant(FULL, (v) => { v.card.extras[0].key = `k${'a'.repeat(40)}`; }));
refused('extra-key-twice', 'Two extra fields with one key.', 'extra-key-twice', variant(FULL, (v) => { v.card.extras[1].key = 'customer-number'; }));
refused('extra-no-value', 'An extra field without a value.', 'value-missing', variant(FULL, (v) => { delete v.card.extras[1].value; }));
refused('extra-unknown-member', 'An extra field with a kind, which belongs to templates.', 'unknown-member', variant(FULL, (v) => { v.card.extras[0].kind = 'text'; }));

// --- sequences: one consumer adding, in one hour ---------------------------------------------
// Each step says what the address book answers: `added` (a new card), `same-as` (the card of
// an earlier step, by its index: nothing added), or the refusal.
const sequences = [];
function sequence(name, description, limitPerHour, steps) {
  const book = new AddressBook(limitPerHour);
  const answers = steps.map((args) => book.add(args));
  const expected = answers.map((a, i) => {
    if (a.refused) return { refused: a.refused };
    const first = answers.findIndex((b) => b.card === a.card);
    return first === i ? { added: true } : { sameAs: first };
  });
  sequences.push({ name, description, limitPerHour, steps: steps.map((args, i) => ({ args, expected: expected[i] })), cards: book.cards.length });
  return expected;
}
const card = (id, name) => ({ id, card: { name } });

let e = sequence('sent-again', 'The same card sent twice, after a lost answer: one card.', 100, [card('c-1', 'Erika Mustermann'), card('c-1', 'Erika Mustermann')]);
assert.deepEqual(e, [{ added: true }, { sameAs: 0 }]);
e = sequence('same-id-other-card', 'A known id with another card: the earlier card\'s ref, nothing added, nothing changed.', 100,
  [card('c-1', 'Erika Mustermann'), card('c-1', 'Max Mustermann')]);
assert.deepEqual(e, [{ added: true }, { sameAs: 0 }]);
e = sequence('same-name-two-ids', 'Two ids, one name: two cards. The address book never merges, and never says a contact exists.', 100,
  [card('c-1', 'Erika Mustermann'), card('c-2', 'Erika Mustermann')]);
assert.deepEqual(e, [{ added: true }, { added: true }]);
e = sequence('limit', 'With a limit of 3 an hour: the fourth new card is refused; a known id is still answered and does not count.', 3,
  [card('c-1', 'A'), card('c-2', 'B'), card('c-3', 'C'), card('c-4', 'D'), card('c-2', 'B')]);
assert.deepEqual(e, [{ added: true }, { added: true }, { added: true }, { refused: 'too-many-cards' }, { sameAs: 1 }]);
e = sequence('refused-not-remembered', 'A refused card leaves its id unused: sent again fixed, it is added.', 100,
  [{ id: 'c-1', card: { name: 'Erika', emails: [{ label: 'work', value: 'erika@' }] } }, { id: 'c-1', card: { name: 'Erika', emails: [{ label: 'work', value: 'erika@example.org' }] } }]);
assert.deepEqual(e, [{ refused: 'card-invalid' }, { added: true }]);

// --- output ---------------------------------------------------------------------------
const out = {
  version: 'contacts-add-v1',
  spec: 'extensions/contacts.md#add-scope-contactscardcreate-idempotent',
  countries: 'the countries of form-templates-v1.json',
  cards,
  sequences,
};
const target = join(here, 'contacts-add-v1.json');
writeFileSync(target, JSON.stringify(out, null, 2) + '\n');
console.log(`wrote ${target}: ${cards.length} cards, ${sequences.length} sequences`);
