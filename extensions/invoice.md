# Extension `invoice`

| Extension ID | Version | Status | Scopes |
|--------------|---------|--------|--------|
| `invoice` | 0.5.0 | Working Draft | yes |

Protocol ID: `/uc/extension/invoice/0.5.0`

An invoicing app offers this extension so that other apps — typically a bookkeeping app — can ask it to create documents: a **self-issued receipt** (German *Eigenbeleg*) for a payment that has no third-party receipt, or an **invoice draft** the user finishes and issues in the invoicing app. Since 0.2.0 the bookkeeping app can also read the **issued invoices** and tell the invoicing app which of them were **paid**, and when: it holds the bank statements, the invoicing app does not. Since 0.3.0 a listed invoice carries its **VAT per rate** and the customer's **VAT ID**, so the bookkeeping app can show output VAT, the VAT payable and the intra-EU supplies for the EC Sales List without reading the PDF. Since 0.4.0 it can fetch the **XRechnung** of an invoice issued as one, which is that invoice's original. Since 0.5.0 a listed invoice can be a **ZUGFeRD / Factur-X** PDF with the XML inside, and the bookkeeping app can **propose an invoice draft** for a payment that came in without one — already paid, if it was — which the user completes and issues in the invoicing app. The reference provider is the Invoice PWA (Le-Space); the reference consumer is Belege.

All examples use made-up data.

## Why a self-issued receipt is not an invoice

An invoice is issued by a seller to a buyer and must meet the seller's legal requirements (in Germany §14 UStG: consecutive number, tax details, …). A self-issued receipt documents a payment the business made or received when no receipt from the other party exists — for example fees paid on a blockchain that issues no invoices. It has its own number range, states why no third-party receipt exists, and is signed off by the person who created it. Providers MUST keep the two apart: `create-eigenbeleg` never consumes an invoice number.

## Scopes

| Scope | Description shown to the user |
|-------|-------------------------------|
| `invoice:eigenbeleg:create` | Create self-issued receipts (Eigenbelege) in your name. |
| `invoice:draft:create` | Create invoice drafts. Drafts are only issued when you issue them in the invoicing app. |
| `invoice:document:read` | Read documents this app created, including their PDF. |
| `invoice:issued:read` | Read your issued invoices – number, customer name, amounts, dates – and their PDFs and XRechnungen, to match them with payments. |
| `invoice:payment:record` | Record that an issued invoice was paid, and when. |

A grant for `invoice:document:read` only covers documents created under the **same grant**. It never reveals other documents of the provider. `invoice:issued:read` is the exception by design: it covers every issued invoice, whoever created it, and nothing else (no drafts, no self-issued receipts).

## Commands

All arguments are passed as `argsJson`. Amounts are decimal **strings**, never floating-point numbers. Timestamps are ISO 8601 with an offset.

### `help` (public)

Returns `{ "commands": [ { "name", "syntax", "description", "scope" } ] }`.

### `create-eigenbeleg` (scope `invoice:eigenbeleg:create`, idempotent)

Arguments:

```json
{
  "date": "2026-09-01",
  "direction": "outgoing",
  "reason": "The network charges fees on-chain and issues no invoice.",
  "description": "Network fee for a lease payment",
  "amount": { "value": "12.34", "currency": "EUR" },
  "crypto": {
    "chain": "cosmos:akashnet-2",
    "asset": "cosmos:akashnet-2/slip44:118",
    "symbol": "AKT",
    "quantity": "4.200000",
    "txRef": "0000000000000000000000000000000000000000000000000000000000000000",
    "explorerUrl": "https://explorer.example.com/tx/0000…",
    "valuation": {
      "rate": "2.938095",
      "rateCurrency": "EUR",
      "source": "coingecko:history",
      "at": "2026-09-01T12:00:00+00:00"
    }
  },
  "counterparty": { "name": "Stromwerk Test AG", "address": "unknown" },
  "reference": { "system": "belege", "id": "01J0000000000000000000000A" }
}
```

| Field | Rule |
|-------|------|
| `date` | Date of the payment. REQUIRED. |
| `direction` | `outgoing` or `incoming`. REQUIRED. |
| `reason` | Why no third-party receipt exists. REQUIRED, non-empty. |
| `description` | What was paid for. REQUIRED. |
| `amount` | Amount in the booking currency. REQUIRED. |
| `crypto` | For crypto payments. `chain` is a [CAIP-2][caip2] chain ID, `asset` a [CAIP-19][caip19] asset ID, `quantity` a decimal string in whole units. `valuation` records the exchange rate used and its source. OPTIONAL. |
| `counterparty` | As far as known. OPTIONAL. |
| `reference` | The consumer's own record ID, printed on the document so it can be matched back. OPTIONAL. |

The provider fills in the issuer (its own company details), assigns the next number in its self-receipt number range, records the grant's label and, if one was bound, its DID as the requesting app and user, renders the PDF, and stores the document.

Result:

```json
{
  "documentId": "01J0000000000000000000000B",
  "number": "EB-2026-0001",
  "state": "created",
  "file": {
    "mime": "application/pdf",
    "cid": "bafy…",
    "size": 48213,
    "sha256": "…"
  }
}
```

If the provider needs its human to sign off first, `state` is `awaiting-approval` and `file` is absent; the consumer polls `status`.

### `create-draft` (scope `invoice:draft:create`, idempotent)

Since 0.5.0 (sketched before). The consumer **proposes** an invoice; the provider stores it as a draft and its user completes and issues it there. The consumer never issues: the number, the issuer's details, the tax treatment and the sign-off stay with the invoicing app and its user. A typical use is a payment that came in without an invoice — the bookkeeping app holds the booking, the invoicing app writes the invoice for it afterwards, saying it was already paid.

Arguments:

```json
{
  "customer": {
    "name": "Beispiel Kunde GmbH",
    "address": "Kundenweg 7\n54321 Beispielstadt",
    "country": "DE",
    "vatId": "DE000000000"
  },
  "lines": [
    {
      "description": "Hosting, Oktober 2026",
      "quantity": "1",
      "unitPrice": { "value": "1234.00", "currency": "EUR" },
      "crypto": {
        "chain": "eip155:314",
        "asset": "eip155:314/slip44:461",
        "symbol": "FIL",
        "quantity": "1234.000000000000000000",
        "txRef": "0x0000000000000000000000000000000000000000000000000000000000000000",
        "valuation": {
          "rate": "1.000000",
          "rateCurrency": "EUR",
          "source": "coingecko:history",
          "at": "2026-10-18T12:00:00+00:00"
        }
      }
    }
  ],
  "prices": "gross",
  "deliveryDate": "2026-10-31",
  "paid": { "on": "2026-10-18", "via": "Filecoin", "reference": "0x0000…0000" },
  "notes": "",
  "reference": { "system": "belege", "id": "01J0000000000000000000000E" }
}
```

| Field | Rule |
|-------|------|
| `customer.name` | REQUIRED, non-empty. |
| `customer.address`, `customer.country`, `customer.vatId`, `customer.number`, `customer.email` | As far as the consumer knows them. OPTIONAL: the user completes the draft before it is issued. `country` is an ISO 3166-1 alpha-2 code. |
| `lines` | At least one. `description` REQUIRED. `quantity` a positive decimal string, `"1"` if absent. `unitPrice` REQUIRED: a non-negative decimal string and its currency; every line in the same currency, which becomes the invoice's. |
| `lines[].vatRate` | A suggestion, as a decimal string (`"19"`). OPTIONAL. The provider decides the tax treatment with its user and MAY ignore it. |
| `lines[].crypto` | Ties the line to an on-chain payment, in the shape of `create-eigenbeleg`. `quantity` is in whole units of `symbol`, and `valuation` the rate the consumer booked it at; the line's `unitPrice` is the amount the consumer booked, which the provider keeps rather than recomputes. OPTIONAL. |
| `prices` | `"net"` (default): every `unitPrice` is without VAT, as an invoice line states it. `"gross"`: the amounts include whatever VAT applies — what came in, as a bookkeeping app knows it — and the provider derives the net under the tax treatment it chooses, so the total is what was paid. Where rounding makes that impossible to the smallest unit, the provider stays below and tells its user. OPTIONAL. |
| `deliveryDate` | When the service was rendered. OPTIONAL; the user sets it otherwise. It is not the issue date: the provider dates the invoice the day it is issued. |
| `paid` | The invoice is written after it was paid: `on` the day the money came in (not after today), `via` how (free text, e.g. `"bank transfer"`, `"Bitcoin"`), `reference` OPTIONAL, a text the invoice prints (a transaction ID). The issued invoice says it was paid instead of asking for payment. OPTIONAL. |
| `notes` | A remark for the invoice. OPTIONAL. |
| `reference` | The consumer's own record ID (e.g. the booking). OPTIONAL, RECOMMENDED. |

Result: `{ "documentId", "state": "draft" }`.

- **Once per reference.** A second `create-draft` with the same `reference` under the same grant creates nothing; it returns the document made from the first, in its current `state` (`draft`, `issued`, `cancelled`). So pressing the button twice gives one invoice. Without `reference`, only a retry of the same request is recognised.
- **Gross for a payment.** With `paid`, a consumer SHOULD send `"prices": "gross"`: it knows what came in, not the seller's tax treatment, and an invoice that confirms more than was paid is wrong.
- **Shown as proposed.** The provider MUST show the draft as proposed by the grant's label, until its user issues or deletes it. It MUST NOT issue it without its user.
- **Learning the number.** The consumer reads `status` (scope `invoice:document:read`, same grant): once issued it has `state: "issued"` and the `number`, and `get-pdf` returns its PDF.
- **Matching it back.** In `list-issued` an invoice issued from a draft with `paid` lists that payment among its `payments`, with the draft's `reference` as the payment's `reference` — the consumer recognises its own booking without guessing. Without a `reference` the provider names it `{ "system": "invoice", "id": "paid-at-issue" }`.
- `INVALID_ARGUMENTS` (with `field`) for a missing name, no lines, a malformed amount or day, mixed currencies, or a currency the provider does not invoice in.

### `status` (scope `invoice:document:read`)

Arguments: `{ "documentId": "…" }`.
Result: `{ "documentId", "kind": "eigenbeleg" | "invoice", "state": "draft" | "awaiting-approval" | "created" | "issued" | "cancelled", "number"?, "file"? }`. For a draft from `create-draft`, `number` appears once the user has issued it.

### `get-pdf` (scope `invoice:document:read`)

Arguments: `{ "documentId": "…" }`: a self-issued receipt, or an invoice issued from a draft made under the same grant (a draft not yet issued has no PDF, `INVALID_ARGUMENTS`); with `invoice:issued:read`, any listed invoice.
Result: `{ "mime", "cid", "size", "sha256" }`, and additionally `base64` if the PDF is smaller than 700 KiB **and** the connection is direct (so the response stays within 1 MiB). On a relayed connection, and for larger files, the consumer fetches the file by CID over Bitswap from the provider ([ucep.md §5.1](../ucep.md#51-browser-mobile-and-relayed-connections), [§7](../ucep.md#7-commands)). The provider never publishes documents to public gateways.

### `list-issued` (scope `invoice:issued:read`)

Arguments: `{ "since"?: "2026-01-01", "cursor"?: "…", "limit"?: 100 }`. `since` is an issue date; `limit` is at most 200, so an answer stays within the relayed limit.

Result:

```json
{
  "invoices": [
    {
      "documentId": "01J0000000000000000000000C",
      "number": "RE-2026-0004",
      "state": "issued",
      "issuedOn": "2026-09-01",
      "dueOn": "2026-09-15",
      "customer": { "name": "Beispiel Kunde GmbH", "vatId": "DE000000000" },
      "formats": ["pdf", "xrechnung"],
      "total": { "value": "119.00", "currency": "EUR" },
      "net": { "value": "100.00", "currency": "EUR" },
      "vat": [
        { "rate": "19", "category": "S", "amount": { "value": "19.00", "currency": "EUR" } }
      ],
      "paid": { "value": "0.00", "currency": "EUR" },
      "payments": []
    }
  ],
  "next": null
}
```

| Field | Rule |
|-------|------|
| `state` | `issued` or `cancelled`. Drafts are never listed. |
| `dueOn` | The issue date plus the payment terms. OPTIONAL; absent for an invoice written after it was paid. |
| `customer.vatId` | The customer's VAT ID as printed on the invoice (BT-48). OPTIONAL; absent when the invoice names none. Since 0.3.0. |
| `formats` | The files the provider hands over for this invoice: `pdf` by `get-pdf`, `xrechnung` by `get-xml`, `zugferd` (since 0.5.0) when the PDF of `get-pdf` is a ZUGFeRD / Factur-X with the invoice's XML embedded. OPTIONAL; absent means "not said", and the consumer may still ask `get-pdf`. Since 0.4.0. |
| `total` | The gross amount the customer owes. |
| `net` | The total without VAT (BT-109). OPTIONAL. Since 0.3.0. |
| `vat` | The VAT per rate and category, as the invoice's VAT breakdown (BG-23): `rate` the percentage as a decimal string (BT-119: `"19"`, `"7"`, `"0"`), `category` the code of UNTDID 5305 as EN 16931 uses it (BT-118: `S` standard, `Z` zero, `E` exempt – also a small business under §19 UStG –, `AE` reverse charge, `K` intra-EU supply, `G` export, `O` not subject to VAT), `amount` the VAT of that group (BT-117) in the invoice's currency. OPTIONAL. Since 0.3.0. |
| `paid`, `payments` | What `record-payment` recorded: the sum, and each payment as `{ "paidOn", "amount", "reference" }`. Since 0.5.0 an invoice written after it was paid lists that payment first, for its whole `total` (see `create-draft`). |
| `next` | A cursor for the next page, or `null`. |

The PDF of a listed invoice is fetched with `get-pdf`, its XRechnung with `get-xml`; a grant with `invoice:issued:read` covers both.

On `net` and `vat` (since 0.3.0):

- **Absent `vat` means "not said"**, never "no VAT": a 0.2.0 provider, or an invoice whose breakdown the provider cannot give. The consumer MUST NOT count such an invoice as carrying no VAT.
- **An invoice without VAT** lists its breakdown with amount 0 and the category that says why (`E`, `AE`, `K`, `G`, `O`, `Z`), so the consumer can tell a small business from a reverse charge or an export. A provider that has no category for it MAY send `"vat": []`.
- **Exact amounts:** `net` plus the sum of `vat[].amount` equals `total`, to the smallest unit, and the amounts are those printed on the invoice.
- **A credit note or cancellation** (negative `total`) has negative `net` and amounts.

### `get-xml` (scope `invoice:issued:read`)

Since 0.4.0. Arguments: `{ "documentId": "…" }`, an invoice `list-issued` lists with `xrechnung` among its `formats`.

Returns the invoice's **XRechnung**: UN/CEFACT CII D16B, CIUS XRechnung 3.0, EN 16931. For an invoice issued as XRechnung the XML is the original and the PDF a copy, so a bookkeeping app SHOULD keep the XML beside the PDF.

Result: `{ "mime": "application/xml", "cid", "size", "sha256" }`, and additionally `base64` when the response stays within the connection's limit with it ([ucep.md §11](../ucep.md#11-limits)): on a limited (relayed) connection that is an XML below about 44 KiB, since base64 adds a third and the response may weigh 64 KiB; on a direct connection the 700 KiB of `get-pdf` apply. Otherwise the consumer fetches the file by CID, as for `get-pdf`.

- **Only issued invoices** have an XRechnung, so `invoice:document:read` does not open this command.
- **An issued invoice without an XRechnung** – its customer gets a PDF – gives `INVALID_ARGUMENTS` (`field: "documentId"`) that says so. The grant may know that the invoice exists. A draft, a self-issued receipt or an unknown `documentId` gives the `INVALID_ARGUMENTS` of an unknown document.
- **More than the PDF prints:** the XML names the customer's e-mail address for invoices (BT-49) and the buyer reference (BT-10), which a PDF need not print. A provider SHOULD say so where it explains `invoice:issued:read` to its user.

### `record-payment` (scope `invoice:payment:record`, idempotent)

Arguments:

```json
{
  "documentId": "01J0000000000000000000000C",
  "paidOn": "2026-09-12",
  "amount": { "value": "119.00", "currency": "EUR" },
  "reference": { "system": "belege", "id": "01J0000000000000000000000D" }
}
```

A payment is identified by `reference`: recording the same reference again replaces it, and `"paidOn": null` removes it (the consumer unlinked the payment). `amount` MAY be less than the total (a part payment) and MUST be in the invoice's currency. The consumer sends only these fields – never the bank account, the payer's IBAN or the purpose text.

Result: `{ "documentId", "paid": { "value", "currency" }, "open": { "value", "currency" }, "state": "open" | "partially-paid" | "paid" | "overpaid" }`.

A cancelled invoice accepts no payment (`INVALID_ARGUMENTS`, `field: "documentId"`).

### Matching payments (informative)

The consumer matches locally: an incoming payment whose purpose names the invoice number, or whose amount and payer fit one open invoice, is a candidate. Only the person, or a rule the person set, links it. Then the consumer records the payment and MAY keep the invoice's PDF as the payment's receipt. The provider learns only that the invoice was paid, when, and by how much.

## Errors

Besides the UCEP error codes, `data` MAY carry `{ "field": "…" }` with `INVALID_ARGUMENTS` to point at the offending argument. An unknown `documentId`, or one created under another grant, gives `INVALID_ARGUMENTS` — never a hint that the document exists.

## Changes

- **0.5.0**: `create-draft` specified, with `paid` for an invoice written after the payment, `prices` (net or gross), once per `reference`, and the match back through `list-issued`; `list-issued` names the format `zugferd`, and lists the payment an invoice was written after. Additive: a 0.4.0 consumer keeps working against a 0.5.0 provider and treats an unknown format as "not said". `invoice:draft:create` was named since 0.1.0, so no new scope.
- **0.4.0**: `get-xml` returns the XRechnung of an issued invoice, and `list-issued` names each invoice's `formats`. Additive: a 0.3.0 consumer keeps working against a 0.4.0 provider, and treats an absent `formats` as "not said". `invoice:issued:read` opens `get-xml`, so a grant given before 0.4.0 covers it.
- **0.3.0**: `list-issued` names the VAT per rate and category (`vat`), the net total (`net`) and the customer's VAT ID (`customer.vatId`), all OPTIONAL. Additive: a 0.2.0 consumer keeps working against a 0.3.0 provider, and a 0.3.0 consumer treats their absence as "not said".
- **0.2.0**: `list-issued` and `record-payment`, with the scopes `invoice:issued:read` and `invoice:payment:record`. Additive: a 0.1.0 consumer keeps working against a 0.2.0 provider ([ucep.md §3](../ucep.md#3-protocol-id)).

[caip2]: https://github.com/ChainAgnostic/CAIPs/blob/main/CAIPs/caip-2.md
[caip19]: https://github.com/ChainAgnostic/CAIPs/blob/main/CAIPs/caip-19.md
