#!/usr/bin/env node
// SPDX-License-Identifier: MIT
// Test vectors for the form templates of the `contacts` extension (extensions/contacts.md, "Form templates").
// Uses only Node 22 built-ins. Run: node test-vectors/generate-form-templates.mjs
// Writes test-vectors/form-templates-v1.json next to this file.
//
// The checks below (readFile, checkCid, checkTemplate, checkValues, renderIntro) are a reference
// implementation of the rules. The generator asserts that every vector gets the outcome it is
// written for, and that every refused vector breaks exactly the rule it names.

import { createHash } from 'node:crypto';
import { writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import assert from 'node:assert/strict';

const sha256 = (bytes) => createHash('sha256').update(bytes).digest();
const sha512 = (bytes) => createHash('sha512').update(bytes).digest();
const utf8 = (s) => Buffer.from(s, 'utf8');
const chars = (s) => [...s].length; // Unicode code points
const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const has = (o, k) => Object.hasOwn(o, k);

// --- multibase, varint, CID ---------------------------------------------------------
const B32 = 'abcdefghijklmnopqrstuvwxyz234567';
function base32(bytes) {
  let bits = 0;
  let value = 0;
  let out = '';
  for (const b of bytes) {
    value = ((value << 8) | b) & 0xffff;
    bits += 8;
    while (bits >= 5) {
      out += B32[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) out += B32[(value << (5 - bits)) & 31];
  return out;
}
function base32Decode(s) {
  let bits = 0;
  let value = 0;
  const out = [];
  for (const c of s) {
    const i = B32.indexOf(c);
    if (i < 0) return null;
    value = ((value << 5) | i) & 0xffff;
    bits += 5;
    if (bits >= 8) {
      out.push((value >>> (bits - 8)) & 0xff);
      bits -= 8;
    }
  }
  return Buffer.from(out);
}
const B58 = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';
function base58btc(bytes) {
  let zeros = 0;
  while (zeros < bytes.length && bytes[zeros] === 0) zeros++;
  let n = 0n;
  for (const b of bytes) n = (n << 8n) | BigInt(b);
  let out = '';
  while (n > 0n) {
    out = B58[Number(n % 58n)] + out;
    n /= 58n;
  }
  return '1'.repeat(zeros) + out;
}
function varint(n) {
  const out = [];
  while (n >= 0x80) {
    out.push((n & 0x7f) | 0x80);
    n >>>= 7;
  }
  out.push(n);
  return Buffer.from(out);
}
function readVarint(buf, offset) {
  let n = 0;
  let shift = 0;
  for (let i = offset; i < buf.length; i++) {
    n += (buf[i] & 0x7f) * 2 ** shift;
    if (!(buf[i] & 0x80)) return { value: n, next: i + 1 };
    shift += 7;
    if (shift > 49) return null;
  }
  return null;
}

const CODEC = { raw: 0x55, json: 0x0200, 'dag-pb': 0x70 };
const HASH = { 'sha2-256': [0x12, sha256], 'sha2-512': [0x13, sha512] };
const multihash = (hashName, bytes) => {
  const [code, fn] = HASH[hashName];
  const digest = fn(bytes);
  return Buffer.concat([varint(code), varint(digest.length), digest]);
};
const cidV1Bytes = (codec, hashName, bytes) => Buffer.concat([varint(1), varint(CODEC[codec]), multihash(hashName, bytes)]);
const cidV1 = (codec, bytes, hashName = 'sha2-256') => 'b' + base32(cidV1Bytes(codec, hashName, bytes));

// --- the rules ------------------------------------------------------------------------
const MAX_FILE = 32 * 1024;
const LANG = /^[a-z]{2,3}(?:-[A-Z][a-z]{3})?(?:-(?:[A-Z]{2}|[0-9]{3}))?$/;
const CONTROL = /[\p{Cc}\p{Zl}\p{Zp}]/u;
const FIELDS = ['name', 'organization', 'title', 'street', 'postalCode', 'city', 'region', 'country', 'email', 'phone'];
const FIELD_LIMIT = { name: 200, organization: 100, title: 100, street: 200, postalCode: 20, city: 100, region: 100, email: 254, phone: 40 };
const FONTS = ['sans-serif', 'serif', 'rounded', 'monospace'];
const KEY = /^[a-z][a-z0-9-]{0,39}$/;
const HEX = /^#[0-9a-fA-F]{6}$/;
// HTML's "valid e-mail address", which <input type="email"> checks.
const EMAIL = /^[a-zA-Z0-9.!#$%&'*+/=?^_`{|}~-]+@[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?(?:\.[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?)*$/;

// ISO 3166-1 alpha-2, officially assigned: tzdata iso3166.tab (public domain), current as of ISO/TC 46 N1127 (2024-02-29).
const OFFICIALLY_ASSIGNED = (
  'AD AE AF AG AI AL AM AO AQ AR AS AT AU AW AX AZ BA BB BD BE BF BG BH BI BJ BL BM BN BO BQ BR BS BT BV BW BY BZ CA CC CD ' +
  'CF CG CH CI CK CL CM CN CO CR CU CV CW CX CY CZ DE DJ DK DM DO DZ EC EE EG EH ER ES ET FI FJ FK FM FO FR GA GB GD GE GF ' +
  'GG GH GI GL GM GN GP GQ GR GS GT GU GW GY HK HM HN HR HT HU ID IE IL IM IN IO IQ IR IS IT JE JM JO JP KE KG KH KI KM KN ' +
  'KP KR KW KY KZ LA LB LC LI LK LR LS LT LU LV LY MA MC MD ME MF MG MH MK ML MM MN MO MP MQ MR MS MT MU MV MW MX MY MZ NA ' +
  'NC NE NF NG NI NL NO NP NR NU NZ OM PA PE PF PG PH PK PL PM PN PR PS PT PW PY QA RE RO RS RU RW SA SB SC SD SE SG SH SI ' +
  'SJ SK SL SM SN SO SR SS ST SV SX SY SZ TC TD TF TG TH TJ TK TL TM TN TO TR TT TV TW TZ UA UG UM US UY UZ VA VC VE VG VI ' +
  'VN VU WF WS YE YT ZA ZM ZW'
).split(' ');
assert.equal(OFFICIALLY_ASSIGNED.length, 249);
const ALSO_ACCEPTED = ['XK'];
const COUNTRIES = new Set([...OFFICIALLY_ASSIGNED, ...ALSO_ACCEPTED]);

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
const outcome = (run) => {
  try {
    return { ok: true, ...run() };
  } catch (e) {
    if (e instanceof Refused) return { ok: false, rule: e.rule, at: e.at };
    throw e;
  }
};

/** The bytes of a fetched block, as a provider reads them: size, UTF-8 without BOM, JSON. */
function readFile(bytes) {
  return outcome(() => {
    if (bytes.length > MAX_FILE) fail('file-too-large', '');
    let text;
    try {
      text = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes);
    } catch {
      fail('file-not-utf8', '');
    }
    if (text.startsWith('﻿')) fail('file-byte-order-mark', '');
    try {
      return { value: JSON.parse(text) };
    } catch {
      fail('file-not-json', '');
    }
  });
}

/** A `template` argument against the block it names. */
function checkCid(cid, block) {
  return outcome(() => {
    if (typeof cid !== 'string') fail('cid-not-base32', '');
    if (/^Qm[1-9A-HJ-NP-Za-km-z]{44}$/.test(cid)) fail('cid-version', '');
    if (!/^b[a-z2-7]+$/.test(cid)) fail('cid-not-base32', '');
    const bytes = base32Decode(cid.slice(1));
    const version = readVarint(bytes, 0);
    if (!version || version.value !== 1) fail('cid-version', '');
    const codec = readVarint(bytes, version.next);
    if (!codec || (codec.value !== CODEC.json && codec.value !== CODEC.raw)) fail('cid-codec', '');
    const hash = readVarint(bytes, codec.next);
    const length = hash && readVarint(bytes, hash.next);
    if (!hash || hash.value !== 0x12 || !length || length.value !== 32 || bytes.length !== length.next + 32) fail('cid-hash', '');
    if (!bytes.subarray(length.next).equals(sha256(block))) fail('cid-mismatch', '');
    return {};
  });
}

function members(obj, at, required, optional = []) {
  if (!isObject(obj)) fail('wrong-type', at);
  for (const k of Object.keys(obj)) if (!required.includes(k) && !optional.includes(k)) fail('unknown-member', `${at}/${k}`);
  for (const k of required) if (!has(obj, k)) fail('missing-member', `${at}/${k}`);
}

function string(s, at, max) {
  if (typeof s !== 'string') fail('wrong-type', at);
  if (!s.isWellFormed()) fail('string-lone-surrogate', at);
  if (CONTROL.test(s)) fail('string-control-character', at);
  const trimmed = s.trim();
  if (trimmed === '') fail('string-empty', at);
  if (chars(trimmed) > max) fail('string-too-long', at);
}

function text(obj, at, max, lang) {
  if (!isObject(obj)) fail('wrong-type', at);
  const tags = Object.keys(obj);
  if (tags.length > 10) fail('text-too-many-languages', at);
  for (const tag of tags) {
    if (!LANG.test(tag)) fail('language-tag-malformed', `${at}/${tag}`);
    string(obj[tag], `${at}/${tag}`, max);
  }
  if (!has(obj, lang)) fail('text-missing-default-language', at);
}

function compiles(pattern) {
  // As HTML's pattern attribute: the pattern must compile on its own, then anchored.
  try {
    new RegExp(pattern, 'v');
    new RegExp(`^(?:${pattern})$`, 'v');
    return true;
  } catch {
    return false;
  }
}

function url(u, at) {
  string(u, at, 200);
  let parsed;
  try {
    parsed = new URL(u);
  } catch {
    fail('url-malformed', at);
  }
  if (parsed.protocol !== 'https:') fail('url-not-https', at);
  if (parsed.hostname === '') fail('url-malformed', at);
  if (parsed.username !== '' || parsed.password !== '') fail('url-credentials', at);
}

function luminance(hex) {
  const n = parseInt(hex.slice(1), 16);
  const [r, g, b] = [n >> 16, (n >> 8) & 255, n & 255].map((c) => {
    c /= 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}
function contrast(a, b) {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

/** A parsed template. Returns the font the form uses (null: the provider's own look). */
function checkTemplate(t) {
  return outcome(() => {
    members(t, '', ['v', 'kind', 'lang', 'name', 'fields', 'texts'], ['extras', 'look']);
    if (t.v !== 1) fail('v-unknown', '/v');
    if (t.kind !== 'form-template') fail('kind-unknown', '/kind');
    if (typeof t.lang !== 'string' || !LANG.test(t.lang)) fail('language-tag-malformed', '/lang');
    const lang = t.lang;
    text(t.name, '/name', 60, lang);

    if (!Array.isArray(t.fields)) fail('wrong-type', '/fields');
    const seen = new Set();
    t.fields.forEach((f, i) => {
      const at = `/fields/${i}`;
      members(f, at, ['field', 'required']);
      if (!FIELDS.includes(f.field)) fail('field-unknown', `${at}/field`);
      if (seen.has(f.field)) fail('field-twice', `${at}/field`);
      seen.add(f.field);
      if (typeof f.required !== 'boolean') fail('wrong-type', `${at}/required`);
    });
    if (!t.fields.some((f) => (f.field === 'name' || f.field === 'organization') && f.required)) {
      fail('no-required-name-or-organization', '/fields');
    }

    if (has(t, 'extras')) {
      if (!Array.isArray(t.extras)) fail('wrong-type', '/extras');
      if (t.extras.length > 10) fail('extras-too-many', '/extras');
      const keys = new Set();
      t.extras.forEach((x, i) => {
        const at = `/extras/${i}`;
        members(x, at, ['key', 'kind', 'required', 'label'], ['pattern', 'hint']);
        if (typeof x.key !== 'string' || !KEY.test(x.key)) fail('extra-key-malformed', `${at}/key`);
        if (FIELDS.includes(x.key)) fail('extra-key-is-a-field', `${at}/key`);
        if (keys.has(x.key)) fail('extra-key-twice', `${at}/key`);
        keys.add(x.key);
        if (x.kind !== 'text' && x.kind !== 'email') fail('extra-kind-unknown', `${at}/kind`);
        if (typeof x.required !== 'boolean') fail('wrong-type', `${at}/required`);
        text(x.label, `${at}/label`, 60, lang);
        if (has(x, 'pattern')) {
          if (x.kind !== 'text') fail('pattern-not-for-email', `${at}/pattern`);
          string(x.pattern, `${at}/pattern`, 100);
          if (!compiles(x.pattern)) fail('pattern-does-not-compile', `${at}/pattern`);
        }
        if (has(x, 'hint')) text(x.hint, `${at}/hint`, 100, lang);
      });
    }

    members(t.texts, '/texts', ['title', 'intro', 'button']);
    text(t.texts.title, '/texts/title', 80, lang);
    text(t.texts.intro, '/texts/intro', 300, lang);
    text(t.texts.button, '/texts/button', 30, lang);

    let font = null;
    if (has(t, 'look')) {
      members(t.look, '/look', [], ['colors', 'font', 'footer']);
      if (has(t.look, 'colors')) {
        const c = t.look.colors;
        members(c, '/look/colors', ['background', 'text', 'accent']);
        for (const k of ['background', 'text', 'accent']) {
          if (typeof c[k] !== 'string' || !HEX.test(c[k])) fail('color-malformed', `/look/colors/${k}`);
        }
        if (contrast(c.text, c.background) < 4.5) fail('contrast-too-low', '/look/colors/text');
        if (contrast(c.accent, c.background) < 4.5) fail('contrast-too-low', '/look/colors/accent');
      }
      if (has(t.look, 'font')) {
        if (typeof t.look.font !== 'string') fail('wrong-type', '/look/font');
        font = FONTS.includes(t.look.font) ? t.look.font : 'sans-serif';
      }
      if (has(t.look, 'footer')) {
        const f = t.look.footer;
        members(f, '/look/footer', [], ['text', 'link']);
        if (!has(f, 'text') && !has(f, 'link')) fail('footer-empty', '/look/footer');
        if (has(f, 'text')) text(f.text, '/look/footer/text', 120, lang);
        if (has(f, 'link')) {
          members(f.link, '/look/footer/link', ['label', 'url']);
          text(f.link.label, '/look/footer/link/label', 40, lang);
          url(f.link.url, '/look/footer/link/url');
        }
      }
    }
    return { font };
  });
}

function checkValue(v, at, required, max, kind, pattern) {
  if (v === undefined) {
    if (required) fail('value-required', at);
    return;
  }
  if (typeof v !== 'string') fail('wrong-type', at);
  if (!v.isWellFormed() || CONTROL.test(v)) fail('value-control-character', at);
  const s = v.trim();
  if (s === '') {
    if (required) fail('value-required', at);
    return;
  }
  if (kind === 'country') {
    if (!COUNTRIES.has(s)) fail('value-not-a-country', at);
    return;
  }
  if (chars(s) > max) fail('value-too-long', at);
  if (kind === 'email' && !EMAIL.test(s)) fail('value-not-an-email', at);
  if (pattern !== undefined && !new RegExp(`^(?:${pattern})$`, 'v').test(s)) fail('value-pattern-mismatch', at);
}

/** The values of a saved form against its (valid) template, as the provider checks a card that arrives. */
function checkValues(t, values) {
  return outcome(() => {
    if (!isObject(values)) fail('wrong-type', '');
    const asked = new Map(t.fields.map((f) => [f.field, f.required]));
    for (const k of Object.keys(values)) if (k !== 'extras' && !asked.has(k)) fail('value-not-asked', `/${k}`);
    const extras = new Map((t.extras ?? []).map((x) => [x.key, x]));
    const given = values.extras ?? {};
    if (!isObject(given)) fail('wrong-type', '/extras');
    for (const k of Object.keys(given)) if (!extras.has(k)) fail('value-not-asked', `/extras/${k}`);
    for (const [field, required] of asked) {
      const kind = field === 'email' ? 'email' : field === 'country' ? 'country' : 'text';
      checkValue(values[field], `/${field}`, required, FIELD_LIMIT[field], kind);
    }
    for (const [key, x] of extras) checkValue(given[key], `/extras/${key}`, x.required, 200, x.kind, x.pattern);
    return {};
  });
}

/** `{inviter}` in an intro, replaced literally and everywhere; nothing else is replaced. */
const renderIntro = (intro, inviter) => intro.split('{inviter}').join(inviter.name || inviter.organization); // an empty name is no name

// --- the templates --------------------------------------------------------------------
const MINIMAL = {
  v: 1,
  kind: 'form-template',
  lang: 'en',
  name: { en: 'Address', de: 'Adresse' },
  fields: [
    { field: 'name', required: true },
    { field: 'organization', required: false },
    { field: 'street', required: false },
    { field: 'postalCode', required: false },
    { field: 'city', required: false },
    { field: 'country', required: false },
    { field: 'email', required: true },
    { field: 'phone', required: false },
  ],
  texts: {
    title: { en: 'Your contact details', de: 'Ihre Kontaktdaten' },
    intro: { en: '{inviter} asks for your contact details.', de: '{inviter} bittet um Ihre Kontaktdaten.' },
    button: { en: 'Save', de: 'Speichern' },
  },
};

const FULL = {
  v: 1,
  kind: 'form-template',
  lang: 'de',
  name: { de: 'Lieferadresse', en: 'Delivery address' },
  fields: [
    { field: 'organization', required: true },
    { field: 'name', required: false },
    { field: 'street', required: true },
    { field: 'postalCode', required: true },
    { field: 'city', required: true },
    { field: 'country', required: true },
    { field: 'email', required: true },
  ],
  extras: [
    {
      key: 'branch-code',
      kind: 'text',
      required: false,
      label: { de: 'Filialnummer', en: 'Branch code' },
      pattern: '[0-9]{4}',
      hint: { de: 'Vier Ziffern', en: 'Four digits' },
    },
    { key: 'questions-email', kind: 'email', required: false, label: { de: 'E-Mail für Rückfragen', en: 'E-mail for questions' } },
  ],
  texts: {
    title: { de: 'Ihre Lieferadresse', en: 'Your delivery address' },
    intro: { de: '{inviter} bittet um Ihre Lieferadresse.', en: '{inviter} asks for your delivery address.' },
    button: { de: 'Adresse senden', en: 'Send address' },
  },
  look: {
    colors: { background: '#fbfaf7', text: '#1d232b', accent: '#0b5c4a' },
    font: 'serif',
    footer: {
      text: { de: 'Beispiel GmbH · Musterstraße 1 · 12345 Musterstadt' },
      link: { label: { de: 'Datenschutz', en: 'Privacy' }, url: 'https://example.org/privacy' },
    },
  },
};

const variant = (base, change) => {
  const t = structuredClone(base);
  change(t);
  return t;
};
const ratio = (a, b) => (Math.floor(contrast(a, b) * 100) / 100).toFixed(2); // cut, not rounded: 4.499 is below 4.5
const ASTRAL = '\u{1D11E}'; // one code point, two UTF-16 code units, four UTF-8 bytes

const templates = [];
function template(name, description, value, expected) {
  const result = checkTemplate(value);
  if (expected.rule) {
    assert.equal(result.ok, false, `${name} should be refused`);
    assert.equal(result.rule, expected.rule, `${name} breaks ${result.rule} (${result.at}), not ${expected.rule}`);
    templates.push({ name, description, template: value, expected: 'template-invalid', rule: result.rule, at: result.at });
  } else {
    assert.equal(result.ok, true, `${name} should be valid, got ${result.rule} at ${result.at}`);
    const v = { name, description, template: value, expected: 'valid' };
    if (expected.font !== undefined) {
      assert.equal(result.font, expected.font);
      v.font = result.font;
    }
    templates.push(v);
  }
}
const valid = (name, description, value, extra = {}) => template(name, description, value, extra);
const invalid = (name, description, rule, value) => template(name, description, value, { rule });

// valid
valid('minimal', 'The neutral template of the example in extensions/contacts.md, Format.', MINIMAL);
valid('full', 'Fields, two extra fields (one with a pattern and a hint, one of kind email) and a full look.', FULL, { font: 'serif' });
valid('organization-required-no-name', 'Requires the organization and does not ask for a name at all.',
  variant(MINIMAL, (t) => { t.fields = [{ field: 'organization', required: true }, { field: 'email', required: false }]; }));
valid('extras-empty-list', 'An empty list of extra fields.', variant(MINIMAL, (t) => { t.extras = []; }));
valid('look-empty-object', 'An empty look: the provider uses its own.', variant(MINIMAL, (t) => { t.look = {}; }));
valid('text-without-other-language', 'A label without the template\'s second language; it falls back to the default (SHOULD, not MUST).',
  variant(FULL, (t) => { t.extras[0].label = { de: 'Filialnummer' }; }), { font: 'serif' });
valid('ten-languages', 'A title in ten languages, the most a text may have, with script and region subtags.',
  variant(MINIMAL, (t) => {
    t.texts.title = { en: 'Your contact details', de: 'Ihre Kontaktdaten', fr: 'Vos coordonnées', it: 'I tuoi dati', es: 'Sus datos',
      nl: 'Uw gegevens', pl: 'Twoje dane', 'pt-BR': 'Seus dados', 'zh-Hant-TW': '您的聯絡資料', 'es-419': 'Sus datos de contacto' };
  }));
valid('name-60-code-points-astral', 'A name of 60 code points outside the BMP: 120 UTF-16 code units, still 60 characters.',
  variant(MINIMAL, (t) => { t.name.en = ASTRAL.repeat(60); }));
valid('name-61-with-trailing-space', 'A name of 61 characters whose last is a space: 60 after trimming.',
  variant(MINIMAL, (t) => { t.name.en = 'A'.repeat(60) + ' '; }));
valid('zero-width-joiner', 'A title with an emoji sequence joined by U+200D (format, not control).',
  variant(MINIMAL, (t) => { t.texts.title.en = 'Your contact details \u{1F469}‍\u{1F4BC}'; }));
valid('contrast-text-4-54', `Text #767676 on #ffffff: a contrast ratio of ${ratio('#767676', '#ffffff')}:1.`,
  variant(FULL, (t) => { t.look.colors = { background: '#ffffff', text: '#767676', accent: '#0b5c4a' }; }), { font: 'serif' });
valid('colors-upper-case', 'Colours in upper-case hex.',
  variant(FULL, (t) => { t.look.colors = { background: '#FBFAF7', text: '#1D232B', accent: '#0B5C4A' }; }), { font: 'serif' });
valid('font-unknown', 'A font name the provider does not know: the form uses sans-serif.',
  variant(FULL, (t) => { t.look.font = 'fantasy'; }), { font: 'sans-serif' });
valid('footer-text-only', 'A footer with text and no link.', variant(FULL, (t) => { delete t.look.footer.link; }), { font: 'serif' });
valid('footer-link-only', 'A footer with a link and no text.', variant(FULL, (t) => { delete t.look.footer.text; }), { font: 'serif' });
valid('url-scheme-upper-case', 'HTTPS in upper case: a URL parser reads it as https:.',
  variant(FULL, (t) => { t.look.footer.link.url = 'HTTPS://example.org/privacy'; }), { font: 'serif' });
valid('ten-extras', 'Ten extra fields, the most a template may have.',
  variant(MINIMAL, (t) => {
    t.extras = Array.from({ length: 10 }, (_, i) => ({ key: `extra-${i}`, kind: 'text', required: false, label: { en: `Extra ${i}` } }));
  }));
valid('pattern-v-flag-syntax', 'A pattern that uses a Unicode property and an escaped hyphen in a class, as the v flag allows.',
  variant(FULL, (t) => { t.extras[0].pattern = '[\\p{L}\\- ]{1,40}'; }), { font: 'serif' });
valid('hint-without-pattern', 'A hint on an extra field without a pattern.',
  variant(FULL, (t) => { t.extras[1].hint = { de: 'Für Fragen zur Lieferung', en: 'For questions about the delivery' }; }), { font: 'serif' });

// refused: shape
invalid('top-level-array', 'The file holds a list, not an object.', 'wrong-type', [MINIMAL]);
invalid('v-2', 'An unknown format version.', 'v-unknown', variant(MINIMAL, (t) => { t.v = 2; }));
invalid('v-string', 'The version as a string.', 'v-unknown', variant(MINIMAL, (t) => { t.v = '1'; }));
invalid('kind-wrong', 'Another kind.', 'kind-unknown', variant(MINIMAL, (t) => { t.kind = 'form'; }));
invalid('texts-missing', 'No texts.', 'missing-member', variant(MINIMAL, (t) => { delete t.texts; }));
invalid('unknown-member-top', 'A member the format does not list, e.g. a logo.', 'unknown-member',
  variant(MINIMAL, (t) => { t.logo = 'https://example.org/logo.png'; }));
invalid('unknown-member-field', 'A field entry that tries to rename the field.', 'unknown-member',
  variant(MINIMAL, (t) => { t.fields[0].label = { en: 'Full name' }; }));
invalid('unknown-member-texts', 'A text the format does not have.', 'unknown-member',
  variant(MINIMAL, (t) => { t.texts.subtitle = { en: 'Takes a minute' }; }));
invalid('unknown-member-look', 'A background image in the look.', 'unknown-member',
  variant(FULL, (t) => { t.look.backgroundImage = 'https://example.org/bg.png'; }));
invalid('unknown-member-colors', 'A fourth colour.', 'unknown-member', variant(FULL, (t) => { t.look.colors.border = '#000000'; }));
invalid('unknown-member-footer', 'A second link in the footer.', 'unknown-member',
  variant(FULL, (t) => { t.look.footer.link2 = { label: { de: 'Impressum' }, url: 'https://example.org/imprint' }; }));
invalid('unknown-member-extra', 'A placeholder on an extra field.', 'unknown-member',
  variant(FULL, (t) => { t.extras[0].placeholder = { de: '0042' }; }));

// refused: languages and texts
invalid('lang-underscore', 'A default language written with an underscore.', 'language-tag-malformed', variant(MINIMAL, (t) => { t.lang = 'en_US'; }));
invalid('lang-upper-case', 'A default language in upper case.', 'language-tag-malformed', variant(MINIMAL, (t) => { t.lang = 'EN'; }));
invalid('text-tag-region-lower-case', 'A text keyed de-de instead of de-DE.', 'language-tag-malformed',
  variant(MINIMAL, (t) => { t.name['de-de'] = 'Adresse'; }));
invalid('text-missing-default-language', 'The name lacks the default language en.', 'text-missing-default-language',
  variant(MINIMAL, (t) => { t.name = { de: 'Adresse' }; }));
invalid('text-eleven-languages', 'A title in eleven languages.', 'text-too-many-languages',
  variant(MINIMAL, (t) => {
    t.texts.title = { en: 'Your contact details', de: 'Ihre Kontaktdaten', fr: 'Vos coordonnées', it: 'I tuoi dati', es: 'Sus datos',
      nl: 'Uw gegevens', pl: 'Twoje dane', 'pt-BR': 'Seus dados', 'zh-Hant-TW': '您的聯絡資料', 'es-419': 'Sus datos de contacto', sv: 'Dina uppgifter' };
  }));
invalid('text-as-string', 'The name as a plain string, not a text.', 'wrong-type', variant(MINIMAL, (t) => { t.name = 'Address'; }));
invalid('text-value-number', 'A text whose value is a number.', 'wrong-type', variant(MINIMAL, (t) => { t.texts.button.en = 1; }));
invalid('string-blank', 'A button label of spaces only.', 'string-empty', variant(MINIMAL, (t) => { t.texts.button.en = '   '; }));
invalid('name-61', 'A name of 61 characters.', 'string-too-long', variant(MINIMAL, (t) => { t.name.en = 'A'.repeat(61); }));
invalid('name-61-code-points-astral', 'A name of 61 code points outside the BMP.', 'string-too-long',
  variant(MINIMAL, (t) => { t.name.en = ASTRAL.repeat(61); }));
invalid('title-81', 'A title of 81 characters.', 'string-too-long', variant(MINIMAL, (t) => { t.texts.title.en = 'T'.repeat(81); }));
invalid('intro-301', 'An intro of 301 characters.', 'string-too-long', variant(MINIMAL, (t) => { t.texts.intro.en = 'I'.repeat(301); }));
invalid('button-31', 'A button label of 31 characters.', 'string-too-long', variant(MINIMAL, (t) => { t.texts.button.en = 'B'.repeat(31); }));
invalid('tab-in-title', 'A tab (Cc) in the title.', 'string-control-character', variant(MINIMAL, (t) => { t.texts.title.en = 'Your\tcontact details'; }));
invalid('line-feed-in-intro', 'A line feed in the intro.', 'string-control-character',
  variant(MINIMAL, (t) => { t.texts.intro.en = '{inviter} asks\nfor your contact details.'; }));
invalid('line-separator-in-intro', 'U+2028 LINE SEPARATOR (Zl) in the intro.', 'string-control-character',
  variant(MINIMAL, (t) => { t.texts.intro.en = '{inviter} asks for your contact details.'; }));
invalid('lone-surrogate', 'An unpaired surrogate, written as \\ud800 in the JSON text.', 'string-lone-surrogate',
  variant(MINIMAL, (t) => { t.texts.title.en = 'Your \uD800 details'; }));

// refused: fields
invalid('field-unknown', 'A field the vocabulary does not have.', 'field-unknown',
  variant(MINIMAL, (t) => { t.fields.push({ field: 'website', required: false }); }));
invalid('field-twice', 'The email field twice.', 'field-twice', variant(MINIMAL, (t) => { t.fields.push({ field: 'email', required: false }); }));
invalid('field-required-string', 'required as a string.', 'wrong-type', variant(MINIMAL, (t) => { t.fields[1].required = 'yes'; }));
invalid('field-required-missing', 'A field entry without required.', 'missing-member', variant(MINIMAL, (t) => { delete t.fields[1].required; }));
invalid('fields-not-a-list', 'fields as an object.', 'wrong-type', variant(MINIMAL, (t) => { t.fields = { name: true }; }));
invalid('no-required-name-or-organization', 'Asks for a name, but neither it nor the organization is required.', 'no-required-name-or-organization',
  variant(MINIMAL, (t) => { t.fields[0].required = false; }));

// refused: extra fields
invalid('eleven-extras', 'Eleven extra fields.', 'extras-too-many',
  variant(MINIMAL, (t) => {
    t.extras = Array.from({ length: 11 }, (_, i) => ({ key: `extra-${i}`, kind: 'text', required: false, label: { en: `Extra ${i}` } }));
  }));
invalid('extra-key-upper-case', 'A key with an upper-case letter.', 'extra-key-malformed', variant(FULL, (t) => { t.extras[0].key = 'Branch-code'; }));
invalid('extra-key-digit-first', 'A key that starts with a digit.', 'extra-key-malformed', variant(FULL, (t) => { t.extras[0].key = '1branch'; }));
invalid('extra-key-41', 'A key of 41 characters.', 'extra-key-malformed', variant(FULL, (t) => { t.extras[0].key = 'k'.repeat(41); }));
invalid('extra-key-is-a-field', 'A key that names a field of the vocabulary.', 'extra-key-is-a-field', variant(FULL, (t) => { t.extras[1].key = 'email'; }));
invalid('extra-key-twice', 'Two extra fields with the same key.', 'extra-key-twice', variant(FULL, (t) => { t.extras[1].key = 'branch-code'; }));
invalid('extra-kind-number', 'A kind the format does not have.', 'extra-kind-unknown', variant(FULL, (t) => { t.extras[0].kind = 'number'; }));
invalid('extra-label-missing', 'An extra field without a label.', 'missing-member', variant(FULL, (t) => { delete t.extras[0].label; }));
invalid('extra-label-61', 'A label of 61 characters.', 'string-too-long', variant(FULL, (t) => { t.extras[0].label.de = 'L'.repeat(61); }));
invalid('extra-hint-101', 'A hint of 101 characters.', 'string-too-long', variant(FULL, (t) => { t.extras[0].hint.de = 'H'.repeat(101); }));
invalid('pattern-on-email', 'A pattern on an extra field of kind email.', 'pattern-not-for-email',
  variant(FULL, (t) => { t.extras[1].pattern = '.+@example\\.org'; }));
invalid('pattern-101', 'A pattern of 101 characters.', 'string-too-long', variant(FULL, (t) => { t.extras[0].pattern = 'a'.repeat(101); }));
invalid('pattern-u-flag-only', 'A pattern that compiles with the u flag but not with v: a literal hyphen in a class must be escaped.',
  'pattern-does-not-compile', variant(FULL, (t) => { t.extras[0].pattern = '[0-9-]{5}'; }));
invalid('pattern-breaks-anchoring', 'A pattern that compiles only inside ^(?:…)$, where it would end the group and drop the anchors.',
  'pattern-does-not-compile', variant(FULL, (t) => { t.extras[0].pattern = 'a)|(b'; }));

// refused: look
invalid('color-short-hex', 'A three-digit colour.', 'color-malformed', variant(FULL, (t) => { t.look.colors.background = '#fff'; }));
invalid('color-function', 'A CSS colour function.', 'color-malformed', variant(FULL, (t) => { t.look.colors.text = 'rgb(29, 35, 43)'; }));
invalid('colors-missing-accent', 'Two of three colours.', 'missing-member', variant(FULL, (t) => { delete t.look.colors.accent; }));
invalid('contrast-text-4-47', `Text #777777 on #ffffff: a contrast ratio of ${ratio('#777777', '#ffffff')}:1.`, 'contrast-too-low',
  variant(FULL, (t) => { t.look.colors = { background: '#ffffff', text: '#777777', accent: '#0b5c4a' }; }));
invalid('contrast-accent-low', `Accent #a0a0a0 on #ffffff: a contrast ratio of ${ratio('#a0a0a0', '#ffffff')}:1.`, 'contrast-too-low',
  variant(FULL, (t) => { t.look.colors = { background: '#ffffff', text: '#1d232b', accent: '#a0a0a0' }; }));
invalid('font-number', 'A font that is not a name.', 'wrong-type', variant(FULL, (t) => { t.look.font = 3; }));
invalid('footer-empty', 'A footer with neither text nor link.', 'footer-empty', variant(FULL, (t) => { t.look.footer = {}; }));
invalid('footer-text-121', 'A footer text of 121 characters.', 'string-too-long', variant(FULL, (t) => { t.look.footer.text.de = 'F'.repeat(121); }));
invalid('footer-link-label-41', 'A link label of 41 characters.', 'string-too-long', variant(FULL, (t) => { t.look.footer.link.label.de = 'D'.repeat(41); }));
invalid('footer-link-label-missing', 'A link without a label.', 'missing-member', variant(FULL, (t) => { delete t.look.footer.link.label; }));
invalid('url-http', 'A plain http: link.', 'url-not-https', variant(FULL, (t) => { t.look.footer.link.url = 'http://example.org/privacy'; }));
invalid('url-javascript', 'A javascript: URL.', 'url-not-https', variant(FULL, (t) => { t.look.footer.link.url = 'javascript:alert(1)'; }));
invalid('url-credentials', 'A URL with a user name and password, which can make another host look like the one shown.', 'url-credentials',
  variant(FULL, (t) => { t.look.footer.link.url = 'https://example.org:secret@example.com/privacy'; }));
invalid('url-no-host', 'https:// without a host.', 'url-malformed', variant(FULL, (t) => { t.look.footer.link.url = 'https://'; }));
invalid('url-201', 'A URL of 201 characters.', 'string-too-long',
  variant(FULL, (t) => { t.look.footer.link.url = 'https://example.org/' + 'a'.repeat(181); }));
invalid('url-line-feed', 'A line feed inside the URL, which a URL parser would silently remove.', 'string-control-character',
  variant(FULL, (t) => { t.look.footer.link.url = 'https://exam\nple.org/privacy'; }));

assert.equal(chars('https://example.org/' + 'a'.repeat(181)), 201);
assert.ok(contrast('#767676', '#ffffff') >= 4.5 && contrast('#777777', '#ffffff') < 4.5);

// --- files: the bytes of a block ------------------------------------------------------
const files = [];
function file(name, description, bytes, expected, extra = {}) {
  const read = readFile(bytes);
  const checked = read.ok ? checkTemplate(read.value) : read;
  if (expected === 'valid') assert.equal(checked.ok, true, `${name}: ${checked.rule}`);
  else {
    assert.equal(checked.ok, false, `${name} should be refused`);
    assert.equal(checked.rule, expected, `${name}: ${checked.rule}`);
  }
  const v = { name, description, ...extra };
  if (!extra.padWithSpacesTo) v.bytesBase64 = bytes.toString('base64');
  v.size = bytes.length;
  v.expected = expected === 'valid' ? 'valid' : 'template-invalid';
  if (!checked.ok) v.rule = checked.rule;
  files.push(v);
}
const compact = utf8(JSON.stringify(MINIMAL));
const pretty = utf8(JSON.stringify(MINIMAL, null, 2) + '\n');
const padded = (n) => Buffer.concat([compact, Buffer.alloc(n - compact.length, 0x20)]);

file('minimal-pretty', 'The minimal template, indented by two spaces, with a final line feed.', pretty, 'valid');
file('minimal-compact', 'The minimal template without white space.', compact, 'valid');
file('exactly-32-kib', 'minimal-compact followed by spaces (0x20) up to 32768 bytes.', padded(MAX_FILE), 'valid',
  { bytesFrom: 'minimal-compact', padWithSpacesTo: MAX_FILE });
file('32-kib-and-one-byte', 'minimal-compact followed by spaces up to 32769 bytes.', padded(MAX_FILE + 1), 'file-too-large',
  { bytesFrom: 'minimal-compact', padWithSpacesTo: MAX_FILE + 1 });
file('byte-order-mark', 'minimal-pretty with a UTF-8 byte order mark (EF BB BF) in front.',
  Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), pretty]), 'file-byte-order-mark');
{
  const bytes = Buffer.from(compact);
  const at = bytes.indexOf(utf8('Adresse'));
  bytes[at] = 0xc3; // C3 followed by 'd' (0x64) is not UTF-8
  file('not-utf8', 'minimal-compact with the A of "Adresse" replaced by the byte C3, which starts a sequence that "d" cannot continue.',
    bytes, 'file-not-utf8');
}
file('not-json', 'minimal-compact with a comma before its final brace.', utf8(JSON.stringify(MINIMAL).replace(/}$/, ',}')), 'file-not-json');
file('escaped-tab', 'minimal-compact with the title written as "Your\\u0009contact details": the escape decodes to a tab, a control character.',
  utf8(JSON.stringify(MINIMAL).replace('"Your contact details"', '"Your\\u0009contact details"')), 'string-control-character');

// --- CIDs: the `template` argument and the block it names ------------------------------
const cids = [];
function cid(name, description, value, block, expected) {
  const result = checkCid(value, block === 'minimal-pretty' ? pretty : assert.fail(`unknown block ${block}`));
  if (expected === 'accepted') assert.equal(result.ok, true, `${name}: ${result.rule}`);
  else assert.equal(result.rule, expected, `${name}: ${result.rule}`);
  cids.push({ name, description, cid: value, block, expected: result.ok ? 'accepted' : 'template-invalid', ...(result.ok ? {} : { rule: result.rule }) });
}
const jsonCid = cidV1('json', pretty);
const fullPretty = utf8(JSON.stringify(FULL, null, 2) + '\n');
cid('json-codec', 'CIDv1, json codec, SHA-256, base32: the usual form.', jsonCid, 'minimal-pretty', 'accepted');
cid('raw-codec', 'CIDv1, raw codec, SHA-256, base32: a file added as one raw block.', cidV1('raw', pretty), 'minimal-pretty', 'accepted');
cid('base58btc', 'The json-codec CID in base58btc (multibase z).', 'z' + base58btc(cidV1Bytes('json', 'sha2-256', pretty)), 'minimal-pretty', 'cid-not-base32');
cid('base32-upper', 'The json-codec CID in upper-case base32 (multibase B).', 'B' + base32(cidV1Bytes('json', 'sha2-256', pretty)).toUpperCase(),
  'minimal-pretty', 'cid-not-base32');
cid('cidv0', 'A CIDv0 (Qm…) of the same bytes.', base58btc(multihash('sha2-256', pretty)), 'minimal-pretty', 'cid-version');
cid('dag-pb-codec', 'CIDv1 with the dag-pb codec, as a UnixFS file would have.', cidV1('dag-pb', pretty), 'minimal-pretty', 'cid-codec');
cid('sha2-512', 'CIDv1, json codec, SHA-512.', cidV1('json', pretty, 'sha2-512'), 'minimal-pretty', 'cid-hash');
cid('mismatch', 'The CID of another block: the bytes received are not the ones it names.', cidV1('json', fullPretty), 'minimal-pretty', 'cid-mismatch');
assert.ok(jsonCid.startsWith('bagaaiera') && cidV1('raw', pretty).startsWith('bafkrei'));

// --- values: a saved form against its template ----------------------------------------
const values = [];
const VALUES = {
  organization: 'Beispiel GmbH',
  name: 'Erika Mustermann',
  street: 'Musterstraße 1',
  postalCode: '12345',
  city: 'Musterstadt',
  country: 'DE',
  email: 'erika.mustermann@example.org',
  extras: { 'branch-code': '0042', 'questions-email': 'fragen@example.org' },
};
function vals(name, description, change, expected) {
  const given = change ? variant(VALUES, change) : structuredClone(VALUES);
  const result = checkValues(FULL, given);
  if (expected === 'accepted') assert.equal(result.ok, true, `${name}: ${result.rule} ${result.at}`);
  else assert.equal(result.rule, expected, `${name}: ${result.rule} ${result.at}`);
  values.push({ name, description, template: 'full', values: given, expected: result.ok ? 'accepted' : 'refused', ...(result.ok ? {} : { rule: result.rule, at: result.at }) });
}
vals('all-fields', 'Every field and extra field filled in.', null, 'accepted');
vals('optional-left-empty', 'The optional name empty, the optional extra fields absent.', (v) => { v.name = ''; delete v.extras; }, 'accepted');
vals('trimmed-before-checks', 'Spaces around values are trimmed before they are checked, the pattern included.',
  (v) => { v.city = '  Musterstadt  '; v.extras['branch-code'] = ' 0042 '; }, 'accepted');
vals('required-missing', 'The required city is absent.', (v) => { delete v.city; }, 'value-required');
vals('required-blank', 'The required city is spaces only.', (v) => { v.city = '   '; }, 'value-required');
vals('field-not-asked', 'A phone number the template does not ask for.', (v) => { v.phone = '+49 123 456789'; }, 'value-not-asked');
vals('extra-not-asked', 'An extra field the template does not have.', (v) => { v.extras.notes = 'Gate 2'; }, 'value-not-asked');
vals('city-101', 'A city of 101 characters.', (v) => { v.city = 'C'.repeat(101); }, 'value-too-long');
vals('postal-code-number', 'A postal code as a JSON number.', (v) => { v.postalCode = 12345; }, 'wrong-type');
vals('line-feed-in-street', 'A line feed in the street.', (v) => { v.street = 'Musterstraße 1\nHinterhaus'; }, 'value-control-character');
vals('email-no-domain', 'An e-mail address without a domain.', (v) => { v.email = 'erika@'; }, 'value-not-an-email');
vals('email-with-space', 'An e-mail address with a space in its local part.', (v) => { v.email = 'erika mustermann@example.org'; }, 'value-not-an-email');
vals('email-without-dot', 'A domain without a dot: HTML\'s rule accepts it.', (v) => { v.email = 'erika@localhost'; }, 'accepted');
vals('country-lower-case', 'A country code in lower case.', (v) => { v.country = 'de'; }, 'value-not-a-country');
vals('country-name', 'A country name instead of a code.', (v) => { v.country = 'Germany'; }, 'value-not-a-country');
vals('country-xk', 'XK, not officially assigned, but accepted.', (v) => { v.country = 'XK'; }, 'accepted');
vals('country-user-assigned', 'ZZ, a user-assigned code.', (v) => { v.country = 'ZZ'; }, 'value-not-a-country');
vals('pattern-matches', 'Four digits for [0-9]{4}.', (v) => { v.extras['branch-code'] = '1234'; }, 'accepted');
vals('pattern-anchored', 'Five digits for [0-9]{4}: the pattern must match the whole value.', (v) => { v.extras['branch-code'] = '12345'; }, 'value-pattern-mismatch');
vals('extra-email-invalid', 'An extra field of kind email that holds no e-mail address.', (v) => { v.extras['questions-email'] = 'questions'; }, 'value-not-an-email');

// --- intro: {inviter} --------------------------------------------------------------------
const intro = [
  { name: 'replaced', description: 'The placeholder, replaced by the name on the inviter\'s business card.',
    intro: '{inviter} asks for your contact details.', inviter: { name: 'Erika Mustermann', organization: 'Beispiel GmbH' } },
  { name: 'organization-without-name', description: 'A business card without a name: its organization.',
    intro: '{inviter} asks for your contact details.', inviter: { organization: 'Beispiel GmbH' } },
  { name: 'replaced-everywhere', description: 'Every occurrence is replaced.',
    intro: 'Please send {inviter} your details; {inviter} keeps them.', inviter: { name: 'Erika Mustermann' } },
  { name: 'nothing-else', description: 'Other braces stay as they are, a capital I included.',
    intro: '{Inviter} and {name} stay; {{inviter}} keeps its outer braces.', inviter: { name: 'Erika Mustermann' } },
  { name: 'name-taken-literally', description: 'The name is inserted as it is: $& and {inviter} in it are not replaced again.',
    intro: 'From {inviter}.', inviter: { name: 'A $& B {inviter}' } },
].map((v) => ({ ...v, expected: renderIntro(v.intro, v.inviter) }));
assert.equal(intro[3].expected, '{Inviter} and {name} stay; {Erika Mustermann} keeps its outer braces.');
assert.equal(intro[4].expected, 'From A $& B {inviter}.');

// --- output ---------------------------------------------------------------------------
const out = {
  version: 'contacts-form-template-v1',
  spec: 'extensions/contacts.md#form-templates',
  countries: {
    source: 'tzdata iso3166.tab (public domain), current as of ISO/TC 46 N1127 (2024-02-29)',
    officiallyAssigned: OFFICIALLY_ASSIGNED,
    alsoAccepted: ALSO_ACCEPTED,
  },
  files,
  cids,
  templates,
  values,
  intro,
};
const target = join(dirname(fileURLToPath(import.meta.url)), 'form-templates-v1.json');
writeFileSync(target, JSON.stringify(out, null, 2) + '\n');
console.log(`wrote ${target}: ${files.length} files, ${cids.length} CIDs, ${templates.length} templates, ${values.length} values, ${intro.length} intros`);
