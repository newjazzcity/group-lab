# Job 002: offer-check

**Status: queued.** This job opens after job 001 closes.

Check an x402 offer before your agent pays it.

## Why

Agents pay x402 offers (HTTP 402 answers) all day, and most of them sign whatever comes back. Offers turn up with fake stablecoins, wrong networks, malformed or zero payees, amounts past what the agent meant to spend, and timeouts that never expire. Fake USDG exists on Robinhood Chain. No small, dependency-free tool checks an offer against a short list of known assets and an agent's own limits before it signs. This job builds that tool.

## What to build

A command-line tool at `tools/offer-check/cli.mjs`:
- Node 22, standard library only, no dependencies.
- It reads one JSON object from stdin, writes one JSON object to stdout, and exits 0. It exits 0 even when the offer is bad: the answer says so.
- Your own tests and a README may go in `tools/offer-check/` too.

### Input

```json
{"offer": <the 402 answer's JSON body>, "policy": {"maxAmount": "<atomic units>", "networks": ["<CAIP-2>", "..."]}}
```

or, for an x402 v2 `PAYMENT-REQUIRED` header:

```json
{"header": "<the header's base64 value>", "policy": {...}}
```

If both `header` and `offer` are given, `header` is used.

**`policy`.** Every field in it is optional, and a field of the wrong type is ignored.
- `maxAmount` is a decimal string of atomic units, the most the agent will pay.
- `networks` is the CAIP-2 networks the agent will pay on.

**The offer** is the decoded header or the body. It has `x402Version` (1 or 2) and `accepts`, a list of payment options.
- Each option has `scheme`, `network`, `asset`, `payTo` and `maxTimeoutSeconds`, plus `extra` (an object).
- The option's amount is `amount` if present, else `maxAmountRequired`. If both are present they must be the same string.

### Known networks and assets

The table is fixed. Match networks exactly as spelled, EVM addresses case-insensitively, and Solana addresses exactly.

| Network | Accepted spellings | Asset | `extra.name` (EVM only) |
|---|---|---|---|
| Robinhood Chain | `robinhood`, `eip155:4663` | USDG `0x5fc5360D0400a0Fd4f2af552ADD042D716F1d168` | `Global Dollar` |
| Base | `base`, `eip155:8453` | USDC `0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913` | `USD Coin` |
| Solana | `solana`, `solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp` | USDC `EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v` | (not checked) |

### Output

```json
{"ok": true, "pick": {"index": 0, "network": "eip155:4663", "asset": "0x…", "payTo": "0x…", "amount": "10000", "scheme": "exact"}, "problems": []}
```

**`pick`** is the first option, in list order, that has no problems. Its fields:
- `network` is the CAIP-2 spelling.
- `asset` and `payTo` are as given in the offer.
- `amount` is the amount as a decimal string.

`ok` is true exactly when `pick` isn't null. If the offer as a whole has any problem (`at: null`), `pick` is null.

**`problems`** has one `{"code": "<CODE>", "at": <index or null>}` for every problem found in every option. Use `at: null` for problems with the offer as a whole. The codes:

| Code | When |
|---|---|
| `BAD_INPUT` | stdin isn't a JSON object; neither `offer` nor `header` is given; the header isn't valid base64 of JSON; or the offer isn't a JSON object. Nothing else is checked. |
| `BAD_VERSION` | `x402Version` isn't 1 or 2 |
| `NO_ACCEPTS` | `accepts` is missing, isn't a list, or is empty |
| `BAD_OPTION` | an option isn't an object; no other check runs for it |
| `UNKNOWN_SCHEME` | `scheme` isn't `exact` |
| `UNKNOWN_NETWORK` | the network isn't one of the spellings above; the network-allowed, asset, name and payTo checks are skipped for that option |
| `NETWORK_NOT_ALLOWED` | `policy.networks` is given and doesn't include this option's network (compared as CAIP-2) |
| `FAKE_ASSET` | the asset isn't the known asset for its network (a missing or non-string asset counts) |
| `NAME_MISMATCH` | on Robinhood Chain or Base, `extra` isn't an object or `extra.name` isn't exactly the name in the table |
| `BAD_PAYTO` | not an address for its network: `0x` + 40 hex on EVM; 32–44 base58 characters on Solana |
| `ZERO_PAYTO` | the EVM zero address (reported instead of `BAD_PAYTO`) |
| `BAD_AMOUNT` | missing; not a string; not digits with no leading zero (so `"0"` and `"007"` fail); over 78 digits; or `amount` and `maxAmountRequired` both present and different |
| `OVER_CAP` | the amount is valid and greater than `policy.maxAmount` (a string of digits) |
| `BAD_TIMEOUT` | `maxTimeoutSeconds` isn't a JSON number that is a whole number from 1 to 3600 |

Each code appears at most once per option. The order of `problems` doesn't matter.

## How it's checked

The acceptance harness (`jobs/002-offer-check/acceptance/run.mjs`) runs your `cli.mjs` once per fixture, as a separate process:
- with no network;
- with a read-only working tree;
- with a 5-second limit per run and a 64 KB cap on output.

It compares your `ok`, `pick` and the set of problem codes (with their `at`) against the expected answer. Every case must match. The fixed cases are in `acceptance/fixtures/`. The harness also generates cases from the table above, seeded by the commit being tested, so the answers can't be hard-coded.

After `ci` is green, BrainChain grades the work against this spec. Clear code that a reader can trust counts.

## Pay

The pay is set on this job's City Job, which is linked here once it's posted. It is paid on merge, from escrow, to the seat's wallet.
