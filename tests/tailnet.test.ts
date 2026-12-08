// Tailnet first: who this machine is on the tailnet, and the HTTPS /mcp `tailscale serve` already publishes for arra.
import { expect, test } from 'bun:test';
import { resetTailnet, servedPort, tailnet } from '../src/tailnet.ts';

const status = { BackendState: 'Running', Self: { DNSName: 'm5.example.ts.net.', TailscaleIPs: ['100.64.0.5'] } };
const serve = { Web: { 'm5.example.ts.net:443': { Handlers: { '/': { Proxy: 'http://127.0.0.1:8080' } } },
  'm5.example.ts.net:47790': { Handlers: { '/': { Proxy: 'http://127.0.0.1:47790' } } } } };

test('servedPort finds the HTTPS port that proxies to arra, and nothing for another port', () => {
  expect(servedPort(serve, 47790)).toBe('47790');
  expect(servedPort(serve, 47778)).toBeNull();
  expect(servedPort(null, 47790)).toBeNull();
});

test('tailnet(): name, short name, address and the served /mcp; null when tailscale is not running', () => {
  resetTailnet();
  expect(tailnet(47790, (a) => (a[0] === 'status' ? status : serve))).toEqual({ name: 'm5.example.ts.net', short: 'm5', ip: '100.64.0.5', mcpUrl: 'https://m5.example.ts.net:47790/mcp' });
  resetTailnet();
  expect(tailnet(47778, (a) => (a[0] === 'status' ? status : serve))?.mcpUrl).toBeUndefined();
  resetTailnet();
  expect(tailnet(47790, () => ({ ...status, BackendState: 'Stopped' }))).toBeNull();
  resetTailnet();
});
