// Game modes and match settings, shared so the lobby UI and the server agree.

export const MODES = {
  ffa: {
    name: 'Free For All', short: 'FFA',
    desc: 'Everyone for themselves. Kills, dunks and KICK ME kicks score.',
    limits: [5, 10, 15, 20, 30], def: 15, unit: 'points', min: 1,
  },
  potato: {
    name: 'Hot Potato', short: 'HOT POTATO',
    desc: 'Someone holds a ticking bomb. Hit somebody to pass it on. When it goes off, the holder loses a life. Last one standing wins.',
    limits: [1, 2, 3, 5], def: 3, unit: 'lives', min: 2,
  },
  kott: {
    name: 'King of the Toilet', short: 'KING OF THE TOILET',
    desc: 'Sit on the golden toilet alone to score a point a second. Knock the king off.',
    limits: [30, 60, 90, 120], def: 60, unit: 'seconds on the throne', min: 1,
  },
  jug: {
    name: 'Bully the Juggernaut', short: 'JUGGERNAUT',
    desc: 'One huge, tanky Juggernaut against everyone. Kill it for 3 points and become it. The Juggernaut scores 1 per kill.',
    limits: [5, 10, 15, 20], def: 10, unit: 'points', min: 2,
  },
};
export const MODE_IDS = Object.keys(MODES);

export const MATCH_TIME_LIMIT = 10 * 60;   // seconds: nobody plays one match forever
export const COUNTDOWN = 4;                // seconds of 3, 2, 1, GO
export const AWARDS_TIME = 15;             // seconds on the awards screen before the lobby

// The bomb in Hot Potato
export const POTATO = { fuseMin: 16, fuseMax: 26, giveDelay: 4, splash: 4, knock: 13 };
// The Juggernaut
export const JUG = { scale: 1.5, knockMul: 0.35, baseHp: 100, hpPerPlayer: 150, slots: ['chicken', 'yeet'], killPoints: 3 };
export const THRONE = { radius: 2.2 };

export const jugMaxHp = (players) => JUG.baseHp + JUG.hpPerPlayer * Math.max(1, players - 1);

// The silly awards at the end of a match: [key, title, stat to compare, how to describe the number]
export const AWARDS = [
  ['bullied', 'Most Bullied', 'Got signed, bucketed, doodled on, renamed and dunked {n} times'],
  ['coward', 'Biggest Coward', '{n} kills from behind'],
  ['gravity', "Gravity's Victim", 'Fell off the world {n} times'],
  ['hats', 'Hat Tower', 'Wore {n} hats at once'],
  ['dunks', 'Dunk Master', 'Dunked {n} bodies'],
  ['selfdmg', 'Friendly Fire Champion', 'Did {n} damage to themselves'],
];
