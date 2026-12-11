"""« Tout remplacer » (spec §7.6): several lines corrected at once are undone and redone by
one Cmd-Z, and carried over to a new version line by line, like any text correction."""

from __future__ import annotations

from pathlib import Path

import pytest

from coulisses_app import corrections, versions
from coulisses_app.api import create_app
from coulisses_app.corrections import CorrectionError
from coulisses_app.paths import DataDir
from coulisses_app.processing import Processor
from coulisses_app.storage.db import connect, now_iso

from .conftest import FAKE_CHAIN, local_client
from .test_versions import claim, processed, view


def texts(data: DataDir, session_id: str) -> list[str]:
    return [" ".join(w.text for w in t.words) for t in view(data, session_id).turns]


def replace_all(data: DataDir, session_id: str) -> list[str]:
    """The fake engine gives one line: a batch of one, made through the same path."""
    before = texts(data, session_id)
    corrections.add(
        data,
        session_id,
        {
            "kind": "edit_texts",
            "lines": [{"turn": i, "text": f"{t} Kathy"} for i, t in enumerate(before)],
        },
    )
    return before


def test_one_undo_takes_back_every_line_and_one_redo_brings_them_back(
    data: DataDir, recording: Path
) -> None:
    session_id = processed(data, recording)
    before = replace_all(data, session_id)
    after = view(data, session_id)
    assert texts(data, session_id) == [f"{t} Kathy" for t in before]
    made = [e for e in after.edits if e.kind == "edit_text"]
    assert len(made) == len(before) and len({e.batch for e in made}) == 1 and made[0].batch

    corrections.undo(data, session_id, made[-1].id)
    assert texts(data, session_id) == before
    assert all(e.reverted for e in view(data, session_id).edits if e.kind == "edit_text")

    corrections.redo(data, session_id, made[0].id)
    assert texts(data, session_id) == [f"{t} Kathy" for t in before]
    redone = [e for e in view(data, session_id).edits if e.kind == "edit_text" and not e.reverted]
    assert len(redone) == len(before) and len({e.batch for e in redone}) == 1
    corrections.undo(data, session_id, redone[0].id)  # the redone ones, together again
    assert texts(data, session_id) == before


def test_each_line_is_checked_and_nothing_is_written_if_one_is_refused(
    data: DataDir, recording: Path
) -> None:
    session_id = processed(data, recording)
    first = texts(data, session_id)[0]
    for lines, why in [
        ([{"turn": 0, "text": "a"}, {"turn": 0, "text": "b"}], "deux fois"),
        ([{"turn": 0, "text": "a"}, {"turn": 999, "text": "b"}], "introuvable"),
        ([{"turn": 0, "text": " "}], "vide"),
        ([{"turn": 0, "text": first}], "pas changé"),
    ]:
        with pytest.raises(CorrectionError, match=why):
            corrections.add(data, session_id, {"kind": "edit_texts", "lines": lines})
    assert view(data, session_id).edits == []


def test_carried_over_line_by_line_and_still_undone_together(
    data: DataDir, recording: Path
) -> None:
    session_id = processed(data, recording)
    before = replace_all(data, session_id)
    first = view(data, session_id).run_id
    versions.request_rerun(data, session_id, "transcribe", attendees=None, profile="essai")
    assert Processor(data, FAKE_CHAIN).run_job(claim(data)).error is None

    now = view(data, session_id)
    assert texts(data, session_id) == [f"{t} Kathy" for t in before]
    copies = [e for e in now.edits if e.kind == "edit_text"]
    assert len(copies) == len(before) and len({e.batch for e in copies}) == 1
    corrections.undo(data, session_id, copies[0].id)
    assert texts(data, session_id) == before
    former = corrections.build_view(data, session_id, run_id=first)
    assert former is not None and not any(e.reverted for e in former.edits)  # left as it was


def test_undo_takes_back_every_line_of_the_batch_and_nothing_else(
    data: DataDir, recording: Path
) -> None:
    session_id = processed(data, recording)
    corrections.add(data, session_id, {"kind": "assign_speaker", "speaker": "S1", "name": "Marie"})
    replace_all(data, session_id)
    [made] = [e for e in view(data, session_id).edits if e.kind == "edit_text"]
    conn = connect(data)  # a second line of the same batch (the fake engine has only one)
    try:
        with conn:
            conn.execute(
                "INSERT INTO edit (session_id, run_id, kind, payload, batch, created_at)"
                " SELECT session_id, run_id, kind, ?, batch, ? FROM edit WHERE id = ?",
                ('{"kind":"edit_text","turn":0,"text":"encore"}', now_iso(), made.id),
            )
    finally:
        conn.close()
    corrections.undo(data, session_id, made.id)
    edits = view(data, session_id).edits
    assert [e.reverted for e in edits] == [False, True, True]  # the name stays


def test_asked_through_the_corrections_route(data: DataDir, recording: Path) -> None:
    session_id = processed(data, recording)
    client = local_client(
        create_app(data, FAKE_CHAIN, profile="essai", processor=None, web_dir=None)
    )
    answer = client.post(
        f"/api/seances/{session_id}/corrections",
        json={"kind": "edit_texts", "lines": [{"turn": 0, "text": "bonjour Kathy"}]},
    )
    assert answer.status_code == 201
    assert answer.json()["edits"][0]["batch"]
