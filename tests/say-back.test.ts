import { describe, expect, it } from 'vitest';
import { respond, turnEffects, type AgentOptions, type TurnResult } from '../src/agent/agent.js';
import { cutShort, unsaid } from '../src/agent/heard.js';
import type { TranscriptEntry } from '../src/agent/model.js';
import type { TurnInput } from '../src/agent/notes.js';
import { scriptedModel } from '../src/agent/providers/scripted.js';
import type { Session } from '../src/engine.js';
import type { Language } from '../src/i18n/index.js';
import type { Channel } from '../src/store.js';
import { guest, harness, type Harness } from './fixtures.js';

const THIN = ' ';
const NBSP = ' ';
const FRIDAY_AT_8 = { day: 'friday', time: '20:00', partySize: 4 };
const DETAILS = `4 personnes le vendredi 16 octobre à 20${NBSP}h, au nom de Dupont`;
const FULL = `Une table pour ${DETAILS}`;
const SHORT = `4 personnes, vendredi 16 octobre à 20${NBSP}h, au nom de Dupont${THIN}?`;
const TO_THE_TEAM =
  'Je n’arrive pas à confirmer avec vous les détails de la réservation, alors rien n’est encore réservé. L’équipe vous rappellera pour la finaliser.';

type Step = { tool: string; input?: Record<string, unknown> } | string;

interface CallOptions {
  phone?: string | null;
  language?: Language;
  channel?: Channel;
  now?: string;
}

/** A call, and what the model does and says in each of its turns. */
function phoneCall({ phone = '+33639980001', language = 'fr', channel = 'voice', now }: CallOptions = {}) {
  const h: Harness = harness(now);
  let session: Session = guest('call_1', phone, language, channel);
  let transcript: TranscriptEntry[] = [];
  let holdId: unknown;
  const says = async (message: TurnInput, steps: Step[], options: AgentOptions = {}): Promise<TurnResult> => {
    let step = 0;
    const model = scriptedModel(() => {
      const next = steps[step++];
      if (next === undefined) throw new Error('the model was called once too often');
      if (typeof next === 'string') return { text: next };
      holdId = h.store.snapshot().holds.at(-1)?.id ?? holdId;
      const defaults = next.tool === 'book_table' ? { holdId, guestName: 'Dupont', allergies: [] } : next.tool === 'change_booking' ? { holdId } : {};
      return { toolCalls: [{ name: next.tool, input: { ...defaults, ...next.input } }] };
    });
    const result = await respond(h.engine, model, session, transcript, message, options);
    transcript = result.transcript;
    return result;
  };
  return {
    says,
    /** The caller spoke over the last reply, and heard this much of it as far as the line can tell. */
    cutsItAt: (text: string) => {
      transcript = cutShort(transcript, text);
    },
    /** The caller spoke on before the last reply began. */
    neverHearsIt: () => {
      transcript = unsaid(transcript);
    },
    types: (number: string) => {
      session = { ...session, phone: { e164: number, source: 'keypad' } };
    },
    /** A table asked for in one sentence, which the model tries to book at once. */
    asksInOneSentence: () => says('Une table pour quatre vendredi à vingt heures au nom de Dupont', [{ tool: 'find_table', input: FRIDAY_AT_8 }, { tool: 'book_table' }, '…']),
    bookings: () => h.store.snapshot().bookings,
    callbacks: () => h.store.snapshot().callbacks,
  };
}

describe('a booking on the phone', () => {
  it('is made only once the caller has heard all of it and said yes', async () => {
    const call = phoneCall();
    const asked = await call.says('Une table pour quatre vendredi à vingt heures au nom de Dupont', [
      { tool: 'find_table', input: FRIDAY_AT_8 },
      { tool: 'book_table' },
      'C’est réservé, à vendredi.',
    ]);
    expect(call.bookings()).toHaveLength(0);
    // The model said it was booked: what the caller hears is the question.
    expect(asked.reply).toBe(`${FULL}, c’est bien ça${THIN}?`);
    expect(asked.corrections).toEqual(['said_back_first', 'said_back']);

    const booked = await call.says('Oui', [{ tool: 'book_table' }, 'C’est réservé.']);
    expect(booked.tools[0]?.output.status).toBe('booked');
    expect(booked.corrections).toEqual([]);
    expect(call.bookings()).toMatchObject([{ guestName: 'Dupont', partySize: 4, date: '2026-10-16', time: '20:00' }]);
  });

  it('is made at once in a chat, as ever: the guest reads what they typed', async () => {
    for (const channel of ['web', 'whatsapp'] as const) {
      const chat = phoneCall({ channel });
      const booked = await chat.asksInOneSentence();
      expect(booked.corrections).toEqual([]);
      expect(chat.bookings()).toHaveLength(1);
    }
  });

  it('asks only about what the caller has yet to hear', async () => {
    const call = phoneCall();
    await call.says('Une table pour quatre vendredi à vingt heures', [
      { tool: 'find_table', input: FRIDAY_AT_8 },
      `J’ai une table pour 4 personnes vendredi 16 octobre à 20${NBSP}h. À quel nom, et y a-t-il des allergies${THIN}?`,
    ]);
    const asked = await call.says('Dupont', [{ tool: 'book_table' }, `Au nom de Dupont, c’est bien ça${THIN}?`]);
    expect(asked.reply).toBe(`Au nom de Dupont, c’est bien ça${THIN}?`);
    // The model asked it in those very words: nothing to put right in the reply.
    expect(asked.corrections).toEqual(['said_back_first']);
    await call.says('Oui c’est ça', [{ tool: 'book_table' }, 'C’est réservé.']);
    expect(call.bookings()).toHaveLength(1);
  });

  it('asks only about what a caller corrects', async () => {
    const call = phoneCall();
    await call.asksInOneSentence();
    const asked = await call.says('Ah mettez plutôt vingt et une heures', [
      { tool: 'find_table', input: { ...FRIDAY_AT_8, time: '21:00' } },
      { tool: 'book_table' },
      '…',
    ]);
    expect(asked.reply).toBe(`À 21${NBSP}h, c’est bien ça${THIN}?`);
    await call.says('Parfait', [{ tool: 'book_table' }, 'C’est réservé.']);
    expect(call.bookings()).toMatchObject([{ time: '21:00', partySize: 4 }]);
  });

  it('reads back the one a caller picks from other hours: an hour offered is not the hour agreed to', async () => {
    const call = phoneCall();
    await call.says('Une table pour deux dimanche à vingt heures au nom de Dupont', [
      { tool: 'find_table', input: { day: 'sunday', time: '20:00', partySize: 2 } },
      `Pas de table pour 2 personnes le dimanche 18 octobre à 20${NBSP}h. Je peux vous proposer 13${NBSP}h ou 14${NBSP}h, au nom de Dupont.`,
    ]);
    const asked = await call.says('Quatorze heures', [{ tool: 'find_table', input: { day: 'sunday', time: '14:00', partySize: 2 } }, { tool: 'book_table' }, '…']);
    expect(asked.reply).toBe(`Le dimanche 18 octobre à 14${NBSP}h, c’est bien ça${THIN}?`);
    await call.says('Oui', [{ tool: 'book_table' }, 'C’est réservé.']);
    expect(call.bookings()).toMatchObject([{ date: '2026-10-18', time: '14:00' }]);
  });

  it('takes a no for a no, whatever the model makes of it', async () => {
    const call = phoneCall();
    await call.asksInOneSentence();
    const again = await call.says('Euh non', [{ tool: 'book_table' }, 'C’est réservé.']);
    expect(again.reply).toBe(SHORT);
    expect(call.bookings()).toHaveLength(0);
  });

  it('says back an allergy and a wish as well, whoever they came from', async () => {
    const call = phoneCall();
    const input = { allergies: ['nuts', 'milk'], notes: 'Terrasse si possible' };
    const asked = await call.says('Une table pour quatre vendredi à vingt heures au nom de Dupont', [
      { tool: 'find_table', input: FRIDAY_AT_8 },
      { tool: 'book_table', input },
      '…',
    ]);
    expect(asked.reply).toBe(
      `${FULL}, avec une allergie aux fruits à coque et au lait, avec cette demande${THIN}: Terrasse si possible, c’est bien ça${THIN}?`,
    );
    // Worded anew by the model, the wish is the one they have agreed to.
    await call.says('Oui', [{ tool: 'book_table', input: { ...input, notes: 'Table en terrasse si possible' } }, 'C’est réservé.']);
    expect(call.bookings()).toMatchObject([{ allergies: ['nuts', 'milk'], notes: 'Table en terrasse si possible' }]);
  });

  it('says back a wish that comes with their yes', async () => {
    const call = phoneCall();
    await call.asksInOneSentence();
    const wish = { notes: 'Terrasse si possible' };
    const asked = await call.says('Oui, et en terrasse si possible', [{ tool: 'book_table', input: wish }, 'C’est réservé.']);
    expect(asked.reply).toBe(`Avec cette demande${THIN}: Terrasse si possible, c’est bien ça${THIN}?`);
    expect(call.bookings()).toHaveLength(0);
    await call.says('Oui', [{ tool: 'book_table', input: wish }, 'C’est réservé.']);
    expect(call.bookings()).toMatchObject([{ notes: 'Terrasse si possible' }]);
  });

  it('says back the whole name when they have heard half of it', async () => {
    const call = phoneCall();
    await call.asksInOneSentence();
    const asked = await call.says('Oui, Jean Dupont', [{ tool: 'book_table', input: { guestName: 'Jean Dupont' } }, 'C’est réservé.']);
    expect(asked.reply).toBe(`Au nom de Jean Dupont, c’est bien ça${THIN}?`);
    expect(call.bookings()).toHaveLength(0);
  });

  it('is moved only once the caller has heard where to', async () => {
    const call = phoneCall();
    await call.asksInOneSentence();
    await call.says('Oui', [{ tool: 'book_table' }, 'C’est réservé.']);
    const reference = call.bookings()[0]?.reference;
    const asked = await call.says('En fait plutôt samedi', [
      { tool: 'find_table', input: { ...FRIDAY_AT_8, day: 'saturday', changingReference: reference } },
      { tool: 'change_booking', input: { reference } },
      'C’est fait.',
    ]);
    expect(asked.reply).toBe(`Le samedi 17 octobre, c’est bien ça${THIN}?`);
    expect(call.bookings()[0]?.date).toBe('2026-10-16');
    await call.says('Oui', [{ tool: 'change_booking', input: { reference } }, 'C’est fait.']);
    expect(call.bookings()[0]?.date).toBe('2026-10-17');
  });

  it.each([
    ['en', 'A table for 4 people on Friday 16 October at 8 pm, under the name Dupont, is that right?', '4 people, Friday 16 October at 8 pm, under the name Dupont?', 'Yes'],
    ['es', 'Una mesa para 4 personas el viernes 16 de octubre a las 20:00, a nombre de Dupont, ¿es correcto?', '¿4 personas, el viernes 16 de octubre a las 20:00, a nombre de Dupont?', 'Sí'],
  ] as const)('is said back in the caller’s language: %s', async (language, sentence, brief, yes) => {
    const call = phoneCall({ language });
    expect((await call.asksInOneSentence()).reply).toBe(sentence);
    call.cutsItAt(sentence.split(' ').slice(0, 3).join(' '));
    expect((await call.says('…', [{ tool: 'book_table' }, '…'])).reply).toBe(brief);
    await call.says(yes, [{ tool: 'book_table' }, 'OK.']);
    expect(call.bookings()).toHaveLength(1);
  });

  it('for one is not asked about twice', async () => {
    for (const language of ['fr', 'en', 'es'] as const) {
      const call = phoneCall({ language });
      await call.says('…', [{ tool: 'find_table', input: { ...FRIDAY_AT_8, partySize: 1 } }, { tool: 'book_table' }, '…']);
      await call.says('OK', [{ tool: 'book_table' }, 'OK.']);
      expect(call.bookings()).toHaveLength(1);
    }
  });

  it('never slips through on an input the tool would have to refuse', async () => {
    for (const input of [{ allergies: undefined }, { allergies: 'nuts' }, { allergies: ['pollen'] }, { guestName: ' ' }, { guestName: 7 }, { notes: 'x'.repeat(501) }, { notes: 7 }]) {
      const call = phoneCall();
      await call.says('…', [{ tool: 'find_table', input: FRIDAY_AT_8 }, { tool: 'book_table', input }, 'C’est réservé.']);
      expect(call.bookings()).toHaveLength(0);
    }
  });
});

describe('a caller who does not go along with their booking', () => {
  it.each(['Pardon ?', 'Attendez', 'Ce n’est pas ça'])('hears it again before it is made: %s', async (answer) => {
    const call = phoneCall();
    await call.asksInOneSentence();
    const again = await call.says(answer, [{ tool: 'book_table' }, 'C’est réservé.']);
    expect(again.reply).toBe(SHORT);
    expect(call.bookings()).toHaveLength(0);
    await call.says('Oui, c’est ça', [{ tool: 'book_table' }, 'C’est réservé.']);
    expect(call.bookings()).toHaveLength(1);
  });

  it('either time it is said back is called by the team', async () => {
    const call = phoneCall();
    await call.asksInOneSentence();
    await call.says('Pardon ?', [{ tool: 'book_table' }, '…']);
    expect((await call.says('Comment ?', [{ tool: 'book_table' }, 'C’est réservé.'])).reply).toBe(TO_THE_TEAM);
    expect(call.bookings()).toHaveLength(0);
  });
});

describe('a caller who speaks over their booking', () => {
  it('hears again, in a short question, what they surely did not hear', async () => {
    const call = phoneCall();
    await call.asksInOneSentence();
    // What the line gives as heard may run up to ten words ahead of the voice.
    call.cutsItAt(`Une table pour 4 personnes le vendredi 16 octobre à 20${NBSP}h, au nom de Dupont, c’est`);
    const again = await call.says('Oui oui', [{ tool: 'book_table' }, 'C’est réservé.']);
    expect(again.reply).toBe(`Vendredi 16 octobre à 20${NBSP}h, au nom de Dupont${THIN}?`);
    expect(call.bookings()).toHaveLength(0);
    await call.says('Oui', [{ tool: 'book_table' }, 'C’est réservé.']);
    expect(call.bookings()).toHaveLength(1);
  });

  it('every time ends with the team, never going round, and is told that nothing is booked', async () => {
    const call = phoneCall();
    await call.asksInOneSentence();
    call.cutsItAt('Une table pour');
    expect((await call.says('Oui oui', [{ tool: 'book_table' }, '…'])).reply).toBe(SHORT);
    call.cutsItAt('4 personnes,');
    const passed = await call.says('Oui oui', [{ tool: 'book_table' }, 'C’est réservé, à vendredi.']);
    expect(passed.reply).toBe(TO_THE_TEAM);
    expect(turnEffects(passed.tools)).toMatchObject({ booked: [], passedToTeam: true });
    expect(call.callbacks()).toMatchObject([
      { phone: '+33639980001', summary: `Réservation à confirmer${THIN}: le client n’a pas validé tous les détails au téléphone. ${FULL}.` },
    ]);

    // Asked for once more, it is still with the team, and with one request.
    call.cutsItAt('Je n’arrive');
    expect((await call.says('Oui oui', [{ tool: 'book_table' }, '…'])).reply).toBe(TO_THE_TEAM);
    expect(call.callbacks()).toHaveLength(1);
    expect(call.bookings()).toHaveLength(0);
  });

  it('leaves the team out of a turn with no room left to say so', async () => {
    const call = phoneCall();
    await call.asksInOneSentence();
    call.cutsItAt('Une table pour');
    await call.says('Oui oui', [{ tool: 'book_table' }, '…']);
    call.cutsItAt('4 personnes,');
    const steps = [{ tool: 'opening_hours', input: { day: 'friday' } }, { tool: 'find_table', input: FRIDAY_AT_8 }, { tool: 'book_table' }, 'Pouvez-vous répéter ?'];
    const full = await call.says('Oui', steps, { maxToolBytes: 100 });
    expect(full.tools.at(-1)?.output.status).toBe('not_run');
    expect(call.callbacks()).toHaveLength(0);
  });

  it('gets the short question and the team later when they only spoke on before it began', async () => {
    const call = phoneCall();
    await call.asksInOneSentence();
    const replies: string[] = [];
    for (let turn = 0; turn < 4; turn += 1) {
      call.neverHearsIt();
      replies.push((await call.says('Allô', [{ tool: 'book_table' }, '…'])).reply);
    }
    expect(replies).toEqual([`${FULL}, c’est bien ça${THIN}?`, SHORT, SHORT, TO_THE_TEAM]);
  });

  it('starts over with a booking they change', async () => {
    const call = phoneCall();
    await call.asksInOneSentence();
    call.cutsItAt('Une table pour');
    await call.says('Oui oui', [{ tool: 'book_table' }, '…']);
    call.cutsItAt('4 personnes,');
    const changed = await call.says('Non, vingt et une heures', [{ tool: 'find_table', input: { ...FRIDAY_AT_8, time: '21:00' } }, { tool: 'book_table' }, '…']);
    expect(changed.reply).toBe(`${FULL.replace('à 20', 'à 21')}, c’est bien ça${THIN}?`);
    await call.says('Oui', [{ tool: 'book_table' }, 'C’est réservé.']);
    expect(call.bookings()).toMatchObject([{ time: '21:00' }]);
  });

  it('keeps the booking they have when it was to be moved, and the team knows which', async () => {
    const call = phoneCall();
    await call.asksInOneSentence();
    await call.says('Oui', [{ tool: 'book_table' }, 'C’est réservé.']);
    const reference = call.bookings()[0]?.reference;
    const move: Step = { tool: 'change_booking', input: { reference } };
    await call.says('Plutôt samedi', [{ tool: 'find_table', input: { ...FRIDAY_AT_8, day: 'saturday', changingReference: reference } }, move, '…']);
    call.cutsItAt('Le samedi');
    expect((await call.says('Oui oui', [move, '…'])).reply).toBe(`Samedi 17 octobre${THIN}?`);
    call.cutsItAt('Samedi');
    const passed = await call.says('Oui oui', [move, '…']);
    expect(passed.reply).toBe(
      'Je n’arrive pas à confirmer avec vous les détails du changement, alors votre réservation reste comme avant. L’équipe vous rappellera pour le finaliser.',
    );
    expect(call.callbacks()[0]?.summary).toBe(
      `Changement de la réservation ${reference} à confirmer${THIN}: le client n’a pas validé tous les détails au téléphone. Une table pour 4 personnes le samedi 17 octobre à 20${NBSP}h.`,
    );
    expect(call.bookings()[0]?.date).toBe('2026-10-16');
  });
});

describe('what the line says was heard of a reply', () => {
  const reply: TranscriptEntry = { role: 'assistant', text: SHORT, toolCalls: [] };

  it('is the reply up to there', () => {
    expect(cutShort([reply], ' 4 personnes, vendredi ')).toEqual([{ ...reply, text: '4 personnes, vendredi', cutShort: true }]);
  });

  it('is never more than the reply', () => {
    expect(cutShort([reply], `${SHORT} Je vous écoute.`)).toEqual([{ ...reply, cutShort: true }]);
  });
});

describe('with the read-back turned off', () => {
  it('is booked on the model’s word alone', async () => {
    const call = phoneCall();
    const steps = [{ tool: 'find_table', input: FRIDAY_AT_8 }, { tool: 'book_table' }, 'C’est réservé.'];
    const booked = await call.says('Une table pour quatre vendredi à vingt heures au nom de Dupont', steps, { readBack: false });
    expect(booked).toMatchObject({ reply: 'C’est réservé.', corrections: [] });
    expect(call.bookings()).toHaveLength(1);
  });
});

describe('a booking that waits for the number', () => {
  const NUMBER = 'tapez votre numéro de téléphone sur le clavier, puis la touche dièse.';

  it('is agreed to by typing it', async () => {
    const call = phoneCall({ phone: null });
    const asked = await call.asksInOneSentence();
    expect(asked.reply).toBe(`${FULL}. Si c’est bien ça, ${NUMBER}`);
    expect(turnEffects(asked.tools).askForPhone).toBe(true);
    call.types('+33639980001');
    await call.says({ note: 'keypad_entered' }, [{ tool: 'book_table' }, 'C’est réservé.']);
    expect(call.bookings()).toHaveLength(1);
  });

  it('is not when they spoke over the details and then typed it', async () => {
    const call = phoneCall({ phone: null });
    await call.asksInOneSentence();
    call.cutsItAt('Une table pour 4 personnes');
    call.types('+33639980001');
    const asked = await call.says({ note: 'keypad_entered' }, [{ tool: 'book_table' }, 'C’est réservé.']);
    expect(asked.reply).toBe(SHORT);
    expect(call.bookings()).toHaveLength(0);
    await call.says('Oui', [{ tool: 'book_table' }, 'C’est réservé.']);
    expect(call.bookings()).toHaveLength(1);
  });

  it('asks for it with the details each time, in as few words, and never passes to a team with nobody to call', async () => {
    const call = phoneCall({ phone: null });
    await call.asksInOneSentence();
    for (let turn = 0; turn < 3; turn += 1) {
      call.cutsItAt('Une');
      expect((await call.says('Oui oui', [{ tool: 'book_table' }, '…'])).reply).toBe(`${SHORT} Si oui, ${NUMBER}`);
    }
    expect(call.callbacks()).toHaveLength(0);
  });

  it('keeps the line open, whatever the model thinks is over', async () => {
    const call = phoneCall({ phone: null });
    await call.says('Une table pour quatre vendredi à vingt heures', [{ tool: 'find_table', input: FRIDAY_AT_8 }, `À quel nom${THIN}?`]);
    const asked = await call.says('Dupont, merci, au revoir', [{ tool: 'book_table' }, { tool: 'end_call' }, 'Merci, au revoir.']);
    expect(asked.reply).toMatch(/^Une table pour 4 personnes .*dièse\.$/);
    expect(turnEffects(asked.tools).hangUp).toBe(false);
    expect(asked.corrections).toContain('question_at_goodbye');
  });
});

describe('the reply that says a booking back', () => {
  it('comes even when the model books again and again in one turn', async () => {
    const call = phoneCall();
    const asked = await call.says('Une table pour quatre vendredi à vingt heures au nom de Dupont', [
      { tool: 'find_table', input: FRIDAY_AT_8 },
      { tool: 'book_table' },
      { tool: 'book_table' },
    ]);
    expect(asked).toMatchObject({ reply: `${FULL}, c’est bien ça${THIN}?`, outcome: 'answered' });
    expect(call.bookings()).toHaveLength(0);
  });

  it('answers what else they asked with it, in the words of the kitchen’s sheet', async () => {
    const call = phoneCall();
    const asked = await call.says('Au nom de Dupont, et il y a du gluten dans la soupe ?', [
      { tool: 'find_table', input: FRIDAY_AT_8 },
      { tool: 'check_dish', input: { dishId: 'onion-soup', allergens: ['gluten'] } },
      { tool: 'book_table' },
      'C’est réservé.',
    ]);
    expect(asked.reply).toBe(`Le plat «${THIN}Soupe à l’oignon${THIN}» contient du gluten. ${FULL}, c’est bien ça${THIN}?`);
  });

  it('is the model’s own once it has set another table aside', async () => {
    const call = phoneCall();
    const reply = `À 21${NBSP}h, j’ai une table pour 4 personnes. Je la prends${THIN}?`;
    const asked = await call.says('Quatre personnes vendredi à vingt heures au nom de Dupont, ou vingt et une heures', [
      { tool: 'find_table', input: FRIDAY_AT_8 },
      { tool: 'book_table' },
      { tool: 'find_table', input: { ...FRIDAY_AT_8, time: '21:00' } },
      reply,
    ]);
    expect(asked.reply).toBe(reply);
  });
});

describe('what a reply has said of a booking', () => {
  /** What is left to ask after a reply of the model's own, answered with the name. */
  const leftAfter = async (reply: string, options: CallOptions & { table?: Record<string, unknown> } = {}): Promise<string> => {
    const call = phoneCall(options);
    await call.says('…', [{ tool: 'find_table', input: options.table ?? FRIDAY_AT_8 }, reply]);
    return (await call.says('Dupont', [{ tool: 'book_table' }, 'C’est réservé.'])).reply;
  };

  it.each([
    ['fr', 'Une table pour quatre le vendredi 16 octobre à 20 heures, au nom de Dupont ?'],
    ['fr', 'Vendredi 16 octobre 20h00, 4 personnes, Dupont.'],
    ['fr', 'Vendredi 16 octobre à 20h pour 4, au nom de Dupont ?'],
    ['en', 'A table for four on Friday 16 October at 8:00 p.m., under the name Dupont?'],
    ['en', 'Friday 16 October 2026, 8pm, for 4, Dupont?'],
    ['es', 'Una mesa para cuatro el viernes 16 de octubre a las 20:00, a nombre de Dupont, ¿verdad?'],
  ] as const)('counts in the model’s words too: %s, %s', async (language, reply) => {
    expect(await leftAfter(reply, { language })).toBe('C’est réservé.');
  });

  it('is not the hour of another table, nor a number that counts something else', async () => {
    const left = `À 20${NBSP}h, au nom de Dupont, c’est bien ça${THIN}?`;
    expect(await leftAfter(`Nous avons vendredi 16 octobre à 20${NBSP}h${NBSP}30, pour 4 personnes.`)).toBe(left);
    expect(await leftAfter('Vendredi 16 octobre à 20:00, je vous la garde pour 4 minutes.')).toBe(`Une table pour 4 personnes à 20${NBSP}h, au nom de Dupont, c’est bien ça${THIN}?`);
    expect(await leftAfter('On Friday 16 October at 8 pm, dinner is from 4 dishes.', { language: 'en' })).toBe('For 4 people, under the name Dupont, is that right?');
    expect(await leftAfter('El viernes 16 de octubre a las 20:00, para 4 personas.', { language: 'es' })).toBe('A nombre de Dupont, ¿es correcto?');
  });

  it('is the day of another year without its year: no table is booked a year ahead', async () => {
    const table = { day: '2027-01-08', time: '20:00', partySize: 4 };
    const options = { now: '2026-12-29T10:00:00Z', table };
    expect(await leftAfter(`Une table pour 4 personnes le vendredi 8 janvier à 20${NBSP}h, au nom de Dupont${THIN}?`, options)).toBe('C’est réservé.');
    expect(await leftAfter(`Une table pour 4 personnes à 20${NBSP}h, au nom de Dupont${THIN}?`, options)).toBe(`Le vendredi 8 janvier 2027, c’est bien ça${THIN}?`);
  });
});
