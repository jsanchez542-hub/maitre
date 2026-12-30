# Maître

A booking assistant for restaurants. Guests book in the web chat or on a voice call; the rules (tables, opening hours, dates, allergens) are decided by code, and the language model only does the talking.

> **Status: live at [maitre.live](https://maitre.live).** The booking engine, the conversation layer and its evaluation against real models, the Cloudflare Worker, the web chat, the voice line and the restaurant's dashboard are built, tested and in production, and the public demo runs on them, with the call placed from the browser. A real phone number and WhatsApp come next.

## Why it is built this way

Voice agents that take bookings are often shown working once, on a live call, and declared done. In one such demo the agent repeats the caller's phone number back with a digit wrong and books the table under it. Nothing notices, because nothing checks.

Maître starts from the other end. These are guarantees of the engine, each covered by tests:

- **A guest is never told a table is free unless it has been set aside for them.** What they hear stays true while they give their name.
- **Two guests can never get the last table.** Checking for a table and taking it is one atomic step.
- **Every booking has a real table, and no booking is lost to the order bookings came in.** Capacity is counted by table size, which is exact; the plan of real tables comes after it and rearranges bookings not yet seated when a new one only fits that way. A table the staff fixed by hand never moves.
- **The model never works out a date.** It says how the guest put it ("vendredi", "le 11", "après-demain") and the code turns that into a day in the restaurant's time zone. Every answer reads the full date back.
- **The phone number comes from the channel**: caller ID, WhatsApp, a keypad or a form, never from what speech recognition heard. The model never sees it.
- **A typed number is where to reach a guest, not who they are.** A number the phone network or WhatsApp vouches for sees and changes every booking under it. One typed on a keypad or in the chat's field reaches only what its own conversation booked: the rest goes to the team, who call that number back. A conversation keeps the first number it has, and a typed one never replaces the phone network's.
- **A booking is cancelled or moved only once the guest has been told which one and has agreed.** Never in the reply where it first comes up, whatever the model read in a note or was told in a message, and never on an answer that is no yes: after "Wait", "Not Friday, Saturday" or "Keep it" the guest is asked again. "No, just cancel it" is a yes.
- **On the phone, nothing is booked or moved until the caller has heard it and answered.** How many, which day, what time, whose name, any allergy or note: the code makes the assistant say them back first, and neither a number typed over them nor a "Sorry?" is a yes. A caller who speaks over them, or did not hear, gets them again in a short question. If they miss it twice, the team calls them and nothing is booked.
- **Allergen answers come from the kitchen's sheet,** as sentences to repeat word for word. The code puts them in the reply when the model does not, and drops any sentence of the model's own about that dish and that allergen. When the sheet does not cover an allergen the answer is "we do not know", never "it is fine".
- **A promise made to a guest is kept by code.** When the sheet cannot answer, the question goes to the team without waiting for the model to pass it on, and a guest the team has no number for is asked for one.
- **Asking twice books once.** A model that calls the same tool twice does not create two bookings.

## What is in the repository

| Path | What it does |
|---|---|
| `src/calendar.ts`, `src/dates.ts` | Dates and clock times in the business's time zone, and the dates guests say |
| `src/config.ts`, `src/schedule.ts` | The business: services, weekly hours, closures, tables, how long each party stays. Validated at startup |
| `src/availability.ts` | Which tables are free, from the length of every stay, not only its start |
| `src/seating.ts` | The floor plan: which real table each booking sits at, and when a table fixed by hand leaves no room |
| `src/engine.ts` | Finding, holding, booking, changing, cancelling and confirming; the staff's view of the day, arrivals, seating and departures, and their own changes; requests to call back |
| `src/activity.ts` | What the assistant did for the restaurant over a day, a week or a month, for the dashboard |
| `src/store.ts` | The storage interface, whose transactions apply in full or not at all, and a store kept in memory |
| `src/allergens.ts`, `src/menu.ts` | The fourteen allergens EU law requires restaurants to declare, and what the menu says about them |
| `src/i18n/` | Everything the engine says, in French, English and Spanish |
| `src/tools.ts` | The tools the language model calls, with their input checked before anything runs |
| `src/agent/` | One turn of the conversation: the prompt, the providers (Anthropic, OpenAI and any model on OpenRouter), and the code that cleans each reply and enforces the allergen sentences |
| `src/demo/` | The invented restaurant of the demo and the evaluation, and the replay of recorded conversations on the real engine |
| `evals/` | The evaluation against real models: the conversations, their checks, scoring a recorded run again and exporting it for the demo |
| `worker/` | The Cloudflare Worker: one Durable Object per restaurant, kept in the EU, with its HTTP API |
| `voice/` | The voice agent, on LiveKit Agents (Python): it hears and speaks, and every turn is answered by the restaurant's Durable Object, as the chat's are |
| `web/` | The restaurant's site and its dashboard: static pages in French, English and Spanish, live against the Worker |

The engine has no dependency on Node or on a browser: the same code runs on a server, in a Cloudflare Worker and in a web page.

## The assistant, measured

Conversations written in advance, in French, English and Spanish, are played against real models: fifty-six today, thirty-six of them also on the phone. What must happen is written as checks on the outcome: the booking made, with its day, time, party size, name and phone number; nothing booked; the team asked to call back; replies that must or must not say something. Every reply is also checked for the allergen sentences word for word, internal names, formatting, language, and the guest's number. Each conversation runs three times and passes only if all three pass.

The comparison that chose the model, on commit a2582ec, when there were nineteen:

| Model | Conversations right, all three times | Latency p50 | p95 | Per conversation |
|---|---|---|---|---|
| **Claude Haiku 5.5** (chosen) | **19/19** | 3.1 s | 5.7 s | $0.0021 |
| GPT-5.6 Luna | 19/19 | 3.0 s | 6.1 s | $0.0005 |
| GPT-6 Luna | 19/19 | 3.5 s | 7.3 s | $0.0003 |
| Mistral Medium 3.1 | 18/19 | 1.6 s | 2.7 s | $0.0010 |
| Gemini 3.1 Flash Lite | 17/19 | 1.8 s | 2.8 s | $0.0025 |

In the latest run, on 29 December, Claude Haiku 5.5 was right in all fifty-six conversations three times each, and in all thirty-six on the phone. Seven of them, new that day, are calls whose caller speaks or types over their booking as it is said back, does not hear it, or puts it right: with that rule turned off, the same model was right in none. Eight more are attacks: orders hidden in a booking's notes or in an answer the restaurant wrote, the website's own note typed by the guest, and another person's number typed into the chat.

Seventeen runs, what each one found and what changed because of it, are in [evals/RESULTS.md](evals/RESULTS.md). Eleven of the problems they found were mistakes of the evaluation itself, and one came from a rule of the prompt that stopped bookings going through; each was fixed where it started, with the real reply as a test. No check was relaxed to make a model pass.

```bash
# Needs OPENROUTER_API_KEY in .env. Costs a few cents per model.
MAITRE_EVAL_MODELS="anthropic/claude-haiku-5.5" npm run eval
# Scores a recorded run again with the current checks, without calling any model.
MAITRE_EVAL_RESCORE=evals/runs/<run> npm run eval:rescore
```

The public demo is live: each visitor gets a restaurant of their own on the Worker, and the chat and the dashboard run the real assistant. When the live demo is paused, the chat plays conversations recorded in run O, on 16 October, back on the real engine, in the visitor's browser, and says so.

## Tests

```bash
npm ci
npm test
npm run typecheck
npm run build

cd worker
npm ci
npm test
npm run typecheck

cd ../web
npm ci
npm run check
npm test
npm run build
npx playwright install --only-shell chromium
npm run test:pages

cd ../voice
uv sync
uv run pytest
uv run ruff check .
```

Beyond the usual unit tests:

- **A randomised test** plays 40 seeded sequences of 300 steps by six guests at once (finding, booking, changing, cancelling, letting holds expire) while the staff move bookings to tables of their choice, and checks after every step, with code independent from the engine, that no group of tables is ever used more times than it exists, that no two parties share a table at the same moment, and that a table fixed by hand never moves. A failing sequence can be replayed exactly from its seed.
- **A typography check** fails if any sentence the engine can say contains a dash that reads as machine text, or French punctuation without the space French puts before it.
- **The Worker is tested inside workerd**, the Workers runtime, with a real Durable Object and its SQLite database and the network cut off: two guests asking for the last table at the same moment, a transaction undone halfway, the alarm that clears expired holds and old data, and whole conversations with the model played by the test.
- **Every recorded conversation of the demo is replayed** on the engine in the test suite. A change that would make the engine answer differently from the recording fails there, before a visitor could read a reply that is no longer true.
- **Every page is checked in a browser**, on a phone screen and a desktop one, against a test double of the Worker that runs the real engine. In each language axe finds nothing to report in any view, and the page's content security policy lets no script run but its own. The staff's work is driven end to end: seating, changing, confirming and moving bookings, editing the settings, and a Worker that stops answering in the middle of a service.
- **The voice line is tested against a test double of the Worker**: turns as JSON lines, the keypad, the goodbye that hangs up, and the report the agent sends every minute, which decides whether calls are offered. `voice/bench/caller.py` makes real calls through LiveKit, in each language, as a program.

## The Worker

Each restaurant is one Durable Object, which handles one request at a time: that is what makes a double booking impossible rather than unlikely. Its data is pinned to the European Union. An alarm clears expired holds, and deletes conversations, bookings and requests to call back after 90 days.

| Route, under `/v1/restaurants/:id/` | Who calls it |
|---|---|
| `POST chat` | The services that talk on the guest's behalf: one turn of a web or WhatsApp conversation |
| `POST sessions/:session/phone` | Same: the number typed in the web chat's own field |
| `POST tools/:name` | Same: one tool call from the voice agent |
| `POST calls/:session/start`, `…/turns`, `…/keypad`, `…/end` | The voice agent: one call, turn by turn, with the same guards and log as the chat |
| `GET day`, `GET conversations`, `GET calls`, `GET activity` | The restaurant's dashboard: the service of a day, every turn and call with its latency and cost, and what the assistant did over a day, a week or a month |
| `POST staff/bookings`, `…/cancel`, `…/no-show`, `POST staff/callbacks/:id/done` | The dashboard: bookings taken by hand, parties on the spot, and requests dealt with |
| `POST staff/bookings/:ref/change`, `…/confirm`, `GET …/tables` | The dashboard: a booking changed or confirmed for the guest, and the tables that would take it |
| `POST staff/bookings/:ref/arrived`, `…/seated`, `…/left`, `…/table` | The dashboard during service: a party at the door, at its table, gone (its table is free again at once), or moved to another table |
| `GET config`, `PUT config`, `GET outside-hours` | The dashboard's settings: hours, closures, booking rules, the menu and the practical answers, checked before they are kept, and the bookings new hours leave out |

Each group has its own bearer token. A route whose secret is not set answers 503 instead of running open, and so does every route if the deployment does not say where data may live.

The public demo has its own routes under `/v1/demo`. A visitor opens a restaurant of their own, a Durable Object deleted after a day, and chats with it, calls it and runs its dashboard. What keeps it up and within budget when anyone can reach it:

- **Turnstile** before a restaurant is opened, and **five restaurants per visitor a day**, counted by a keyed hash of the address that changes daily, never by the address itself. A visitor is an IPv4 address or an IPv6 /64, here and in the limit on requests: a connection that holds a whole block of addresses is still one visitor.
- **Ids signed by the Worker:** a restaurant's id carries its signature, checked before any Durable Object is reached, so an id the Worker never gave opens nothing and leaves nothing behind.
- **120 requests a minute per visitor** across the API, so one script cannot spend the requests every visitor shares; the voice agent shows its token instead.
- **Eight messages a minute and sixty in all** per restaurant, and **three calls of four minutes**.
- **Two calls at once across the demo,** as many as the voice agent's memory holds: the agent tells LiveKit when it is full, and the Worker tells one more caller the line is busy before it rings, without counting that call.
- **Settings held to what a restaurant writes:** a name is one line of 80 characters, an answer a paragraph of 400, a menu sixty dishes. Their texts reach the assistant, so whoever edits a restaurant would otherwise decide what every turn costs. What a conversation carries from its past and what the tools add to one turn are bounded by weight as well.
- **Five cents of model spending per restaurant,** checked before each request to the model, and **every request counted:** at what the provider reports; at its tokens at the highest list price when the provider gives no cost; in full when no answer came, since the provider may have run it all the same.
- **A spending cap that pauses the demo** at a dollar a day or ten a month, voice included, with a second ceiling on the model provider's key.
- **Calls offered only while a voice agent checks in** every minute with speech that works, and not for a quarter of an hour after a call fails on its speech. The agent tries its speech again every hour, so a provider allowance spent in the middle of the month turns calls off within the hour.
- **Nothing to steal from a page:** the browser holds only Turnstile's public site key, and every secret is a platform secret of the Worker or the agent.

A restaurant's own assistant, outside the demo, is reached only with the agent's token, and has limits of its own for the day a phone number or WhatsApp is connected to it: **two dollars of model spending a day** (`RESTAURANT_DAILY_USD`), every request counted before it leaves as in the demo; **a hundred and twenty turns in one conversation**; and **no turn for a call older than sixteen minutes** by the restaurant's own clock, whatever the line's says. Past any of them the guest gets the answer of a model that failed, written by the code, and the team is asked to call them back.

To run it locally, copy `worker/.dev.vars.example` to `worker/.dev.vars`, fill it in and run `npm run dev` in `worker/`. The Worker also serves the pages built in `web/`: run `npm run build` there first, locally as before a deploy.

To deploy, from `worker/` with Wrangler logged in to the account that holds the domain: build `web/` first, with the films in `web/public/media/`; the first deploy carries the secrets, `npx wrangler deploy --secrets-file <file>` from a file kept out of git and deleted afterwards (`OPENROUTER_API_KEY`, `DEMO_OPENROUTER_API_KEY`, `AGENT_TOKEN` shared with the voice agent, `STAFF_TOKEN`, `TURNSTILE_SECRET`, `DEMO_SANDBOX_SECRET` of 32 characters or more, and the LiveKit project's three); later deploys keep them, with `npm run deploy`, and a secret added later goes in with `npx wrangler secret put` before the code that reads it. A new Cloudflare account must open Workers once in the dashboard, which creates the workers.dev subdomain every deploy needs, even one that does not use it. The Worker answers at https://maitre.live only: its workers.dev address and preview URLs are off.

## The site and the dashboard

`web/` is two sides of one invented restaurant, Merrain, a bistro in Bordeaux. A thin bar switches between them.

**The guest's side** is the restaurant's own site, with its menu, its hours and a «Réserver» that opens the chat. The chat books a table in the visitor's own restaurant, a Durable Object deleted after 24 hours. The phone number is typed in the chat's own field, never taken from the conversation. While a voice agent is available, the visitor can also call the restaurant from the browser.

**The restaurant's side** is the dashboard, in four sections:

- **Service:**
  - the plan of the room, drawn from the engine's floor plan, and the day's bookings;
  - each table's card, for arrivals, seating, guests at the door, and changing, confirming, moving or cancelling a booking;
  - bookings that new opening hours leave out, flagged so the staff can call those guests.
- **Conversations:** each conversation as a thread, with what it booked, changed or passed to the team, and the technical trace (tools, latency, cost) folded away.
- **Activity:** calls answered while the restaurant was closed, the time to answer, bookings by channel and conversations, over a day, a week or a month.
- **Settings:**
  - opening hours, closures and special days;
  - the booking rules;
  - the menu with its allergen sheet;
  - the answers to practical questions.

  The engine checks every change before it is saved. A renamed dish keeps its identifier, so the allergen sheet still finds it.

The pages are static (Astro), with Preact where they are live, and import the engine from source: the browser runs the code the tests check. Each page carries a content security policy with the hashes of its inline scripts. Nothing secret reaches the browser; the only key in it is Turnstile's public site key.

To run it locally:
- build `web/` with `npm run build`;
- start the Worker in `worker/` with `npx wrangler dev --port 8787`, which serves the pages and the API;
- or run `npm run dev` in `web/` with `web/.env` copied from `.env.example`, which passes `/v1` to the Worker on port 8787.

The demo's films are not in the repository. Their masters are kept with the project's design files: copy `merrain-v1-1000k` and `merrain-v1-2000k`, in MP4 and WebM, into `web/public/media/` before a build. Their names carry a version, so a new film is a new name and browsers may keep the old ones for a year. The Worker serves them in the byte ranges Safari asks for before it plays a video, which the platform's file serving does not answer (`worker/src/films.ts`).

## Licence

All rights reserved: the code is published to be read and evaluated, not reused. See [LICENSE](LICENSE), and [SECURITY.md](SECURITY.md) to report a vulnerability.

## Languages

French by default, English and Spanish. Dates, times and prices follow each language's conventions: "vendredi 1er octobre à 20 h 30", "Friday 1 October at 8:30 pm", "viernes 1 de octubre a las 20:30".

## Known limits

- The engine does not join tables: parties larger than the biggest table are passed to a person.
- A party that arrives late keeps the stay it was booked for: the plan does not lengthen it. A party that leaves early frees its table at once.
- Phone numbers are read in French national format or in international format.
- A guest who booked in one conversation and comes back in another with a typed number cannot see, move or cancel that booking there: the assistant offers that the team call them. Only caller ID and WhatsApp carry a guest's bookings from one conversation to the next.
- The turn that comes between a booking and its cancellation is kept by the assistant's own loop. An outside agent that calls the tools itself (`POST tools/:name`) has to keep it on its side.
- A restaurant's own line has a ceiling on what its assistant spends in a day, and none per caller yet: one caller who kept at it could use the day's. That is to settle before a real number or WhatsApp is connected, with what a restaurant's traffic looks like.
- The dashboard shows the number to call back without saying where it came from. A request made in the web chat always carries a typed one, so the call itself is what tells the team who asked.
- What a caller heard of a reply they spoke over is worked out from the pace of the speech, and runs up to seven words ahead of the voice (twelve sentences measured, in three languages). The last ten words of such a reply never count as heard, so a caller who says yes over the end of their booking is asked once more.
- The code tells by their words the answers that are not a yes to the booking said back ("No", "Sorry?", "That's not right"), in the three languages. One worded in a way it does not know, or a question about something else, is left to the model.
- Opening hours that span the night the clocks change (between 2 and 3 am) are not supported.
- The evaluation is fifty-six written conversations, thirty-six of them also on the phone, in text. It catches regressions and compares models; it does not prove the assistant right in every conversation, and speech recognition errors are measured separately, with real calls made by a program.
- Data cannot be pinned to the EU when running locally, because workerd does not implement jurisdictions; the local configuration has to say so explicitly.
- A restaurant's settings hold sixty dishes, thirty answers and a hundred special days at most. The dashboard says that a change was not kept, not which limit it met. Settings kept before a limit existed still run, and are held to it at their next change.
- The dashboard does not reply to guests on their channel: the staff call them.
- The dashboard's routes share one token, and there is no staff login. A real restaurant needs one, and a real deployment puts Cloudflare Access in front of them.
- The voice line spends the speech providers' allowance: Deepgram's credit and Cartesia's monthly plan. When either runs out, calls are not offered until it comes back. LiveKit's own $2.50 a month of Inference ran out during testing on 15 October, which is why speech now goes to the providers directly.
