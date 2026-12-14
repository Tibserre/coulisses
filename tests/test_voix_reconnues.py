"""The voices recognised, shown on the session (ADR 0057): every one confirmed in one
gesture and one Cmd-Z, the people whose voice a space knows, and the offer to recognise
voices made once per space."""

from __future__ import annotations

from pathlib import Path

import pytest

from coulisses_app import corrections, spaces, voices
from coulisses_app.api import create_app
from coulisses_app.corrections import CorrectionError
from coulisses_app.paths import DataDir

from .conftest import FAKE_CHAIN, local_client
from .test_voices import proposals, troupe, two_sessions

__all__ = ["troupe"]  # the fixture, used by name


def test_every_voice_recognised_is_confirmed_and_undone_at_once(
    data: DataDir, recording: Path, troupe: tuple[int, int]
) -> None:
    _, marie = troupe
    first, second = two_sessions(data, recording)
    corrections.add(data, first, {"kind": "assign_speaker", "speaker": "S1", "person_id": marie})
    assert proposals(data, second) == {"S1": "Marie"}

    view = corrections.add(
        data,
        second,
        {"kind": "assign_speakers", "voices": [{"speaker": "S1", "person_id": marie}]},
    )
    [made] = view.edits
    assert made.batch and view.speakers[0].person_id == marie

    corrections.undo(data, second, made.id)
    assert proposals(data, second) == {"S1": "Marie"}  # back to a proposal, nothing lost
    corrections.redo(data, second, made.id)
    named = corrections.build_view(data, second)
    assert named is not None and named.speakers[0].person_id == marie


def test_a_voice_named_twice_in_one_gesture_is_refused(
    data: DataDir, recording: Path, troupe: tuple[int, int]
) -> None:
    _, marie = troupe
    session_id, _ = two_sessions(data, recording)
    twice = [{"speaker": "S1", "person_id": marie}, {"speaker": "S1", "name": "Jules"}]
    with pytest.raises(CorrectionError, match="deux fois"):
        corrections.add(data, session_id, {"kind": "assign_speakers", "voices": twice})
    view = corrections.build_view(data, session_id)
    assert view is not None and view.edits == []


def test_the_people_whose_voice_the_space_knows(
    data: DataDir, recording: Path, troupe: tuple[int, int]
) -> None:
    space_id, marie = troupe
    first, _ = two_sessions(data, recording)
    assert voices.known(data, space_id).people == []
    corrections.add(data, first, {"kind": "assign_speaker", "speaker": "S1", "person_id": marie})
    client = local_client(
        create_app(data, FAKE_CHAIN, profile="essai", processor=None, web_dir=None)
    )
    assert client.get(f"/api/espaces/{space_id}/voix-connues").json() == {
        "people": [marie],
        "problems": [],
    }
    spaces.update_person(data, marie, archived=True)
    assert voices.known(data, space_id).people == []  # never proposed: not listed either


def test_the_offer_to_recognise_voices_is_remembered_once_per_space(data: DataDir) -> None:
    client = local_client(
        create_app(data, FAKE_CHAIN, profile="essai", processor=None, web_dir=None)
    )
    space = spaces.list_spaces(data)[0]
    other = spaces.create_space(data, "Réunions")
    assert not space.voice_recognition_offered
    answer = client.patch(f"/api/espaces/{space.id}", json={"voice_recognition_offered": True})
    assert answer.json()["voice_recognition_offered"]
    refused = client.patch(f"/api/espaces/{space.id}", json={"voice_recognition_offered": False})
    assert refused.status_code == 422
    assert spaces.list_spaces(data)[0].voice_recognition_offered  # never taken back
    assert not next(
        s for s in spaces.list_spaces(data) if s.id == other.id
    ).voice_recognition_offered


def test_a_voice_already_named_is_not_confirmed_again(
    data: DataDir, recording: Path, troupe: tuple[int, int]
) -> None:
    _, marie = troupe
    session_id, _ = two_sessions(data, recording)
    corrections.add(data, session_id, {"kind": "assign_speaker", "speaker": "S1", "name": "Jules"})
    with pytest.raises(CorrectionError, match="déjà un nom"):
        corrections.add(
            data,
            session_id,
            {"kind": "assign_speakers", "voices": [{"speaker": "S1", "person_id": marie}]},
        )
