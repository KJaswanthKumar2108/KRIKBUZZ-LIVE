export interface DemoTeam {
  name: string;
  shortName: string;
  players: string[];
  bowlers: string[];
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
};
