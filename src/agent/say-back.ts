import { localNow } from '../calendar.js';
import { checkedRequest, normalizeReference, SUMMARY_MAX, type BookRequest, type BookingEngine, type Session } from '../engine.js';
import { formatDate, formatTime, messages, type BookingDetails, type Language } from '../i18n/index.js';
import { bookingWaitsForPhone, type ToolOutput } from '../tools.js';
import { comparable } from './guards.js';
import type { TranscriptEntry } from './model.js';

/**
 * How far the voice may be behind what the line says was heard of a reply cut short, in words. The line works it out
 * from the pace of the speech, and a number takes longer to say than to read: with a day, an hour and a year in the
 * sentence it ran up to seven words ahead (twelve sentences in three languages, 29 December).
 */
const UNSURE_WORDS = 10;
/** The times a booking is said back in one call before the team takes it from there. */
const TIMES_SAID_BACK = 2;

/** A reply the caller answered with anything but a no, as far as they surely heard it. */
interface Answered {
  text: string;
  /** It offered other days and hours in place of the one they wanted: choosing one is not hearing it back. */
  offer: boolean;
}

/**
 * On the phone nothing is booked or moved until the caller has heard it from
 * the assistant and answered. A word recognition got wrong is only put right by
 * whoever hears it, and a caller who speaks over the details, or types their
 * number over them, has heard nothing: what they have yet to hear is said to
 * them first, and only that. Missed once, it is said again in a short question.
 * Missed twice, the team calls them about it: nobody is asked for ever, and
 * nothing is booked that they never agreed to.
 */
export function sayBackFirst(
  engine: BookingEngine,
  session: Session,
  name: string,
  input: unknown,
  earlier: readonly TranscriptEntry[],
): ToolOutput | undefined {
  if (session.channel !== 'voice' || !(name === 'book_table' || (name === 'change_booking' && session.phone))) return undefined;
  const asked = (input ?? {}) as Record<string, unknown>;
  const moving = name === 'change_booking' ? normalizeReference(asked['reference']) : undefined;
  const booking = name === 'book_table' ? newBooking(engine, session, asked) : movedBooking(engine, session, moving, asked['holdId']);
  if (!booking) return undefined;
  const { language } = session;
  const unheard = yetToHear(booking, language, answeredReplies(earlier));
  if (saysNothing(unheard)) return undefined;
  const words = messages(language);
  const sentence = 'Reply with the `sayExactly` sentence, word for word, after anything else they asked.';
  const times = timesSaidBack(unheard, language, earlier);
  const again = times >= 1;
  // Typing the number is a yes as good as saying it. Without one there is nobody for the team to call.
  if (!session.phone) {
    return {
      status: 'phone_required',
      sayExactly: [words.sayBack(unheard, { waitsFor: 'number', again })],
      instruction: `${sentence} ${bookingWaitsForPhone(session.channel)}`,
    };
  }
  if (times >= TIMES_SAID_BACK) {
    const passed = engine.requestCallback(session, { reason: 'other', summary: words.bookingToConfirm(booking, moving).slice(0, SUMMARY_MAX) });
    if (passed.status === 'recorded') {
      return {
        status: 'passed_to_team',
        passedToTeam: true,
        sayExactly: [words.bookingUnconfirmed(moving !== undefined)],
        instruction: `Nothing was booked or changed: the caller agreed to the details neither time, so the team has them and will call. ${sentence}`,
      };
    }
  }
  return {
    status: 'confirm_first',
    sayExactly: [words.sayBack(unheard, { waitsFor: 'yes', again })],
    instruction: `Nothing was booked or changed: the caller hears it first. ${sentence} Once they have answered yes, call ${name} again with the same details; if they correct one, use theirs.`,
  };
}

/** The sentence a turn's booking waits on, unless the turn has set another table aside since. */
export function toSayBack(tools: readonly { name: string; output: ToolOutput }[]): string | undefined {
  let sentence: string | undefined;
  for (const { name, output } of tools) {
    if (books(name)) sentence = sentenceOf(output);
    else if (name === 'find_table' && output.status === 'available') sentence = undefined;
  }
  return sentence;
}

function books(name: string): boolean {
  return name === 'book_table' || name === 'change_booking';
}

function sentenceOf(output: ToolOutput): string | undefined {
  const sentences = output['sayExactly'];
  return Array.isArray(sentences) && typeof sentences[0] === 'string' ? sentences[0] : undefined;
}

/** What a new booking says of itself. Undefined when it would be refused: the tool says why. */
function newBooking(engine: BookingEngine, session: Session, asked: Record<string, unknown>): BookingDetails | undefined {
  const request = checkedRequest(asked as unknown as BookRequest);
  const table = heldTable(engine, session, asked['holdId']);
  if ('problems' in request || !table) return undefined;
  const { guestName: name, allergies, notes } = request;
  return { ...table, name, ...(allergies.length > 0 ? { allergies } : {}), ...(notes ? { notes } : {}) };
}

/** What a booking is moved to. Undefined when it is not theirs to move. */
function movedBooking(engine: BookingEngine, session: Session, reference: string | undefined, holdId: unknown): BookingDetails | undefined {
  const mine = engine.myBookings(session);
  const theirs = mine.status === 'ok' && mine.bookings.some((booking) => booking.reference === reference);
  return theirs ? heldTable(engine, session, holdId) : undefined;
}

function heldTable(engine: BookingEngine, session: Session, holdId: unknown): BookingDetails | undefined {
  const held = engine.held(session, holdId);
  if (!held) return undefined;
  const today = localNow(engine.now(), engine.config.timeZone).date;
  return { partySize: held.partySize, date: formatDate(held.date, session.language, today), time: formatTime(held.time, session.language) };
}

function answeredReplies(earlier: readonly TranscriptEntry[]): Answered[] {
  const answered: Answered[] = [];
  let offer = false;
  let reply: Answered | undefined;
  for (const entry of earlier) {
    if (entry.role === 'tool' && entry.output.status === 'available') offer = false;
    else if (entry.role === 'tool' && entry.output['alternatives'] !== undefined) offer = true;
    else if (isReply(entry)) reply = { text: comparable(entry.cutShort ? surelyHeard(entry.text) : entry.text), offer };
    else if (entry.role === 'user') {
      if (reply && !saysNo(entry.text)) answered.push(reply);
      reply = undefined;
    }
  }
  return answered;
}

function isReply(entry: TranscriptEntry): entry is Extract<TranscriptEntry, { role: 'assistant' }> {
  return entry.role === 'assistant' && entry.toolCalls.length === 0;
}

function surelyHeard(text: string): string {
  return text.split(/\s+/).slice(0, -UNSURE_WORDS).join(' ');
}

/**
 * The times these very details have been said back without the caller hearing them. One they spoke on before it began
 * counts for half: it is not in the conversation, and they may only have been finishing their sentence.
 */
function timesSaidBack(unheard: BookingDetails, language: Language, earlier: readonly TranscriptEntry[]): number {
  let times = 0;
  let waiting = false;
  for (const entry of earlier) {
    if (entry.role === 'tool' && books(entry.name)) {
      const sentence = sentenceOf(entry.output);
      waiting = sentence !== undefined && saysNothing(yetToHear(unheard, language, [{ text: comparable(sentence), offer: false }]));
    } else if (waiting && (isReply(entry) || entry.role === 'user')) {
      times += entry.role === 'user' ? 0.5 : 1;
      waiting = false;
    }
  }
  return times;
}

function saysNothing(booking: BookingDetails): boolean {
  return Object.keys(booking).length === 0;
}

const NO: ReadonlySet<string> = new Set(['non', 'nan', 'no', 'nope', 'nah']);
/** What people say before the word that answers. */
const FILLERS: ReadonlySet<string> = new Set(['euh', 'ah', 'oh', 'eh', 'ben', 'bah', 'mais', 'uh', 'um', 'er', 'well', 'pues', 'ay']);

function saysNo(text: string): boolean {
  const answer = wordsIn(text).find((word) => !FILLERS.has(word));
  return answer !== undefined && NO.has(answer);
}

/** The details of a booking that no answered reply has said. */
function yetToHear(booking: BookingDetails, language: Language, replies: readonly Answered[]): BookingDetails {
  const heard = (says: (reply: string) => boolean): boolean => replies.some((reply) => says(reply.text));
  const heardSet = (says: (reply: string) => boolean): boolean => replies.some((reply) => !reply.offer && says(reply.text));
  const { partySize, date, time, name, allergies, notes } = booking;
  const unheardAllergies = allergies?.filter((allergen) => !heard((reply) => saysPhrase(reply, messages(language).allergen(allergen))));
  return {
    ...(partySize !== undefined && !heard((reply) => saysParty(reply, partySize)) ? { partySize } : {}),
    ...(date !== undefined && !heardSet((reply) => saysPhrase(reply, date) || saysPhrase(reply, withoutYear(date))) ? { date } : {}),
    ...(time !== undefined && !heardSet((reply) => saysPhrase(hoursAlike(reply), hoursAlike(time), MORE_OF_AN_HOUR)) ? { time } : {}),
    ...(name !== undefined && !heard((reply) => saysMostOf(reply, name, 1)) ? { name } : {}),
    ...(unheardAllergies && unheardAllergies.length > 0 ? { allergies: unheardAllergies } : {}),
    // The model may word a note anew each time it books: one the caller has agreed to is not asked about again.
    ...(notes !== undefined && !heard((reply) => saysMostOf(reply, notes, 0.5)) ? { notes } : {}),
  };
}

const MORE_OF_A_WORD = /^[\p{L}\p{N}]/u;
/** "20 h 30" does not say "20 h". */
const MORE_OF_AN_HOUR = /^(?:[\p{L}\p{N}:]| \d\d)/u;

/** Whether a reply says a phrase, and not a longer one it is part of. */
function saysPhrase(reply: string, phrase: string, more = MORE_OF_A_WORD): boolean {
  const said = comparable(phrase);
  for (let at = reply.indexOf(said); at >= 0; at = reply.indexOf(said, at + 1)) {
    const before = reply.slice(0, at).at(-1) ?? '';
    const after = reply.slice(at + said.length, at + said.length + 3);
    if (!/[\p{L}\p{N}:]/u.test(before) && !more.test(after)) return true;
  }
  return false;
}

/** "vendredi 1er janvier 2027" as people say it: no table is booked a year ahead. */
function withoutYear(date: string): string {
  return date.replace(/ (?:de )?\d{4}$/, '');
}

/** The hours of a text in the tools' own form, however the model wrote them: "20h", "20 heures", "8:00 p.m.". */
function hoursAlike(text: string): string {
  const minutesAfter = (mark: string, minutes: string | undefined): string => (minutes && minutes !== '00' ? `${mark}${minutes}` : '');
  return comparable(text)
    .replace(/(?<!\d)(\d{1,2}) ?h(?:eures?)?(?!\p{L})(?: ?(\d{2})(?!\d))?/gu, (_said, hour: string, minutes?: string) => `${hour} h${minutesAfter(' ', minutes)}`)
    .replace(
      /(?<!\d)(\d{1,2})(?::(\d{2}))? ?([ap])\.? ?m(?!\p{L})\.?/gu,
      (_said, hour: string, minutes: string | undefined, half: string) => `${hour}${minutesAfter(':', minutes)} ${half}m`,
    );
}

/** One to twelve, as the model may write a party in words. "Une" and "una" are left out: they are articles as well. */
const NUMBERS: readonly string[] = [
  'one',
  'deux|two|dos',
  'trois|three|tres',
  'quatre|four|cuatro',
  'cinq|five|cinco',
  'six|seis',
  'sept|seven|siete',
  'huit|eight|ocho',
  'neuf|nine|nueve',
  'dix|ten|diez',
  'onze|eleven|once',
  'douze|twelve|doce',
];
/** What a number counts when it is not people: the 8 of "for 8 pm", the five of "for five minutes". */
const NOT_PEOPLE = String.raw`(?:h|heures?|hours?|horas?|am|pm|a\.m|p\.m|o'clock|min|minutes?|minutos?|jours?|days?|días?|semaines?|weeks?|semanas?|euros?|€)`;

/** Whether a reply says for how many: "pour 4 personnes", "for two". */
function saysParty(reply: string, partySize: number): boolean {
  const inWords = NUMBERS[partySize - 1];
  const number = inWords ? `(?:${partySize}|${inWords})` : String(partySize);
  const people = partySize === 1 ? '(?:personne|person|guest|persona)' : '(?:personnes|couverts|people|guests|personas|comensales)';
  return new RegExp(String.raw`(?<![\p{L}\p{N}])(?:(?:pour|for|para) ${number}(?![\p{L}\p{N}:]| ?${NOT_PEOPLE}(?!\p{L}))|${number} ${people}(?!\p{L}))`, 'u').test(reply);
}

function saysMostOf(reply: string, text: string, share: number): boolean {
  const said = new Set(wordsIn(reply));
  const words = wordsIn(text);
  return words.length > 0 && words.filter((word) => said.has(word)).length / words.length >= share;
}

function wordsIn(text: string): string[] {
  return comparable(text)
    .split(/[^\p{L}\p{N}]+/u)
    .filter(Boolean);
}
