# NO HARD FEELINGS

A really stupid LAN party shooter for 2–8 friends. Bonk them, bully them, apologise later (optional).
Everything runs in the browser. The host runs one Node.js process, and everybody else opens a URL.

> **Status:** Milestone 7 of 7: it's a full game. A lobby where the host picks the mode, map and score limit, four game modes
> (Free For All, Hot Potato, King of the Toilet, Bully the Juggernaut), an end-of-match awards screen, and a settings menu
> with rebindable keys. Thirteen stupid weapons on pedestals and in mystery crates, five maps
> (a small gym, an office, a rooftop, a big backyard and a huge two-floor megastore), random match events every minute
> (low gravity, frying pans only, the floor is lava, giant mode, inverted mouse, sudden friendship), map hazards
> (explosive barrels, printers that shoot paper, fans, a conveyor belt into a shredder, a trapdoor only the leader can't see)
> and a full set of bullying tools: hat theft, KICK ME signs, buckets on heads, dunking bodies into bins and toilets,
> marker mustaches, the Rename Ray, Nemesis and Revenge, the Underdog and taunts. Plus a minimap, damage numbers, medkits,
> ragdolls and a slow-motion kill-cam.

---

## Hosting a game

You need **Node.js 18 or newer** (https://nodejs.org). Works on Windows and Ubuntu.

```bash
npm install      # once, needs internet. After this everything works offline.
npm start
```

The server prints something like:

```
  You (this PC):     http://localhost:3000
  Friends join at:   http://192.168.1.42:3000   (Wi-Fi)
```

Open the `localhost` link yourself and send the `Friends join at` link to everyone on the same Wi-Fi/LAN.
If several addresses are listed (VPN, WSL, Docker adapters), use the one on your normal home network, usually `192.168.x.x` or `10.x.x.x`.

Use a different port: `PORT=3001 npm start` (on Windows PowerShell: `$env:PORT=3001; npm start`).

## Joining

Open the host's URL in Chrome, Firefox or Edge, pick a name and a colour, then hit **JOIN THE CHAOS** and click to grab the mouse.
The first player to join is the host (👑).

## Controls

These are the defaults. Press **Esc** and click **⚙ SETTINGS** to rebind any of them (click a key, then press the new one;
Esc clears it), and to change mouse sensitivity, invert mouse Y, volume and field of view. Settings are saved per browser.

| Key | Action |
|---|---|
| WASD / arrows | move |
| Mouse | look |
| Space | jump |
| Shift | sprint |
| Ctrl or C | crouch |
| Left click | fire your current weapon |
| Q | swap between your two weapons |
| F | frying pan (always available) |
| T | chat |
| Tab (hold) | scoreboard |
| V | toggle 3rd-person camera (admire yourself) |
| Right click (hold) | look down the sniper scope |
| E | pick up a pedestal weapon, open a mystery crate, stick a KICK ME sign on someone's back, pick up / throw / dunk a body, mash to get a bucket off your head |
| R | draw on a dead player's face |
| N | choose what your Rename Ray writes (opens the chat box with `/rename `) |
| 1–4 | taunts: crouch spam, silly dance, slow clap, horn |
| M | small / big minimap |
| F3 | network debug overlay |
| F7 | graphics quality: auto → pretty → normal → potato |

## Lobby & game modes

Everyone starts in the **lobby**: a warm-up where you can already run around and shoot each other (it's scored like Free For All,
and random events are off). The **host** (whoever joined first, 👑 on the scoreboard) presses **Esc** and picks the
**mode**, the **map**, the **score limit** and whether **random events** are on, then hits **START MATCH**. Everyone else sees
what's coming. There's a 3-2-1 countdown, the scores reset, and the bar at the top of the screen shows the mode, the time left
and what's going on. A match ends when someone reaches the limit, or after 10 minutes (best score wins).
The host can stop a match early with **End match** (click twice) on the Esc screen.

| Mode | Players | How it works |
|---|---|---|
| **Free For All** | 1+ | Kills, dunks and KICK ME kicks are worth points. First to the limit (5–30) wins. |
| **Hot Potato** | 2+ | One player has a ticking bomb (it's on their head, and everyone hears it tick, faster near the end). **Hit anyone with anything** to pass it on (no instant tag-backs). When the fuse runs out (16–26 seconds) the bomb goes off: the holder loses a life and everyone nearby gets blasted. Lose all your lives (1, 2, 3 or 5) and you're out: you spectate the others. **Last one standing wins.** Normal deaths don't cost lives, and if you kill the bomb holder, the bomb is yours. |
| **King of the Toilet** | 1+ | A golden toilet sits in the middle of the map. Stand in the gold ring **alone** and you get a point every second. Two or more people in the ring: CONTESTED, nobody scores. First to 30–120 seconds on the throne wins. |
| **Bully the Juggernaut** | 2+ | One player is the **Juggernaut**: 1.5 times bigger, 100 + 150 HP per other player, barely moves when hit, only has the chicken and the Yeet Cannon and can't pick anything up. Everyone else is on the same team (no friendly fire). Kill the Juggernaut for **+3** and you become the next one. The Juggernaut gets +1 per kill. |

### Awards

When the match ends everyone sees a podium (top 3) and the awards:
**Most Bullied** (got signed, bucketed, doodled on, renamed and dunked the most), **Biggest Coward** (most kills from behind),
**Gravity's Victim** (most falls off the world), **Hat Tower** (tallest stack of hats), **Dunk Master** (most dunks) and
**Friendly Fire Champion** (most damage to yourself). After 15 seconds everyone is back in the lobby.

## Maps

The host picks the map in the lobby. Everyone is moved to the new map at once.

| Map | What's there |
|---|---|
| **Sweaty Gym** | Small and cramped. Bleachers, a ramp to a balcony (sniper pedestal on it), dodgeball nets, two trash bins and a giant toilet for dunking. |
| **Cubicle Hell** | A medium office (48 × 36 m). Rows of cubicles, filing cabinets for cover, a break room with a water cooler and a vending machine, a restroom with a toilet for dunking, and the boss's glass office with a nice rug. The rug has a **trapdoor** in it. Two **printers** on the east wall shoot paper at whoever stands in front of them. In the mailroom a big **fan** blows you onto a **conveyor belt** that feeds the **shredder** (a pit: you don't come back). Four red barrels. |
| **Rooftop Rumble** | Four rooftops at different heights, 40 m above the street, with wooden planks between them and hardly any railings. Pink bounce pads get you up to the billboard (sniper pedestal) and back up from the low roof. AC units with big fans blow you toward the edges. Climb the crates to the top of the water tower. The roof hatch is the trapdoor. Five red barrels, a dumpster and bins. It's all about pushing people off: bring the leaf blower. |
| **Bargain Megastore** | Huge (120 × 90 m) and fully indoors: a giant store with two floors. Ground floor: a shelf maze, a warehouse with box stacks and a dumpster, a wall of TVs, the checkouts and two giant toilets from the bathroom showroom. Take the escalators or the bounce pad in the fountain atrium up to the offices, the bed department (the beds are trampolines), the food court and the sports department. Glass railings around the atrium. |
| **Backyard Bonanza** | Big (about 100 × 80 m). A two-storey house with a roof terrace (climb the crates to the attic roof: sniper nest), a treehouse (take the pink bounce pad next to it: Yeet Cannon), a swimming pool (swim with Space; falling into it never hurts), hedges for cover, a shed, a giant garden gnome, a dumpster, trash bins and an outdoor toilet (don't ask). The east side is an open cliff. Don't go east. |

**Bounce pads** (pink squares) launch you straight up.

**Hazards** (office and rooftop):

| Hazard | What it does |
|---|---|
| **Red barrels** | Shoot, pan or egg one and it explodes: up to 70 damage and a big shove within 4.5 m, and nearby barrels go off a moment later. Whoever set it off gets the kill. They come back after 30 seconds. |
| **Printers** | Shoot a sheet of paper (8 damage) every 3 seconds at whoever is in front of them. PAPER CUT. |
| **Fans** | Blow you away while you're in front of them. On the rooftop that means off the roof. |
| **Conveyor belt** | Carries you while you stand on it. Guess where it goes (the shredder). |
| **Trapdoor** | Opens when the **leader** (the one player with the most points) steps on it. Everyone else sees a red LEADER TRAP marking on it. The leader sees a normal floor. Falling through it costs no points, just dignity. |

**Medkits** (white boxes with a red cross) are rare: 2 in the gym, 4 on the big maps. Walk over one while hurt to get
+50 self-esteem. It comes back 20 seconds later. Falling never hurts, no matter how high.

**Minimap** (top left) turns with you, so up is always where you're looking. It shows the walls of the floor you're on,
medkits (red cross), pedestals (yellow) and crates (purple). Other players only show up for 2 seconds after they fire,
so being quiet keeps you hidden. Press **M** for a bigger one.

## Weapons

Everyone spawns with the **Rubber Chicken Shotgun** and the **Egg Rocket Launcher**, plus the **Frying Pan** on F.
Better toys sit on **pedestals** (a yellow podium with a weapon spinning above it). Walk up and press **E**: it replaces
the weapon in your hands. A pedestal refills 15–30 seconds after someone grabs it (the sniper takes 45), and you lose pedestal weapons when you die.

**Mystery crates** (purple boxes with a "?") give you a random weapon when you press **E**. Sometimes it's a trap and it
explodes in your face. A crate comes back 30 seconds later.

When you hit someone, the damage pops up as a number above them (bigger number, bigger and redder text).

| Weapon | What it does |
|---|---|
| **Frying Pan** (F) | Melee bonk, 34 damage. Hit someone **from behind** and they're knocked out instantly, with a BONK and a DING that everybody hears. |
| **Rubber Chicken Shotgun** | 9 pellets, short range, huge knockback, screams every shot. It kicks you backwards too. Shoot the floor to shotgun-jump. |
| **Egg Rocket Launcher** | Slow lobbed egg with a big splash. Victims get yolk all over their screen. It hurts you too (half damage), so you can egg-jump. |
| **Plunger Launcher** | Fires a plunger on a rope. Hit a player and it yanks them toward you (hit them in the face and it sticks there: half their screen is plunger until they mash **E**). Hit a wall and it reels **you** in, so it's also a grappling hook. |
| **Leaf Blower** | No damage at all. Blows people (and leaves) away. Perfect for pushing someone off the cliff, out of a window or into the pool. |
| **Banana Peel Grenade** | Lobbed banana. It leaves a peel on the floor; whoever steps on it next goes sliding and spinning. Peels last 25 seconds, and yours can trip you too. |
| **Magnet Gun** | The opposite of the blower: pulls people toward you. Drag them into your frying pan. |
| **Bouncy Ball Minigun** | Sprays rubber balls that bounce off walls up to 4 times. Low damage each, very high fire rate. |
| **Yeet Cannon** | A blast of air that launches whoever is in front of you very far and very high. Long cooldown, and it kicks you back. |
| **Sticky Note Pistol** | Weak and fast. Every hit slaps a rude sticky note on the victim's screen for a few seconds. |
| **Bucket** | Throw it at someone's head. Their screen goes almost black until they mash **E** to pull it off (or wait 8 seconds). |
| **Rename Ray** (rare) | No damage. Whoever you hit gets a new name tag until they die. Press **N** to choose the name (16 characters max), or leave it empty for a random insult. One pedestal on the megastore's upper floor, or a lucky crate. |
| **Long Boi 3000** (rare) | Sniper. 99 damage at any range: one hit leaves a full-health friend on 1 HP, so anyone who's already hurt dies. One pedestal on most maps, none in the office (it takes 45 seconds to come back) and very rarely in a crate. Hold **right click** to scope in (big zoom, slower mouse, slower walk); scoped shots go exactly where the dot is. Shots from the hip wobble. While scoped, everyone else sees a red laser and a lens glint coming from you. Slow to reload. Kill feed shows the distance, and NO-SCOPES get called out. |

You have 100 HP (labelled "SELF-ESTEEM") and respawn 3 seconds after dying. A kill is worth 1 point.
Dying by your own egg, or falling off the world without anyone's help, costs you a point.
If someone knocked you off within the last 5 seconds, they get the kill.

**Ctrl+W warning:** Chrome won't let a web page block Ctrl+W, so crouch-walking forward could close the tab.
The game asks "Leave site?" first. If you want to be safe, crouch with **C** instead.

## Bullying (all in good fun)

| What | How |
|---|---|
| **Hat theft** | Everyone starts with a random dumb hat. Kill someone and you steal their **whole** hat tower, so the leader is easy to spot from far away. Hats reset when the host changes the map. |
| **KICK ME sign** | Sneak up behind someone and press **E**. The next person (not you) to hurt them gets **+1 point**. The victim sees a warning but can't take it off. |
| **Dunking** | Walk up to a dead body and press **E** to pick it up (they stay dead a bit longer while you carry them, 8 s max). Press **E** next to a trash bin, dumpster or giant toilet to **DUNK** them: **+1 point**. Press **E** anywhere else to throw the body, and it still counts if it lands in a bin. |
| **Marker** | Press **R** next to a dead body to draw on their face: mustache, unibrow, glasses, stubble, monocle or clown cheeks. It stays until the map changes. |
| **Rename Ray** | See the weapons table. |
| **Nemesis** | If the same player kills you 3 times, they become your **Nemesis**: you see them through walls with a red marker, and they're always on your minimap. Kill them back for **double points** and a big REVENGE banner. |
| **Underdog** | The player alone in last place gets a crown, an UNDERDOG label and 35 % more knockback on everything they hit. |
| **Taunts** | **1** crouch spam, **2** silly dance, **3** slow clap, **4** horn. Press **V** to admire your own. |

Points: a kill is 1 (2 against your nemesis), a dunk is 1, kicking a KICK ME sign is 1. Tab shows points, kills, deaths, hats
and humiliations (dunks, kicks, drawings, renames and buckets you dished out).

## Random events

About once a minute (the first one comes 45 seconds in), an air horn sounds and the announcer warns you 3 seconds ahead.
A bar at the top of the screen shows what's on and how long it lasts.

| Event | How long | What happens |
|---|---|---|
| **LOW GRAVITY** | 20 s | Everyone jumps about three times as high. Eggs, buckets and bananas fly further, and bodies float. |
| **FRYING PANS ONLY** | 20 s | No guns. Left click swings the pan. Hit them from behind for a one-hit BONK. |
| **THE FLOOR IS LAVA** | 25 s | Lava rises over 6 seconds. Standing in it hurts (15 twice a second) and pops you up. Get on desks, shelves, bleachers or a higher roof. If someone shoved you in, they get the kill. |
| **GIANT MODE** | 20 s | Everyone is 1.8 times bigger, a bit faster and jumps higher. Hitboxes are bigger too, so everyone is easy to hit. |
| **INVERTED MOUSE** | 10 s | Your mouse is upside down and backwards. |
| **SUDDEN FRIENDSHIP** | 20 s | Everyone is tied to a buddy with a rope (with an odd number of players, one buddy gets two). Go more than 7 m apart and the rope drags you back together. When your buddy falls off a roof, so do you. |

The same event never comes twice in a row.

## Pain & suffering

- **Knockback:** big hits (point-blank chicken, a direct egg, the sniper) send you flying, but you stay in control.
- **Banana slips:** step on a peel and you go skidding and twirling, with a WHOOPS! everybody hears.
- **Ragdolls:** when you die, your body turns into a floppy noodle.
- **Kick the corpse:** dead bodies can be shot, panned and egged around. Run into one to punt it.
  No damage, just disrespect.
- **Kill-cam:** when you die, you watch your own body flop in slow motion, in sad colours, with the killer's name on screen
  and a sad trombone.
- **Hit-stop and comic hits:** big hits freeze the frame for a moment and throw out POW!, WHAM! and THWACK! text plus cartoon stars.
  No blood. Ever.

## Cheating & griefing protection

The server decides everything (positions, hits, damage, scores); clients only send buttons and where they look.
On top of that:

- **No speed or fire-rate hacks:** every player gets exactly one input's worth of game time per server tick, plus up to
  1 second saved up to catch up after a lag spike. A modified client that sends inputs faster than real time doesn't
  move or shoot any faster.
- **Spam protection:** a connection may send about 150 messages a second (the real game sends ~60). Extra messages are
  ignored, and a client that keeps flooding is disconnected. Chat allows 5 messages in a row, then one every 1.5 s.
- **Max 3 players per computer**, so one person can't fill the lobby (the host PC itself has no limit, for 2-tab testing).
  Connections that never join are dropped after 10 seconds.
- **The sniper only hits dead on after the scope has been up for 1/6 s**, so a cheat can't snap the scope on for the shot.
- Aimbots can't be fully stopped in any game where you aim on your own PC. It's a LAN party: you know where they live.

## Firewall: "my friends can't connect"

The host's firewall must allow incoming TCP connections on port 3000.

### Windows 10/11

When you first run `npm start`, Windows may pop up "Windows Defender Firewall has blocked some features of Node.js". Tick **Private networks** and click **Allow access**.

If you missed it, open **PowerShell as Administrator** and run:

```powershell
New-NetFirewallRule -DisplayName "No Hard Feelings (TCP 3000)" -Direction Inbound -Protocol TCP -LocalPort 3000 -Action Allow -Profile Private
```

Also make sure your Wi-Fi network is set to **Private**, not Public: Settings → Network & Internet → Wi-Fi → (your network) → Network profile type → Private.
To remove the rule later:

```powershell
Remove-NetFirewallRule -DisplayName "No Hard Feelings (TCP 3000)"
```

### Ubuntu (ufw)

```bash
sudo ufw allow 3000/tcp
sudo ufw status
```

To restrict it to your LAN only (adjust the subnet to match yours):

```bash
sudo ufw allow from 192.168.1.0/24 to any port 3000 proto tcp
```

To remove it later: `sudo ufw delete allow 3000/tcp`.

### Still nothing?

- Can the host open `http://<their-LAN-IP>:3000` in their own browser? If not, the IP is wrong.
- Guest/hotel/school Wi-Fi often blocks devices from seeing each other ("client isolation"). Use a phone hotspot or a home router.
- Are you all on the same network (not one on 5 GHz guest Wi-Fi and one on Ethernet behind a different router)?

## Testing the netcode

- `http://<host>:3000/?lag=120` adds about 120 ms of fake round-trip latency on that client, so you can feel prediction and interpolation at work.
- Press **F3** for the debug overlay. `correction` should stay at `0.0 cm` while you just run and jump around, because the client and server run identical movement code.
  The `interp` line shows how far in the past other players are drawn (it adapts to your connection) and how jittery snapshots arrive.
- `NHF_DEBUG=1 npm start` prints the server's average tick cost and how evenly ticks are spaced (`gap p50/p99`, should be ~16.7 ms) every 2 s, and how far back in time each shotgun blast was rewound.
  On Windows PowerShell: `$env:NHF_DEBUG=1; npm start`.

## How it works (short version)

- **Server** (`server/`): Node + `ws`. It serves the client files and runs the authoritative simulation at **60 Hz** with Rapier physics, and sends a snapshot every tick (**60 Hz**).
- **Client** (`public/`): three.js with plain ES modules and an import map, so there's no build step. `three` and `rapier` are served from `node_modules`, with no CDN.
- **Shared** (`shared/`): `protocol.js` defines every message type. `movement.js` is the *same* character controller on both sides: the client predicts your movement with it and replays unacknowledged inputs when a snapshot arrives. State is quantised so both sides stay bit-identical. `maps.js` holds map geometry, used both for colliders and for rendering.
- Other players are rendered slightly in the past (about 40 ms on a good LAN, up to 180 ms, adapted to how evenly snapshots arrive on your connection) and
  interpolated between snapshots, on a smoothed clock so network bursts never make them stutter. Every input carries that "view time".
  Server timestamps are simulation time (tick-based), so they're evenly spaced even when Windows wakes the server late.
  When you shoot, the server rewinds everyone to where *you* saw them (up to 400 ms back) and checks the hit there. That's lag compensation.
- Weapons: `shared/weapons-config.js` holds the stats and a deterministic fire/cooldown state machine. Client and server both run it, so your own
  shots, recoil and cooldowns are predicted exactly. Hit detection (`server/weapons.js`) and eggs (simulated projectiles) run only on the server.
- Ragdolls (`public/ragdoll.js`) are cosmetic and run in each browser's own Rapier world. The server still owns *where* a body is:
  a spring pulls the ragdoll toward the server position, so a corpse is in the same spot on every screen, while the flopping
  on the way is local. Only dead bodies ragdoll.
- Match events (`server/events.js`) and hazards (`server/hazards.js`) run on the server. Events that change movement or weapons
  (low gravity, giant mode, pans only) set shared modifiers in `shared/mods.js` that both sides read, so your movement is still predicted
  exactly. Fans and conveyor belts live in the shared movement code for the same reason. Barrels and trapdoors are colliders that
  the server switches on and off, and it tells clients to do the same.

## Performance

- The map is merged into a handful of meshes (a few draw calls instead of hundreds), and effects (stars, feathers, tracers)
  are pooled, so firing doesn't cause garbage-collection hitches.
- Shadows follow you around instead of covering the whole map, so they stay sharp on the big map.
- Graphics quality is **auto** by default: if your fps stays under 45 for a few seconds it drops a level (lower resolution, then
  no shadows). Press **F7** to pick a level yourself; the choice is remembered per browser.
- The server consumes each player's inputs at a steady pace, so other people see you move smoothly even on a jittery Wi-Fi.
- The server ticks on an exact 16.7 ms beat. Windows only wakes Node up every ~15.6 ms, which used to make ticks (and
  snapshots) come out in uneven bursts. The server now measures how late its timer is and waits out the last few
  milliseconds itself, so on Windows it keeps **one CPU core** busy while it runs. If the host is a weak laptop that gets hot,
  start it with `NHF_LOWCPU=1` (PowerShell: `$env:NHF_LOWCPU=1; npm start`) to turn that off.
- Snapshots go out 60 times a second. Other players only get your position and look direction with fewer decimals
  (your own copy stays exact for prediction), so it costs about 40 KB/s per player with 8 players, nothing for a LAN.

## Roadmap

1. ✅ LAN connect, movement, prediction + interpolation
2. ✅ Frying pan + 2 weapons, health, death, respawn, kill feed
3. ✅ Ragdolls, knockback, kill-cam, sad trombone
4. ✅ All the dumb weapons + pedestals + mystery crate
5. ✅ Bullying mechanics, hat towers, Nemesis
6. ✅ Random events + office and rooftop maps + hazards
7. ✅ Lobby, game modes, awards screen, settings and keybinds
