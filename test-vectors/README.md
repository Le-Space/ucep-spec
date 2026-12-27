# UCEP test vectors

Deterministic vectors, each written by its generator. Only Node 22 built-ins are used, and every output is byte-identical on every run.

| File | Generator | Covers |
|------|-----------|--------|
| [`pairing-v1.json`](./pairing-v1.json) | `node test-vectors/generate.mjs` | The pairing of [`ucep-auth.md`](../ucep-auth.md) |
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
| `nonceCHex`, `commitmentHex` | Consumer nonce and `SHA-256(nonceC)` sent in step 1 |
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
5. In-band mode: check `SHA-256(revealedNonce) = commitment`, then build the transcript and compare `transcriptHashHex` and `sas`.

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
