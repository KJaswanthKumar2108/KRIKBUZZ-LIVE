import fs from 'node:fs';
import path from 'node:path';
import WebSocket from 'ws';

const API_URL = (process.env.API_URL || 'http://localhost:3001').replace(/\/$/, '');
const WS_URL = (process.env.WS_URL || API_URL.replace(/^http/, 'ws')).replace(/\/$/, '');
const CLIENT_COUNT = Number(process.env.LOAD_CLIENTS || 50);
const DURATION_MS = Number(process.env.LOAD_DURATION_MS || 12000);

function percentile(sorted, p) {
  if (sorted.length === 0) return 0;
  const idx = Math.min(sorted.length - 1, Math.floor((p / 100) * sorted.length));
  return sorted[idx];
}

async function runLoadTest() {
  const health = await fetch(`${API_URL}/api/health`);
  if (!health.ok) {
    throw new Error(`API health check failed at ${API_URL}/api/health`);
  }

  const matchRes = await fetch(`${API_URL}/api/matches/demo`);
  const matchData = await matchRes.json();
  const startSeq = matchData?.scoreboard?.lastSeq ?? 0;

  const clients = [];
  const latencies = [];
  const steadyStateLatencies = [];
  const startedAt = Date.now();
  let duplicateCount = 0;
  let missingCount = 0;

  console.log(`Connecting ${CLIENT_COUNT} WebSocket clients to ${WS_URL}/ws?matchId=demo&since=${startSeq}`);

  for (let i = 0; i < CLIENT_COUNT; i++) {
    const ws = new WebSocket(`${WS_URL}/ws?matchId=demo&since=${startSeq}`);
    const state = {
      id: i,
      ws,
      seqs: [],
      seen: new Set(),
      lastSeq: startSeq,
    };

    ws.on('message', (raw) => {
      try {
        const msg = JSON.parse(raw.toString());
        if (msg.type === 'ball') {
          if (state.seen.has(msg.seq)) {
            duplicateCount += 1;
            return;
          }
          if (state.lastSeq > startSeq && msg.seq !== state.lastSeq + 1) {
            missingCount += Math.max(0, msg.seq - state.lastSeq - 1);
          }
          state.seen.add(msg.seq);
          state.seqs.push(msg.seq);
          state.lastSeq = msg.seq;

          if (msg.ball?.committedAt) {
            const now = Date.now();
            const lat = Math.max(0, now - new Date(msg.ball.committedAt).getTime());
            latencies.push(lat);
            if (now - startedAt > 2000) {
              steadyStateLatencies.push(lat);
            }
          }
        }
      } catch {
        // ignore
      }
    });

    clients.push(state);
  }

  await new Promise((r) => setTimeout(r, DURATION_MS / 2));

  // Disconnect 10 clients and reconnect them with their lastSeq to test replay under load
  const reconnectTargets = clients.slice(0, 10);
  for (const c of reconnectTargets) {
    c.ws.close();
  }

  await new Promise((r) => setTimeout(r, 3500));

  for (const c of reconnectTargets) {
    const ws2 = new WebSocket(`${WS_URL}/ws?matchId=demo&since=${c.lastSeq}`);
    c.ws = ws2;
    ws2.on('message', (raw) => {
      try {
        const msg = JSON.parse(raw.toString());
        if (msg.type === 'ball') {
          if (c.seen.has(msg.seq)) {
            duplicateCount += 1;
            return;
          }
          if (msg.seq !== c.lastSeq + 1) {
            missingCount += Math.max(0, msg.seq - c.lastSeq - 1);
          }
          c.seen.add(msg.seq);
          c.seqs.push(msg.seq);
          c.lastSeq = msg.seq;
        }
      } catch {
        // ignore
      }
    });
  }

  await new Promise((r) => setTimeout(r, DURATION_MS / 2));

  for (const c of clients) {
    c.ws.close();
  }

  const sortedLatencies = [...latencies].sort((a, b) => a - b);
  const sortedSteadyLatencies = [...steadyStateLatencies].sort((a, b) => a - b);
  const report = {
    timestamp: new Date().toISOString(),
    clientCount: CLIENT_COUNT,
    durationMs: DURATION_MS,
    startSeq,
    totalBallEventsReceived: latencies.length,
    steadyStateEventsReceived: steadyStateLatencies.length,
    duplicateCount,
    missingCount,
    reconnectReplayVerified: reconnectTargets.every((c) => c.seqs.length > 0),
    latencyMs: {
      p50: percentile(sortedLatencies, 50),
      p95: percentile(sortedLatencies, 95),
      p99: percentile(sortedLatencies, 99),
      max: sortedLatencies[sortedLatencies.length - 1] ?? 0,
    },
    steadyStateLatencyMs: {
      p50: percentile(sortedSteadyLatencies, 50),
      p95: percentile(sortedSteadyLatencies, 95),
      p99: percentile(sortedSteadyLatencies, 99),
      max: sortedSteadyLatencies[sortedSteadyLatencies.length - 1] ?? 0,
    },
  };

  const outPath = path.resolve(process.cwd(), 'tests/load/report.json');
  fs.writeFileSync(outPath, JSON.stringify(report, null, 2));
  console.log('Load test report written to', outPath);
  console.log(JSON.stringify(report, null, 2));

  if (duplicateCount > 0 || missingCount > 0) {
    process.exitCode = 1;
  }
}

runLoadTest().catch((err) => {
  console.error('Load test failed:', err);
  process.exit(1);
});
