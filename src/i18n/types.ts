import type { Allergen } from '../allergens.js';
import type { Channel } from '../store.js';

export const LANGUAGES = ['fr', 'en', 'es'] as const;

export type Language = (typeof LANGUAGES)[number];

/** Text a business writes once per language: a dish, a service, an answer to a question. */
export type LocalizedText = Readonly<Record<Language, string>>;

export function isLanguage(value: unknown): value is Language {
  return typeof value === 'string' && (LANGUAGES as readonly string[]).includes(value);
}

export interface DateParts {
  /** ISO weekday, 1 is Monday. */
  weekday: number;
  day: number;
  /** 1 is January. */
  month: number;
  /** Only given when the date is not in the current year. */
  year?: number;
}

/** What a booking is, in the words a guest hears: `date` and `time` as the messages below say them. */
export interface BookingDetails {
  partySize?: number;
  date?: string;
  time?: string;
  name?: string;
  allergies?: readonly Allergen[];
  notes?: string;
}

/**
 * Everything the engine says in words. `fr` and `es` are typed as `Messages`,
 * so a key missing from one language fails to compile.
 */
export interface Messages {
  date(parts: DateParts): string;
  time(hours: number, minutes: number): string;
  /** "vendredi 16 octobre à 20 h" */
  dateAtTime(date: string, time: string): string;
  /** "une table pour 4 personnes le vendredi 16 octobre à 20 h" */
  booking(partySize: number, date: string, time: string): string;
  allergen(allergen: Allergen): string;
  dishContains(dish: string, allergen: Allergen): string;
  dishMayContain(dish: string, allergen: Allergen): string;
  dishFree(dish: string, allergen: Allergen): string;
  dishUnknown(dish: string, allergen: Allergen): string;
  /** For the team: the allergens a guest asked about that a dish's sheet does not cover. */
  allergenQuestion(dish: string, allergens: readonly Allergen[]): string;
  /**
   * The first words of a conversation, written here and not by the model. On the
   * phone, as a restaurant answers: its name, the greeting for the hour at the
   * restaurant, and that the caller is speaking with an AI, as the law asks (AI
   * Act, art. 50). The call's audio is never recorded, so it does not say it may be.
   */
  greeting(business: string, channel: Channel, hour?: number): string;
  /** Something failed and the team has been asked to call the guest back. */
  failureHandedOver(): string;
  /** Something failed and there is no number to call back: the guest is asked to try again. */
  failureRetry(): string;
  emptyMessage(): string;
  /** The name shown for a party seated on the spot when the staff give none. */
  walkInGuest(): string;
  /** On the phone, while the tools run, so the caller never waits in silence. */
  working(errand: Errand): string;
  /** On the phone: the digits typed on the keypad are not a phone number. */
  keypadUnreadable(): string;
  /** A booking waits only for the guest's number: on the phone, typed on the keypad; on the web, in the field. */
  bookingNeedsNumber(channel: 'voice' | 'web'): string;
  /**
   * On the phone: the details of a booking the caller has yet to hear, before it is made. It waits for their yes, or
   * for their number, and then typing it is their yes. `again`: the details have been said once already, and now take
   * as few words as they can.
   */
  sayBack(booking: BookingDetails, ask: { waitsFor: 'yes' | 'number'; again: boolean }): string;
  /** On the phone: the caller agreed to the details neither time they were said back, and the team will call. `moving`: they have a booking, and it stays as it was. */
  bookingUnconfirmed(moving: boolean): string;
  /** For the team: the booking a caller has yet to agree to. `reference`: the one of theirs it would change. */
  bookingToConfirm(booking: BookingDetails, reference?: string): string;
  /** On the phone: the last words when the line hangs up on its own. */
  callEnding(reason: CallEnd): string;
}

/** What the assistant is doing while its tools run, for the short line the phone says meanwhile. */
export type Errand = 'looking' | 'allergens' | 'booking' | 'other';

/** Why the phone line hangs up on its own: the caller went quiet, the call reached its longest, or the service is paused. */
export type CallEnd = 'silence' | 'time_limit' | 'paused';
