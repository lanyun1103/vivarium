import assert from "node:assert/strict";
import { test } from "node:test";
import {
  agentStatusLabel,
  agentWorldState,
} from "../packages/web/src/lib/worldState.ts";
import type {
  AgentSummary,
  SessionSummary,
} from "../packages/web/src/api/types.ts";
import { sessionState } from "../packages/web/src/lib/sessionState.ts";

const now = Date.parse("2026-11-01T12:00:00Z");
const agent = {
  agent_id: "tianyan",
  session_count: 1,
  running_count: 0,
} as AgentSummary;
const session = {
  session_id: "test",
  agent_id: "tianyan",
  updated_at: new Date(now).toISOString(),
  ended_at: null,
  outcome: null,
} as SessionSummary;

test("activity reflects the matching agent's actual open session", () => {
  assert.equal(agentWorldState(agent, [session], now), "running");
  assert.equal(
    agentWorldState(agent, [{ ...session, agent_id: "company" }], now),
    "idle",
  );
});

test("quiet or incompletely loaded open sessions are not called resting or awaiting input", () => {
  const quiet = {
    ...session,
    updated_at: new Date(now - 180_000).toISOString(),
  };
  assert.equal(agentWorldState(agent, [quiet], now), "stalled");
  assert.equal(agentStatusLabel(agent, "stalled"), "暂无更新");
  assert.equal(
    agentWorldState({ ...agent, running_count: 1 }, [], now),
    "stalled",
  );
});

test("completion celebration expires, and cannot hide another unfinished session", () => {
  const completed = {
    ...session,
    ended_at: session.updated_at,
    outcome: "success",
  };
  assert.equal(agentWorldState(agent, [completed], now), "success");
  assert.equal(agentWorldState(agent, [completed], now + 61_000), "idle");
  const quiet = {
    ...session,
    session_id: "still-open",
    updated_at: new Date(now - 180_000).toISOString(),
  };
  assert.equal(agentWorldState(agent, [completed, quiet], now), "stalled");
});

test("only the inbox with actual sessions is described as needing sorting", () => {
  assert.equal(
    agentStatusLabel({ ...agent, agent_id: "inbox" }, "stalled"),
    "有任务待分拣",
  );
  assert.equal(
    agentStatusLabel({ ...agent, agent_id: "inbox", session_count: 0 }, "idle"),
    "休息中",
  );
});

test("explicit pause and human wait override fresh heartbeat activity", () => {
  for (const state of ["paused", "waiting_input"] as const) {
    const stopped = { ...session, runtime_state: state };
    assert.equal(sessionState(stopped, now), state);
    assert.equal(agentWorldState(agent, [stopped], now), "stalled");
  }
});

test("running tolerates long tool work but loses certainty after a liveness timeout", () => {
  const old = {
    ...session,
    updated_at: new Date(now - 3_600_000).toISOString(),
  };
  assert.equal(
    sessionState({ ...old, runtime_state: "running" }, now),
    "quiet",
  );
  assert.equal(
    sessionState(
      {
        ...session,
        runtime_state: "running",
        updated_at: new Date(now - 300_000).toISOString(),
      },
      now,
    ),
    "running",
  );
  assert.equal(sessionState(old, now), "quiet");
});

test("terminal outcomes override every stale runtime state", () => {
  for (const state of ["paused", "waiting_input", "running"] as const) {
    assert.equal(
      sessionState(
        { ...session, runtime_state: state, outcome: "success" },
        now,
      ),
      "completed",
    );
    assert.equal(
      sessionState(
        { ...session, runtime_state: state, outcome: "failed" },
        now,
      ),
      "failed",
    );
    assert.equal(
      sessionState(
        { ...session, runtime_state: state, ended_at: session.updated_at },
        now,
      ),
      "cancelled",
    );
  }
});
