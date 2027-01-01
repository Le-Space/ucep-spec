# UCEP: Universal Connectivity Extension Protocol

[![Sponsor](https://img.shields.io/github/sponsors/Le-Space?label=Sponsor&logo=githubsponsors&color=EA4AAA)](https://github.com/sponsors/Le-Space)

UCEP lets a libp2p peer offer **extensions** — small services with named commands — that any other peer can discover and call, with no registry or server in between. It is written for browser-to-browser and mobile-to-mobile peers, connected over WebRTC or through a circuit relay. Discovery rides on libp2p identify; every call is one request and one response on a short-lived stream; commands that change state or reveal data require a **grant** obtained by pairing.

**Status: Working Draft, wire revision 3.** Expect changes; feedback is welcome as issues and pull requests.

## Documents

| Document | Content |
|----------|---------|
| [ucep.md](./ucep.md) | Core protocol: protocol IDs, discovery through identify, catalogue and online status, adding providers by PeerId, framing, manifest, commands, errors, versioning, limits, user interface |
| [ucep-auth.md](./ucep-auth.md) | Pairing (invitation by QR code, or in-band over libp2p), grants, scopes, signing in to a grant on every connection, revocation, DID binding |
| [messages.proto](./messages.proto) | Wire messages (proto3), compatible with the 0.1 draft |
| [extensions/](./extensions/) | Specified extensions: [`invoice`](./extensions/invoice.md), [`contacts`](./extensions/contacts.md) |
| [test-vectors/](./test-vectors/) | Deterministic vectors for the pairing proof, for signing in, and for the form templates and the `add` command of `contacts`, with their generators |
| [SECURITY.md](./SECURITY.md) | Threat model |

## Implementations

| Implementation | Role | Revision |
|----------------|------|----------|
| [js-libp2p-examples: yjs-libp2p spreadsheet](https://github.com/NiKrause/js-libp2p-examples/tree/uc-extensions-service/examples/js-libp2p-example-yjs-libp2p) | Provider (`sheet`) | 0.1 |
| [Universal Connectivity js-peer](https://github.com/NiKrause/universal-connectivity) | Consumer | 0.1 |
| [@le-space/ucep](https://github.com/Le-Space/ucep-js) | Reference library: provider and consumer, both pairing modes, DID binding; passes the test vectors | 0.2 |
| Invoice PWA (Le-Space) | Provider (`invoice`) | planned, 0.2 |
| Belege (Le-Space) | Consumer (`invoice`) | planned, 0.2 |
| [deContact](https://github.com/NiKrause/deContact) | Provider (`contacts`) | planned, 0.2 |

To list an implementation, open a pull request that adds it to this table.

## Building the PDF

```bash
./build/pdf.sh
```

Needs `pandoc` and Google Chrome or Chromium. Writes `build/ucep-spec.pdf`.

## License

- The specification text (all `.md` files) is licensed under [Creative Commons Attribution 4.0 International](./LICENSE-CC-BY-4.0) (CC-BY-4.0): use, adapt and redistribute it, also commercially, with attribution to "Le-Space contributors, UCEP" and a link to this repository.
- Code — [`messages.proto`](./messages.proto), [`test-vectors/`](./test-vectors/) and [`build/`](./build/) — is licensed under the [MIT License](./LICENSE-MIT), so implementations can copy it without friction.
