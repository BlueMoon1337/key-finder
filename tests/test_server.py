import io
import time

import numpy as np
import pytest
from fastapi.testclient import TestClient
from synth import progression

from keyfinder import ENGINE_API, audio
from keyfinder.server import create_app


@pytest.fixture
def client(tmp_path, monkeypatch):
    monkeypatch.setenv("KEYFINDER_UI_DIR", str(tmp_path / "no-ui"))
    app = create_app(tmp_path, inline=True)
    with TestClient(app) as c:
        yield c


@pytest.fixture
def song_bytes(tmp_path):
    y = progression([(9, "min"), (2, "min"), (4, "maj"), (9, "min")], bpm=100, repeats=2)
    path = tmp_path / "song.wav"
    audio.save(path, np.vstack([y, y]), 22050)
    return path.read_bytes()


def upload(client, data, mode="2stems"):
    return upload_named(client, data, "My Song.wav", mode)


def upload_named(client, data, name, mode="none"):
    return client.post("/api/songs", files={"file": (name, io.BytesIO(data), "application/octet-stream")},
                       data={"mode": mode, "backend": "dsp"})


def test_full_flow(client, song_bytes, tmp_path):
    res = upload(client, song_bytes)
    assert res.status_code == 201, res.text
    song_id = res.json()["id"]

    song = client.get(f"/api/songs/{song_id}").json()
    assert song["status"] == "ready", song["error"]
    assert song["title"] == "My Song"
    assert song["stems"] == ["original", "vocals", "accompaniment"]
    assert song["analysis"]["key"]["name"] == "A minor"
    assert song["analysis"]["bpm"] == pytest.approx(100, rel=0.02)
    assert "source" not in song
    # Each stem as the mp3 the app plays and the lossless master exports are made from.
    stems_dir = tmp_path / "songs" / song_id / "stems"
    assert {p.name for p in stems_dir.iterdir()} == {f"{s}{ext}" for s in song["stems"] for ext in (".mp3", ".flac")}

    listing = client.get("/api/songs").json()
    assert listing[0]["key"] == "A minor" and listing[0]["camelot"] == "8A"

    stem = client.get(f"/api/songs/{song_id}/stems/vocals")
    assert stem.status_code == 200 and stem.headers["content-type"] == "audio/mpeg"
    shifted = client.get(f"/api/songs/{song_id}/stems/vocals?semitones=-2")
    assert shifted.status_code == 200 and len(shifted.content) > 1000

    export = client.get(f"/api/songs/{song_id}/export",
                        params={"semitones": 1, "speed": 0.8, "volumes": "vocals:0,accompaniment:1", "format": "wav"})
    assert export.status_code == 200
    assert "no%20Vocals" in export.headers["content-disposition"]

    assert client.delete(f"/api/songs/{song_id}").status_code == 204
    assert client.get(f"/api/songs/{song_id}").status_code == 404
    # Nothing of it is left in the library folder: no source, stems, pitch renders or exports.
    assert list((tmp_path / "songs").iterdir()) == []


def test_analysis_only(client, song_bytes):
    song_id = upload(client, song_bytes, mode="none").json()["id"]
    song = client.get(f"/api/songs/{song_id}").json()
    assert song["stems"] == ["original"]


def test_rejects_bad_input(client, song_bytes):
    assert upload(client, song_bytes, mode="9stems").status_code == 400
    assert client.post("/api/songs", files={"file": ("x.wav", io.BytesIO(b""), "audio/wav")}).status_code == 400
    bad = upload(client, b"this is not audio")
    song = client.get(f"/api/songs/{bad.json()['id']}").json()
    assert song["status"] == "error" and song["error"]


def test_too_short_is_a_clear_error(client, tmp_path):
    path = tmp_path / "blip.wav"
    audio.save(path, np.zeros(2000), 22050)
    song_id = upload_named(client, path.read_bytes(), "blip.wav").json()["id"]
    song = client.get(f"/api/songs/{song_id}").json()
    assert song["status"] == "error" and "at least" in song["error"]


def test_rejects_path_tricks(client, song_bytes):
    song_id = upload(client, song_bytes).json()["id"]
    assert client.get("/api/songs/..%2F..%2Fetc").status_code == 404
    assert client.get(f"/api/songs/{song_id}/stems/..%2Fsong.json").status_code == 404
    assert client.get(f"/api/songs/{song_id}/stems/drums").status_code == 404
    assert client.get(f"/api/songs/{song_id}/stems/vocals?semitones=40").status_code == 422
    assert client.get(f"/api/songs/{song_id}/export", params={"volumes": "piano:1"}).status_code == 400


def test_built_ui_is_served(tmp_path):
    ui = tmp_path / "ui"
    ui.mkdir()
    (ui / "index.html").write_text("<title>KeyFinder UI</title>")
    with TestClient(create_app(tmp_path / "data", inline=True, ui_dir=ui)) as c:
        assert "KeyFinder UI" in c.get("/").text
        caps = c.get("/api/capabilities").json()
        assert "dsp" in caps["backends"] and caps["desktop"] is False
        assert caps["api"] == ENGINE_API >= 1


def test_without_built_ui_explains_how_to_build(client, monkeypatch):
    res = client.get("/")
    assert res.status_code == 200 and "npm run build" in res.text


def test_metadata_cover_and_editing(client, tmp_path):
    t = np.arange(22050 * 4) / 22050
    path = tmp_path / "tagged.m4a"
    audio.save(path, np.vstack([np.sin(2 * np.pi * 220 * t)] * 2) * 0.3, 22050)
    song_id = upload_named(client, path.read_bytes(), "tagged.m4a").json()["id"]
    song = client.get(f"/api/songs/{song_id}").json()
    assert song["artist"] == "" and song["cover"] is False
    assert client.get(f"/api/songs/{song_id}/cover").status_code == 404

    edited = client.patch(f"/api/songs/{song_id}", json={"title": "Renamed", "artist": "Someone"}).json()
    assert (edited["title"], edited["artist"]) == ("Renamed", "Someone")
    assert client.patch(f"/api/songs/{song_id}", json={"title": "  "}).status_code == 400
    original = client.get(f"/api/songs/{song_id}/stems/original", params={"download": True})
    assert "Renamed.mp3" in original.headers["content-disposition"]


def test_url_import_refuses_local_addresses(client):
    for url in ["http://127.0.0.1:8000/song.mp3", "http://localhost/x.mp3", "file:///etc/passwd",
                "https://www.youtube.com/watch?v=abc"]:
        res = client.post("/api/songs/url", json={"url": url, "mode": "none"})
        assert res.status_code == 400, url


def test_desktop_token_and_local_import(tmp_path, song_bytes):
    token = "t" * 40
    source = tmp_path / "picked.wav"
    source.write_bytes(song_bytes)
    with TestClient(create_app(tmp_path / "data", inline=True, token=token)) as c:
        assert c.get("/api/songs").status_code == 403
        assert c.get("/api/songs", headers={"X-KeyFinder-Token": "wrong"}).status_code == 403
        auth = {"X-KeyFinder-Token": token}
        res = c.post("/api/songs/local", headers=auth,
                     json={"paths": [str(source), "relative.wav", str(tmp_path / "missing.wav")], "mode": "none"})
        body = res.json()
        assert res.status_code == 201 and len(body["created"]) == 1 and len(body["failed"]) == 2
        assert c.get("/api/songs", headers=auth).json()[0]["status"] == "ready"
        bad = c.post("/api/songs/local", headers=auth, json={"paths": [str(source)], "mode": "9stems"})
        assert bad.status_code == 400


def test_local_import_only_exists_in_desktop_mode(client, tmp_path):
    assert client.post("/api/songs/local", json={"paths": ["/etc/hosts"]}).status_code in (404, 405)


def test_tempo_can_be_doubled_and_halved(client, song_bytes):
    song_id = upload(client, song_bytes, mode="none").json()["id"]
    before = client.get(f"/api/songs/{song_id}").json()["analysis"]
    doubled_bpm = client.patch(f"/api/songs/{song_id}", json={"tempo": "double"}).json()["bpm"]
    assert doubled_bpm == pytest.approx(2 * before["bpm"], abs=0.2)
    doubled = client.get(f"/api/songs/{song_id}").json()["analysis"]
    assert len(doubled["beats"]) == 2 * len(before["beats"]) - 1
    assert set(before["beats"]) <= set(doubled["beats"])
    client.patch(f"/api/songs/{song_id}", json={"tempo": "half"})
    back = client.get(f"/api/songs/{song_id}").json()["analysis"]
    assert back["beats"] == before["beats"] and back["bpm"] == pytest.approx(before["bpm"], abs=0.2)
    assert client.patch(f"/api/songs/{song_id}", json={"tempo": "triple"}).status_code == 422


def test_a_song_that_changes_tempo(client, tmp_path):
    from synth import SR, progression

    chords = [(2, "maj"), (9, "maj"), (11, "min"), (7, "maj")]
    y = np.concatenate([progression(chords, bpm=90, repeats=6), progression(chords, bpm=120, repeats=6)])
    path = tmp_path / "medley.wav"
    audio.save(path, y, SR)
    song_id = upload_named(client, path.read_bytes(), "medley.wav").json()["id"]
    summary = next(s for s in client.get("/api/songs").json() if s["id"] == song_id)
    assert summary["bpm"] == pytest.approx(90, rel=0.02)
    assert summary["tempos"] == [pytest.approx(90, rel=0.02), pytest.approx(120, rel=0.02)]
    # ½× / 2× scale every section.
    client.patch(f"/api/songs/{song_id}", json={"tempo": "double"})
    sections = client.get(f"/api/songs/{song_id}").json()["analysis"]["tempo_sections"]
    assert [s["bpm"] for s in sections] == [pytest.approx(180, rel=0.02), pytest.approx(240, rel=0.02)]


def test_summaries_list_the_chords_a_song_uses(client, tmp_path):
    from synth import SR, progression

    path = tmp_path / "chords.wav"
    audio.save(path, progression([(2, "maj"), (9, "maj"), (11, "min"), (7, "maj")], bpm=100), SR)
    song_id = upload_named(client, path.read_bytes(), "chords.wav").json()["id"]
    summary = next(s for s in client.get("/api/songs").json() if s["id"] == song_id)
    assert {"2:maj", "9:maj", "11:min", "7:maj"} <= set(summary["chords"])  # D A Bm G


def test_deleting_leaves_nothing_behind(tmp_path):
    """A delete that couldn't finish (a job had a file open), an import cut off before its song.json,
    and the server's temporary files are cleared at the next start; songs and fresh files are kept."""
    import json
    import os
    import time

    from keyfinder.jobs import JobStore

    store = JobStore(tmp_path, inline=True)
    songs = tmp_path / "songs"
    kept = songs / ("a" * 32)
    (kept / "stems").mkdir(parents=True)
    (kept / "song.json").write_text(json.dumps({"id": kept.name, "status": "ready", "created_at": 0}))
    half_deleted = songs / (".deleted-" + "b" * 32 + "-1234abcd")
    (half_deleted / "stems").mkdir(parents=True)
    (half_deleted / "stems" / "vocals.flac").write_bytes(b"x")
    orphan = songs / ("c" * 32)
    (orphan / "stems").mkdir(parents=True)
    (orphan / "source.wav").write_bytes(b"x")
    importing = songs / ("d" * 32)  # still being copied in: too new to be an orphan
    importing.mkdir()
    stale, fresh = tmp_path / "upload-abc", tmp_path / "download-def"
    stale.write_bytes(b"x")
    fresh.write_bytes(b"x")
    other = tmp_path / "upload notes.txt"  # not the engine's: kept, however old
    other.write_bytes(b"x")
    hour_ago = time.time() - 3600
    for path in (orphan, stale, other):
        os.utime(path, (hour_ago, hour_ago))
    store.shutdown()

    JobStore(tmp_path, inline=True)
    assert sorted(p.name for p in songs.iterdir()) == sorted([kept.name, importing.name])
    assert not stale.exists() and fresh.exists() and (kept / "song.json").exists()


def test_deleting_a_package_folder_song_keeps_the_folder(tmp_path, song_bytes):
    """A folder of stems is read where it is: deleting the song removes the library's copy only."""
    folder = tmp_path / "My Stems"
    folder.mkdir()
    (folder / "Vocals.wav").write_bytes(song_bytes)
    (folder / "Drums.wav").write_bytes(song_bytes)
    token = "t" * 40
    auth = {"X-KeyFinder-Token": token}
    with TestClient(create_app(tmp_path / "data", inline=True, token=token)) as c:
        res = c.post("/api/songs/local", json={"paths": [str(folder)], "mode": "none"}, headers=auth)
        assert res.status_code == 201 and len(res.json()["created"]) == 1, res.text
        song = res.json()["created"][0]
        assert c.get(f"/api/songs/{song['id']}", headers=auth).json()["status"] == "ready"
        assert c.delete(f"/api/songs/{song['id']}", headers=auth).status_code == 204
    assert list((tmp_path / "data" / "songs").iterdir()) == []
    assert sorted(p.name for p in folder.iterdir()) == ["Drums.wav", "Vocals.wav"]


def test_deleting_a_song_while_it_is_separated(tmp_path, song_bytes, monkeypatch):
    """The song goes at once; the separation stops and nothing it was writing is left behind."""
    import threading

    from keyfinder import jobs
    from keyfinder.jobs import JobStore

    started, stopped = threading.Event(), threading.Event()

    def slow_separate(source, mode, backend, progress=None, should_stop=None, *args, **kwargs):
        started.set()
        while not should_stop():
            threading.Event().wait(0.02)
        stopped.set()
        raise jobs.neural.Cancelled()

    monkeypatch.setattr(jobs.separation, "separate", slow_separate)
    store = JobStore(tmp_path, workers=1)
    source = tmp_path / "song.wav"
    source.write_bytes(song_bytes)
    song = store.create("song.wav", source, mode="2stems", backend="dsp")
    assert started.wait(30)
    store.delete(song["id"])
    assert store.list() == [] and list((tmp_path / "songs").iterdir()) == []
    assert stopped.wait(5)
    store.shutdown()
    assert list((tmp_path / "songs").iterdir()) == []


def test_new_songs_dont_wait_for_another_songs_lyrics(tmp_path, song_bytes, monkeypatch):
    """Lyrics have their own worker: a song added while another's vocals are being transcribed is
    processed straight away, and lyrics wait while songs are being processed."""
    import threading

    from keyfinder import jobs
    from keyfinder.jobs import JobStore

    listening, done = threading.Event(), threading.Event()
    started = []

    def slow_find(title, *args, **kwargs):
        started.append(title)
        listening.set()
        done.wait(30)
        return {"lines": [], "source": None}

    monkeypatch.setattr(jobs.lyrics, "find", slow_find)
    store = JobStore(tmp_path, workers=1)

    def add(name):
        source = tmp_path / name
        source.write_bytes(song_bytes)
        return store.create(name, source, mode="none")

    def wait_for(test, seconds=60):
        deadline = time.time() + seconds
        while not test():
            assert time.time() < deadline
            time.sleep(0.05)

    first = add("First.wav")
    assert listening.wait(60)  # its lyrics are being found, at length
    second = add("Second.wav")
    wait_for(lambda: store.get(second["id"])["status"] == "ready")
    assert store.get(first["id"])["lyrics_status"] == "working"
    done.set()
    wait_for(lambda: len(started) == 2)
    store.shutdown()


def test_exports_at_the_same_time(client, song_bytes, tmp_path):
    """Several exports of one song at once each get their own file, and none is left behind."""
    from concurrent.futures import ThreadPoolExecutor

    song_id = upload(client, song_bytes).json()["id"]
    params = {"format": "wav", "volumes": "vocals:0"}
    with ThreadPoolExecutor(4) as pool:
        results = list(pool.map(lambda _: client.get(f"/api/songs/{song_id}/export", params=params), range(4)))
    assert [r.status_code for r in results] == [200] * 4
    assert len({r.content for r in results}) == 1 and len(results[0].content) > 1000
    assert list((tmp_path / "songs" / song_id / "exports").iterdir()) == []


def _interrupt(data, song_id, **fields):
    """Leave a song as KeyFinder quitting part-way through it would."""
    import json

    path = data / "songs" / song_id / "song.json"
    song = json.loads(path.read_text())
    song.update(status="processing", stage="Separating stems", progress=0.5, stems=[], **fields)
    path.write_text(json.dumps(song))


def test_songs_interrupted_by_quitting_start_again(tmp_path):
    from synth import SR

    from keyfinder.jobs import MAX_RESUMES, JobStore

    data = tmp_path / "data"
    source = tmp_path / "song.wav"
    audio.save(source, progression([(9, "min"), (2, "min"), (4, "maj"), (9, "min")], bpm=100, repeats=2), SR)
    song = JobStore(data, inline=True).create("song.wav", source, mode="none")
    _interrupt(data, song["id"])
    again = JobStore(data, inline=True).get(song["id"])  # KeyFinder starts again
    assert again["status"] == "ready" and again["resumes"] == 1 and again["error"] is None

    # One that keeps stopping KeyFinder is given up on.
    _interrupt(data, song["id"], resumes=MAX_RESUMES)
    given_up = JobStore(data, inline=True).get(song["id"])
    assert given_up["status"] == "error" and "more than once" in given_up["error"]


def test_an_interrupted_song_with_nothing_left_to_start_from_says_so(tmp_path, song_bytes):
    from keyfinder.jobs import JobStore

    data = tmp_path / "data"
    with TestClient(create_app(data, inline=True)) as client:
        song_id = upload(client, song_bytes, mode="none").json()["id"]
    _interrupt(data, song_id, source="source.zip")  # a zip of stems, deleted once unpacked
    song = JobStore(data, inline=True).get(song_id)
    assert song["status"] == "error"
    assert song["error"] == "KeyFinder quit before this song was finished. Delete it and add it again."


def test_the_web_app_answers_only_requests_addressed_to_this_computer(tmp_path, monkeypatch):
    """A website that points its own name at 127.0.0.1 (DNS rebinding) is turned away."""
    app = create_app(tmp_path / "data", inline=True, check_host=True)
    for base in ("http://localhost:8000", "http://127.0.0.1:8000", "http://[::1]:8000", "http://192.168.1.20"):
        assert TestClient(app, base_url=base).get("/api/songs").status_code == 200, base
    assert TestClient(app, base_url="http://attacker.example").get("/api/songs").status_code == 421
    monkeypatch.setenv("KEYFINDER_ALLOWED_HOSTS", "music-box.lan")
    app = create_app(tmp_path / "data", inline=True, check_host=True)
    assert TestClient(app, base_url="http://music-box.lan:8000").get("/api/songs").status_code == 200


def test_listing_reads_only_songs_that_changed(tmp_path, song_bytes, monkeypatch):
    with TestClient(create_app(tmp_path / "data", inline=True)) as client:
        first, second = (upload(client, song_bytes, mode="none").json()["id"] for _ in range(2))
        client.get("/api/songs")
        store, read = client.app.state.store, []
        get = store.get
        monkeypatch.setattr(store, "get", lambda song_id: read.append(song_id) or get(song_id))
        client.get("/api/songs")
        assert read == []
        client.patch(f"/api/songs/{first}", json={"title": "Renamed"})
        read.clear()
        titles = {s["id"]: s["title"] for s in client.get("/api/songs").json()}
        assert read == [first] and titles[first] == "Renamed"
        client.delete(f"/api/songs/{second}")
        assert [s["id"] for s in client.get("/api/songs").json()] == [first]


def test_stems_are_saved_a_few_at_a_time(tmp_path, monkeypatch):
    import threading

    from keyfinder import jobs

    lock, running, most, names = threading.Lock(), [0], [0], []

    def save(_dir, name, _y, _sr):
        with lock:
            running[0] += 1
            most[0] = max(most[0], running[0])
        time.sleep(0.02)
        with lock:
            running[0] -= 1
            names.append(name)
        if name == "bad":
            raise OSError("disk full")

    monkeypatch.setattr(jobs, "save_stem", save)
    counts = []
    with jobs.StemWriter(tmp_path, counts.append) as writer:
        for i in range(12):
            writer.add(str(i), np.zeros(1), 1)
            assert len(writer._pending) <= writer._workers
    assert len(names) == 12 and counts[-1] == 12 and counts == sorted(counts) and most[0] <= writer._workers
    with pytest.raises(OSError, match="disk full"), jobs.StemWriter(tmp_path) as writer:
        writer.add("bad", np.zeros(1), 1)


def test_quitting_part_way_through_a_song_loses_nothing(tmp_path, song_bytes):
    """Quitting ``keyfinder serve`` lets the song being processed finish, though Python starts no more
    threads by then; its lyrics wait for the next start."""
    import json
    import subprocess
    import sys

    (tmp_path / "song.wav").write_bytes(song_bytes)
    script = """
import sys, time
from pathlib import Path
from keyfinder import analysis, lyrics
from keyfinder.jobs import JobStore
folder, real = Path(sys.argv[1]), analysis.analyze_signal
def slow(*args, **kwargs):
    (folder / "analysing").touch()
    time.sleep(1.5)  # KeyFinder has quit by the time this is done
    return real(*args, **kwargs)
analysis.analyze_signal = slow
store = JobStore(folder / "data")
store.create("song.wav", folder / "song.wav", mode="none", lyrics_mode="online")
while not (folder / "analysing").exists():
    time.sleep(0.02)
store.shutdown()
"""
    subprocess.run([sys.executable, "-c", script, str(tmp_path)], check=True, timeout=60)
    (saved,) = (tmp_path / "data" / "songs").glob("*/song.json")
    song = json.loads(saved.read_text())
    assert (song["status"], song["error"]) == ("ready", None)
    assert song["lyrics_status"] == "queued"  # _recover() takes it up again
    assert (saved.parent / "stems" / "original.mp3").exists() and (saved.parent / "stems" / "original.flac").exists()


def test_no_file_of_a_big_import_goes_unmentioned(tmp_path):
    token = "t" * 32
    with TestClient(create_app(tmp_path, inline=True, token=token), headers={"X-KeyFinder-Token": token}) as client:
        paths = [f"/nowhere/{i}.mp3" for i in range(120)]
        answer = client.post("/api/songs/local", json={"paths": paths}).json()
        assert sorted(f["path"] for f in answer["failed"]) == sorted(paths)
