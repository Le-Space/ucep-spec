# Extension `contacts`

| Extension ID | Version | Status | Scopes |
|--------------|---------|--------|--------|
| `contacts` | 0.1.0 | Working Draft | yes |

Protocol ID: `/uc/extension/contacts/0.1.0`

An address book offers this extension so that other apps can use the cards in it: a consumer **searches** the cards as its user types, takes over the **card** its user picks, and asks for a one-time **form link** through which a new contact adds their own card to the address book. The form is made from a **form template** the consumer publishes and the address book's user adds once; its format is part of this extension ([Form templates](#form-templates)).

The address book answers only while it is open ([ucep.md §5.1](../ucep.md#51-browser-mobile-and-relayed-connections)). It is not a server, and this extension gives a consumer no way to read cards while it is closed.

All examples use made-up data.

```
consumer                                     address book (provider), open in a tab or on a phone
  "Connect address book"   ── pairing, once ─▶  grant { consumer's PeerId, user's DID, scopes }
  user types "muster"      ── search ────────▶  up to ten matches: name, organization, city
  user picks one           ── get ───────────▶  the card: name, addresses, e-mails, phones, extras
  "New contact by link"    ── form-link ─────▶  a one-time link to a form made from a template
                                                  └─▶ the new contact opens it, fills it in and saves:
                                                      their card is in the address book, and search finds it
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
| `contacts:form-link:create` | Create one-time links to a form, made from a form template you added, through which someone can add their card to your address book. |

A grant for `contacts:card:read` covers every card, not only the ones the user picked ([Security and privacy](#security-and-privacy)).

## Pairing

A consumer pairs in either mode of [ucep-auth.md](../ucep-auth.md) and MUST bind its user's DID ([ucep-auth.md §9](../ucep-auth.md#9-binding-a-did-optional)): a grant of this extension opens the address book to a person, not only to an app. The provider:

- refuses a `PairRequest` without `did` with `DID_REQUIRED` ([ucep-auth.md §7](../ucep-auth.md#7-errors));
- grants only after its user has seen the consumer's label, its DID and the scopes, and has confirmed the code. With an invitation it therefore uses confirmation ([ucep-auth.md §5.1](../ucep-auth.md#51-with-an-invitation)), never an immediate grant;
- shows the DID by a name its user knows where it can, for example when it is the user's own DID or one of their contacts', and otherwise in a short form, also in the list of grants ([ucep-auth.md §8](../ucep-auth.md#8-revocation-and-expiry));
- keeps the grants of each address book apart when it holds several on one device: a grant made for one opens no other.

## Which cards

`search` and `get` answer every card in the address book, also those of family and friends: the scopes' descriptions say so, and the user grants them to a person they have seen. A provider MAY leave cards out, for example the user's own card, or cards its user hid from apps. It then leaves them out of `search` and `get` alike, and `get` answers the `ref` of such a card exactly as it answers an unknown one. When the user hides a card, `search` and `get` stop answering it at once.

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

**`ref`** is opaque: at most 64 characters from `[A-Za-z0-9_-]`. It MUST stay the same for a card across restarts and after the card is edited, and SHOULD be the same on every device that holds the same address book, so that a consumer can keep it and refresh the card later with `get`. A `ref` is never given to another card, also not after its card was removed. A provider SHOULD derive it, for example from a hash of the card's identifier in the address book, rather than expose an identifier that means something elsewhere, such as a contact's key. A consumer keeps a `ref` together with the provider it came from.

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

## When the address book is closed

A consumer finds out whether the provider is online as for every extension ([ucep.md §4.1](../ucep.md#41-catalogue-and-online-status)). When it is offline, the consumer SHOULD tell its user that the address book has to be open, and MAY offer a button that opens the `publicUrl` of the provider's manifest, as kept in its catalogue, in a new tab, and then check the provider again. This helps when the address book runs in the same browser; on another device, the user opens it there.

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
| `form-link`: `label`, `link` | 60, 2000 |
| Template file | 32 KiB |

With these limits a `search` answer stays below 20 KiB and a `get` answer below 32 KiB, also when every character takes four bytes in UTF-8, and every request is far smaller. **Every message of this extension therefore fits the 64 KiB of a limited (relayed) connection** ([ucep.md §5.1](../ucep.md#51-browser-mobile-and-relayed-connections), [§11](../ucep.md#11-limits)): all commands work before a direct connection exists, no result is returned by reference, and the manifest states no `limits`. A direct connection would allow more, but nothing here needs it.

A provider keeps every answer within these limits. A card that holds more (more entries, longer text) is answered with the first entries of each kind and its texts shortened, and with `"truncated": true`. A consumer checks the limits as it reads an answer, as for any result ([ucep.md §12](../ucep.md#12-security-considerations)).

## Errors

Besides the UCEP error codes, `data` MAY carry `{ "field", "reason", "retryAfterMs" }` with an error, where `field` names the offending argument and `reason` is one of:

| Code | `reason` | When | Consumer SHOULD |
|------|----------|------|-----------------|
| `INVALID_ARGUMENTS` | `unknown-card` | `get` with a `ref` that is unknown, removed or left out | search again |
| `INVALID_ARGUMENTS` | `template-invalid` | The template breaks a rule of [Form templates](#form-templates), or its CID is not one the provider accepts | fix the template |
| `INVALID_ARGUMENTS` | `template-declined` | The user declined the template for this grant | not ask again; tell its user |
| `UNAVAILABLE` | `template-pending` | The provider is fetching the template or asking its user | repeat after `retryAfterMs`, with a new `requestId` |
| `UNAVAILABLE` | `template-unreachable` | The provider could not fetch the template | provide the block, retry later |
| `RATE_LIMITED` | `too-many-open-links` | The grant has too many open links | wait until links are used or expire |

Arguments outside the rules (a `query` of one character, a `limit` of 11) give `INVALID_ARGUMENTS` with their `field`. An address book that is locked, for example until its user unlocks it, gives `UNAVAILABLE`.

## Security and privacy

- **What search reveals.** A `search` answer reveals the name, organization and city of up to ten cards, only to a paired consumer. A consumer that sends many queries can list them for most cards: that is what `contacts:card:search` grants, and its description says so. A provider SHOULD limit searches per grant (RECOMMENDED: at most 600 per hour), which slows such listing without hindering typing.
- **`get` covers every card.** The provider cannot tell whether the user picked a card in the consumer. Consumers MUST call `get` only as [`get`](#get-scope-contactscardread) says; providers SHOULD limit `get` per grant (RECOMMENDED: at most 100 per hour) and show each grant's last use.
- **A grant opens the whole address book to a person.** A paired consumer can read the cards of family and friends as well as those of business contacts. That is why its user's DID is bound and shown before the user grants ([Pairing](#pairing)), and why the provider lists every grant with its last use and lets the user revoke it. The DID is attribution, not authentication: the grant still belongs to the consumer's PeerId ([ucep-auth.md §9](../ucep-auth.md#9-binding-a-did-optional)).
- **Cards left out stay out.** Neither command reveals that a card the provider leaves out exists ([Which cards](#which-cards)).
- **A form link can write one card, and nothing else.** Whoever holds it, until it is used or expires, can add one card to the address book, but cannot read any. Consumers send links by e-mail or messenger, which others may read ([ucep-auth.md §12.1](../ucep-auth.md#121-remote-invitations-and-e-mail)); single use, the expiry, the user's list of open links and the card's mark of where it came from limit the harm. The form page shows the inviter's own card to whoever holds the link.
- **The consumer learns nothing from the form.** It learns neither whether nor when the form was filled in; it finds the new card by `search` like any other.
- **Templates are public, fixed and untrusted.** Anyone with its CID can fetch a template, so it MUST NOT carry personal data. Its CID keeps it from changing after the user added it. Its strings are shown as text only, its single URL is opened only on a click, and it can hold no images, styles or scripts. A pattern can be written to make a matcher work for a very long time: a provider SHOULD match patterns, on the form page and when the card arrives, where a runaway match cannot block it, for example in a worker it stops after 100 ms, and count a stopped match as failed.
- **A template can ask for anything a text field can hold.** The user sees every field and extra field before adding a template, with the app that asks for it.
- **Cards from forms are untrusted input**, checked again when they arrive ([The form page](#the-form-page)); so are the consumer's arguments, and, for the consumer, every answer ([ucep.md §12](../ucep.md#12-security-considerations)).

[iso3166]: https://www.iso.org/iso-3166-country-codes.html
[bcp47]: https://www.rfc-editor.org/info/bcp47
[wcag-contrast]: https://www.w3.org/TR/WCAG22/#dfn-contrast-ratio
[whatwg-url]: https://url.spec.whatwg.org/
