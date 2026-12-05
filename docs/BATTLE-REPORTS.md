# What online players do: notes from 29 battle reports

These are our own notes on how people play Kill Team online in Tabletop Simulator (TTS),
and what that means for SkirmishTable. They come from the "TTS Battle Report" videos on the
Great Lakes Kill Team YouTube channel (<https://www.youtube.com/@GreatLakesKillTeam>),
studied in December 2026.

How the notes were made: the automatic captions of 29 reports (about 400,000 words) were read
from start to end, and a handful of frames of one report were looked at. One report has no
captions and was left out. Automatic captions mishear names and numbers, so treat counts here
as "seen often", not as measurements. Nothing from the videos is in this repository: no
transcripts, no screenshots, no rules text. The video ids are at the end.

## How a game runs

**Before the first turn**

1. Pick teams, the map and the mission, often with a die roll.
2. Roll for sides. The winner picks a drop zone.
3. Read the rosters to each other: who is who, ranges, base sizes.
4. Pick equipment, keeping it hidden from the other player.
5. Place barricades, ladders and mines in turn, then lock them so they can't be nudged.
6. Deploy in turn. Players check cover and sight lines for each model as they place it.
7. Save the positions (a TTS feature) so a mistake can be put back.
8. Pick the secret objectives. Do any pre-game team steps, such as a scouting choice.

**Each turning point**

1. Roll for initiative. Some teams add to the roll or re-roll it, and a tie goes to the side
   that did not have initiative last time. Players say this aloud so they don't forget it.
2. Gain CP. Do team upkeep rolls.
3. Play strategy ploys in turn until both pass.
4. Activate one operative each, in turn. Players say the plan aloud ("move, dash, shoot").
5. When one side runs out of ready operatives, it counteracts while the other side finishes.
6. Score aloud at the end, by source (crit op, tac op, kill op).

After turning point 4 they reveal the secret objectives and add up.

## What players keep track of

- CP per side. Miscounted often.
- VP by source and by turning point.
- The turning point, who has initiative, and who wins the next tie.
- Activations left per side. Players recount them aloud all the time, and get it wrong.
- Each operative's order, wounds (often from memory) and AP changes.
- Tokens on single models: poisoned, stunned, marked, and many team-specific ones.
- Team resource pools, and once-per-game or once-per-turning-point abilities.
- Which ploys are in effect, how long smoke lasts, how much equipment is left.

## The tools they use in TTS

- The measure tool, all the time. It can measure in 3D. Readings like 2.9 against 3.1 start
  discussions.
- Range rings round a model, from a hotkey.
- A line-drawing tool to show a cover line or a sight line to the other player.
- Save and load positions as an undo. It sometimes fails or flings models.
- A copy of a model left on the table as a "where I started" marker.
- Locking objects. Players fear the general undo key.
- TTS dice, with re-rolls done by hand.
- Card zones on the table for ploys, equipment and objectives.
- A scoreboard mat: a column per turning point, casualties, CP counters, and buttons that
  roll 1 to 6 dice into an area per colour.
- A separate rules app or site, open in another window, for datacards.
- No chess clock.

## Where the time goes (pain points)

Listed by how often they came up.

1. **"Can I see him?"** Sight, cover and obscuring disputes, settled by eye and by talking.
2. **Re-measuring.** Every move, charge, climb and drop is measured, then measured again.
3. **Does the base fit?** Doorways, gaps and ledges.
4. **Undo that can't be trusted.** Take-backs are common and friendly, but putting models
   back is slow.
5. **Miscounts.** Activations left, who may counteract, CP.
6. **Forgotten things.** Triggers, once-per-game abilities, a ploy that was in effect.
7. **Hidden state.** Wounds and orders that only one player remembers.
8. **Lag, drops and mis-clicks.** A grabbed model flies across the table.
9. **Rules look-ups** in the middle of an activation.
10. **Doors, hatches and teleporters**: is it open, who opened it, where does it lead.

## What this means for SkirmishTable

| What players need | SkirmishTable |
|---|---|
| Sight, cover and obscuring decided for them, with the line that decides it | Has it (`engine/sight.js`, `engine/shots.js`) |
| Measuring that knows base size and height, with a preview of the move | Has it (`engine/movement.js`) |
| Undo that works, per activation | Has it |
| A shared turn tracker: initiative, the tie-break, activations left, counteract | Added with these notes (`engine/turn.js`, the turn bar) |
| CP by the rule, kill grade, an end-of-turning-point prompt | Added with these notes (score sheet, End TP) |
| A dice roller that knows weapon rules and CP re-rolls | Dice boxes exist; weapon rules are the next step |
| Tokens and state on each operative | Wounds, orders and AP exist; free-form tokens don't |
| A token and marker library per team | Markers exist; team tokens don't |
| A set-up wizard: sides, equipment, deployment in turn, secret picks | Not yet |
| Datacards, and a once-per-game tracker | Cards load from their source by link; no tracker |
| Hatches, breach points, teleporters | Not yet |

The app tracks and prompts the turn sequence. It does not enforce it: in every report the
players agreed take-backs and edge cases between themselves, and a tool that blocked them
would be worse than TTS. Moves are different. The app does check those: the distance, where
a base fits, a Charge ending in control range, a Fall Back ending out of it and its AP cost.

## The reports

The 29 video ids, each at `https://www.youtube.com/watch?v=<id>`:

`-iigQwTki8s` `0VFgBrjj14M` `1dWcMtiOZ0M` `1hUiNpgKuDs` `2tZNiUonWks` `38I7W0HpO2E`
`3HbC7LM6Klw` `4V8b3EwCj9U` `5NqItdcQXcU` `DDb7G9qL42k` `E3P8mHvHv9s` `IHIw4c5Q5Tk`
`KgV8SSHgBSM` `MntBa6aAfVQ` `SRZkytMCmb0` `ag86fJRvJPI` `bLL7ohOXnvY` `dTzdAe637qI`
`g9bFEUSfY4I` `hbrTPk9M8qs` `iSColYrOkAo` `iZe8YXKtO7w` `mZSFJoWUzVc` `ncf-gg-JeRk`
`ouLt0s3Ekd8` `vwWjoor9K2U` `yG8h7IEz_F8` `yOfaETqV25Y` `zMJXZkk2Fog`

Kill Team is a Games Workshop trademark. This project is not affiliated with Games Workshop,
Tabletop Simulator or the channel.
