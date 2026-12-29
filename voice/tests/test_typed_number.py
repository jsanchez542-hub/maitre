"""The number typed while the line is still speaking, in LiveKit's own session: what goes to the restaurant with it."""

import asyncio
from collections.abc import AsyncIterator
from dataclasses import replace
from types import SimpleNamespace
from typing import Any

import pytest
from livekit import rtc
from livekit.agents import AgentSession, tts
from livekit.agents.voice import io

from maitre_voice import agent
from maitre_voice.line import Answer, Call, Started

RATE = 16_000
#: How long everything the line says takes to say.
SPEECH_SECONDS = 0.6
SAID_BACK = "Une table pour 2 personnes à 21 h, au nom de Martin. Si c’est bien ça, tapez votre numéro."


class Voice(tts.TTS):
    """Every text takes the same time to say."""

    def __init__(self) -> None:
        super().__init__(capabilities=tts.TTSCapabilities(streaming=True), sample_rate=RATE, num_channels=1)

    def synthesize(self, text: str, **_options: Any) -> Any:
        raise NotImplementedError

    def stream(self, **_options: Any) -> Any:
        return Synthesis()


class Synthesis:
    def __init__(self) -> None:
        self._ended = asyncio.Event()

    async def __aenter__(self) -> "Synthesis":
        return self

    async def __aexit__(self, *_exc: object) -> None:
        return None

    def push_text(self, _chunk: str) -> None:
        return None

    def end_input(self) -> None:
        self._ended.set()

    async def __aiter__(self) -> AsyncIterator[SimpleNamespace]:
        await self._ended.wait()
        samples = b"\x00\x20" * int(RATE * SPEECH_SECONDS)
        yield SimpleNamespace(frame=rtc.AudioFrame(samples, RATE, 1, len(samples) // 2))


class Loudspeaker(io.AudioOutput):
    """Plays the line's voice in the time it takes."""

    def __init__(self) -> None:
        super().__init__(label="loudspeaker", capabilities=io.AudioOutputCapabilities(pause=False), sample_rate=RATE)
        self.playing = asyncio.Event()
        self._given = 0.0
        self._began = 0.0
        self._end: asyncio.TimerHandle | None = None

    async def capture_frame(self, frame: rtc.AudioFrame) -> None:
        await super().capture_frame(frame)
        if not self._given:
            self._began = asyncio.get_running_loop().time()
        self._given += frame.duration

    def flush(self) -> None:
        super().flush()
        if self._given and self._end is None:
            self._end = asyncio.get_running_loop().call_at(self._began + self._given, self._finish, False)
            self.playing.set()

    def clear_buffer(self) -> None:
        if self._end is not None:
            self._end.cancel()
            self._finish(True)

    def _finish(self, cut: bool) -> None:
        played = min(asyncio.get_running_loop().time() - self._began, self._given)
        self._given, self._end = 0.0, None
        self.playing.clear()
        self.on_playback_finished(playback_position=played, interrupted=cut)


class Restaurant:
    """Says the booking back and asks for the number, then takes the numbers typed."""

    def __init__(self) -> None:
        self.call = Call.restaurant("http://worker", "r1", "call_test")
        self.turn_id = ""
        self.typed: asyncio.Queue[tuple[str, str | None, str | None]] = asyncio.Queue()

    async def turn(self, turn_id: str, *_said: Any) -> AsyncIterator[Answer]:
        self.turn_id = turn_id
        yield Answer(reply=SAID_BACK, outcome="answered", ask_for_phone=True)

    async def keypad(self, _turn_id: str, digits: str, heard: str | None = None, unheard: str | None = None) -> AsyncIterator[Answer]:
        self.typed.put_nowait((digits, heard, unheard))
        yield Answer(reply="Je n’ai pas pu lire ce numéro.", outcome="keypad_unreadable", ask_for_phone=True)

    async def end(self, *_how: Any) -> str:
        return ""


@pytest.fixture
async def call(monkeypatch):
    """A call whose caller has just asked for a table, with the reply that says it back starting to play."""
    monkeypatch.setattr(agent, "build_tts", lambda *_args: Voice())
    monkeypatch.setattr(agent, "build_stt", lambda *_args: None)
    monkeypatch.setattr(agent, "inference", SimpleNamespace(TurnDetector=lambda **_options: None))
    monkeypatch.setattr(agent, "settings", replace(agent.settings, thinking_sound=False))
    start = AgentSession.start

    async def without_a_room(session: AgentSession, line: Any, **_room: Any) -> None:
        await start(session, line)

    monkeypatch.setattr(AgentSession, "start", without_a_room)

    async def nothing(*_args: Any) -> None:
        return None

    keys: dict[str, Any] = {}
    room = SimpleNamespace(on=keys.__setitem__, local_participant=SimpleNamespace(set_attributes=nothing))
    context = SimpleNamespace(job=SimpleNamespace(id="AJ_test"), room=room, delete_room=nothing)
    restaurant, loudspeaker = Restaurant(), Loudspeaker()
    phone = agent.PhoneCall(context, restaurant, Started(greeting="Bonsoir.", language="fr"), None)  # type: ignore[arg-type]
    phone.session.output.audio = loudspeaker
    await phone.run(SimpleNamespace(kind=rtc.ParticipantKind.PARTICIPANT_KIND_STANDARD, identity="visitor-1"))  # type: ignore[arg-type]
    await asyncio.wait_for(loudspeaker.playing.wait(), timeout=5)
    await phone.session.current_speech
    phone.session.generate_reply(user_input="Une table pour deux à vingt et une heures, au nom de Martin")
    await asyncio.wait_for(loudspeaker.playing.wait(), timeout=5)

    def types(number: str) -> None:
        for key in number:
            keys["sip_dtmf_received"](SimpleNamespace(digit=key))

    def caller_speaks() -> None:
        # As their voice does: it stops what is playing, and leaves what waits to be said.
        phone.session.current_speech.interrupt()

    yield SimpleNamespace(restaurant=restaurant, loudspeaker=loudspeaker, types=types, caller_speaks=caller_speaks)
    await phone.session.aclose()


async def test_a_number_typed_over_a_reply_that_plays_to_its_end_goes_alone(call):
    call.types("0639980043#")
    assert await asyncio.wait_for(call.restaurant.typed.get(), timeout=5) == ("0639980043#", None, None)
    # It waited for the reply: nothing was playing when it was sent.
    assert not call.loudspeaker.playing.is_set()


async def test_a_number_typed_over_a_reply_then_cut_short_goes_with_what_was_heard_of_it(call):
    call.types("0639980043#")
    await asyncio.sleep(SPEECH_SECONDS / 3)
    call.caller_speaks()
    digits, heard, unheard = await asyncio.wait_for(call.restaurant.typed.get(), timeout=5)
    assert digits == "0639980043#" and unheard is None
    # Without LiveKit's room there is no count of the words said: the session gives all it had sent to be said.
    assert heard and SAID_BACK.startswith(heard)


async def test_a_second_number_goes_with_what_was_heard_of_the_words_that_asked_for_it_again(call):
    call.types("12#")
    await asyncio.wait_for(call.restaurant.typed.get(), timeout=5)
    await asyncio.wait_for(call.loudspeaker.playing.wait(), timeout=5)
    call.types("0639980043#")
    call.caller_speaks()
    digits, heard, _unheard = await asyncio.wait_for(call.restaurant.typed.get(), timeout=5)
    assert (digits, heard) == ("0639980043#", "Je n’ai pas pu lire ce numéro.")
