# Universal Connectivity Extension Protocol (UCEP)

| Lifecycle stage | Maturity | Status | Latest revision |
|-----------------|----------|--------|-----------------|
| 1A              | Working Draft | Active | r0, 2026-09-26 |

Authors: Le-Space contributors

Interest group: Universal Connectivity implementers

See the [lifecycle document][lifecycle] for context about the maturity level and spec status.

## Table of contents

- [1. Introduction](#1-introduction)
- [2. Terminology](#2-terminology)
- [3. Protocol ID](#3-protocol-id)
- [4. Discovery](#4-discovery)
  - [4.1 Catalogue and online status](#41-catalogue-and-online-status)
  - [4.2 Adding a provider by PeerId](#42-adding-a-provider-by-peerid)
- [5. Streams and framing](#5-streams-and-framing)
  - [5.1 Browser, mobile and relayed connections](#51-browser-mobile-and-relayed-connections)
  - [5.2 PeerIds and keys](#52-peerids-and-keys)
- [6. Manifest](#6-manifest)
- [7. Commands](#7-commands)
- [8. Errors](#8-errors)
- [9. Authorization](#9-authorization)
- [10. Versioning and compatibility](#10-versioning-and-compatibility)
  - [10.1 Revision 3 and an older consumer](#101-revision-3-and-an-older-consumer)
- [11. Limits](#11-limits)
  - [11.1 Limits stated in the manifest](#111-limits-stated-in-the-manifest)
- [12. Security considerations](#12-security-considerations)
- [13. User interface](#13-user-interface)
- [Appendix A. Differences from the 0.1 draft](#appendix-a-differences-from-the-01-draft)
- [Appendix B. Additions within revision 2](#appendix-b-additions-within-revision-2)
- [Appendix C. Revision 3](#appendix-c-revision-3)

## 1. Introduction

UCEP lets one libp2p peer offer an **extension** — a small service with named commands — and lets any other peer discover it and call its commands, with no registry or server in between. A chat client can offer `/sheet-show demo A1` to its user because a spreadsheet peer on the network advertises the `sheet` extension; a bookkeeping app can ask an invoicing app to produce a document because the invoicing app advertises the `invoice` extension.

Design goals:

1. **No central registry.** Discovery rides on libp2p [identify][identify].
2. **One request, one response.** Every call is a short-lived stream, like the libp2p ping or identify protocols, so any transport and any language with libp2p can implement it.
3. **Authorization is part of the protocol.** Public commands stay public; commands that change state or reveal data require a grant obtained through [pairing](./ucep-auth.md).
4. **Wire compatibility with the 0.1 draft** used by the first implementations (see [Appendix A](#appendix-a-differences-from-the-01-draft)).

Out of scope: how an extension renders a UI, how commands are typed by a human (the `/ext-command` chat syntax is a convention of chat clients, not of the protocol), and how peers find each other's addresses (any libp2p discovery works).

## 2. Terminology

The key words "MUST", "MUST NOT", "REQUIRED", "SHOULD", "SHOULD NOT", "RECOMMENDED", "MAY" and "OPTIONAL" are to be interpreted as described in [RFC 2119][rfc2119] and [RFC 8174][rfc8174] when, and only when, they appear in all capitals.

- **Provider**: the peer that offers an extension and executes its commands.
- **Consumer**: the peer that discovers an extension and calls its commands.
- **Extension**: a named, versioned set of commands described by a manifest.
- **Scope**: a named permission a command may require, e.g. `invoice:eigenbeleg:create`.
- **Grant**: the provider's record that a consumer holds a set of scopes (see [ucep-auth.md](./ucep-auth.md)). At a provider that offers sign-in it is opened by the DID it bound and a secret of its own; at any other provider it belongs to the PeerId that paired.
- **Offering sign-in**: a provider's choice, per extension and stated in the manifest, that the grants of that extension are opened by signing in ([ucep-auth.md §6.1](./ucep-auth.md#61-offering-sign-in)).
- **Session**: a connection that signed in to a grant. A provider that offers sign-in serves commands with a scope on sessions only ([ucep-auth.md §6.4](./ucep-auth.md#64-sessions)).
- **Catalogue**: the consumer's local record of every extension and provider it has seen, with their online status ([§4.1](#41-catalogue-and-online-status)).
- **Installing** an extension: the user's decision to use it; the consumer then lists it permanently and watches its providers. Installing grants the provider nothing and the consumer no permission; commands with a scope still need pairing.

A peer MAY be provider and consumer at the same time, and MAY provide several extensions.

## 3. Protocol ID

Each extension is served on its own protocol ID:

```
/uc/extension/{extensionId}/{version}
```

- `{extensionId}` MUST match `[a-z0-9-]{1,64}` and MUST equal the manifest's `id`.
- `{version}` MUST be a [SemVer 2.0.0][semver] version without build metadata and MUST equal the manifest's `version`.

Examples:

```
/uc/extension/sheet/1.0.0
/uc/extension/invoice/0.1.0
```

Because multistream-select matches protocol IDs exactly, a consumer that knows only `/uc/extension/invoice/1.2.0` cannot open `/uc/extension/invoice/1.3.0`. Consumers therefore SHOULD NOT hard-code a full version; they SHOULD pick one from the peer's identify protocol list ([§4](#4-discovery)) and check compatibility by SemVer: the major version MUST match what the consumer supports, and the minor version SHOULD be at least the one it needs. A provider that changes the major version of an extension SHOULD keep serving the previous major version for a transition period by registering both protocol IDs.

## 4. Discovery

A provider MUST register a stream handler for each protocol ID it serves. libp2p identify then lists these IDs in the `protocols` field that every connected peer receives, and identify push updates that list whenever the provider adds or removes a handler.

**Discovery is pull, never broadcast.** UCEP defines no publish/subscribe announcements. A peer learns which extensions another peer serves only by connecting to it and running identify, and learns what an extension does only from the manifest it fetches from that peer. Announcing extensions on a pubsub topic is not part of UCEP: a broadcast floods every subscriber in the mesh, says nothing about whether the sender is still online, and can be forged by anyone about anyone. A consumer MAY learn the PeerIds of *candidate* peers from any source — pubsub peer discovery, a relay's peer list, a directory, a PeerId pasted by its user ([§4.2](#42-adding-a-provider-by-peerid)) — but MUST confirm every extension through identify and the manifest of the peer itself.

A consumer:

1. SHOULD listen for identify results (`peer:identify` in js-libp2p, the equivalent event elsewhere) and for identify push updates, and SHOULD also read the protocols of peers that were identified before it started listening (the peer store).
2. SHOULD treat every protocol ID with the prefix `/uc/extension/` as a candidate and parse `{extensionId}` and `{version}` from it; IDs that do not parse MUST be ignored.
3. SHOULD fetch the manifest ([§6](#6-manifest)) once per `(peer, protocol ID)` and keep it in its catalogue ([§4.1](#41-catalogue-and-online-status)).
4. MUST NOT execute anything because of a manifest alone; a manifest is a description, not an instruction.

Several peers MAY provide the same extension ID. A consumer MAY treat them as interchangeable (e.g. replicas of a public spreadsheet) or bind to one specific peer (e.g. the invoicing app it paired with). **Commands that require a scope are always bound to the specific provider that issued the grant** ([ucep-auth.md §6](./ucep-auth.md#6-authorizing-commands)). Where the provider offers sign-in, that is the peer that proves the grant on the connection at hand, whatever its PeerId is now ([ucep-auth.md §6.5](./ucep-auth.md#65-knowing-the-provider)); elsewhere it is the PeerId that issued the grant.

### 4.1 Catalogue and online status

A consumer keeps a local **catalogue** of what it has seen, so it can answer two different questions: *which extensions have ever been available*, and *which are available right now*.

Per `(provider PeerId, protocol ID)` the catalogue holds the manifest, the time it was fetched, `firstSeen`, `lastSeen` and the current status:

| Status | Condition |
|--------|-----------|
| `online` | The consumer holds an open connection to the provider, and the provider's latest identify (or identify push) lists the protocol ID. |
| `withdrawn` | The provider is connected, but its latest identify no longer lists the protocol ID: it stopped serving the extension. |
| `offline` | No open connection. `lastSeen` is the last time the status was `online`. |
| `unknown` | Known only from a pasted PeerId or an old catalogue entry, not yet checked. |

Rules:

1. The status changes **on events**, not by polling: `peer:identify` and identify push set `online` or `withdrawn`; `peer:disconnect` sets `offline`.
2. **Checking an offline provider.** To find out whether a provider is online now, the consumer dials it (preferring known addresses, then peer routing), waits for identify, and sends a `ManifestRequest` on the protocol ID. A response means `online`; a failed dial or a timeout (RECOMMENDED: 15 seconds, relays included) means `offline`. A consumer SHOULD check only when the status matters — the user opens the extension, is about to call a command, or looks at the list — and MUST NOT check the same provider more often than once per 60 seconds, backing off exponentially after failures.
3. A provider MUST NOT be reported `online` because of a pubsub message, a cached manifest or a previous session.
4. When a re-fetched manifest has a different `version` or content, the consumer SHOULD tell its user before it uses the changed commands.
5. The catalogue is local and private to the consumer. It is not synchronised or published; entries MAY be forgotten after a period without `online` status (RECOMMENDED: 90 days), except for installed extensions ([§13](#13-user-interface)).
6. **A PeerId is the address of the moment** ([§5.2](#52-peerids-and-keys)). The catalogue is kept per PeerId because that is what identify and a dial give; it does not say that the peer behind a PeerId stays the same, or that a provider keeps its PeerId. When a provider proves a grant of the consumer at another PeerId ([ucep-auth.md §6.5](./ucep-auth.md#65-knowing-the-provider)), the consumer keeps what it has for that provider (installed, the grant) under the new PeerId as well. It drops the old entry as [ucep-auth.md §6.5](./ucep-auth.md#65-knowing-the-provider) says, not at once, and the PeerId stays with the grant.

A provider SHOULD keep its connections to relays alive and its handlers registered for as long as it is willing to serve, and SHOULD unregister a handler (which triggers identify push) before it stops serving an extension, so that consumers see `withdrawn` instead of timeouts.

### 4.2 Adding a provider by PeerId

A user can add a provider whose PeerId they received from someone — copied from the provider app's share screen, from a chat, from a website. The consumer MUST accept, in one input field:

- a bare PeerId (`12D3KooW…`);
- a multiaddr ending in `/p2p/<PeerId>`, e.g. a `/p2p-circuit/webrtc/` address through a relay;
- a **provider link**: `web+ucep:peer?v=1&peer=<PeerId>&addr=<multiaddr>&addr=…&ext=<extensionId>`, where `addr` and `ext` are optional and repeatable, percent-encoded as in [ucep-auth.md §3](./ucep-auth.md#3-invitation). Like an invitation, it MAY be wrapped as `https://app.example.com/#ucep=<percent-encoded link>`.

A provider link carries **no secret**; it tells where to find a peer, not what it may do. Anyone may share it. (An invitation, `web+ucep:pair?…`, is different: it grants pairing and is covered by [ucep-auth.md](./ucep-auth.md).)

The consumer then:

1. validates the PeerId (it MUST decode to a valid multihash) and rejects the input otherwise;
2. dials the given addresses, or, without addresses, asks peer routing (its relays' peer lists, or a delegated routing service it is configured to use) for addresses; if none are found, it records the provider with status `unknown` and tells the user that the provider is not reachable now;
3. after identify, lists the provider's `/uc/extension/` protocols — only those named in `ext` if the link had any — fetches their manifests, and shows them for installation ([§13](#13-user-interface)).

Nothing is installed or paired automatically.

## 5. Streams and framing

- Each message is a protobuf message from [`messages.proto`](./messages.proto), framed with an **unsigned varint length prefix** ([multiformats unsigned-varint][uvarint]), as produced by `it-protobuf-stream` / `it-length-prefixed`.
- The consumer opens a new stream on the extension's protocol ID and writes exactly **one** `Request`.
- The provider reads exactly one `Request`, writes exactly **one** `Response` whose `payload` case matches the request (`manifest` → `manifest`, `command` → `command`, `pair` → `pair`, `unpair` → `unpair`, `signIn` → `signIn`), and closes the stream.
- A provider MUST always answer. (A 0.1 provider could return no response to "ignore" a command; a 0.2 provider MUST instead answer with `success = false` and an error code.)
- If a request cannot be parsed, the provider SHOULD reset the stream.
- The provider MUST apply a read timeout. RECOMMENDED: 10 seconds to receive the request, and at most 60 seconds to answer. Commands that take longer MUST return promptly with a handle the consumer can poll with a second command (see the `invoice` extension's `status` command for an example).

Streams run over the connection's secure channel: Noise on WebSockets, WebTransport and browser-to-browser WebRTC, or TLS. The provider therefore knows the consumer's **authenticated** PeerId (`connection.remotePeer`), and every stream of a connection comes from that one peer. This is what every authorization decision starts from. A provider that does not offer sign-in decides by the PeerId itself. A provider that offers sign-in decides by what the connection proved when it signed in ([ucep-auth.md §6](./ucep-auth.md#6-authorizing-commands)); to it the PeerId is the address of the moment ([§5.2](#52-peerids-and-keys)).

### 5.1 Browser, mobile and relayed connections

This revision is written for peers that run **in browsers and mobile apps**. Such peers cannot accept incoming connections; they reach each other

- **directly**, over WebRTC, with the connection set up (signalled) through a circuit relay v2 relay: multiaddr `…/p2p/<relayId>/p2p-circuit/webrtc/p2p/<peerId>`; or
- **through the relay**, over a relayed connection: `…/p2p/<relayId>/p2p-circuit/p2p/<peerId>`.

Other transports (TCP, QUIC between servers) work unchanged, but nothing in this revision depends on them. Requirements:

1. **Limited connections.** Relayed connections are *limited*: relays cap their duration and the bytes they carry (js-libp2p defaults: 2 minutes, 128 KiB), and tell both ends the limit. For the size of a message ([§11](#11-limits)), a relayed connection counts as limited only when its data limit is below 32 MiB; one whose relay grants at least that, or limits only its duration, is treated like a direct one. Providers MUST accept, and consumers MUST be able to open, UCEP streams on limited connections (js-libp2p: `runOnLimitedConnection: true` for `handle` and `dialProtocol`), so that the manifest, pairing and signing in work before a direct connection exists.
2. **Prefer direct.** A consumer SHOULD open a direct WebRTC connection (dial the `/p2p-circuit/webrtc/` address) before it calls commands, and MUST do so before a command whose result may exceed 64 KiB while the only connection is limited. On a limited connection a provider MUST NOT send a response larger than 64 KiB; it answers `TOO_LARGE` instead, and the consumer retries after upgrading. A direct connection is a new connection: at a provider that offers sign-in, the consumer signs in on it before it sends a command with a scope there (item 6).
3. **Relays see metadata.** A relay cannot read UCEP messages, but it learns which peers talk to each other, when, and how much. It also takes part in identify, so it learns which extensions a peer serves.
4. **Peers come and go.** Browser tabs close and mobile apps are suspended in the background; their relay reservations lapse. Consumers MUST expect a provider to be unreachable, SHOULD retry idempotent commands with the same `requestId`, and SHOULD tell their user that the other app must be open. Pairing requires both apps to be open and in the foreground.
5. **No stable identity.** A PeerId is the address of the moment ([§5.2](#52-peerids-and-keys)). At a provider that offers sign-in, a grant is opened by its DID and its secret on every connection ([ucep-auth.md §6](./ucep-auth.md#6-authorizing-commands)), and a browser or mobile app keeps its grants by keeping their records, not its libp2p key. Only for a grant at a provider that does not offer sign-in MUST it keep its libp2p private key across reloads and restarts ([ucep-auth.md §11](./ucep-auth.md#11-storage)).
6. **A session belongs to a connection.** A consumer does not stay on one connection. It reuses an open one, dials a new one, takes whichever is open, and prefers a direct connection to a relayed one (item 2), so two requests in a row can run on different connections; relayed connections also end after a short time (item 1). At a provider that offers sign-in, a consumer therefore **signs in again on every connection it uses**, and opens the stream of a command with a scope on a connection that signed in, not on whichever connection the peer has ([ucep-auth.md §6.4](./ucep-auth.md#64-sessions)). Each sign-in is two short requests and needs no person.

### 5.2 PeerIds and keys

A PeerId is the address of the moment. No part of UCEP, and no design built on it, may depend on a PeerId staying the same; the cases where one still has to are listed at the end of this section.

- **A consumer** MAY take a new PeerId on every start. It MAY keep a key and its statement for the statement's time, so that a reload asks no passkey ([ucep-auth.md §11](./ucep-auth.md#11-storage)).
- **A provider whose link is shown to other people**, for example on a card of the [`contacts`](./extensions/contacts.md#apps-on-a-card) extension, SHOULD keep a random key per device. It SHOULD renew that key at least every 30 days, when its user asks, and when somebody who was shown the link is no longer to see the app. It SHOULD stay reachable under the old key for 7 days after it gave out the new link and then leave it, so that consumers find it while the new link travels. After a renewal made because somebody is no longer to see the app, it MAY leave the old key at once; consumers are then cut off until the new link has reached them.
- **Never derived.** Such a provider MUST NOT derive its libp2p key from a passkey, nor from any other secret that is the same on several devices: two devices would hold one PeerId at once, and a derived key cannot be renewed.
- **Why not on every start.** Each renewal of a shown provider is one write per person who sees the app. Those writes stay in the history of whatever carries the link, and their times tell whoever holds a copy when the app started.
- **What a renewal costs.** A link that was handed over or published no longer reaches the provider once it has left the old key, and reaches whoever else holds that key. A consumer that got its link by hand is cut off until its user is handed a new one. A consumer that holds a grant with a secret then finds its provider again without a new pairing ([ucep-auth.md §6.5](./ucep-auth.md#65-knowing-the-provider)); an installed extension without a grant cannot follow.
- **What a relay still sees.** A relay sees the PeerId of an app that only asks for as long as that app keeps it: one start, or one statement's time. It sees that of a shown provider for some weeks. It still sees network addresses and who dials whom ([§5.1](#51-browser-mobile-and-relayed-connections)).

Where a PeerId still has to stay the same:

- from the making of an invitation or a provider link to the first contact through it;
- on both sides, for the minutes one pairing takes ([ucep-auth.md §4](./ucep-auth.md#4-transcript-and-proof));
- for as long as a consumer wants to use one statement ([ucep-auth.md §6.2](./ucep-auth.md#62-the-statement));
- at a provider that does not offer sign-in, for as long as a grant should last.

In the first three no grant is lost when the PeerId changes. The last is the one place where a grant still depends on a PeerId staying the same. That kind of grant is kept for the change-over only, and it is ending: revision 4 removes it ([ucep-auth.md §6](./ucep-auth.md#6-authorizing-commands)).

## 6. Manifest

A consumer asks for the manifest with `Request { manifest: ManifestRequest }`; the provider answers with `Response { manifest: ManifestResponse }`.

The manifest describes the extension: `id`, `name`, `version`, `description`, `author`, `publicUrl`, `icon`, and the list of `commands`. Since revision 0.2 it also carries:

- `ucepVersion`: the highest UCEP wire revision the provider speaks. `0` (absent) means the 0.1 draft; this document is revision `3`.
- `pairingModes`: the pairing modes the provider accepts (`INVITATION`, `IN_BAND`); empty means no pairing. Signing in is not a pairing mode and adds no value here ([§10](#10-versioning-and-compatibility)).
- `scopes`: every scope any command may require, with a human description.
- per command: `scope` (empty means public), `argsSchema` and `resultSchema` (JSON Schema 2020-12, optional), and `idempotent`.
- `limits` (optional): message sizes above the defaults that this extension accepts and sends ([§11](#11-limits)).

Since revision 3 it also carries:

- `signIn`: `true` when the provider offers sign-in for this extension: its grants are opened by signing in, and commands with a scope are served on sessions only ([ucep-auth.md §6.1](./ucep-auth.md#61-offering-sign-in)). Absent or `false`, grants belong to a PeerId as in revision 2. An older consumer skips the field and can still read the manifest; what it then meets is in [§10.1](#101-revision-3-and-an-older-consumer).

Rules:

- The manifest request is **public**. A provider MUST answer it for any peer, and MUST NOT put anything into it that an unpaired peer may not see.
- `icon` MUST be an `https:` URL or a `data:` URI of at most 32 KiB. Consumers MUST NOT load `icon` or `publicUrl` automatically without the user's consent if doing so would reveal the user's IP address to a third party.
- Text fields are untrusted input; consumers MUST escape them before rendering.

## 7. Commands

A consumer calls a command with `Request { command: CommandRequest }`:

| Field | Rule |
|-------|------|
| `requestId` | MUST be unique per grant, across every device that shares the grant ([ucep-auth.md §11.1](./ucep-auth.md#111-several-devices)), and for a public command per consumer. At most 128 bytes. ULID or UUIDv7 RECOMMENDED; a counter per device does not do. |
| `extensionId` | MUST equal the extension the stream was opened for; otherwise the provider answers `UNKNOWN_EXTENSION`. |
| `command` | A command name from the manifest; otherwise `UNKNOWN_COMMAND`. |
| `args` | Positional string arguments (0.1 style). |
| `argsJson` | A JSON object (since 0.2). If set, `args` MUST be empty. A provider that publishes an `argsSchema` MUST validate against it and answer `INVALID_ARGUMENTS` on mismatch. |
| `timestamp` | Milliseconds since the Unix epoch. Informational. |

The provider answers with `Response { command: CommandResponse }`, repeating the `requestId`. On success, `success = true` and `data` holds the JSON-encoded result. On failure, `success = false`, `errorCode` is set, and `error` MAY hold a human-readable message.

**Idempotency.** A command marked `idempotent` in the manifest MUST return the result of the first execution when a `requestId` is repeated under the same grant within 24 hours, without executing again. "The same grant" is the grant the command is authorized by, on whatever connection, from whatever PeerId and from whichever device that shares it, and a grant that replaced it ([ucep-auth.md §5.3](./ucep-auth.md#53-pairing-again-replacing-a-grant)). Among the devices of a provider that share a grant this holds as far as their store has synced: a repeat that reaches a device before the first execution is known there runs again ([ucep-auth.md §11.1](./ucep-auth.md#111-several-devices)). For a public command it is the same PeerId. Commands that create something (a document, a payment request) SHOULD be idempotent, so a consumer can safely retry after a dropped stream.

`PAIRING_REQUIRED`, `GRANT_EXPIRED` and `SCOPE_MISSING` are given before the command runs. They are no execution and are not remembered for the `requestId`: a consumer that signs in and sends the command again uses the same `requestId`.

**Authorization.** Before executing a command whose manifest entry has a non-empty `scope`, the provider MUST find and check the grant as defined in [ucep-auth.md §6](./ucep-auth.md#6-authorizing-commands): the grant of the session that the stream's connection holds, where the provider offers sign-in, and the grant of the authenticated remote PeerId elsewhere. A `CommandRequest` names no grant. A command with an empty `scope` is public.

**Large results.** A result larger than the limits in [§11](#11-limits) SHOULD be returned by reference: a CID with its size and SHA-256, which the consumer fetches from the provider over Bitswap on the same, direct connection. A provider MUST NOT publish the content of a scoped command's result to public IPFS gateways or pinning services; anyone who learned the CID could fetch it there.

## 8. Errors

`ErrorCode` in [`messages.proto`](./messages.proto) is the machine-readable reason for a failure. Consumers MUST handle unknown values as `INTERNAL`, and a decoder MUST NOT fail on one ([§10](#10-versioning-and-compatibility)). A 0.1 provider sends no code (`ERROR_UNSPECIFIED`); consumers MUST then rely on `success` and `error` only.

| Code | Meaning | Consumer SHOULD |
|------|---------|-----------------|
| `UNKNOWN_EXTENSION`, `UNKNOWN_COMMAND` | Not served here | refresh the manifest |
| `INVALID_ARGUMENTS` | Arguments do not match the schema | not retry unchanged |
| `PAIRING_REQUIRED` | Command needs a scope, and the provider finds no grant for it: no grant of this PeerId, or, where the provider offers sign-in, no session on this connection | sign in on this connection first, if it holds a grant with a secret there, and send the command again ([ucep-auth.md §6.4](./ucep-auth.md#64-sessions)); start pairing only when it holds none |
| `SCOPE_MISSING` | Grant exists, scope missing | ask the user to pair again with the scope |
| `GRANT_EXPIRED` | Grant expired. Also an answer to a sign-in ([ucep-auth.md §6.3](./ucep-auth.md#63-signing-in)) | pair again, naming the expired grant where it has a secret ([ucep-auth.md §5.3](./ucep-auth.md#53-pairing-again-replacing-a-grant)); for such a grant only when `expiresAt` of the consumer's own record has passed ([ucep-auth.md §6.3](./ucep-auth.md#63-signing-in)) |
| `RATE_LIMITED` | Too many requests | back off |
| `TOO_LARGE` | Request or result exceeds limits | use references |
| `UNAVAILABLE` | Temporarily unable (e.g. app locked) | retry later |
| `INTERNAL` | Anything else | report |

Pairing and sign-in error codes are listed in [ucep-auth.md §7](./ucep-auth.md#7-errors).

## 9. Authorization

Pairing, grants, scopes, signing in and revocation are specified in [ucep-auth.md](./ucep-auth.md). In short: pairing works either with an **invitation** (QR code or link with an expiry, a one-time secret and offered scopes; the consumer proves it holds the secret with a `PairRequest` bound to both authenticated PeerIds) or **in-band** over libp2p (both apps show a six-digit code derived by commit and reveal, and the provider's human approves if they match). Either way the provider stores a **grant**; later commands are allowed if the grant holds the command's scope.

How the provider finds the grant of a command depends on whether it offers sign-in for the extension:

- **It does not:** the grant belongs to the consumer's PeerId, as in revision 2. A consumer that changes its PeerId pairs again.
- **It does:** the grant binds a DID and has a secret, which the pairing hands over once. On every connection the consumer **signs in** with two requests: both sides prove that they hold the secret, bound to both PeerIds and to fresh nonces, and the consumer shows a statement, signed by the DID's key, that names its PeerId of the moment. The connection then holds a **session**, and commands with a scope are served on sessions only. No human acts on the provider, and the consumer may come back with a new PeerId and from its user's other devices.

## 10. Versioning and compatibility

Two versions are involved:

1. **Extension version**, in the protocol ID and the manifest. Governed by SemVer, per extension ([§3](#3-protocol-id)).
2. **UCEP wire revision**, in `manifest.ucepVersion`. This document is revision 3.

**What a revision may change.** A revision never renumbers a field or an enum value, and never changes what a field holds towards a peer of an earlier revision. An addition that a peer of the revision before still interoperates with keeps the revision number and is listed in [Appendix B](#appendix-b-additions-within-revision-2). A change after which a peer of an earlier revision no longer works where it worked before gets a new number, and the revision MUST say what that peer meets, step by step, and MUST leave it able to read the manifest and to decode the refusal.

**Revision 3 is such a change.** Its fields, messages and enum values are additions ([Appendix C](#appendix-c-revision-3)). What is not an addition: at a provider that offers sign-in ([ucep-auth.md §6.1](./ucep-auth.md#61-offering-sign-in)), `PAIRING_REQUIRED`, an unpair request and a `PairRequest` without `signIn` are answered differently than revision 2 says, and a revision-2 consumer cannot use that provider ([§10.1](#101-revision-3-and-an-older-consumer)). There the in-band `commitment` also covers the DID; a revision-2 consumer is refused before its commitment is looked at. A provider of revision 3 that does not offer sign-in answers a revision-2 consumer as revision 2 says, apart from the rules for in-band pairing that hold at every provider ([Appendix C](#appendix-c-revision-3), rule 8). Where revision 2 left open what a repeated `PairRequest` is, it goes by [ucep-auth.md §5](./ucep-auth.md#5-pairing-exchange).

**Unknown enum values.** From revision 3 on, a decoder MUST NOT fail on an enum value it does not know. It reads the rest of the message, and treats the value by its field: an unknown `ErrorCode` as `INTERNAL` ([§8](#8-errors)), an unknown `PairingMode` as a mode it does not use, an unknown status as a refusal, an unknown `DidProof` format as a proof that does not verify. Decoders of revision 2 exist that fail on an unknown value and then lose the whole message: one new value in `pairingModes` would keep them from reading the manifest at all, and one new `ErrorCode` from decoding the answer. Therefore:

- Revision 3 adds no value to `PairingMode`, to `PairResponse.Status` or to `DidProof.Format`. Signing in is announced by a field of its own, `signIn`, and runs in messages of its own.
- A provider sends an `ErrorCode` that revision 3 adds only where a revision-2 consumer cannot receive it: in a `SignInResponse`, and in a `PairResponse` to a `PairRequest` that sets `signIn` ([ucep-auth.md §7](./ucep-auth.md#7-errors)).
- A later revision that adds an enum value says, in the same way, where a peer of revision 2 could receive it.

A consumer speaking revision 3 with a revision-1 (0.1) provider:

- MUST NOT send `pair`, `unpair` or `signIn` requests (the provider cannot parse them),
- MUST send `args`, not `argsJson`,
- MUST treat every command as public (0.1 has no scopes) and SHOULD warn its user that the provider performs no authorization.

A consumer speaking revision 3 with a revision-2 provider works as revision 2 says: the manifest has no `signIn`, grants belong to its PeerId, and it MUST NOT send `signIn` requests. The provider skips `signIn`, `replaceGrantId` and `replaceProof` in a `PairRequest`, so nothing is replaced there ([ucep-auth.md §5.3](./ucep-auth.md#53-pairing-again-replacing-a-grant)).

**At an address of a grant with a secret, neither of these two cases applies.** There a consumer goes by its grant, not by the manifest it is served. It sends its first sign-in request whatever `ucepVersion` and `signIn` say, and it sends no command of that extension, also none that the manifest calls public, unless `proofP` comes ([ucep-auth.md §6.3](./ucep-auth.md#63-signing-in)). A manifest is unsigned, and a peer in the provider's place could otherwise switch the proof off by serving an older one.

A provider receiving a revision-1 consumer's request answers normally; commands that require a scope fail with `PAIRING_REQUIRED`, which a 0.1 consumer shows as a plain error.

### 10.1 Revision 3 and an older consumer

What a consumer of revision 2 meets at a provider that offers sign-in for an extension, step by step. Every answer below is one that revision 2 defines, so the consumer can decode it.

1. **The manifest.** It reads the manifest as before. `ucepVersion` is `3`; a revision-2 consumer checks only that it is at least `2`, so the number alone does not stop it. `signIn` is a field it does not know and skips. `pairingModes` holds only values of revision 2.
2. **Pairing.** Its `PairRequest` does not set `signIn`. The provider answers `DENIED` with `PAIRING_DISABLED`, in the first answer and before any human is asked: with an invitation before the invitation is looked at, so that it is neither used nor counted as failed; in-band at step 1, also while a pairing window is open ([ucep-auth.md §5](./ucep-auth.md#5-pairing-exchange)). The provider SHOULD set `error` to a sentence the consumer can show its user, such as "This app needs an update before it can pair here." It never answers `GRANTED`: the consumer would hold a grant that no command of it can use.
3. **A command with a scope.** No connection of this consumer holds a session, so every such command gets `PAIRING_REQUIRED`, also when the consumer held a grant there before the provider offered sign-in. The consumer then starts a pairing and meets step 2.
4. **Unpairing.** An `UnpairRequest` gets `success = false` with `INVALID_ARGUMENTS`: it is answered only on a session ([ucep-auth.md §8](./ucep-auth.md#8-revocation-and-expiry)).
5. **Everything else** is as before: public commands, the manifest, the limits.

So an older consumer learns at once, from an answer it can read, that it cannot pair there. It does not learn why from the code alone; the `error` text and its own user interface have to say that the app needs an update.

**The order of the change** (informative): consumers learn to sign in first and keep working at providers that do not offer it; then a provider begins to offer sign-in; then each consumer pairs with it once more ([ucep-auth.md §6.1](./ucep-auth.md#61-offering-sign-in)).

## 11. Limits

Unless the extension's manifest states larger limits ([§11.1](#111-limits-stated-in-the-manifest)):

| Item | Limit |
|------|-------|
| Request message | 64 KiB |
| Response message | 1 MiB on a direct connection, or a relayed one whose data limit is at least 32 MiB; 64 KiB on a limited one ([§5.1](#51-browser-mobile-and-relayed-connections)) |
| `requestId` | 128 bytes |
| `grantId`, `signInId` | 64 characters from `[A-Za-z0-9_-]` |
| A statement with its proof ([ucep-auth.md §6.2](./ucep-auth.md#62-the-statement)) | 4 KiB |
| Manifest `icon` (`data:` URI) | 32 KiB |
| Concurrent streams per peer and protocol | 8 (providers MAY reject further streams) |

A provider MUST reject a longer length prefix before buffering the message, against the limit that applies to the connection: the default, or the limit it states.

### 11.1 Limits stated in the manifest

Some extensions need larger messages, for example one that receives the text of a long document with a request. The manifest's optional `limits` lets a provider say so:

- `limits.request`: the largest `Request` message, in bytes, the provider accepts for this extension. `limits.response`: the largest `Response` message it sends on a connection that is not limited.
- A provider MAY state values **above** the defaults. An absent `limits`, an absent or `0` field, or a value below the default means the default; a provider MUST accept at least the defaults.
- A consumer sends a request of at most `min(its own limit, the provider's stated limit)`, and at most the default when the provider states none. A consumer that has not fetched the manifest assumes the defaults. A request over that limit SHOULD fail at the consumer with `TOO_LARGE`, before anything is sent.
- A consumer reads a response of at most `min(its own limit, the provider's stated limit)`. A provider cannot know a consumer's own limit, so it SHOULD return results above the default by reference ([§7](#7-commands)), and a consumer that reads less than the provider states SHOULD treat a longer answer as `TOO_LARGE`.
- On a **limited** connection ([§5.1](#51-browser-mobile-and-relayed-connections)) the stated limits do not apply: requests and responses stay at 64 KiB in both directions. A consumer SHOULD open a direct connection before it sends a request above 64 KiB.
- A provider applies its stated limits to every peer of the extension; the limits are not negotiated per connection or per consumer.

This is backward compatible in both directions. An older provider states no `limits`, so a newer consumer talks to it with the defaults. An older consumer ignores the field (proto3 unknown fields) and keeps to the defaults, which every provider accepts. No new wire revision is needed.

## 12. Security considerations

See [SECURITY.md](./SECURITY.md) for the threat model. The essentials:

- **The secure channel proves a PeerId, and a PeerId is the address of the moment.** It tells which key is at the other end of this connection, not who that is tomorrow ([§5.2](#52-peerids-and-keys)). Anything a peer writes into a message (a DID, a label, a name) is a claim until verified as in [ucep-auth.md](./ucep-auth.md).
- **A grant is opened by two things together** where the provider offers sign-in: the DID it bound and a secret of its own, proved on every connection. A signature of the DID's key alone opens nothing, a `grantId` alone opens nothing, and the libp2p key of a consumer alone opens nothing ([SECURITY.md](./SECURITY.md#signing-in)).
- **A consumer proves its provider too.** A consumer that holds a grant with a secret sends a command of that grant's extension to an address of the grant only on a connection on which the provider proved the grant, whatever the manifest there says about its revision, `signIn` or scopes. A manifest is public and unsigned, and whoever holds a provider's libp2p key can serve one without `signIn`, or one in which every command is public ([ucep-auth.md §6.3](./ucep-auth.md#63-signing-in)).
- **Discovery is public.** Identify tells every connected peer — relays included — which extensions a node serves. libp2p registers protocol handlers per node, not per connection, so a node cannot hide an extension from some peers; it serves an extension only while it is willing to be seen offering it.
- **Results are untrusted input.** Consumers MUST validate `data` against the `resultSchema` or their own expectations and MUST NOT execute or render it unescaped.
- **Rate limiting.** Providers SHOULD limit requests per connection and per grant, pairing attempts per invitation and per pairing window ([ucep-auth.md §5](./ucep-auth.md#5-pairing-exchange)), and sign-ins as [ucep-auth.md §6.3](./ucep-auth.md#63-signing-in) says. A limit per PeerId holds only against a peer that keeps its key: a peer takes a new PeerId at will.
- **Stated limits.** A limit above the default lets any peer that can open the stream make the provider buffer that much, up to eight streams at a time ([§11](#11-limits)). A provider SHOULD state a larger limit only when it admits peers before the protocol runs, for example behind a gate of known devices, and SHOULD keep it as small as its extension needs.
- **No trust in broadcasts.** Extension claims from pubsub or any third party are hints; only identify and the manifest from the provider itself count ([§4](#4-discovery)).
- **Online checks.** Dialing a provider reveals the consumer's interest in it to the provider and to relays; consumers check only when needed and within the limits of [§4.1](#41-catalogue-and-online-status).

## 13. User interface

This section describes how a consumer presents extensions to its user. Where it uses RFC 2119 keywords, it states requirements; the layout itself is a recommendation. The Universal Connectivity chat shows the pattern: installed extensions appear as small icons in the app's UI.

### 13.1 Offers

When the catalogue learns of an extension that is neither installed nor dismissed, the consumer MAY show an **offer**: the extension's name, a short description, the provider's PeerId (shortened, e.g. `…T5jie`), and the buttons *Install* and *Dismiss*. It MUST NOT install on its own. Dismissed extension IDs SHOULD be remembered so the offer does not return on every reconnect. Offers SHOULD appear only for providers that are `online`.

### 13.2 Installed extensions

Each installed extension appears as an **icon** (the manifest's `icon`, or a placeholder until the user allows loading remote icons, see [§6](#6-manifest)) with a status marker:

| Marker | Meaning |
|--------|---------|
| online | At least one provider the extension may use is `online` |
| offline | No such provider is online; the tooltip shows `lastSeen` |
| pairing needed | The extension has commands with a scope and no grant yet, or the grant has expired |
| sign-in needed | The consumer holds a grant with a secret, and no connection to its provider is signed in: the app needs its user's key for a new statement, or the peer at the provider's address did not prove the grant ([ucep-auth.md §6.3](./ucep-auth.md#63-signing-in)). This is not "pairing needed": the grant stands, and the consumer starts no pairing by itself |
| changed | A provider serves a new version or a changed manifest ([§4.1](#41-catalogue-and-online-status)) |

"May use" means: any provider for an extension without scopes; for an extension with scopes, the provider that issued the grant, at an address at which the consumer proved it ([ucep-auth.md §6.5](./ucep-auth.md#65-knowing-the-provider)).

Opening an icon shows the extension's **detail view**: the manifest, its commands (with their scopes), and every provider with its PeerId (shortened, full ID copyable), status, `lastSeen`, and — if paired — the granted scopes and a button to unpair. For a grant with a secret the PeerId shown is the address the provider was last reached at, and the view says so; the provider is named by the manifest's name and the grant, not by the PeerId. The detail view offers *Check now* (the check of [§4.1](#41-catalogue-and-online-status)), *Pair* and *Uninstall*.

- **A consumer signs in without asking**, whenever it has a statement in its time. It asks its user only for the key that signs a new statement, for example a passkey, and says what for.
- **Unpairing** a grant with a secret needs a session ([ucep-auth.md §8](./ucep-auth.md#8-revocation-and-expiry)): the consumer signs in first, also when `expiresAt` of its own record has passed, since the two clocks can differ. When it cannot, it says why: the provider is offline, or did not prove the grant, or proved it and answered that it has expired, or the sign-in failed for another reason. It then offers to remove its own record alone, and says that the other app may still list the pairing until its user removes it there. Such a grant is never unpaired once it has expired. When the provider answered so and `expiresAt` of the consumer's own record has passed too, the consumer says that the pairing has expired and opens nothing any more, and that the other app may also remove it by itself after some time (RECOMMENDED there: 30 days). When its own record has not expired, it says of the expiry only that the provider said so ([ucep-auth.md §6.3](./ucep-auth.md#63-signing-in)).
- **A provider that did not prove the grant** is shown as such, with the address, and with what the user can do: get a new link from the other app, or pair again. The consumer does not offer the pairing as the first or only choice ([ucep-auth.md §6.3](./ucep-auth.md#63-signing-in)).
- **When the two clocks differ**, and a sign-in was refused for it, the consumer shows the provider's time beside its own.

### 13.3 Adding by PeerId

The consumer offers an input — *Add by PeerId or link* — that accepts everything listed in [§4.2](#42-adding-a-provider-by-peerid), and, where a camera is available, a QR scanner for the same content. The result is a list of the extensions the provider serves, with a checkbox each, and *Install*. If the provider is not reachable, the consumer says so and keeps the entry as `unknown`, to be checked later.

### 13.4 Sharing, on the provider side

A provider SHOULD offer a *Share* screen that shows its PeerId and a provider link ([§4.2](#42-adding-a-provider-by-peerid)) with its current relay addresses, as text with a copy button and as a QR code. Sharing reveals nothing but the PeerId and addresses. The *Invite* screen for pairing ([ucep-auth.md §3](./ucep-auth.md#3-invitation)) MUST be separate and clearly different, because an invitation grants access.

**A link that was shared goes stale.** A provider that renews its key ([§5.2](#52-peerids-and-keys)) is no longer reached through a link made before, once it has left the old key. Its *Share* screen SHOULD say until when the link shown is good, where the provider knows, and SHOULD offer the new link after a renewal. A consumer that holds a grant with a secret needs only the new link, no new pairing ([ucep-auth.md §6.5](./ucep-auth.md#65-knowing-the-provider)).

### 13.5 Pairing

For an installed extension whose commands need scopes, the consumer offers *Pair*: scan or paste an invitation ([ucep-auth.md §5.1](./ucep-auth.md#51-with-an-invitation)), or pair in-band ([§5.2](./ucep-auth.md#52-in-band-without-an-invitation)) if the provider's manifest lists `IN_BAND`. During in-band pairing, the consumer shows the six-digit code large and prominently, with the instruction to compare it with the provider's screen.

At a provider that offers sign-in:

- **Pairing again names the grant it replaces** ([ucep-auth.md §5.3](./ucep-auth.md#53-pairing-again-replacing-a-grant)). A consumer that holds a grant there and pairs again, for more scopes or a later expiry, names it, and says so to its user: "replaces the existing connection". The provider's dialog names the grant that is replaced.
- **When the provider did not prove the replacement**, the consumer keeps both records and tells its user that this is another pairing, not the old one renewed.
- **When the replacement was refused**, the consumer MAY offer to pair once more without naming a grant, and tells its user that the old pairing was not taken over and stays in the other app's list.
- **A consumer that cannot sign in** does not offer *Pair* at such a provider; it says that it needs an update. An older consumer that does not know `signIn` gets `PAIRING_DISABLED` and shows the provider's `error` text ([§10.1](#101-revision-3-and-an-older-consumer)).

## Appendix A. Differences from the 0.1 draft

The 0.1 draft is the protocol implemented in `NiKrause/js-libp2p-examples` (branch `uc-extensions-service`, `examples/js-libp2p-example-yjs-libp2p`) and in the Universal Connectivity js-peer. Revision 2:

1. adds pairing, grants and scopes (`PairRequest`, `UnpairRequest`, `ExtensionCommand.scope`, `ScopeInfo`);
2. adds `ErrorCode`;
3. adds `argsJson` and optional JSON Schemas for arguments and results;
4. adds `idempotent` and the 24-hour replay rule;
5. adds `ucepVersion` and `pairingModes` to the manifest, and in-band pairing;
6. requires the provider to always answer (no silent "ignore");
7. defines limits and SemVer matching of the protocol ID;
8. states the rules for browser, mobile and relayed connections;
9. adds the catalogue with online status, adding a provider by PeerId or provider link, and the user interface; states that discovery never uses pubsub broadcasts.

All 0.1 field numbers are unchanged.

## Appendix B. Additions within revision 2

Additions that keep the wire revision at 2, since a peer that does not know them still interoperates:

1. A relayed connection whose relay grants at least 32 MiB is not limited for the size of a response ([§5.1](#51-browser-mobile-and-relayed-connections)).
2. The manifest's optional `limits` ([§11.1](#111-limits-stated-in-the-manifest)), field 12 of `ExtensionManifest`. Backward compatible in both directions: an older provider states none and is talked to with the defaults; an older consumer ignores it and keeps to the defaults.
3. The error code `DID_REQUIRED` (30), for an extension that requires a bound DID ([ucep-auth.md §9](./ucep-auth.md#9-binding-a-did-optional)). An older provider never sends it; an older consumer handles it as `INTERNAL` ([§8](#8-errors)), unless its decoder fails on a value it does not know and loses the answer ([§10](#10-versioning-and-compatibility)).

These additions stay part of revision 3.

## Appendix C. Revision 3

Revision 3 gives grants a new base: a grant is opened by the DID it bound and a secret of its own, on every connection and on every device of the app, and no longer depends on a PeerId staying the same. It is not an entry of Appendix B, because a revision-2 consumer no longer works at a provider that offers sign-in ([§10](#10-versioning-and-compatibility), [§10.1](#101-revision-3-and-an-older-consumer)).

On the wire, all of it added, nothing renumbered:

1. `ExtensionManifest.signIn` (13): the provider offers sign-in for this extension ([§6](#6-manifest)).
2. `Request.signIn` and `Response.signIn` (5), with the messages `SignInRequest` and `SignInResponse` ([ucep-auth.md §6.3](./ucep-auth.md#63-signing-in)).
3. `PairRequest.signIn` (12), `replaceGrantId` (13) and `replaceProof` (14); `PairResponse.grantSecret` (10) and `replacedProof` (11) ([ucep-auth.md §2.1](./ucep-auth.md#21-the-grant-secret), [§5.3](./ucep-auth.md#53-pairing-again-replacing-a-grant)).
4. The error codes `SIGN_IN_FAILED` (31), `STATEMENT_REFUSED` (32), `DID_MISMATCH` (33) and `REPLACE_REFUSED` (34), sent only where a revision-2 consumer cannot receive them ([ucep-auth.md §7](./ucep-auth.md#7-errors)).
5. No value is added to `PairingMode`, `PairResponse.Status` or `DidProof.Format`.

In the rules:

1. The grant secret, the statement per PeerId, signing in, and sessions that belong to a connection ([ucep-auth.md §2.1](./ucep-auth.md#21-the-grant-secret), [§6](./ucep-auth.md#6-authorizing-commands)). A statement's proof is `WEBAUTHN` with the UV flag, or `RAW` where the extension's document allows it ([ucep-auth.md §6.2](./ucep-auth.md#62-the-statement)), and so is the DID proof of a pairing with a provider that offers sign-in ([ucep-auth.md §9](./ucep-auth.md#9-binding-a-did-optional)).
2. One kind of grant at a provider that offers sign-in: commands with a scope on sessions only; `PAIRING_REQUIRED`, unpairing and a `PairRequest` without `signIn` are answered differently there ([§10.1](#101-revision-3-and-an-older-consumer)). Every such grant binds a DID. A grant that belongs to a PeerId, at a provider that does not offer sign-in, is kept for the change-over only, and revision 4 removes it ([ucep-auth.md §6](./ucep-auth.md#6-authorizing-commands)).
3. Pairing again replaces the grant that the consumer names and proves ([ucep-auth.md §5.3](./ucep-auth.md#53-pairing-again-replacing-a-grant)). At a provider that offers sign-in, a pairing that a human approved becomes a grant, and ends the one it replaces, only when its consumer fetches it ([ucep-auth.md §2.1](./ucep-auth.md#21-the-grant-secret)).
4. Grant records may be shared among a user's devices, on both sides ([ucep-auth.md §11.1](./ucep-auth.md#111-several-devices)); `requestId` is unique per grant ([§7](#7-commands)).
5. A PeerId is the address of the moment; how often a key changes ([§5.2](#52-peerids-and-keys)).
6. A `grantId` is at most 64 characters from `[A-Za-z0-9_-]`.
7. A decoder does not fail on an enum value it does not know ([§10](#10-versioning-and-compatibility)).
8. At a provider that offers sign-in, the in-band `commitment` covers the DID beside `nonceC`: every part of the transcript that the consumer chooses is fixed before it learns `nonceP` ([ucep-auth.md §5.2](./ucep-auth.md#52-in-band-without-an-invitation)). At every provider, a pairing window allows at most 10 in-band pairings to be started; the approval of an in-band pairing closes the window and ends every other one that is pending, also one from an earlier window or for another extension; and the `scopes` of step 2 are those of step 1 in the same order.

[lifecycle]: https://github.com/libp2p/specs/blob/master/00-framework-01-spec-lifecycle.md
[identify]: https://github.com/libp2p/specs/blob/master/identify/README.md
[rfc2119]: https://www.rfc-editor.org/rfc/rfc2119
[rfc8174]: https://www.rfc-editor.org/rfc/rfc8174
[semver]: https://semver.org/spec/v2.0.0.html
[uvarint]: https://github.com/multiformats/unsigned-varint
