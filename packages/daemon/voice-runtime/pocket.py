"""Nakama's Pocket worker: the OPEN no-cloning weights, built-in voices only.

Adapted from the Voice Library's offline Pocket adapter (contract/v1/workers/pocket.py). Differences: it loads
kyutai/pocket-tts-without-voice-cloning, refuses any reference clip (no custom, designed or cloned voice), offers only
the voices the daemon names, and checks every file against the pins the daemon passes in its config.
"""
import base64
import contextlib
import ctypes
import hashlib
import json
import os
import queue
from collections import OrderedDict
from pathlib import Path
import sys
import threading
import time

config = json.loads(sys.argv[1])
if sys.platform == 'win32':
    ctypes.windll.kernel32.SetPriorityClass(ctypes.windll.kernel32.GetCurrentProcess(), 0x4000)
sys.path.insert(0, str(Path(__file__).resolve().parent))
from worker_metrics import rss_bytes
from local_only import install
install()
model = None
voices = OrderedDict()
pins = {}
protocol_stdout = sys.stdout
requests = queue.Queue()
stops = {}
stops_lock = threading.Lock()
MODEL = 'languages/english/model.safetensors'
TOKENIZER = 'languages/english/tokenizer.json'


def read_requests():
    # Reading stays responsive while the main thread owns model inference.
    for line in sys.stdin:
        try:
            request = json.loads(line)
            with stops_lock:
                if request.get('method') == 'cancel':
                    stop = stops.get(request.get('params', {}).get('requestId'))
                    if stop is not None:
                        stop.set()
                    continue
                stop = threading.Event()
                stops[request['id']] = stop
            requests.put((request, stop))
        except Exception as error:
            print(str(error), file=sys.stderr, flush=True)
    with stops_lock:
        for stop in stops.values():
            stop.set()
    requests.put(None)


def digest(file):
    with file.open('rb') as stream:
        return hashlib.file_digest(stream, 'sha256').hexdigest()


def pinned(name):
    root = Path(config['folder']).resolve()
    file = (root / name).resolve()
    entry = pins.get(name)
    if entry is None or not file.is_relative_to(root):
        raise RuntimeError('Pocket file is not on the pinned list: ' + name)
    return file, entry


def local_config(root):
    """The package's own English config with the weights and tokenizer pointed at the pinned local files."""
    import yaml
    from pocket_tts.utils.config import load_config  # noqa: F401  (fails early on a wrong package)
    import pocket_tts
    source = Path(pocket_tts.__file__).resolve().parent / 'config' / 'english.yaml'
    data = yaml.safe_load(source.read_text(encoding='utf-8'))
    data['weights_path'] = (root / MODEL).as_posix()
    data['weights_path_without_voice_cloning'] = None
    data['flow_lm']['lookup_table']['tokenizer_path'] = (root / TOKENIZER).as_posix()
    text = yaml.safe_dump(data, sort_keys=True, allow_unicode=True)
    target = root / 'english-local.yaml'
    if not target.exists() or target.read_text(encoding='utf-8') != text:
        target.write_text(text, encoding='utf-8')
    return target


def load():
    global model, pins
    import torch
    from pocket_tts import TTSModel
    torch.set_num_threads(2)
    torch.set_num_interop_threads(1)
    root = Path(config['folder']).resolve()
    pins = {entry['name']: entry for entry in config['files']}
    if MODEL not in pins or TOKENIZER not in pins:
        raise RuntimeError('Pocket pins must name the model and its tokenizer')
    for name, entry in pins.items():
        file, _ = pinned(name)
        if file.stat().st_size != entry['bytes'] or digest(file) != entry['sha256']:
            raise RuntimeError('Pocket asset integrity failure: ' + name)
    model = TTSModel.load_model(config=local_config(root))
    # The open weights carry no cloning; say so to the package too, so it refuses an audio prompt by itself.
    model.has_voice_cloning = False
    model.eval()


def state_for(params):
    if params.get('reference'):
        raise ValueError('Nakama speaks with built-in voices only')
    voice = params.get('voice')
    if not isinstance(voice, str) or voice not in config['voices']:
        raise ValueError('Choose one of the installed built-in voices')
    name = f'languages/english/embeddings/{voice}.safetensors'
    file, entry = pinned(name)
    key = entry['sha256']
    if key in voices:
        voices.move_to_end(key)
        return voices[key], True
    if digest(file) != key:
        raise RuntimeError('Pocket voice integrity failure')
    state = model.get_state_for_audio_prompt(file)
    voices[key] = state
    while len(voices) > 8:
        voices.popitem(last=False)
    return state, False


def synth(params, request_id, stop):
    import numpy as np
    import torch
    if not isinstance(params.get('text'), str) or not 1 <= len(params['text'].strip()) <= 2000:
        raise ValueError('Pocket text must contain 1-2000 characters')
    started = time.perf_counter()
    streaming = params.get('stream') is True
    sequence, samples, internal_chunks = 0, 0, 0
    pending, pending_samples = [], 0

    def send_piece():
        nonlocal sequence, pending, pending_samples
        pcm = np.concatenate(pending).astype('<f4', copy=False)
        if not stop.is_set():
            print(json.dumps({'id': request_id, 'event': 'audio', 'data': {
                'pcm': base64.b64encode(pcm.tobytes()).decode('ascii'),
                'sequence': sequence, 'sampleRate': model.sample_rate,
                'duration': len(pcm) / model.sample_rate}}), file=protocol_stdout, flush=True)
            sequence += 1
        pending, pending_samples = [], 0
    # Pocket's decoder uses a second thread; inference-mode tensors cannot be mutated there.
    with torch.no_grad():
        state, cached = state_for(params)
        conditioning_ms = (time.perf_counter() - started) * 1000
        generation_started = time.perf_counter()
        chunks, first_chunk_ms = [], None
        for chunk in model.generate_audio_stream(state, params['text'], copy_state=True, stop=stop):
            if first_chunk_ms is None:
                first_chunk_ms = (time.perf_counter() - generation_started) * 1000
            pcm = chunk.detach().cpu().numpy().reshape(-1).astype('<f4', copy=False)
            if not len(pcm) or not np.isfinite(pcm).all():
                stop.set()
                raise RuntimeError('Pocket returned empty or invalid audio')
            internal_chunks += 1
            samples += len(pcm)
            if streaming:
                pending.append(pcm)
                pending_samples += len(pcm)
                # First native frame at once; then 240 ms batches.
                if sequence == 0 or pending_samples >= model.sample_rate * .24:
                    send_piece()
            else:
                chunks.append(pcm)
        if streaming and pending:
            send_piece()
    pcm = np.concatenate(chunks).astype('<f4', copy=False) if chunks else np.empty(0, dtype='<f4')
    if not samples and not stop.is_set():
        raise RuntimeError('Pocket returned empty or invalid audio')
    elapsed = (time.perf_counter() - started) * 1000
    return {**({'streamed': True, 'parts': sequence} if streaming else {'pcm': base64.b64encode(pcm.tobytes()).decode('ascii')}),
            'cancelled': stop.is_set(), 'sampleRate': model.sample_rate,
            'duration': samples / model.sample_rate, 'synthMs': elapsed,
            'synthesisProfile': {'version': 1, 'engine': 'pocket-tts', 'device': 'cpu', 'threads': 2,
                                 'referenceChanged': not cached, 'conditioningMs': conditioning_ms, 'requestMs': elapsed,
                                 'options': {'modelRevision': config['revision'], 'language': 'english', 'voiceCacheHit': cached,
                                             'internalFirstChunkMs': first_chunk_ms, 'internalChunks': internal_chunks,
                                             'cloning': False, 'offline': True}, 'stages': {}}}


reader_started = False
while True:
    if reader_started:
        item = requests.get()
    else:
        line = sys.stdin.readline()
        if not line:
            break
        request = json.loads(line)
        stop = threading.Event()
        stops[request['id']] = stop
        item = (request, stop)
    if item is None:
        break
    request, stop = item
    try:
        started, cpu_started = time.perf_counter(), time.process_time()
        with contextlib.redirect_stdout(sys.stderr):
            if request['method'] == 'load':
                load()
                result = {'loadMs': (time.perf_counter() - started) * 1000, 'pid': os.getpid(), 'cloning': False}
                # NumPy's Windows DLL initialization can wait on CRT stdin's lock: start the reader after the load.
                if not reader_started:
                    threading.Thread(target=read_requests, daemon=True).start()
                    reader_started = True
            elif request['method'] == 'synth':
                result = synth(request['params'], request['id'], stop)
            else:
                raise ValueError('Unsupported Pocket worker method')
            result.update(rssBytes=rss_bytes(), cpuMs=(time.process_time() - cpu_started) * 1000)
        print(json.dumps({'id': request['id'], 'result': result}), flush=True)
    except Exception as error:
        print(json.dumps({'id': request and request.get('id'), 'error': {'message': str(error)}}), flush=True)
    finally:
        with stops_lock:
            stops.pop(request['id'], None)
