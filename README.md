# Load Trace

A small working example of load tracing: when a planner says a recommendation looks wrong, open the load and see where the problem started.

When a planner changes or rejects a recommendation, that load's investigation opens. It shows the data the engine saw (the load, the engine's truck and driver, and the planner's pick), the raw record each piece came from, how old it was when the plan was made, any newer data that was quarantined and never used, and what we sent to the TMS. Then it gives a verdict:

- **Input problem:** the engine had bad or missing data. Start at this connector and this raw record. (Failure 1)
- **Inputs were right, question the engine:** re-run the same engine version on the saved snapshot. If the bad answer comes back, the engine's logic is wrong. (Failure 2)
- **Changed in the TMS by someone else:** we sent ours and a person changed it. Marked overridden, never overwritten. (No sample data set; see the end of the walkthrough.)

## Run it

Needs Node 22.12 or later.

```bash
npm install
npm run dev
```

Open http://localhost:3000

## Quick demo

1. Pick **Failure 1: bad GPS record** at the top.
2. Press **① Load**, **② Process**, **③ Plan**.
3. On load **L1**, choose **Change ▾ → T2 · Ben**. The investigation opens below the table and points to the bad GPS record.

Each data set shows a "Try this" line in the top bar with its own steps.

## How it works

Pick a data set, then press the steps in order. The strip at the top of the screen shows the stores the data passes through (Partner systems → Raw store + queue → Database → Snapshot → Customer TMS) and what's in each one right now. Each store has the button that fills it, the store the data reached last is marked "you are here", and clicking a store opens what it holds.

1. **Load:** connectors read the data set's partner records (TMS, ELD, EDI) and save each one raw to `data/raw/<source>/NNN-kind.json` ("S3"), tagged with customer, source, event time and received time. Each file's key goes on the queue ("SQS").
2. **Process:** the normalizer takes each key off the queue and reads the raw file. It checks the record, matches partner IDs to ours, and if the record is newer, updates current state in the database (`trucks`, `drivers`, `loads`), noting which raw file set each value. Otherwise it quarantines the record (can't read, can't match, impossible value).
3. **Plan:** copies current state to `data/snapshots/<run>.json`. This snapshot is the engine's input, kept so the same input can be re-run later. Then it records data health (open quarantine, stale trucks), runs the stand-in engine, checks hard rules, and saves one recommendation per load in the database.
4. The planner accepts, changes or rejects each load. The decision is saved in the database. Accepted and changed loads are written to the customer's TMS, faked as `data/partner-tms.json`.
5. **Read back:** reads that TMS file again, the way a connector polls the TMS. The assignments go through the same path (saved raw, queued, normalized), then each sent load is compared with what we sent: ours is there (confirmed), a different truck is there (overridden; we never overwrite it), or nothing yet (waiting).

Every step writes an event to that load's trace, with a link to the raw record or database row it refers to. "Where each load is" shows every load's furthest step, with a marker where it went wrong. "Incoming records" shows every raw record and what happened to it. Click any `raw:` or `row:` link to see the record itself.

In a real system this would all happen automatically. The manual steps let us see where the data is at each point.

## Where things are

```
sample-data/*.json              the data sets, each with what to expect
src/server/pipeline/            the flow, one file per stage
  steps.ts                      the three buttons: loadData, processData, makePlan
  connectors.ts                 read partner records, save raw, queue; the fake TMS
  normalize.ts                  validate, match IDs, update if newer, quarantine
  plan.ts                       snapshot, data health, engine, hard-rule checks
  engine.ts                     stand-in engine: nearest free truck
  send.ts                       planner decision, send to TMS, confirm / override on read-back
  trace.ts                      addTrace(): one event per step per load
src/server/investigate.ts       the diagnosis: inputs and where they came from, verdict, re-run
src/server/views.ts             read-only queries for the screen
src/server/api.ts               server functions the screen calls
src/server/datasets.ts          reads a data set file; turns "now-240m" into real times
src/server/lookups.ts           shared queries (latest plan; recommendation, decision, send for a load)
src/server/infra/               stand-ins for S3 (rawStore), SQS (queue), Aurora (db)
src/shared/                     types and time helpers used by server and screen
src/routes/index.tsx            the one screen
src/components/                 TopBar, PipelineStrip, PlanTable, RecordsTable, InvestigationPanel, ProblemsDrawer, RecordModal
data/                           generated on Load: raw/, snapshots/, partner-tms.json, app.db
```

Where to change things:

| To change | Look at |
|---|---|
| When a truck position counts as stale (2 hours) | `STALE_AFTER_MIN` in `plan.ts` |
| What counts as unreadable or impossible | `REQUIRED`, `MAX_SPEED_MPH` and `applyPing` in `normalize.ts` |
| Engine behaviour (e.g. respect equipment) | `recommend` in `engine.ts` |
| Hard rules that withhold a plan | `hardRuleChecks` in `plan.ts` |
| Sample data or a new failure | copy `sample-data/clean.json`, change a record, update its `description`, `tryThis` and `expect`. It appears in the picker. |

Files in `sample-data/` use times relative to when you press Load (`"now-240m"`, `"now+180m"`), so the demo looks right on any day.

To look inside the database, open `data/app.db` with any SQLite viewer (for example the "SQLite Viewer" extension for VS Code, or DB Browser for SQLite in read-only mode). Refresh the viewer after each step; Load and Reset recreate the tables.

## The sample data

One customer, 5 trucks with one driver each (Ana, Ben, Cruz and Dee drive dry vans; Eli drives the only reefer), 3 Texas loads (2 from the TMS, 1 from an EDI 204 tender) and GPS pings. 19 records in all. Each failure file is `clean.json` with one change.

| Data set | The one change | Try this | Verdict |
|---|---|---|---|
| `clean.json` | none | accept all, then read back | nothing wrong; all confirmed |
| `failure-1-bad-gps-record.json` | Ben's latest GPS ping says 950 mph | change L1 to Ben | **input problem**: a newer ELD record was quarantined |
| `failure-2-engine-ignores-equipment.json` | L3 needs a reefer | change L3 to Eli, then re-run | **inputs were right**: re-run reproduces the engine's mistake |

The two failures end in the two different outcomes of the diagnosis: the input was wrong, or the input was right and the engine was wrong.

## Walkthrough: the two failures

**Failure 1: bad GPS record (input wrong).** Pick *Failure 1* and press ① Load, ② Process, ③ Plan.

The 950 mph ping is a contrived example standing in for any bad partner data: a GPS glitch, a mislabelled timestamp, or a vendor changing their format. The normalizer catches each kind the same way, and quarantines the record.

- After Process, Incoming records shows Ben's ping `eld/016` as **quarantined: Impossible speed: 950 mph**. Ben keeps his last good position, from `eld/014`: Waco, 4 hours ago. Ben is really in Dallas.
- After Plan, the Snapshot box says "⚠ stale: T2 · Ben", and the engine gives L1 (Dallas → Oklahoma City) to Ana, because Ben looks 87 miles away.
- On L1, choose **Change ▾ → T2 · Ben**. The investigation shows:
  - Planner's pick Ben: position from `eld/014-ping.json`, **4h old, stale**.
  - **Newer data NOT used:** `eld/016-ping.json`, quarantined for impossible speed.
  - Verdict: **input problem**. Start at the ELD connector and `eld/016-ping.json`.

**Failure 2: engine ignores equipment (input right).** Pick *Failure 2* and press ① Load, ② Process, ③ Plan.
- Nothing is quarantined and no truck is stale. The data is all correct.
- L3 (San Antonio → Laredo) needs a reefer, but the engine ignores equipment and gives it to Dee, a dry van 3 miles away. Eli, the only reefer, is 29 miles away.
- On L3, choose **Change ▾ → T5 · Eli**. The investigation shows every input fresh and traced to its raw record, with "needs reefer" on the load next to "dry van" on Dee.
  - Verdict: **inputs were right, question the engine**.
  - Press **Re-run** on the snapshot. It gives Dee again: the engine reproduces its answer from the same data, so its logic is the problem.
- B2 would catch this before the planner sees it, with an equipment hard-rule check that withholds the plan. This stand-in doesn't have that check, so the planner catches it instead.

The read-back also handles a dispatcher changing an assignment in the TMS (overridden, never overwritten). No sample data set triggers it, but a data set can, with `tmsChangesBeforeReadBack`.

## Shortcuts and assumptions

**Stand-ins for the real services**

| Real design | Here |
|---|---|
| S3 for raw payloads and snapshots | JSON files in `data/raw/` and `data/snapshots/` |
| SQS between connectors and normalizer | In-memory queue, processed in order. No retries, dead-letter queue or visibility timeout. |
| Aurora | SQLite file `data/app.db` (Node's built-in `node:sqlite`) |
| Connectors polling partner systems | Data set files in `sample-data/`. TMS assignments live in `data/partner-tms.json`. |
| Decision engine | Nearest free truck by straight-line miles, earliest pickup first. Ignores equipment on purpose (Failure 2). |
| Planner UI with identity | Buttons, no login |

**Simplified on purpose**
- One customer. One driver per truck: the engine picks a truck and its driver comes with it.
- The app starts empty when the server starts. Each **Load** (or **Reset**) wipes everything. One plan at a time, no history.
- Lineage is "which raw record last set this": a raw key on each load, truck, truck position and driver. There's no full history of every change.
- A truck position older than 2 hours at plan time is stale. Data health checks truck positions only, not loads.
- An ELD ping above 100 mph is impossible and is quarantined.
- Re-run on the snapshot works because the stand-in engine always gives the same answer for the same input. A real engine might not.
