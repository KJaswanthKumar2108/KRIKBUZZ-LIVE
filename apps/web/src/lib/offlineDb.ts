import { openDB, type DBSchema, type IDBPDatabase } from 'idb';

export interface CachedBall {
  seq: number;
  matchId: string;
  innings: number;
  over: number;
  ballInOver: number;
  batter: string;
  bowler: string;
  runsBat: number;
  extras: number;
  totalRuns: number;
  extraType?: string;
  isLegal: boolean;
  wicket: boolean;
  wicketType?: string;
  dismissedPlayer?: string | null;
  commentary?: string | null;
  commentarySource?: string;
  committedAt?: string;
}

export interface CachedMatchSnapshot {
  matchId: string;
  matchName: string;
  lastAppliedSeq: number;
  lastSyncAt: string;
  scoreboard: {
    innings: number;
    totalRuns: number;
    wickets: number;
    legalBalls: number;
    overs: string;
    currentRunRate: number;
    target: number | null;
    striker: string;
    nonStriker: string;
    currentBowler: string;
    partnership: {
      runs: number;
      balls: number;
      batter1: string;
      batter2: string;
    };
  };
  recentBalls: CachedBall[];
}

interface KrikbuzzDbSchema extends DBSchema {
  matchSnapshots: {
    key: string;
    value: CachedMatchSnapshot;
  };
}

let dbPromise: Promise<IDBPDatabase<KrikbuzzDbSchema>> | null = null;

function getDb() {
  if (!dbPromise) {
    dbPromise = openDB<KrikbuzzDbSchema>('krikbuzz-live-offline', 1, {
      upgrade(db) {
        if (!db.objectStoreNames.contains('matchSnapshots')) {
          db.createObjectStore('matchSnapshots', { keyPath: 'matchId' });
        }
      },
    });
  }
  return dbPromise;
}

export async function saveMatchSnapshot(snapshot: CachedMatchSnapshot): Promise<void> {
  try {
    const db = await getDb();
    await db.put('matchSnapshots', snapshot);
  } catch {
    // IndexedDB may be unavailable in private browsing
  }
}

export async function loadMatchSnapshot(matchId: string): Promise<CachedMatchSnapshot | null> {
  try {
    const db = await getDb();
    return (await db.get('matchSnapshots', matchId)) ?? null;
  } catch {
    return null;
  }
}
