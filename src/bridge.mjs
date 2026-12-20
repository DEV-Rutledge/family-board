// Runs inside Claude Desktop (or any assistant that starts local tools) and
// passes messages to your Family Board. No dependencies. It talks to one
// address only: the board address you typed in.
import { createInterface } from 'node:readline';

const key = (process.env.FAMILY_BOARD_KEY || '').trim();
let url;
try {
  url = new URL('/mcp', process.env.FAMILY_BOARD_URL);
  if (!/^https?:$/.test(url.protocol) || !key) throw new Error('missing');
} catch {
  console.error('Family Board: set the board address (like http://localhost:3000) and an assistant key from Settings.');
  process.exit(1);
}

const write = (message) => process.stdout.write(`${JSON.stringify(message)}\n`);
let protocol = null;

async function pass(message) {
  const wantsReply = message.id !== undefined && message.method;
  const fail = (text) => { if (wantsReply) write({ jsonrpc: '2.0', id: message.id, error: { code: -32000, message: text } }); };
  try {
    const res = await fetch(url, {
      method: 'POST', body: JSON.stringify(message), redirect: 'error', signal: AbortSignal.timeout(30000),
      headers: {
        Authorization: `Bearer ${key}`, 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream',
        ...(protocol && { 'MCP-Protocol-Version': protocol }),
      },
    });
    if (res.status === 401) return fail('Family Board refused the key. Make a new one in Settings and update this extension.');
    if (!res.ok) return fail(`Family Board answered with an error (${res.status}).`);
    const body = await res.text();
    if (!body) return undefined;
    const reply = JSON.parse(body);
    if (message.method === 'initialize') protocol = reply.result?.protocolVersion ?? null;
    return write(reply);
  } catch {
    return fail(`Can't reach Family Board at ${url.origin}. Is it running?`);
  }
}

for await (const line of createInterface({ input: process.stdin })) {
  if (!line.trim()) continue;
  let message;
  try { message = JSON.parse(line); } catch { continue; }
  // The handshake has to finish first; after that, calls can overlap.
  if (message.method === 'initialize') await pass(message); else pass(message);
}
