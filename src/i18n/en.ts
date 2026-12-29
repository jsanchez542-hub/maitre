import type { Allergen } from '../allergens.js';
import { capitalized, joined, listed } from './phrase.js';
import type { BookingDetails, Messages } from './types.js';

// British English: the restaurant is in France and most English-speaking guests are European.
const WEEKDAYS = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'] as const;
const MONTHS = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
] as const;

const ALLERGEN_NAMES: Record<Allergen, string> = {
  gluten: 'gluten',
  crustaceans: 'crustaceans',
  eggs: 'eggs',
  fish: 'fish',
  peanuts: 'peanuts',
  soybeans: 'soya',
  milk: 'milk',
  nuts: 'tree nuts',
  celery: 'celery',
  mustard: 'mustard',
  sesame: 'sesame',
  sulphites: 'sulphites',
  lupin: 'lupin',
  molluscs: 'molluscs',
};

// Without quotation marks, models "correct" a dish name into "the chocolate mousse",
// and a sentence that must be repeated word for word no longer is.
const quoted = (dish: string): string => `“${dish}”`;

function bookingInWords({ partySize, date, time, name, allergies = [], notes }: BookingDetails, brief = false): string {
  const people = partySize !== undefined && `${partySize} ${partySize === 1 ? 'person' : 'people'}`;
  const when = joined([date && (brief ? date : `on ${date}`), time && `at ${time}`], ' ');
  const table = people && when ? `a table for ${people} ${when}` : people ? `for ${people}` : when;
  const allergic = listed(allergies.map((allergen) => ALLERGEN_NAMES[allergen]), 'and');
  return joined(
    [
      brief ? joined([people, when], ', ') : table,
      name && `under the name ${name}`,
      allergic && `${brief ? 'allergy' : 'with an allergy'} to ${allergic}`,
      notes && `${brief ? 'request' : 'with this request'}: ${notes}`,
    ],
    ', ',
  );
}

export const en: Messages = {
  date({ weekday, day, month, year }) {
    const base = `${WEEKDAYS[weekday - 1]} ${day} ${MONTHS[month - 1]}`;
    return year === undefined ? base : `${base} ${year}`;
  },
  time(hours, minutes) {
    const suffix = hours < 12 ? 'am' : 'pm';
    const twelveHour = hours % 12 === 0 ? 12 : hours % 12;
    return minutes === 0 ? `${twelveHour} ${suffix}` : `${twelveHour}:${String(minutes).padStart(2, '0')} ${suffix}`;
  },
  dateAtTime(date, time) {
    return `${date} at ${time}`;
  },
  booking(partySize, date, time) {
    const table = partySize === 1 ? 'a table for one' : `a table for ${partySize}`;
    return `${table} on ${date} at ${time}`;
  },
  allergen(allergen) {
    return ALLERGEN_NAMES[allergen];
  },
  dishContains(dish, allergen) {
    return `${quoted(dish)} contains ${ALLERGEN_NAMES[allergen]}.`;
  },
  dishMayContain(dish, allergen) {
    return `${quoted(dish)} may contain traces of ${ALLERGEN_NAMES[allergen]}.`;
  },
  dishFree(dish, allergen) {
    return `According to the kitchen’s allergen sheet, ${quoted(dish)} contains no ${ALLERGEN_NAMES[allergen]}.`;
  },
  dishUnknown(dish, allergen) {
    return (
      `The allergen sheet for ${quoted(dish)} does not say whether it contains ${ALLERGEN_NAMES[allergen]}. ` +
      'I would rather pass your question on to the team than guess.'
    );
  },
  allergenQuestion(dish, allergens) {
    return `Allergens not stated on the sheet for ${quoted(dish)}: ${allergens.map((allergen) => ALLERGEN_NAMES[allergen]).join(', ')}.`;
  },
  greeting(business, channel, hour) {
    if (channel === 'voice') {
      const hello = hour === undefined ? 'hello' : hour < 12 ? 'good morning' : hour < 18 ? 'good afternoon' : 'good evening';
      return `${business}, ${hello}. This is the booking assistant, an AI. How can I help you?`;
    }
    return `Hello and welcome to ${business}. I am the booking assistant: I can find you a table and answer questions about the menu and opening hours. How can I help?`;
  },
  failureHandedOver() {
    return 'I am sorry, something went wrong on my side. I have passed your request on to the team, who will get back to you.';
  },
  failureRetry() {
    return 'I am sorry, something went wrong on my side. Could you try again in a moment?';
  },
  emptyMessage() {
    return 'I did not receive a message. How can I help?';
  },
  walkInGuest() {
    return 'Guest at the door';
  },
  working(errand) {
    return { looking: 'Let me check.', allergens: 'Let me check the kitchen’s sheet.', booking: 'I’ll take care of that.', other: 'One moment.' }[errand];
  },
  keypadUnreadable() {
    return 'I could not read that number. Could you type it again on the keypad, then press the hash key?';
  },
  bookingNeedsNumber(channel) {
    return channel === 'voice'
      ? 'To confirm the booking, please type your phone number on the keypad, then press the hash key.'
      : 'To confirm the booking, please enter your phone number in the phone number field at the bottom of the chat.';
  },
  sayBack(booking, { waitsFor, again }) {
    const details = capitalized(bookingInWords(booking, again));
    const number = 'type your phone number on the keypad, then press the hash key.';
    if (again) return waitsFor === 'yes' ? `${details}?` : `${details}? If so, ${number}`;
    return waitsFor === 'yes' ? `${details}, is that right?` : `${details}. If that is right, ${number}`;
  },
  bookingUnconfirmed(moving) {
    return moving
      ? 'I could not confirm the details of the change with you, so your booking stays as it was. The team will call you back to finish it.'
      : 'I could not confirm the details of the booking with you, so nothing is booked yet. The team will call you back to finish it.';
  },
  bookingToConfirm(booking, reference) {
    const what = reference ? `Change to booking ${reference} to confirm` : 'Booking to confirm';
    return `${what}: the guest did not agree to all of the details on the phone. ${capitalized(bookingInWords(booking))}.`;
  },
  callEnding(reason) {
    return {
      silence: 'I can no longer hear you. You can call back whenever you like. Goodbye.',
      time_limit: 'I have to end this call, which has reached its maximum length. Thank you for calling, goodbye.',
      paused: 'I have to end this call: the voice service is unavailable for now. Thank you for calling, goodbye.',
    }[reason];
  },
};
