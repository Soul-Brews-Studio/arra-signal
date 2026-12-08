// A tiny MCP client over Streamable HTTP: initialize, then tools/list or tools/call, with the peer's token.
// arra's /mcp may answer JSON or an SSE stream; both are read. No SDK dependency (a plugin repo has none).
async function rpc(url: string, token: string, body: unknown, session?: string): Promise<{ res: Response; json: any }> {
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream', authorization: `Bearer ${token}`,
      ...(session ? { 'mcp-session-id': session, 'mcp-protocol-version': '2025-11-25' } : {}) },
    body: JSON.stringify(body),
  });
  const text = await res.text();
  if (!res.ok && res.status !== 202) throw new Error(`peer answered HTTP ${res.status}`);
  const data = text.startsWith('{') ? text : text.split('\n').filter((l) => l.startsWith('data:')).map((l) => l.slice(5)).pop() ?? '';
  return { res, json: data ? JSON.parse(data) : null };
}

async function session(url: string, token: string): Promise<string> {
  const { res } = await rpc(url, token, { jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-11-25', capabilities: {}, clientInfo: { name: 'arra-signal', version: '1' } } });
  const id = res.headers.get('mcp-session-id');
  if (!id) throw new Error('peer gave no MCP session');
  await rpc(url, token, { jsonrpc: '2.0', method: 'notifications/initialized' }, id);
  return id;
}

export interface PeerTool { name: string; description?: string; implements: string[] }

export async function peerTools(url: string, token: string): Promise<PeerTool[]> {
  const id = await session(url, token);
  const { json } = await rpc(url, token, { jsonrpc: '2.0', id: 2, method: 'tools/list', params: {} }, id);
  return (json?.result?.tools ?? []).map((t: any) => ({ name: t.name, description: t.description, implements: t._meta?.['arra/implements'] ?? [] }));
}

export async function peerCall(url: string, token: string, tool: string, args: Record<string, unknown>): Promise<{ isError: boolean; text: string }> {
  const id = await session(url, token);
  const { json } = await rpc(url, token, { jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: tool, arguments: args } }, id);
  const r = json?.result;
  return { isError: !!r?.isError || !!json?.error, text: r?.content?.[0]?.text ?? json?.error?.message ?? '' };
}
