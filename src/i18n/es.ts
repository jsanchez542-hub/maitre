import type { Allergen } from '../allergens.js';
import { capitalized, joined, listed } from './phrase.js';
import type { BookingDetails, Messages } from './types.js';

const WEEKDAYS = ['lunes', 'martes', 'miércoles', 'jueves', 'viernes', 'sábado', 'domingo'] as const;
const MONTHS = [
  'enero',
  'febrero',
  'marzo',
  'abril',
  'mayo',
  'junio',
  'julio',
  'agosto',
  'septiembre',
  'octubre',
  'noviembre',
  'diciembre',
] as const;

const ALLERGEN_NAMES: Record<Allergen, string> = {
  gluten: 'gluten',
  crustaceans: 'crustáceos',
  eggs: 'huevo',
  fish: 'pescado',
  peanuts: 'cacahuetes',
  soybeans: 'soja',
  milk: 'leche',
  nuts: 'frutos de cáscara',
  celery: 'apio',
  mustard: 'mostaza',
  sesame: 'sésamo',
  sulphites: 'sulfitos',
  lupin: 'altramuces',
  molluscs: 'moluscos',
};

/** After "alergia". */
const ALLERGIC_TO: Record<Allergen, string> = {
  gluten: 'al gluten',
  crustaceans: 'a los crustáceos',
  eggs: 'al huevo',
  fish: 'al pescado',
  peanuts: 'a los cacahuetes',
  soybeans: 'a la soja',
  milk: 'a la leche',
  nuts: 'a los frutos de cáscara',
  celery: 'al apio',
  mustard: 'a la mostaza',
  sesame: 'al sésamo',
  sulphites: 'a los sulfitos',
  lupin: 'a los altramuces',
  molluscs: 'a los moluscos',
};

/** "a la 1:00" but "a las 13:00": the article agrees with the hour. */
const atTime = (time: string): string => `${time.startsWith('1:') ? 'a la' : 'a las'} ${time}`;

function bookingInWords({ partySize, date, time, name, allergies = [], notes }: BookingDetails, brief = false): string {
  const people = partySize !== undefined && `${partySize} ${partySize === 1 ? 'persona' : 'personas'}`;
  const when = joined([date && `el ${date}`, time && atTime(time)], ' ');
  const table = people && when ? `una mesa para ${people} ${when}` : people ? `para ${people}` : when;
  const allergic = listed(allergies.map((allergen) => ALLERGIC_TO[allergen]), 'y');
  return joined(
    [
      brief ? joined([people, when], ', ') : table,
      name && `a nombre de ${name}`,
      allergic && `${brief ? 'alergia' : 'con alergia'} ${allergic}`,
      notes && `${brief ? 'petición' : 'con esta petición'}: ${notes}`,
    ],
    ', ',
  );
}

export const es: Messages = {
  date({ weekday, day, month, year }) {
    const base = `${WEEKDAYS[weekday - 1]} ${day} de ${MONTHS[month - 1]}`;
    return year === undefined ? base : `${base} de ${year}`;
  },
  time(hours, minutes) {
    return `${hours}:${String(minutes).padStart(2, '0')}`;
  },
  dateAtTime(date, time) {
    return `${date} ${atTime(time)}`;
  },
  booking(partySize, date, time) {
    const table = partySize === 1 ? 'una mesa para 1 persona' : `una mesa para ${partySize} personas`;
    return `${table} el ${es.dateAtTime(date, time)}`;
  },
  allergen(allergen) {
    return ALLERGEN_NAMES[allergen];
  },
  dishContains(dish, allergen) {
    return `El plato «${dish}» contiene ${ALLERGEN_NAMES[allergen]}.`;
  },
  dishMayContain(dish, allergen) {
    return `El plato «${dish}» puede contener trazas de ${ALLERGEN_NAMES[allergen]}.`;
  },
  dishFree(dish, allergen) {
    return `Según la ficha de cocina, el plato «${dish}» no contiene ${ALLERGEN_NAMES[allergen]}.`;
  },
  dishUnknown(dish, allergen) {
    return (
      `La ficha del plato «${dish}» no indica si contiene ${ALLERGEN_NAMES[allergen]}. ` +
      'Prefiero trasladar su pregunta al equipo antes que adivinar.'
    );
  },
  allergenQuestion(dish, allergens) {
    return `Alérgenos que la ficha del plato «${dish}» no indica: ${allergens.map((allergen) => ALLERGEN_NAMES[allergen]).join(', ')}.`;
  },
  greeting(business, channel, hour) {
    if (channel === 'voice') {
      if (hour === undefined) return `Ha llamado a ${business}. Le atiende el asistente de reservas, una inteligencia artificial. ¿En qué puedo ayudarle?`;
      const hello = hour < 13 ? 'buenos días' : hour < 20 ? 'buenas tardes' : 'buenas noches';
      return `${business}, ${hello}. Le atiende el asistente de reservas, una inteligencia artificial. ¿En qué puedo ayudarle?`;
    }
    return (
      `Hola y bienvenido a ${business}. Soy el asistente de reservas: puedo buscarle una mesa y responder ` +
      'a sus preguntas sobre la carta y los horarios. ¿En qué puedo ayudarle?'
    );
  },
  failureHandedOver() {
    return 'Lo siento, tengo un problema técnico. He trasladado su solicitud al equipo, que se pondrá en contacto con usted.';
  },
  failureRetry() {
    return 'Lo siento, tengo un problema técnico. ¿Puede intentarlo de nuevo en un momento?';
  },
  emptyMessage() {
    return 'No he recibido ningún mensaje. ¿En qué puedo ayudarle?';
  },
  walkInGuest() {
    return 'Cliente sin reserva';
  },
  working(errand) {
    return { looking: 'Ahora lo miro.', allergens: 'Miro la ficha de la cocina.', booking: 'Ahora mismo me ocupo.', other: 'Un momento.' }[errand];
  },
  keypadUnreadable() {
    return 'No he podido leer ese número. ¿Puede volver a marcarlo en el teclado y pulsar la tecla almohadilla?';
  },
  bookingNeedsNumber(channel) {
    return channel === 'voice'
      ? 'Para confirmar la reserva, marque su número de teléfono en el teclado y pulse la tecla almohadilla.'
      : 'Para confirmar la reserva, indique su número de teléfono en el campo previsto al final de la conversación.';
  },
  sayBack(booking, { waitsFor, again }) {
    const details = capitalized(bookingInWords(booking, again));
    const number = 'marque su número de teléfono en el teclado y pulse la tecla almohadilla.';
    if (again) return waitsFor === 'yes' ? `¿${details}?` : `¿${details}? Si es así, ${number}`;
    return waitsFor === 'yes' ? `${details}, ¿es correcto?` : `${details}. Si es correcto, ${number}`;
  },
  bookingUnconfirmed(moving) {
    return moving
      ? 'No he podido confirmar con usted los datos del cambio, así que su reserva sigue como estaba. El equipo le llamará para terminarlo.'
      : 'No he podido confirmar con usted los datos de la reserva, así que todavía no está hecha. El equipo le llamará para terminarla.';
  },
  bookingToConfirm(booking, reference) {
    const what = reference ? `Cambio de la reserva ${reference} por confirmar` : 'Reserva por confirmar';
    return `${what}: el cliente no validó todos los datos por teléfono. ${capitalized(bookingInWords(booking))}.`;
  },
  callEnding(reason) {
    return {
      silence: 'Ya no le oigo. Puede volver a llamar cuando quiera. Adiós.',
      time_limit: 'Tengo que terminar esta llamada, que ha llegado a su duración máxima. Gracias por llamar, adiós.',
      paused: 'Tengo que terminar esta llamada: el servicio de voz no está disponible en este momento. Gracias por llamar, adiós.',
    }[reason];
  },
};
