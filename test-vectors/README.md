# UCEP test vectors

Deterministic vectors, each written by its generator. Only Node 22 built-ins are used, and every output is byte-identical on every run.

| File | Generator | Covers |
|------|-----------|--------|
| [`pairing-v1.json`](./pairing-v1.json) | `node test-vectors/generate.mjs` | The pairing of [`ucep-auth.md`](../ucep-auth.md) |
| [`sign-in-v1.json`](./sign-in-v1.json) | `node test-vectors/generate-sign-in.mjs` | Signing in ([`ucep-auth.md`](../ucep-auth.md), revision 3): the statement, the proofs of a sign-in, the proofs of a replacement, and the DID proof and the commitment of a pairing with a provider that offers sign-in; reads the keys and transcripts of `pairing-v1.json` |
| [`form-templates-v1.json`](./form-templates-v1.json) | `node test-vectors/generate-form-templates.mjs` | The form templates of the [`contacts`](../extensions/contacts.md#form-templates) extension |
| [`contacts-add-v1.json`](./contacts-add-v1.json) | `node test-vectors/generate-contacts-add.mjs` | The [`add`](../extensions/contacts.md#add-scope-contactscardcreate-idempotent) command of the `contacts` extension; reads the countries of `form-templates-v1.json` |

## Pairing: `pairing-v1.json`

Vectors for the invitation mode (§3, §4, §5.1) and the in-band mode (§5.2), each with and without a bound DID. All keys, nonces and secrets are derived from fixed labels with SHA-256 and are **for testing only**.

### `keys`

`provider`, `consumer` and `relay` are Ed25519 libp2p keys: `seedHex` (the 32-byte private seed), `publicKeyHex`, `peerId` (base58btc) and `peerIdMultihashHex` (identity multihash of the protobuf `PublicKey`). `consumerDid` is the Ed25519 key of the consumer's `did:key`, used for `DidProof` format `RAW`.

### `invitation`

`providerPeerId`, `extensionId`, `invitationId`, the secret as `secretHex` and `secretB64url`, `expiresAt` (Unix seconds), the offered `scopes`, and `addrs`: a `/p2p-circuit/webrtc/` and a plain `/p2p-circuit/` address through the relay, since a browser provider cannot be dialed directly. `invitation` is the `web+ucep:pair?…` URI; `link` is the same URI wrapped in the fragment of an `https` link.

### `vectors` (invitation mode)

| Field | Meaning |
|-------|---------|
| `now` | Unix seconds at which the provider evaluates the request |
| `connectionConsumerPeerId` | The consumer PeerId the provider sees on the connection and uses for line 5 |
| `requestedScopes` | Scopes as sent, unsorted |
| `did` | Bound DID, or `null` |
| `transcript`, `transcriptHex` | The seven-line transcript as the consumer built it |
| `proofHex` | `HMAC-SHA256(secret, transcript)` |
| `transcriptHashHex` | `SHA-256(transcript)` |
| `sas` | Six-digit short authentication string (§4) |
| `didSignatureHex` | Ed25519 signature by `consumerDid` over the 32-byte `transcriptHash`, if `did` is set |
| `expected` | `GRANTED` or the error code the provider must return |

Cases: `granted`, `granted-with-did`; `wrong-consumer-peer` (proof made with the provider's PeerId in line 5 → `PAIRING_PROOF_INVALID`); `expired` (`now = expiresAt + 1` → `INVITATION_EXPIRED`); `expires-now` (`now = expiresAt`, still valid → `GRANTED`); `scope-not-offered` (valid proof, but a scope the invitation does not offer → `SCOPE_NOT_OFFERED`).

### `inBandVectors`

| Field | Meaning |
|-------|---------|
| `pairingId` | Chosen by the provider in its answer to step 1 |
| `nonceCHex`, `commitmentHex` | Consumer nonce and `SHA-256(nonceC)` sent in step 1. That is the commitment at a provider that does not offer sign-in; for one that does see [`commitments`](#commitments) |
| `noncePHex` | Provider nonce, sent in the answer to step 1 |
| `revealedNonceHex` | The nonce the consumer reveals in step 2 |
| `transcript`, `transcriptHex`, `transcriptHashHex`, `sas` | The nine-line in-band transcript and its SAS, present when the reveal is valid |
| `didSignatureHex` | As above, over the in-band `transcriptHash` |
| `expected` | `PENDING_THEN_GRANTED` (the provider answers `PENDING` until its human confirms the SAS) or an error code |

Cases: `in-band-sas`, `in-band-sas-with-did`, `in-band-commitment-mismatch` (the revealed nonce does not hash to the commitment → `COMMITMENT_MISMATCH`).

### Checking a pairing implementation

1. Derive the PeerIds and the DID from `publicKeyHex` and compare.
2. Build the invitation URI from the `invitation` fields and compare it with `invitation`; parse it and get the same fields back.
3. Invitation mode, as the consumer: build the transcript, compare `transcriptHex`, `proofHex`, `transcriptHashHex`, `sas` and `didSignatureHex` (Ed25519 is deterministic, so signatures match byte for byte).
4. Invitation mode, as the provider: rebuild the transcript with `connectionConsumerPeerId`, run the checks of §5.1 in order at time `now`, and compare the outcome with `expected`.
5. In-band mode, as a provider that does not offer sign-in: check `SHA-256(revealedNonce) = commitment`, then build the transcript and compare `transcriptHashHex` and `sas`.

## Signing in: `sign-in-v1.json`

Vectors for the statement (§6.2), the three proofs of a sign-in (§6.3), the two proofs of a replacement (§4, §5.3), and the DID proof (§9) and the in-band commitment (§5.2) of a pairing with a provider that offers sign-in, all of [`ucep-auth.md`](../ucep-auth.md). The generator carries a reference implementation of the rules (`checkStatement`, `providerFirst`, `consumerChecks`, `providerSecond`, `providerReplaces`, `consumerAfterGranted`, `checkDidProof`, `checkReveal`). It asserts that every vector gets the outcome it is written for, and that every refused statement breaks the rule it names. All keys, nonces and secrets are derived from fixed labels with SHA-256 and are **for testing only**.

A statement proof is `WEBAUTHN` with the UV flag, or `RAW` where the document of the extension allows it ([ucep-auth.md §6.2](../ucep-auth.md#62-the-statement)). Every vector says in `rawStatementAllowed` what its extension allows. The `WEBAUTHN` proofs are assertions of a P-256 passkey, signed with the deterministic nonce of RFC 6979 so that every run of the generator gives the same bytes. The `RAW` proofs are Ed25519, as the DID proofs of `pairing-v1.json` are. A `RAW` proof with a P-256 key and the limit of 4 KiB are left to the tests of an implementation. A `WEBAUTHN` proof counts only from a P-256 key ([ucep-auth.md §9](../ucep-auth.md#9-binding-a-did-optional)).

The vectors cover what can be computed: texts, hashes, proofs, and the answer to one request. What depends on what a provider remembers is left to the tests of an implementation: a second request on another connection than the first, a pending sign-in used twice or after 2 minutes, a command on a connection that did not sign in, the limits per connection and per grant, a session whose statement ends, a grant that is revoked or replaced while a session is live or a command runs, a request that differs from the pairing the human was shown, and what a consumer sends to an address it dropped.

### `keys`, `grant`

`provider`, `consumer` and `consumerDid` are the keys of `pairing-v1.json`. `otherConsumer` and `otherProvider` are two more libp2p keys, and `otherDid` a second `did:key`. `passkey` and `otherPasskey` are two P-256 keys as a passkey has them: `privateKeyHex`, the public key compressed and uncompressed, the `did` (a `did:key` with the compressed point) and `rpId`, the relying party ID whose hash their assertions carry. `grant` is the grant the vectors sign in to: `extensionId`, `grantId`, `grantSecretHex`, the `did` it bound and its `scopes`. `otherSecretHex` is a secret that is not the grant's.

### `statements`

| Field | Meaning |
|-------|---------|
| `now` | Unix seconds at which the provider checks the statement |
| `connectionConsumerPeerId` | The consumer PeerId the provider sees on the connection |
| `statement`, `statementHex` | The statement as sent |
| `statementHashHex` | `SHA-256(statement)`, which the proof signs |
| `rawStatementAllowed` | Whether the document of the extension allows a `RAW` statement |
| `proof` | The `DidProof`: `format` and `signatureHex`, and for `WEBAUTHN` also `authenticatorDataHex`, `clientDataJSON` and `clientDataJSONHex`. `RAW`: an Ed25519 signature over those 32 bytes. `WEBAUTHN`: an assertion with those 32 bytes as its challenge; the signature is ECDSA in ASN.1 DER over `authenticatorData ‖ SHA-256(clientDataJSON)` |
| `expected` | `ACCEPTED` or `STATEMENT_REFUSED` |
| `rule` | For a refused one: `form`, `proof-format`, `proof`, `user-verification`, `peer`, `lifetime`, `issued-ahead` or `ended` |

As for the templates, `rule` is for people, and each refused statement breaks one rule only. The accepted ones pin the edges: checked exactly at its end, issued exactly 120 seconds ahead, and one signed ahead for a later day and checked in its time. `other-did` is a good statement of another DID; it is refused only as a sign-in to this grant. The refused ones change one thing each: one second past the end, 121 seconds ahead, one second more than 24 hours, an end that is not after the issue, the PeerId of another key, the connection's PeerId written as a CID, another key's signature, text altered after signing, and the form (another literal, a leading zero, a sign, a fraction, sixteen digits, a trailing newline, four and six lines, CR LF). `did-not-a-key` names a DID whose key cannot be read, so its proof cannot verify.

The statements of the passkey are checked at an extension that does not allow a `RAW` statement. `passkey-user-verified` carries the UP and the UV flag and is accepted. The UP flag alone, the UV flag alone and no flag at all are refused (`user-verification`). An assertion over the hash of another statement, one of type `webauthn.create` and one of another passkey are refused (`proof`). `raw-not-allowed` is the statement of `valid` with its `RAW` proof at such an extension (`proof-format`).

### `signIns`

One sign-in each, as far as it gets.

| Field | Meaning |
|-------|---------|
| `now` | Unix seconds at which the provider answers |
| `connectionProviderPeerId`, `connectionConsumerPeerId` | The two PeerIds of the connection, from which the provider builds lines 4 and 5 of `ask` and lines 5 and 6 of `transcript` |
| `rawStatementAllowed` | Whether the document of the extension allows a `RAW` statement |
| `providerHolds` | The grants the provider holds: `grantId`, `grantSecretHex`, `did`, `expired`, and `replaced` for a grant whose record it still keeps after another one took its place |
| `first` | The first request: `grantId`, `nonceCHex`, `ask` and `askHex` as the consumer built it, `proofAHex` |
| `expectedFirst` | `PENDING` or `SIGN_IN_FAILED` |
| `answer` | The `PENDING` answer: `signInId`, `noncePHex`, `transcript` and `transcriptHex`, `proofPHex`; `madeWithSecretHex` when the peer that answers is not the provider |
| `expectedConsumer` | `CONTINUES` when `proofP` verifies for the consumer, `STOPS` when it does not |
| `second` | The second request: `signInId`, `did`, the name of the statement in `statements` with `statementHex`, `statementHashHex` and `statementProof` (as `proof` above), and `proofCHex` |
| `expected` | `GRANTED` or the error code of the second answer |
| `providerTime` | With `STATEMENT_REFUSED`: the time the answer carries |

Cases: `granted`; `unknown-grant`, `wrong-proof-a` and `grant-replaced` (the same answer); `proof-a-for-another-provider` and `proof-a-from-another-connection` (a proof made for other PeerIds than the connection's); `wrong-proof-p` (the consumer stops); `wrong-proof-c`; `proof-c-over-another-statement`; `grant-expired` (proved first, `GRANT_EXPIRED` after `proofC`); `statement-ended`; `did-field-differs`; `did-mismatch` (a holder of the secret with another DID's statement); `statement-of-another-peer` (a holder of the secret with the consumer's statement, on a connection of its own PeerId); and three at an extension that does not allow a `RAW` statement, in which all three proofs hold and the statement's proof decides: `granted-with-passkey`, `passkey-user-not-verified` and `raw-statement-not-allowed`.

### `replacements`

| Field | Meaning |
|-------|---------|
| `mode` | `invitation` or `in-band` |
| `pairingTranscriptOf`, `transcript`, `transcriptHex` | The transcript of the pairing the proofs are sent in, taken from `pairing-v1.json`; in `another-did` with line 7 replaced |
| `pairingDid` | The DID the new pairing binds |
| `providerHolds` | As above |
| `replaceGrantId`, `replaceProofHex` | What the `PairRequest` carries |
| `expected` | `REPLACED` or `REPLACE_REFUSED`: the three conditions of §5.3 |
| `newGrantId`, `replacedProofHex` | What `GRANTED` carries; `replacedProofHex` is `null` when it carries none |
| `expectedConsumer` | `DROPS_OLD` when `replacedProof` verifies, `KEEPS_BOTH` when it does not or is missing |

Cases: `replace-with-invitation`, `replace-in-band`, `replace-expired-grant`; `wrong-replace-proof`; `replace-proof-from-another-pairing`; `another-did`; `unknown-grant` (also a revoked one); `grant-already-replaced` (a replaced grant cannot be named again); `another-grant-of-the-same-did` (only the grant that is named and proved is replaced); and three answers a true provider would not give, which the consumer does not accept as a replacement: `granted-without-replaced-proof`, `wrong-replaced-proof`, `replaced-proof-for-another-grant-id`.

### `didProofs`

The DID proof of a pairing, as the provider checks it (§9; §5.1 checks 6 and 7, §5.2 checks 3 and 4).

| Field | Meaning |
|-------|---------|
| `mode` | `invitation` or `in-band` |
| `providerOffersSignIn` | Whether the provider offers sign-in for the extension |
| `rawStatementAllowed` | Whether the document of the extension allows a `RAW` statement |
| `pairingTranscriptOf`, `transcript`, `transcriptHashHex` | The transcript the proof is over, taken from `pairing-v1.json`; for the passkey with its DID in line 7, and without a DID with an empty line 7 |
| `did`, `didProof` | What the `PairRequest` carries, `didProof` as `proof` in `statements`; both `null` in `no-did` |
| `expected` | `PASSES` when these two checks let the pairing go on, else the error code |

Cases: `user-verified` and `user-present-only`, each with an invitation and in-band; `user-present-only-without-sign-in` (the same proof passes where sign-in is not offered); `verified-not-present` and `no-flags`; `proof-of-another-pairing`; `statement-as-did-proof` (a statement is not the proof of a pairing); `webauthn-with-ed25519-key` (`WEBAUTHN` is defined for P-256 only); `raw-not-allowed` and `raw-allowed`; `unknown-format`; `no-did`.

### `commitments`

Step 2 of an in-band pairing at a provider that offers sign-in: the nonce and the DID against the commitment of step 1 (§5.2, check 2), and whether there is a DID (check 3). The nonce and the DID are those of `in-band-sas-with-did` in `pairing-v1.json`, whose transcript and `sas` hold here as well.

| Field | Meaning |
|-------|---------|
| `nonceCHex`, `commitmentHex` | The consumer's nonce, and the commitment it sent in step 1: `SHA-256(nonceC ‖ did)` over the 32 bytes and the UTF-8 of the DID |
| `revealedNonceHex`, `revealedDid` | What step 2 carries; `revealedDid` is `null` when it carries no DID |
| `expected` | `PASSES`, `COMMITMENT_MISMATCH` or `DID_REQUIRED` |

Cases: `did-committed`; `another-did`; `committed-to-nonce-only` (the commitment for a provider that does not offer sign-in); `did-left-out`; `no-did` (the commitment matches, the DID is missing); `nonce-too-long` (the same bytes cut elsewhere: a nonce is 32 bytes).

### Checking a sign-in implementation

1. For each of `statements`, check `statementHex` with `proof`, at an extension that allows a `RAW` statement or not as `rawStatementAllowed` says, for a connection from `connectionConsumerPeerId` at time `now`, and compare `expected`. As the consumer, build the accepted statements from their lines and compare `statementHex` and `statementHashHex`, and for a `RAW` proof also `signatureHex` (Ed25519 is deterministic). An ECDSA signature differs from run to run unless the signer follows RFC 6979, and a passkey does not: an implementation checks the `WEBAUTHN` proofs here and does not compare its own with them.
2. For each of `signIns`, as the provider: hold the grants of `providerHolds`, answer `first` on a connection with the two PeerIds given, and compare `expectedFirst`. Where it is `PENDING`, answer with `signInId` and `noncePHex` and compare `proofPHex` (not in `wrong-proof-p`, where another peer answers); then answer `second` at time `now` and compare `expected`.
3. For each of `signIns`, as the consumer: build `ask` and `proofAHex`; check `proofPHex` of `answer` and compare `expectedConsumer`; build `proofCHex` (in `wrong-proof-c` and `proof-c-over-another-statement` it is wrong on purpose).
4. For each of `replacements`, as the provider: check `replaceProofHex` for `replaceGrantId` in a pairing with `transcript`, compare `expected`, and compare `replacedProofHex` where the outcome is `REPLACED`. As the consumer: build `replaceProofHex` (in `wrong-replace-proof`, `replace-proof-from-another-pairing` and `another-grant-of-the-same-did` it is wrong on purpose), then check `replacedProofHex` for `newGrantId` and compare `expectedConsumer`.
5. For each of `didProofs`, as a provider that offers sign-in or not as `providerOffersSignIn` says: check `did` and `didProof` over `transcriptHashHex`, and compare `expected`. The signatures of a passkey are not compared, as above.
6. For each of `commitments`, as a provider that offers sign-in: check `revealedNonceHex` and `revealedDid` against `commitmentHex`, and compare `expected`. As the consumer: compute `commitmentHex` of `did-committed` from `nonceCHex` and `revealedDid`.

## Form templates: `form-templates-v1.json`

Vectors for the [form templates](../extensions/contacts.md#form-templates) of the `contacts` extension. The generator carries a reference implementation of the rules (`readFile`, `checkCid`, `checkTemplate`, `checkValues`, `renderIntro`). It asserts that every vector gets the outcome it is written for, and that every refused vector breaks the rule it names. All data are made up.

`rule` and `at` (a JSON Pointer into the template or the values) say which rule a refused vector breaks and where; they are for people. An implementation has to reach the same outcome, not use the same rule names. Each refused vector breaks one rule only, so an implementation refuses it whichever rule it checks first.

### `countries`

`officiallyAssigned` holds the 249 officially assigned ISO 3166-1 alpha-2 codes, from tzdata's `iso3166.tab` (public domain), current as of 2024-02-29; `alsoAccepted` holds `XK`. A `country` value is one of these, in upper case.

### `files`

The bytes of a block, as a provider reads them once their CID checked out: `bytesBase64`, or the bytes of the vector `bytesFrom` followed by spaces (0x20) up to `padWithSpacesTo` bytes; their `size`; and `expected`, `valid` or `template-invalid`. Cases: the minimal template indented and without white space; exactly 32 KiB and one byte more; a byte order mark; bytes that are not UTF-8; text that is not JSON; and a `\u0009` escape that decodes to a control character.

### `cids`

A `template` argument (`cid`) and the block the provider fetched for it (`block`, a vector of `files`), with `expected` `accepted` or `template-invalid`. Cases: the json and raw codecs; base58btc and upper-case base32; a CIDv0; the dag-pb codec; SHA-512; and the CID of another block.

### `templates`

| Field | Meaning |
|-------|---------|
| `template` | The parsed template |
| `expected` | `valid` or `template-invalid` |
| `font` | For a valid template whose look names a font: the font the form uses, `sans-serif` for a name the provider does not know |
| `rule`, `at` | For a refused one: the rule it breaks, and where |

The valid ones pin the edges a template may reach: 60 characters outside the BMP (120 UTF-16 code units), a trailing space that trimming removes, ten languages with script and region subtags, ten extra fields, a contrast of 4.54:1, a text without a second language. The refused ones change one thing each, grouped by shape, languages and texts, fields, extra fields and look.

### `values`

The values of a saved form, checked against a template of `templates` (`template`, by name) as a provider checks a card that arrives from a form page. `values` holds the fields by name and the extra fields under `extras` by key; `expected` is `accepted` or `refused`. This shape belongs to the vectors only: how a saved form reaches the address book is up to the provider.

### `intro`

An `intro` with `{inviter}`, the inviter's card (`inviter`, with `name` and `organization`), and the text the form shows (`expected`).

### Checking a template implementation

1. For each of `files`, read the bytes as your provider reads a fetched block, check the template, and compare with `expected`.
2. For each of `cids`, check `cid` against the bytes of its `block`.
3. For each of `templates`, check `template`, and compare `expected`, and `font` where given.
4. For each of `values`, check `values` against the named template.
5. For each of `intro`, fill in the inviter and compare.

In JavaScript, three things differ from the obvious code: count characters as code points (`[...s].length`), not `s.length`; compile a pattern with the `v` flag, on its own before anchoring it; and replace `{inviter}` without the `$` patterns of `String.prototype.replace`. `new TextDecoder()` drops a byte order mark silently; read with `ignoreBOM: true` to see it.

## `add`: `contacts-add-v1.json`

Vectors for the [`add`](../extensions/contacts.md#add-scope-contactscardcreate-idempotent) command of the `contacts` extension. The generator carries a reference implementation of the rules (`checkAdd`, and `AddressBook` for one consumer's requests). It asserts that every vector gets the outcome it is written for, and that every refused vector breaks the rule it names. The countries are those of `form-templates-v1.json`, which the generator reads. All data are made up.

### `cards`

| Field | Meaning |
|-------|---------|
| `args` | The arguments of `add`: `id` and `card` |
| `expected` | `accepted` or `refused` |
| `cardName` | For some accepted ones: the name the card gets when `args` gives only its parts |
| `rule`, `at` | For a refused one: the rule it breaks, and the JSON Pointer the error's `field` names |
| `reason` | `card-invalid` when `at` points into the card; absent for `id` and members beside it |

As for the templates, `rule` is for people, and each refused vector breaks one rule only. The accepted ones pin the edges: empty strings that count as absent, trimming before a limit, 100 characters outside the BMP, an id of 64 characters, five entries of each kind and ten extra fields, `XK`. The refused ones change one thing each: the arguments, the id, members the card does not have (`ref`, `truncated` and `apps` among them), a card without a name, lengths, control characters, lists, addresses, labels, values, e-mail addresses, countries and extra keys.

### `sequences`

Requests of one consumer to one address book within one hour, with a limit of `limitPerHour`. Each step's `expected` is `{ "added": true }` (a new card), `{ "sameAs": i }` (the card step `i` added, nothing added now) or `{ "refused": "card-invalid" | "too-many-cards" }`; `cards` is how many cards the address book holds at the end. They pin that a known `id` answers its first card whatever the card holds now and does not count toward the limit, that two ids with one name make two cards, and that a refused card leaves its id unused.

### Checking an `add` implementation

1. For each of `cards`, call `add` with `args` on an address book with no earlier ids, and compare `expected`; for a refused one, the error's `field` with `at` and its `reason`.
2. For each of `sequences`, start an address book with no ids and a limit of `limitPerHour`, send the steps in order, and compare each answer: an added card gets a new `ref`, a `sameAs` step the `ref` of that step.
