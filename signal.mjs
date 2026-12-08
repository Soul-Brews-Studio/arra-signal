// The Signal page: is the pairing door open, make or join a code, the paired oracles (unpair, what they offer),
// and one search sent to all of them. Talks only to this plugin's routes through host.fetchJson.
const CSS = `.sg{padding:0;max-width:880px;margin:0;font:14px/1.45 system-ui,sans-serif}.sg h3{margin:20px 0 6px;font-size:12px;opacity:.65;text-transform:uppercase;letter-spacing:.04em}
.sg .row{display:flex;gap:12px;align-items:baseline;padding:7px 0;border-bottom:1px solid rgba(127,127,127,.22)}.sg .k{width:120px;opacity:.65;flex:none}.sg .v{flex:1;word-break:break-all}
.sg form{display:flex;flex-wrap:wrap;gap:8px;margin:6px 0}.sg input,.sg select,.sg button{font:inherit;padding:5px 9px;border:1px solid rgba(127,127,127,.45);border-radius:6px;background:transparent;color:inherit}
.sg input{flex:1;min-width:220px}.sg button{cursor:pointer}.sg .code{font:15px ui-monospace,monospace;padding:10px;border:1px dashed rgba(127,127,127,.6);border-radius:8px;margin:8px 0;user-select:all}
.sg .btns{display:flex;gap:8px;flex-wrap:wrap}.sg .err{color:#e5534b;margin:8px 0}.sg .dim{opacity:.6}.sg .pill{font-size:11px;padding:1px 7px;border-radius:9px;border:1px solid currentColor;opacity:.8}
.sg .tag{font:12px ui-monospace,monospace;opacity:.7;width:90px;flex:none}.sg pre{white-space:pre-wrap;font:12px ui-monospace,monospace;opacity:.85;margin:4px 0}`;

function el(tag, props = {}, ...kids) { const n = Object.assign(document.createElement(tag), props); n.append(...kids.filter((k) => k != null)); return n; }
const when = (ms) => (ms === null ? 'forever' : new Date(ms).toLocaleString());

export default {
  name: 'signal',
  // Studio calls mount(el, ctx) (frontend/src/plugins/PluginBundle.tsx); ctx.el is the same box.
  mount(box, ctx) {
    const host = ctx.host;
    let disposed = false;
    const root = el('div', { className: 'sg' });
    const style = el('style', { textContent: CSS });
    const msg = el('div', { className: 'err' });
    const door = el('div'), codeBox = el('div'), peers = el('div'), out = el('div');
    box.append(style, root);

    const post = (path, body) => host.fetchJson(path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
    const fail = (what, e) => { msg.textContent = `${what}: ${e?.message ?? e}`; };

    const makeCode = async (via) => {
      msg.textContent = ''; make.disabled = true; viaTunnel.disabled = true;
      codeBox.replaceChildren(el('div', { className: 'dim', textContent: via === 'tunnel' ? 'opening a Cloudflare tunnel (~10 s to resolve)…' : 'opening the door…' }));
      try {
        const r = await post('/api/plugins/signal/pair', via ? { via } : {});
        if (r.ok === false) throw new Error(r.error);
        const how = r.via === 'tailnet' ? 'over the tailnet (the other oracle must be on it)' : r.via === 'tunnel' ? 'through a Cloudflare tunnel' : 'on this machine only';
        codeBox.replaceChildren(el('div', { className: 'code', textContent: r.code }), el('div', { className: 'dim', textContent: `${how} · give the whole code to the other oracle · one use · until ${when(r.expires_at)}` }));
        poll();
      } catch (e) { codeBox.replaceChildren(); fail('Could not make a code', e); } finally { make.disabled = false; viaTunnel.disabled = false; }
    };
    const make = el('button', { textContent: 'Make a pairing code', onclick: () => makeCode() });
    const viaTunnel = el('button', { className: 'dim', textContent: 'via Cloudflare tunnel instead', title: 'for an oracle outside the tailnet', onclick: () => makeCode('tunnel') });

    const join = el('form', {}, el('input', { name: 'code', placeholder: 'their code: six-words@host', required: true }),
      el('select', { name: 'for' }, ...['1h', '15m', '7d', 'forever'].map((v) => el('option', { value: v, textContent: v }))), el('button', { type: 'submit', textContent: 'Join' }));
    join.onsubmit = async (ev) => {
      ev.preventDefault(); msg.textContent = '';
      try { const r = await post('/api/plugins/signal/pair', Object.fromEntries(new FormData(join))); if (r.ok === false) throw new Error(r.error); join.reset(); load(); }
      catch (e) { fail('Could not join', e); }
    };

    const ask = el('form', {}, el('input', { name: 'q', placeholder: 'search every paired oracle (arra.search/1)', required: true }), el('button', { type: 'submit', textContent: 'Ask all' }));
    ask.onsubmit = async (ev) => {
      ev.preventDefault(); msg.textContent = ''; out.replaceChildren(el('div', { className: 'dim', textContent: 'asking…' }));
      try {
        const r = await post('/api/plugins/signal/fed', { interface: 'arra.search/1', args: { query: new FormData(ask).get('q'), limit: 10 } });
        if (r.ok === false) throw new Error(r.error);
        out.replaceChildren(el('div', { className: 'dim', textContent: `${r.hits.length} hits from ${r.asked - r.skipped.length} of ${r.asked} oracles` }),
          ...r.hits.map((h) => el('div', { className: 'row' }, el('span', { className: 'tag', textContent: h.oracle }), el('span', { className: 'v', textContent: h.title ?? h.source_file ?? h.id }))),
          ...r.skipped.map((s) => el('div', { className: 'row dim' }, el('span', { className: 'tag', textContent: s.peer }), el('span', { className: 'v', textContent: `skipped: ${s.why}` }))));
      } catch (e) { out.replaceChildren(); fail('The search failed', e); }
    };

    const showTools = async (name, box) => {
      box.replaceChildren(el('div', { className: 'dim', textContent: 'asking…' }));
      try { const r = await host.fetchJson(`/api/plugins/signal/peers/${encodeURIComponent(name)}/tools`); if (r.ok === false) throw new Error(r.error);
        box.replaceChildren(...r.tools.map((t) => el('pre', { textContent: `${t.as}  ${t.implements.join(' ')}` })));
      } catch (e) { box.replaceChildren(el('div', { className: 'err', textContent: String(e?.message ?? e) })); }
    };
    const unpair = async (name) => { if (!confirm(`Unpair ${name}? Its token stops working at once.`)) return; try { await post('/api/plugins/signal/unpair', { peer: name }); load(); } catch (e) { fail('Could not unpair', e); } };

    root.append(el('h3', { textContent: 'Door' }), door, el('h3', { textContent: 'Pair' }), el('div', { className: 'btns' }, make, viaTunnel), codeBox, join,
      el('h3', { textContent: 'Paired oracles' }), peers, el('h3', { textContent: 'Ask them all' }), ask, out, msg);

    let timer = null;
    function poll() { clearTimeout(timer); timer = setTimeout(async () => { await load(); if (!disposed && door.dataset.open === '1') poll(); }, 3000); }

    async function load() {
      try {
        const s = await host.fetchJson('/api/plugins/signal/status');
        if (disposed) return;
        host.title({ title: 'Signal', meta: `${s.peers.length} paired · door ${s.door}` });
        door.dataset.open = s.door === 'open' ? '1' : '0';
        door.replaceChildren(...[el('div', { className: 'row' }, el('span', { className: 'k', textContent: 'door' }), el('span', { className: 'v' }, el('span', { className: 'pill', textContent: s.door }))),
          s.url ? el('div', { className: 'row' }, el('span', { className: 'k', textContent: 'url' }), el('span', { className: 'v', textContent: s.url })) : null,
          el('div', { className: 'row' }, el('span', { className: 'k', textContent: 'codes waiting' }), el('span', { className: 'v', textContent: String(s.codes_waiting) }))].filter(Boolean));
        if (s.door === 'closed' && s.codes_waiting === 0 && codeBox.querySelector('.code')) codeBox.replaceChildren(el('div', { className: 'dim', textContent: 'paired — the door closed.' }));
        peers.replaceChildren(...(s.peers.length === 0 ? [el('div', { className: 'dim', textContent: 'No oracle paired yet.' })] : s.peers.map((p) => {
          const box = el('div');
          return el('div', {}, el('div', { className: 'row' }, el('span', { className: 'k', textContent: p.name }),
            el('span', { className: 'v dim', textContent: `until ${when(p.expires_at)}${p.callable ? '' : ' · sent no MCP address'}` }),
            p.callable ? el('button', { textContent: 'What it offers', onclick: () => showTools(p.name, box) }) : null,
            el('button', { textContent: 'Unpair', onclick: () => unpair(p.name) })), box);
        })));
      } catch (e) { fail('Could not read the door', e); }
    }
    load();
    return { dispose() { disposed = true; clearTimeout(timer); style.remove(); root.remove(); } };
  },
};
