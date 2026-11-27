# Load Trace

A small working example of load tracing: when a planner says a recommendation looks wrong, open the load and see where the problem started.

**The point:** when a planner changes or rejects a recommendation, that load's investigation opens. It shows:
- the data the engine saw: the load, the engine's truck and driver, and the planner's pick
- the raw record each piece came from, and how old it was when the plan was made
- any newer data that was quarantined and never used
- what we sent to the TMS and what came back
- a verdict:
  - **input problem:** start at this connector and raw record
  - **output problem:** changed in the TMS after we sent
  - **inputs were right:** re-run the same engine version on the saved snapshot

To get there, pick a sample data set and press the steps in order:

1. **Load:** connectors read the data set's partner records (TMS, ELD, EDI), save each one raw and put it on the queue.
2. **Process:** the normalizer checks each record, matches partner IDs to ours and updates current state, or quarantines the record. Each update remembers which raw record caused it.
3. **Plan:** snapshot current state, record data health, call a stand-in engine, check hard rules.
4. The planner accepts, changes or rejects each load. Accepted and changed loads are written to a fake TMS.
5. **Read back from TMS** checks whether our assignment stuck.

"Where each load is" shows every load's furthest step, with a marker where it went wrong. "Incoming records" shows every raw record and what happened to it.

## Run it

Needs Node 22.12 or later.

```bash
npm install
npm run dev
```

Open http://localhost:3000. Node prints an `ExperimentalWarning` for SQLite; it's harmless.

## The sample data

Three data sets in `sample-data/`, one file each. Every file has a description, a "Try this" line, and a list of what should happen; the app shows all three in the top bar. The failure files are the clean file with one change each.

The base data: one customer, 4 trucks with one driver each (Ana, Ben, Cruz, Dee), 3 Texas loads (2 from the TMS, 1 from an EDI 204 tender) and GPS pings, 17 records in all. Times are written relative to when the record is read (`"now-240m"`).

| Data set | The one change | Try this | What the investigation finds |
|---|---|---|---|
| `clean.json` | none | accept all, read back | nothing wrong; all confirmed |
| `failure-1-bad-gps-record.json` | Ben's latest GPS ping says 950 mph | change L1 to Ben | input problem: newer ELD record quarantined |
| `failure-2-late-gps-data.json` | Dee's latest GPS ping is delayed and arrives after the plan | change L3 to Dee | input problem: data arrived late |

In both failures the planner changes the recommendation, and the investigation finds a different cause on our side.

## Walkthrough: the two failures

**Failure 1: bad GPS record.** Pick *Failure 1* and press ① Load, ② Process, ③ Plan.
- After Process, Incoming records shows Ben's ping `eld/015` as **quarantined: impossible speed 950 mph**. Ben keeps his position from 4 hours ago in Waco.
- After Plan, the engine gives L1 (Dallas → Oklahoma City) to Ana, because Ben looks 87 miles away.
- On L1, choose **Change ▾ → T2 · Ben**. The investigation opens below the table:
  - Planner's pick Ben: position from `eld/012-ping.json` (Waco), **4h old, stale**.
  - **Newer data NOT used:** `eld/015-ping.json`, quarantined (impossible speed 950 mph).
  - Verdict: **input problem**. Start at the ELD connector and `eld/015-ping.json`.

**Failure 2: late GPS data.** Pick *Failure 2* and press ① Load, ② Process, ③ Plan.
- When the plan is made, Dee's newest known position is 3 hours old (Laredo), so the engine gives L3 (San Antonio → Laredo) to Cruz.
- Right after the plan, Dee's delayed ping `eld/017` arrives (see "How the late data works" below). The top bar says "1 record arrived after the plan", and Incoming records marks it.
- On L3, choose **Change ▾ → T4 · Dee**. The investigation shows:
  - Planner's pick Dee: position in the snapshot from `eld/013-ping.json` (Laredo), **3h old, stale**.
  - **Now:** San Antonio, 3 mi away, from `eld/017-ping.json`. It *happened before the plan but arrived after it* (10 min late).
  - Verdict: **input problem: data arrived late**. Start at the ELD connector, which delivered the record late.

### How the late data works

**The delay is staged.** You only press Load once. The data set file has two lists:
- `records`: what the connectors read when you press ① Load. Dee's newest ping isn't in it.
- `lateRecords`: Dee's newest ping, held back.

At the end of ③ Plan, after the plan is saved, `makePlan` in `src/server/pipeline/steps.ts` sends `lateRecords` through the normal path: saved raw, queued, normalized. That stands in for the connector's next read. In a real system the connector reads continuously and the delay would come from the partner or the connector itself.

**How the app knows it was late.** Every raw record has two times:
- `eventTime`: when it happened at the partner. Written as `"now-10m"` in the file and turned into a real time when the record is read, so it always lands 10 minutes before the plan.
- `receivedTime`: when our connector read it. Here that's just after the plan.

The investigation (`src/server/investigate.ts`):
1. Compares Dee's position in the **snapshot** (`eld/013`, Laredo) with her position **now** (`eld/017`). They differ, so newer data arrived after the snapshot.
2. Checks that newer record (`lateness()`). It happened before the plan and arrived after it, so it's late. The lag is `receivedTime − eventTime`.

**What this doesn't do:**
- At plan time the app can't know a record is late, because it hasn't arrived. It only sees that Dee's position is 3h old and flags her as stale.
- Lateness is measured only against the plan. Nothing flags slow delivery when a record comes in (for example, received more than 5 minutes after it happened). A real system should, to catch a slow connector before a planner does.

**Inputs right: re-run the engine.** In Clean, reject any load. The verdict says the inputs were right, and **Re-run on snapshot** runs the same engine version on the saved snapshot. It gives the same truck, so the engine's logic is the thing to question.

The read-back also handles a dispatcher changing an assignment in the TMS (overridden, never overwritten; design step 7). No sample data set triggers it, but a data set can, with `tmsChangesBeforeReadBack`.

## Where things are

```
sample-data/*.json             the data sets, with what to expect (start here)
src/server/datasets.ts         reads a data set file, turns "now-240m" into real times
src/server/pipeline/
  steps.ts                     the three buttons: loadData, processData, makePlan
  connectors.ts                steps 1-2: read partners, save raw, queue; the fake TMS
  normalize.ts                 step 3: validate, match ids, update if newer, quarantine
  run.ts                       steps 4-5: snapshot, data health, engine, hard-rule checks
  engine.ts                    stand-in engine: nearest available truck
  send.ts                      steps 6-7: decision, send to TMS, confirm / override on read-back
  trace.ts                     step 8: addTrace()
src/server/investigate.ts      the diagnosis: inputs + where they came from, verdict, re-run on snapshot
src/server/infra/              stand-ins for S3, SQS, Aurora
src/server/views.ts            read-only queries for the screen (load rows, records, problems)
src/server/api.ts              server functions the screen calls
src/routes/index.tsx           the one screen
src/components/                TopBar, PlanTable, RecordsTable, InvestigationPanel, ProblemsDrawer, RecordModal
data/                          generated on Load: raw/, snapshots/, partner-tms.json, app.db
```

## Shortcuts and assumptions

| Real design | Here |
|---|---|
| S3 for raw payloads and snapshots | JSON files in `data/raw/` and `data/snapshots/` |
| SQS between connectors and normalizer | In-memory queue, processed in order. No retries, dead-letter queue or visibility timeout. |
| Aurora | SQLite file `data/app.db` (Node's built-in `node:sqlite`) |
| Connectors reading partner systems | Data set files in `sample-data/`. TMS assignments live in `data/partner-tms.json`. |
| Decision engine | Nearest available truck by straight-line miles, earliest pickup first |
| Planner UI with identity | Buttons, no login |

Other simplifications:
- **One driver per truck.** The engine picks a truck and its driver comes with it.
- One customer.
- The app starts empty every time the server starts. Each **Load** (or **Reset**) wipes everything. There's one plan at a time and no history.
- Lineage is kept as "which raw record last set this": a raw key on each load, truck, truck position and driver. There's no full history of every change.
- **Late data is staged:** a data set's `lateRecords` are delivered by the ③ Plan step, right after the plan is saved. See "How the late data works". There's no continuous connector polling and no check for slow delivery on arrival.
- Partner records are JSON. A real EDI 204 is an X12 document.
- A truck position older than **2 hours** at run time is stale (`STALE_AFTER_MIN` in `run.ts`). Data health checks truck positions only, not loads.
- An ELD ping above **100 mph** is impossible and is quarantined (`MAX_SPEED_MPH` in `normalize.ts`).
- Hard-rule checks (a truck used twice, a truck missing from the snapshot) exist, but no scenario triggers them.
- Quarantined records are never released or fixed. There's no flow for that.
- Read-back checks a load only until it's confirmed or overridden. A TMS change after confirmation isn't detected.
- Loads created from EDI tenders use the tender id as their TMS reference.
- Re-run on snapshot works because the stand-in engine always gives the same answer for the same input. A real engine might not.

## Easy changes

- Stale threshold: `STALE_AFTER_MIN` in `src/server/pipeline/run.ts`
- What counts as impossible: `MAX_SPEED_MPH` and the checks in `applyPing` in `src/server/pipeline/normalize.ts`
- A new data set or failure: copy `sample-data/clean.json`, change a record, and update its `description` and `expect`. It appears in the picker.
- A new hard rule: `hardRuleChecks` in `src/server/pipeline/run.ts`
- Engine behaviour: `recommend` in `src/server/pipeline/engine.ts`
