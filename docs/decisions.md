# Team decisions

| Date       | Decision                                         | Who    | Why                 |
|------------|--------------------------------------------------|--------|---------------------|
| 2026-11-25 | Cédric handles Ange's setup tasks (board, docs)  | Cédric | Speed up the launch |
| 2026-11-25 | Steering + contract deadline moved to 26 Nov, 12:00 | Team | Setup took longer |
| 2026-11-26 | Contract v1.0.0 adopted (PR #35)                  | Juste, Cédric | Merged 26 Nov 11:10 with Cédric's approval; Ange's approval still to confirm |
| 2026-11-28 | phantom-gate reads the command from tool_input.command on stdin (same format in IDE and CLI) | Cédric | Spike #33 |
| 2026-11-28 | phantom-gate blocks with exit code 2 + a ≤5-line message on stderr; the agent reads it and fixes its command | Cédric | Spike #33 |
| 2026-11-28 | One hook in .kiro/hooks/ protects both IDE and CLI | Cédric | Spike #33 |
| 2026-11-28 | Match only install commands (via the S1 parser), never any command containing a name | Cédric | Spike: `npm view` was wrongly blocked |