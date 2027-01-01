# UCEP Authorization: Pairing, Grants and Scopes

| Lifecycle stage | Maturity | Status | Latest revision |
|-----------------|----------|--------|-----------------|
| 1A              | Working Draft | Active | r0, 2026-09-26 |

Authors: Le-Space contributors

Part of the [Universal Connectivity Extension Protocol](./ucep.md), wire revision 3. Messages are defined in [`messages.proto`](./messages.proto); test vectors are in [`test-vectors/`](./test-vectors/).

## Table of contents

- [1. Overview](#1-overview)
- [2. Model](#2-model)
  - [2.1 The grant secret](#21-the-grant-secret)
- [3. Invitation](#3-invitation)
- [4. Transcript and proof](#4-transcript-and-proof)
- [5. Pairing exchange](#5-pairing-exchange)
  - [5.1 With an invitation](#51-with-an-invitation)
  - [5.2 In-band, without an invitation](#52-in-band-without-an-invitation)
  - [5.3 Pairing again: replacing a grant](#53-pairing-again-replacing-a-grant)
- [6. Authorizing commands](#6-authorizing-commands)
  - [6.1 Offering sign-in](#61-offering-sign-in)
  - [6.2 The statement](#62-the-statement)
  - [6.3 Signing in](#63-signing-in)
  - [6.4 Sessions](#64-sessions)
  - [6.5 Knowing the provider](#65-knowing-the-provider)
- [7. Errors](#7-errors)
- [8. Revocation and expiry](#8-revocation-and-expiry)
- [9. Binding a DID (optional)](#9-binding-a-did-optional)
- [10. Scope names](#10-scope-names)
- [11. Storage](#11-storage)
  - [11.1 Several devices](#111-several-devices)
- [12. Future work](#12-future-work)

## 1. Overview

The 0.1 draft of UCEP let every connected peer call every command. That is fine for a public spreadsheet and unacceptable for an extension that creates invoices or reads bookkeeping data. Revision 2 adds **pairing**: a one-time, human-initiated step after which the provider remembers which consumer may use which commands.

Revision 3 adds **signing in**. In revision 2 a grant belongs to the consumer's PeerId, so a consumer has to keep one libp2p key for as long as its grants should last. A PeerId is the address of the moment, and no design may depend on it staying the same. A provider that **offers sign-in** ([§6.1](#61-offering-sign-in)) therefore gives each grant a secret, and a consumer opens its grant anew on every connection, with two things together: that secret, and a statement signed by the key of the DID the grant bound. No human acts on the provider, the consumer may take a new PeerId on every start, and a second device of the same app that holds the same data and can sign with the same DID needs no new pairing.

There are two pairing modes. Both end in the same grant:

| Mode | How the consumer finds the provider | What the human does | Spec |
|------|-------------------------------------|---------------------|------|
| **Invitation** | QR code or link from the provider, carrying a one-time secret | Scans or pastes; optionally compares a code | [§3](#3-invitation), [§5.1](#51-with-an-invitation) |
| **In-band** | Entirely over libp2p: the consumer sees the extension through identify and asks to pair | Compares a six-digit code on both screens and approves on the provider | [§5.2](#52-in-band-without-an-invitation) |

Both modes work browser-to-browser and mobile-to-mobile, over a direct WebRTC connection or through a circuit relay ([ucep.md §5.1](./ucep.md#51-browser-mobile-and-relayed-connections)). The invitation mode needs a camera or a way to copy the link; the in-band mode needs neither, but both screens must be visible to the person approving. The first diagram shows the invitation mode at a provider that does not offer sign-in, as in revision 2.

```
 Provider (e.g. invoicing app)                 Consumer (e.g. bookkeeping app)
 ─────────────────────────────                 ───────────────────────────────
 human: "connect an app", picks scopes
 creates invitation ── QR code / link ──────▶  human scans or pastes it
                                               dials /p2p/<providerPeerId>
                                               (Noise authenticates both PeerIds)
                   ◀────── PairRequest ──────  proof = HMAC(secret, transcript)
 verifies invitation, proof, scopes
 [optional] human confirms, compares SAS
 stores grant {consumerPeerId, scopes}
                   ─────── PairResponse ─────▶ GRANTED, grantId, scopes
                                               stores {providerPeerId, grantId}
                   ◀────── CommandRequest ───  scoped command
 grant(remotePeer) has scope? execute
                   ─────── CommandResponse ──▶
```

At a provider that offers sign-in, the pairing hands over the grant's secret, and every connection signs in before it carries a command with a scope:

```
 Provider (offers sign-in)                     Consumer
 ─────────────────────────                     ────────
 pairing as above, with a bound DID
 stores grant {did, scopes, grantSecret}
                   ─────── PairResponse ─────▶ GRANTED, grantId, grantSecret, scopes
                                               stores {grantId, grantSecret, did, last address}

 on every connection, before the first command with a scope:
                   ◀────── SignInRequest ────  grantId, nonceC, proofA
 holds the grant, proofA verifies
                   ─────── SignInResponse ───▶ PENDING, signInId, nonceP, proofP
                                               proofP verifies: this is the grant's provider
                   ◀────── SignInRequest ────  signInId, did, statement, proofC
 proofC, statement, DID of the grant
                   ─────── SignInResponse ───▶ GRANTED, scopes
 this connection now holds a session
                   ◀────── CommandRequest ───  scoped command, on this connection
 session's grant has scope? execute
                   ─────── CommandResponse ──▶
```

Properties:

- The invitation secret never travels over the network after it leaves the provider in the QR code or link; the consumer proves knowledge of it.
- The proof is bound to both authenticated PeerIds and to the requested scopes, so it is useless to any other peer and cannot widen the scopes.
- An invitation is single-use and expires.
- Authorization of every later command uses only what the connection proved: the PeerId the secure channel authenticated, or, at a provider that offers sign-in, the session of the connection the command arrives on. It never uses an identity written into a command.
- The grant secret travels only in the `GRANTED` of its pairing, which the provider repeats for a short time when it may have been lost ([§2.1](#21-the-grant-secret)). After that both sides prove that they hold it and never send it.
- A sign-in is bound to both PeerIds of its connection and to fresh nonces of both sides. `proofP` and `proofC` work once, on that connection, between those two peers. `proofA` covers the consumer's nonce only: it can be shown again between the same two PeerIds, and opens nothing.

## 2. Model

A **grant** is a record the provider keeps:

| Field | Meaning |
|-------|---------|
| `grantId` | Random identifier, at least 128 bits, at most 64 characters from `[A-Za-z0-9_-]`, e.g. a ULID. It may be shown and logged: whoever knows it without the grant's secret gets nothing for it ([§6.3](#63-signing-in), [§8](#8-revocation-and-expiry)). |
| `extensionId` | The extension the grant is for. A grant never covers another extension. |
| `grantSecret` | At a provider that offers sign-in: 32 random bytes made with the grant ([§2.1](#21-the-grant-secret)). |
| `consumerPeerId` | At a provider that does not offer sign-in: the authenticated PeerId that paired. A provider that offers sign-in keeps no PeerId with a grant. |
| `scopes` | The granted scopes. |
| `label` | The consumer's label from the `PairRequest`, for display. |
| `did` | The verified DID of the consumer's user, if one was bound ([§9](#9-binding-a-did-optional)). At a provider that offers sign-in every grant has one. |
| `createdAt`, `expiresAt` | Timestamps; `expiresAt` MAY be absent (no expiry). |
| `lastUsedAt` | RECOMMENDED, so the human can spot and revoke unused grants. |
| `lastSignInAt` | RECOMMENDED at a provider that offers sign-in ([§8](#8-revocation-and-expiry)). |

A consumer keeps the matching record: `extensionId`, `grantId`, `scopes`, `expiresAt`, the provider's PeerId and addresses as it last reached it, and, for a grant with a secret, `grantSecret`, the DID it bound, the PeerId at which it was paired ([§5.3](#53-pairing-again-replacing-a-grant)) and the PeerIds of the addresses it dropped ([§6.5](#65-knowing-the-provider)). For such a grant a PeerId in the record is an **address, not an identity**: it says where the consumer found the provider, and the provider is whoever proves the grant ([§6.5](#65-knowing-the-provider)). The record MAY hold several, since each device of a provider answers under a PeerId of its own ([§11.1](#111-several-devices)). A consumer treats a grant as one to sign in to whenever its record holds a secret.

### 2.1 The grant secret

A grant at a provider that offers sign-in is opened by two things together: the DID it bound and a secret of its own. The DID names the person, not the app ([§9](#9-binding-a-did-optional)). With the DID alone, every app that can sign with it would hold every grant of that person without ever standing in a pairing dialog.

- **Handed over once.** With `GRANTED` such a provider sends `grantSecret`, 32 random bytes from a CSPRNG, beside the `grantId`. Both sides keep it with the grant. It is never logged ([§11](#11-storage)), and it is sent in no other message: from then on both sides only prove that they hold it ([§6.3](#63-signing-in)).
- **Approved, then fetched.** Where a human approves the pairing, such a provider makes the grant when it answers the first repeat of the approved `PairRequest`, and not before. It waits for that repeat for 2 minutes from the approval, whenever the pairing began. It makes the grant in one step, in which a replacement also ends the old grant ([§5.3](#53-pairing-again-replacing-a-grant)), and then sends the first `GRANTED`. It makes none for a repeat whose stream was reset or can no longer carry the answer, and only one when several repeats arrive at once. Until then there is no new grant: the list of grants does not show it, and a grant it is to replace serves as before. When no repeat comes in time the approval lapses and nothing was granted. A consumer that was away for longer has to pair again: its repeat gets `INVITATION_USED`, or in-band `PAIRING_UNKNOWN`. An immediate grant ([§5.1](#51-with-an-invitation)) is made with the answer to the request itself.
- **An approval that waits is shown, and can be withdrawn.** From the approval until the grant is made or the approval lapses, such a provider shows the pairing as approved and waiting for its app, with the grant it will replace, and lets its human withdraw the approval. A withdrawn approval is answered like a declined pairing, with `PAIRING_DENIED` for 2 minutes from the withdrawal. Cancelling the invitation ends the approval as well; the consumer then gets `INVITATION_USED` ([§5](#5-pairing-exchange)). The invitation stays used, and a grant that the pairing named stays as it was. When the consumer fetched the grant first, the withdrawal comes too late: the provider says so, and its human can revoke the grant ([§8](#8-revocation-and-expiry)). A grant that was replaced has ended by then, and revoking the new one does not bring it back; the provider says that too. When the approval lapses, or is refused with `REPLACE_REFUSED`, at once or at the fetch, the provider tells its human that nothing was granted, and after the lapse of a replacement also whether the old grant still stands. After a restart it tells this from the note it kept ([§11](#11-storage)).
- **A repeat** comes from the same PeerId and equals the request that the human was shown, in-band that of step 2, or the one that was granted at once, in every field but `timestamp`. The provider keeps a hash over those fields and compares in constant time, so an `invitationId` or a `pairingId` alone gets nothing.
- **A lost answer.** For 2 minutes after it made the grant, the provider answers every repeat with the same `GRANTED`, secret included. It stops repeating earlier when the grant is signed in to, revoked or replaced. After that the secret is never sent again, and a consumer that did not receive it pairs again. A `GRANTED` without a `grantSecret` of 32 bytes, from a provider whose manifest sets `signIn`, is no grant: the consumer keeps nothing and tells its user.
- **Every grant binds a DID.** A provider that offers sign-in for an extension answers a `PairRequest` without `did` with `DID_REQUIRED` ([§9](#9-binding-a-did-optional)). In [§9](#9-binding-a-did-optional) the extension's document makes the requirement; here the provider does, and the consumer learns it from `signIn` in the manifest. No grant is opened by its secret alone, and there is no sign-in without a statement. The DID has to be one that can sign in ([§9](#9-binding-a-did-optional)).
- **A grant without a secret cannot be signed in to.** A grant made before its provider offered sign-in has no secret; its consumer pairs once more. So no grant that was approved as "attribution, not authentication" ([§9](#9-binding-a-did-optional)) is opened by a DID afterwards.
- **A grant with a secret is never opened by a PeerId.** No provider serves a command with a scope under such a grant to a connection that did not sign in, also not after it has stopped offering sign-in.
- **What the human is told.** The pairing dialog of a provider that offers sign-in says that the app can come back from its user's other devices without a new pairing ([§11.1](#111-several-devices)). With an immediate grant there is no dialog, and the screen that makes the invitation says it.

## 3. Invitation

The provider's human creates an invitation in the provider's UI and chooses the offered scopes and a lifetime. The provider generates:

| Field | Rule |
|-------|------|
| `invitationId` | Random, at least 128 bits, URL-safe characters. |
| `secret` | 32 random bytes from a CSPRNG. |
| `expiresAt` | Unix time in **seconds**. RECOMMENDED: at most 10 minutes after creation. |
| `scopes` | Offered scopes, each listed in the manifest's `scopes`. |
| `addrs` | Zero or more multiaddrs the consumer can dial, each ending in `/p2p/<providerPeerId>`. A provider in a browser or mobile app cannot be dialed directly; its addresses are circuit-relay addresses through the relays it holds reservations on ([ucep.md §5.1](./ucep.md#51-browser-mobile-and-relayed-connections)). |

The invitation is transferred out of band — as a QR code shown on the provider's screen, or as a link — encoded as a URI:

```
web+ucep:pair?v=1&peer=<providerPeerId>&ext=<extensionId>&inv=<invitationId>&s=<secret>&exp=<expiresAt>&scope=<scope>,<scope>&addr=<multiaddr>&addr=<multiaddr>
```

- `web+ucep` is used because browsers let a web app (PWA) register only schemes with the `web+` prefix (`navigator.registerProtocolHandler`). A consumer app SHOULD register it, so that scanning the QR code with the phone's camera opens the app.
- `peer` is the provider's PeerId in its base58btc string form (`12D3KooW…`).
- `s` is the secret encoded as base64url without padding.
- Each value is percent-encoded with `encodeURIComponent` semantics; the scopes are encoded individually and joined with a literal comma.
- `v` is the invitation format version, `1` for this document.
- `addr` MAY repeat; typically one `/p2p-circuit/webrtc/` address for a direct browser-to-browser connection and one plain `/p2p-circuit/` address as fallback. If absent, the consumer finds the provider through its usual discovery.

Where a custom scheme cannot be opened (the consumer app is not installed as a PWA, or runs on a platform without protocol handlers), the invitation MAY be wrapped into an `https` link to the consumer app, **in the URL fragment**:

```
https://app.example.com/#ucep=<percent-encoded web+ucep:pair?… URI>
```

The fragment is never sent to a web server, so the secret stays on the device. Implementations MUST NOT put the invitation into the path or the query of an `https` URL.

This revision covers two ways to transfer an invitation: a **QR code** scanned from the provider's screen, and **copy and paste** between apps on the same device. Sending an invitation to another person or device by e-mail, messenger or similar — and any authorization based on an e-mail address — is not specified yet ([§12](#12-future-work)). Providers SHOULD NOT offer to send invitations that way.

Anyone who holds the invitation URI can pair until it is used or expires. The provider SHOULD show the QR code only on explicit request, hide it after use, and allow the human to cancel it.

## 4. Transcript and proof

Both sides compute the **transcript**: the UTF-8 encoding of these seven lines, joined with a single `\n` (0x0A), without a trailing newline:

| Line | Content |
|------|---------|
| 1 | The literal string `ucep-pair-v1` |
| 2 | `extensionId` |
| 3 | `invitationId` |
| 4 | Provider PeerId, base58btc string |
| 5 | Consumer PeerId, base58btc string |
| 6 | The requested scopes, sorted ascending by their UTF-8 bytes, joined with `,` |
| 7 | The consumer's DID, or the empty string if none is bound |

Then:

```
proof          = HMAC-SHA256(key = secret, message = transcript)      // 32 bytes
transcriptHash = SHA-256(transcript)                                   // 32 bytes
```

The consumer takes line 4 from the invitation and line 5 from its own identity. The provider takes line 4 from its own identity and line 5 from `connection.remotePeer`, **never** from the message. A proof made by one consumer therefore fails for every other consumer, and a proof made for one provider fails at every other provider.

**Short authentication string (SAS).** When the provider asks its human to confirm ([§5](#5-pairing-exchange), step 6), both sides SHOULD show a six-digit code so the human can check that both screens belong to the same pairing:

```
SAS = (first 4 bytes of transcriptHash as unsigned big-endian integer) mod 1 000 000, zero-padded to 6 digits
```

**Replacement proofs.** A pairing that replaces a grant ([§5.3](#53-pairing-again-replacing-a-grant)) carries two more proofs, both keyed with the secret of the grant that is replaced, and both over the transcript of the pairing they are sent in: the seven lines above with an invitation, the nine lines of [§5.2](#52-in-band-without-an-invitation) in-band.

```
replaceProof  = HMAC-SHA256(key = oldGrantSecret, message = "replace\n"  ‖ transcript)                       // 32 bytes
replacedProof = HMAC-SHA256(key = oldGrantSecret, message = "replaced\n" ‖ transcript ‖ "\n" ‖ newGrantId)   // 32 bytes
```

`"replace\n"` and `"replaced\n"` are the UTF-8 bytes of the word and one `\n` (0x0A); `newGrantId` is the UTF-8 of the new grant's `grantId`. The consumer sends `replaceProof`, the provider answers with `replacedProof`. Since the transcript names both PeerIds, the scopes, the DID and the invitation or the nonces of this one pairing, a proof taken from another pairing does not verify.

Both PeerIds stand in the transcript, so both sides keep their PeerId for the minutes one pairing takes. Nothing else of a pairing depends on a PeerId staying the same.

## 5. Pairing exchange

A provider announces the modes it accepts in the manifest's `pairingModes`. A consumer MUST NOT use a mode that is not listed.

A `PairRequest` that sets `invitationId` is a pairing with an invitation ([§5.1](#51-with-an-invitation)). Otherwise it is in-band ([§5.2](#52-in-band-without-an-invitation)): step 2 or a repeat of it when it sets `pairingId`, and step 1 when it does not.

Signing in is not a pairing mode, and it adds no value to `pairingModes`. A provider announces it with the manifest's `signIn` ([§6.1](#61-offering-sign-in)). At such a provider a pairing differs in six ways, each written out where it applies below:

1. The `PairRequest` sets `signIn`, which says that the consumer can sign in. A request without it is refused with `PAIRING_DISABLED`, before anything else is looked at. Step 2 of an in-band pairing is the exception: its step 1 had set `signIn`, so a step 2 without it does not match step 1 and is refused as [§5.2](#52-in-band-without-an-invitation) says there.
2. The pairing binds a DID that can sign in ([§2.1](#21-the-grant-secret), [§9](#9-binding-a-did-optional)). A request without `did`, or with a proof that no statement could have, is refused with `DID_REQUIRED`.
3. `GRANTED` carries the `grantSecret` ([§2.1](#21-the-grant-secret)).
4. The request MAY name the grant it replaces ([§5.3](#53-pairing-again-replacing-a-grant)).
5. The pairing gives no session: after `GRANTED` the consumer signs in like on any other connection ([§6.4](#64-sessions)).
6. In-band, the commitment of step 1 covers the DID beside `nonceC` ([§5.2](#52-in-band-without-an-invitation)).

A consumer that can sign in sets `signIn` in every `PairRequest` it sends. A provider that does not offer sign-in ignores it.

**A repeat is recognized before the checks.** The checks of [§5.1](#51-with-an-invitation) and [§5.2](#52-in-band-without-an-invitation) are for every other request. A provider that offers sign-in answers a repeat ([§2.1](#21-the-grant-secret)) from the state of its pairing, also after the invitation expired or the pairing window closed. Only a request with an `invitationId` that does not set `signIn` is refused before that (point 1 above). What a repeat gets:

| State of the pairing | With an invitation | In-band |
|----------------------|--------------------|---------|
| Waits for the human | `PENDING` | `PENDING` |
| Approved, for 2 minutes from the approval | the grant is made: `GRANTED`; or `REPLACE_REFUSED` ([§5.3](#53-pairing-again-replacing-a-grant)) | the same |
| Granted, for 2 minutes from the grant | the same `GRANTED` | the same |
| Declined, withdrawn, or refused at the approval or after it, for 2 minutes from then | the same refusal | the same |
| One of these times is over, or the grant was signed in to, revoked or replaced | `INVITATION_USED` | `PAIRING_UNKNOWN` |
| The human did not decide in time | `INVITATION_EXPIRED` | `PAIRING_UNKNOWN` |
| Ended before the grant was made, also after the approval, because its invitation was cancelled or invalidated, or because the provider began or stopped offering sign-in ([§6.1](#61-offering-sign-in)) | `INVITATION_USED` | `PAIRING_UNKNOWN` |
| Ended because another in-band pairing was approved ([§5.2](#52-in-band-without-an-invitation)) | does not happen | `PAIRING_UNKNOWN` |

**The consumer asks until it is answered.** It cannot know when the human approved. At a provider that offers sign-in it therefore repeats its request, in-band that of step 2, until it receives `GRANTED` or `DENIED`, also when a stream or the connection broke in between. When it reaches nobody, it gives up no earlier than 6 minutes after step 1 of an in-band pairing, or 4 minutes after the invitation's `expiresAt`, unless its user ends the pairing: until then a grant may be waiting for it, or a `GRANTED` be repeated. The provider gives it a `retryAfterMs` of a few seconds at most. A repeat does not count toward the limit on `PairRequest`s per connection ([§5.1](#51-with-an-invitation)) and is not refused for it. When the answer to step 1 is lost, there is nothing to repeat, and the pairing has failed.

**When the consumer's user ends the pairing**, the consumer sends no further `PairRequest`. One may still be on its way: when its answer is a `GRANTED` that the consumer would have kept otherwise, it keeps the grant and tells its user so. The provider has made the grant by then, and in a replacement it has ended the old one: a consumer that threw the new one away would have neither. It therefore SHOULD wait a few seconds for that answer and not reset the stream at once. Its user can end the grant by unpairing ([§8](#8-revocation-and-expiry)).

### 5.1 With an invitation

The consumer:

1. Parses the invitation URI and rejects it if `v` is unknown or `exp` has passed.
2. Dials the provider, using `addr` if given, preferring a `/p2p-circuit/webrtc/` address. Because the dial targets `/p2p/<providerPeerId>`, the secure channel guarantees the consumer talks to the peer named in the invitation, even through a relay. The consumer MUST abort if the connection's remote PeerId differs.
3. Fetches the manifest and checks that `ucepVersion ≥ 2` and that `pairingModes` contains `INVITATION`. When the manifest sets `signIn` ([§6.1](#61-offering-sign-in)), a consumer that cannot sign in stops here, and one that can binds a DID.
4. Sends `Request { pair: PairRequest }` with `extensionId`, `invitationId`, the requested `scopes` (a subset of the offered ones; by default all of them), `proof`, a `label`, `signIn` if it can sign in, optionally `did` and `didProof` ([§9](#9-binding-a-did-optional)), and optionally `replaceGrantId` and `replaceProof` ([§5.3](#53-pairing-again-replacing-a-grant)).

A provider that offers sign-in first checks that the request sets `signIn`, and answers `PairResponse { status: DENIED, errorCode: PAIRING_DISABLED }` when it does not. It does so before it looks at the invitation: the invitation is neither used nor counted as failed ([ucep.md §10.1](./ucep.md#101-revision-3-and-an-older-consumer)).

The provider MUST then perform these checks **in this order** and answer `PairResponse { status: DENIED, errorCode }` at the first failure:

1. The invitation exists and belongs to `extensionId`, which is the extension the stream was opened for → else `INVITATION_UNKNOWN`.
2. It has not been used (granted at once, approved or declined) or invalidated, and no other pairing waits with it for the human → else `INVITATION_USED`.
3. `now ≤ expiresAt` → else `INVITATION_EXPIRED`.
4. Every requested scope was offered → else `SCOPE_NOT_OFFERED`.
5. The proof equals the HMAC it computes, compared in constant time → else `PAIRING_PROOF_INVALID`.
6. If the extension requires a DID ([§9](#9-binding-a-did-optional)), or the provider offers sign-in, `did` is set; and at a provider that offers sign-in `didProof` is neither `WEBAUTHN` without the UV flag, nor `RAW` where the extension's document allows no `RAW` statement ([§9](#9-binding-a-did-optional)) → else `DID_REQUIRED`.
7. If `did` is set, `didProof` verifies ([§9](#9-binding-a-did-optional)) → else `DID_SIGNATURE_INVALID`.
8. If `replaceGrantId` is set, the three conditions of [§5.3](#53-pairing-again-replacing-a-grant) hold → else `REPLACE_REFUSED`. A provider that does not offer sign-in skips this check and ignores both fields.

Then either:

- **Immediate grant.** Creating the invitation was the human's consent; the provider stores the grant, marks the invitation used, and answers `GRANTED` with `grantId`, `scopes` and `expiresAt`, and at a provider that offers sign-in with `grantSecret`. A pairing that names a grant to replace is never granted this way ([§5.3](#53-pairing-again-replacing-a-grant)).
- **Confirmation.** The provider shows its human the label, the DID (if any), the scopes and the SAS, and answers `PENDING` with a `retryAfterMs`. The consumer shows the same SAS and repeats the identical `PairRequest` on a new stream after `retryAfterMs`. When the human accepts, the next retry gets `GRANTED`, at a provider that offers sign-in within the time [§2.1](#21-the-grant-secret) gives; when they decline, `DENIED` with `PAIRING_DENIED`. While pending, only the PeerId that started the pairing may retry; the invitation is marked used when the human approves or declines, also when nobody fetches the grant afterwards or the approval is withdrawn. The dialog of a provider that offers sign-in also says what [§2.1](#21-the-grant-secret) asks for, and for a replacement which grant the new one takes the place of.

**What the human was shown is what is granted.** While a pairing waits for the human, only a repeat is answered with `PENDING`: a request from the same PeerId that equals the first one in every field but `timestamp`. From the first `PENDING` until the grant is made or the approval lapses, any other `PairRequest` with this invitation gets `INVITATION_USED` (check 2), changes nothing about that pairing, and does not count as a failed request. A pairing waits until the invitation's `expiresAt` at the latest: after that a repeat gets `INVITATION_EXPIRED` (check 3), and an approval grants nothing. At a provider that offers sign-in, an approval made in time is answered for as long as [§2.1](#21-the-grant-secret) says, also past `expiresAt`. At one that does not, the repeat that fetches the grant has to come by `expiresAt` too, as in revision 2; a later one gets `INVITATION_USED`.

**A refusal is repeated as well.** The consumer waits while the provider decides, and an answer can be lost. A provider that offers sign-in therefore answers a repeat of the request with the refusal it decided on, for 2 minutes from its decision, also past `expiresAt` or the end of the pending pairing: `PAIRING_DENIED` when its human declined or withdrew the approval ([§2.1](#21-the-grant-secret)), `REPLACE_REFUSED` when a replacement was refused at its approval or after it ([§5.3](#53-pairing-again-replacing-a-grant)). Otherwise the consumer would read `INVITATION_USED`, or in-band `PAIRING_UNKNOWN`, and not learn why.

A provider SHOULD allow at most 5 failed `PairRequest`s per invitation and then invalidate it, and SHOULD rate-limit `PairRequest`s per connection. A limit per PeerId holds only against a peer that keeps its key: a peer takes a new PeerId at will.

The consumer stores the returned grant, with its secret if it has one. It MUST NOT keep the invitation secret after pairing.

### 5.2 In-band, without an invitation

In this mode the whole pairing runs over libp2p. The consumer found the provider through identify ([ucep.md §4](./ucep.md#4-discovery)) or its user entered the provider's PeerId; nobody scans or copies anything. Because the two sides share no secret, **the human is the check**: both apps show a six-digit code, and the provider's human approves only if the codes match.

```
 Provider                                          Consumer
 human opens a pairing window ("allow apps to connect")
                ◀── PairRequest {scopes, label, commitment} ──────────────
 checks window, limits; picks nonceP
                ─── PairResponse PENDING {pairingId, nonceP} ────────────▶
                ◀── PairRequest {pairingId, nonceC, did?, didProof?} ─────
 computes the commitment again and compares
 shows label, PeerId, scopes, SAS                   shows SAS
                ─── PairResponse PENDING {retryAfterMs} ─────────────────▶
 human compares the codes and approves   ···  consumer repeats the last request
                ─── PairResponse GRANTED {grantId, scopes} ──────────────▶
```

**Pairing window.** A provider MUST accept in-band requests only while its human has explicitly opened a pairing window in the provider's UI. The window SHOULD close after at most 2 minutes, and it closes with the first in-band pairing that its human approves (step 3). Outside the window the provider answers step 1 with `DENIED` and `PAIRING_DISABLED`. This keeps unsolicited pairing prompts from appearing on the provider. The window governs step 1 only: a pairing that was started in it goes on when the window's time is over, but not when the human approves another in-band pairing (step 3). Each time the human opens a window it is a new one, also while another is still open; it takes the place of that one. An app that keeps a window open longer, or opens it again, without its human doing so opens no new one. After an approval only the human opens a window again. A provider that serves several extensions MAY instead let its human open each window for one of them. Such a window lets in pairings for that extension only. It takes the place of an earlier window for the same extension and leaves the windows for others open. Checks 5 and 6 below then look at that extension's pairings only, also at whether the peer has one pending. A provider uses windows of one kind only.

**Step 1: commitment.** The consumer draws a 32-byte random `nonceC` and sends `PairRequest` with `extensionId`, the requested `scopes`, a `label`, the `commitment`, `signIn` if it can sign in, and **empty** `invitationId`, `proof`, `pairingId`, `nonce` and `did`.

```
commitment = SHA-256(nonceC ‖ did)     // at a provider that offers sign-in
commitment = SHA-256(nonceC)           // at a provider that does not, as in revision 2
```

`did` is the UTF-8 of the DID that the consumer sends in step 2, so at a provider that offers sign-in the consumer knows its DID before step 1. Every part of the transcript that the consumer chooses is then fixed before it learns `nonceP`. Which line applies follows from the provider alone: the provider goes by whether it offers sign-in, the consumer by `signIn` in the manifest, which it fetches on the connection of the pairing right before step 1, since one it kept from earlier may be out of date. `signIn` in the `PairRequest` does not decide it, since a consumer that can sign in sets that at every provider.

The provider MUST check, in this order:

1. If the provider offers sign-in, the request sets `signIn` → else `PAIRING_DISABLED` ([ucep.md §10.1](./ucep.md#101-revision-3-and-an-older-consumer)).
2. `extensionId` is the extension the stream was opened for → else `UNKNOWN_EXTENSION`.
3. The pairing window is open → else `PAIRING_DISABLED`.
4. Every requested scope is listed in the manifest's `scopes` → else `SCOPE_NOT_OFFERED`.
5. There is no other pending in-band pairing for `connection.remotePeer`, and fewer than 3 pending in-band pairings in total → else `RATE_LIMITED`.
6. Fewer than 10 in-band pairings were started in this window → else `RATE_LIMITED`. Every pairing that was answered with a `nonceP` counts, whatever became of it. The count begins again when the human opens a new window.
7. `commitment` is 32 bytes long → else `COMMITMENT_MISMATCH`.

A request that fails one of these checks starts no pairing and does not count. An app of the human's own may be among those that check 5 or 6 refuses. In two cases the provider therefore tells its human, each once per window; the answer to the consumer stays `RATE_LIMITED`:

- **The window is used up.** 10 pairings were started in it, and check 5 or 6 refuses a further one. The provider says that more pairings were started than the human's own apps are likely to need, that an app of theirs may be among those that were refused, and that a new window in its place lets in as many again. The human then decides whether to open one.
- **Three pairings are pending.** The window is not used up, and check 5 refuses a peer because 3 pairings are pending, none of them from its PeerId. The provider says that three requests are waiting already and that a further app was refused. The human can decline those of the three that are shown and that they do not know, and start their own app again, in the same window as long as it is open. Some of the three, or all, may not have come to step 2 yet: these are not on the screen and cannot be declined. The provider says so when there are any, and that they end by themselves within 2 minutes; the app can be started again after that, in a new window when this one has closed. The cause can be harmless: an app that takes a new PeerId each time it is loaded, and is loaded again during a pairing, leaves its earlier attempts pending.

One refusal brings one notice at most: in a window that is used up, only the first. A new window can bring each of them once more, the second also because of pairings that are left from the window before. Where a provider opens each window for one of several extensions, both notices say which extension they are about, so that its human declines the right requests and opens the right window. Which extension a request on the screen is for shows in its scopes ([§10](#10-scope-names)).

It then draws a random `pairingId` (at least 128 bits) and a 32-byte random `nonceP`, stores `{pairingId, extensionId, consumerPeerId = connection.remotePeer, commitment, nonceP, scopes, label}` for at most 2 minutes, and answers `PENDING` with `pairingId` and `nonce = nonceP`.

**Step 2: reveal.** The consumer sends `PairRequest` with `extensionId`, `pairingId`, the same `scopes`, `label` and `signIn` as in step 1, `nonce = nonceC`, optionally `did` and `didProof` ([§9](#9-binding-a-did-optional)) over the in-band transcript below, and optionally `replaceGrantId` and `replaceProof` ([§5.3](#53-pairing-again-replacing-a-grant)) over the same transcript.

The provider MUST check, in this order, and drop the pending pairing at the first failure from check 2 on. A request that fails check 1 changes nothing:

1. A pending pairing with this `pairingId` exists and belongs to `connection.remotePeer` and to `extensionId`, which is the extension the stream was opened for → else `PAIRING_UNKNOWN`.
2. `nonce` is 32 bytes long; the commitment, computed as in step 1 from the `nonce` and the `did` of this request, equals the stored one; `label` equals the stored one, and so do the `scopes` as a list, the same strings in the same order; and at a provider that offers sign-in, `signIn` is set as in step 1 → else `COMMITMENT_MISMATCH`. A missing `did` is the empty string here, so a consumer that committed without a DID meets the next check.
3. If the extension requires a DID, or the provider offers sign-in, `did` is set; and at a provider that offers sign-in `didProof` is neither `WEBAUTHN` without the UV flag, nor `RAW` where the extension's document allows no `RAW` statement ([§9](#9-binding-a-did-optional)) → else `DID_REQUIRED`.
4. If `did` is set, `didProof` verifies → else `DID_SIGNATURE_INVALID`.
5. If `replaceGrantId` is set, the three conditions of [§5.3](#53-pairing-again-replacing-a-grant) hold → else `REPLACE_REFUSED`. A provider that does not offer sign-in skips this check and ignores both fields.

The provider then shows its human the consumer's label, a short form of its PeerId, the DID if any, the requested scopes and the SAS, and answers `PENDING` with `retryAfterMs`. A provider that offers sign-in also says what [§2.1](#21-the-grant-secret) asks for, and for a replacement which grant the new one takes the place of. The consumer computes the same SAS and shows it, together with the provider's manifest name and a short form of its PeerId, with the instruction to compare it with the provider's screen.

**Step 3: approval.** The consumer repeats its step-2 request after each `retryAfterMs` until it receives `GRANTED` or `DENIED`, or, at a provider that does not offer sign-in, the pairing expires. After a pairing that failed it does not start another one by itself; its user does. What is granted is what the human was shown: a request that passes check 1 and differs from the step-2 request in any other field but `timestamp` is no repeat, and ends the pending pairing with `COMMITMENT_MISMATCH`. Once the human has approved or declined, it gets `PAIRING_UNKNOWN` and changes nothing. The human can approve for the 2 minutes the pending pairing lasts; an approval after that grants nothing. The provider's human approves only if both codes match. They MAY grant fewer scopes than requested; the response lists the scopes actually granted. A pairing that was approved or declined is no longer pending. When it was declined, the next retry gets `DENIED` with `PAIRING_DENIED`. When it was approved, a provider that offers sign-in makes the grant when the next retry comes, and answers it with `GRANTED` and the `grantSecret` ([§2.1](#21-the-grant-secret)); the table in [§5](#5-pairing-exchange) says what every retry gets there. A provider that does not offer sign-in stores the grant and answers the next retry with `GRANTED`, as in revision 2. There the retry that fetches the grant has to come within the 2 minutes of the pending pairing; a later one gets `PAIRING_UNKNOWN`.

**One approval ends the others.** A human opens a window for the app they have at hand, and approves that one. At every provider, when its human approves an in-band pairing, the provider MUST therefore close the window and end every other in-band pairing that is still pending, whether its step 2 has come or not, also one from an earlier window. This holds for all extensions it serves: a window that is open for another one closes too, and what is pending there ends. A request of a pairing that ended this way gets `PAIRING_UNKNOWN`, not `PAIRING_DENIED`, since nobody declined it. A step 1 that was not answered yet at the approval gets `PAIRING_DISABLED`, or the code of another check that it fails. A step 2 whose checks were still running then is not shown to the human, and gets `PAIRING_UNKNOWN` too, or the code of a check that it fails. The provider takes the pairings that ended off its screen. When it had shown any of them, it SHOULD tell its human that they ended, and that another app of theirs, if one was among them, has to start its pairing again, in a new window.

- **What goes on.** Pairings with an invitation, an in-band pairing that was approved before and is still being fetched, and a refusal that is still repeated stay as they are. The approval of a pairing with an invitation ends no in-band pairing and closes no window.
- **What counts as an approval.** An approval counts once the provider has checked it, and only when the pairing is still pending then: of two at the same time the first one counts, and the other pairing has ended. One that is refused with `REPLACE_REFUSED` when the human approves ([§5.3](#53-pairing-again-replacing-a-grant)), or that comes after the pairing's time or its end, leaves the window and the other pairings as they were.
- **Nothing comes back.** When the approval is withdrawn or lapses, or is refused at the fetch ([§2.1](#21-the-grant-secret)), the window stays closed and the pairings that ended with it stay ended.

A provider SHOULD make approval depend on the code: RECOMMENDED is to let the human **type** the six digits the consumer shows, rather than click "matches". A provider MUST NOT offer approval without showing the SAS or asking for it.

**In-band transcript.** The UTF-8 encoding of these nine lines, joined with `\n`, without a trailing newline:

| Line | Content |
|------|---------|
| 1 | The literal string `ucep-pair-inband-v1` |
| 2 | `extensionId` |
| 3 | `pairingId` |
| 4 | Provider PeerId, base58btc string |
| 5 | Consumer PeerId, base58btc string |
| 6 | The requested scopes, sorted ascending by their UTF-8 bytes, joined with `,` |
| 7 | The consumer's DID, or the empty string |
| 8 | `nonceC`, lowercase hex |
| 9 | `nonceP`, lowercase hex |

`transcriptHash = SHA-256(transcript)`, and the SAS is derived from it exactly as in [§4](#4-transcript-and-proof).

**Why commit and reveal.** If the code depended only on the two PeerIds, an attacker could generate PeerIds until one produced the same code as a legitimate consumer's. Roughly a million attempts suffice for six digits, and they are cheap. Here the consumer commits to `nonceC` before it learns `nonceP`, and the provider chooses `nonceP` before it learns `nonceC`. At a provider that offers sign-in the commitment covers the DID as well, so that every part of the transcript the consumer chooses is fixed by then. There neither side, nor anyone racing them, can change the code once it could know it: the code of an attacker matches the legitimate one with probability 10⁻⁶ per pairing that is started, and a window allows at most 10.

### 5.3 Pairing again: replacing a grant

At a provider that offers sign-in, a consumer pairs again to get more scopes, or a later expiry. Such a pairing replaces **the grant that the consumer names and proves**, never "the grant of that DID": several apps under one DID stay paired side by side, each with a grant and a secret of its own.

- **Naming the grant.** A `PairRequest` MAY carry `replaceGrantId`, the `grantId` of the grant it replaces, and `replaceProof` ([§4](#4-transcript-and-proof)), made with that grant's secret. Both are sent where `didProof` is sent: with an invitation in the `PairRequest`, in-band in step 2.
- **Three conditions.** The provider replaces only when
  1. it holds a grant with that id for this extension which was not revoked or replaced,
  2. `replaceProof` verifies under that grant's secret, compared in constant time, and
  3. the new pairing binds that grant's DID.

  A grant that has expired can be named. One that was replaced cannot: of two pairings that name one grant, the first that is granted replaces it, and the other is refused, at its approval or when its consumer comes to fetch it.
- **Checked three times.** The provider checks the three conditions at the step [§5.1](#51-with-an-invitation) and [§5.2](#52-in-band-without-an-invitation) give, again when its human approves, and once more when it makes the grant ([§2.1](#21-the-grant-secret)), since the old grant may have been revoked or replaced in between. When one fails it answers `DENIED` with `REPLACE_REFUSED`, one code for all three. For a `grantId` it does not hold it computes an HMAC all the same, under a key of its own, so that the answer takes the same time. A refusal at the first check leaves an invitation as it was, counted as one failed request; a refusal at the approval or after it uses it up. Such a refusal is repeated for 2 minutes ([§5.1](#51-with-an-invitation)).
- **Never without the human.** A pairing that names a grant is never granted at once: the provider uses confirmation ([§5.1](#51-with-an-invitation)), and its dialog says which grant the new one takes the place of.
- **The provider proves it back.** The `GRANTED` of a replacement carries `replacedProof` ([§4](#4-transcript-and-proof)). A consumer that named a grant and gets `GRANTED` without a `replacedProof` that verifies keeps the old record beside the new one, and tells its user that this is another pairing, not the old one renewed. Without this, any peer that answers `GRANTED` at the provider's address, or a provider that does not know the fields, would make the consumer give up its true grant.
- **The old grant is gone** from the moment the provider makes the new one, not from the approval ([§2.1](#21-the-grant-secret)). With a `replacedProof` that verifies: at the provider the old secret opens nothing, the old grant's sessions and pending sign-ins end, and the list of grants shows one entry. The consumer drops the old record on all its devices ([§11.1](#111-several-devices)) and accepts no `proofP` under the old secret after that. The new grant takes over the addresses of the old one, also those that were dropped ([§6.5](#65-knowing-the-provider)): otherwise a command could go unproved to a PeerId that was one of them. Whoever answers there has to prove the new grant, also on a connection that is still open: what a connection proved under the old secret no longer counts.
- **Where a grant may be named.** `replacedProof` shows that the peer which granted holds the old secret, and nothing more: whoever holds that secret can make it. If such a peer is the one the pairing reaches, the consumer drops its true record and keeps a grant of that peer's making, while the true provider still holds the old grant. A consumer cannot tell such a peer from its provider by the grant, so it goes by how it reached the peer. In-band, it names a grant only at the PeerId at which that grant was paired, and it keeps that PeerId with the grant. At any other address of the grant ([§6.5](#65-knowing-the-provider)), a pairing that names it runs through an invitation, made on the provider's own screen, at the PeerId that invitation names. An in-band pairing at such an address names no grant, and its grant stands beside the old one.
- **When a secret may have been copied**, the consumer pairs again through a new invitation and names the grant. The old secret ends when the new grant is made, not at the approval: if the pairing does not come to that, only revoking the old grant at the provider ends it. The new grant then takes over the old one's addresses as dropped ones ([§6.5](#65-knowing-the-provider)), all but the PeerId at which the new pairing ran, since one of them may be the copier's. The provider's other devices are among them; the consumer reaches those again when its user names them by a provider link. Where the provider's libp2p key may have been copied as well, the provider renews it first ([ucep.md §5.2](./ucep.md#52-peerids-and-keys)).
- **What passes to the new grant.** What the provider keeps per grant passes to the new one: its request ids ([ucep.md §7](./ucep.md#7-commands)), and what the extension keeps per grant, as far as the extension's document does not say otherwise. So a document that speaks of "the same grant" means the grant and those that replaced it. A command that still runs when its grant is replaced finishes. If it is idempotent ([ucep.md §7](./ucep.md#7-commands)), it counts for both grants: a repeat of its `requestId` under the new one, where that grant has the command's scope, gets its result, and the command runs once.
- **Without a named grant, a new grant stands beside the others.** Nothing is replaced, and the list of grants shows one entry more.
- **After a refusal.** A consumer whose pairing was refused with `REPLACE_REFUSED` MAY offer its user to pair once more without naming a grant, and says that the old pairing was not taken over. It does not pair once more by itself, in either mode.

The cost:

- A consumer that lost all its data cannot name its old grant. It shows up as a second entry until the user removes the first, and what the provider remembered for the first does not carry over.
- A replacement is not atomic. An approval that nobody fetched changes nothing ([§2.1](#21-the-grant-secret)). But when the new grant was made and the consumer received neither the first `GRANTED` nor a repeat, it has lost the old grant and not got the new one. A relay that sees only the sizes and times of streams can bring that about. A consumer that received no `GRANTED` keeps its old record and sends a first sign-in request with it ([§6.3](#63-signing-in)). A `proofP` that verifies shows that the old grant still stands, also one that has expired, and the consumer can name it again. When this peer does not prove the grant, the consumer tells its user, who may pair once more without naming one; the grant it never received stays in the provider's list until the provider's user removes it.
- A grant without a secret cannot be named. The first pairing at a provider that has begun to offer sign-in therefore takes nothing over from the grant the consumer had there before ([§6.1](#61-offering-sign-in)).

## 6. Authorizing commands

For every `CommandRequest` the provider:

1. Looks up the manifest entry of `command`. If its `scope` is empty, the command is public: execute it.
2. Otherwise finds the grant:
   - a provider that offers sign-in for the extension ([§6.1](#61-offering-sign-in)): the grant of the session that the connection of this stream holds for `extensionId` ([§6.4](#64-sessions));
   - any other provider: the grant for `(extensionId, connection.remotePeer)`.

   Then:
   - No session, or no grant → `PAIRING_REQUIRED`.
   - Grant expired → `GRANT_EXPIRED`.
   - Scope not in the grant → `SCOPE_MISSING`.
3. Executes the command and updates `lastUsedAt`.

The provider MUST NOT take the consumer's identity, or its grant, from any field of a `CommandRequest`. A command names no grant: the connection it arrives on does.

At a provider that does not offer sign-in a grant belongs to one PeerId; a consumer whose PeerId changes (new device, lost key, a new key on every start) MUST pair again there. A consumer that wants to keep such a grant across restarts therefore MUST persist its libp2p private key.

**That kind of grant is kept for the change-over only, and it is ending.** It is the one place where a grant still depends on a PeerId staying the same, which no design may ([ucep.md §5.2](./ucep.md#52-peerids-and-keys)). It is here so that the apps that exist can change one after the other ([§6.1](#61-offering-sign-in)). **Revision 4 removes it.** A grant without a DID exists only at such a provider: where sign-in is offered, every grant binds a DID, no grant is opened by its secret alone, and there is no sign-in without a statement ([§2.1](#21-the-grant-secret)).

### 6.1 Offering sign-in

A provider chooses, per extension, whether the grants of that extension are opened by signing in. It says so with `signIn = true` in the extension's manifest ([ucep.md §6](./ucep.md#6-manifest)); this document calls that **offering sign-in**. A provider that serves several versions of one extension sets `signIn` the same in the manifest of each: grants are kept per extension, not per version. Then there is **one kind of grant**:

- **Sessions only.** The provider serves that extension's commands with a scope on sessions only ([§6.4](#64-sessions)). It keeps no grant that belongs to a PeerId, and the sentences of [§6](#6-authorizing-commands) on one PeerId per grant and on keeping the libp2p key do not hold for it.
- **No grant of the old kind lives on beside it.** A grant made before the provider offered sign-in has no secret ([§2.1](#21-the-grant-secret)). The provider revokes it when it begins to offer sign-in, so that it does not come back if the provider stops. It also ends the pairings that are pending, or approved and not yet granted, when it begins or stops, and invalidates its open invitations: they were made under the other rule. A provider that offers sign-in does not go back: if it stops all the same, its grants with a secret open nothing until it offers sign-in again.
- **A consumer that cannot sign in cannot use such a provider.** So that it learns this at once, a `PairRequest` says that the consumer can sign in ([§5](#5-pairing-exchange)), and the provider answers a request without that word with `DENIED` and `PAIRING_DISABLED`, at the start of a pairing in either mode. Otherwise an older consumer would pair and then meet `PAIRING_REQUIRED` for good. [ucep.md §10.1](./ucep.md#101-revision-3-and-an-older-consumer) says step by step what such a consumer meets.
- **Public commands and the manifest** are answered for every peer, as before.

There is no released state to keep compatible: this specification is a working draft, and every app known to use it is updated before a provider offers sign-in.

**The order of the change** (informative). Consumers learn to sign in first, and keep working at providers that do not offer it. Then a provider begins to offer sign-in. Then each consumer pairs with it once more.

**What that pairing loses.** It cannot name the old grant, which has no secret ([§5.3](#53-pairing-again-replacing-a-grant)). What the provider kept for the old grant does not carry over: its request ids, and what the extension kept for it. A consumer finishes what it has open under the old grant before its provider begins to offer sign-in; an extension's document says what that is.

### 6.2 The statement

The DID's key signs once per PeerId, for at most 24 hours. The **statement** is the UTF-8 encoding of these five lines, joined with a single `\n` (0x0A), without a trailing newline:

| Line | Content |
|------|---------|
| 1 | The literal string `ucep-session-v1` |
| 2 | The DID |
| 3 | The consumer's PeerId, base58btc string |
| 4 | The time of issue, in Unix seconds |
| 5 | The end, in Unix seconds |

Times are decimal digits, at most 15, without a sign and without leading zeros. The **statement proof** is a `DidProof` of [§9](#9-binding-a-did-optional) in which `SHA-256(statement)` takes the place of `transcriptHash`. A statement and the fields of its proof (`signature`, `authenticatorData`, `clientDataJSON`) are together at most 4 KiB (4096 bytes).

- **`WEBAUTHN` is the rule.** The proof is an assertion with these 32 bytes as its challenge, checked as [§9](#9-binding-a-did-optional) checks one. In addition the **UV flag** (user verified, `0x04`) MUST be set in `authenticatorData` beside the UP flag: the authenticator verified its user, with a PIN or with biometrics. The UP flag alone is not enough. The DID proof of a pairing with a provider that offers sign-in needs both flags as well ([§9](#9-binding-a-did-optional)). A consumer asks for the assertion with `userVerification: "required"`.
- **`RAW` only where the extension allows it.** A signature over these 32 bytes counts as a statement proof only where the extension's document says explicitly that a statement may be `RAW`. A document that says nothing does not allow it. This is for a consumer whose key lies in the app: a test consumer, or one with no person behind it ([§9](#9-binding-a-did-optional)).
- **Why.** A statement, together with the grant's secret, opens the grant for up to a day. Where a grant opens personal data, a person who was verified should have been at the device when the statement was made.
- **What the flag is worth.** The authenticator sets the flags and signs them. Nobody without the key can add one, and whoever reaches an authenticator without its PIN or its user's finger gets no statement from it. A provider cannot tell a passkey from a key that an app holds, though: whoever holds the DID's private key can make an assertion with any flags. The rule binds a consumer and what its user's authenticator does. It is not proof to the provider that a person was there ([SECURITY.md](./SECURITY.md#signing-in)).

A provider MUST refuse a statement

- which is not exactly the five lines above,
- which, with the fields of its proof, is larger than 4 KiB,
- whose proof is of a format that does not count for this extension: `RAW` where its document does not allow that, or a format the provider does not know,
- whose proof does not verify under the DID of its second line, or is `WEBAUTHN` without the UV flag; a DID whose key the provider cannot read from the DID counts as one whose proof does not verify,
- whose PeerId is not `connection.remotePeer`,
- whose end is not after its issue, or more than 24 hours (86 400 seconds) after it,
- whose issue is more than 2 minutes (120 seconds) ahead of the provider's clock,
- or whose end has passed: `now > end`.

Each of these refusals is `STATEMENT_REFUSED`, that of the size too, and it comes at the fourth check of step 4 in [§6.3](#63-signing-in). A request whose `did` is not the statement's second line gets the same answer there.

What a statement says: the person's key signed for this PeerId, at some time before the statement's end. A statement can be signed ahead for a later day, and the provider cannot tell when it was made.

- **One statement, many sign-ins.** A consumer uses one statement for every connection and every provider while it keeps that PeerId. With a passkey that is one assertion per PeerId and day.
- **Its own clock.** A consumer never issues a statement by any clock but its own, also not when a provider tells it another time ([§6.3](#63-signing-in)). It MUST NOT sign a statement whose time of issue is later than its own clock: a statement for a later day would lie ready for whoever copies it.
- **A statement alone opens nothing.** A signature that somebody else got from the DID's key, such as another page under the passkey's relying party ID or a server that chose the challenge, is useless without the grant secret. So is a statement without the libp2p key of the PeerId it names.
- **A statement is evidence.** It is signed and can be checked by anyone. A provider keeps a statement no longer than the session it opened, and neither side logs one ([§11](#11-storage)).

### 6.3 Signing in

A sign-in is two requests on new streams of **one connection**, shaped like an in-band pairing ([§5.2](#52-in-band-without-an-invitation)): the consumer sends `Request { signIn: SignInRequest }`, the provider answers `Response { signIn: SignInResponse }`. Each side takes the other's PeerId from the connection, never from a message. Hex is lower case. `nonceC` and `nonceP` are 32 random bytes each. A `signInId` is random, at least 128 bits, at most 64 characters from `[A-Za-z0-9_-]`. Both requests carry `extensionId`. A provider answers a request whose fields are not of these forms, such as a nonce or a proof that is not 32 bytes or an id outside its alphabet, with `SIGN_IN_FAILED`. A consumer that gets a `PENDING` whose fields are not of these forms stops, as for a `proofP` that does not verify.

```
 Provider                                          Consumer
                ◀── SignInRequest {grantId, nonce = nonceC, proof = proofA} ──
 holds the grant, proofA verifies; picks signInId, nonceP
                ─── SignInResponse PENDING {signInId, nonce = nonceP, proof = proofP} ─▶
                                                    proofP verifies, else stop
                ◀── SignInRequest {signInId, did, statement, statementProof, proof = proofC} ──
 proofC, then the statement, then the DID
                ─── SignInResponse GRANTED {scopes} ──────────────────────────▶
 the connection holds a session
```

Two texts are proved. Each is the UTF-8 encoding of its lines, joined with `\n`, without a trailing newline, as in [§4](#4-transcript-and-proof).

`ask`, six lines:

| Line | Content |
|------|---------|
| 1 | The literal string `ucep-sign-in-v1` |
| 2 | `extensionId` |
| 3 | `grantId` |
| 4 | Provider PeerId, base58btc string |
| 5 | Consumer PeerId, base58btc string |
| 6 | `nonceC`, lowercase hex |

`transcript`, eight lines:

| Line | Content |
|------|---------|
| 1 | The literal string `ucep-sign-in-v1` |
| 2 | `extensionId` |
| 3 | `grantId` |
| 4 | `signInId` |
| 5 | Provider PeerId, base58btc string |
| 6 | Consumer PeerId, base58btc string |
| 7 | `nonceC`, lowercase hex |
| 8 | `nonceP`, lowercase hex |

Three proofs, each 32 bytes, each compared in constant time:

```
proofA = HMAC-SHA256(key = grantSecret, message = "ask\n"      ‖ ask)
proofP = HMAC-SHA256(key = grantSecret, message = "provider\n" ‖ transcript)
proofC = HMAC-SHA256(key = grantSecret, message = "consumer\n" ‖ transcript ‖ "\n" ‖ hex(SHA-256(statement)))
```

The words in quotes are their UTF-8 bytes with one `\n` (0x0A); `hex(…)` is 64 lowercase hex characters.

**Step 1: the consumer asks.** It sends `extensionId`, `grantId`, `nonce = nonceC` and `proof = proofA`, with `signInId` empty.

**Step 2: the provider proves the grant.** A provider that holds a grant with this id for this extension which was not revoked or replaced, and for which `proofA` verifies, draws `signInId` and `nonceP`, keeps a pending sign-in, and answers `PENDING` with `signInId`, `nonce = nonceP` and `proof = proofP`. Otherwise it gives the one failure answer, `DENIED` with `SIGN_IN_FAILED`, and keeps nothing pending. For a `grantId` it does not hold it computes an HMAC all the same, under a key of its own, so that the answer takes the same time. A grant that has expired is answered like any other here; the consumer learns of the expiry in step 4.

**Step 3: the consumer checks and proves.** It checks `proofP`. A peer that cannot make it is not the provider this grant came from, and the consumer sends it nothing more: no DID, no statement, no command of that extension. Otherwise it sends `extensionId`, `signInId`, `did`, `statement`, `statementProof` ([§6.2](#62-the-statement)) and `proof = proofC`.

**Step 4: the provider opens the session.** It MUST check, in this order, and drops the pending sign-in whatever the outcome:

1. A pending sign-in with this `signInId` exists and belongs to this connection and this `extensionId`, and its grant was not revoked or replaced since → else `SIGN_IN_FAILED`.
2. `proofC` verifies → else `SIGN_IN_FAILED`.
3. The grant has not expired → else `GRANT_EXPIRED`.
4. The statement and its proof pass [§6.2](#62-the-statement), and `did` equals the statement's second line → else `STATEMENT_REFUSED`, with `providerTime`, the provider's clock in Unix seconds.
5. This DID is the grant's, compared as strings in the spelling of [§9](#9-binding-a-did-optional) → else `DID_MISMATCH`.
6. The limit per grant below is not reached → else `RATE_LIMITED`, with `retryAfterMs`.

It then answers `GRANTED` with the grant's scopes. From then on this connection holds a session ([§6.4](#64-sessions)). The answer names no end: a session ends with its connection or its statement.

- **No person is needed for the proofs.** They give what the statement cannot: freshness, and that this sign-in is for this provider and this grant.
- **Failures.** Until `proofC` has verified, every failure gets the one answer, `SIGN_IN_FAILED`. After `proofC` the provider says why it refuses: `GRANT_EXPIRED`, `STATEMENT_REFUSED` or `DID_MISMATCH`. It does not say `DID_MISMATCH` before the statement's proof has verified. A provider that does not offer sign-in for the extension answers every `SignInRequest` with `SIGN_IN_FAILED`.
- **A limit per connection.** Every refused sign-in request counts for its connection, before `proofC` and after it, also one refused by the limit per grant. The provider looks at this limit before anything else in a request; a request it refuses for it is not counted again, and leaves a pending sign-in as it is. A provider SHOULD allow only a few within a minute (RECOMMENDED: 5). It then answers every sign-in request on that connection with `RATE_LIMITED` and `retryAfterMs`, until fewer than that lie within the last minute. The limit always ends, so a connection that lives for days is not locked out. This answer comes whatever `grantId` was sent, and tells nothing about a grant.
- **A limit per grant.** A provider MAY limit how often one grant is signed in to (RECOMMENDED: 30 sign-ins within a minute). Only a sign-in that is answered with `GRANTED` counts, and the limit is the last check of step 4. So a holder of the secret alone cannot spend it, and `RATE_LIMITED` for a grant is never an answer to somebody who did not open it. It carries `retryAfterMs` and only slows sign-ins down; it never locks the grant.
- **The clock.** A consumer whose statement was refused compares `providerTime` with its own clock and shows its user the provider's time when the two differ. It does not sign a statement for the provider's time ([§6.2](#62-the-statement)).
- **`GRANT_EXPIRED` and the consumer's own record.** Whoever holds a grant's secret can give this answer. For a grant with a secret a consumer acts on `GRANT_EXPIRED`, from a sign-in or from a command, only when `expiresAt` of its own record has passed. Otherwise it tells its user what the provider said, and starts no pairing by itself.
- **A pending sign-in** belongs to the connection that started it, and a second request on any other connection gets `SIGN_IN_FAILED`. It is used once and lasts at most 2 minutes. A provider keeps one per connection and extension, where a new first request takes the place of the one before, and at least as many per grant as it allows sessions ([§6.4](#64-sessions)). When a grant has no place left, its oldest pending sign-in goes.
- **A sign-in that broke off.** A consumer whose `proofP` verified and whose second request fails with `SIGN_IN_FAILED` or `RATE_LIMITED`, or gets no answer in the time a provider has for one ([ucep.md §5](./ucep.md#5-streams-and-framing)), or whose connection closed in between, starts again with the first request, on the connection it now has, a few times (RECOMMENDED: 3) and with a pause that grows, never shorter than a `retryAfterMs` it was given, up to 60 seconds. Both limits above count within one minute, so an honest provider names no more, and a consumer takes a larger value for 60 seconds: a peer that proved nothing must not decide how long it waits. The provider had proved the grant; that is no refusal.
- **A refused consumer.** `SIGN_IN_FAILED` in answer to a first request, or a `proofP` that does not verify, counts as a peer that did not prove the grant. Any other first answer without a `proofP` that verifies proves nothing either, and neither does a stream that is reset or closed without an answer, or that brings none in the time the consumer waits for it (RECOMMENDED: 10 seconds from the request, whether or not the grant has other addresses). The consumer acts on no code in such an answer, also not on `GRANT_EXPIRED`; it tries again as for a sign-in that broke off, and then takes the peer for one that did not prove the grant. When the time for an answer is over, it resets the stream and takes no later answer to that request. Its pauses at such an address add up to at most 60 seconds, since the limit per connection ends within a minute; a pause that would go beyond them is not begun, and the tries at this address are over. The time it waits for an answer is no pause. Where the grant has other addresses that were not dropped, the consumer tries those before it pauses at this one: a peer that proved nothing must not hold up what another address can serve. A consumer that keeps its records in a shared store ([§11.1](#111-several-devices)) reads the store again first; a record that was replaced or removed there is the answer. Otherwise it does not start a pairing by itself. It looks for a newer address of its provider ([§6.5](#65-knowing-the-provider)), and then tells its user that the app at this address did not prove the grant. The grant may have been revoked, or another peer may answer there: the consumer cannot tell which ([§8](#8-revocation-and-expiry)).
- **Every connection is proved.** A consumer that holds a grant with a secret for an address, also one it dropped ([§6.5](#65-knowing-the-provider)), checks `proofP`, under one of the grants it holds for that address, on every connection to it before it sends any command of the extension on it: also one that the manifest it got there calls public, and whatever that manifest says about `ucepVersion`, `signIn` or scopes. For a command without a scope `proofP` is enough, so the first request and its answer do, without a statement; for a command with a scope the consumer signs in ([§6.4](#64-sessions)). A manifest is public and unsigned, and a peer that holds a provider's libp2p key can serve one of an older revision, or one in which every command is public. The consumer takes a manifest as its provider's word only when it was fetched on a connection on which `proofP` verified. A manifest without `signIn` at such an address is no reason to send a command there, and no reason to pair there by itself.
- **On a limited connection** a sign-in works like every other request ([ucep.md §5.1](./ucep.md#51-browser-mobile-and-relayed-connections)): both requests and both answers are far below 64 KiB.

### 6.4 Sessions

- **A session is one connection that signed in.** A provider that offers sign-in answers a command with a scope only on a stream of such a connection: [§6](#6-authorizing-commands) finds the grant by the connection's session, not by `connection.remotePeer`.
- **A pairing gives no session.** After `GRANTED` the consumer signs in like on any other connection.
- **It ends** when the connection closes, when its statement ends, and when the grant expires, is revoked or is replaced. A command on a connection whose session has ended gets `PAIRING_REQUIRED`, or `GRANT_EXPIRED` when the grant expired.
- **The grant is not touched by this.** It lasts until its user revokes it or it expires ([§8](#8-revocation-and-expiry)). Only the proof is repeated, by the apps and without a person.
- **One session per connection and extension.** A new sign-in on a connection for that extension takes the place of the one before when it is answered with `GRANTED`, also when it is for another grant, and counts once toward the grant's limit. A sign-in that fails leaves the session as it was. So a connection that outlives its statement carries on with a new sign-in.
- **A limit per grant.** A provider limits the live sessions of one grant. RECOMMENDED: 8, so that a few devices work side by side, each with a relayed and a direct connection. When no place is left, the session that was unused for the longest time goes. The consumer it belonged to signs in again when it next needs it, without its user.
- **Never kept.** Sessions and pending sign-ins live in memory, per device, and end with the provider's process ([§11](#11-storage)).

**The consumer signs in on every connection it uses.** A consumer does not stay on one connection: it reuses one, dials a new one, or takes a direct connection in place of a relayed one ([ucep.md §5.1](./ucep.md#51-browser-mobile-and-relayed-connections)), and two requests in a row can run on different connections. Therefore:

1. A consumer keeps, per open connection and grant, whether that connection signed in.
2. Before it sends a command with a scope, it picks the connection, signs in on it if it has not, and opens the command's stream **on that connection** (js-libp2p: `connection.newStream`, not `dialProtocol` on the peer, which may pick another connection).
3. When a second connection to the same peer comes up, for example a direct one beside a relayed one, that connection signs in for itself before it is used. A session does not pass from one connection to another.
4. A consumer that gets `PAIRING_REQUIRED` on a connection, for a grant whose secret it holds, signs in on that connection before it asks its user to pair, and then sends the command again. That answer ran nothing ([ucep.md §7](./ucep.md#7-commands)), so the same `requestId` is used again.
5. It signs in only on connections it uses, and with the statement it has while that lasts.

**Unpairing.** An `UnpairRequest` ([§8](#8-revocation-and-expiry)) is answered only on a connection that holds a session of the grant it names. On any other it gets the answer of an unknown `grantId`.

**The cost:** two short requests on every new connection, with no person and the same statement. Relayed connections are short and carry little ([ucep.md §5.1](./ucep.md#51-browser-mobile-and-relayed-connections)), so that is often, and each sign-in spends some of what a relayed connection may carry. Nothing of this is measured.

**Two assertions around a first pairing.** The DID proof of a pairing is not a statement, and a statement is not the proof of a pairing ([§9](#9-binding-a-did-optional)). A consumer whose DID is a passkey is therefore asked twice around a first pairing: once for the binding, and once for its first statement. A consumer that cannot make a statement which the extension takes cannot use such a provider. It learns that at the pairing, whose DID proof has to be of the same kind ([§9](#9-binding-a-did-optional)), and not after it. It MAY make its first statement before the `PairRequest`, since a statement names no provider: its user is then asked twice in a row, and not again at the first command.

### 6.5 Knowing the provider

The provider needs no DID and no lasting key. The consumer knows its provider by `proofP`, at whatever PeerId and on every connection. So a provider may renew its libp2p key ([ucep.md §5.2](./ucep.md#52-peerids-and-keys)), and nothing else has to vouch for it.

- **First contact** is as before: the invitation or the provider link names a PeerId, and the connection proves it ([§5.1](#51-with-an-invitation), [ucep.md §4.2](./ucep.md#42-adding-a-provider-by-peerid)).
- **A changed address travels the way the link went.** For a user's own apps, the user hands the consumer a new provider link. The consumer signs in at the new address with the grant it holds, and when `proofP` verifies it keeps the new address with the grant, beside those it had. No new pairing is needed. An extension's document MAY give consumers another way to learn a new address.
- **An address is a hint.** A consumer tries a grant at a new address only when its user, or a source that the extension's document names, said that its provider is there. It does not offer its grants to peers it merely met: a first request tells the peer which `grantId` the consumer holds. At a new address it tries only the grant its user chose, or the one whose provider is said to be there, not every grant it holds for that extension.
- **A new address is added, not swapped.** Whoever holds a grant's secret can make `proofP`, and one link from such a peer would otherwise move the grant's record to it for good. A consumer keeps the addresses at which the grant was proved before, and tries all of them, not only the one that proved it last. It drops one only when its user removes it, when a secret may have been copied ([§5.3](#53-pairing-again-replacing-a-grant)), or when it tried that address for some time (RECOMMENDED: 30 days) and the grant was not proved there. It never drops the only one by age. It SHOULD tell its user when a grant is proved at a PeerId for the first time.
- **A dropped address is not forgotten.** The consumer keeps the PeerId of an address it dropped for as long as it keeps the grant. What is meant for the provider goes to the addresses that are left, never to that PeerId, and the rule that every connection is proved ([§6.3](#63-signing-in)) holds there as before. Where this specification says what holds at an address of a grant, a dropped address counts as one. When its user names that PeerId again, by a provider link, the consumer tries the grant there as at a new address.
- **One secret proves both directions.** Whoever holds a grant's secret can make `proofP`, so the consumer's copy of the secret lets its holder pose as the provider to that consumer ([SECURITY.md](./SECURITY.md#signing-in)). A key of the provider's own per grant may be added later: `GRANTED` would carry a public key, and `proofP` would become a signature.

## 7. Errors

In addition to the command errors in [ucep.md §8](./ucep.md#8-errors):

| Code | When |
|------|------|
| `INVITATION_UNKNOWN` | No such invitation for this extension |
| `INVITATION_EXPIRED` | `now > expiresAt` |
| `INVITATION_USED` | Already granted, approved, declined or invalidated, or another pairing waits with it for the human |
| `PAIRING_PROOF_INVALID` | HMAC does not match (wrong secret, wrong PeerIds, altered scopes or DID) |
| `SCOPE_NOT_OFFERED` | A requested scope was not in the invitation (in-band: not in the manifest) |
| `DID_SIGNATURE_INVALID` | `didProof` does not verify |
| `DID_REQUIRED` | The extension requires a bound DID ([§9](#9-binding-a-did-optional)), or the provider offers sign-in ([§2.1](#21-the-grant-secret)), and the request has none. Also: the provider offers sign-in and the request's `didProof` is `WEBAUTHN` without the UV flag, or `RAW` where the extension's document allows no `RAW` statement ([§9](#9-binding-a-did-optional)) |
| `PAIRING_DENIED` | The provider's human declined, or withdrew the approval before the grant was fetched ([§2.1](#21-the-grant-secret)) |
| `PAIRING_DISABLED` | In-band step 1 outside an open pairing window, or the mode is not offered. Also: the provider offers sign-in and the `PairRequest` does not set `signIn` ([§6.1](#61-offering-sign-in)), other than in step 2 of an in-band pairing |
| `PAIRING_UNKNOWN` | In-band: no pending pairing with this `pairingId` for this peer (expired, dropped, ended by the approval of another one, its approval lapsed, or its answer no longer repeated) |
| `COMMITMENT_MISMATCH` | In-band: the revealed nonce, scopes or label do not match step 1, at a provider that offers sign-in also the DID, or `signIn` is not set as it was there. Also: a later request that is no repeat of the step-2 request, and in step 1 a `commitment` that is not 32 bytes long |

Since revision 3:

| Code | When |
|------|------|
| `SIGN_IN_FAILED` | Sign-in: the one answer to every failure before `proofC` has verified: a `grantId` the provider does not hold, a grant that was revoked or replaced, a wrong `proofA` or `proofC`, a `signInId` that is unknown, used, expired or of another connection ([§6.3](#63-signing-in)) |
| `STATEMENT_REFUSED` | Sign-in, after `proofC`: the statement or its proof was refused ([§6.2](#62-the-statement)), or `did` is not the statement's DID. The answer carries `providerTime` |
| `DID_MISMATCH` | Sign-in, after the statement's proof: the statement's DID is not the grant's |
| `REPLACE_REFUSED` | Pairing: the grant named in `replaceGrantId` is not replaced; one code for the three conditions of [§5.3](#53-pairing-again-replacing-a-grant) |

A sign-in is also answered with `GRANT_EXPIRED` (after `proofC`) and with `RATE_LIMITED`, for its connection or, as the last check, for its grant ([§6.3](#63-signing-in)).

- **To an older consumer, no new code.** A decoder of revision 2 may fail on an error code it does not know and lose the whole answer ([ucep.md §10](./ucep.md#10-versioning-and-compatibility)). A provider therefore sends the four codes of revision 3 only where a revision-2 consumer cannot receive them: in a `SignInResponse`, and in a `PairResponse` to a `PairRequest` that sets `signIn`. The refusal that an older consumer meets is `PAIRING_DISABLED`, a code of revision 2.
- **The text beside it.** With that `PAIRING_DISABLED` a provider SHOULD set `error` to a sentence its consumer can show, for example "This app needs an update before it can pair here."

Providers SHOULD NOT reveal more than the code; in particular the `error` text MUST NOT contain the expected proof, and the answer to a failed sign-in MUST NOT tell which of the reasons of `SIGN_IN_FAILED` applied.

## 8. Revocation and expiry

- **By the provider.** The provider's UI MUST list grants (label, DID, scopes, created, last used) and let the human revoke any of them. Revocation takes effect for the next command. At a provider that offers sign-in, revoking a grant ends all its sessions and pending sign-ins at once, and its secret opens nothing from then on. The list SHOULD show the last sign-in beside the last use, and how many connections are signed in now. It shows connections, not devices: the provider cannot tell which device a session comes from ([§11.1](#111-several-devices)). At a provider that offers sign-in, a pairing that was approved and not fetched yet is no grant; the provider shows it as waiting, and its human can withdraw it ([§2.1](#21-the-grant-secret)).
- **By the consumer.** The consumer MAY send `Request { unpair: UnpairRequest { grantId } }`. A consumer SHOULD unpair when its user removes the integration.
  - A provider that offers sign-in answers it only on a connection that holds a session of the grant it names ([§6.4](#64-sessions)): it deletes the grant, ends its sessions and answers `success = true`. A consumer therefore signs in before it unpairs.
  - At such a provider a grant that has expired cannot be unpaired: it opens no session ([§6.3](#63-signing-in)), and there is no exception for it. It opens nothing any more, and its entry goes when the provider's human revokes it, when a new pairing replaces it ([§5.3](#53-pairing-again-replacing-a-grant)), or when the provider removes it (see *Expiry*). A consumer that learns of the expiry when it signs in to unpair offers its user to remove its own record alone, and says that the other app may still list the pairing ([ucep.md §13.2](./ucep.md#132-installed-extensions)).
  - Any other provider deletes the grant if it belongs to `connection.remotePeer` and answers `success = true`.
  - In every other case the provider answers `success = false` with `INVALID_ARGUMENTS`: the same answer for a `grantId` it does not hold and for a grant that this connection may not unpair. So a `grantId` alone removes nothing and tells nothing. On a connection that the consumer took for signed in, this answer can mean that its session has ended: it signs in again and sends the request once more.
- **Expiry.** A grant MAY carry `expiresAt`. The consumer SHOULD prompt for re-pairing before it expires. A grant that has expired can still be named in a pairing that replaces it ([§5.3](#53-pairing-again-replacing-a-grant)). A provider SHOULD remove a grant that has been expired for some time (RECOMMENDED: 30 days), so that it does not keep the secret readable for good; a grant that was removed cannot be named.

There is no notification of revocation. At a provider that does not offer sign-in the consumer learns it from `PAIRING_REQUIRED` on its next call. At one that does, a revocation ends the session, so the next command gets `PAIRING_REQUIRED`, and the sign-in that follows gets `SIGN_IN_FAILED` in answer to its first request. That is also what a peer answers which is not the provider. The consumer acts as [§6.3](#63-signing-in) says for a refused consumer: it starts no pairing by itself and tells its user.

**Revoking ends half of a secret.** A revoked or replaced grant's secret opens nothing at the provider. A consumer that still holds the record keeps taking whoever holds that secret for its provider, since no answer it can trust tells it of the revocation. That ends only when the consumer drops the record: after it paired again, or when its user removes the integration.

**A provider's other devices.** A provider that shares its grants among its user's devices ([§11.1](#111-several-devices)) learns of a revocation or a replacement made on another device only when the store has synced. Until then that device still answers.

## 9. Binding a DID (optional)

A PeerId identifies a device's libp2p key. When both apps also know their human by a DID — for example a WebAuthn passkey `did:key` — the consumer MAY bind it, so the provider can show "Belege, used by did:key:z…" and record it with every document created under the grant.

The consumer sets `did` (which becomes line 7 of the transcript, so the HMAC covers it) and `didProof`:

- **`RAW`**: `signature` is a signature over the 32-byte `transcriptHash` with the DID's key. For `did:key` with an Ed25519 key (multicodec `0xed`): pure Ed25519. For P-256 (multicodec `0x1200`): ECDSA with SHA-256, signature in IEEE P1363 form (64 bytes, `r ‖ s`).
- **`WEBAUTHN`**: for keys that live in a passkey and cannot sign arbitrary bytes. The consumer runs a WebAuthn assertion with `challenge = transcriptHash` and sends `authenticatorData`, `clientDataJSON` and `signature` (ASN.1 DER as returned by the authenticator). The provider verifies that `clientDataJSON.type` is `webauthn.get`, that `clientDataJSON.challenge` is the base64url encoding of `transcriptHash`, that the UP flag is set in `authenticatorData`, and that `signature` verifies over `authenticatorData ‖ SHA-256(clientDataJSON)` with the DID's public key. The provider cannot verify the relying party ID of another app and MUST NOT rely on `origin` or `rpIdHash`. `WEBAUTHN` is defined for P-256 only: with a DID of another key the proof does not verify.

For P-256 (multicodec `0x1200`) the `did:key` carries the compressed point (33 bytes), as the [did:key spec][did-key] does.

**Required by an extension.** An extension's document MAY require a bound DID for pairing with it, for example when its grants open personal data. The provider then answers a `PairRequest` without `did` with `DENIED` and `DID_REQUIRED`, at the step [§5.1](#51-with-an-invitation) and [§5.2](#52-in-band-without-an-invitation) give, and a consumer that cannot bind a DID cannot pair with that extension. The consumer learns the requirement from the extension's document.

**Required by a provider that offers sign-in.** Such a provider requires a bound DID for every pairing with that extension, whatever the extension's document says, and answers in the same way ([§2.1](#21-the-grant-secret)). The consumer learns this from `signIn` in the manifest. In-band it commits to its DID in step 1 and sends it in step 2 ([§5.2](#52-in-band-without-an-invitation)). A grant without a DID exists only at a provider that does not offer sign-in ([§6](#6-authorizing-commands)).

**A DID that can sign in.** At a provider that offers sign-in, the DID of a pairing is the one whose key signs the statements afterwards ([§6.2](#62-the-statement)). The proof of such a pairing, in both modes, therefore has to be of a kind that a statement may have for this extension:

- `WEBAUTHN` with the UV flag (`0x04`) beside the UP flag. The consumer asks for the assertion with `userVerification: "required"`. What the flag is worth is said in [§6.2](#62-the-statement).
- `RAW`, where the extension's document allows a `RAW` statement. A key that proves with `RAW` lies in the app and makes no `WEBAUTHN` statement.

To a `WEBAUTHN` proof without the UV flag, and to a `RAW` proof where that is not allowed, such a provider answers `DENIED` with `DID_REQUIRED`, at the step where it checks that `did` is set. The consumer would otherwise pair and then never sign in. Everything else that is wrong with a `didProof` makes it a proof that does not verify (`DID_SIGNATURE_INVALID`): also a format the provider does not know, an `authenticatorData` shorter than 37 bytes, which holds no flags, and a `WEBAUTHN` proof with the UV flag and without the UP flag. A provider that does not offer sign-in asks for the UP flag only, as above.

**A consumer with no person behind it**, such as a test consumer or a helper that runs by itself, names a key of its own as its DID and proves with `RAW`. It pairs with a provider that offers sign-in only where the extension's document allows a `RAW` statement.

**What the DID is for.**

- At a provider that does not offer sign-in, a bound DID is **attribution, not authentication**: the grant still belongs to the PeerId.
- At a provider that offers sign-in, the DID is one of the two things that open the grant ([§2.1](#21-the-grant-secret)): its key signs the statement of every session ([§6.2](#62-the-statement)). It is still not enough alone. The DID names the person, not the app, and the grant's secret names the app that stood in the pairing dialog.
- The proof of a pairing and the proof of a statement are different signatures over different bytes: the first over the pairing's `transcriptHash`, the second over `SHA-256(statement)`. A provider MUST NOT take one for the other. A statement that could prove the DID of a pairing would be enough to stand in a pairing dialog under that person's name for its 24 hours, at any provider. At a provider that offers sign-in each has to be of a kind that the extension allows for a statement. The provider does not compare the two.

## 10. Scope names

A scope is `<extensionId>:<resource>:<action>`, all parts matching `[a-z0-9-]+`. Examples:

```
invoice:eigenbeleg:create
invoice:document:read
invoice:draft:create
```

Rules:

- A scope always starts with the ID of the extension that defines it; a provider MUST reject a scope of another extension with `SCOPE_NOT_OFFERED`.
- There are no wildcards and no implied hierarchy: `invoice:document:read` does not imply `invoice:document:list`.
- Every scope MUST be listed in the manifest's `scopes` with a description a non-technical person understands. The provider shows these descriptions when creating an invitation and when confirming a pairing.

## 11. Storage

- The provider stores grants durably and, where the platform allows, encrypted at rest.
- A provider that offers sign-in keeps each grant's secret **readable**: it computes HMACs with it, so it cannot keep a hash of it in its place. The secret is as safe as the store it lies in.
- The provider stores, for open invitations, the secret or a key derived from it; it MUST delete the secret once the invitation is used, expired or cancelled.
- The consumer stores its grants durably, with their secrets, and SHOULD encrypt them at rest.
- **The libp2p key.** For its grants with a secret a consumer need not keep its libp2p private key: it MAY take a new PeerId on every start ([ucep.md §5.2](./ucep.md#52-peerids-and-keys)). For a grant at a provider that does not offer sign-in it MUST keep the key for as long as that grant should last ([§6](#6-authorizing-commands)). Such a grant is lost with the PeerId.
- **What is kept for a reload.** A consumer MAY keep a libp2p key and its statement for the statement's time, so that a reload asks no passkey. It keeps them on that device only, never in a store its devices share ([§11.1](#111-several-devices)): a PeerId belongs to one device. It then keeps its grant secrets readable beside them: whoever copies that storage holds the grants until the statement ends, and the secrets after it.
- Pending in-band pairings and pending sign-ins, with their nonces, are deleted when granted, denied, ended or expired. A provider that offers sign-in keeps an approved pairing until it makes the grant, or the approval lapses or is withdrawn ([§2.1](#21-the-grant-secret)). It MAY keep it in memory only: when its app restarts, the approval has lapsed. It then SHOULD keep a durable note, without secrets, that an approval waits and which grant it would replace, so that it can tell its human after a restart that nothing came of it. What it keeps durably of an approval it removes in the same step in which it makes the grant, and before it tells its human that the approval is withdrawn. When the approval lapsed or was refused at the fetch, it removes the note once it has told its human. An approval that ended with its invitation, or because the provider began or stopped offering sign-in ([§5](#5-pairing-exchange)), leaves no note behind. It stores durably that the invitation is used before the approval takes effect. It keeps the answer of a granted pairing until the time [§2.1](#21-the-grant-secret) gives, and SHOULD store what it needs to repeat it durably, in the same step as the grant and on this device only: a provider whose app ends right after that step could otherwise not repeat it, and a replacement would leave its consumer with neither grant. It also keeps, for 2 minutes, the answer of a pairing that was refused or withdrawn while its consumer waited ([§5.1](#51-with-an-invitation)). After that it gives the answer no more, and deletes it with the hash it compared repeats by. How an invitation ended, and with which code, MAY stay in the invitation's record.
- Sessions and pending sign-ins are never written to a durable store.
- In a browser, "durably" means IndexedDB (or OPFS) of the app's origin; what is kept there SHOULD be encrypted, e.g. with a key derived from a passkey. A consumer that creates a new PeerId on every page load keeps its grants with a secret and loses every grant at a provider that does not offer sign-in.
- Neither side logs secrets, grant secrets included, proofs, nonces, statements or invitation URIs. A `grantId` may be logged.

### 11.1 Several devices

A grant with a secret is not tied to a device.

- **Consumer.** A consumer MAY keep its grant records, with their secrets, in a store that its user's devices share, when only those devices can read it: for example the app's own replicated data, sealed under keys of its user. A device that holds the record and can sign with the DID signs in. No human acts on the provider.
- **Provider.** A provider MAY share its grants among its user's devices in the same way. Then each of them answers a sign-in. It shares what it remembers per grant as well: request ids ([ucep.md §7](./ucep.md#7-commands)), and what an extension keeps per grant. Each device answers from what its copy of the store holds: a repeated `requestId` that reaches a device before the first execution has synced to it runs a second time. A provider that keeps grants per device is reached only on the device that paired.
- **Ids.** Devices that share a grant share its request ids and every id an extension wants unique per grant. Each id MUST be unique across them, so a counter per device does not do.
- **Per device.** Sessions, pending sign-ins, pairing windows, pairings that wait or are approved, and limits are kept per device and are not written into a shared store. An approval therefore ends in-band pairings on its own device only. The checks of a replacement ([§5.3](#53-pairing-again-replacing-a-grant)) see what has synced: two devices of a provider can each replace the same grant, and both new grants then stand until the user removes one.
- **What is lost.** Revoking is per grant, not per device, and the provider's list shows connections, not devices. The secret is as safe as that store. In a store that only appends, a secret stays in the history: a grant that was revoked or replaced MUST NOT be opened by its old secret.
- **Two devices that pair at the same time**, before their store has synced, each get a grant. One of them is then left over, until its user removes it.
- **A lost or removed device keeps both**: the secret, and with a synced passkey the means to sign. Nothing ends that but revoking each grant at each provider and pairing again.

## 12. Future work

### 12.1 Remote invitations and e-mail

Revision 2 assumes the person pairing has both apps in front of them. Inviting someone else, or a device that is not at hand, needs a way to deliver the invitation (e-mail, messenger) and possibly to authorize by an e-mail address. Such channels can be read by third parties and delay delivery, so they need their own rules — at least a shorter secret lifetime together with in-band confirmation, or a proof of control over the address. This is left for a later revision; the protobuf messages reserve no fields for it, as it can be added with new ones.

### 12.2 Capability tokens

This revision deliberately keeps authorization as a provider-side allowlist: simple to implement, easy to reason about, revocable in one place. Signing in ([§6.3](#63-signing-in)) keeps that allowlist and already lets a grant be used from a new PeerId and from a user's other devices ([§11.1](#111-several-devices)). A later revision may add signed, delegable capability tokens (in the style of [UCAN][ucan]), bound to a DID rather than a PeerId, so that

- a consumer can delegate a narrower scope to a third app,
- a provider can verify a grant without keeping state.

That revision must stay compatible with the allowlist: a provider that does not understand tokens keeps answering `PAIRING_REQUIRED`.

### 12.3 Left out of revision 3

- **Moving a grant to another DID.** A pairing that replaces a grant binds the old grant's DID ([§5.3](#53-pairing-again-replacing-a-grant)).
- **Replacing a grant's secret without pairing again.** A consumer that fears its secret was copied pairs again through a new invitation and names the grant ([§5.3](#53-pairing-again-replacing-a-grant)), in front of the provider's human. A command that does it between the apps alone is not part of this revision.
- **A key of the provider's own per grant**, so that the consumer's copy of the secret no longer lets its holder pose as the provider ([§6.5](#65-knowing-the-provider)).
- **A proof over the channel.** Nothing binds a sign-in to the secure channel under it; a proof over a value of the channel would, if the transports gave one ([SECURITY.md](./SECURITY.md#signing-in)).

[did-key]: https://w3c-ccg.github.io/did-key-spec/
[ucan]: https://github.com/ucan-wg/spec
