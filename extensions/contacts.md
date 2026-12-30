# Extension `contacts`

| Extension ID | Version | Status | Scopes |
|--------------|---------|--------|--------|
| `contacts` | 0.5.0 | Working Draft | yes |

Protocol ID: `/uc/extension/contacts/0.5.0`

An address book offers this extension so that other apps can use the cards in it: a consumer **searches** the cards as its user types, takes over the **card** its user picks, **adds** a card its user typed in, also while the address book is closed, through a **mailbox** on a relay, asks for a one-time **form link** through which a new contact adds their own card to the address book, and sees which **apps** the user's contacts show the user, so that it can offer to work with them. The form is made from a **form template** the consumer publishes and the address book's user adds once; its format is part of this extension ([Form templates](#form-templates)).

The address book answers only while it is open ([ucep.md §5.1](../ucep.md#51-browser-mobile-and-relayed-connections)). It is not a server, and this extension gives a consumer no way to read cards while it is closed. A consumer can still hand over new cards meanwhile: it leaves them, sealed, in a mailbox on a relay, and the address book adds them when it opens ([Mailboxes](#mailboxes)).

All examples use made-up data.

```
consumer                                     address book (provider), open in a tab or on a phone
  "Connect address book"   ── pairing, once ─▶  grant { user's DID, scopes }
  user types "muster"      ── search ────────▶  up to ten matches: name, organization, city
  user picks one           ── get ───────────▶  the card: name, addresses, e-mails, phones, extras
  "Also save in contacts"  ── add ───────────▶  a new card, marked with the consumer that added it
  … while it is closed     ── into mailbox ──▶  relay keeps it, sealed ─▶ added when the address book opens
  "New contact by link"    ── form-link ─────▶  a one-time link to a form made from a template
                                                  └─▶ the new contact opens it, fills it in and saves:
                                                      their card is in the address book, and search finds it
  "Your contacts' apps"    ── apps ──────────▶  the apps the cards show: contact, provider link, label
```

## Terms

- **User**: the person whose address book the provider holds, and who pairs it with consumers. On the form page the user is the **inviter**.
- **Card**: one entry of the address book: a name or an organization, with addresses, e-mail addresses, phone numbers and extra fields.
- **Consumer's user**: the person who uses the consumer. Their DID is bound to the grant ([Pairing](#pairing)).
- **New contact**: a person who receives a form link and fills in the form. They need no app and no account.
- **Characters** are Unicode code points. Every length in this document counts characters, after trimming white space at both ends.

## Scopes

| Scope | Description shown to the user |
|-------|-------------------------------|
| `contacts:card:search` | Search all cards in your address book, also those of family and friends, by name, organization or city, and see the name, organization and city of up to ten matches at a time. |
| `contacts:card:read` | Read any card in your address book in full: name, organization, title, addresses, e-mail addresses, phone numbers and extra fields. |
| `contacts:card:create` | Add new cards to your address book, also while it is closed: they wait sealed on a relay until it opens. It cannot change or remove a card, and every card it adds is marked with its name. |
| `contacts:form-link:create` | Create one-time links to a form, made from a form template you added, through which someone can add their card to your address book. |
| `contacts:app:read` | See which apps your contacts show you, with your contacts' names, so that your apps can offer to work with theirs. |

A grant for `contacts:card:read` covers every card, not only the ones the user picked ([Security and privacy](#security-and-privacy)).

## Pairing

A consumer pairs in either mode of [ucep-auth.md](../ucep-auth.md) and MUST bind its user's DID ([ucep-auth.md §9](../ucep-auth.md#9-binding-a-did-optional)): a grant of this extension opens the address book to a person, not only to an app. The provider:

- refuses a `PairRequest` without `did` with `DID_REQUIRED` ([ucep-auth.md §7](../ucep-auth.md#7-errors));
- grants only after its user has seen the consumer's label, its DID and the scopes, and has confirmed the code. With an invitation it therefore uses confirmation ([ucep-auth.md §5.1](../ucep-auth.md#51-with-an-invitation)), never an immediate grant;
- shows the DID by a name its user knows where it can, for example when it is the user's own DID or one of their contacts', and otherwise in a short form, also in the list of grants ([ucep-auth.md §8](../ucep-auth.md#8-revocation-and-expiry));
- keeps the grants of each address book apart when it holds several on one device: a grant made for one opens no other.

**Fewer scopes.** The provider MAY grant fewer scopes than the consumer requested, for example when its user unticks one in the pairing dialog; `GRANTED` lists the scopes it granted ([ucep-auth.md §5.2](../ucep-auth.md#52-in-band-without-an-invitation)). A provider SHOULD show each requested scope with its description and let its user leave any of them out. A consumer reads the scopes it was granted and offers its user only what they allow; when it needs one it lacks, it asks its user to pair again.

**Pairing again replaces the grant.** This is how a consumer that was paired before it asked for a scope gets it. Which grant is replaced depends on whether the address book offers sign-in ([ucep-auth.md §6.1](../ucep-auth.md#61-offering-sign-in)):

- **It does:** the provider replaces the grant that the consumer names and proves in its `PairRequest` ([ucep-auth.md §5.3](../ucep-auth.md#53-pairing-again-replacing-a-grant)), never "the grant of that DID": several apps of one person stay paired side by side. Before granting, its user sees which grant the new one takes the place of. What the provider keeps per grant passes to the new one: what it remembers for [`add`](#add-scope-contactscardcreate-idempotent), the templates declined for the grant and its open form links ([`form-link`](#form-link-scope-contactsform-linkcreate-idempotent)). A pairing that names no grant stands beside the others, and the list of grants then shows one entry more.
- **It does not:** when a consumer pairs again with the same PeerId and the same address book, the provider replaces the consumer's grant with the new one instead of keeping both. What the provider keeps per consumer for [`add`](#add-scope-contactscardcreate-idempotent) stays.

Either way the old grant opens nothing from then on, and the list of grants shows one entry for the consumer. The new grant gets a new mailbox ([`mailbox`](#mailbox-scope-contactscardcreate)), and the old one is no longer read: a consumer sends again every card it is not sure arrived ([Leaving a card](#leaving-a-card)).

**When an address book begins to offer sign-in**, a grant made before has no secret and cannot be named: the consumer pairs once more, and nothing passes over ([ucep-auth.md §6.1](../ucep-auth.md#61-offering-sign-in)). A card it sends again with an `id` the old grant used is then added a second time. A consumer therefore empties its mailbox and waits for the answers it has open before its address book begins to offer sign-in.

An address book that does not offer sign-in keeps grants that belong to a PeerId. That kind of grant is kept for the change-over only, and revision 4 of UCEP removes it ([ucep-auth.md §6](../ucep-auth.md#6-authorizing-commands)). "It does not" above ends with it, as does every other sentence of this document on such an address book.

## Which cards

`search` and `get` answer every card in the address book, also those of family and friends: the scopes' descriptions say so, and the user grants them to a person they have seen. A provider MAY leave cards out, for example the user's own card, or cards its user hid from apps. It then leaves them out of `search`, `get` and [`apps`](#apps-scope-contactsappread) alike, and `get` answers the `ref` of such a card exactly as it answers an unknown one. When the user hides a card, these commands stop answering it at once.

## The card

`get` returns a card in this form, and a form made from a template ([Fields](#fields)) fills one.

```json
{
  "ref": "k2v8d3f1q9",
  "name": "Erika Mustermann",
  "givenName": "Erika",
  "familyName": "Mustermann",
  "organization": "Beispiel GmbH",
  "title": "Buyer",
  "addresses": [
    { "label": "work", "street": "Musterstraße 1", "postalCode": "12345", "city": "Musterstadt", "country": "DE" }
  ],
  "emails": [{ "label": "work", "value": "erika.mustermann@example.org" }],
  "phones": [{ "label": "work", "value": "+49 123 456789" }],
  "extras": [{ "key": "department", "label": "Department", "value": "Purchasing" }]
}
```

| Field | Rule |
|-------|------|
| `ref` | Names this card in this address book. REQUIRED. See below. |
| `name` | The full name as the card shows it. OPTIONAL. |
| `givenName`, `familyName` | The parts of the name, when the card keeps them apart. OPTIONAL. |
| `organization` | OPTIONAL. A card has at least one of `name` and `organization`. |
| `title` | The person's job title. OPTIONAL. |
| `addresses` | `[{ "label", "street"?, "postalCode"?, "city"?, "region"?, "country"? }]`, each with at least one field besides `label`. REQUIRED, MAY be empty. `region` is a state or province. |
| `emails` | `[{ "label", "value" }]`. REQUIRED, MAY be empty. |
| `phones` | `[{ "label", "value" }]`, `value` as the card holds it. REQUIRED, MAY be empty. |
| `extras` | `[{ "key", "value", "label"? }]`: the extra fields forms have added to the card ([Extra fields](#extra-fields)). `label` is the field's label in the language the form was shown in. REQUIRED, MAY be empty. |
| `truncated` | `true` when the provider left out entries or shortened text to keep within the [limits](#limits). OPTIONAL. |

- **Labels**: an address or an e-mail address is `work`, `home` or `other`; a phone number is `work`, `mobile`, `home` or `other`. A consumer treats a label it does not know as `other`.
- **Order** is the card's: the first entry of each kind is the primary one.
- **`country`** is an [ISO 3166-1][iso3166] alpha-2 code in upper case (`DE`, `FR`, `CH`), an officially assigned one or `XK`. It is absent when the card does not say, or when an older card names its country in free text that the provider cannot map to exactly one code. In that case the consumer asks its user. Consumers show the country's name in their user's language.
- **Strings** are given as the card holds them, in the card's own language, in Unicode NFC, without control characters. Other languages a card may keep are not part of this version.

**`ref`** is opaque: at most 64 characters from `[A-Za-z0-9_-]`. It MUST stay the same for a card across restarts and after the card is edited, and SHOULD be the same on every device that holds the same address book, so that a consumer can keep it and refresh the card later with `get`. A `ref` is never given to another card, also not after its card was removed. A provider SHOULD derive it, for example from a hash of the card's identifier in the address book, rather than expose an identifier that means something elsewhere, such as a contact's key. A consumer keeps a `ref` together with the provider it came from: with its grant there, where the address book offers sign-in, since the provider's PeerId may change ([ucep-auth.md §6.5](../ucep-auth.md#65-knowing-the-provider)).

## Apps on a card

A card in the address book MAY carry `apps`: the apps its owner shows the user, so that the user's own apps can offer to work with them.

```json
"apps": [
  { "link": "web+ucep:peer?v=1&peer=12D3KooWNwxuvbxdgRfVHKgGBXjfEc6VMVT2pKZoKzsqAvNT5jie&addr=%2Fdns4%2Frelay.example.org%2Ftcp%2F443%2Fwss%2Fp2p%2F12D3KooWRRTABGpNfhK6AsTtgKunE3UDqZD4wTt7S7kheKr3kXtL%2Fp2p-circuit&ext=invoice", "label": "Invoices" }
]
```

| Field | Rule |
|-------|------|
| `link` | A provider link ([ucep.md §4.2](../ucep.md#42-adding-a-provider-by-peerid)) in its `web+ucep:peer?…` form, not wrapped in an `https:` URL, that names at least one extension in `ext`. Printable ASCII, at most 1000 characters. |
| `label` | The app's name, as the card's owner gave it: 1 to 60 characters. |

- **Its owner chooses.** Which apps a card shows, and to whom, is up to the card's owner, as for every other field of the card. A card in the user's address book therefore carries the apps that this contact shows the user, and the user's own card the apps the user chose to show.
- **At most 8 entries**, each `link` once. A provider answers only entries that keep to these rules. It leaves out, without an error, an entry whose `link` is not such a provider link (another scheme, a `peer` that is not a valid PeerId, an `ext` that is missing or not an extension ID, too long) or whose `label` breaks its rule, and every entry past the eighth.
- **Only through [`apps`](#apps-scope-contactsappread).** In this version `search` and `get` do not return `apps`, so that `contacts:card:read` does not tell who uses which app. Nor can a consumer set `apps`: it is not one of the members [The card](#the-card) lists, so `add`, and with it a mailbox, refuses a card that has it ([`add`](#add-scope-contactscardcreate-idempotent)), and a form saves only the fields its template asks for ([The form page](#the-form-page)).
- **Where the entries of the user's own card come from** (informative). The address book knows the apps paired with it by their grants, and by the PeerId each has while it is connected: where the address book offers sign-in, a PeerId is the address of the moment ([ucep.md §5.2](../ucep.md#52-peerids-and-keys)). It reads their manifests as any consumer does ([ucep.md §4](../ucep.md#4-discovery)) and offers its user those that serve an extension themselves, each with a provider link made from the PeerId the app has then, its addresses and the extension IDs. Nothing goes onto a card that the user did not choose, and a sign-in never changes a card. A link goes stale when the app renews its key; how an entry follows the app is not part of this version.

## Commands

All arguments are passed as `argsJson`. Timestamps are ISO 8601 with an offset.

### `help` (public)

Returns `{ "commands": [ { "name", "syntax", "description", "scope" } ] }`.

### `search` (scope `contacts:card:search`)

Arguments:

```json
{ "query": "muster", "limit": 10 }
```

| Field | Rule |
|-------|------|
| `query` | 2 to 100 characters. REQUIRED. |
| `limit` | 1 to 10. OPTIONAL, default 10. |

**Matching.** The query is split at white space into words. A card matches when every word is the beginning of a word in the card's `name`, its `organization` or the `city` of one of its addresses, where words are separated by white space or punctuation. Comparisons ignore case and diacritics (`müller` finds "Müller", `muller` finds it too). A provider MAY rank matches as it sees fit; RECOMMENDED is matches in the name before matches in the organization before matches in a city, and then alphabetical order.

Result:

```json
{
  "cards": [
    { "ref": "k2v8d3f1q9", "name": "Erika Mustermann", "organization": "Beispiel GmbH", "city": "Musterstadt" },
    { "ref": "p7c0x4m2n5", "organization": "Muster & Co. KG", "city": "Beispielhausen" }
  ],
  "more": false
}
```

| Field | Rule |
|-------|------|
| `cards` | At most `limit` matches, each with `ref`, `name` and `organization` as in [The card](#the-card), and `city`. No match gives an empty list, not an error. |
| `city` | The city that matched, or else the city of the card's first address. Absent when the card names no city. |
| `more` | `true` when more cards match than were returned, so the consumer can ask its user to type more. |

A search answer carries nothing else of a card. A consumer SHOULD search only once its user has typed at least two characters and has paused (RECOMMENDED: 250 ms), and SHOULD NOT search on its own.

### `get` (scope `contacts:card:read`)

Arguments: `{ "ref": "k2v8d3f1q9" }`.

Result: the card, as in [The card](#the-card).

A consumer MUST call `get` only for a card its user picked, or to refresh a card it keeps. An unknown `ref`, the `ref` of a removed card and the `ref` of a card the provider leaves out ([Which cards](#which-cards)) all give `INVALID_ARGUMENTS` with `field: "ref"` and `reason: "unknown-card"`, never a hint that the card exists.

### `apps` (scope `contacts:app:read`)

Lists the apps that the cards in the address book show ([Apps on a card](#apps-on-a-card)).

Arguments:

```json
{ "ext": "invoice", "limit": 20 }
```

| Field | Rule |
|-------|------|
| `ext` | An extension ID ([ucep.md §3](../ucep.md#3-protocol-id)): only entries whose `link` names it in `ext`. OPTIONAL; without it, every entry. |
| `limit` | 1 to 20. OPTIONAL, default 20. |
| `after` | The `next` of the previous answer, to read on. OPTIONAL. |

Result:

```json
{
  "apps": [
    { "ref": "k2v8d3f1q9", "name": "Erika Mustermann", "link": "web+ucep:peer?v=1&peer=12D3KooWNwxuvbxdgRfVHKgGBXjfEc6VMVT2pKZoKzsqAvNT5jie&ext=invoice", "label": "Invoices" }
  ],
  "next": "Qm9vazI"
}
```

| Field | Rule |
|-------|------|
| `apps` | At most `limit` entries, one for each app on a card: the card's `ref`, its `name` (or, when it has none, its `organization`), and the entry's `link` and `label`. No entry gives an empty list, not an error. The user's own card is left out: its apps are the user's own. |
| `next` | Present when more entries follow: at most 64 characters from `[A-Za-z0-9_-]`, opaque, to pass as `after`. |

- The provider keeps the same order from page to page. When cards change while a consumer reads on, it may see an entry twice or miss one. An `after` the provider no longer knows gives `INVALID_ARGUMENTS` with `field: "/after"`, and the consumer starts again without it.
- A provider SHOULD answer at most 100 calls of `apps` per grant an hour (RECOMMENDED), and further calls with `RATE_LIMITED`, `reason: "too-many-requests"` and `retryAfterMs`.

The consumer:

1. **Treats every entry as a candidate**, not as a fact. It confirms the app by identify and by the manifest of the peer itself before it shows the app as available ([ucep.md §4](../ucep.md#4-discovery)).
2. **Checks only while its user looks** at the overview of these apps, and each peer at most once per 60 seconds ([ucep.md §4.1](../ucep.md#41-catalogue-and-online-status)).
3. **Shows each app as an offer with the contact's name**, for example "Erika Mustermann shows you Invoices", once confirmed with the manifest's `name` beside `label`, since `label` is what the contact wrote. It shows these strings as text only.
4. **Pairs nothing by itself.** Its user starts a pairing, which runs as [ucep-auth.md](../ucep-auth.md) says. An entry is not an invitation.
5. SHOULD NOT keep the answer longer than it shows the overview, and MUST NOT pass it on.

### `add` (scope `contacts:card:create`, idempotent)

Adds a new card to the address book.

Arguments:

```json
{
  "id": "c-2026-0042",
  "card": {
    "givenName": "Max",
    "familyName": "Mustermann",
    "organization": "Muster & Co. KG",
    "addresses": [{ "label": "work", "street": "Beispielweg 7", "postalCode": "54321", "city": "Beispielhausen", "country": "DE" }],
    "emails": [{ "label": "work", "value": "max.mustermann@example.org" }],
    "extras": [{ "key": "customer-number", "label": "Customer number", "value": "10042" }]
  }
}
```

| Field | Rule |
|-------|------|
| `id` | The consumer's own id for this card: 1 to 64 characters from `[A-Za-z0-9_-]`. REQUIRED. A consumer MUST NOT use one id for two cards, also not on two devices that share the grant ([ucep-auth.md §11.1](../ucep-auth.md#111-several-devices)): a counter per device does not do. |
| `card` | A card as in [The card](#the-card), without `ref` and `truncated`. REQUIRED. |

The provider checks `card` as strictly as a card that arrives from a form ([The form page](#the-form-page)), and refuses it, without repairing it, when:

- it has a member [The card](#the-card) does not list, `ref`, `truncated` and `apps` included, or an entry has one;
- it has none of `name`, `givenName`, `familyName` and `organization`;
- a string is not a string, holds a control character or is longer than its [limit](#limits) after trimming. An empty string, or one of white space only, counts as absent;
- a list has more entries than its limit, an address has nothing besides `label`, or an e-mail address, a phone number or an extra field has no `value`;
- a `label` is not one of [The card](#the-card)'s labels for its kind (each entry needs one);
- an e-mail address is not one by [the rule of the `email` field](#fields), or a `country` is not a code of [The card](#the-card);
- an extra field's `key` breaks the rule of [Extra fields](#extra-fields) or comes twice.

A refused card gives `INVALID_ARGUMENTS` with `field`, the JSON Pointer ([RFC 6901][rfc6901]) of the first offending member (`/card/emails/1/value`), and `reason: "card-invalid"`. A card without a name or organization names `/card`. An `id` outside its rule, or a member beside `id` and `card`, gives `INVALID_ARGUMENTS` with its pointer (`/id`) and no `reason`.

[`test-vectors/contacts-add-v1.json`](../test-vectors/contacts-add-v1.json) holds cards to accept and to refuse, each refused one with the rule it breaks, and sequences of requests from one consumer that pin a known `id` and the limit ([test-vectors/README.md](../test-vectors/README.md)). A provider SHOULD pass all of them.

The provider then:

1. **Answers a known `id`** with the `ref` of the card it added for that id, and adds nothing, whatever `card` holds now. It remembers, per grant and address book, the ids it added and their `ref`s for at least 30 days, also across restarts, so that a consumer can send a card again after an answer was lost. That memory passes to a grant that replaces this one ([Pairing](#pairing)); a provider that keeps grants per PeerId remembers per consumer PeerId. A repeated `id` does not count toward the limit. When the user has removed that card since, the answer is the same, and the card is not added again.
2. **Keeps to the limit.** A provider SHOULD add at most 100 cards per grant an hour (RECOMMENDED), and answer further requests with `RATE_LIMITED`, `reason: "too-many-cards"` and `retryAfterMs`.
3. **Adds the card** with the values trimmed and in Unicode NFC, and, when it has no `name`, the name made from `givenName` and `familyName`. It marks the card with the grant's label, as the user saw it when pairing, and the time, and shows its user that mark, for example "added by Invoices". The new card is answered by `search` and `get` like any other.

Result: `{ "ref": "q4w9e2r7t1" }`, the new card's `ref`.

- **Always a new card.** The provider adds the card even when the address book holds one with the same name, organization or e-mail address. It MUST NOT merge it into an existing card, and MUST NOT answer differently, in content or in time, when a similar card exists, so that a consumer granted `contacts:card:create` alone learns nothing about the cards in the address book. A consumer that wants to avoid a duplicate searches first, which takes `contacts:card:search`.
- **Only new cards.** `add` cannot change or remove a card, the consumer's own earlier cards included.
- **When the address book is closed**, `add` cannot reach it. The consumer leaves the card in its mailbox instead ([Mailboxes](#mailboxes)), or, without one, keeps it and sends it with `add` once the provider is online again ([When the address book is closed](#when-the-address-book-is-closed)).

### `mailbox` (scope `contacts:card:create`)

Gives the consumer the mailbox of its grant, through which it hands over cards while the address book is closed ([Mailboxes](#mailboxes)).

Arguments: `{}`.

Result:

```json
{
  "name": "ucep/contacts/mailbox/9Qk4c2Rx7LpT0vWm3sYb",
  "address": "/orbitdb/zdpuAx3s6qE9gYbYxwq2TxQ7m5b4fJkLsVwBn8cR1tH2pUoZe",
  "key": "q3V9mX0aB7cD2eF5gH8iJ1kL4mN6oP9qR2sT5uV8wXw",
  "recipient": "j4Kd…",
  "relays": ["/dns4/relay.example.org/tcp/443/wss/p2p/12D3KooWRRTABGpNfhK6AsTtgKunE3UDqZD4wTt7S7kheKr3kXtL"]
}
```

| Field | Rule |
|-------|------|
| `name` | The name the mailbox is opened by ([The database](#the-database)): at most 100 characters. It says nothing about the user or the address book, for example a prefix and a random string. |
| `address` | The OrbitDB address the mailbox has when opened by `name`. |
| `key` | The **mailbox key**: 32 random bytes made for this grant, base64url without padding (43 characters). |
| `recipient` | The provider's X-Wing public key that mails are sealed to ([A mail](#a-mail)): 1216 bytes, base64url without padding (1622 characters). A provider MAY use one key pair for every grant of an address book. |
| `relays` | 1 to 5 multiaddrs, each with `/p2p/<PeerId>` and at most 300 characters: relays that keep the provider's mailboxes, where it reads them. |

- **One mailbox per grant.** The provider makes the mailbox at a grant's first `mailbox` call and answers every later call of that grant with the same `name`, `address`, `key` and `recipient`. `relays` MAY change. A consumer calls `mailbox` right after pairing, keeps the result with its grant, and calls it again from time to time while the provider is online (RECOMMENDED: at most once a day) to learn of new relays.
- **A new grant, a new mailbox.** When the consumer pairs again, the new grant gets a mailbox of its own, with a new `key`, and the provider stops reading the old one ([Reading a mailbox](#reading-a-mailbox)). The same holds after the user revokes a grant.
- **Devices that share a grant share its mailbox.** A consumer that keeps its grant record in a store its user's devices share ([ucep-auth.md §11.1](../ucep-auth.md#111-several-devices)) keeps the `mailbox` answer in that record. The mailbox key is then as safe as that store.
- A provider that cannot keep a mailbox at the moment, for example because it reaches no relay, answers `UNAVAILABLE` with `reason: "no-mailbox"`. The consumer then adds cards only while the provider is online.

### `form-link` (scope `contacts:form-link:create`, idempotent)

Arguments:

```json
{ "template": "bagaaiera…", "label": "Beispiel GmbH, new contact" }
```

| Field | Rule |
|-------|------|
| `template` | The CID of a form template ([Form templates](#form-templates)). REQUIRED. |
| `label` | Up to 60 characters. Shown to the user beside the open link and on the card the form makes, never to the new contact. OPTIONAL. |

The provider makes links only from templates its user has **added**. For the requested template:

1. **Added**: the provider makes a link and answers with it.
2. **Declined** by the user for this grant: `INVALID_ARGUMENTS`, `reason: "template-declined"`.
3. **Neither**: the provider fetches the template, checks it ([Validation](#validation)), and asks its user, in its own window, whether to add it. While it fetches and while the question is open, it answers `UNAVAILABLE` with `reason: "template-pending"` and `retryAfterMs`. The consumer repeats the request after `retryAfterMs` with a **new** `requestId`, since that answer created nothing. Once the user adds the template, the next request gets a link; if they decline, it gets `template-declined`. A template that fails the checks gives `template-invalid`, and one that cannot be fetched gives `template-unreachable`, without asking the user.

Asking:

- The question shows the grant's label (the app that asks), the template's `name`, every field and extra field it asks for with its label, the host of the footer link, and a preview of the form.
- A provider asks about a template at most once per grant until the user decides, and keeps at most one question per grant open. It never asks again about a template the user declined for that grant; the user can still add it later in the provider's settings.
- Only the user adds a template. A provider MUST NOT add one because a consumer asks for it.
- A question that is still open when the provider closes lapses; the next request asks again.

Result:

```json
{ "link": "https://contacts.example.org/form#t=3q2-7wGk…", "expiresAt": "2026-12-30T12:00:00+01:00" }
```

| Field | Rule |
|-------|------|
| `link` | An `https:` URL of at most 2000 characters that opens the form page ([The form page](#the-form-page)). The secret it carries MUST be in the URL's fragment, never in its path or query, so that no web server receives it (as for invitations, [ucep-auth.md §3](../ucep-auth.md#3-invitation)). |
| `expiresAt` | When the link stops working. The provider chooses the lifetime: RECOMMENDED 14 days, at most 30. |

- **One link, one card.** A link is used up when the new contact saves the form, when it expires, or when the user cancels it.
- **The consumer** treats `link` as opaque, gives it to its user or sends it to the new contact on its user's behalf, and MUST NOT open it itself. It SHOULD NOT keep the link after `expiresAt`, and MUST NOT log it.
- **Repeating** the same `requestId` within 24 hours returns the same link ([ucep.md §7](../ucep.md#7-commands)); it does not make a second one.
- **Open links.** The provider lists the links that are still open, with their label, the template's name, the grant's label and `expiresAt`, and lets the user cancel any of them. A provider SHOULD keep at most 50 open links per grant and answer further requests with `RATE_LIMITED`, `reason: "too-many-open-links"`.
- **A link keeps its template.** A template is addressed by its CID and cannot change; removing it from the added templates later does not change links already made from it.

## The form page

The page behind a form link belongs to the provider, which also decides how a saved form reaches the address book. The page:

- shows the inviter's own card on top, as the provider shows it to a new contact, then the template's title, intro, fields, extra fields and button, in the template's look, in the template language that best matches the new contact's browser, or else in its default language;
- says below the button, in the provider's own words, that the details will be kept in the inviter's address book;
- trims every value and checks it against the template: a string without control characters (as for a template's strings), required fields, kinds, patterns, lengths, and a country among the codes of [The card](#the-card); a value for a field the template does not ask for is refused;
- saves one card with the values entered, the country as its code, and the extra fields as named extra fields with their key, value and label; the card shows the user that it came from a form link, with the link's label and the template's name;
- uses up the link, and SHOULD keep nothing in the new contact's browser once the form is saved.

The page runs on the new contact's device, so the provider MUST check the card again when it arrives in the address book, against the template of its link, and treat it as untrusted input. Later changes to the new contact's details do not reach the card by themselves: the user sends a new link or edits the card.

## Form templates

A form template is a small JSON file that says what a form asks for and how it looks. A consumer that needs other fields or another look than a provider's own templates publishes a template of its own and asks for links with its CID. A template carries no personal data: it is filled in by the new contact and shown with the inviter's card by the provider.

The template format has its own version, `v`, which changes only when the format does, not with the extension's version.

### Addressing and fetching

- **One block.** A template is one block of UTF-8 JSON without a byte order mark, at most 32 KiB, addressed by a CIDv1 with SHA-256 and the `json` codec (`bagaaiera…`) or the `raw` codec (`bafkrei…`). The `template` argument gives the CID in base32, lower case (multibase prefix `b`). A provider refuses any other CID (another version, codec, hash or multibase, such as a UnixFS file of several blocks) with `template-invalid`, and checks the block against its CID as a whole.
- **Fetching.** A template is public: anyone with its CID can fetch it, and a provider MAY fetch it from any IPFS source. A consumer SHOULD provide the block over Bitswap on its connection to the provider while it asks for a link, and a provider SHOULD try that connection first. A provider stops reading after 32 KiB.
- **Immutable.** A CID names fixed bytes, so a template the user added cannot be changed by whoever published it. A revised template has a new CID, and the user adds it anew.
- **Collections.** How templates are published and found, for example in a collection on IPFS, is up to the provider and the consumer.

### Format

```json
{
  "v": 1,
  "kind": "form-template",
  "lang": "en",
  "name": { "en": "Address", "de": "Adresse" },
  "fields": [
    { "field": "name", "required": true },
    { "field": "organization", "required": false },
    { "field": "street", "required": false },
    { "field": "postalCode", "required": false },
    { "field": "city", "required": false },
    { "field": "country", "required": false },
    { "field": "email", "required": true },
    { "field": "phone", "required": false }
  ],
  "texts": {
    "title": { "en": "Your contact details", "de": "Ihre Kontaktdaten" },
    "intro": { "en": "{inviter} asks for your contact details.", "de": "{inviter} bittet um Ihre Kontaktdaten." },
    "button": { "en": "Save", "de": "Speichern" }
  }
}
```

| Member | Rule |
|--------|------|
| `v` | `1`. REQUIRED. |
| `kind` | `"form-template"`. REQUIRED. |
| `lang` | The default language, a language tag (below) such as `en`, `de` or `pt-BR`. REQUIRED. |
| `name` | Text: what the user sees in their list of templates and when they are asked to add it. Up to 60 characters. REQUIRED. |
| `fields` | The card's fields the form asks for ([Fields](#fields)). REQUIRED. |
| `extras` | Fields the card does not know ([Extra fields](#extra-fields)). OPTIONAL, MAY be empty. |
| `texts` | `{ "title", "intro", "button" }`, each text ([Texts](#texts)). REQUIRED. |
| `look` | Colours, type face and footer ([Look](#look)). OPTIONAL; absent or empty, the form has the provider's own look. |

Where a rule says **text**, the value is an object from language tags to strings, with at most 10 languages. A **language tag** is a [BCP 47][bcp47] tag of a language, an optional script and an optional region, in their usual case: `[a-z]{2,3}(-[A-Z][a-z]{3})?(-[A-Z]{2}|-[0-9]{3})?`, such as `en`, `de`, `pt-BR`, `zh-Hant-TW` or `es-419`. Every text MUST contain the default language `lang`, and SHOULD contain every language the template's `texts.title` has; a missing language falls back to `lang`.

Lengths count characters as [Terms](#terms) defines them: code points, after trimming white space at both ends. Every string in a template is well-formed Unicode (no unpaired surrogate, also not as an escape), is not empty after trimming, and contains no control characters: nothing of the Unicode categories Cc, Zl and Zp, line breaks included. A provider shows every string as plain text: never as HTML or Markdown, and never with a link made from it.

### Fields

`fields` is a list of `{ "field", "required" }`, with `required` a boolean, from this vocabulary, each name at most once:

| `field` | Goes to | Up to |
|---------|---------|-------|
| `name` | the card's name; a provider MAY ask for given name and family name apart | 200 characters (100 each) |
| `organization` | `organization` | 100 |
| `title` | `title` | 100 |
| `street`, `postalCode`, `city`, `region` | the card's first address, labelled `work` | 200, 20, 100, 100 |
| `country` | the first address's `country`, picked from a list of codes whose names the form shows in its language | a code |
| `email` | the card's first e-mail address, labelled `work`; checked as a valid e-mail address, as HTML's `<input type="email">` does | 254 |
| `phone` | the card's first phone number, labelled `work` | 40 |

- A template MUST require `name` or `organization` (or both), so that every card it makes can be found.
- The order of `fields` does not matter: the provider labels these fields itself, in the form's language, and shows them in the order of this table. A template cannot rename or reorder them.
- A form asks for one address. A consumer that needs more asks its user, or uses extra fields.

### Extra fields

`extras` is a list of at most 10 fields the card's vocabulary does not have. They are kept on the card as named extra fields, shown in the card's details and returned by `get`.

```json
{
  "key": "branch-code",
  "kind": "text",
  "required": false,
  "label": { "en": "Branch code", "de": "Filialnummer" },
  "pattern": "[0-9]{4}",
  "hint": { "en": "Four digits", "de": "Vier Ziffern" }
}
```

| Member | Rule |
|--------|------|
| `key` | `[a-z][a-z0-9-]{0,39}`, unique within the template and not a name of the [field vocabulary](#fields). REQUIRED. |
| `kind` | `text` or `email`. An `email` is checked as the `email` field is. REQUIRED. |
| `required` | Boolean. REQUIRED. |
| `label` | Text, up to 60 characters. REQUIRED. |
| `pattern` | For `text` only: a regular expression the whole value must match, up to 100 characters, as HTML's `pattern` attribute takes it: ECMAScript syntax with the `v` flag, compiled first on its own and then as `^(?:pattern)$`. It MUST compile both ways, so that it cannot close the group and drop the anchors. OPTIONAL. |
| `hint` | Text, up to 100 characters, shown below the field, for example the format the pattern expects. OPTIONAL. |

A value is at most 200 characters. A key names the same thing across templates only by convention: two templates with the same key write the same extra field, and a later form replaces the value an earlier one left.

### Texts

| Member | Rule |
|--------|------|
| `title` | The form's heading. Up to 80 characters. |
| `intro` | One paragraph on who asks and why, up to 300 characters. `{inviter}` is replaced, wherever it appears, by the name on the inviter's card, or its organization when it has no name. Nothing else is replaced, and the name is inserted as it is. |
| `button` | The label of the button that saves the form. Up to 30 characters. |

### Look

```json
{
  "colors": { "background": "#fbfaf7", "text": "#1d232b", "accent": "#0b5c4a" },
  "font": "serif",
  "footer": {
    "text": { "en": "Beispiel GmbH · Musterstraße 1 · 12345 Musterstadt" },
    "link": { "label": { "en": "Privacy", "de": "Datenschutz" }, "url": "https://example.org/privacy" }
  }
}
```

| Member | Rule |
|--------|------|
| `colors` | `{ "background", "text", "accent" }`, all three as `#rrggbb`, in upper or lower case. `accent` colours the button, with the label in `background`, and the footer link. Both `text` and `accent` MUST have a contrast ratio of at least 4.5:1 against `background`, as [WCAG 2.2][wcag-contrast] defines it, without rounding. OPTIONAL. |
| `font` | A string: `sans-serif`, `serif`, `rounded` or `monospace`. The provider renders it with a type face of the device or one it brings along, and never loads a font from elsewhere. A name it does not know means `sans-serif`; a value that is not a string is refused. OPTIONAL. |
| `footer` | One line below the form: `text` (text, up to 120 characters) and `link` (`{ "label": text up to 40 characters, "url": an https: URL, as the [WHATWG URL Standard][whatwg-url] parses it, with a host and without user name or password, of up to 200 characters }`), at least one of them. OPTIONAL. |

The footer link is the only URL a template carries. The provider shows its host beside its label, opens it only when the new contact clicks it, in a new tab without a referrer, and never fetches it otherwise. A template has no images, no styles, no HTML and no scripts: nothing in the format can hold them.

### Validation

A provider MUST refuse, with `template-invalid`, a template that breaks any rule of this section, and MUST NOT repair it: a byte order mark, a member that is not listed, a missing required member, a text without the default language, a string or a list over its length, an empty string, a field named twice, an extra key that is also a field name, a pattern that does not compile, colours below the contrast ratio, a footer URL that is not `https:`. The one exception is `font`, where an unknown name means `sans-serif`, so that names can be added without a new `v`.

[`test-vectors/form-templates-v1.json`](../test-vectors/form-templates-v1.json) holds valid and invalid files, CIDs and templates, and form values, each refused one with the rule it breaks ([test-vectors/README.md](../test-vectors/README.md)). A provider SHOULD pass all of them, and a consumer SHOULD check its own templates against the same rules before it publishes them.

A provider SHOULD ship at least one neutral template of its own, like the example in [Format](#format), and the user adds others in the provider's settings, by link or by CID, or when a consumer asks ([`form-link`](#form-link-scope-contactsform-linkcreate-idempotent)). The user can remove a template at any time.

## Mailboxes

A mailbox lets a consumer hand over cards for [`add`](#add-scope-contactscardcreate-idempotent) while the address book is closed. The consumer leaves each card in it as a mail, sealed to the provider. A relay keeps the mailbox like any other database it replicates and reads nothing in it. The provider reads it when the address book opens, and adds the cards as if `add` had sent them. A mailbox carries cards to the address book only: the provider never writes into it, so a consumer gets no answer through it.

### The database

A mailbox is an [OrbitDB][orbitdb] database of type `events`, opened by its `name` with the `ipfs` access controller and `write: ["*"]`: any identity may append an entry. Opened this way, it has the same `address` on every peer; a consumer checks that it gets the `address` of the `mailbox` answer. A relay needs to know nothing about this extension to keep it.

### A mail

Every entry of a mailbox is one mail:

```json
{ "v": 1, "enc": "…", "ct": "…" }
```

| Field | Rule |
|-------|------|
| `v` | `1`. |
| `enc` | The encapsulated key of HPKE: 1120 bytes, base64url without padding. |
| `ct` | The ciphertext of HPKE, base64url without padding. |

A mail is sealed with HPKE ([RFC 9180][rfc9180]) in the mode `mode_psk`, with the KEM X-Wing ([X-Wing][xwing], `0x647a`), the KDF HKDF-SHA256 (`0x0001`) and the AEAD AES-256-GCM (`0x0002`), single-shot:

- the recipient's public key is `recipient`;
- `psk` is the mailbox key (`key`, 32 bytes), and `psk_id` is the UTF-8 bytes of `address`;
- `info` is the UTF-8 bytes of `ucep/contacts/mailbox/v1`, and `aad` is empty;
- the plaintext is the UTF-8 JSON of the arguments of `add`, `{ "id", "card" }`, as in [`add`](#add-scope-contactscardcreate-idempotent): one mail, one card.

Only the provider's private key opens a mail. Only a holder of the mailbox key can make one that opens, and a mail moved into another mailbox does not open there, since `psk_id` names the mailbox. X-Wing combines ML-KEM-768 with X25519, so a mail stays sealed while either of them holds, also against a later quantum computer that would break X25519 alone. Implementations check their HPKE and X-Wing against the test vectors of [RFC 9180][rfc9180] and of [X-Wing][xwing].

### Leaving a card

The consumer:

1. **Uses `add` when it can.** It leaves a card in the mailbox only when the provider is not online ([ucep.md §4.1](../ucep.md#41-catalogue-and-online-status)).
2. **Checks the card first** against the rules of [`add`](#add-scope-contactscardcreate-idempotent): nobody answers a mail, and a card the provider refuses is dropped.
3. **Writes the mail**: it opens the mailbox, connects to one of `relays`, appends the mail, and keeps the connection until the relay has replicated the entry. It writes with an OrbitDB identity made for this mailbox, not one it uses elsewhere, since every entry carries the identity that wrote it in clear.
4. **Keeps the card until it knows the card arrived.** Once the provider is online again, the consumer sends `add` with the same `id`. The answer is the card's `ref`, and the provider adds nothing a second time ([`add`](#add-scope-contactscardcreate-idempotent), step 1), whether it had read the mail or not. After pairing again, the consumer sends that way, or through the new mailbox, every card it is not sure arrived.

### Reading a mailbox

The provider:

1. **Reads the mailbox of every grant** that holds `contacts:card:create` and called `mailbox`, when the address book opens and while it is open, oldest entry first.
2. **Skips**, without an answer, an entry that is not a mail, is larger than 48 KiB, or does not open with its private key, the grant's mailbox key and the mailbox's `address`.
3. **Handles each mail as an `add` of that grant**: the same checks, the same known `id`s ([`add`](#add-scope-contactscardcreate-idempotent), step 1), the same hourly limit and the same mark. A card it refuses is dropped. It MAY tell its user that a card from that consumer was refused.
4. **Keeps to the limit.** When the grant's limit is reached, it stops reading that mailbox and goes on once the limit allows. The mails wait in the mailbox until then.
5. **Reads each entry once**, and SHOULD bound the work per mailbox (RECOMMENDED: at most 500 entries an hour), since anyone who learns `address`, the relay included, can append entries that do not open.
6. **Stops reading the mailbox of a grant** that was revoked, replaced by pairing again, or no longer holds `contacts:card:create`. Mails left there are not added. The relay keeps them, sealed.

## When the address book is closed

A consumer finds out whether the provider is online as for every extension ([ucep.md §4.1](../ucep.md#41-catalogue-and-online-status)). When it is offline, the consumer SHOULD tell its user that the address book has to be open, and MAY offer a button that opens the `publicUrl` of the provider's manifest, as kept in its catalogue, in a new tab, and then check the provider again. This helps when the address book runs in the same browser; on another device, the user opens it there. A consumer that has cards to [`add`](#add-scope-contactscardcreate-idempotent) leaves them in its mailbox ([Mailboxes](#mailboxes)), or, without one, keeps them meanwhile and sends them when the provider is online again.

## Limits

| Item | Limit |
|------|-------|
| `query` | 2 to 100 characters |
| `limit` | 1 to 10 |
| `ref` | 64 characters from `[A-Za-z0-9_-]` |
| `name`; `givenName`, `familyName` | 200; 100 each |
| `organization`, `title` | 100 each |
| Entries of one kind (addresses, e-mails, phones) | 5 |
| Address: `street`, `postalCode`, `city`, `region` | 200, 20, 100, 100 |
| E-mail address, phone number | 254, 40 |
| Extra fields on a card, in a template | 10 |
| Extra field: `key`, `label`, value | 40, 60, 200 |
| `add`: `id` | 64 characters from `[A-Za-z0-9_-]` |
| `form-link`: `label`, `link` | 60, 2000 |
| `mailbox`: `name`; `relays` | 100; 1 to 5, each 300 |
| Apps on a card; `link`, `label` | 8; 1000, 60 |
| `apps`: `limit`; `after` | 1 to 20; 64 characters from `[A-Za-z0-9_-]` |
| A mail | 48 KiB as JSON |
| Template file | 32 KiB |

With these limits a `search` answer stays below 20 KiB, a `get` answer or an `add` request below 32 KiB, an `apps` answer below 44 KiB and a `mailbox` answer below 4 KiB, also when every character takes four bytes in UTF-8, and every request is far smaller. **Every message of this extension therefore fits the 64 KiB of a limited (relayed) connection** ([ucep.md §5.1](../ucep.md#51-browser-mobile-and-relayed-connections), [§11](../ucep.md#11-limits)): all commands work before a direct connection exists, no result is returned by reference, and the manifest states no `limits`. A direct connection would allow more, but nothing here needs it.

A provider keeps every answer within these limits. A card that holds more (more entries, longer text) is answered with the first entries of each kind and its texts shortened, and with `"truncated": true`. A card given to `add` is not shortened: over a limit, it is refused. A consumer checks the limits as it reads an answer, as for any result ([ucep.md §12](../ucep.md#12-security-considerations)).

## Errors

Besides the UCEP error codes, `data` MAY carry `{ "field", "reason", "retryAfterMs" }` with an error, where `field` names the offending argument and `reason` is one of:

| Code | `reason` | When | Consumer SHOULD |
|------|----------|------|-----------------|
| `INVALID_ARGUMENTS` | `unknown-card` | `get` with a `ref` that is unknown, removed or left out | search again |
| `INVALID_ARGUMENTS` | `card-invalid` | `add` with a card that breaks a rule of [`add`](#add-scope-contactscardcreate-idempotent); `field` points at it | fix the card; not send it again unchanged |
| `RATE_LIMITED` | `too-many-cards` | The grant added as many cards as the provider allows in an hour | keep the card and send it after `retryAfterMs` |
| `RATE_LIMITED` | `too-many-requests` | `apps`: the grant called it as often as the provider allows in an hour | ask again after `retryAfterMs` |
| `UNAVAILABLE` | `no-mailbox` | `mailbox`: the provider cannot keep a mailbox at the moment, for example because it reaches no relay | add cards while the provider is online; ask again later |
| `INVALID_ARGUMENTS` | `template-invalid` | The template breaks a rule of [Form templates](#form-templates), or its CID is not one the provider accepts | fix the template |
| `INVALID_ARGUMENTS` | `template-declined` | The user declined the template for this grant | not ask again; tell its user |
| `UNAVAILABLE` | `template-pending` | The provider is fetching the template or asking its user | repeat after `retryAfterMs`, with a new `requestId` |
| `UNAVAILABLE` | `template-unreachable` | The provider could not fetch the template | provide the block, retry later |
| `RATE_LIMITED` | `too-many-open-links` | The grant has too many open links | wait until links are used or expire |

Arguments outside the rules (a `query` of one character, a `limit` of 11) give `INVALID_ARGUMENTS` with their `field`. An address book that is locked, for example until its user unlocks it, gives `UNAVAILABLE`.

## Security and privacy

- **What search reveals.** A `search` answer reveals the name, organization and city of up to ten cards, only to a paired consumer. A consumer that sends many queries can list them for most cards: that is what `contacts:card:search` grants, and its description says so. A provider SHOULD limit searches per grant (RECOMMENDED: at most 600 per hour), which slows such listing without hindering typing.
- **`get` covers every card.** The provider cannot tell whether the user picked a card in the consumer. Consumers MUST call `get` only as [`get`](#get-scope-contactscardread) says; providers SHOULD limit `get` per grant (RECOMMENDED: at most 100 per hour) and show each grant's last use.
- **A grant opens the whole address book to a person.** A paired consumer can read the cards of family and friends as well as those of business contacts. That is why its user's DID is bound and shown before the user grants ([Pairing](#pairing)), and why the provider lists every grant with its last use and lets the user revoke it. What the DID then does depends on the address book ([ucep-auth.md §9](../ucep-auth.md#9-binding-a-did-optional)): where it offers sign-in, the grant is opened on every connection by a statement of that DID's key together with the grant's secret. This document allows no `RAW` statement, so an address book that offers sign-in takes a statement, and the DID proof of a pairing, only as a `WEBAUTHN` assertion with the UV flag ([ucep-auth.md §6.2](../ucep-auth.md#62-the-statement)). Where it does not offer sign-in, the DID is attribution, not authentication, and the grant still belongs to the consumer's PeerId.
- **Cards left out stay out.** Neither command reveals that a card the provider leaves out exists ([Which cards](#which-cards)).
- **`add` only adds, and tells nothing.** A consumer granted `contacts:card:create` can add cards, but not read, change or remove any, and its answer is the same whether or not a similar card exists, so it cannot use `add` to find out who is in the address book. Each card it adds carries its mark, so the user can find and remove the cards of one app; the hourly limit keeps an app from flooding the address book. Because the scope is optional in the grant ([Pairing](#pairing)), the user can connect an app to search and read without letting it add.
- **Who uses which app.** A paired consumer learns which of the user's contacts show which apps only with `contacts:app:read`, which the user grants apart from the other scopes; `search` and `get` do not tell.
- **A card's apps are what its owner says.** The consumer confirms that the peer serves the extension, not that the app belongs to the contact: a card can name anyone's app. Pairing still needs the human on the provider's side ([ucep-auth.md](../ucep-auth.md)), so a wrong entry can at most lead the user to ask a stranger's app.
- **Showing an app shows when it is open.** Whoever has an app's PeerId can find out whether the app is online ([ucep.md §12](../ucep.md#12-security-considerations)), also a contact who was removed later, for as long as the app keeps its PeerId. A new PeerId ends that ([ucep.md §5.2](../ucep.md#52-peerids-and-keys)). The app's grants end with it only where the app does not offer sign-in; where it does, its consumers find it again once they have the new link, without a new pairing.
- **Checking tells the app.** A consumer that checks a candidate dials it, so that app, and the relays on the way, learn the consumer's PeerId and when it looked. Hence the consumer checks only while its user looks.
- **What a relay learns from a mailbox.** It cannot open the mails. It sees the mailbox's address, when mails arrive and how large they are, and the identity and PeerId that wrote them; the mailbox's name says nothing about the user. A relay deletes nothing, so the mails stay with it, sealed with X-Wing ([A mail](#a-mail)).
- **The mailbox key lets its holder write, not read.** Whoever learns `key` and `address` can leave cards that the provider adds under the grant's mark and limit, until the user revokes the grant or the consumer pairs again. It takes no sign-in and no DID: the mailbox key works apart from the grant's secret. They cannot open mails already left, since that takes the provider's private key. A consumer keeps the mailbox key as it keeps its grant, and MUST NOT log it.
- **The provider's private key opens every mail** sealed to it. A provider keeps it as it keeps the address book's other keys.
- **A form link can write one card, and nothing else.** Whoever holds it, until it is used or expires, can add one card to the address book, but cannot read any. Consumers send links by e-mail or messenger, which others may read ([ucep-auth.md §12.1](../ucep-auth.md#121-remote-invitations-and-e-mail)); single use, the expiry, the user's list of open links and the card's mark of where it came from limit the harm. The form page shows the inviter's own card to whoever holds the link.
- **The consumer learns nothing from the form.** It learns neither whether nor when the form was filled in; it finds the new card by `search` like any other.
- **Templates are public, fixed and untrusted.** Anyone with its CID can fetch a template, so it MUST NOT carry personal data. Its CID keeps it from changing after the user added it. Its strings are shown as text only, its single URL is opened only on a click, and it can hold no images, styles or scripts. A pattern can be written to make a matcher work for a very long time: a provider SHOULD match patterns, on the form page and when the card arrives, where a runaway match cannot block it, for example in a worker it stops after 100 ms, and count a stopped match as failed.
- **A template can ask for anything a text field can hold.** The user sees every field and extra field before adding a template, with the app that asks for it.
- **Cards from forms, from `add` and from mailboxes are untrusted input**, checked when they arrive ([The form page](#the-form-page), [`add`](#add-scope-contactscardcreate-idempotent), [Reading a mailbox](#reading-a-mailbox)); so are the consumer's other arguments, and, for the consumer, every answer ([ucep.md §12](../ucep.md#12-security-considerations)). A provider shows their strings as text only.

## Changes

- **0.5.0**: what holds at an address book that offers sign-in ([ucep-auth.md §6.1](../ucep-auth.md#61-offering-sign-in)). Pairing again replaces the grant that the consumer names and proves ([Pairing](#pairing)). What the provider remembers for `add` belongs to the grant and passes to the one that replaces it. A consumer keeps a `ref` with its grant there. Devices that share a grant share its mailbox, and an `id` is unique across them. No `RAW` statement is allowed ([Security and privacy](#security-and-privacy)). No command and no scope is added. Additive: a 0.4.0 consumer keeps working against a 0.5.0 provider that does not offer sign-in. At one that does, what counts is whether the consumer can sign in, not this version ([ucep.md §10.1](../ucep.md#101-revision-3-and-an-older-consumer)).
- **0.4.0**: [Apps on a card](#apps-on-a-card) and the command [`apps`](#apps-scope-contactsappread), with the scope `contacts:app:read`: a consumer sees which apps the user's contacts show the user, as candidates it confirms by identify and manifest, and pairs only when its user starts it. `search` and `get` do not return `apps`, and `add` refuses a card that carries it. Additive: a 0.3.0 consumer keeps working against a 0.4.0 provider. A consumer pairs again to get `contacts:app:read`.
- **0.3.0**: [`mailbox`](#mailbox-scope-contactscardcreate) and [Mailboxes](#mailboxes): a consumer hands over cards while the address book is closed. It leaves them in an OrbitDB database on a relay, sealed to the provider with HPKE and X-Wing, and bound to its grant by a mailbox key made for that grant. The description of `contacts:card:create` says so. Additive: a 0.2.0 consumer keeps working against a 0.3.0 provider. A grant of `contacts:card:create` made under 0.2.0 may call `mailbox` without pairing again.
- **0.2.0**: `add`, with the scope `contacts:card:create`; a provider MAY grant fewer scopes than requested, and pairing again replaces the grant ([Pairing](#pairing)). Additive: a 0.1.0 consumer keeps working against a 0.2.0 provider ([ucep.md §3](../ucep.md#3-protocol-id)). A consumer paired under 0.1.0 pairs again to get `contacts:card:create`.

[iso3166]: https://www.iso.org/iso-3166-country-codes.html
[rfc6901]: https://www.rfc-editor.org/info/rfc6901
[rfc9180]: https://www.rfc-editor.org/info/rfc9180
[xwing]: https://datatracker.ietf.org/doc/draft-connolly-cfrg-xwing-kem/
[orbitdb]: https://github.com/orbitdb/orbitdb
[bcp47]: https://www.rfc-editor.org/info/bcp47
[wcag-contrast]: https://www.w3.org/TR/WCAG22/#dfn-contrast-ratio
[whatwg-url]: https://url.spec.whatwg.org/
