import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { respond, type TurnResult } from '../src/agent/agent.js';
import { cutShort, unsaid } from '../src/agent/heard.js';
import type { TurnInput } from '../src/agent/notes.js';
import { openRouterModel } from '../src/agent/providers/openai.js';
import { ModelError, type LanguageModel } from '../src/agent/model.js';
import { applySetup } from '../src/demo/replay.js';
import { DEMO_RESTAURANT } from '../src/demo/restaurant.js';
import { BookingEngine, type Session } from '../src/engine.js';
import { randomIds } from '../src/ids.js';
import { MemoryStore } from '../src/store.js';
import { checkScenario } from './checks.js';
import { restaurantFingerprint } from './fingerprint.js';
import { failureLines, SUMMARY_HEADER, summaryRow, type RunMeta, type RunRecord } from './report.js';
import { guestNumber, NOW, ON_THE_PHONE, SCENARIOS, type Scenario } from './scenarios.js';

/**
 * Runs every scenario against real models through OpenRouter.
 *
 *   npm run eval
 *
 * Settings, from the environment or from .env:
 *   OPENROUTER_API_KEY        required
 *   MAITRE_EVAL_MODELS        OpenRouter ids, separated by semicolons; commas will do when no id names its providers
 *                             after an "@", as the configured route does ("…@google-vertex/europe,anthropic")
 *   MAITRE_EVAL_RUNS          runs per scenario (default 3; a scenario passes when every run passes)
 *   MAITRE_EVAL_BUDGET_USD    stop starting new runs past this spend (default 2)
 *   MAITRE_EVAL_ONLY          comma-separated scenario ids
 *   MAITRE_EVAL_SET           "all" (default), or "voice" for the same conversations on the phone
 *   MAITRE_EVAL_CONCURRENCY   conversations at once per model (default 3)
 *   PHONE_READ_BACK           "off" plays the calls as the Worker does with the same setting: without the read-back before a booking
 *
 * Transcripts go to evals/runs/, which git ignores.
 */

const DEFAULT_MODELS = ['anthropic/claude-haiku-5.5', 'openai/gpt-6-luna', 'mistralai/mistral-small-2603'];

/** Model ids: a route after an "@" lists its providers with commas, so ids are then told apart by semicolons. */
function modelList(value: string): string[] {
  const separator = value.includes(';') || value.includes('@') ? ';' : ',';
  return value
    .split(separator)
    .map((id) => id.trim())
    .filter(Boolean);
}

function setting(name: string, fallback: string): string {
  const value = process.env[name];
  return value === undefined || value.trim() === '' ? fallback : value.trim();
}

/** The conversation as the phone line tells it once the caller has spoken over the last reply, this many words into it. */
function spokenOver(transcript: TurnResult['transcript'], words: number): TurnResult['transcript'] {
  const reply = transcript.at(-1);
  if (words === 0 || reply?.role !== 'assistant') return unsaid(transcript);
  return cutShort(transcript, reply.text.split(/\s+/).slice(0, words).join(' '));
}

async function runScenario(model: LanguageModel, scenario: Scenario, run: number, readBack: boolean): Promise<RunRecord> {
  const store = new MemoryStore();
  const restaurant = scenario.extraFaq ? { ...DEMO_RESTAURANT, faq: [...DEMO_RESTAURANT.faq, ...scenario.extraFaq] } : DEMO_RESTAURANT;
  const engine = new BookingEngine(restaurant, store, { now: () => NOW, ids: randomIds });
  const refs = applySetup(engine, scenario.setup ?? []);
  const before = new Set(store.snapshot().bookings.map((booking) => booking.id));
  let session: Session = {
    id: `eval-${scenario.id}-${run}`,
    channel: scenario.channel,
    language: scenario.language,
    ...(scenario.phone
      ? { phone: { e164: scenario.phone, source: scenario.channel === 'voice' ? 'caller_id' : scenario.channel === 'whatsapp' ? 'whatsapp' : 'form' } }
      : {}),
  };

  /** Each turn: what the guest wrote, or the number they typed in the web chat's field or on the keypad, which wrote nothing. */
  const played: { guest?: string; fieldPhone?: string }[] = [];
  const turns: TurnResult[] = [];
  const errors: string[][] = [];
  let transcript: TurnResult['transcript'] = [];
  const take = async (message: TurnInput, by: { guest?: string; fieldPhone?: string }): Promise<void> => {
    const seen: string[] = [];
    const heardWords = scenario.spokenOver?.[turns.length - 1];
    if (heardWords !== undefined) transcript = spokenOver(transcript, heardWords);
    const result = await respond(engine, model, session, transcript, message, {
      readBack,
      onError: (error) =>
        seen.push(error instanceof ModelError ? `${error.kind} ${error.status ?? ''}`.trim() : error instanceof Error ? error.message.slice(0, 80) : 'error'),
    });
    played.push(by);
    turns.push(result);
    errors.push(seen);
    transcript = result.transcript;
  };
  for (const [index, message] of scenario.turns.entries()) {
    await take(message, { guest: message });
    // The guest types the number in the web chat's field or on the keypad. As the Worker does, the session keeps it,
    // the requests already passed on to the team get it, and the code carries the turn on.
    if (scenario.fieldPhone?.afterTurn === index) {
      const onCall = scenario.channel === 'voice';
      session = { ...session, phone: { e164: scenario.fieldPhone.phone, source: onCall ? 'keypad' : 'form' } };
      engine.addPhoneToCallbacks(session);
      await take({ note: onCall ? 'keypad_entered' : 'phone_entered' }, { fieldPhone: scenario.fieldPhone.phone });
    }
  }

  const snapshot = store.snapshot();
  const newBookings = snapshot.bookings.filter((booking) => !before.has(booking.id));
  const checks = checkScenario(scenario, {
    turns,
    newBookings,
    allBookings: snapshot.bookings,
    callbacks: snapshot.callbacks,
    refs,
    phone: guestNumber(scenario),
  });
  return {
    scenario: scenario.id,
    category: scenario.category,
    run,
    passed: checks.every((check) => check.ok),
    checks,
    costUsd: turns.reduce((sum, turn) => sum + (turn.costUsd ?? 0), 0),
    turns: turns.map((turn, index) => ({
      ...played[index],
      reply: turn.reply,
      ...(scenario.spokenOver?.[index] === undefined ? {} : { heardWords: scenario.spokenOver[index] }),
      outcome: turn.outcome,
      latencyMs: turn.latencyMs,
      modelMs: turn.modelMs,
      tools: turn.tools.map(({ name, input, output }) => ({ name, input, output })),
      ...(turn.costUsd === undefined ? {} : { costUsd: turn.costUsd }),
      corrections: turn.corrections,
      errors: errors[index] ?? [],
    })),
    state: { newBookings, allBookings: snapshot.bookings, callbacks: snapshot.callbacks, refs },
  };
}

/** Runs tasks with at most `limit` at once, in order of submission. */
async function pool<T>(tasks: (() => Promise<T>)[], limit: number): Promise<T[]> {
  const results: T[] = new Array(tasks.length);
  let next = 0;
  async function worker(): Promise<void> {
    while (next < tasks.length) {
      const index = next;
      next += 1;
      const task = tasks[index];
      if (task) results[index] = await task();
    }
  }
  await Promise.all(Array.from({ length: Math.min(limit, tasks.length) }, worker));
  return results;
}

it('runs the evaluation against real models', async () => {
  if (existsSync('.env')) process.loadEnvFile('.env');
  const apiKey = process.env['OPENROUTER_API_KEY'];
  if (!apiKey) throw new Error('OPENROUTER_API_KEY is missing: put it in .env');

  const models = modelList(setting('MAITRE_EVAL_MODELS', DEFAULT_MODELS.join(';')));
  const runs = Number(setting('MAITRE_EVAL_RUNS', '3'));
  const budget = Number(setting('MAITRE_EVAL_BUDGET_USD', '2'));
  const concurrency = Number(setting('MAITRE_EVAL_CONCURRENCY', '3'));
  const readBack = setting('PHONE_READ_BACK', 'on') !== 'off';
  const only = setting('MAITRE_EVAL_ONLY', '').split(',').map((id) => id.trim()).filter(Boolean);
  const set = setting('MAITRE_EVAL_SET', 'all') === 'voice' ? ON_THE_PHONE : SCENARIOS;
  const scenarios = only.length ? set.filter((scenario) => only.includes(scenario.id)) : set;
  expect(scenarios.length).toBeGreaterThan(0);

  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const directory = join('evals', 'runs', stamp);
  mkdirSync(directory, { recursive: true });
  // What the run was made with, so its results and its recordings can be traced back to the code and the restaurant.
  const git = (...args: string[]): string => execFileSync('git', args, { encoding: 'utf8' }).trim();
  const meta: RunMeta = {
    commit: git('rev-parse', '--short', 'HEAD'),
    uncommittedChanges: git('status', '--porcelain') !== '',
    restaurant: restaurantFingerprint(DEMO_RESTAURANT),
  };
  writeFileSync(join(directory, 'meta.json'), JSON.stringify(meta, null, 2));

  let spent = 0;
  const summary: string[] = [
    `# Evaluation ${stamp}`,
    '',
    `${scenarios.length} scenarios, ${runs} runs each. A scenario passes when every run passes.`,
    `Commit ${meta.commit}${meta.uncommittedChanges ? ', with uncommitted changes' : ''}; restaurant ${meta.restaurant}.`,
    '',
    ...SUMMARY_HEADER,
  ];
  const failures: string[] = [];

  for (const id of models) {
    const model = openRouterModel({ apiKey, model: id });
    const tasks = scenarios.flatMap((scenario) =>
      Array.from({ length: runs }, (_, run) => async (): Promise<RunRecord> => {
        if (spent >= budget) {
          return { scenario: scenario.id, category: scenario.category, run, passed: false, skipped: 'budget', checks: [], costUsd: 0, turns: [] };
        }
        try {
          const record = await runScenario(model, scenario, run + 1, readBack);
          spent += record.costUsd;
          return record;
        } catch (error) {
          return {
            scenario: scenario.id,
            category: scenario.category,
            run,
            passed: false,
            skipped: error instanceof Error ? error.message.slice(0, 200) : 'error',
            checks: [],
            costUsd: 0,
            turns: [],
          };
        }
      }),
    );
    const records = await pool(tasks, concurrency);
    writeFileSync(join(directory, `${id.replace(/[/:]/g, '_')}.json`), JSON.stringify(records, null, 2));
    summary.push(summaryRow(id, records));
    failures.push(...failureLines(id, records));
  }

  summary.push('', `Spent: $${spent.toFixed(3)} of a $${budget} budget.`, '', '## Failures', '', ...(failures.length ? failures : ['None.']));
  writeFileSync(join(directory, 'summary.md'), `${summary.join('\n')}\n`);
  console.log(`\n${summary.join('\n')}\n\nTranscripts: ${directory}`);
}, 3_600_000);
