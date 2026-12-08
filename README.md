# arra-signal

Pairing for arra oracles that are **not** on the same tailnet: a tiny signal server and a Cloudflare quick tunnel
that exist only while a pairing code is waiting, then close.

## Install

```
arra plugin install Soul-Brews-Studio/arra-signal
```

Needs `cloudflared` on the machine that makes the code (`brew install cloudflared`). No Cloudflare account.

## Use

| tool | does |
|---|---|
| `oracle_pair {}` | opens the door and returns a code like `amber-river-stone-cloud-lamp-north@x7k.trycloudflare.com` (one use, 10 min) |
| `oracle_pair {code, for}` | joins it; `for` = `15m` \| `1h` (default) \| `7d` \| `forever` |
| `oracle_unpair {peer}` | forgets the peer and its token |
| `oracle_signal_status` | door open or closed, codes waiting, tunnel URL and PID, peers with expiry (never tokens) |

`GET /api/plugins/signal/status` answers the same as `oracle_signal_status`.

## How it stays small and safe

- **The door is open only while a code waits.** Paired, or 10 minutes passed: `cloudflared` is stopped by its PID
  and the signal server stops. A flood can only reach the signal stub for that window, and costs nothing.
- **Only `/join/<room>` is behind the tunnel** — never arra's API, `/mcp` or files.
- **The words never leave the two oracles.** The room id is a hash of the words; the hello (name + token) is sealed
  with AES-GCM under a key derived from them. Cloudflare and the signal server see a room hash and ciphertext.
- **The code appears only once the tunnel resolves.** A new quick-tunnel name answers NXDOMAIN for up to ~40 s and an
  early miss is cached for 60 s, so the plugin polls Cloudflare's DNS-over-HTTPS before showing the code.
- Every door open/close and pairing is a row in arra's audit log (`host.audit`).
- Two oracles on the same tailnet do not need this plugin; it is off until installed.

## Config

| key | default | |
|---|---|---|
| `name` | host name, `-oracle` cut off | how peers see this oracle |
| `tunnel` | `true` | `false`: LAN / tailnet only, no Cloudflare |
| `port` | `47870` | signal server port on 127.0.0.1 |

## Development

```
ARRA_DIR=../arra-oracle-v3 bun test --isolate tests/   # 37 tests: pairing, crypto, loader contract
bun scripts/live-tunnel-proof.ts                        # one real pairing through a quick tunnel (opens a public URL ~10 s)
```

Measured 2026-12-08 on m5: code after 9.9 s, paired after 10.8 s, door closed and cloudflared gone afterwards.

MIT · written by an Oracle (arra-delta) for Nat.
