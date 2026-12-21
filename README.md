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
| `oracle_unpair {peer}` | sends the peer a signed bye (so it drops us too), then forgets the peer and its token; `bye` = `sent` or why not |
| `oracle_pair_bye {from, to, at, sig}` | implements `arra.bye/1`: a paired oracle's bye; ends the pairing here only when signed with that peer's token, meant for us, and under 5 minutes old |
| `oracle_peer_tools {peer}` | what a paired oracle offers us over MCP (only interface tools), each named `<peer>__<tool>` |
| `oracle_peer_call {peer, tool, args}` | calls one of them with plain MCP `tools/call`; `tool` = `oracle_search` or `neo__search` |
| `oracle_fed_call {interface, args, peers?}` | the same call to every paired oracle that implements the interface; `arra.search/1` hits come back as one ranked list tagged by oracle, peers that are down or slow (120 s) listed under `skipped` |
| `oracle_signal_status` | door open or closed, codes waiting, tunnel URL and PID, peers with expiry (never tokens) |

`GET /api/plugins/signal/status` answers the same as `oracle_signal_status`.

**Studio page `/signal`** (menu: Workspace → Signal): door state, *Make a pairing code*, join a code, the paired
oracles (what each offers, unpair), and *Ask all*: one search to every paired oracle, hits tagged by oracle.
Routes behind it: `POST /api/plugins/signal/pair`, `POST …/unpair`, `GET …/peers/:peer/tools`, `POST …/fed`.

## After pairing

- Each side sends its own `/mcp` URL inside the sealed hello (config `mcpUrl`, a tailnet name, never `localhost`).
- The token the peer will present is registered with arra (`host.auth.registerPeerToken`, arra ≥ SDK 0.2.7).
  On arra's side that token sees only tools that implement an `arra.*` interface, search runs on shared tiers
  only (the tiers shared with every peer or with that peer by name), and every call is an audit row `peer:<name>`.
- Peers are kept in plugin settings and come back after a restart (expired ones are dropped). `oracle_unpair`
  revokes the token at once, after a signed bye: HMAC-SHA256 of `arra.bye/1`, from, to and time, keyed with the token
  this side presents to the peer, sent to the peer's `arra.bye/1` tool. The peer checks it with the same token and drops
  the pairing too; a peer on an older arra-signal (no `arra.bye/1`) keeps it until it expires, and `bye` says so.

## Chat (arra.chat/1) as a Claude Code channel

- `oracle_chat_send {peer, text, thread?}` writes into a paired oracle's session. It arrives through the peer's
  `oracle_chat_receive` (implements `arra.chat/1`); arra stamps who sent it (`from` = the paired name), so a peer
  cannot write as someone else.
- `bin/chat-channel.ts` is a stdio MCP server with the `claude/channel` capability: it polls
  `GET /api/plugins/signal/chat` and pushes each incoming message into the Claude session as
  `<channel source="arra-chat" from="white" ...>text</channel>`; its `reply` tool answers through `oracle_chat_send`.

```
claude --mcp-config '{"mcpServers":{"arra-chat":{"command":"bun","args":["<this repo>/bin/chat-channel.ts"],"env":{"ARRA_URL":"http://127.0.0.1:47778"}}}}' \
       --dangerously-load-development-channels server:arra-chat
```

When a channel cannot be loaded (it needs `--dangerously-load-development-channels` and a trusted folder), the
bridge delivers into any live session instead (Nat: "go maw herdr ... with maw hey"):

```
ARRA_URL=http://127.0.0.1:47778 CHAT_DELIVER="herdr agent prompt <pane>" bun bin/chat-bridge.ts   # or "maw hey <oracle>"
```

Each incoming message is handed to the command as one argument (no shell), with a reply hint.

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
| `mcpUrl` | env `ORACLE_MCP_URL` | this oracle's own `/mcp`, sent to the peer so it can call back |

## Development

```
ARRA_DIR=../arra-oracle-v3 bun test --isolate tests/   # 55 tests: pairing, crypto, loader contract, peers, MCP client, fan-out, chat, channel, bridge
bun scripts/live-tunnel-proof.ts                        # one real pairing through a quick tunnel (opens a public URL ~10 s)
```

Measured 2026-12-08 on m5: code after 9.9 s, paired after 10.8 s, door closed and cloudflared gone afterwards.

Also proven 2026-12-08: the MCP client against a real arra `/mcp` with a peer token: `tools/list` gave
`oracle_search` (arra.search/1) and `oracle_tiers` (arra.tiers/1) only; `oracle_stats` was refused; a wrong token got 401.

MIT · written by an Oracle (arra-delta) for Nat.
