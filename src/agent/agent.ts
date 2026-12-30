import { normalizeReference, type BookingEngine, type Session } from '../engine.js';
import { messages } from '../i18n/index.js';
import { bookingWaitsForPhone, isLookup, runTool, toolDefinitions, type ToolOutput } from '../tools.js';
import { leavesCancellingOpen, leavesOpen } from './answer.js';
import {
  comparable,
  dropGuessedTitles,
  dropNameVocatives,
  dropSpokenReferences,
  enforceAllergenRelay,
  promisesTeam,
  referencesIn,
  sheetSentences,
} from './guards.js';
import { addUsage, NO_USAGE, type LanguageModel, type TranscriptEntry, type Usage } from './model.js';
import { NOTES, ownWords, type TurnInput } from './notes.js';
import { buildSystemPrompt } from './prompt.js';
import { sanitizeReply } from './sanitize.js';
import { heardAny, sayBackFirst, toSayBack } from './say-back.js';
import { utf8Length } from './size.js';

export interface AgentOptions {
  /** Model calls allowed in one turn before giving up: a guard against loops. */
  maxModelCalls?: number;
  maxOutputTokens?: number;
  /** UTF-8 bytes the tools may add to one turn: past them a lookup is left out, and then nothing more is run. */
  maxToolBytes?: number;
  /** Hears about failures that the guest only sees as a polite message. */
  onError?: (error: unknown) => void;
  /** Milliseconds, for latency. Injected so tests are predictable. */
  clock?: () => number;
  /** Hears the tools the model is about to run, before they run: the phone line says a short line meanwhile. */
  onToolCalls?: (names: readonly string[]) => void;
  /** False lets the model book on the phone before the caller has heard the booking back. */
  readBack?: boolean;
}

export interface ToolRecord {
  name: string;
  input: unknown;
  output: ToolOutput;
  ms: number;
}

/** What a turn did, read from the engine's answers and never from the reply: what a chat or a dashboard shows besides the words. */
export interface TurnEffects {
  /** Bookings made, moved, or asked for again in this turn. */
  booked: { reference: string; date: string; time: string; partySize: number }[];
  /** A request passed to the team, which will call the guest back. */
  passedToTeam: boolean;
  /** The web chat should now show its phone field. */
  askForPhone: boolean;
  /** The phone line hangs up once this reply has been heard: the caller was ending the call. */
  hangUp: boolean;
}

export function turnEffects(tools: readonly { name: string; output: ToolOutput }[]): TurnEffects {
  const booked: TurnEffects['booked'] = [];
  for (const tool of tools) {
    // A guest who asks for the same booking twice gets the one they already have: it is theirs all the same.
    const made =
      (tool.name === 'book_table' && (tool.output.status === 'booked' || tool.output.status === 'duplicate')) ||
      (tool.name === 'change_booking' && tool.output.status === 'changed');
    const booking = tool.output['booking'] as { reference?: unknown; date?: unknown; time?: unknown; partySize?: unknown } | undefined;
    if (made && booking && typeof booking.reference === 'string' && typeof booking.date === 'string' && typeof booking.time === 'string') {
      booked.push({ reference: booking.reference, date: booking.date, time: booking.time, partySize: Number(booking.partySize) });
    }
  }
  return {
    booked,
    passedToTeam: tools.some((tool) => (tool.name === 'hand_over' && tool.output.status === 'recorded') || tool.output['passedToTeam'] === true),
    askForPhone: tools.some((tool) => tool.output.status === 'phone_required' || tool.output['needsPhone'] === true),
    hangUp: tools.some((tool) => tool.name === 'end_call' && tool.output.status === 'ending'),
  };
}

/** What a turn did to bookings, for the conversation as the dashboard shows it: each one made, moved or cancelled. */
export interface TurnEvents {
  /** Bookings made in this turn, with the name each is under. A booking asked for again is not a new one. */
  booked: { reference: string; date: string; time: string; partySize: number; guestName: string }[];
  /** Bookings moved in this turn, as they are now. */
  changed: { reference: string; date: string; time: string; partySize: number }[];
  cancelled: { reference: string }[];
}

export function turnEvents(tools: readonly { name: string; output: ToolOutput }[]): TurnEvents {
  const events: TurnEvents = { booked: [], changed: [], cancelled: [] };
  for (const tool of tools) {
    const booking = tool.output['booking'] as { reference?: unknown; date?: unknown; time?: unknown; partySize?: unknown; guestName?: unknown } | undefined;
    if (!booking || typeof booking.reference !== 'string') continue;
    const when = typeof booking.date === 'string' && typeof booking.time === 'string' ? { date: booking.date, time: booking.time } : undefined;
    if (tool.name === 'book_table' && tool.output.status === 'booked' && when) {
      events.booked.push({ reference: booking.reference, ...when, partySize: Number(booking.partySize), guestName: String(booking.guestName ?? '') });
    } else if (tool.name === 'change_booking' && tool.output.status === 'changed' && when) {
      events.changed.push({ reference: booking.reference, ...when, partySize: Number(booking.partySize) });
    } else if (tool.name === 'cancel_booking' && tool.output.status === 'cancelled') {
      events.cancelled.push({ reference: booking.reference });
    }
  }
  return events;
}

/** Whether a turn made, moved or cancelled a booking. */
function changedABooking(tools: readonly { name: string; output: ToolOutput }[]): boolean {
  const events = turnEvents(tools);
  return events.booked.length + events.changed.length + events.cancelled.length > 0;
}

/** What end_call answers on the phone: the reply the model writes is the last of the call. */
const ENDING: ToolOutput = { status: 'ending', instruction: 'Write your goodbye now: the line hangs up once it has been heard.' };

const KEPT_OPEN: ToolOutput = { status: 'kept_open', instruction: 'The reply asked the caller something, so the line stayed open for the answer.' };

/** A lookup whose answer does not fit in what the turn's tools may still add: the model reads none of it. */
const TOO_LONG: ToolOutput = {
  status: 'too_long',
  instruction:
    'This answer is too long to read now. Ask for less if the tool can narrow it (one category, one day); otherwise tell the guest you cannot answer this here and offer hand_over.',
};

/** A tool call made once the turn's tools had added all they may: it was not run. */
const NOT_RUN: ToolOutput = {
  status: 'not_run',
  instruction:
    'Too much was looked up in this turn, so this call was not run and nothing was done. Answer the guest with what you already have, and never say this was done: if they asked for it, ask them to say it again.',
};

/** A reply that asks the caller something waits for the answer: it is never the last of a call. */
const ASKS = /[?¿]/;

export type TurnOutcome = 'answered' | 'failed_handed_over' | 'failed_retry' | 'empty_message';

/** A rule the code enforced because the model did not follow it on its own. */
export type Correction =
  | 'allergen_relay'
  | 'guessed_title'
  | 'name_vocative'
  | 'spoken_reference'
  | 'kept_promise'
  | 'needless_hand_over'
  | 'question_at_goodbye'
  | 'booking_at_goodbye'
  | 'asked_first'
  | 'said_back_first'
  | 'said_back';

/** Whether the last booking the conversation tried waits only for the guest's number. */
export function waitsForNumber(transcript: readonly TranscriptEntry[]): boolean {
  for (let index = transcript.length - 1; index >= 0; index -= 1) {
    const entry = transcript[index];
    if (entry?.role === 'tool' && entry.name === 'book_table') return entry.output.status === 'phone_required';
  }
  return false;
}

/**
 * A hand_over for no stated reason while a booking waits only for the number is
 * a model taking that wait for a failure: the team would call back about a table
 * the caller was about to book, and the caller would hear it could not be made.
 * Large groups, events and complaints go to the team as ever.
 */
function needlessHandOver(name: string, input: unknown, transcript: readonly TranscriptEntry[]): boolean {
  return name === 'hand_over' && (input as { reason?: unknown } | null)?.reason === 'other' && waitsForNumber(transcript);
}

/**
 * A booking is cancelled or moved only once the guest has been told which one
 * and has answered, whatever the model read or was told: in a reply after the
 * one where the conversation first saw it, and never on a "wait", a "not
 * Friday" or a "keep it". A move on the phone is said back in full, and what
 * the caller has to agree to is that (`sayBackFirst`).
 * A booking that is not theirs to change gets the tool's own answer, which
 * changes nothing either.
 */
function askFirst(engine: BookingEngine, session: Session, name: string, input: unknown, earlier: readonly TranscriptEntry[]): ToolOutput | undefined {
  if (name !== 'cancel_booking' && name !== 'change_booking') return undefined;
  const reference = normalizeReference((input as { reference?: unknown } | null)?.reference);
  if (!reference) return undefined;
  const seen = earlier.findIndex((entry) => entry.role === 'tool' && referencesIn([entry.output]).includes(reference));
  const saidBack = name === 'change_booking' && session.channel === 'voice';
  if (seen >= 0 && (saidBack || agreesTo(name, earlier.slice(seen)))) return undefined;
  const mine = engine.myBookings(session);
  const booking = mine.status === 'ok' ? mine.bookings.find((candidate) => candidate.reference === reference) : undefined;
  if (!booking) return undefined;
  return {
    status: 'confirm_first',
    booking,
    instruction:
      'Nothing was cancelled or changed: the guest has yet to say yes to it. Repeat the booking to them and ask for a clear yes. Call the tool again in a later reply, once they have answered yes.',
  };
}

/** Whether the guest has been told of a booking since the conversation first saw it, and their last message goes along with it. */
function agreesTo(name: 'cancel_booking' | 'change_booking', since: readonly TranscriptEntry[]): boolean {
  const answer = since.at(-1);
  const leavesItOpen = name === 'cancel_booking' ? leavesCancellingOpen : leavesOpen;
  return heardAny(since) && answer?.role === 'user' && !leavesItOpen(answer.text);
}

/** Whether the conversation has already passed something to the team: by hand_over, or by an allergen question the sheet could not answer. */
function passedOn(transcript: readonly TranscriptEntry[]): boolean {
  return transcript.some(
    (entry) => entry.role === 'tool' && ((entry.name === 'hand_over' && entry.output.status === 'recorded') || entry.output['passedToTeam'] === true),
  );
}

export interface TurnResult {
  /** What the guest sees or hears. */
  reply: string;
  /** The conversation including this turn, to pass to the next one. */
  transcript: TranscriptEntry[];
  tools: ToolRecord[];
  usage: Usage;
  /** Sum of the costs providers reported. Missing when one call did not report it. */
  costUsd?: number;
  modelCalls: number;
  /** From the guest's message to the reply, tools included. */
  latencyMs: number;
  /** Time spent waiting for the model alone, per call. */
  modelMs: number[];
  /** Who served each model call, when a router chose: a provider that changes loses the prompt cache. */
  servedBy?: string[];
  outcome: TurnOutcome;
  /** Rules the code had to enforce in this turn: how far the model can be trusted on its own. */
  corrections: Correction[];
}

const MAX_MESSAGE_LENGTH = 2000;
const MAX_TRANSCRIPT_ENTRIES = 60;
/**
 * The most a conversation's past may weigh when it is sent again, in UTF-8 bytes: some twenty thousand tokens,
 * going by the rules and the tools, whose twelve thousand bytes are about five thousand (evals/RESULTS.md,
 * run J). A count of entries alone let sixty long tool answers ride along with every call.
 */
export const MAX_TRANSCRIPT_BYTES = 48_000;
/**
 * A past over a limit is cut down to this share of it, not just back under it. Cut to the limit, a long
 * conversation lost its oldest turn at every turn: it began at another message each time, and the provider's
 * cache of the conversation, which only serves a beginning it has already read, was written again every turn.
 */
const KEPT_WHEN_CUT = 2 / 3;
/**
 * The most the tools may add to one turn, in UTF-8 bytes. The longest menu a restaurant may write fits
 * (SETTINGS_LIMITS in config.ts): only a turn that looks everything up over and over meets this.
 */
export const MAX_TURN_TOOL_BYTES = 40_000;
/** The most the model writes in one call, in tokens, unless whoever calls `respond` says otherwise. */
export const MAX_OUTPUT_TOKENS = 700;

/** Where the earliest guest message is from which the conversation fits, read from its end backwards; its length when not even the last turn does. */
function earliestThatFits(transcript: readonly TranscriptEntry[], sizes: readonly number[], maxEntries: number, maxBytes: number): number {
  let start = transcript.length;
  let bytes = 0;
  for (let index = transcript.length - 1; index >= 0 && transcript.length - index <= maxEntries; index -= 1) {
    bytes += sizes[index] ?? 0;
    if (bytes > maxBytes) break;
    if (transcript[index]?.role === 'user') start = index;
  }
  return start;
}

/**
 * Keeps a long conversation within bounds, in entries and in bytes, by dropping
 * its oldest part, always cutting before a guest message so no tool result is
 * left without its call. Once over a bound it is cut well under it
 * (KEPT_WHEN_CUT), so the turns that follow begin at the same message.
 */
export function trimTranscript(
  transcript: readonly TranscriptEntry[],
  maxEntries = MAX_TRANSCRIPT_ENTRIES,
  maxBytes = MAX_TRANSCRIPT_BYTES,
): TranscriptEntry[] {
  const sizes = transcript.map((entry) => utf8Length(JSON.stringify(entry)));
  if (transcript.length <= maxEntries && sizes.reduce((sum, size) => sum + size, 0) <= maxBytes) return [...transcript];
  const roomy = earliestThatFits(transcript, sizes, Math.floor(maxEntries * KEPT_WHEN_CUT), Math.floor(maxBytes * KEPT_WHEN_CUT));
  // A last turn too heavy for that share is still kept when it fits the bounds themselves: the guest's next words follow from it.
  return transcript.slice(roomy < transcript.length ? roomy : earliestThatFits(transcript, sizes, maxEntries, maxBytes));
}

/**
 * One turn of the conversation: the guest's message in, the reply out. A turn
 * the code starts in the guest's place is given as a note, by its name (NOTES).
 *
 * The model may call tools several times before answering. If anything fails,
 * or the model loops, the guest gets a message written by the code, never an
 * error, and when the conversation has a phone number the team is asked to
 * call back.
 */
export async function respond(
  engine: BookingEngine,
  model: LanguageModel,
  session: Session,
  transcript: readonly TranscriptEntry[],
  message: TurnInput,
  options: AgentOptions = {},
): Promise<TurnResult> {
  const clock = options.clock ?? (() => Date.now());
  const started = clock();
  const words = messages(session.language);
  const text = typeof message === 'string' ? ownWords(message.trim().slice(0, MAX_MESSAGE_LENGTH)) : NOTES[message.note];

  if (text === '') {
    return {
      reply: words.emptyMessage(),
      transcript: [...transcript],
      tools: [],
      usage: NO_USAGE,
      modelCalls: 0,
      latencyMs: clock() - started,
      modelMs: [],
      outcome: 'empty_message',
      corrections: [],
    };
  }

  // A conversation that ends with the guest's words lost the reply to them, which the caller never heard:
  // what they said then and say now is one message.
  const earlier = trimTranscript(transcript);
  const unanswered = earlier.at(-1);
  const working: TranscriptEntry[] =
    unanswered?.role === 'user' ? [...earlier.slice(0, -1), { role: 'user', text: `${unanswered.text} ${text}` }] : [...earlier, { role: 'user', text }];
  const tools: ToolRecord[] = [];
  const modelMs: number[] = [];
  const servedBy: string[] = [];
  // Rules the code enforced on the tool calls, before the reply.
  const guarded: Correction[] = [];
  let usage: Usage = NO_USAGE;
  let costUsd: number | undefined = 0;
  const system = buildSystemPrompt(engine.config, session.language, session.channel, engine.now());
  const offered = toolDefinitions(session.channel);
  const maxCalls = options.maxModelCalls ?? 6;
  const maxToolBytes = options.maxToolBytes ?? MAX_TURN_TOOL_BYTES;
  let toolBytes = 0;
  // Where this turn's entries begin, after the guest's message.
  const turnStart = working.length;

  /** end_call taken back when the reply asks the caller something: the line stays open for the answer. */
  const keepLineOpen = (): boolean => {
    let kept = false;
    for (const tool of tools) {
      if (tool.name === 'end_call' && tool.output.status === 'ending') {
        tool.output = KEPT_OPEN;
        kept = true;
      }
    }
    for (let index = turnStart; index < working.length; index += 1) {
      const entry = working[index];
      if (entry?.role === 'tool' && entry.name === 'end_call' && entry.output.status === 'ending') working[index] = { ...entry, output: KEPT_OPEN };
    }
    return kept;
  };

  const finish = (reply: string, outcome: TurnOutcome, corrections: Correction[] = []): TurnResult => {
    working.push({ role: 'assistant', text: reply, toolCalls: [] });
    return {
      reply,
      transcript: working,
      tools,
      usage,
      ...(costUsd === undefined ? {} : { costUsd }),
      modelCalls: modelMs.length,
      latencyMs: clock() - started,
      modelMs,
      ...(servedBy.length > 0 ? { servedBy } : {}),
      outcome,
      corrections,
    };
  };

  const fail = (error: unknown): TurnResult => {
    options.onError?.(error);
    // An apology is never the last thing a caller hears: the line stays open.
    keepLineOpen();
    if (!session.phone) return finish(words.failureRetry(), 'failed_retry');
    try {
      const recorded = engine.requestCallback(session, {
        reason: 'other',
        summary: `The assistant could not finish answering: "${text.slice(0, 300)}"`,
      });
      if (recorded.status === 'recorded') return finish(words.failureHandedOver(), 'failed_handed_over');
    } catch (callbackError) {
      // The guest is only told the team will call when the request was really recorded.
      options.onError?.(callbackError);
    }
    return finish(words.failureRetry(), 'failed_retry');
  };

  for (let call = 0; call < maxCalls; call += 1) {
    const before = clock();
    let response;
    try {
      response = await model.complete({
        system,
        transcript: working,
        tools: offered,
        maxOutputTokens: options.maxOutputTokens ?? MAX_OUTPUT_TOKENS,
      });
    } catch (error) {
      modelMs.push(clock() - before);
      return fail(error);
    }
    modelMs.push(clock() - before);
    if (response.servedBy) servedBy.push(response.servedBy);
    usage = addUsage(usage, response.usage);
    costUsd = costUsd === undefined || response.costUsd === undefined ? undefined : costUsd + response.costUsd;

    // The phone's goodbye, written with end_call: it is the last reply of the call, and needs no other model call.
    const goodbye =
      session.channel === 'voice' &&
      response.toolCalls.length > 0 &&
      response.toolCalls.every((toolCall) => toolCall.name === 'end_call') &&
      response.text.trim() !== '';
    if (goodbye) {
      // The call first, then its words as the reply: the conversation reads as it would with a second model call.
      working.push({ role: 'assistant', text: '', toolCalls: response.toolCalls });
      for (const toolCall of response.toolCalls) {
        tools.push({ name: toolCall.name, input: toolCall.input, output: ENDING, ms: 0 });
        working.push({ role: 'tool', callId: toolCall.id, name: toolCall.name, output: ENDING });
      }
    }

    if (response.toolCalls.length === 0 || goodbye) {
      const cleaned = sanitizeReply(response.text, session.channel, session.language);
      if (cleaned === '') return fail(new Error('The model answered with an empty message'));
      const corrections: Correction[] = [...guarded];
      let reply = cleaned;
      const relay = enforceAllergenRelay(reply, tools);
      if (relay.corrected) {
        reply = sanitizeReply(relay.reply, session.channel, session.language);
        corrections.push('allergen_relay');
      }
      const untitled = dropGuessedTitles(reply);
      if (untitled.corrected) {
        reply = untitled.reply;
        corrections.push('guessed_title');
      }
      // The names the model booked or held under in this conversation, as its own tool calls gave them.
      const names = working.flatMap((entry) =>
        entry.role === 'assistant' ? entry.toolCalls.map((call) => (call.input as Record<string, unknown> | null)?.['guestName']) : [],
      );
      const unnamed = dropNameVocatives(reply, names.filter((name): name is string => typeof name === 'string'));
      if (unnamed.corrected) {
        reply = unnamed.reply;
        corrections.push('name_vocative');
      }
      if (session.channel === 'voice') {
        // Any reference the conversation has seen, this turn's or an earlier one's.
        const references = referencesIn(working.flatMap((entry) => (entry.role === 'tool' ? [entry.output] : [])));
        const unread = dropSpokenReferences(reply, references);
        if (unread.corrected) {
          reply = unread.reply;
          corrections.push('spoken_reference');
        }
      }
      // What a booking waits to be agreed to is said in the code's words. The kitchen's sheet, asked about in the same
      // breath, keeps its own.
      const saidBack = toSayBack(tools);
      if (saidBack !== undefined && !comparable(reply).includes(comparable(saidBack))) {
        reply = [...sheetSentences(tools), saidBack].join(' ');
        corrections.push('said_back');
      }
      // A promise to the guest is kept by code: told the team has their request, the team gets it,
      // even when the model said so without calling hand_over.
      if (promisesTeam(reply) && !passedOn(working) && waitsForNumber(working) && (session.channel === 'voice' || session.channel === 'web')) {
        // Waiting only for the number, the team has nothing to call back about: the guest is asked for it instead.
        reply = words.bookingNeedsNumber(session.channel);
        if (!corrections.includes('needless_hand_over')) corrections.push('needless_hand_over');
      } else if (promisesTeam(reply) && !passedOn(working)) {
        const input = { reason: 'other', summary: `Told the team would get back to them, from: "${text.slice(0, 300)}"` };
        const output = runTool(engine, session, 'hand_over', input, options.onError);
        if (output.status === 'recorded') {
          // Written into the conversation as the call the model should have made, so it is never passed on twice.
          const callId = `kept-promise-${working.length}`;
          working.push({ role: 'assistant', text: '', toolCalls: [{ id: callId, name: 'hand_over', input }] });
          working.push({ role: 'tool', callId, name: 'hand_over', output });
          tools.push({ name: 'hand_over', input, output, ms: 0 });
          corrections.push('kept_promise');
        }
      }
      // The line hangs up after a goodbye, never after a question: the caller would be cut off before answering. A
      // booking said back asks for an answer even when it asks for the number rather than for a yes.
      if ((ASKS.test(reply) || saidBack !== undefined) && keepLineOpen()) corrections.push('question_at_goodbye');
      // Nor on the reply that says what was just booked, moved or cancelled: the caller hears it first, and may have
      // something to put right. A model that booked from one sentence said goodbye and hung up in the same breath
      // (evaluation of 14 November, on the phone).
      else if (changedABooking(tools) && keepLineOpen()) corrections.push('booking_at_goodbye');
      return finish(reply, 'answered', corrections);
    }

    working.push({ role: 'assistant', text: response.text, toolCalls: response.toolCalls });
    // The phone says a short line while the restaurant's errands run; a goodbye being written needs none.
    const errands = response.toolCalls.map((toolCall) => toolCall.name).filter((name) => name !== 'end_call');
    try {
      if (errands.length > 0) options.onToolCalls?.(errands);
    } catch (error) {
      // Whoever listens cannot break the turn: the guest still gets the answer.
      options.onError?.(error);
    }
    let insists = false;
    for (const toolCall of response.toolCalls) {
      const toolStarted = clock();
      const needless = needlessHandOver(toolCall.name, toolCall.input, working);
      if (needless) guarded.push('needless_hand_over');
      // The turns before this one: what the guest has had the chance to answer.
      const answered = working.slice(0, turnStart);
      const unasked = askFirst(engine, session, toolCall.name, toolCall.input, answered);
      if (unasked) guarded.push('asked_first');
      const noRoom = toolBytes >= maxToolBytes;
      // It may pass the booking to the team, which a turn with no room left could not tell the model.
      const unheard = unasked || noRoom || options.readBack === false ? undefined : sayBackFirst(engine, session, toolCall.name, toolCall.input, answered);
      if (unheard) {
        insists = guarded.includes('said_back_first');
        if (!insists) guarded.push('said_back_first');
      }
      const kept = unasked ?? unheard;
      let output: ToolOutput;
      if (toolCall.name === 'end_call' && session.channel === 'voice') output = ENDING;
      else if (needless) output = { status: 'not_needed', instruction: bookingWaitsForPhone(session.channel) };
      else if (noRoom) output = NOT_RUN;
      else if (kept) output = kept;
      else {
        output = runTool(engine, session, toolCall.name, toolCall.input, options.onError);
        const bytes = utf8Length(JSON.stringify(output));
        // A lookup that does not fit is left out. What a tool did is always told, and counts against what follows.
        if (toolBytes + bytes > maxToolBytes && isLookup(toolCall.name)) output = TOO_LONG;
        else toolBytes += bytes;
      }
      tools.push({ name: toolCall.name, input: toolCall.input, output, ms: clock() - toolStarted });
      working.push({ role: 'tool', callId: toolCall.id, name: toolCall.name, output });
    }
    // Told to say it back first, the model booked again: the caller hears it now, before it uses up the turn.
    const saidBack = insists ? toSayBack(tools) : undefined;
    if (saidBack !== undefined) {
      keepLineOpen();
      return finish([...sheetSentences(tools), saidBack].join(' '), 'answered', [...guarded, 'said_back']);
    }
  }

  return fail(new Error(`No answer after ${maxCalls} model calls`));
}
