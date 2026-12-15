import { describe, expect, it } from "vitest";

import {
  copyAllText,
  failureText,
  formatDuration,
  rowStateLabel,
  rowStates,
} from "@/lib/dm-batch-display";
import type { BatchItemView, BatchView } from "@/lib/dm-contract";

const item = (position: number, status: BatchItemView["status"], extra = {}): BatchItemView => ({
  id: `i${position}`,
  position,
  linkedinUrl: `https://www.linkedin.com/in/p${position}`,
  status,
  error: null,
  message: null,
  dm: null,
  fit: null,
  flags: [],
  model: null,
  fullName: null,
  updatedAt: "2026-01-01T00:00:00Z",
  ...extra,
});

const batch = (items: BatchItemView[]): BatchView => ({
  id: "b",
  status: "running",
  total: items.length,
  dispatchError: null,
  createdAt: "2026-01-01T00:00:00Z",
  updatedAt: "2026-01-01T00:00:00Z",
  items,
});

const t0 = new Date("2026-01-01T00:00:00Z").getTime();
const labels = (b: BatchView, now: number) =>
  b.items.map((i) => rowStateLabel(rowStates(b, now).get(i.id)!));

describe("row display", () => {
  it("up to 5 rows are worked on at once; a 5-row batch has nobody waiting", () => {
    const b = batch([1, 2, 3, 4, 5].map((n) => item(n, "queued")));
    expect(labels(b, t0 + 60_000)).toEqual(Array(5).fill("Working on it"));
  });

  it("in a 12-row batch the first 5 are worked on and the rest wait behind their own lane", () => {
    const b = batch(Array.from({ length: 12 }, (_, i) => item(i + 1, "queued")));
    expect(labels(b, t0 + 60_000)).toEqual([
      ...Array(5).fill("Working on it"),
      ...Array(5).fill("Waiting (1 ahead)"),
      "Waiting (2 ahead)",
      "Waiting (2 ahead)",
    ]);
  });

  it("when a lane's first row finishes, the next row in that lane is the one being worked on", () => {
    const rows = Array.from({ length: 12 }, (_, i) => item(i + 1, "queued"));
    rows[0] = item(1, "done");
    rows[1] = item(2, "failed");
    const states = labels(batch(rows), t0 + 60_000);
    expect(states[0]).toBe("Done");
    expect(states[1]).toBe("Failed");
    expect(states[5]).toBe("Working on it"); // row 6 follows row 1
    expect(states[6]).toBe("Working on it"); // row 7 follows row 2
    expect(states[7]).toBe("Waiting (1 ahead)"); // row 8 still behind row 3
    expect(states[10]).toBe("Waiting (1 ahead)"); // row 11 behind row 6
  });

  it("keeps showing work in progress for a slow row (19 minutes)", () => {
    const b = batch([item(1, "queued"), item(2, "queued")]);
    expect(labels(b, t0 + 19 * 60_000)).toEqual(["Working on it", "Working on it"]);
  });

  it("shows queued rows as stopped responding only after 20 silent minutes; finished rows keep their result", () => {
    const b = batch([item(1, "done"), item(2, "queued"), item(3, "queued")]);
    expect(labels(b, t0 + 21 * 60_000)).toEqual([
      "Done",
      "Stopped responding",
      "Stopped responding",
    ]);
  });
});

describe("text helpers", () => {
  it("prefers the workflow's own message, then a plain reason", () => {
    expect(failureText({ error: "scrape_failed", message: "Profile is private" })).toBe(
      "Profile is private",
    );
    expect(failureText({ error: "invalid_url", message: null })).toMatch(/not a LinkedIn profile/);
    expect(failureText({ error: "mystery", message: "" })).toBe("This row did not finish.");
  });

  it("formats durations without promising anything", () => {
    expect(formatDuration(42_000)).toBe("42s");
    expect(formatDuration(185_000)).toBe("3m 05s");
    expect(formatDuration(3_780_000)).toBe("1h 3m");
  });

  it("copies only finished DMs, in order", () => {
    const b = batch([
      item(2, "done", { dm: "Second", fullName: "Bo" }),
      item(1, "done", { dm: "First" }),
      item(3, "failed"),
      item(4, "queued"),
    ]);
    expect(copyAllText(b)).toBe(
      "https://www.linkedin.com/in/p1\nhttps://www.linkedin.com/in/p1\nFirst\n\nBo\nhttps://www.linkedin.com/in/p2\nSecond",
    );
  });
});
