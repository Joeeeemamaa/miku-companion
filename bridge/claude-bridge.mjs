// =====================================================================
//  CLAUDE BRIDGE — lets the companion talk to Claude through your own
//  Claude Code login (no API key). It is a tiny OpenAI-compatible server:
//  the app's "Claude (bridge)" provider posts to it, and it runs
//  `claude -p` with the character's system prompt and streams the reply back.
//
//    node bridge/claude-bridge.mjs            (or double-click start-claude-bridge.bat)
//    env: PORT=8787  CLAUDE_BIN=<path to claude / claude.exe>  CLAUDE_MODEL=sonnet
//
//  Every exchange is appended to bridge/bridge-log.jsonl so the replies can be reviewed.
//  Only listens on localhost. No dependencies.
// =====================================================================
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn, execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const PORT = +process.env.PORT || 8787;
const DEFAULT_MODEL = process.env.CLAUDE_MODEL || 'sonnet';
const here = path.dirname(fileURLToPath(import.meta.url));
const LOG = path.join(here, 'bridge-log.jsonl');
// run from an empty folder so no project CLAUDE.md / settings leak into the character
const WORK = fs.mkdtempSync(path.join(os.tmpdir(), 'miku-bridge-'));

/** the npm shim is claude.cmd, which can't take multi-line arguments safely: run the real exe */
function findClaude() {
  if (process.env.CLAUDE_BIN) return process.env.CLAUDE_BIN;
  if (process.platform !== 'win32') return 'claude';
  try {
    const shim = execFileSync('where', ['claude.cmd'], { encoding: 'utf8' }).split(/\r?\n/)[0].trim();
    const exe = path.join(path.dirname(shim), 'node_modules', '@anthropic-ai', 'claude-code', 'bin', 'claude.exe');
    if (fs.existsSync(exe)) return exe;
  } catch { /* fall through */ }
  return 'claude';
}
const CLAUDE = findClaude();

const send = (res, code, obj) => { res.writeHead(code, { 'content-type': 'application/json' }); res.end(JSON.stringify(obj)); };
const text = (m) => (typeof m.content === 'string' ? m.content : (m.content || []).map((p) => p.text || '').join(''));

/** the app sends [system, ...history]; claude -p takes the system prompt as a flag and one prompt on stdin */
function toPrompt(messages) {
  const system = messages.filter((m) => m.role === 'system').map(text).join('\n\n');
  const turns = messages.filter((m) => m.role !== 'system');
  const last = turns.filter((m) => m.role === 'user').pop();
  const prompt = turns.length <= 1
    ? text(last || { content: '' })
    : `Conversation so far (you are "You"):\n\n${turns.map((m) => `${m.role === 'user' ? 'User' : 'You'}: ${text(m)}`).join('\n\n')}\n\nWrite only your next reply to the last User message, in character and in the tag format.`;
  return { system, prompt, lastUser: last ? text(last) : '' };
}

function runClaude({ system, prompt, model }, onDelta, signal) {
  return new Promise((resolve, reject) => {
    const args = ['-p', '--output-format', 'stream-json', '--verbose', '--include-partial-messages', '--no-session-persistence',
      '--tools', '', '--disable-slash-commands', '--setting-sources', '', '--strict-mcp-config', '--model', model];
    if (system) args.push('--system-prompt', system);
    const child = spawn(CLAUDE, args, { cwd: WORK, stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true });
    let buf = '', full = '', streamed = false, err = '', final = null;
    signal.addEventListener('abort', () => child.kill());
    child.stdout.on('data', (d) => {
      buf += d;
      let i;
      while ((i = buf.indexOf('\n')) >= 0) {
        const line = buf.slice(0, i).trim(); buf = buf.slice(i + 1);
        if (!line) continue;
        let j; try { j = JSON.parse(line); } catch { continue; }
        const ev = j.type === 'stream_event' ? j.event : null;
        if (ev?.type === 'content_block_delta' && ev.delta?.type === 'text_delta') { streamed = true; full += ev.delta.text; onDelta(ev.delta.text); }
        if (j.type === 'result') final = j;
      }
    });
    child.stderr.on('data', (d) => (err += d));
    child.on('error', reject);
    child.on('close', (code) => {
      if (final && !streamed && typeof final.result === 'string') { full = final.result; onDelta(full); }
      if (final?.is_error) return reject(new Error(final.result || 'Claude returned an error'));
      if (code !== 0 && !full) return reject(new Error((err || `claude exited with code ${code}`).trim().slice(0, 400)));
      resolve(full);
    });
    child.stdin.end(prompt);
  });
}

http.createServer(async (req, res) => {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Headers', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  if (req.method === 'OPTIONS') { res.writeHead(204); return res.end(); }
  const url = req.url.split('?')[0].replace(/\/+$/, '');
  if (req.method === 'GET' && (url === '/v1/models' || url === '/models')) {
    return send(res, 200, { object: 'list', data: ['sonnet', 'opus', 'haiku'].map((id) => ({ id, object: 'model' })) });
  }
  if (req.method === 'GET' && (url === '' || url === '/health')) return send(res, 200, { ok: true, claude: CLAUDE });
  if (req.method !== 'POST' || !/\/chat\/completions$/.test(url)) return send(res, 404, { error: { message: 'not found' } });

  let body = '';
  for await (const d of req) body += d;
  let j; try { j = JSON.parse(body); } catch { return send(res, 400, { error: { message: 'bad json' } }); }
  const model = j.model && !/^(local-model|llama|gpt)/i.test(j.model) ? j.model : DEFAULT_MODEL;
  const { system, prompt, lastUser } = toPrompt(j.messages || []);
  const t0 = Date.now();
  const ac = new AbortController();
  res.on('close', () => { if (!res.writableEnded) ac.abort(); });
  const id = 'chatcmpl-' + Math.random().toString(36).slice(2);
  const chunk = (delta, finish = null) => `data: ${JSON.stringify({ id, object: 'chat.completion.chunk', model, choices: [{ index: 0, delta, finish_reason: finish }] })}\n\n`;
  console.log(`> ${model}  "${lastUser.slice(0, 70)}"`);

  try {
    let reply;
    if (j.stream) {
      res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache', connection: 'keep-alive' });
      res.write(chunk({ role: 'assistant' }));
      reply = await runClaude({ system, prompt, model }, (t) => res.write(chunk({ content: t })), ac.signal);
      res.write(chunk({}, 'stop')); res.end('data: [DONE]\n\n');
    } else {
      reply = await runClaude({ system, prompt, model }, () => {}, ac.signal);
      send(res, 200, { id, object: 'chat.completion', model, choices: [{ index: 0, message: { role: 'assistant', content: reply }, finish_reason: 'stop' }] });
    }
    console.log(`< ${Date.now() - t0} ms  ${reply.replace(/\s+/g, ' ').slice(0, 110)}`);
    fs.appendFileSync(LOG, JSON.stringify({ time: new Date().toISOString(), model, ms: Date.now() - t0, systemChars: system.length, user: lastUser, reply }) + '\n');
  } catch (e) {
    console.log(`! ${e.message}`);
    if (!res.headersSent) send(res, 502, { error: { message: e.message } });
    else { res.write(chunk({ content: `\n[bridge error: ${e.message}]` }, 'stop')); res.end('data: [DONE]\n\n'); }
  }
}).on('error', (e) => {
  if (e.code === 'EADDRINUSE') console.log(`\nThe Claude bridge is already running on port ${PORT}: nothing to do, you can close this window.\n(To restart it, close the other bridge window first.)`);
  else console.error(e);
}).listen(PORT, '127.0.0.1', () => console.log(`Claude bridge on http://localhost:${PORT}/v1  (claude: ${CLAUDE}, default model: ${DEFAULT_MODEL})`));
