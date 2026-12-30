import { describe, expect, it } from 'vitest';
import { leavesCancellingOpen, leavesOpen } from '../src/agent/answer.js';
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
  ...['¿Cómo?', '¿Qué?', '¿Cómo dice?', 'Perdón', 'Perdone', 'Perdona', 'Disculpe', 'Disculpa', '¿Hola?', '¿Sí, hola?', 'Sí, dígame', 'Oiga'],
  ...['Es que no le oigo', 'Es que no se oye nada', 'Es que no le he oído', 'Es que no lo oí', 'Es que no he entendido', 'Es que no entiendo', 'Le oigo muy mal', 'Se oye mal'],
  ...['¿Me lo repite?', '¿Puede repetir?', 'Repítalo, por favor', '¿Me lo dice otra vez?', '¿Me ha dicho el viernes?'],
  ...['Ça coupe', 'Ça a coupé', 'Vous coupez', 'You’re breaking up', 'You broke up', 'You cut out', 'You’re cutting out', 'Se corta', 'Se ha cortado', 'Se entrecorta'],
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
  ...['Pas vendredi, samedi', 'Pas le vendredi', 'Not Friday, Saturday', 'Not on Friday', 'El viernes no', 'El viernes no, el sábado'],
  ...['Finalement non', 'Laissez tomber', 'Laisse tomber', 'Never mind', 'Nevermind', 'Forget it', 'Forget about it', 'Déjelo', 'Déjalo', 'Al final no'],
];

/** No to a table, and yes to cancelling one. */
const CALLS_IT_OFF = [
  ...['Annulez', 'Annulez-la', 'Oui, annulez', 'Non, annulez-la', 'Attendez, annulez tout', 'Finalement non, annulez', 'Je me suis trompé, annulez-la', 'J’annule', 'On annule', 'Je préfère annuler', 'Je voudrais tout annuler'],
  ...['Je ne veux plus', 'Je n’en veux plus', 'On n’en veut plus', 'Je ne peux pas venir, annulez-la', 'Annulez, pas de souci'],
  ...['Cancel', 'Cancel that', 'Yes, cancel it', 'No, cancel it', 'Wait, cancel it', 'I want to cancel', 'I can’t make it, cancel it', 'I don’t want it any more', 'I don’t want it anymore', 'I no longer need it'],
  ...['Anúlela', 'Anula', 'Sí, cancélela', 'No, cancélela', 'Cancele', 'La anulamos', 'Quiero cancelarla', 'Quiero anular', 'Ya no la quiero', 'Ya no vamos'],
];

const KEEPS_IT = [
  ...['Gardez-la', 'Je la garde', 'On la garde', 'Laissez-la', 'Laissez comme ça', 'N’annulez pas', 'Ne l’annulez pas', 'N’annulez surtout pas', 'Je ne veux plus l’annuler', 'Je ne veux pas annuler'],
  ...['Keep it', 'I’ll keep it', 'Leave it', 'Don’t cancel', 'Don’t cancel it', 'I don’t want to cancel', 'Please do not cancel'],
  ...['Manténgala', 'La mantenemos', 'Déjela como está', 'Déjelo así', 'No la cancele', 'No la anule', 'No quiero cancelarla', 'No cancele'],
];

const AGREES = [
  ...['Oui', 'Oui, c’est ça', 'Ouais', 'C’est ça', 'C’est bien ça', 'C’est bon', 'Voilà', 'Parfait', 'Exactement', 'Tout à fait', 'D’accord', 'Entendu', 'Très bien', 'Ça marche', 'Ça me va', 'OK', 'Ben oui'],
  // As recognition has written "oui, c'est ça".
  ...['We c’est sa.', 'Oui. Sissa.', 'Oui oui, sesa!'],
  ...['Pardon, oui, c’est ça', 'Comment ? Ah oui, c’est ça', 'Attendez, oui', 'Attendez, ouais', 'Attendez, c’est bon', 'Attendez, c’est ça', 'Attendez, c’est bien ça', 'Attendez, c’est sa'],
  ...['Je n’avais pas entendu, parfait', 'Attendez, d’accord', 'Attendez, exact', 'Attendez, exactement', 'Un instant… voilà'],
  ...['C’est ça, non ?', 'Pas de problème', 'Entendu, pas de souci', 'C’est pas mal', 'Pourquoi pas, ça me va', 'Dupont, et pas d’allergie', 'Au nom de Dupont, et personne n’a d’allergie', 'Oui, comme vous dites', 'C’est ce que vous avez dit'],
  ...['Oui. Vous avez un parking ?', 'Oui, et à quelle heure vous fermez ?', 'À 21 heures plutôt', 'Vingt et une heures', 'Pour quatre'],
  ...['Yes', 'Yes, that’s right', 'Yeah', 'Yep', 'That’s it', 'Perfect', 'Correct', 'Sure', 'Fine', 'It is', 'Sounds good', 'All right', 'Uh-huh', 'Mhm', 'Mhmm', 'Mm-hmm', 'Hm hm', 'Hmm hmm'],
  ...['No problem', 'Oh, no problem', 'No worries', 'No hay problema', 'No hay ningún problema', 'No pasa nada', 'El viernes no hay problema'],
  ...['Sorry, yes', 'Wait, yes', 'Wait, yeah', 'Wait, yep', 'Hold on. That’s right', 'Hold on. That’s it', 'Hold on. That’s fine', 'Wait. Perfect', 'Wait. Correct', 'Hang on. All right', 'Wait, OK', 'Wait, okay', 'That’s right, isn’t it?', 'I can’t wait'],
  ...['Smith, and nobody has an allergy', 'Yes. Is there a car park?'],
  ...['Sí', 'Vale', 'Claro', 'Correcto', 'Perfecto', 'Exacto', 'De acuerdo', 'Que sí, perfecto', 'Está bien', '¡Qué bien!', 'Eso es, ¿no?'],
  ...['Perdón, sí', '¿Cómo? Vale', 'Espere… sí', 'Espere, vale', 'Espere, claro', 'Espere… exacto', 'Espere. Correcto', 'Espere. Perfecto', 'Espere, eso es', 'Espere. De acuerdo', 'A nombre de García, sin alergias', 'Sí. ¿Tienen aparcamiento?'],
];

describe('an answer to a booking said back', () => {
  it.each([...DID_NOT_HEAR, ...NEEDS_A_MOMENT, ...DISAGREES, ...CALLS_IT_OFF])('leaves it open: %s', (answer) => {
    expect(leavesOpen(answer)).toBe(true);
    expect(leavesOpen(withoutMarks(answer))).toBe(true);
  });

  it.each(AGREES)('settles it: %s', (answer) => {
    expect(leavesOpen(answer)).toBe(false);
    expect(leavesOpen(withoutMarks(answer))).toBe(false);
  });

  // They heard it and did not object: the model answers, and still has to hear a yes.
  it.each(['Et il y a un parking ?', 'Pardon, je dois faire quoi ?', 'C’est à quelle heure ?', 'What time do you close?', '¿Y puedo llevar al perro?'])('leaves a question to the model: %s', (answer) => {
    expect(leavesOpen(answer)).toBe(false);
  });

  it.each(['Oui. Je peux annuler plus tard ?', 'Yes. Can I cancel later?', 'Sí. ¿Se puede cancelar más tarde?'])('takes a question about cancelling for a question: %s', (answer) => {
    expect(leavesOpen(answer)).toBe(false);
  });

  it('settles it when they type their number', () => {
    expect(leavesOpen(NOTES.keypad_entered)).toBe(false);
  });
});

describe('an answer to a booking about to be cancelled', () => {
  it.each([...DID_NOT_HEAR, ...NEEDS_A_MOMENT, ...DISAGREES, ...KEEPS_IT, 'Non, je veux plus tard'])('leaves it open: %s', (answer) => {
    expect(leavesCancellingOpen(answer)).toBe(true);
    expect(leavesCancellingOpen(withoutMarks(answer))).toBe(true);
  });

  it.each([...AGREES, ...CALLS_IT_OFF])('settles it: %s', (answer) => {
    expect(leavesCancellingOpen(answer)).toBe(false);
    expect(leavesCancellingOpen(withoutMarks(answer))).toBe(false);
  });
});
