# Security model

This document lists what UCEP protects against, what it does not, and which rule of the spec covers each threat. Report vulnerabilities in the spec or in a reference implementation privately through GitHub security advisories of this repository, not in a public issue.

## Assets

- The provider's data and the actions it performs on behalf of its user (e.g. documents issued in the user's name).
- The consumer's data sent as command arguments.
- Invitation secrets and grants.
- Grant secrets, and the statements a DID's key signs for a PeerId (auth §2.1, §6.2).

## Assumptions

- libp2p's secure channel (Noise, or TLS) authenticates the PeerIds at both ends and encrypts the stream, also on browser-to-browser WebRTC and through circuit relays. Relays see only encrypted traffic.
- Peers are browsers or mobile apps, connected directly over WebRTC or through a circuit relay v2 relay (ucep §5.1).
- A libp2p private key is only known to its device. A PeerId is the address of the moment: nothing may depend on it staying the same (ucep §5.2).
- A grant's secret is known only to its provider and to the devices of the consumer's user that share its record (auth §11.1).
- The key of a DID signs what its user's apps ask for. With a passkey, every page under its relying party ID may ask.
- The human has both apps at hand: they scan the invitation's QR code or copy it between apps on the same device, or compare the in-band code on both screens. Invitations sent by e-mail or messenger are out of scope (auth §12.1).

## Threats

| # | Threat | Mitigation | Spec |
|---|--------|------------|------|
| T1 | An arbitrary peer on the network calls a command that creates or reads data. | Commands with a scope require a grant: the grant of the session that the connection signed in to, or, at a provider that does not offer sign-in, the grant of the authenticated PeerId. | auth §6 |
| T2 | A peer claims another identity in a message field. | Identity comes only from the connection: its authenticated PeerId, and the session it signed in to. A command names no grant. A DID in a message counts only after it is verified; at a provider that does not offer sign-in it is attribution only. | auth §6, §9 |
| T3 | An attacker observes or guesses an invitation. | 256-bit secret, short expiry, single use, at most 5 failed attempts. The secret itself is never sent over the network. | auth §3, §5 |
| T4 | A captured `PairRequest` is replayed by another peer. | The proof covers both PeerIds; the provider takes the consumer's PeerId from the connection. | auth §4 |
| T5 | A replayed `PairRequest` asks for broader scopes. | The proof covers the sorted scopes; the provider only grants scopes that the invitation offered. | auth §4, §5 |
| T6 | QR-code swap: the attacker replaces the provider's QR code with their own, so the consumer pairs with the attacker and sends it data. | The consumer shows the provider's label and PeerId; in confirmation mode both sides show the same SAS. The human compares them. | auth §4, §5 |
| T7 | A stolen consumer device keeps using its grant. | The provider lists grants with their last use and last sign-in and can revoke them; grants may expire. At a provider that offers sign-in the device also needs the means to sign with the DID's key; a device with a synced passkey has them ([Left open](#left-open)). | auth §8, §11.1 |
| T8 | A consumer retries after a dropped stream and a document is created twice. | Idempotent commands with a 24-hour `requestId` replay window. Among devices of a provider that share a grant, as far as their store has synced (auth §11.1). | ucep §7 |
| T9 | A provider returns hostile content (script in `data`, giant icon). | Results and manifests are untrusted: consumers validate, escape and enforce size limits. | ucep §6, §11, §12 |
| T10 | Resource exhaustion through many or large requests. | Length-prefix check before buffering, timeouts, stream and rate limits; limits above the defaults only for peers admitted before the protocol. | ucep §5, §11, §12 |
| T11 | Identify reveals which extensions a node serves. | Accepted: discovery is public by design, to relays too. | ucep §4, §12 |
| T12 | Unsolicited in-band pairing requests flood the provider's screen. | In-band requests only during a pairing window the human opened; one pending request per peer, at most 3 in total. | auth §5.2 |
| T13 | An attacker races the legitimate consumer in-band and tries to show the same code. | Commit and reveal: neither side can steer the code; a forged match has probability 10⁻⁶ per visible, rate-limited attempt. | auth §5.2 |
| T14 | The provider's human approves an in-band request without comparing codes. | Approval requires showing, RECOMMENDED typing, the code; the window closes after the first grant. | auth §5.2 |
| T15 | A relay observes who pairs and talks with whom. | Accepted for this revision: relays see metadata, not content. Prefer direct WebRTC; use relays you operate. A consumer may take a new PeerId on every start, so a relay cannot link its visits by the PeerId; it still sees network addresses. | ucep §5.1, §5.2 |
| T16 | A document fetched by CID leaks through a public IPFS gateway. | Scoped results are fetched from the provider over Bitswap only, never published to gateways. | ucep §7 |
| T17 | A peer broadcasts false claims about extensions (its own or another peer's), or floods a pubsub topic with announcements. | UCEP has no broadcast announcements; only identify and the manifest from the provider itself count. | ucep §4 |
| T18 | A stale catalogue shows a provider as online, or a consumer probes providers constantly. | Status only from live connections and identify; checks on demand, at most once per minute, with backoff. | ucep §4.1 |
| T19 | A shared provider link is mistaken for an invitation, or an invitation is shared as if it were a provider link. | Different URIs (`web+ucep:peer` vs `web+ucep:pair`); separate *Share* and *Invite* screens. | ucep §4.2, §13.4 |
| T20 | A peer that knows a `grantId`, which may be shown and logged, uses or probes the grant. | A first request needs `proofA`, made with the grant's secret. Every failure before `proofC` gets one answer, in the same time, also for a `grantId` the provider does not hold; `RATE_LIMITED` before that is for the connection and says nothing about a grant. Unpairing needs a session of that grant. | auth §6.3, §8 |
| T21 | A sign-in is replayed: on another connection, at another provider, or later. | The proofs cover both PeerIds, which each side takes from the connection. `proofP` and `proofC` also cover a fresh nonce of each side. `proofA` covers the consumer's only: it can be shown again between the same two PeerIds, and opens nothing. A pending sign-in belongs to its connection, is used once and lasts at most 2 minutes. | auth §6.3 |
| T22 | Somebody obtains a signature of the DID's key or a whole statement: another page under the passkey's relying party ID, a server that chose the challenge, a provider that was shown one. | A statement alone opens nothing. A sign-in also takes the grant's secret, and the statement names the PeerId whose key the connection proved. | auth §6.2 |
| T23 | A grant secret is copied: from the consumer's shared store, a backup, a log. | The secret alone opens nothing at the provider: a session also takes a statement of the grant's DID for the connection's PeerId. Its holder can pose as the provider to that consumer; see [the table below](#signing-in). | auth §6.3, §6.5 |
| T24 | A peer at the provider's address poses as the provider: it holds a stolen or left libp2p key, or a link went stale. | The consumer checks `proofP` on every connection to an address of its grant before it sends its DID, a statement or any command of the grant's extension, whatever the manifest there says about its revision, `signIn` or scopes. After a refusal it starts no pairing by itself. | auth §6.3 |
| T25 | Downgrade: a consumer, or a peer in the provider's place, tries to get or use a grant of the old kind, which a PeerId opens. | A provider that offers sign-in keeps no grant of a PeerId, refuses a `PairRequest` without `signIn`, and never opens a grant with a secret by a PeerId. A consumer that holds a secret does not go by the manifest it is served at an address of its grant: not by one without `signIn`, not by one of an older revision, not by one in which every command is public. | auth §2.1, §6.1, §6.3 |
| T26 | A consumer is made to give up its true grant by a `GRANTED` from another peer, or one app takes the place of another app under the same DID. | Only the grant that is named and proved with its secret is replaced, by a pairing that binds the same DID, in front of the provider's human; the provider proves the replacement back. That proof holds against a peer without the old secret. Against one that holds it, what counts is where a grant may be named: in-band only at the PeerId it was paired at, elsewhere through an invitation (auth §5.3). | auth §5.3 |
| T27 | A revoked or replaced grant is used again. | Revoking ends all its sessions and pending sign-ins at once. Its secret opens nothing afterwards, also when it stays in the history of a store that only appends. | auth §8, §11.1 |
| T28 | An older consumer pairs at a provider that offers sign-in and is then locked out for good, or cannot read the manifest or the refusal. | No new value in `pairingModes`. The refusal is `PAIRING_DISABLED`, a code of revision 2, in the first answer. The new error codes go only to consumers that showed revision 3. | ucep §10, §10.1 |
| T29 | Sign-in requests flood a provider, or push the real consumer out. | Failures count per connection before `proofC` and per grant after it; pending sign-ins and sessions are bounded per grant. A holder of the secret can still slow the real consumer down ([table below](#signing-in)). | auth §6.3, §6.4 |
| T30 | A provider tells a false time, so that the consumer signs a statement for a later day. | The provider says its time with a refused statement; the consumer shows it to its user, signs by its own clock only, and never signs a statement whose issue is later than its clock. | auth §6.2, §6.3 |
| T31 | A peer that holds a consumer's libp2p key and learned an `invitationId` or a `pairingId` asks for the `GRANTED` of that pairing again, to get the new secret. | A repeat must equal the granted request in every field but its timestamp, so it carries the pairing's proof or its nonce. It is answered for 2 minutes after the grant, and no longer once the grant is signed in to, revoked or replaced. | auth §2.1 |

## Signing in

At a provider that offers sign-in a grant is opened by two things together: the DID it bound and a secret of its own (auth §2.1). The table says what somebody gets who holds less, or more. Rows are cited by their letter.

| | Somebody holds | They get |
|---|---|---|
| A | a signature of the DID's key for a PeerId of theirs, that is a statement | nothing |
| B | a `grantId` | nothing |
| C | the grant secret | no session at the provider (what else a grant record holds is under "Left open"). Its holder can pose as the provider to the consumer wherever the consumer is led to dial it, stays in the consumer's record as one of the grant's addresses, and then receives the consumer's DID, statement and commands, and answers them. A consumer names a grant in-band only at the PeerId it was paired at: otherwise such a peer could answer a replacement and take the true record's place (auth §5.3). With the consumer's libp2p key as well, the statement it is sent opens the grant for that statement's time (row D). It can tell at any PeerId which peer is the provider. While it keeps asking it can keep the consumer's sign-ins from completing, and it can spend the grant's limits |
| D | the secret and a statement for a PeerId whose key they hold | the grant for that statement's time, at most 24 hours, on the day the statement names. In that time it can also unpair, which ends the grant and what the provider kept for it for good |
| E | the secret and the means to sign with the DID's key | the grant, from anywhere, until it is revoked or expires. Only the list of grants shows it. It can pair again in the old grant's place, in front of the provider's human, and shut the real app out |
| F | the libp2p key of a consumer | at a provider that offers sign-in, nothing: no session without the secret and a statement. At one that does not, the grant, as in revision 2; that kind of grant is kept for the change-over only (auth §6) |
| G | the libp2p key of a provider whose link is shown to others | its address: first pairings, and who asks when. A renewal moves those who get the new link; every older copy of the link keeps leading to whoever holds the old key, after the app has left it. It opens no grant, and a consumer that holds a grant there sends it no command of that extension, since it cannot make `proofP`. It learns which `grantId` asks and when, across the consumer's PeerIds |
| H | a copy of such an app's storage: its libp2p key, its grant secrets and a statement in its time | the app's grants at other providers until the statement ends. To every consumer paired with the app it is the app, at the app's own address (row J), until each of them has paired again. After the statement ends, the secrets remain |
| I | the libp2p keys of a consumer and of its provider, and a place on the path between them | every session the two open through it. It passes the sign-in on, and then reads and changes commands and answers. A pairing that runs through it also hands it the new secret. Nothing binds a sign-in to the channel under it |
| J | the provider's store of grants | being the provider to every consumer of those grants, and keeping their sign-ins at the real provider from completing; a sign-in nowhere |

- **Both in one hand.** Where an app derives its sealing keys and its DID's key from one passkey or one root, which is the usual way today, the two things that open a grant are one for whoever holds that root. The secret then still keeps apart two apps under one DID, and keeps out whoever got only a signature. Against whoever holds that root it adds nothing. Both rest on that passkey or root, and with a passkey on every page that may ask it (its relying party ID).
- **One secret, both directions.** Whoever reads the consumer's copy of the secret can pose as the provider to that consumer; that is row C. The consumer's copy is the more exposed one, since it may lie in a shared store. Such a reader also reads what the app keeps in that store. A key of the provider's own per grant would take this away (auth §6.5, §12.3). It can be added later, and a consumer pairs once more to get it.
- **Is the person there?** A statement shows that the DID's key signed for this PeerId at some time before the statement's end. Its `WEBAUTHN` proof must carry the UV flag (auth §6.2). With a passkey a verified person was therefore there once per statement, at a time the provider cannot know; a touch alone makes no statement, and neither does an authenticator in the hands of somebody who lacks its PIN. The flag is the authenticator's word, signed with the key. A provider cannot tell a passkey from a key that an app holds, and whoever holds the DID's private key can set any flag: the rule binds the consumer's app and its user's authenticator, and proves nothing to the provider. With a `RAW` statement, which counts only where the extension's document allows it, nobody need have been there at all.
- **A downgrade finds nothing to fall back to.** A provider that offers sign-in holds no grant that a PeerId opens (T25). A manifest of an older revision, or one in which every command is public, changes nothing either: at an address of a grant with a secret the consumer sends no command of that extension before `proofP` (auth §6.3). What remains is a peer at the provider's address that serves a manifest without `signIn` and offers to pair: that is a first pairing with a stranger, which the consumer does not start by itself and which its user has to walk through (T24, row G).
- **Relays** see the PeerId of an app that only asks for as long as that app keeps it: one start, or one statement's time. They see that of a provider whose link is shown for some weeks. They still see network addresses and who dials whom.
- **Somebody who is no longer to see an app** loses what the old PeerId told them when the app leaves the old key: up to 7 days after the next renewal (ucep §5.2). The relay in the old link and the extensions the app serves still narrow the search to the peers that serve them there.

### Left open

- **A revocation or a replacement waits for the sync.** A provider that shares its grants learns of a revocation or a replacement made on another device only when the store has synced. Until then that device still answers, and whoever can hold the sync back, a relay for one, can make that last.
- **Revoking ends half of a secret.** A revoked or replaced grant's secret opens nothing at the provider. A consumer that still holds the record keeps taking whoever holds that secret for its provider, since no answer it can trust tells it of the revocation. That ends only when the consumer drops the record: after it paired again, or when its user removes the integration.
- **A replacement can fail half way.** A consumer that does not receive the `GRANTED` of a replacement in the 2 minutes in which it is repeated has lost the old grant and not got the new one (auth §5.3). A relay that sees only the sizes and times of streams can bring that about.
- **Pairing again after a copy rests on the invitation.** `replacedProof` is made with the secret it retires, so it is no proof against a holder of that secret. What keeps such a peer out is where a grant may be named: in-band only at the PeerId it was paired at, elsewhere through an invitation at the PeerId the provider's own screen names (auth §5.3). After a provider renewed its key, a pairing that takes the old grant's place therefore needs an invitation. A proof of the provider under the invitation's secret would close this for invitations; revision 3 has none.
- **A holder of the secret can push pending sign-ins out.** Pending sign-ins are bounded per grant, and the oldest goes. That is how a holder of the secret alone keeps the real consumer's sign-ins from completing (row C).
- **Request ids before the sync.** A repeated command that reaches another device of the provider before the first execution has synced there runs twice (auth §11.1).
- **A revocation looks like a wrong peer.** A consumer whose grant was revoked gets the same answer as from a peer that is not its provider. It tells its user that the app at this address did not prove the grant, and cannot say which of the two happened.
- **What renewal costs.** A link that was handed over or published no longer reaches the app after the next renewal, and reaches whoever else holds the old key. A consumer that got its link by hand is cut off until its user is handed a new one. An installed extension without a grant cannot follow.
- **Where a PeerId still has to stay the same:** from a link's making to the first contact, for the minutes of a pairing, for as long as a consumer wants to use one statement, and at a provider that does not offer sign-in. The last is the one place where a grant depends on it; that kind of grant is kept for the change-over only and ends with a later revision (auth §6).
- **The key has to live somewhere, again.** A provider whose link is shown keeps a libp2p key on its device for weeks. The 30 days are a SHOULD, and nothing tells its user that a key was copied.
- **A lost or removed device keeps both.** It keeps the secret, and with a synced passkey the means to sign. Nothing ends that but revoking each grant at each provider and pairing again.
- **A statement is evidence.** It is signed and can be checked by anyone. Every provider that received one can show others that this DID used this PeerId in that time.
- **What is kept for a reload.** A consumer that keeps a key and its statement for a reload keeps its grant secrets readable beside them. Whoever copies that storage holds the grants until the statement ends, and the secrets after it.
- **Two assertions around a pairing.** A pairing gives no session, and a statement is not the proof of a pairing. A consumer whose DID is a passkey is therefore asked once for the binding (auth §9) and once more for its first statement.
- **A pairing does not show that its DID can sign in.** The DID proof of a pairing needs the UP flag only (auth §9), a statement the UV flag. A provider refuses at the pairing only a `RAW` proof where no `RAW` statement is allowed. A consumer whose passkey does not verify its user can still pair, and then cannot sign in; it is left to the consumer to find that out first (auth §6.4).
- **Nothing binds a sign-in to the channel under it.** That is row I. A proof over the channel itself would end it, if the transports gave a value to prove over.
- **Two devices that pair at the same time**, before their store has synced, each get a grant. One of them is then left over.
- **One provider that does not offer sign-in.** A consumer that holds one grant at such a provider keeps one libp2p key for all its providers, or runs a second node for that one.
- **A grant record can hold more than the secret.** In `contacts` it holds the mailbox key, which adds cards under the grant's mark without a sign-in and without the DID.
- **A renewal tells when.** A provider that renews its key after somebody was removed tells everybody who gets the new link, by the time it appears, that something changed then.
- **A provider's shared memory keeps times.** A provider that shares request ids writes into its shared store when each command ran, and in a store that only appends that stays.
- **An older consumer is told little.** It gets `PAIRING_DISABLED` and a text; the code alone does not say that the app needs an update (ucep §10.1).
- **The cost is not measured.** Every new connection signs in with two requests, and relayed connections are short and carry little (auth §6.4).

### How this was checked

The design behind revision 3 was read three times by independent reviewers before it was written down. The text of the specification was read twice more after it was written: once as a whole, and once for what was changed after that read. What those reads found is worked into the rules, or stands in the lists above. The corrections made after the last read were not read afresh. The proofs were checked by reasoning, not with a tool for protocol analysis. When this section was written, nothing of revision 3 was built.

## Not covered

- A compromised provider or consumer device.
- A human who pairs with the wrong app despite the label and the SAS.
- Delegating grants to third apps. Planned with capability tokens, see auth §12.2. Using a grant from a new device needs no token: see auth §11.1.
- Everything under [Left open](#left-open).
- Remote invitations by e-mail or messenger, and authorization by e-mail address. See auth §12.1.
