import { comparable } from './guards.js';

/**
 * Whether an answer leaves open what the caller was just told: they did not
 * hear it, do not agree with it, need a moment or want no table any more. It
 * knows the ways of not agreeing and lets the rest pass, never the other way
 * round: recognition writes "oui, c'est ça" as "We c'est sa.", and whoever said
 * that would be asked again and end with the team instead of a table. What it
 * takes for a doubt and was none costs one more question.
 */
export function leavesOpen(answer: string): boolean {
  const words = wordsIn(answer);
  return doubts(words) || CALLS_OFF.test(spaced(words));
}

/**
 * The same of a booking about to be cancelled. There "annulez" is the yes, and
 * it is one after a no as well: "Non, annulez-la" answers whether to keep it.
 */
export function leavesCancellingOpen(answer: string): boolean {
  const words = wordsIn(answer);
  const said = spaced(words);
  return KEEPS.test(said) || (doubts(words) && !CALLS_OFF.test(said));
}

function doubts(words: readonly string[]): boolean {
  const said = spaced(words);
  const sinceMissed = said.split(MISSED).slice(1).at(-1);
  if (WRONG.test(said) || (sinceMissed !== undefined && !YES.test(sinceMissed))) return true;
  const first = words.find((word) => !BEFORE_THE_ANSWER.has(word));
  return first === undefined ? !YES.test(said) : NO.has(first) && !NO_TROUBLE.test(said);
}

function spaced(words: readonly string[]): string {
  return ` ${words.join(' ')} `;
}

export function wordsIn(text: string): string[] {
  return comparable(text)
    .split(/[^\p{L}\p{N}]+/u)
    .filter(Boolean);
}

/** Phrases as `wordsIn` leaves them, one space between words: "n'est pas" is "n est pas" and "didn't" is "didn t". */
function anyOf(...phrases: string[]): RegExp {
  return new RegExp(` (?:${phrases.join('|')})(?= )`, 'u');
}

const NOT = String.raw`(?:not|\p{L}+n t)`;
const DAY =
  '(?:lundi|mardi|mercredi|jeudi|vendredi|samedi|dimanche|(?:mon|tues|wednes|thurs|fri|satur|sun)day|lunes|martes|miércoles|jueves|viernes|sábado|domingo)';

const WRONG = anyOf(
  '(?<!pourquoi )pas (?:du tout|ça|sa|cela|bon(?:ne)?|correct|exact|exactement|juste|tout à fait|vraiment|sûre?|d accord|l[ae] bon(?:ne)?)',
  '(?:absolument|certainement|sûrement|vraiment) pas',
  '(?:crois|pense) (?:que non|pas)',
  '(?:sais|va|convient) pas',
  `pas (?:le )?${DAY}`,
  'laissez? tomber',
  'faux',
  'erreur',
  String.raw`tromp\p{L}+`,
  'mauvaise?',
  String.raw`${NOT} (?:\p{L}+ )?(?:right|correct)`,
  `${NOT} (?:what|quite|exactly|really|sure|at all|think|know)`,
  'not it',
  `not (?:on )?${DAY}`,
  'never ?mind',
  'forget (?:it|that|about it)',
  'wrong',
  'mistake',
  '(?:eso|así) no',
  `${DAY} no(?! hay)`,
  'd[eé]j[ae]lo(?! así)',
  'al final no',
  'no (?:es (?:eso|así|correcto|lo que)|creo|(?:lo )?sé)',
  'creo que no',
  'est[áa] mal',
  String.raw`equivoc\p{L}+`,
  'para nada',
  'en absoluto',
  'error',
  'incorrect[oa]?',
);

const MISSED = anyOf(
  String.raw`(?:pas|rien|mal)(?: \p{L}+)? (?:entendu|compris|saisi)`,
  String.raw`(?:entend(?:s|ez)?|comprends)(?: \p{L}+)? (?:pas|mal|rien|plus)`,
  'm entend(?:s|ez)',
  'redi(?:re|tes)',
  'comment ça',
  '(?<!comme |c est ce que )vous (?:avez dit|dites|disiez)',
  String.raw`(?:ça|vous)(?: \p{L}+)? coup\p{L}+`,
  'attend(?:ez|s)',
  'patientez',
  'quittez pas',
  String.raw`(?:${NOT}|cannot|hardly|barely)(?: \p{L}+)? (?:hear|heard|catch|get|understand)`,
  String.raw`(?:say|come|tell me)(?: \p{L}+)? again`,
  'what was that',
  'did you say',
  'you hear',
  String.raw`(?:break\p{L}*|broke) up`,
  String.raw`cut\p{L}*(?: \p{L}+)? (?:out|off)`,
  '(?<!can t )wait',
  'h(?:old|ang) on',
  String.raw`no(?: \p{L}+){0,2} (?:oigo|oye|oído|oí|entend\p{L}+|entiend\p{L}+)`,
  String.raw`(?:oigo|oye)(?: \p{L}+)? mal`,
  String.raw`se(?: me)?(?: ha)? (?:entre)?cort\p{L}+`,
  'cómo dice',
  'ha dicho',
  'otra vez',
  'esper[ae]',
  'all[oô]|hello|hola|oiga|dígame',
  String.raw`r[ée]p[éèeií]t\p{L}+|repeat`,
  String.raw`(?:une?|deux|one|a|dos)(?: petite?)? (?:instant|moment|sec|minut|segund)\p{L}*`,
);

const YES = anyOf(
  'oui|ouais|voilà|exact|exactement|parfait|d accord|c est (?:bien )?(?:ça|sa)|c est bon',
  'yes|yeah|yep|correct|perfect|that s (?:right|it|fine)|all right|uh huh|h?m+ hm+',
  'sí|vale|claro|exacto|correcto|perfecto|eso es|de acuerdo',
  'ok|okay',
);

/** They want no table any more, or not this one. */
const CALLS_OFF = anyOf(
  'annul(?:e|ez|ons)',
  String.raw`(?:veux|veut|voulons|voudrais|préfère|faut|vais|pouvez)(?: \p{L}+){0,2} annuler`,
  '(?:veux|veut|voulons) plus(?! (?:tard|tôt))',
  '(?<!(?:can|could|may|if) (?:i|we) )cancel',
  'don t want it any(?: ?more| longer)|no longer (?:want|need)',
  '(?:an[uú]l|canc[eé]l)(?:[aeo]|[ae]n|amos)(?:l[ao]s?)?',
  String.raw`(?:quiero|queremos|quisiera|prefiero|(?<!se )puede)(?: \p{L}+)? (?:anular|cancelar)(?:l[ao]s?)?`,
  'ya no (?:l[ao]s? )?(?:quiero|queremos|necesito|necesitamos|voy|vamos)',
);

/** They want the booking to stay as it is. */
const KEEPS = anyOf(
  'gard(?:e|ez|ons|er)|laissez? (?:la|comme)',
  'annul(?:e|ez) (?:surtout )?pas(?! de )|(?:pas|plus) (?:l |la |tout )?annuler',
  'keep|leave it',
  '(?:don|didn|won|shouldn) t (?:(?:want|need|have) to )?cancel|(?:not|never)(?: to)? cancel',
  String.raw`mant[eé]n\p{L}*|conserv\p{L}+|d[eé]j[ae]l[ao] (?:como|así)`,
  'no (?:quiero |queremos )?(?:me |nos )?(?:l[ao]s? )?(?:anul|cancel)(?:es?|en|ar(?:l[ao]s?)?)',
);

const NO: ReadonlySet<string> = new Set(['non', 'nan', 'no', 'nope', 'nah', 'nuh']);
const NO_TROUBLE = anyOf('no (?:problem(?! is)|worries|pasa nada|hay (?:ningún )?problema)');

/** Words that answer nothing on their own: "Pardon ?", "Euh…", and what leads to the word that does. */
const BEFORE_THE_ANSWER: ReadonlySet<string> = new Set([
  ...['euh', 'ah', 'oh', 'eh', 'hein', 'hm', 'hmm', 'hum', 'mm', 'uh', 'um', 'er', 'huh', 'ay'],
  ...['ben', 'bah', 'bon', 'mais', 'et', 'alors', 'en', 'fait', 'finalement', 'well', 'but', 'and', 'so', 'actually', 'pues', 'pero', 'y'],
  ...['comment', 'quoi', 'what', 'cómo', 'qué'],
  ...['pardon', 'excusez', 'moi', 'désolé', 'désolée', 'sorry', 'excuse', 'me', 'perdón', 'perdona', 'perdone', 'disculpa', 'disculpe'],
  ...['c', 'est', 'pour', 'for'],
]);
