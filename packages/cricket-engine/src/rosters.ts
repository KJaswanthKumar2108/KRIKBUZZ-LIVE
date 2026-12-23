import type { FantasyRole } from '@krikbuzz/shared';

export interface DemoPlayerProfile {
  id: string;
  name: string;
  role: FantasyRole;
  teamName: string;
  teamShortName: string;
}

export interface DemoTeam {
  name: string;
  shortName: string;
  players: string[];
  bowlers: string[];
  roles: Record<string, FantasyRole>;
}

export function toPlayerId(shortName: string, playerName: string): string {
  return `${shortName.toLowerCase()}-${playerName.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')}`;
}

export const TEAM_A: DemoTeam = {
  name: 'Mumbai Mavericks',
  shortName: 'MUM',
  players: [
    'Aarav Sharma',
    'Rohan Verma',
    'Vikram Nair',
    'Karan Malhotra',
    'Devansh Patel',
    'Siddharth Rao',
    'Arjun Mehta',
    'Pranav Kulkarni',
    'Nikhil Joshi',
    'Harshvardhan Gill',
    'Tushar Deshmukh',
  ],
  bowlers: [
    'Tushar Deshmukh',
    'Harshvardhan Gill',
    'Nikhil Joshi',
    'Pranav Kulkarni',
    'Arjun Mehta',
  ],
  roles: {
    'Aarav Sharma': 'batter',
    'Rohan Verma': 'batter',
    'Vikram Nair': 'wicketkeeper',
    'Karan Malhotra': 'batter',
    'Devansh Patel': 'batter',
    'Siddharth Rao': 'wicketkeeper',
    'Arjun Mehta': 'all_rounder',
    'Pranav Kulkarni': 'all_rounder',
    'Nikhil Joshi': 'bowler',
    'Harshvardhan Gill': 'bowler',
    'Tushar Deshmukh': 'bowler',
  },
};

export const TEAM_B: DemoTeam = {
  name: 'Bengaluru Blasters',
  shortName: 'BLR',
  players: [
    'Ishaan Reddy',
    'Kabir Iyer',
    'Aditya Menon',
    'Yashwant Gowda',
    'Rishabh Hegde',
    'Tanmay Bhat',
    'Varun Shetty',
    'Chirag Kumar',
    'Deepak Chahar',
    'Mohit Krishnan',
    'Anirudh Acharya',
  ],
  bowlers: [
    'Anirudh Acharya',
    'Mohit Krishnan',
    'Deepak Chahar',
    'Chirag Kumar',
    'Varun Shetty',
  ],
  roles: {
    'Ishaan Reddy': 'batter',
    'Kabir Iyer': 'batter',
    'Aditya Menon': 'wicketkeeper',
    'Yashwant Gowda': 'batter',
    'Rishabh Hegde': 'wicketkeeper',
    'Tanmay Bhat': 'batter',
    'Varun Shetty': 'all_rounder',
    'Chirag Kumar': 'all_rounder',
    'Deepak Chahar': 'bowler',
    'Mohit Krishnan': 'bowler',
    'Anirudh Acharya': 'bowler',
  },
};

export function getDemoPlayerPool(): DemoPlayerProfile[] {
  const buildForTeam = (team: DemoTeam): DemoPlayerProfile[] =>
    team.players.map((name) => ({
      id: toPlayerId(team.shortName, name),
      name,
      role: team.roles[name] ?? (team.bowlers.includes(name) ? 'bowler' : 'batter'),
      teamName: team.name,
      teamShortName: team.shortName,
    }));

  return [...buildForTeam(TEAM_A), ...buildForTeam(TEAM_B)];
}
