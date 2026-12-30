#!/usr/bin/env node
// SPDX-License-Identifier: MIT
// Deterministic test vectors for signing in (ucep-auth.md, wire revision 3): the statement
// (§6.2), the three proofs of a sign-in (§6.3), the two proofs of a replacement (§4, §5.3), and
// for a pairing with a provider that offers sign-in the DID proof (§9) and the commitment (§5.2).
// Uses only Node 22 built-ins. Run: node test-vectors/generate-sign-in.mjs
// Reads test-vectors/pairing-v1.json (keys and pairing transcripts) and writes
// test-vectors/sign-in-v1.json next to this file.
//
// checkStatement, providerFirst, consumerChecks, providerSecond, providerReplaces,
// consumerAfterGranted, checkDidProof and checkReveal below are a reference implementation of the rules. The generator asserts
// that every vector gets the outcome it is written for, and that every refused statement breaks
// exactly the rule it names.
//
// Statement proofs (ucep-auth.md §6.2): WEBAUTHN with the UV flag is the rule, here with a P-256
// key as a passkey has it; RAW counts only where the extension's document allows it, here with
// the Ed25519 keys of pairing-v1.json. Every vector says in rawStatementAllowed what its
// extension allows.

import { createHash, createHmac, createPrivateKey, createPublicKey, sign, timingSafeEqual, verify } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import assert from 'node:assert/strict';

const here = dirname(fileURLToPath(import.meta.url));
const sha256 = (data) => createHash('sha256').update(data).digest();
const hmac = (key, data) => createHmac('sha256', key).update(data).digest();
const utf8 = (s) => Buffer.from(s, 'utf8');
const hex = (b) => Buffer.from(b).toString('hex');
const unhex = (s) => Buffer.from(s, 'hex');
const same = (a, b) => a.length === b.length && timingSafeEqual(a, b);

// --- base58btc and base36 -------------------------------------------------------------
const B58 = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';
const B36 = '0123456789abcdefghijklmnopqrstuvwxyz';
function baseEncode(bytes, alphabet) {
  let zeros = 0;
  while (zeros < bytes.length && bytes[zeros] === 0) zeros++;
  let n = 0n;
  for (const b of bytes) n = (n << 8n) | BigInt(b);
  const base = BigInt(alphabet.length);
  let out = '';
  while (n > 0n) {
    out = alphabet[Number(n % base)] + out;
    n /= base;
  }
  return alphabet[0].repeat(zeros) + out;
}
function base58btcDecode(str) {
  let n = 0n;
  for (const c of str) {
    const i = B58.indexOf(c);
    if (i < 0) throw new Error(`invalid base58 char ${c}`);
    n = n * 58n + BigInt(i);
  }
  const bytes = [];
  while (n > 0n) {
    bytes.unshift(Number(n & 0xffn));
    n >>= 8n;
  }
  let zeros = 0;
  while (zeros < str.length && str[zeros] === '1') zeros++;
  return Buffer.from([...new Array(zeros).fill(0), ...bytes]);
}

// --- keys -----------------------------------------------------------------------------
const PKCS8_ED25519_PREFIX = unhex('302e020100300506032b657004220420');
const SPKI_ED25519_PREFIX = unhex('302a300506032b6570032100');
function keyFromSeed(seed) {
  const privateKey = createPrivateKey({ key: Buffer.concat([PKCS8_ED25519_PREFIX, seed]), format: 'der', type: 'pkcs8' });
  const spki = createPublicKey(privateKey).export({ format: 'der', type: 'spki' });
  return { seed, privateKey, publicKey: spki.subarray(spki.length - 32) };
}
const keyFromLabel = (label) => keyFromSeed(sha256(utf8(label)));
const publicKeyObject = (raw) => createPublicKey({ key: Buffer.concat([SPKI_ED25519_PREFIX, raw]), format: 'der', type: 'spki' });

// libp2p PeerId for an Ed25519 key: identity multihash of the protobuf PublicKey.
function peerIdOf(publicKey) {
  const multihash = Buffer.concat([Buffer.from([0x00, 0x24, 0x08, 0x01, 0x12, 0x20]), publicKey]);
  const id = baseEncode(multihash, B58);
  assert.ok(id.startsWith('12D3KooW'), `unexpected peerId prefix: ${id}`);
  return { id, multihash };
}
const didKeyOf = (publicKey) => 'did:key:z' + baseEncode(Buffer.concat([Buffer.from([0xed, 0x01]), publicKey]), B58);
// The Ed25519 key of a did:key, or null (ucep-auth.md §9).
function ed25519KeyOfDid(did) {
  if (!/^did:key:z[1-9A-HJ-NP-Za-km-z]+$/.test(did)) return null;
  const bytes = base58btcDecode(did.slice('did:key:z'.length));
  if (bytes.length !== 34 || bytes[0] !== 0xed || bytes[1] !== 0x01) return null;
  if (didKeyOf(bytes.subarray(2)) !== did) return null; // one spelling only
  return bytes.subarray(2);
}

// --- P-256, for the passkey of the WEBAUTHN statement proofs -----------------------------
// ECDSA with the deterministic nonce of RFC 6979, so that the vectors are the same on every run.
// Written for test keys: not constant time. Node verifies every signature made here.
const P256 = {
  p: 0xffffffff00000001000000000000000000000000ffffffffffffffffffffffffn,
  n: 0xffffffff00000000ffffffffffffffffbce6faada7179e84f3b9cac2fc632551n,
  b: 0x5ac635d8aa3a93e7b3ebbd55769886bc651d06b0cc53b0f63bce3c3e27d2604bn,
  g: [0x6b17d1f2e12c4247f8bce6e563a440f277037d812deb33a0f4a13945d898c296n, 0x4fe342e2fe1a7f9b8ee7eb4a7c0f9e162bce33576b315ececbb6406837bf51f5n],
};
const mod = (a, m) => ((a % m) + m) % m;
const toInt = (bytes) => BigInt('0x' + hex(bytes));
const to32 = (n) => unhex(n.toString(16).padStart(64, '0'));
function inverse(a, m) {
  let [r0, r1, s0, s1] = [mod(a, m), m, 1n, 0n];
  while (r1 !== 0n) {
    const q = r0 / r1;
    [r0, r1] = [r1, r0 - q * r1];
    [s0, s1] = [s1, s0 - q * s1];
  }
  assert.equal(r0, 1n);
  return mod(s0, m);
}
function power(base, exponent, m) {
  let result = 1n;
  for (let b = mod(base, m), e = exponent; e > 0n; e >>= 1n, b = (b * b) % m) if (e & 1n) result = (result * b) % m;
  return result;
}
// Affine points; null is the point at infinity. The curve is y² = x³ − 3x + b.
function pointAdd(a, b) {
  if (!a) return b;
  if (!b) return a;
  const { p } = P256;
  const [x1, y1] = a;
  const [x2, y2] = b;
  if (x1 === x2 && mod(y1 + y2, p) === 0n) return null;
  const slope = x1 === x2 ? mod((3n * x1 * x1 - 3n) * inverse(2n * y1, p), p) : mod((y2 - y1) * inverse(x2 - x1, p), p);
  const x3 = mod(slope * slope - x1 - x2, p);
  return [x3, mod(slope * (x1 - x3) - y1, p)];
}
function pointMul(k, point) {
  let result = null;
  for (let e = k, q = point; e > 0n; e >>= 1n, q = pointAdd(q, q)) if (e & 1n) result = pointAdd(result, q);
  return result;
}
// RFC 6979 §3.2 with HMAC-SHA256; h1 is SHA-256 of the message.
function rfc6979(d, h1) {
  const x = to32(d);
  const h = to32(mod(toInt(h1), P256.n));
  let v = Buffer.alloc(32, 1);
  let k = Buffer.alloc(32, 0);
  k = hmac(k, Buffer.concat([v, Buffer.from([0]), x, h]));
  v = hmac(k, v);
  k = hmac(k, Buffer.concat([v, Buffer.from([1]), x, h]));
  v = hmac(k, v);
  for (;;) {
    v = hmac(k, v);
    const candidate = toInt(v);
    if (candidate >= 1n && candidate < P256.n) return candidate;
    k = hmac(k, Buffer.concat([v, Buffer.from([0])]));
    v = hmac(k, v);
  }
}
// ECDSA with SHA-256 over `message`: { r, s }.
function p256Sign(d, message) {
  const h1 = sha256(message);
  const k = rfc6979(d, h1);
  const r = mod(pointMul(k, P256.g)[0], P256.n);
  const s = mod(inverse(k, P256.n) * (toInt(h1) + r * d), P256.n);
  assert.ok(r > 0n && s > 0n);
  return { r, s };
}
// ASN.1 DER, as an authenticator returns a signature.
function derInteger(n) {
  let bytes = to32(n);
  while (bytes.length > 1 && bytes[0] === 0) bytes = bytes.subarray(1);
  if (bytes[0] & 0x80) bytes = Buffer.concat([Buffer.from([0]), bytes]);
  return Buffer.concat([Buffer.from([0x02, bytes.length]), bytes]);
}
function derSignature({ r, s }) {
  const body = Buffer.concat([derInteger(r), derInteger(s)]);
  return Buffer.concat([Buffer.from([0x30, body.length]), body]);
}
{
  // RFC 6979 A.2.5: P-256, SHA-256, message "sample".
  const d = 0xc9afa9d845ba75166b5c215767b1d6934e50c3db36e89b127b8a622b120f6721n;
  const { r, s } = p256Sign(d, utf8('sample'));
  assert.equal(rfc6979(d, sha256(utf8('sample'))), 0xa6e3c57dd01abe90086538398355dd4c3b17aa873382b0f24d6129493d8aad60n);
  assert.equal(r, 0xefd48b2aacb6a8fd1140dd9cd45e81d69d2c877b56aaf991c34d0ea84eaf3716n);
  assert.equal(s, 0xf7cb1c942d657c41d436c7a1b6e29f65f3e900dbb9aff4064dc4ab2f843acda8n);
}
const p256Compressed = ([x, y]) => Buffer.concat([Buffer.from([y & 1n ? 0x03 : 0x02]), to32(x)]);
const p256Uncompressed = ([x, y]) => Buffer.concat([Buffer.from([0x04]), to32(x), to32(y)]);
// did:key for P-256: multicodec 0x1200 as a varint (0x80 0x24), then the compressed point (ucep-auth.md §9).
const didKeyOfP256 = (point) => 'did:key:z' + baseEncode(Buffer.concat([Buffer.from([0x80, 0x24]), p256Compressed(point)]), B58);
function p256KeyFromLabel(label) {
  const d = mod(toInt(sha256(utf8(label))), P256.n - 1n) + 1n;
  const point = pointMul(d, P256.g);
  return { d, point, did: didKeyOfP256(point) };
}
// The P-256 point of a did:key, or null.
function p256PointOfDid(did) {
  if (!/^did:key:z[1-9A-HJ-NP-Za-km-z]+$/.test(did)) return null;
  const bytes = base58btcDecode(did.slice('did:key:z'.length));
  if (bytes.length !== 35 || bytes[0] !== 0x80 || bytes[1] !== 0x24 || (bytes[2] !== 0x02 && bytes[2] !== 0x03)) return null;
  const { p, b } = P256;
  const x = toInt(bytes.subarray(3));
  if (x >= p) return null;
  const y2 = mod(x * x * x - 3n * x + b, p);
  let y = power(y2, (p + 1n) / 4n, p);
  if ((y * y) % p !== y2) return null; // not on the curve
  if ((y & 1n) !== BigInt(bytes[2] & 1)) y = p - y;
  if (didKeyOfP256([x, y]) !== did) return null; // one spelling only
  return [x, y];
}
const p256PublicKeyObject = ([x, y]) =>
  createPublicKey({ key: { kty: 'EC', crv: 'P-256', x: to32(x).toString('base64url'), y: to32(y).toString('base64url') }, format: 'jwk' });

// --- a WebAuthn assertion (ucep-auth.md §9) -----------------------------------------------
const FLAG_UP = 0x01; // user present
const FLAG_UV = 0x04; // user verified
const RP_ID = 'consumer.example';
// What a passkey returns for `challenge`. authenticatorData: rpIdHash, flags, signCount 0.
function webauthnAssertion(key, challenge, { flags = FLAG_UP | FLAG_UV, type = 'webauthn.get' } = {}) {
  const authenticatorData = Buffer.concat([sha256(utf8(RP_ID)), Buffer.from([flags]), Buffer.alloc(4)]);
  const clientDataJSON = utf8(JSON.stringify({ type, challenge: challenge.toString('base64url'), origin: `https://${RP_ID}`, crossOrigin: false }));
  const signed = Buffer.concat([authenticatorData, sha256(clientDataJSON)]);
  if (key.seed) return { format: 'WEBAUTHN', authenticatorData, clientDataJSON, signature: sign(null, signed, key.privateKey) }; // Ed25519
  const signature = derSignature(p256Sign(key.d, signed));
  assert.ok(verify('sha256', signed, p256PublicKeyObject(key.point), signature));
  return { format: 'WEBAUTHN', authenticatorData, clientDataJSON, signature };
}
// The checks of §9 on an assertion over `challenge`, without the flags. The relying party ID and
// the origin are not checked: a provider cannot know them.
function webauthnVerifies(point, challenge, { authenticatorData, clientDataJSON, signature }) {
  let client;
  try {
    client = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(clientDataJSON));
  } catch {
    return false;
  }
  if (client === null || typeof client !== 'object') return false;
  if (client.type !== 'webauthn.get' || client.challenge !== challenge.toString('base64url')) return false;
  if (authenticatorData.length < 37) return false;
  try {
    return verify('sha256', Buffer.concat([authenticatorData, sha256(clientDataJSON)]), p256PublicKeyObject(point), signature);
  } catch {
    return false;
  }
}
const proofSize = (proof) => proof.signature.length + (proof.authenticatorData?.length ?? 0) + (proof.clientDataJSON?.length ?? 0);
const proofOut = (proof) =>
  proof.format === 'WEBAUTHN'
    ? {
        format: 'WEBAUTHN',
        authenticatorDataHex: hex(proof.authenticatorData),
        clientDataJSON: proof.clientDataJSON.toString('utf8'),
        clientDataJSONHex: hex(proof.clientDataJSON),
        signatureHex: hex(proof.signature),
      }
    : { format: proof.format, signatureHex: hex(proof.signature) };

const pairing = JSON.parse(readFileSync(join(here, 'pairing-v1.json'), 'utf8'));
const fromPairing = (entry) => keyFromSeed(unhex(entry.seedHex));
const provider = fromPairing(pairing.keys.provider);
const consumer = fromPairing(pairing.keys.consumer);
const consumerDid = fromPairing(pairing.keys.consumerDid);
const otherConsumer = keyFromLabel('ucep test vector other consumer');
const otherProvider = keyFromLabel('ucep test vector other provider');
const otherDidKey = keyFromLabel('ucep test vector other did');
const passkey = p256KeyFromLabel('ucep test vector passkey');
const otherPasskey = p256KeyFromLabel('ucep test vector other passkey');
assert.deepEqual(p256PointOfDid(passkey.did), passkey.point);

const providerPeer = peerIdOf(provider.publicKey);
const consumerPeer = peerIdOf(consumer.publicKey);
const otherConsumerPeer = peerIdOf(otherConsumer.publicKey);
const otherProviderPeer = peerIdOf(otherProvider.publicKey);
const did = didKeyOf(consumerDid.publicKey);
const otherDid = didKeyOf(otherDidKey.publicKey);
assert.equal(providerPeer.id, pairing.keys.provider.peerId);
assert.equal(consumerPeer.id, pairing.keys.consumer.peerId);
assert.equal(did, pairing.keys.consumerDid.did);
assert.deepEqual(ed25519KeyOfDid(did), consumerDid.publicKey);
assert.equal(p256PointOfDid(did), null);
assert.equal(ed25519KeyOfDid(passkey.did), null);

// --- the grant ------------------------------------------------------------------------
const ID = /^[A-Za-z0-9_-]{1,64}$/;
const extensionId = pairing.invitation.extensionId;
const scopes = pairing.invitation.scopes;
const grantId = 'grant_01J00000000000000000000000';
const grantSecret = sha256(utf8('ucep test vector grant secret'));
const otherSecret = sha256(utf8('ucep test vector other secret'));
assert.ok(ID.test(grantId));

// --- the statement (ucep-auth.md §6.2) --------------------------------------------------
const DAY = 86_400;
const AHEAD = 120;
const TIME = /^(0|[1-9][0-9]{0,14})$/; // 1 to 15 decimal digits, no sign, no leading zeros
const MAX_STATEMENT = 4096;

class Refused extends Error {
  constructor(rule) {
    super(rule);
    this.rule = rule;
  }
}

// RAW proof for an Ed25519 did:key: pure Ed25519 over SHA-256(statement), in place of transcriptHash.
function statementSignature(statementBytes, key) {
  const hash = sha256(statementBytes);
  const sig = sign(null, hash, key.privateKey);
  assert.deepEqual(sign(null, hash, key.privateKey), sig); // Ed25519 is deterministic
  return sig;
}

// What a provider checks. `proof` is { format: 'RAW', signature } or { format: 'WEBAUTHN',
// authenticatorData, clientDataJSON, signature }; rawStatementAllowed says whether the extension's
// document allows a RAW statement. Returns the statement's DID, or throws Refused with the rule.
function checkStatement({ statementBytes, proof, rawStatementAllowed, connectionConsumerPeerId, now }) {
  if (statementBytes.length + proofSize(proof) > MAX_STATEMENT) throw new Refused('form');
  let text;
  try {
    text = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(statementBytes);
  } catch {
    throw new Refused('form');
  }
  const lines = text.split('\n');
  if (lines.length !== 5 || lines[0] !== 'ucep-session-v1') throw new Refused('form');
  const [, statementDid, peerId, issuedText, endText] = lines;
  if (!TIME.test(issuedText) || !TIME.test(endText)) throw new Refused('form');
  // A DID whose key the provider cannot read is a proof that does not verify.
  const challenge = sha256(statementBytes);
  if (proof.format === 'WEBAUTHN') {
    const point = p256PointOfDid(statementDid);
    if (!point || !webauthnVerifies(point, challenge, proof)) throw new Refused('proof');
    // A statement takes the UV flag beside the UP flag that §9 asks for.
    const flags = proof.authenticatorData[32];
    if ((flags & FLAG_UP) === 0 || (flags & FLAG_UV) === 0) throw new Refused('user-verification');
  } else if (proof.format === 'RAW') {
    if (!rawStatementAllowed) throw new Refused('proof-format');
    // RAW with a P-256 key (§9: ECDSA, r ‖ s) is left to implementation tests.
    if (p256PointOfDid(statementDid)) throw new Error('RAW with a P-256 key is not covered by this generator');
    const key = ed25519KeyOfDid(statementDid);
    if (!key || !verify(null, challenge, publicKeyObject(key), proof.signature)) throw new Refused('proof');
  } else {
    throw new Refused('proof-format');
  }
  if (peerId !== connectionConsumerPeerId) throw new Refused('peer');
  const issued = Number(issuedText);
  const end = Number(endText);
  if (end <= issued || end - issued > DAY) throw new Refused('lifetime');
  if (issued > now + AHEAD) throw new Refused('issued-ahead');
  if (now > end) throw new Refused('ended');
  return statementDid;
}

const T = 1_790_000_000;
const statementText = ({ literal = 'ucep-session-v1', did: d = did, peerId = consumerPeer.id, issued = T, end = T + DAY }) =>
  [literal, d, peerId, String(issued), String(end)].join('\n');

const statements = [];
const statementByName = new Map();
// Without `proof` the statement gets a RAW proof by `signer`, and its extension allows RAW.
function statement({ name, description, text, bytes, signer = consumerDid, signature, proof, rawStatementAllowed = !proof, connection = consumerPeer.id, now, expected, rule }) {
  const statementBytes = bytes ?? utf8(text);
  const sent = proof ?? { format: 'RAW', signature: signature ?? statementSignature(statementBytes, signer) };
  let got = 'ACCEPTED';
  let gotRule;
  try {
    checkStatement({ statementBytes, proof: sent, rawStatementAllowed, connectionConsumerPeerId: connection, now });
  } catch (error) {
    if (!(error instanceof Refused)) throw error;
    got = 'STATEMENT_REFUSED';
    gotRule = error.rule;
  }
  assert.equal(got, expected, name);
  assert.equal(gotRule, rule, name);
  const v = {
    name,
    description,
    now,
    connectionConsumerPeerId: connection,
    statement: statementBytes.toString('utf8'),
    statementHex: hex(statementBytes),
    statementHashHex: hex(sha256(statementBytes)),
    rawStatementAllowed,
    proof: proofOut(sent),
    expected,
  };
  if (rule) v.rule = rule;
  statements.push(v);
  statementByName.set(name, { statementBytes, proof: sent });
  return v;
}

// accepted
statement({ name: 'valid', description: 'Twenty-four hours, checked one minute after its issue.', text: statementText({}), now: T + 60, expected: 'ACCEPTED' });
statement({ name: 'ends-now', description: 'Checked exactly at its end. The rule is now > end, so it still holds.', text: statementText({}), now: T + DAY, expected: 'ACCEPTED' });
statement({
  name: 'issued-two-minutes-ahead',
  description: "Issued 120 seconds ahead of the provider's clock: the most that is allowed.",
  text: statementText({ issued: T + 180, end: T + 180 + DAY }),
  now: T + 60,
  expected: 'ACCEPTED',
});
statement({ name: 'one-hour', description: 'A shorter time is fine.', text: statementText({ end: T + 3600 }), now: T + 60, expected: 'ACCEPTED' });
statement({
  name: 'signed-ahead-in-its-time',
  description: 'The statement of signed-for-tomorrow, checked a day later. The provider cannot tell when it was signed.',
  text: statementText({ issued: T + DAY, end: T + 2 * DAY }),
  now: T + DAY + 60,
  expected: 'ACCEPTED',
});
statement({
  name: 'other-did',
  description: 'A statement of another DID, valid in itself. A provider accepts the statement; the sign-in fails at the grant (signIns: did-mismatch).',
  text: statementText({ did: otherDid }),
  signer: otherDidKey,
  now: T + 60,
  expected: 'ACCEPTED',
});

// refused: one rule each
statement({ name: 'ended', description: 'One second after its end.', text: statementText({}), now: T + DAY + 1, expected: 'STATEMENT_REFUSED', rule: 'ended' });
statement({
  name: 'issued-ahead',
  description: "Issued 121 seconds ahead of the provider's clock.",
  text: statementText({ issued: T + 181, end: T + 181 + DAY }),
  now: T + 60,
  expected: 'STATEMENT_REFUSED',
  rule: 'issued-ahead',
});
statement({
  name: 'signed-for-tomorrow',
  description: 'Signed ahead for the next day and shown today.',
  text: statementText({ issued: T + DAY, end: T + 2 * DAY }),
  now: T + 60,
  expected: 'STATEMENT_REFUSED',
  rule: 'issued-ahead',
});
statement({ name: 'too-long', description: 'One second more than 24 hours.', text: statementText({ end: T + DAY + 1 }), now: T + 60, expected: 'STATEMENT_REFUSED', rule: 'lifetime' });
statement({ name: 'end-not-after-issue', description: 'The end equals the issue.', text: statementText({ end: T }), now: T, expected: 'STATEMENT_REFUSED', rule: 'lifetime' });
statement({
  name: 'other-peer',
  description: 'Names the PeerId of another key than the one on the connection: a statement taken from another peer.',
  text: statementText({ peerId: otherConsumerPeer.id }),
  now: T + 60,
  expected: 'STATEMENT_REFUSED',
  rule: 'peer',
});
const cidOfConsumer = 'k' + baseEncode(Buffer.concat([Buffer.from([0x01, 0x72]), consumerPeer.multihash]), B36);
assert.ok(cidOfConsumer.startsWith('k51qzi5uqu5d'), cidOfConsumer);
statement({
  name: 'peer-id-as-cid',
  description: "The connection's PeerId, written as a CIDv1 in base36 instead of the base58btc string.",
  text: statementText({ peerId: cidOfConsumer }),
  now: T + 60,
  expected: 'STATEMENT_REFUSED',
  rule: 'peer',
});
statement({
  name: 'signed-by-another-key',
  description: "Names the consumer's DID, signed by another key.",
  text: statementText({}),
  signer: otherDidKey,
  now: T + 60,
  expected: 'STATEMENT_REFUSED',
  rule: 'proof',
});
statement({
  name: 'altered-after-signing',
  description: 'The end was moved by a day after the signature was made.',
  text: statementText({ issued: T + DAY, end: T + 2 * DAY }),
  signature: statementSignature(utf8(statementText({})), consumerDid),
  now: T + DAY + 60,
  expected: 'STATEMENT_REFUSED',
  rule: 'proof',
});
const form = (name, description, text) => statement({ name, description, text, now: T + 60, expected: 'STATEMENT_REFUSED', rule: 'form' });
form('wrong-literal', 'Another first line.', statementText({ literal: 'ucep-session-v2' }));
form('leading-zero', 'The time of issue with a leading zero.', [...statementText({}).split('\n').slice(0, 3), `0${T}`, String(T + DAY)].join('\n'));
form('plus-sign', 'The end with a sign.', [...statementText({}).split('\n').slice(0, 4), `+${T + DAY}`].join('\n'));
form('not-a-number', 'The end in milliseconds with a fraction.', [...statementText({}).split('\n').slice(0, 4), `${T + DAY}.000`].join('\n'));
form('trailing-newline', 'A newline after the fifth line.', statementText({}) + '\n');
form('six-lines', 'A sixth line.', statementText({}) + '\nextra');
form('four-lines', 'No end.', statementText({}).split('\n').slice(0, 4).join('\n'));
form('crlf', 'Lines joined with CR LF.', statementText({}).split('\n').join('\r\n'));
form('sixteen-digits', 'An end of sixteen digits: a time has at most fifteen.', [...statementText({}).split('\n').slice(0, 4), '1000000000000000'].join('\n'));
statement({
  name: 'did-not-a-key',
  description: 'A DID whose key no provider can read: its proof cannot verify.',
  text: statementText({ did: 'did:example:123' }),
  now: T + 60,
  expected: 'STATEMENT_REFUSED',
  rule: 'proof',
});


// WEBAUTHN: the rule. The extension of these vectors does not allow a RAW statement.
const passkeyText = (fields = {}) => statementText({ did: passkey.did, ...fields });
const passkeyStatement = ({ text = passkeyText(), key = passkey, challengeOf = text, options, ...rest }) =>
  statement({ text, proof: webauthnAssertion(key, sha256(utf8(challengeOf)), options), now: T + 60, ...rest });
passkeyStatement({
  name: 'passkey-user-verified',
  description: 'A WebAuthn assertion of a P-256 passkey over SHA-256(statement), with the UP and the UV flag.',
  expected: 'ACCEPTED',
});
passkeyStatement({
  name: 'passkey-user-present-only',
  description: 'The UP flag without the UV flag: not enough for a statement.',
  options: { flags: FLAG_UP },
  expected: 'STATEMENT_REFUSED',
  rule: 'user-verification',
});
passkeyStatement({
  name: 'passkey-verified-not-present',
  description: 'The UV flag without the UP flag, which §9 asks for.',
  options: { flags: FLAG_UV },
  expected: 'STATEMENT_REFUSED',
  rule: 'user-verification',
});
passkeyStatement({
  name: 'passkey-no-flags',
  description: 'Neither flag: an assertion made without the user.',
  options: { flags: 0 },
  expected: 'STATEMENT_REFUSED',
  rule: 'user-verification',
});
passkeyStatement({
  name: 'passkey-challenge-of-another-statement',
  description: "An assertion over another statement's hash: the same DID and PeerId, a day later.",
  challengeOf: passkeyText({ issued: T + DAY, end: T + 2 * DAY }),
  expected: 'STATEMENT_REFUSED',
  rule: 'proof',
});
passkeyStatement({
  name: 'passkey-registration',
  description: 'clientDataJSON.type is webauthn.create.',
  options: { type: 'webauthn.create' },
  expected: 'STATEMENT_REFUSED',
  rule: 'proof',
});
passkeyStatement({
  name: 'passkey-of-another-key',
  description: "Names the passkey's DID; the assertion is another passkey's.",
  key: otherPasskey,
  expected: 'STATEMENT_REFUSED',
  rule: 'proof',
});
statement({
  name: 'raw-not-allowed',
  description: "The statement of 'valid' with its RAW proof, at an extension whose document does not allow a RAW statement.",
  text: statementText({}),
  rawStatementAllowed: false,
  now: T + 60,
  expected: 'STATEMENT_REFUSED',
  rule: 'proof-format',
});

// --- signing in (ucep-auth.md §6.3) -----------------------------------------------------
const nonceC = sha256(utf8('ucep test vector sign-in nonceC'));
const nonceP = sha256(utf8('ucep test vector sign-in nonceP'));
const signInId = 'signin_01J00000000000000000000000';
assert.ok(ID.test(signInId));

const askOf = ({ grantId: g, providerPeerId, consumerPeerId, nonceC: c }) => ['ucep-sign-in-v1', extensionId, g, providerPeerId, consumerPeerId, hex(c)].join('\n');
const transcriptOf = ({ grantId: g, signInId: s, providerPeerId, consumerPeerId, nonceC: c, nonceP: p }) =>
  ['ucep-sign-in-v1', extensionId, g, s, providerPeerId, consumerPeerId, hex(c), hex(p)].join('\n');
const proofAOf = (secret, ask) => hmac(secret, Buffer.concat([utf8('ask\n'), utf8(ask)]));
const proofPOf = (secret, transcript) => hmac(secret, Buffer.concat([utf8('provider\n'), utf8(transcript)]));
const proofCOf = (secret, transcript, statementBytes) =>
  hmac(secret, Buffer.concat([utf8('consumer\n'), utf8(transcript), utf8('\n'), utf8(hex(sha256(statementBytes)))]));

// The provider's side. `grants` maps a grantId to { secret, did, expired, replaced }: `replaced` is a
// grant whose record the provider still keeps after another one took its place.
const PROVIDER_OWN_KEY = sha256(utf8('ucep test vector provider key for unknown grants'));
function providerFirst({ grants, grantId: g, nonceC: c, proofA, connection }) {
  const grant = grants.get(g);
  const ask = askOf({ grantId: g, providerPeerId: connection.provider, consumerPeerId: connection.consumer, nonceC: c });
  // The same work for a grantId it does not hold, under a key of its own.
  const ok = same(proofAOf(grant ? grant.secret : PROVIDER_OWN_KEY, ask), proofA) && Boolean(grant) && !grant.replaced;
  return ok ? 'PENDING' : 'SIGN_IN_FAILED';
}
function consumerChecks({ secret, transcript, proofP }) {
  return same(proofPOf(secret, transcript), proofP);
}
function providerSecond({ grants, pending, signInId: s, didField, statementBytes, proof, rawStatementAllowed, proofC, connection, now }) {
  if (!pending || pending.signInId !== s || pending.connection !== connection.id) return 'SIGN_IN_FAILED';
  const grant = grants.get(pending.grantId);
  if (!grant || grant.replaced) return 'SIGN_IN_FAILED';
  const transcript = transcriptOf({
    grantId: pending.grantId,
    signInId: s,
    providerPeerId: connection.provider,
    consumerPeerId: connection.consumer,
    nonceC: pending.nonceC,
    nonceP: pending.nonceP,
  });
  if (!same(proofCOf(grant.secret, transcript, statementBytes), proofC)) return 'SIGN_IN_FAILED';
  if (grant.expired) return 'GRANT_EXPIRED';
  let statementDid;
  try {
    statementDid = checkStatement({ statementBytes, proof, rawStatementAllowed, connectionConsumerPeerId: connection.consumer, now });
  } catch (error) {
    if (!(error instanceof Refused)) throw error;
    return 'STATEMENT_REFUSED';
  }
  if (didField !== statementDid) return 'STATEMENT_REFUSED';
  if (statementDid !== grant.did) return 'DID_MISMATCH';
  return 'GRANTED';
}

const signIns = [];
function signIn({
  name,
  description,
  now = T + 60,
  heldGrants = { [grantId]: { secret: grantSecret, did, expired: false } },
  // what the consumer holds and believes
  consumerGrantId = grantId,
  consumerSecret = grantSecret,
  askProviderPeerId = providerPeer.id, // line 4 as the consumer built it
  askConsumerPeerId = consumerPeer.id, // line 5 as the consumer built it
  // what the connection is
  connectionProviderPeerId = providerPeer.id,
  connectionConsumerPeerId = consumerPeer.id,
  // the answering peer's secret: the provider's copy, or another one for a peer that is not the provider
  answerSecret,
  statementName = 'valid',
  rawStatementAllowed = true, // what the extension's document says
  proofCStatementName,
  proofCSecret,
  didField,
  expectedFirst,
  expectedConsumer,
  expected,
}) {
  const grants = new Map(Object.entries(heldGrants));
  const connection = { id: 'connection-1', provider: connectionProviderPeerId, consumer: connectionConsumerPeerId };
  const ask = askOf({ grantId: consumerGrantId, providerPeerId: askProviderPeerId, consumerPeerId: askConsumerPeerId, nonceC });
  const proofA = proofAOf(consumerSecret, ask);
  const v = {
    name,
    description,
    now,
    connectionProviderPeerId,
    connectionConsumerPeerId,
    rawStatementAllowed,
    providerHolds: Object.entries(heldGrants).map(([id, g]) => ({ grantId: id, grantSecretHex: hex(g.secret), did: g.did, expired: g.expired, replaced: Boolean(g.replaced) })),
    first: { grantId: consumerGrantId, nonceCHex: hex(nonceC), ask, askHex: hex(utf8(ask)), proofAHex: hex(proofA) },
  };
  // With answerSecret the peer that answers is not the provider: it answers PENDING whatever it was sent.
  const first = answerSecret ? 'PENDING' : providerFirst({ grants, grantId: consumerGrantId, nonceC, proofA, connection });
  assert.equal(first, expectedFirst, `${name}: first`);
  v.expectedFirst = expectedFirst;
  if (first === 'PENDING') {
    // The consumer builds the transcript with the PeerIds of its connection.
    const transcript = transcriptOf({ grantId: consumerGrantId, signInId, providerPeerId: askProviderPeerId, consumerPeerId: askConsumerPeerId, nonceC, nonceP });
    const proofP = proofPOf(answerSecret ?? grants.get(consumerGrantId).secret, transcript);
    v.answer = { signInId, noncePHex: hex(nonceP), transcript, transcriptHex: hex(utf8(transcript)), proofPHex: hex(proofP) };
    if (answerSecret) v.answer.madeWithSecretHex = hex(answerSecret);
    const accepts = consumerChecks({ secret: consumerSecret, transcript, proofP });
    assert.equal(accepts ? 'CONTINUES' : 'STOPS', expectedConsumer, `${name}: consumer`);
    v.expectedConsumer = expectedConsumer;
    if (accepts) {
      const sent = statementByName.get(statementName);
      const proved = statementByName.get(proofCStatementName ?? statementName);
      const proofC = proofCOf(proofCSecret ?? consumerSecret, transcript, proved.statementBytes);
      const sentDid = didField ?? sent.statementBytes.toString('utf8').split('\n')[1];
      v.second = {
        signInId,
        did: sentDid,
        statement: statementName,
        statementHex: hex(sent.statementBytes),
        statementHashHex: hex(sha256(sent.statementBytes)),
        statementProof: proofOut(sent.proof),
        proofCHex: hex(proofC),
      };
      const second = providerSecond({
        grants,
        pending: { signInId, connection: connection.id, grantId: consumerGrantId, nonceC, nonceP },
        signInId,
        didField: sentDid,
        statementBytes: sent.statementBytes,
        proof: sent.proof,
        rawStatementAllowed,
        proofC,
        connection,
        now,
      });
      assert.equal(second, expected, `${name}: second`);
      if (second === 'STATEMENT_REFUSED') v.providerTime = now;
    } else {
      assert.equal(expected, undefined, name);
    }
  } else {
    assert.equal(expected, undefined, name);
    assert.equal(expectedConsumer, undefined, name);
  }
  if (expected) v.expected = expected;
  signIns.push(v);
  return v;
}

const granted = signIn({
  name: 'granted',
  description: 'A sign-in that opens a session.',
  expectedFirst: 'PENDING',
  expectedConsumer: 'CONTINUES',
  expected: 'GRANTED',
});
signIn({
  name: 'unknown-grant',
  description: 'A grantId the provider does not hold. It answers like a wrong proof and keeps nothing pending.',
  heldGrants: {},
  expectedFirst: 'SIGN_IN_FAILED',
});
signIn({
  name: 'wrong-proof-a',
  description: 'proofA made with another secret: a peer that knows the grantId only.',
  consumerSecret: otherSecret,
  expectedFirst: 'SIGN_IN_FAILED',
});
signIn({
  name: 'proof-a-for-another-provider',
  description: "proofA made for another provider's PeerId (line 4) and shown to this provider, which builds ask with its own PeerId.",
  askProviderPeerId: otherProviderPeer.id,
  expectedFirst: 'SIGN_IN_FAILED',
});
signIn({
  name: 'proof-a-from-another-connection',
  description: "The consumer's first request, sent on a connection of another peer. The provider takes line 5 from the connection, so proofA does not verify.",
  connectionConsumerPeerId: otherConsumerPeer.id,
  expectedFirst: 'SIGN_IN_FAILED',
});
signIn({
  name: 'wrong-proof-p',
  description: 'The peer that answers does not hold the grant secret. Its proofP does not verify, and the consumer sends nothing more.',
  heldGrants: {},
  answerSecret: otherSecret,
  expectedFirst: 'PENDING',
  expectedConsumer: 'STOPS',
});
signIn({
  name: 'wrong-proof-c',
  description: 'proofC made with another secret.',
  proofCSecret: otherSecret,
  expectedFirst: 'PENDING',
  expectedConsumer: 'CONTINUES',
  expected: 'SIGN_IN_FAILED',
});
signIn({
  name: 'proof-c-over-another-statement',
  description: 'proofC covers the statement one-hour; the request carries the statement valid. Both are good statements.',
  proofCStatementName: 'one-hour',
  expectedFirst: 'PENDING',
  expectedConsumer: 'CONTINUES',
  expected: 'SIGN_IN_FAILED',
});
signIn({
  name: 'grant-expired',
  description: 'The grant has expired. The provider still proves it in its first answer and says GRANT_EXPIRED once proofC has verified.',
  heldGrants: { [grantId]: { secret: grantSecret, did, expired: true } },
  expectedFirst: 'PENDING',
  expectedConsumer: 'CONTINUES',
  expected: 'GRANT_EXPIRED',
});
signIn({
  name: 'statement-ended',
  description: 'All three proofs verify; the statement ended a second ago. The answer carries the time of the provider.',
  now: T + DAY + 1,
  expectedFirst: 'PENDING',
  expectedConsumer: 'CONTINUES',
  expected: 'STATEMENT_REFUSED',
});
signIn({
  name: 'did-field-differs',
  description: "The request's did is not the DID of the statement's second line.",
  didField: otherDid,
  expectedFirst: 'PENDING',
  expectedConsumer: 'CONTINUES',
  expected: 'STATEMENT_REFUSED',
});
signIn({
  name: 'did-mismatch',
  description: 'Whoever holds the secret signs in with a statement of another DID. The statement is good, but its DID is not the one the grant bound.',
  statementName: 'other-did',
  expectedFirst: 'PENDING',
  expectedConsumer: 'CONTINUES',
  expected: 'DID_MISMATCH',
});
signIn({
  name: 'statement-of-another-peer',
  description:
    "A holder of the secret, on a connection of its own PeerId, shows the consumer's statement. All three proofs verify for this connection; the statement names another PeerId.",
  askConsumerPeerId: otherConsumerPeer.id,
  connectionConsumerPeerId: otherConsumerPeer.id,
  expectedFirst: 'PENDING',
  expectedConsumer: 'CONTINUES',
  expected: 'STATEMENT_REFUSED',
});
assert.notEqual(granted.first.proofAHex, granted.answer.proofPHex);
assert.notEqual(granted.answer.proofPHex, granted.second.proofCHex);
assert.notEqual(granted.first.proofAHex, granted.second.proofCHex);

signIn({
  name: 'grant-replaced',
  description: 'A grant that another one took the place of; the provider still keeps its record. The answer of unknown-grant, though proofA is good.',
  heldGrants: { [grantId]: { secret: grantSecret, did, expired: false, replaced: true } },
  expectedFirst: 'SIGN_IN_FAILED',
});
const passkeyGrant = { [grantId]: { secret: grantSecret, did: passkey.did, expired: false } };
signIn({
  name: 'granted-with-passkey',
  description: "A sign-in to a grant of the passkey's DID, at an extension that does not allow a RAW statement.",
  heldGrants: passkeyGrant,
  statementName: 'passkey-user-verified',
  rawStatementAllowed: false,
  expectedFirst: 'PENDING',
  expectedConsumer: 'CONTINUES',
  expected: 'GRANTED',
});
signIn({
  name: 'passkey-user-not-verified',
  description: 'All three proofs hold; the assertion lacks the UV flag.',
  heldGrants: passkeyGrant,
  statementName: 'passkey-user-present-only',
  rawStatementAllowed: false,
  expectedFirst: 'PENDING',
  expectedConsumer: 'CONTINUES',
  expected: 'STATEMENT_REFUSED',
});
signIn({
  name: 'raw-statement-not-allowed',
  description: "The sign-in of 'granted', at an extension whose document does not allow a RAW statement.",
  rawStatementAllowed: false,
  expectedFirst: 'PENDING',
  expectedConsumer: 'CONTINUES',
  expected: 'STATEMENT_REFUSED',
});

// --- replacing a grant (ucep-auth.md §4, §5.3) -------------------------------------------
const newGrantId = 'grant_01J00000000000000000000001';
const otherGrantId = 'grant_01J00000000000000000000002';
const replaceProofOf = (secret, transcript) => hmac(secret, Buffer.concat([utf8('replace\n'), utf8(transcript)]));
const replacedProofOf = (secret, transcript, g) => hmac(secret, Buffer.concat([utf8('replaced\n'), utf8(transcript), utf8('\n'), utf8(g)]));

const invitationVector = pairing.vectors.find((v) => v.name === 'granted-with-did');
const inBandVector = pairing.inBandVectors.find((v) => v.name === 'in-band-sas-with-did');
assert.equal(invitationVector.did, did);
assert.equal(inBandVector.did, did);
const pairingTranscripts = {
  invitation: { vector: 'vectors/granted-with-did', transcript: invitationVector.transcript },
  'in-band': { vector: 'inBandVectors/in-band-sas-with-did', transcript: inBandVector.transcript },
};
// Line 7 of either pairing transcript is the DID the pairing binds.
const withDid = (transcript, d) => transcript.split('\n').map((line, i) => (i === 6 ? d : line)).join('\n');
const didOfTranscript = (transcript) => transcript.split('\n')[6];
assert.equal(didOfTranscript(invitationVector.transcript), did);
assert.equal(didOfTranscript(inBandVector.transcript), did);

// The three conditions. `grants` as above, and `replaced` for a grant that another one took the place of;
// a revoked grant is one the provider no longer holds.
function providerReplaces({ grants, replaceGrantId, replaceProof, transcript }) {
  const grant = grants.get(replaceGrantId);
  const proofOk = same(replaceProofOf(grant ? grant.secret : PROVIDER_OWN_KEY, transcript), replaceProof);
  if (!grant || grant.replaced || !proofOk) return 'REPLACE_REFUSED';
  if (didOfTranscript(transcript) !== grant.did) return 'REPLACE_REFUSED';
  return 'REPLACED';
}
function consumerAfterGranted({ secret, transcript, grantedGrantId, replacedProof }) {
  if (!replacedProof) return 'KEEPS_BOTH';
  return same(replacedProofOf(secret, transcript, grantedGrantId), replacedProof) ? 'DROPS_OLD' : 'KEEPS_BOTH';
}

const replacements = [];
function replacement({
  name,
  description,
  mode = 'invitation',
  pairingDid = did,
  heldGrants = { [grantId]: { secret: grantSecret, did, expired: false } },
  replaceGrantId = grantId,
  replaceSecret = grantSecret,
  replaceProofTranscript, // the transcript replaceProof was made over, when it is not this pairing's
  // the answer, when the pairing is granted
  answer = 'provider', // 'provider' | 'no-proof' | { secret?, grantIdInProof? }
  expected,
  expectedConsumer,
}) {
  const grants = new Map(Object.entries(heldGrants));
  const base = pairingTranscripts[mode];
  const transcript = pairingDid === did ? base.transcript : withDid(base.transcript, pairingDid);
  const replaceProof = replaceProofOf(replaceSecret, replaceProofTranscript ?? transcript);
  const v = {
    name,
    description,
    mode,
    pairingTranscriptOf: pairingDid === did ? `pairing-v1.json ${base.vector}` : `pairing-v1.json ${base.vector}, with line 7 replaced`,
    pairingDid,
    transcript,
    transcriptHex: hex(utf8(transcript)),
    providerHolds: Object.entries(heldGrants).map(([id, g]) => ({ grantId: id, grantSecretHex: hex(g.secret), did: g.did, expired: g.expired, replaced: Boolean(g.replaced) })),
    replaceGrantId,
    replaceProofHex: hex(replaceProof),
  };
  if (answer === 'provider') {
    const outcome = providerReplaces({ grants, replaceGrantId, replaceProof, transcript });
    assert.equal(outcome, expected, name);
    v.expected = expected;
    if (outcome === 'REPLACED') {
      const replacedProof = replacedProofOf(grants.get(replaceGrantId).secret, transcript, newGrantId);
      v.newGrantId = newGrantId;
      v.replacedProofHex = hex(replacedProof);
      const kept = consumerAfterGranted({ secret: grantSecret, transcript, grantedGrantId: newGrantId, replacedProof });
      assert.equal(kept, expectedConsumer, name);
      v.expectedConsumer = expectedConsumer;
    } else {
      assert.equal(expectedConsumer, undefined, name);
    }
  } else {
    // An answer the true provider would not give: GRANTED from a peer that cannot prove the replacement.
    assert.equal(expected, undefined, name);
    v.newGrantId = newGrantId;
    let replacedProof = null;
    if (answer !== 'no-proof') replacedProof = replacedProofOf(answer.secret ?? grantSecret, transcript, answer.grantIdInProof ?? newGrantId);
    v.replacedProofHex = replacedProof ? hex(replacedProof) : null;
    const kept = consumerAfterGranted({ secret: grantSecret, transcript, grantedGrantId: newGrantId, replacedProof });
    assert.equal(kept, expectedConsumer, name);
    v.expectedConsumer = expectedConsumer;
  }
  replacements.push(v);
  return v;
}

const replaced = replacement({
  name: 'replace-with-invitation',
  description: 'A pairing with an invitation that names the grant and proves its secret. The provider proves the replacement back.',
  expected: 'REPLACED',
  expectedConsumer: 'DROPS_OLD',
});
replacement({
  name: 'replace-in-band',
  description: 'The same in-band: both proofs are over the nine-line transcript.',
  mode: 'in-band',
  expected: 'REPLACED',
  expectedConsumer: 'DROPS_OLD',
});
replacement({
  name: 'replace-expired-grant',
  description: 'A grant that has expired can be named.',
  heldGrants: { [grantId]: { secret: grantSecret, did, expired: true } },
  expected: 'REPLACED',
  expectedConsumer: 'DROPS_OLD',
});
replacement({
  name: 'wrong-replace-proof',
  description: 'replaceProof made with another secret: a peer that knows the grantId and can sign with the DID, but does not hold the grant.',
  replaceSecret: otherSecret,
  expected: 'REPLACE_REFUSED',
});
replacement({
  name: 'replace-proof-from-another-pairing',
  description: 'A replaceProof that was made for the invitation pairing, sent in the in-band pairing.',
  mode: 'in-band',
  replaceProofTranscript: invitationVector.transcript,
  expected: 'REPLACE_REFUSED',
});
replacement({
  name: 'another-did',
  description: 'The new pairing binds another DID than the grant it names. The proof itself is good.',
  pairingDid: otherDid,
  expected: 'REPLACE_REFUSED',
});
replacement({
  name: 'unknown-grant',
  description: 'A grantId the provider does not hold, or one that was revoked: the same answer.',
  heldGrants: {},
  expected: 'REPLACE_REFUSED',
});
replacement({
  name: 'grant-already-replaced',
  description: 'The grant that is named was replaced before; the provider still keeps its record. Its secret proves, and it is refused all the same.',
  heldGrants: { [grantId]: { secret: grantSecret, did, expired: false, replaced: true } },
  expected: 'REPLACE_REFUSED',
});
replacement({
  name: 'another-grant-of-the-same-did',
  description: 'The proof is made with the secret of one grant and names another grant of the same DID. Only the grant that is named and proved is replaced.',
  heldGrants: { [grantId]: { secret: grantSecret, did, expired: false }, [otherGrantId]: { secret: otherSecret, did, expired: false } },
  replaceGrantId: otherGrantId,
  expected: 'REPLACE_REFUSED',
});
replacement({
  name: 'granted-without-replaced-proof',
  description: 'GRANTED without replacedProof: a provider that does not know the fields, or a peer at its address. The consumer keeps the old record beside the new one.',
  answer: 'no-proof',
  expectedConsumer: 'KEEPS_BOTH',
});
replacement({
  name: 'wrong-replaced-proof',
  description: 'replacedProof made with another secret.',
  answer: { secret: otherSecret },
  expectedConsumer: 'KEEPS_BOTH',
});
replacement({
  name: 'replaced-proof-for-another-grant-id',
  description: 'replacedProof covers another grantId than the one GRANTED carries.',
  answer: { grantIdInProof: otherGrantId },
  expectedConsumer: 'KEEPS_BOTH',
});
assert.notEqual(replaced.replaceProofHex, replaced.replacedProofHex);

// --- the DID proof of a pairing (ucep-auth.md §9; §5.1 checks 6 and 7, §5.2 checks 3 and 4) --------
// At a provider that offers sign-in the proof has to be of a kind that a statement may have.
function checkDidProof({ offersSignIn, rawStatementAllowed, did: d, proof, transcriptHash }) {
  if (offersSignIn) {
    if (!d) return 'DID_REQUIRED';
    if (proof.format === 'RAW' && !rawStatementAllowed) return 'DID_REQUIRED';
    // An authenticatorData too short to hold flags is a proof that does not verify, below.
    if (proof.format === 'WEBAUTHN' && proof.authenticatorData.length >= 37 && (proof.authenticatorData[32] & FLAG_UV) === 0) return 'DID_REQUIRED';
  }
  if (!d) return 'PASSES';
  if (proof.format === 'WEBAUTHN') {
    const point = p256PointOfDid(d);
    if (!point || !webauthnVerifies(point, transcriptHash, proof)) return 'DID_SIGNATURE_INVALID';
    return (proof.authenticatorData[32] & FLAG_UP) === 0 ? 'DID_SIGNATURE_INVALID' : 'PASSES';
  }
  if (proof.format !== 'RAW') return 'DID_SIGNATURE_INVALID';
  if (p256PointOfDid(d)) throw new Error('RAW with a P-256 key is not covered by this generator');
  const key = ed25519KeyOfDid(d);
  return key && verify(null, transcriptHash, publicKeyObject(key), proof.signature) ? 'PASSES' : 'DID_SIGNATURE_INVALID';
}

const didProofs = [];
function didProof({ name, description, mode = 'invitation', offersSignIn = true, rawStatementAllowed = false, pairingDid = passkey.did, format = 'WEBAUTHN', flags, challenge, assertionBy = passkey, expected }) {
  const base = pairingTranscripts[mode];
  const transcript = pairingDid === did ? base.transcript : withDid(base.transcript, pairingDid ?? '');
  const transcriptHash = sha256(utf8(transcript));
  let proof = null;
  if (pairingDid && format === 'WEBAUTHN') proof = webauthnAssertion(assertionBy, challenge ?? transcriptHash, flags === undefined ? {} : { flags });
  else if (pairingDid) proof = { format, signature: sign(null, challenge ?? transcriptHash, consumerDid.privateKey) };
  const got = checkDidProof({ offersSignIn, rawStatementAllowed, did: pairingDid, proof, transcriptHash });
  assert.equal(got, expected, name);
  didProofs.push({
    name,
    description,
    mode,
    providerOffersSignIn: offersSignIn,
    rawStatementAllowed,
    pairingTranscriptOf: pairingDid === did ? `pairing-v1.json ${base.vector}` : `pairing-v1.json ${base.vector}, with line 7 replaced`,
    did: pairingDid,
    transcript,
    transcriptHashHex: hex(transcriptHash),
    didProof: proof && proofOut(proof),
    expected,
  });
}

didProof({ name: 'user-verified', description: 'A passkey with the UP and the UV flag, in a pairing with an invitation.', expected: 'PASSES' });
didProof({ name: 'user-verified-in-band', description: 'The same in-band, over the nine-line transcript.', mode: 'in-band', expected: 'PASSES' });
didProof({ name: 'user-present-only', description: 'The UP flag without the UV flag: this passkey could not sign in afterwards.', flags: FLAG_UP, expected: 'DID_REQUIRED' });
didProof({ name: 'user-present-only-in-band', description: 'The same in-band.', mode: 'in-band', flags: FLAG_UP, expected: 'DID_REQUIRED' });
didProof({
  name: 'user-present-only-without-sign-in',
  description: 'The proof of user-present-only at a provider that does not offer sign-in, which asks for the UP flag only.',
  offersSignIn: false,
  flags: FLAG_UP,
  expected: 'PASSES',
});
didProof({ name: 'verified-not-present', description: 'The UV flag without the UP flag: a proof that does not verify.', flags: FLAG_UV, expected: 'DID_SIGNATURE_INVALID' });
didProof({ name: 'no-flags', description: 'Neither flag. The UV flag is looked at first.', flags: 0, expected: 'DID_REQUIRED' });
didProof({
  name: 'proof-of-another-pairing',
  description: 'An assertion over the transcript of the in-band pairing, sent in the pairing with an invitation.',
  challenge: sha256(utf8(withDid(inBandVector.transcript, passkey.did))),
  expected: 'DID_SIGNATURE_INVALID',
});
didProof({
  name: 'statement-as-did-proof',
  description: "The assertion of the statement 'passkey-user-verified', sent as the DID proof of a pairing: a statement is not the proof of a pairing.",
  challenge: sha256(statementByName.get('passkey-user-verified').statementBytes),
  expected: 'DID_SIGNATURE_INVALID',
});
// A well-formed assertion signed by an Ed25519 key: WEBAUTHN is defined for P-256 only.
didProof({
  name: 'webauthn-with-ed25519-key',
  description: "An assertion with both flags, signed by the Ed25519 key of consumerDid. The signature is good; WEBAUTHN is defined for P-256 only.",
  pairingDid: did,
  assertionBy: consumerDid,
  expected: 'DID_SIGNATURE_INVALID',
});
didProof({ name: 'raw-not-allowed', description: 'A RAW proof at an extension whose document does not allow a RAW statement.', pairingDid: did, format: 'RAW', expected: 'DID_REQUIRED' });
didProof({
  name: 'raw-allowed',
  description: 'The same proof at an extension whose document allows a RAW statement.',
  pairingDid: did,
  format: 'RAW',
  rawStatementAllowed: true,
  expected: 'PASSES',
});
didProof({ name: 'unknown-format', description: 'A proof whose format the provider does not know.', pairingDid: did, format: 'FORMAT_UNSPECIFIED', expected: 'DID_SIGNATURE_INVALID' });
didProof({ name: 'no-did', description: 'A pairing without a DID.', pairingDid: null, expected: 'DID_REQUIRED' });
assert.equal(didProofs.find((v) => v.name === 'raw-allowed').didProof.signatureHex, invitationVector.didSignatureHex);

// --- the in-band commitment at a provider that offers sign-in (ucep-auth.md §5.2) -----------------
// Every part of the transcript that the consumer chooses is fixed before it learns nonceP.
const commitmentOf = (nonce, d) => sha256(Buffer.concat([nonce, utf8(d ?? '')]));
// Of step 2: the nonce and the DID in check 2, and whether there is a DID in check 3.
function checkReveal({ commitment, nonce, did: d }) {
  if (nonce.length !== 32 || !same(commitmentOf(nonce, d), commitment)) return 'COMMITMENT_MISMATCH';
  return d ? 'PASSES' : 'DID_REQUIRED';
}

const commitments = [];
const inBandNonceC = unhex(inBandVector.nonceCHex);
function commitment({ name, description, committed, revealedNonce = inBandNonceC, revealedDid = did, expected }) {
  assert.equal(checkReveal({ commitment: committed, nonce: revealedNonce, did: revealedDid }), expected, name);
  commitments.push({
    name,
    description,
    nonceCHex: hex(inBandNonceC),
    commitmentHex: hex(committed),
    revealedNonceHex: hex(revealedNonce),
    revealedDid,
    expected,
  });
}
commitment({ name: 'did-committed', description: 'The commitment covers nonceC and the DID that step 2 carries.', committed: commitmentOf(inBandNonceC, did), expected: 'PASSES' });
commitment({
  name: 'another-did',
  description: 'Step 2 carries another DID than the one the commitment covers.',
  committed: commitmentOf(inBandNonceC, did),
  revealedDid: otherDid,
  expected: 'COMMITMENT_MISMATCH',
});
commitment({
  name: 'committed-to-nonce-only',
  description: 'The commitment of a provider that does not offer sign-in, SHA-256(nonceC), and a DID in step 2.',
  committed: sha256(inBandNonceC),
  expected: 'COMMITMENT_MISMATCH',
});
commitment({
  name: 'did-left-out',
  description: 'The commitment covers a DID, and step 2 carries none.',
  committed: commitmentOf(inBandNonceC, did),
  revealedDid: null,
  expected: 'COMMITMENT_MISMATCH',
});
commitment({ name: 'no-did', description: 'No DID in either step. The commitment matches; the pairing needs a DID.', committed: commitmentOf(inBandNonceC, null), revealedDid: null, expected: 'DID_REQUIRED' });
commitment({
  name: 'nonce-too-long',
  description: 'The bytes that were committed to, cut one byte later: a nonce of 33 bytes and the rest of the DID.',
  committed: commitmentOf(inBandNonceC, did),
  revealedNonce: Buffer.concat([inBandNonceC, utf8(did.slice(0, 1))]),
  revealedDid: did.slice(1),
  expected: 'COMMITMENT_MISMATCH',
});
assert.equal(commitments.find((v) => v.name === 'committed-to-nonce-only').commitmentHex, inBandVector.commitmentHex);
assert.deepEqual(commitmentOf(Buffer.concat([inBandNonceC, utf8(did.slice(0, 1))]), did.slice(1)), commitmentOf(inBandNonceC, did)); // only the length tells them apart

// The five messages keyed with one grant secret never collide: each starts with its own word and a newline.
const words = ['ask\n', 'provider\n', 'consumer\n', 'replace\n', 'replaced\n'];
for (const a of words) for (const b of words) if (a !== b) assert.ok(!a.startsWith(b) && !b.startsWith(a), `${a} / ${b}`);

// --- output ---------------------------------------------------------------------------
const keyEntry = (key, peer) => ({ seedHex: hex(key.seed), publicKeyHex: hex(key.publicKey), peerId: peer.id, peerIdMultihashHex: hex(peer.multihash) });
const passkeyEntry = (key) => ({
  curve: 'P-256',
  privateKeyHex: hex(to32(key.d)),
  publicKeyCompressedHex: hex(p256Compressed(key.point)),
  publicKeyUncompressedHex: hex(p256Uncompressed(key.point)),
  did: key.did,
  rpId: RP_ID,
});
const out = {
  version: 'ucep-sign-in-v1',
  spec: 'ucep-auth.md §2.1, §4, §5.2, §5.3, §6.2, §6.3, §9',
  pairing: 'provider, consumer and consumerDid are the keys of pairing-v1.json; the replacements and the DID proofs use its transcripts',
  keys: {
    provider: keyEntry(provider, providerPeer),
    consumer: keyEntry(consumer, consumerPeer),
    otherConsumer: keyEntry(otherConsumer, otherConsumerPeer),
    otherProvider: keyEntry(otherProvider, otherProviderPeer),
    consumerDid: { seedHex: hex(consumerDid.seed), publicKeyHex: hex(consumerDid.publicKey), did },
    otherDid: { seedHex: hex(otherDidKey.seed), publicKeyHex: hex(otherDidKey.publicKey), did: otherDid },
    passkey: passkeyEntry(passkey),
    otherPasskey: passkeyEntry(otherPasskey),
  },
  grant: { extensionId, grantId, grantSecretHex: hex(grantSecret), did, scopes },
  otherSecretHex: hex(otherSecret),
  statements,
  signIns,
  replacements,
  didProofs,
  commitments,
};
const target = join(here, 'sign-in-v1.json');
writeFileSync(target, JSON.stringify(out, null, 2) + '\n');
console.log(`wrote ${target}: ${statements.length} statements, ${signIns.length} sign-ins, ${replacements.length} replacements, ${didProofs.length} DID proofs, ${commitments.length} commitments`);
