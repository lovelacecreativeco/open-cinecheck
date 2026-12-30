// Custody against a real SQLite file (level: sampled). Random sequences of the real custody steps
// (server/custody.ts), with the invariants checked after every step:
//   - verifyLedger: nothing out twice, no open item on a booking that isn't out, no booking out with nothing out,
//     nothing back without a scan or a reason, no model or kit model booked past its in-service units;
//   - an assignment closes only by scanIn of that item's own label or markBackByHand with a reason;
//   - every booking with nothing left out is not 'out' (it became returned).
// Then several Node processes run random steps on the same file at once, and race for the last unit.
//   npx vitest run --config verify/vitest.config.ts
import { describe, expect, it, vi } from "vitest";
import { spawn } from "node:child_process";
import { sql } from "kysely";
import { get, openStore } from "../src/lib/server/db.ts";
import { verifyLedger } from "../src/lib/server/custody.ts";
import { checkAfter, openSet, randomStep, rng, world } from "./db-steps.ts";
import { freshWhere } from "../tests/fresh-db.ts";

const H = 3600_000;
const SEEDS = Number(process.env.SEEDS ?? 12);
const STEPS = Number(process.env.STEPS ?? 250);

describe("custody against SQLite, random sequences (sampled)", () => {
  it(`${SEEDS} seeds × ${STEPS} steps keep every invariant after every step`, async () => {
    // The steps place bookings hours from now, and what may go out today depends on the time of day, so the same
    // seeds walked a different path at 9 pm than at noon. The clock starts at a fixed noon and runs on.
    vi.useFakeTimers({ toFake: ["Date"], shouldAdvanceTime: true });
    vi.setSystemTime(new Date("2026-06-16T19:00:00Z"));
    try {
      const counts: Record<string, number> = {};
      for (let seed = 1; seed <= SEEDS; seed++) {
        const { s, targets, people } = await world(
          await freshWhere("cc-verify"),
        );
        const r = rng(seed * 7919);
        for (let i = 0; i < STEPS; i++) {
          // A second a step: nobody brings a kit back and takes it out again in the same millisecond, and a handover
          // is told apart by its time.
          vi.setSystemTime(Date.now() + 1000);
          const before = await openSet(s);
          const step = await randomStep(s, targets, people, r);
          counts[step.name] = (counts[step.name] ?? 0) + 1;
          const problems = await checkAfter(s, before, step);
          if (problems.length) {
            const line = `FAIL seed ${seed} step ${i + 1} (${step.name}): ${problems.join("; ")}`;
            console.log(line);
            throw new Error(line);
          }
        }
        const out = (await get<{ n: number }>(
          sql`SELECT count(*) AS n FROM assignments`,
          s,
        ))!.n;
        counts.assignments = (counts.assignments ?? 0) + out;
        await s.close();
      }
      console.log(
        `sampled: ${SEEDS * STEPS} steps, invariants held after each`,
        JSON.stringify(counts),
      );
      // Gear really went out in the walk. How much is still out at the end moves with how long the run took (the clock
      // runs on), 34 on a laptop and 20 on a slow CI machine, so the floor is low.
      expect(counts.assignments).toBeGreaterThan(5);
    } finally {
      vi.useRealTimers();
    }
  });

  const runWorker = (args: string[]) =>
    new Promise<string>((resolve, reject) => {
      const p = spawn(process.execPath, ["verify/db-worker.ts", ...args]);
      let out = "";
      let err = "";
      p.stdout.on("data", (d) => (out += d));
      p.stderr.on("data", (d) => (err += d));
      p.on("close", (c) => (c === 0 ? resolve(out) : reject(new Error(err))));
    });

  it("four processes taking random steps on one file at once keep the ledger", async () => {
    const path = await freshWhere("cc-verify");
    await (await world(path)).s.close();
    const at = String(Date.now() + 1500);
    await Promise.all(
      [1, 2, 3, 4].map((w) =>
        runWorker(["steps", path, String(w * 104729), "150", at]),
      ),
    );
    const s = await openStore(path);
    const problems = await verifyLedger(s);
    if (problems.length)
      throw new Error("FAIL after concurrent steps: " + problems.join("; "));
    expect(
      (await get<{ n: number }>(sql`SELECT count(*) AS n FROM bookings`, s))!.n,
    ).toBeGreaterThan(10);
  });

  it("five processes race for the last unit: exactly one booking wins, every round", async () => {
    const path = await freshWhere("cc-verify");
    await (await world(path)).s.close();
    for (let round = 0; round < 3; round++) {
      const at = String(Date.now() + 1200);
      const from = new Date(Date.now() + (200 + round * 10) * H).toISOString();
      const to = new Date(Date.now() + (205 + round * 10) * H).toISOString();
      // The tripod: one in service.
      const results = await Promise.all(
        [1, 2, 3, 4, 5].map(() => runWorker(["last", path, at, from, to])),
      );
      const wins = results.map((o) => JSON.parse(o)).filter((r) => r.ok).length;
      if (wins !== 1)
        throw new Error(
          `FAIL round ${round}: ${wins} bookings of the last unit`,
        );
    }
    expect(await verifyLedger(await openStore(path))).toEqual([]);
  });
});
