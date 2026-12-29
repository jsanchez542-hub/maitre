import type { TranscriptEntry } from './model.js';

/**
 * The conversation as the caller heard it. When they cut the last reply short,
 * the model sees what was said and not what was meant to be, as a person would
 * remember it. The reply is marked even when all of it seems to have been said:
 * the line's count of the words heard runs ahead of the voice.
 */
export function cutShort(transcript: TranscriptEntry[], heard: string): TranscriptEntry[] {
  const last = transcript.at(-1);
  const said = heard.trim();
  if (!last || last.role !== 'assistant' || last.toolCalls.length > 0 || said === '') return transcript;
  return [...transcript.slice(0, -1), { ...last, text: said.length < last.text.length ? said : last.text, cutShort: true }];
}

/**
 * The conversation without its last reply, which the caller never heard: they
 * spoke on before it began. What its tools did stays, so the model tells them
 * now, and their words before and after it become one message.
 */
export function unsaid(transcript: TranscriptEntry[]): TranscriptEntry[] {
  const last = transcript.at(-1);
  if (!last || last.role !== 'assistant' || last.toolCalls.length > 0) return transcript;
  return transcript.slice(0, -1);
}
