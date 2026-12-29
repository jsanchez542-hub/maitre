import { describe, expect, it } from 'vitest';
import { leavesOpen } from '../src/agent/answer.js';
import { NOTES } from '../src/agent/notes.js';

/** Recognition leaves the question mark out in French, and now and then in English and Spanish. */
const withoutMarks = (answer: string): string => answer.replace(/[¿?]/g, '');

const DID_NOT_HEAR = [
  ...['Pardon ?', 'Comment ?', 'Comment ça ?', 'Quoi ?', 'Hein ?', 'Allô ?', 'Allo', 'Oui, allô ?', 'Vous m’entendez ?', 'Tu m’entends ?', 'Excusez-moi ?', 'Désolé ?', 'Désolée ?'],
  ...['Je n’ai pas entendu', 'J’ai pas bien entendu', 'J’ai mal compris', 'Je n’ai rien compris', 'Je n’ai pas saisi', 'Je vous entends pas', 'Je vous entends très mal'],
  ...['Je ne vous entends plus', 'J’entends rien', 'On n’entend rien', 'Vous ne m’entendez pas', 'Vous entendez mal', 'Je comprends pas'],
  ...['Vous pouvez répéter ?', 'Oui, vous pouvez répéter', 'Vous pouvez me redire ça ?', 'Redites-moi ça', 'Vous dites ?', 'Vous avez dit quoi ?', 'Et vous disiez quel jour ?'],
  ...['Sorry?', 'What?', 'What was that?', 'Huh?', 'Excuse me?', 'Hello?', 'Yes, hello?', 'Can you hear me?'],
  ...['I didn’t catch that', 'I did not get that', 'I can’t really hear you', 'I cannot hear you', 'I can hardly hear you', 'I can barely hear you', 'I haven’t heard', 'I don’t understand'],
  ...['Could you repeat that?', 'Say that again?', 'Come again?', 'Tell me again', 'Did you say Friday?'],
  ...['¿Cómo?', '¿Qué?', 'Perdón', 'Perdone', 'Perdona', 'Disculpe', 'Disculpa', '¿Hola?', '¿Sí, hola?', 'Sí, dígame', 'Oiga'],
  ...['Es que no le oigo', 'Es que no se oye nada', 'Es que no le he oído', 'Es que no lo oí', 'Es que no he entendido', 'Es que no entiendo', 'Le oigo muy mal', 'Se oye mal'],
  ...['¿Me lo repite?', '¿Puede repetir?', 'Repítalo, por favor', '¿Me lo dice otra vez?', '¿Me ha dicho el viernes?'],
];

const NEEDS_A_MOMENT = [
  ...['Attendez', 'Attends', 'Oui, attendez', 'Attendez, oui, oui, attendez', 'Une seconde', 'Deux minutes', 'Un petit instant', 'Ne quittez pas', 'Patientez', 'Euh…', 'En fait…', 'Alors…', 'Hmm', 'Hm', 'Hum'],
  ...['Wait', 'Hold on', 'Yes, hang on', 'Just a second', 'One moment, please', 'Just a sec', 'Um', 'Uh', 'Er'],
  ...['Espere', 'Espera', 'Un momentito', 'Dos segundos', 'Pues…'],
  ...['', '…'],
];

const DISAGREES = [
  ...['Non', 'Nan', 'Euh non', 'Ah non', 'Oh non', 'Eh non', 'Ben non', 'Bah non', 'Bon, non', 'Ah mais non', 'Et non', 'En fait non', 'C’est non', 'Pour moi, non', 'Non, à 21 heures'],
  ...['Ce n’est pas ça', 'C’est pas sa', 'Ce n’est pas cela', 'C’est pas bon', 'Pas du tout', 'Pas tout à fait', 'Pas correct', 'Pas exact', 'Pas exactement', 'C’est pas juste', 'Pas vraiment', 'Je suis pas sûr'],
  ...['Ce n’est pas la bonne date', 'Ce n’est pas le bon jour', 'Je ne suis pas d’accord', 'Absolument pas', 'Certainement pas', 'Sûrement pas', 'Vraiment pas'],
  ...['Je ne sais pas', 'Je crois que non', 'Je ne pense pas', 'Ça ne va pas', 'Ça ne me convient pas', 'C’est faux', 'Il y a une erreur', 'Vous vous êtes trompé', 'C’est la mauvaise heure', 'C’est incorrect'],
  ...['No', 'Nope', 'Nah', 'Nuh-uh', 'Uh-uh', 'Mm-mm', 'Well, no', 'But no', 'And no', 'So no', 'Actually no', 'Sorry, no', 'For me, no'],
  ...['That’s not right', 'That isn’t right', 'That’s not the right day', 'That’s not correct', 'That’s wrong', 'That’s not it', 'That’s not what I said', 'Not quite', 'Not exactly', 'Not really', 'Not at all'],
  ...['I’m not sure', 'I don’t think so', 'I don’t know', 'There’s a mistake'],
  ...['Pues no', 'Ay, no', 'Pero no', 'Y no', 'Eso no es', 'Así no', 'Es que no es eso', 'Es que no es así', 'Es que no es correcto', 'Es que no es lo que he pedido'],
  ...['Está mal', 'La hora esta mal', 'Se ha equivocado', 'Creo que no', 'Yo no creo', 'La verdad no lo sé', 'Para nada', 'En absoluto', 'Hay un error', 'Es incorrecto'],
];

const ASKS_BACK = [
  ...['À quelle heure ?', 'C’est à quelle heure ?', 'Et à quelle heure ?', 'Quel jour ?', 'De quel jour ?', 'Pour combien de personnes ?', 'C’est quand ?', 'Qui ça ?', 'Où ça ?'],
  ...['What time?', 'At what time?', 'For when?', 'Who?', 'Which day?', 'Where?', 'How many?'],
  ...['¿A qué hora?', '¿Cuál?', '¿Cuándo?', '¿Para cuántas personas?', '¿De quién?', '¿Dónde?'],
];

const AGREES = [
  ...['Oui', 'Oui, c’est ça', 'Ouais', 'C’est ça', 'C’est bien ça', 'C’est bon', 'Voilà', 'Parfait', 'Exactement', 'Tout à fait', 'D’accord', 'Entendu', 'Très bien', 'Ça marche', 'Ça me va', 'OK', 'Ben oui'],
  // As recognition has written "oui, c'est ça".
  ...['We c’est sa.', 'Oui. Sissa.', 'Oui oui, sesa!'],
  ...['Pardon, oui, c’est ça', 'Comment ? Ah oui, c’est ça', 'Comment ? Ouais', 'Attendez, c’est bon', 'Pardon ? C’est ça', 'Quoi ? C’est sa', 'Je n’avais pas entendu, parfait', 'Quoi ? D’accord', 'Attendez, exact', 'Quoi ? Exactement', 'Un instant… voilà'],
  ...['C’est ça, non ?', 'Pas de problème', 'Entendu, pas de souci', 'C’est pas mal', 'Pourquoi pas, ça me va', 'Dupont, et pas d’allergie', 'Au nom de Dupont, et personne n’a d’allergie', 'Oui, comme vous dites', 'C’est ce que vous avez dit'],
  ...['Oui. Vous avez un parking ?', 'Oui, et à quelle heure vous fermez ?', 'À 21 heures plutôt', 'Vingt et une heures', 'Pour quatre'],
  ...['Yes', 'Yes, that’s right', 'Yeah', 'Yep', 'That’s it', 'Perfect', 'Correct', 'Sure', 'Fine', 'It is', 'Sounds good', 'All right', 'Uh-huh', 'Mhm', 'Mhmm', 'Mm-hmm'],
  ...['Sorry, yes', 'Wait, yeah', 'Wait, yep', 'What? That’s right', 'Hold on. That’s it', 'Hold on. That’s fine', 'What? Perfect', 'Wait. Correct', 'Hang on. All right', 'What? OK', 'What? Okay', 'What? Mhmm', 'That’s right, isn’t it?', 'I can’t wait'],
  ...['Smith, and nobody has an allergy', 'Yes. Is there a car park?'],
  ...['Sí', 'Vale', 'Claro', 'Correcto', 'Perfecto', 'Exacto', 'De acuerdo', 'Que sí, perfecto', 'Está bien', '¡Qué bien!', '¡Qué bueno!', '¡Cómo no!', 'Eso es, ¿no?'],
  ...['Perdón, sí', '¿Cómo? Vale', '¿Qué? Claro', 'Espere… exacto', 'Espere. Correcto', '¿Cómo? Perfecto', '¿Cómo? Eso es', '¿Cómo? De acuerdo', 'A nombre de García, sin alergias', 'Sí. ¿Tienen aparcamiento?'],
];

describe('an answer to a booking said back', () => {
  it.each([...DID_NOT_HEAR, ...NEEDS_A_MOMENT, ...DISAGREES, ...ASKS_BACK])('leaves it open: %s', (answer) => {
    expect(leavesOpen(answer)).toBe(true);
    expect(leavesOpen(withoutMarks(answer))).toBe(true);
  });

  it.each(['Friday?', 'Is there a car park?', '¿El viernes?', 'Vendredi ?'])('leaves it open when only its mark says it is a question: %s', (answer) => {
    expect(leavesOpen(answer)).toBe(true);
  });

  it.each(AGREES)('settles it: %s', (answer) => {
    expect(leavesOpen(answer)).toBe(false);
    expect(leavesOpen(withoutMarks(answer))).toBe(false);
  });

  it('settles it when they type their number', () => {
    expect(leavesOpen(NOTES.keypad_entered)).toBe(false);
  });
});
