import type { Allergen } from '../allergens.js';
import { capitalized, joined, listed } from './phrase.js';
import type { BookingDetails, Messages } from './types.js';

// French typography: a narrow no-break space before : ; ! ? and inside « »,
// a no-break space in "20 h 30", and the typographic apostrophe.
const THIN = ' ';
const NBSP = ' ';

const WEEKDAYS = ['lundi', 'mardi', 'mercredi', 'jeudi', 'vendredi', 'samedi', 'dimanche'] as const;
const MONTHS = [
  'janvier',
  'février',
  'mars',
  'avril',
  'mai',
  'juin',
  'juillet',
  'août',
  'septembre',
  'octobre',
  'novembre',
  'décembre',
] as const;

/** The name, the name with its article ("du gluten"), after a negation ("pas de gluten") and after "allergie" ("au gluten"). */
const ALLERGEN_WORDS: Record<Allergen, { name: string; some: string; none: string; to: string }> = {
  gluten: { name: 'gluten', some: 'du gluten', none: 'de gluten', to: 'au gluten' },
  crustaceans: { name: 'crustacés', some: 'des crustacés', none: 'de crustacés', to: 'aux crustacés' },
  eggs: { name: 'œufs', some: 'des œufs', none: 'd’œufs', to: 'aux œufs' },
  fish: { name: 'poisson', some: 'du poisson', none: 'de poisson', to: 'au poisson' },
  peanuts: { name: 'arachides', some: 'des arachides', none: 'd’arachides', to: 'aux arachides' },
  soybeans: { name: 'soja', some: 'du soja', none: 'de soja', to: 'au soja' },
  milk: { name: 'lait', some: 'du lait', none: 'de lait', to: 'au lait' },
  nuts: { name: 'fruits à coque', some: 'des fruits à coque', none: 'de fruits à coque', to: 'aux fruits à coque' },
  celery: { name: 'céleri', some: 'du céleri', none: 'de céleri', to: 'au céleri' },
  mustard: { name: 'moutarde', some: 'de la moutarde', none: 'de moutarde', to: 'à la moutarde' },
  sesame: { name: 'sésame', some: 'du sésame', none: 'de sésame', to: 'au sésame' },
  sulphites: { name: 'sulfites', some: 'des sulfites', none: 'de sulfites', to: 'aux sulfites' },
  lupin: { name: 'lupin', some: 'du lupin', none: 'de lupin', to: 'au lupin' },
  molluscs: { name: 'mollusques', some: 'des mollusques', none: 'de mollusques', to: 'aux mollusques' },
};

const quoted = (dish: string): string => `«${THIN}${dish}${THIN}»`;

function bookingInWords({ partySize, date, time, name, allergies = [], notes }: BookingDetails, brief = false): string {
  const people = partySize !== undefined && `${partySize} ${partySize === 1 ? 'personne' : 'personnes'}`;
  const when = joined([date && (brief ? date : `le ${date}`), time && `à ${time}`], ' ');
  const table = people && when ? `une table pour ${people} ${when}` : people ? `pour ${people}` : when;
  const allergic = listed(allergies.map((allergen) => ALLERGEN_WORDS[allergen].to), 'et');
  return joined(
    [
      brief ? joined([people, when], ', ') : table,
      name && `au nom de ${name}`,
      allergic && `${brief ? 'allergie' : 'avec une allergie'} ${allergic}`,
      notes && `${brief ? 'demande' : 'avec cette demande'}${THIN}: ${notes}`,
    ],
    ', ',
  );
}

export const fr: Messages = {
  date({ weekday, day, month, year }) {
    const dayText = day === 1 ? '1er' : String(day);
    const base = `${WEEKDAYS[weekday - 1]} ${dayText} ${MONTHS[month - 1]}`;
    return year === undefined ? base : `${base} ${year}`;
  },
  time(hours, minutes) {
    return minutes === 0 ? `${hours}${NBSP}h` : `${hours}${NBSP}h${NBSP}${String(minutes).padStart(2, '0')}`;
  },
  dateAtTime(date, time) {
    return `${date} à ${time}`;
  },
  booking(partySize, date, time) {
    const table = partySize === 1 ? 'une table pour 1 personne' : `une table pour ${partySize} personnes`;
    return `${table} le ${date} à ${time}`;
  },
  allergen(allergen) {
    return ALLERGEN_WORDS[allergen].name;
  },
  dishContains(dish, allergen) {
    return `Le plat ${quoted(dish)} contient ${ALLERGEN_WORDS[allergen].some}.`;
  },
  dishMayContain(dish, allergen) {
    return `Le plat ${quoted(dish)} peut contenir des traces ${ALLERGEN_WORDS[allergen].none}.`;
  },
  dishFree(dish, allergen) {
    return `D’après la fiche de la cuisine, le plat ${quoted(dish)} ne contient pas ${ALLERGEN_WORDS[allergen].none}.`;
  },
  dishUnknown(dish, allergen) {
    return (
      `La fiche du plat ${quoted(dish)} ne précise pas s’il contient ${ALLERGEN_WORDS[allergen].some}. ` +
      'Je préfère transmettre votre question à l’équipe plutôt que de deviner.'
    );
  },
  allergenQuestion(dish, allergens) {
    return `Allergènes que la fiche du plat ${quoted(dish)} ne précise pas${THIN}: ${allergens.map((allergen) => ALLERGEN_WORDS[allergen].name).join(', ')}.`;
  },
  greeting(business, channel, hour) {
    // «Bonsoir» from six in the evening, by the restaurant's own hour, on the phone and in the chat alike.
    const evening = hour !== undefined && hour >= 18;
    if (channel === 'voice') {
      return `${business}, ${evening ? 'bonsoir' : 'bonjour'}. Je suis l’assistant de réservation, une intelligence artificielle. Que puis-je faire pour vous${THIN}?`;
    }
    return (
      `${evening ? 'Bonsoir' : 'Bonjour'} et bienvenue chez ${business}. Je suis l’assistant de réservation${THIN}: je peux vous trouver ` +
      `une table et vous renseigner sur la carte et les horaires. Que puis-je faire pour vous${THIN}?`
    );
  },
  failureHandedOver() {
    return 'Je suis désolé, je rencontre un problème technique. J’ai transmis votre demande à l’équipe, qui vous recontactera.';
  },
  failureRetry() {
    return `Je suis désolé, je rencontre un problème technique. Pouvez-vous réessayer dans un instant${THIN}?`;
  },
  emptyMessage() {
    return `Je n’ai pas reçu de message. Que puis-je faire pour vous${THIN}?`;
  },
  walkInGuest() {
    return 'Client sur place';
  },
  working(errand) {
    return { looking: 'Je regarde.', allergens: 'Je regarde la fiche de la cuisine.', booking: 'Je m’en occupe.', other: 'Un instant.' }[errand];
  },
  keypadUnreadable() {
    return `Je n’ai pas pu lire ce numéro. Pouvez-vous le taper à nouveau sur le clavier, puis la touche dièse${THIN}?`;
  },
  bookingNeedsNumber(channel) {
    return channel === 'voice'
      ? 'Pour confirmer la réservation, tapez votre numéro de téléphone sur le clavier, puis la touche dièse.'
      : 'Pour confirmer la réservation, indiquez votre numéro de téléphone dans le champ prévu en bas de la conversation.';
  },
  sayBack(booking, { waitsFor, again }) {
    const details = capitalized(bookingInWords(booking, again));
    const number = 'tapez votre numéro de téléphone sur le clavier, puis la touche dièse.';
    if (again) return waitsFor === 'yes' ? `${details}${THIN}?` : `${details}${THIN}? Si oui, ${number}`;
    return waitsFor === 'yes' ? `${details}, c’est bien ça${THIN}?` : `${details}. Si c’est bien ça, ${number}`;
  },
  bookingUnconfirmed(moving) {
    return moving
      ? 'Je n’arrive pas à confirmer avec vous les détails du changement, alors votre réservation reste comme avant. L’équipe vous rappellera pour le finaliser.'
      : 'Je n’arrive pas à confirmer avec vous les détails de la réservation, alors rien n’est encore réservé. L’équipe vous rappellera pour la finaliser.';
  },
  bookingToConfirm(booking, reference) {
    const what = reference ? `Changement de la réservation ${reference} à confirmer` : 'Réservation à confirmer';
    return `${what}${THIN}: le client n’a pas validé tous les détails au téléphone. ${capitalized(bookingInWords(booking))}.`;
  },
  callEnding(reason) {
    return {
      silence: 'Je ne vous entends plus. Vous pouvez rappeler quand vous voulez. Au revoir.',
      time_limit: 'Je dois mettre fin à cet appel, qui a atteint sa durée maximale. Merci d’avoir appelé, au revoir.',
      paused: `Je dois mettre fin à cet appel${THIN}: le service vocal est momentanément indisponible. Merci d’avoir appelé, au revoir.`,
    }[reason];
  },
};
