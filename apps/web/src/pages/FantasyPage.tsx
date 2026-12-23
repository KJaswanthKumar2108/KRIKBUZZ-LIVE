import { useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import {
  Activity,
  AlertCircle,
  CheckCircle2,
  Copy,
  Edit3,
  Plus,
  Search,
  Sparkles,
  Trash2,
  Users,
  X,
} from 'lucide-react';
import {
  FANTASY_RULES_DEFAULT,
  type FantasyRole,
  type FantasyRulesConfig,
  type MatchPulseSnapshot,
} from '@krikbuzz/shared';
import { ApiError, apiFetch } from '../lib/api';
import { useAuthStore } from '../stores/authStore';
import { useMatchStore } from '../stores/matchStore';
import { EmptyState, Panel, SkeletonBlock, StatusPill } from '../components/ui';

interface FantasyPlayer {
  id: string;
  name: string;
  role: FantasyRole;
  teamName: string;
  teamShortName: string;
  dataProvenance: 'demo_simulated';
  matchInvolvement: boolean;
  trend: 'rising' | 'steady' | 'quiet' | 'unavailable';
  batting: {
    hasData: boolean;
    runs: number;
    balls: number;
    strikeRate: number | null;
    fours: number;
    sixes: number;
    recentRuns: number;
  };
  bowling: {
    hasData: boolean;
    legalBalls: number;
    overs: string;
    runsConceded: number;
    wickets: number;
    economy: number | null;
    recentWickets: number;
  };
}

interface FantasyMatchItem {
  id: string;
  name: string;
  format: string;
  status: string;
  overs: string;
  totalRuns: number | null;
  wickets: number | null;
  isDemo: boolean;
}

interface RecommendationItem {
  playerId: string;
  name: string;
  role: FantasyRole;
  teamShortName: string;
  reason: string;
  score: number;
}

interface RecommendationsResponse {
  matchId: string;
  recommendations: {
    dataSufficiency: 'sufficient' | 'insufficient';
    disclaimer: string;
    recommendedXI: RecommendationItem[];
    alternativeXI: RecommendationItem[];
    captain: { playerId: string; name: string; teamShortName: string; reason: string };
    viceCaptain: { playerId: string; name: string; teamShortName: string; reason: string };
    balanceAnalysis: {
      byRole: Record<FantasyRole, number>;
      byTeam: Record<string, number>;
      summary: string;
    };
  };
}

interface SavedFantasyTeam {
  id: string;
  matchId: string;
  name: string;
  playerIds: string[];
  captainId: string;
  viceCaptainId: string;
  ruleVersion: string;
  updatedAt: string;
}

const ROLE_LABELS: Record<FantasyRole, string> = {
  wicketkeeper: 'WK',
  batter: 'BAT',
  all_rounder: 'AR',
  bowler: 'BOWL',
};

export function FantasyPage() {
  const token = useAuthStore((s) => s.token);
  const liveScoreboard = useMatchStore((s) => s.scoreboard);
  const livePulse = useMatchStore((s) => s.matchPulse);
  const queryClient = useQueryClient();

  const [selectedMatchId, setSelectedMatchId] = useState('demo');
  const [activeTab, setActiveTab] = useState<'builder' | 'recommendations' | 'saved'>('builder');
  const [searchQuery, setSearchQuery] = useState('');
  const [roleFilter, setRoleFilter] = useState<'all' | FantasyRole>('all');
  const [teamFilter, setTeamFilter] = useState<string>('all');
  const [inspectedPlayerId, setInspectedPlayerId] = useState<string | null>(null);

  const [teamName, setTeamName] = useState('My Balanced XI');
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [captainId, setCaptainId] = useState<string>('');
  const [viceCaptainId, setViceCaptainId] = useState<string>('');
  const [editingTeamId, setEditingTeamId] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<{ tone: 'green' | 'red'; text: string } | null>(null);

  const { data: matchesData } = useQuery({
    queryKey: ['fantasy-matches'],
    queryFn: () =>
      apiFetch<{ matches: FantasyMatchItem[]; rules: FantasyRulesConfig }>('/api/fantasy/matches'),
  });

  const { data: playersData, isLoading: playersLoading } = useQuery({
    queryKey: ['fantasy-players', selectedMatchId],
    queryFn: () =>
      apiFetch<{
        players: FantasyPlayer[];
        rules: FantasyRulesConfig;
        matchPulse: MatchPulseSnapshot;
        isDemo: boolean;
      }>(`/api/fantasy/matches/${selectedMatchId}/players`),
  });

  const { data: recsData } = useQuery({
    queryKey: ['fantasy-recommendations', selectedMatchId],
    queryFn: () =>
      apiFetch<RecommendationsResponse>(`/api/fantasy/matches/${selectedMatchId}/recommendations`),
  });

  const { data: savedData } = useQuery({
    queryKey: ['fantasy-teams'],
    queryFn: () => apiFetch<{ teams: SavedFantasyTeam[] }>('/api/fantasy/teams', { token }),
    enabled: Boolean(token),
  });

  const rules = playersData?.rules ?? matchesData?.rules ?? FANTASY_RULES_DEFAULT;
  const players = playersData?.players ?? [];
  const playerMap = useMemo(() => new Map(players.map((p) => [p.id, p])), [players]);
  const teamsList = useMemo(
    () => Array.from(new Set(players.map((p) => p.teamShortName))),
    [players]
  );

  const filteredPlayers = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return players.filter((p) => {
      if (roleFilter !== 'all' && p.role !== roleFilter) return false;
      if (teamFilter !== 'all' && p.teamShortName !== teamFilter) return false;
      if (q && !p.name.toLowerCase().includes(q)) return false;
      return true;
    });
  }, [players, roleFilter, teamFilter, searchQuery]);

  // Live composition & constraint validation
  const validation = useMemo(() => {
    const byRole: Record<FantasyRole, number> = {
      wicketkeeper: 0,
      batter: 0,
      all_rounder: 0,
      bowler: 0,
    };
    const byTeam: Record<string, number> = {};
    for (const id of selectedIds) {
      const p = playerMap.get(id);
      if (!p) continue;
      byRole[p.role] += 1;
      byTeam[p.teamShortName] = (byTeam[p.teamShortName] ?? 0) + 1;
    }

    const errors: string[] = [];
    if (selectedIds.length !== rules.teamSize) {
      errors.push(`Select ${rules.teamSize - selectedIds.length} more player(s) (${selectedIds.length}/${rules.teamSize}).`);
    }
    for (const t of teamsList) {
      const cnt = byTeam[t] ?? 0;
      if (cnt > rules.maxPerTeam) errors.push(`Max ${rules.maxPerTeam} players from ${t}.`);
      if (selectedIds.length === rules.teamSize && cnt === 0) {
        errors.push(`Include at least 1 player from ${t}.`);
      }
    }
    if (byRole.wicketkeeper < rules.minWicketkeepers) {
      errors.push(`Need at least ${rules.minWicketkeepers} WK.`);
    }
    if (byRole.batter < rules.minBatters) errors.push(`Need at least ${rules.minBatters} BAT.`);
    if (byRole.all_rounder < rules.minAllRounders) {
      errors.push(`Need at least ${rules.minAllRounders} AR.`);
    }
    if (byRole.bowler < rules.minBowlers) errors.push(`Need at least ${rules.minBowlers} BOWL.`);
    if (!captainId || !selectedIds.includes(captainId)) errors.push('Select a Captain.');
    if (!viceCaptainId || !selectedIds.includes(viceCaptainId)) {
      errors.push('Select a Vice-Captain.');
    }
    if (captainId && viceCaptainId && captainId === viceCaptainId) {
      errors.push('Captain and Vice-Captain must be different.');
    }

    return { valid: errors.length === 0, errors, byRole, byTeam };
  }, [selectedIds, captainId, viceCaptainId, playerMap, rules, teamsList]);

  const togglePlayer = (id: string) => {
    setFeedback(null);
    if (selectedIds.includes(id)) {
      setSelectedIds((prev) => prev.filter((x) => x !== id));
      if (captainId === id) setCaptainId('');
      if (viceCaptainId === id) setViceCaptainId('');
    } else if (selectedIds.length < rules.teamSize) {
      setSelectedIds((prev) => [...prev, id]);
    }
  };

  const saveMutation = useMutation({
    mutationFn: async () => {
      const payload = {
        name: teamName.trim(),
        playerIds: selectedIds,
        captainId,
        viceCaptainId,
      };
      if (editingTeamId) {
        return apiFetch<{ team: SavedFantasyTeam }>(`/api/fantasy/teams/${editingTeamId}`, {
          method: 'PUT',
          token,
          body: JSON.stringify(payload),
        });
      }
      return apiFetch<{ team: SavedFantasyTeam }>('/api/fantasy/teams', {
        method: 'POST',
        token,
        body: JSON.stringify({ ...payload, matchId: selectedMatchId }),
      });
    },
    onSuccess: (res) => {
      setEditingTeamId(res.team.id);
      setFeedback({ tone: 'green', text: `Saved "${res.team.name}" to PostgreSQL.` });
      void queryClient.invalidateQueries({ queryKey: ['fantasy-teams'] });
    },
    onError: (err) => {
      setFeedback({
        tone: 'red',
        text: err instanceof ApiError ? err.message : 'Unable to save fantasy team.',
      });
    },
  });

  const deleteMutation = useMutation({
    mutationFn: (teamId: string) =>
      apiFetch(`/api/fantasy/teams/${teamId}`, { method: 'DELETE', token }),
    onSuccess: (_d, deletedId) => {
      if (editingTeamId === deletedId) setEditingTeamId(null);
      void queryClient.invalidateQueries({ queryKey: ['fantasy-teams'] });
    },
  });

  const loadXI = (ids: string[], cap: string, vc: string, name: string, editId: string | null) => {
    setSelectedIds(ids);
    setCaptainId(cap);
    setViceCaptainId(vc);
    setTeamName(name);
    setEditingTeamId(editId);
    setActiveTab('builder');
    setFeedback(null);
  };

  const pulseContext = livePulse ?? playersData?.matchPulse ?? null;
  const inspectedPlayer = inspectedPlayerId ? playerMap.get(inspectedPlayerId) ?? null : null;

  return (
    <div className="space-y-5">
      {/* Header + Match Selector + MatchPulse Context */}
      <Panel className="border-t-2 border-t-green p-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <Users className="h-5 w-5 text-green" aria-hidden="true" />
            <div>
              <h1 className="font-display text-xl font-bold text-ink-primary">
                Krikbuzz XI Studio
              </h1>
              <p className="text-xs text-ink-secondary">
                Informational fantasy team builder • Demo match stats clearly labeled
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <label htmlFor="fantasy-match-select" className="sr-only">
              Select match
            </label>
            <select
              id="fantasy-match-select"
              value={selectedMatchId}
              onChange={(e) => setSelectedMatchId(e.target.value)}
              className="rounded-lg border border-edge bg-pitch px-3 py-1.5 text-xs font-semibold text-ink-primary outline-none focus:border-green"
            >
              {(matchesData?.matches ?? [{ id: 'demo', name: 'Demo T20' }]).map((m) => (
                <option key={m.id} value={m.id}>
                  {m.name}
                </option>
              ))}
            </select>
            <StatusPill tone="amber">Simulated Data</StatusPill>
          </div>
        </div>

        {/* MatchPulse Match Context (informational, not guaranteed fantasy points) */}
        {pulseContext && (
          <Panel variant="pitch" className="mt-4 flex flex-wrap items-center justify-between gap-3 px-4 py-2.5 text-xs">
            <div className="flex flex-wrap items-center gap-3 tabular-nums">
              <span className="flex items-center gap-1.5 font-bold text-teal">
                <Activity className="h-3.5 w-3.5" aria-hidden="true" />
                MatchPulse Context
              </span>
              {liveScoreboard && (
                <span className="font-semibold text-ink-primary">
                  Inn {liveScoreboard.innings}: {liveScoreboard.totalRuns}/{liveScoreboard.wickets} ({liveScoreboard.overs} ov)
                </span>
              )}
              <span className="text-ink-secondary">{pulseContext.momentum.shiftLabel}</span>
            </div>
            <span className="text-[11px] text-ink-secondary">
              Context only — not a fantasy points guarantee
            </span>
          </Panel>
        )}

        {/* Section Tabs */}
        <div className="mt-4 flex flex-wrap gap-2 border-t border-edge pt-4" role="tablist">
          {[
            { id: 'builder', label: `Team Builder (${selectedIds.length}/${rules.teamSize})` },
            { id: 'recommendations', label: 'AI Recommendations' },
            { id: 'saved', label: `Saved Teams (${savedData?.teams.length ?? 0})` },
          ].map((tab) => (
            <button
              key={tab.id}
              type="button"
              role="tab"
              aria-selected={activeTab === tab.id}
              onClick={() => setActiveTab(tab.id as typeof activeTab)}
              className={`rounded-lg px-3.5 py-1.5 text-xs font-bold transition ${
                activeTab === tab.id
                  ? 'bg-green text-green-fg'
                  : 'border border-edge bg-pitch text-ink-secondary hover:text-ink-primary'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>
      </Panel>

      {/* TAB 1: TEAM BUILDER */}
      {activeTab === 'builder' && (
        <div className="grid gap-5 lg:grid-cols-12">
          {/* Left: Player Pool & Filters */}
          <div className="space-y-4 lg:col-span-7">
            <Panel className="p-4">
              <div className="flex flex-wrap items-center gap-2">
                <div className="relative min-w-[180px] flex-1">
                  <Search
                    className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-ink-secondary"
                    aria-hidden="true"
                  />
                  <input
                    type="text"
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    aria-label="Search players by name"
                    placeholder="Search player..."
                    className="w-full rounded-lg border border-edge bg-pitch py-2 pl-8 pr-3 text-xs text-ink-primary placeholder:text-ink-secondary/70 outline-none focus:border-green"
                  />
                </div>

                <div className="flex flex-wrap gap-1" role="group" aria-label="Role filter">
                  {(['all', 'wicketkeeper', 'batter', 'all_rounder', 'bowler'] as const).map(
                    (r) => (
                      <button
                        key={r}
                        type="button"
                        onClick={() => setRoleFilter(r)}
                        className={`rounded-md px-2.5 py-1.5 text-[11px] font-bold transition ${
                          roleFilter === r
                            ? 'bg-selected text-green'
                            : 'bg-pitch text-ink-secondary hover:text-ink-primary'
                        }`}
                      >
                        {r === 'all' ? 'All' : ROLE_LABELS[r]}
                      </button>
                    )
                  )}
                </div>

                <div className="flex gap-1" role="group" aria-label="Team filter">
                  {['all', ...teamsList].map((t) => (
                    <button
                      key={t}
                      type="button"
                      onClick={() => setTeamFilter(t)}
                      className={`rounded-md px-2.5 py-1.5 text-[11px] font-bold transition ${
                        teamFilter === t
                          ? 'bg-teal text-teal-fg'
                          : 'bg-pitch text-ink-secondary hover:text-ink-primary'
                      }`}
                    >
                      {t === 'all' ? 'Both' : t}
                    </button>
                  ))}
                </div>
              </div>

              {playersLoading ? (
                <div className="mt-4">
                  <SkeletonBlock className="h-56" />
                </div>
              ) : (
                <div className="mt-4 divide-y divide-edge">
                  {filteredPlayers.map((p) => {
                    const isSelected = selectedIds.includes(p.id);
                    const disabledAdd = !isSelected && selectedIds.length >= rules.teamSize;
                    return (
                      <div
                        key={p.id}
                        className="flex flex-wrap items-center justify-between gap-2 py-2.5 first:pt-0 last:pb-0"
                      >
                        <button
                          type="button"
                          onClick={() =>
                            setInspectedPlayerId(inspectedPlayerId === p.id ? null : p.id)
                          }
                          className="min-w-0 flex-1 text-left"
                        >
                          <div className="flex items-center gap-2">
                            <span className="truncate text-sm font-semibold text-ink-primary">
                              {p.name}
                            </span>
                            <span className="rounded border border-edge bg-pitch px-1.5 py-0.5 text-[10px] font-bold text-ink-secondary">
                              {p.teamShortName} • {ROLE_LABELS[p.role]}
                            </span>
                            {p.trend === 'rising' && (
                              <span className="text-[10px] font-bold text-green">Rising</span>
                            )}
                          </div>
                          <div className="mt-0.5 text-[11px] text-ink-secondary tabular-nums">
                            {p.batting.hasData
                              ? `Bat: ${p.batting.runs}(${p.batting.balls}) SR ${p.batting.strikeRate ?? 'Data unavailable'}`
                              : 'Bat: Data unavailable'}
                            {' • '}
                            {p.bowling.hasData
                              ? `Bowl: ${p.bowling.wickets}/${p.bowling.runsConceded} (${p.bowling.overs})`
                              : 'Bowl: Data unavailable'}
                          </div>
                        </button>

                        <button
                          type="button"
                          disabled={disabledAdd}
                          onClick={() => togglePlayer(p.id)}
                          aria-label={isSelected ? `Remove ${p.name}` : `Add ${p.name}`}
                          className={`inline-flex shrink-0 items-center gap-1 rounded-lg px-3 py-1.5 text-xs font-bold transition disabled:opacity-40 ${
                            isSelected
                              ? 'border border-red/35 bg-red/10 text-red'
                              : 'bg-green text-green-fg hover:opacity-90'
                          }`}
                        >
                          {isSelected ? (
                            <>
                              <X className="h-3.5 w-3.5" aria-hidden="true" />
                              Remove
                            </>
                          ) : (
                            <>
                              <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                              Add
                            </>
                          )}
                        </button>
                      </div>
                    );
                  })}
                </div>
              )}
            </Panel>

            {/* Player Intelligence Detail Panel */}
            {inspectedPlayer && (
              <Panel className="border-t-2 border-t-teal p-4">
                <div className="flex items-center justify-between gap-2">
                  <div>
                    <h3 className="font-display text-sm font-bold text-ink-primary">
                      {inspectedPlayer.name} — Player Intelligence
                    </h3>
                    <div className="text-[11px] text-ink-secondary">
                      {inspectedPlayer.teamName} • {inspectedPlayer.role.replace('_', ' ')} •
                      Demo/Simulated Data
                    </div>
                  </div>
                  <StatusPill tone="teal">
                    {inspectedPlayer.matchInvolvement ? 'Active in match' : 'No deliveries yet'}
                  </StatusPill>
                </div>

                <div className="mt-3 grid gap-3 sm:grid-cols-2 text-xs tabular-nums">
                  <Panel variant="pitch" className="p-3">
                    <div className="font-bold text-ink-primary">Batting</div>
                    {inspectedPlayer.batting.hasData ? (
                      <div className="mt-1 space-y-0.5 text-ink-secondary">
                        <div>
                          Runs: <strong className="text-ink-primary">{inspectedPlayer.batting.runs}</strong> ({inspectedPlayer.batting.balls}b)
                        </div>
                        <div>
                          Strike Rate:{' '}
                          <strong className="text-teal">
                            {inspectedPlayer.batting.strikeRate ?? 'Data unavailable'}
                          </strong>
                        </div>
                        <div>
                          4s / 6s: {inspectedPlayer.batting.fours} / {inspectedPlayer.batting.sixes}
                        </div>
                      </div>
                    ) : (
                      <div className="mt-1 text-ink-secondary">Data unavailable</div>
                    )}
                  </Panel>

                  <Panel variant="pitch" className="p-3">
                    <div className="font-bold text-ink-primary">Bowling</div>
                    {inspectedPlayer.bowling.hasData ? (
                      <div className="mt-1 space-y-0.5 text-ink-secondary">
                        <div>
                          Figures:{' '}
                          <strong className="text-ink-primary">
                            {inspectedPlayer.bowling.wickets}/{inspectedPlayer.bowling.runsConceded}
                          </strong>{' '}
                          ({inspectedPlayer.bowling.overs} ov)
                        </div>
                        <div>
                          Economy:{' '}
                          <strong className="text-teal">
                            {inspectedPlayer.bowling.economy ?? 'Data unavailable'}
                          </strong>
                        </div>
                      </div>
                    ) : (
                      <div className="mt-1 text-ink-secondary">Data unavailable</div>
                    )}
                  </Panel>
                </div>
              </Panel>
            )}
          </div>

          {/* Right: Selected XI, Balance, Captain/VC & Save */}
          <div className="space-y-4 lg:col-span-5">
            {/* Balance & Validation */}
            <Panel className="p-4">
              <div className="flex items-center justify-between">
                <h2 className="font-display text-sm font-bold text-ink-primary">
                  XI Composition & Rules
                </h2>
                <StatusPill tone={validation.valid ? 'green' : 'amber'} className="tabular-nums">
                  {selectedIds.length}/{rules.teamSize} Selected
                </StatusPill>
              </div>

              <div className="mt-3 grid grid-cols-4 gap-2 text-center text-xs tabular-nums">
                {(
                  [
                    ['WK', validation.byRole.wicketkeeper, rules.minWicketkeepers],
                    ['BAT', validation.byRole.batter, rules.minBatters],
                    ['AR', validation.byRole.all_rounder, rules.minAllRounders],
                    ['BOWL', validation.byRole.bowler, rules.minBowlers],
                  ] as Array<[string, number, number]>
                ).map(([label, cnt, min]) => (
                  <Panel key={label} variant="pitch" className="p-2">
                    <div className="text-[10px] font-semibold text-ink-secondary">
                      {label} ({min}+)
                    </div>
                    <div
                      className={`mt-0.5 font-display text-base font-extrabold ${
                        cnt >= min ? 'text-green' : 'text-amber'
                      }`}
                    >
                      {cnt}
                    </div>
                  </Panel>
                ))}
              </div>

              <div className="mt-3 flex items-center justify-between text-xs text-ink-secondary tabular-nums">
                {teamsList.map((t) => (
                  <span key={t}>
                    {t}: <strong className="text-ink-primary">{validation.byTeam[t] ?? 0}</strong> (max{' '}
                    {rules.maxPerTeam})
                  </span>
                ))}
              </div>

              {!validation.valid && (
                <div className="mt-3 space-y-1 rounded-xl border border-amber/35 bg-amber/10 p-3 text-xs text-amber">
                  {validation.errors.map((err, i) => (
                    <div key={i} className="flex items-start gap-1.5">
                      <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                      <span>{err}</span>
                    </div>
                  ))}
                </div>
              )}
            </Panel>

            {/* Selected XI + C / VC */}
            <Panel className="p-4">
              <h2 className="font-display text-sm font-bold text-ink-primary">
                Selected XI & Leadership
              </h2>

              {selectedIds.length === 0 ? (
                <p className="mt-3 text-xs text-ink-secondary">
                  Add players from the list or load an AI Recommended XI to start.
                </p>
              ) : (
                <div className="mt-3 divide-y divide-edge">
                  {selectedIds.map((id) => {
                    const p = playerMap.get(id);
                    if (!p) return null;
                    const isC = captainId === id;
                    const isVC = viceCaptainId === id;
                    return (
                      <div key={id} className="flex items-center justify-between gap-2 py-2 text-xs">
                        <div className="min-w-0">
                          <span className="font-semibold text-ink-primary">{p.name}</span>
                          <span className="ml-1.5 text-[10px] text-ink-secondary">
                            {p.teamShortName} • {ROLE_LABELS[p.role]}
                          </span>
                        </div>

                        <div className="flex shrink-0 items-center gap-1">
                          <button
                            type="button"
                            onClick={() => {
                              if (viceCaptainId === id) setViceCaptainId('');
                              setCaptainId(isC ? '' : id);
                            }}
                            aria-label={`Set ${p.name} as Captain`}
                            aria-pressed={isC}
                            className={`rounded px-2 py-1 text-[10px] font-extrabold transition ${
                              isC
                                ? 'bg-green text-green-fg'
                                : 'border border-edge bg-pitch text-ink-secondary hover:text-ink-primary'
                            }`}
                          >
                            C
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              if (captainId === id) setCaptainId('');
                              setViceCaptainId(isVC ? '' : id);
                            }}
                            aria-label={`Set ${p.name} as Vice-Captain`}
                            aria-pressed={isVC}
                            className={`rounded px-2 py-1 text-[10px] font-extrabold transition ${
                              isVC
                                ? 'bg-teal text-teal-fg'
                                : 'border border-edge bg-pitch text-ink-secondary hover:text-ink-primary'
                            }`}
                          >
                            VC
                          </button>
                          <button
                            type="button"
                            onClick={() => togglePlayer(id)}
                            aria-label={`Remove ${p.name}`}
                            className="rounded p-1 text-ink-secondary hover:text-red"
                          >
                            <X className="h-3.5 w-3.5" aria-hidden="true" />
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}

              {/* Save Form */}
              <div className="mt-4 space-y-3 border-t border-edge pt-4">
                <div>
                  <label htmlFor="xi-team-name" className="block text-xs font-semibold text-ink-secondary">
                    Team Name
                  </label>
                  <input
                    id="xi-team-name"
                    type="text"
                    value={teamName}
                    onChange={(e) => setTeamName(e.target.value)}
                    maxLength={60}
                    className="mt-1 w-full rounded-lg border border-edge bg-pitch px-3 py-2 text-xs text-ink-primary outline-none focus:border-green"
                  />
                </div>

                {feedback && (
                  <div
                    role="status"
                    className={`flex items-center gap-2 rounded-lg border px-3 py-2 text-xs font-medium ${
                      feedback.tone === 'green'
                        ? 'border-green/35 bg-green/10 text-green'
                        : 'border-red/35 bg-red/10 text-red'
                    }`}
                  >
                    <CheckCircle2 className="h-4 w-4 shrink-0" aria-hidden="true" />
                    <span>{feedback.text}</span>
                  </div>
                )}

                {!token ? (
                  <div className="text-xs text-ink-secondary">
                    <Link to="/login" className="font-bold text-green hover:underline">
                      Sign in
                    </Link>{' '}
                    to save your XI to your account.
                  </div>
                ) : (
                  <div className="flex flex-wrap gap-2">
                    <button
                      type="button"
                      disabled={!validation.valid || saveMutation.isPending || teamName.trim().length < 2}
                      onClick={() => saveMutation.mutate()}
                      className="flex-1 rounded-xl bg-green px-4 py-2.5 text-xs font-bold text-green-fg transition hover:opacity-90 disabled:opacity-45"
                    >
                      {saveMutation.isPending
                        ? 'Saving...'
                        : editingTeamId
                          ? 'Update Saved XI'
                          : 'Save XI Team'}
                    </button>
                    {editingTeamId && (
                      <button
                        type="button"
                        onClick={() => setEditingTeamId(null)}
                        className="rounded-xl border border-edge bg-pitch px-3 py-2.5 text-xs font-semibold text-ink-primary hover:bg-selected"
                      >
                        New Copy
                      </button>
                    )}
                  </div>
                )}
              </div>
            </Panel>
          </div>
        </div>
      )}

      {/* TAB 2: AI RECOMMENDATIONS */}
      {activeTab === 'recommendations' && recsData && (
        <div className="space-y-5">
          <Panel className="border-t-2 border-t-teal p-5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2 text-teal">
                <Sparkles className="h-5 w-5" aria-hidden="true" />
                <h2 className="font-display text-lg font-bold text-ink-primary">
                  Explainable XI Recommendations
                </h2>
              </div>
              <StatusPill
                tone={recsData.recommendations.dataSufficiency === 'sufficient' ? 'teal' : 'amber'}
              >
                {recsData.recommendations.dataSufficiency === 'sufficient'
                  ? 'Grounded in Demo Deliveries'
                  : 'Role-Based (Low Sample)'}
              </StatusPill>
            </div>
            <p className="mt-1.5 text-xs text-ink-secondary">{recsData.recommendations.disclaimer}</p>
            <p className="mt-1 text-xs font-medium text-ink-primary">
              {recsData.recommendations.balanceAnalysis.summary}
            </p>

            <div className="mt-4 grid gap-3 sm:grid-cols-2">
              <Panel variant="pitch" className="p-3.5">
                <div className="text-[11px] font-bold uppercase text-green">
                  Recommended Captain
                </div>
                <div className="mt-1 text-sm font-bold text-ink-primary">
                  {recsData.recommendations.captain.name} (
                  {recsData.recommendations.captain.teamShortName})
                </div>
                <div className="mt-0.5 text-xs text-ink-secondary">
                  {recsData.recommendations.captain.reason}
                </div>
              </Panel>

              <Panel variant="pitch" className="p-3.5">
                <div className="text-[11px] font-bold uppercase text-teal">
                  Recommended Vice-Captain
                </div>
                <div className="mt-1 text-sm font-bold text-ink-primary">
                  {recsData.recommendations.viceCaptain.name} (
                  {recsData.recommendations.viceCaptain.teamShortName})
                </div>
                <div className="mt-0.5 text-xs text-ink-secondary">
                  {recsData.recommendations.viceCaptain.reason}
                </div>
              </Panel>
            </div>
          </Panel>

          <div className="grid gap-5 lg:grid-cols-2">
            {[
              {
                title: 'Recommended Balanced XI',
                xi: recsData.recommendations.recommendedXI,
                cap: recsData.recommendations.captain.playerId,
                vc: recsData.recommendations.viceCaptain.playerId,
                defaultName: 'AI Recommended XI',
              },
              {
                title: 'Alternative Balanced XI',
                xi: recsData.recommendations.alternativeXI,
                cap: recsData.recommendations.alternativeXI[0]?.playerId ?? '',
                vc: recsData.recommendations.alternativeXI[1]?.playerId ?? '',
                defaultName: 'Alternative XI',
              },
            ].map((block) => (
              <Panel key={block.title} className="p-5">
                <div className="flex items-center justify-between gap-2">
                  <h3 className="font-display text-base font-bold text-ink-primary">
                    {block.title}
                  </h3>
                  <button
                    type="button"
                    onClick={() =>
                      loadXI(
                        block.xi.map((x) => x.playerId),
                        block.cap,
                        block.vc,
                        block.defaultName,
                        null
                      )
                    }
                    className="rounded-lg bg-green px-3 py-1.5 text-xs font-bold text-green-fg hover:opacity-90"
                  >
                    Load into Builder
                  </button>
                </div>

                <div className="mt-3 divide-y divide-edge">
                  {block.xi.map((p) => (
                    <div key={p.playerId} className="py-2">
                      <div className="flex items-center justify-between text-xs">
                        <span className="font-semibold text-ink-primary">
                          {p.name}{' '}
                          <span className="text-ink-secondary">
                            ({p.teamShortName} • {ROLE_LABELS[p.role]})
                          </span>
                        </span>
                        <span className="font-mono text-[11px] text-teal tabular-nums">
                          idx {p.score}
                        </span>
                      </div>
                      <div className="mt-0.5 text-[11px] text-ink-secondary">{p.reason}</div>
                    </div>
                  ))}
                </div>
              </Panel>
            ))}
          </div>
        </div>
      )}

      {/* TAB 3: SAVED TEAMS */}
      {activeTab === 'saved' && (
        <Panel className="p-5">
          {!token ? (
            <EmptyState
              icon={<Users className="h-5 w-5" />}
              title="Sign in to manage saved XIs"
              description="Authenticated fans can save, reopen, duplicate, edit, and delete fantasy XI teams."
              action={
                <Link
                  to="/login"
                  className="inline-flex rounded-xl bg-green px-4 py-2 text-xs font-bold text-green-fg"
                >
                  Sign In
                </Link>
              }
            />
          ) : !savedData?.teams.length ? (
            <EmptyState
              icon={<Users className="h-5 w-5" />}
              title="No saved teams yet"
              description="Build a valid 11-player XI in the Team Builder or load an AI recommendation."
            />
          ) : (
            <div className="space-y-3">
              {savedData.teams.map((t) => {
                const capName = playerMap.get(t.captainId)?.name ?? t.captainId;
                const vcName = playerMap.get(t.viceCaptainId)?.name ?? t.viceCaptainId;
                return (
                  <Panel
                    key={t.id}
                    variant="pitch"
                    className="flex flex-wrap items-center justify-between gap-3 p-4"
                  >
                    <div>
                      <div className="font-display text-sm font-bold text-ink-primary">
                        {t.name}
                      </div>
                      <div className="mt-0.5 text-xs text-ink-secondary">
                        Match: {t.matchId} • C: <strong className="text-green">{capName}</strong> •
                        VC: <strong className="text-teal">{vcName}</strong>
                      </div>
                    </div>

                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() =>
                          loadXI(t.playerIds, t.captainId, t.viceCaptainId, t.name, t.id)
                        }
                        className="inline-flex items-center gap-1 rounded-lg border border-edge bg-card px-2.5 py-1.5 text-xs font-semibold text-ink-primary hover:bg-selected"
                      >
                        <Edit3 className="h-3.5 w-3.5 text-green" aria-hidden="true" />
                        Edit
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          loadXI(
                            t.playerIds,
                            t.captainId,
                            t.viceCaptainId,
                            `${t.name} (Copy)`,
                            null
                          )
                        }
                        className="inline-flex items-center gap-1 rounded-lg border border-edge bg-card px-2.5 py-1.5 text-xs font-semibold text-ink-primary hover:bg-selected"
                      >
                        <Copy className="h-3.5 w-3.5 text-teal" aria-hidden="true" />
                        Duplicate
                      </button>
                      <button
                        type="button"
                        disabled={deleteMutation.isPending}
                        onClick={() => deleteMutation.mutate(t.id)}
                        aria-label={`Delete ${t.name}`}
                        className="inline-flex items-center gap-1 rounded-lg border border-red/35 bg-red/10 px-2.5 py-1.5 text-xs font-semibold text-red hover:opacity-85"
                      >
                        <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                      </button>
                    </div>
                  </Panel>
                );
              })}
            </div>
          )}
        </Panel>
      )}
    </div>
  );
}
