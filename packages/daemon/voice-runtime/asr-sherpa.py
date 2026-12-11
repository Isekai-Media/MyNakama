"""Isolated CPU ASR worker. No torch/NeMo, downloads, or shared package writes."""
import base64, ctypes, json, os, sys, time
from pathlib import Path
sys.path.insert(0, str(Path(__file__).resolve().parent))
from local_only import install
install()
config = json.loads(sys.argv[1])
sys.path.insert(0, config['overlay'])
import numpy as np
import sherpa_onnx
ctypes.windll.kernel32.SetPriorityClass(ctypes.windll.kernel32.GetCurrentProcess(), 0x4000)

class Memory(ctypes.Structure):
    _fields_ = [('cb',ctypes.c_ulong),('faults',ctypes.c_ulong)] + [(n,ctypes.c_size_t) for n in ['peak','rss','peakPool','pool','peakNonpaged','nonpaged','pagefile','peakPagefile']]
def rss():
    m = Memory(); m.cb = ctypes.sizeof(m)
    handle = ctypes.windll.kernel32.GetCurrentProcess
    handle.restype = ctypes.c_void_p
    get = ctypes.windll.psapi.GetProcessMemoryInfo
    get.argtypes = [ctypes.c_void_p,ctypes.c_void_p,ctypes.c_ulong]
    if not get(handle(),ctypes.byref(m),m.cb): raise ctypes.WinError()
    return m.rss

model = None
streams = {}
for line in sys.stdin:
    request = {}
    try:
        request = json.loads(line); method = request['method']; start = time.perf_counter(); cpu = time.process_time()
        if method == 'load':
            folder = Path(config['folder'])
            model = sherpa_onnx.OnlineRecognizer.from_transducer(
                tokens=str(folder/'tokens.txt'), encoder=str(folder/'encoder.int8.onnx'),
                decoder=str(folder/'decoder.int8.onnx'), joiner=str(folder/'joiner.int8.onnx'),
                num_threads=config['threads'], sample_rate=16000, feature_dim=80,
                decoding_method='greedy_search', provider='cpu', enable_endpoint_detection=False)
            result = {'loadMs':(time.perf_counter()-start)*1000,'pid':os.getpid(),'rssBytes':rss()}
        elif method == 'reset':
            streams.clear(); result = {'activeStreams':0}
        elif method == 'transcribe':
            params = request['params']
            audio = np.frombuffer(base64.b64decode(params['pcm']),dtype='<f4')
            stream_id = params.get('streamId')
            final = params.get('final', False) if stream_id else True
            if not np.isfinite(audio).all() or (len(audio) == 0 and not (stream_id and final)): raise ValueError('Invalid audio samples')
            now = time.monotonic()
            streams = {key:value for key,value in streams.items() if now-value[1]<120}
            if stream_id:
                if not isinstance(stream_id,str) or not 1<=len(stream_id)<=80: raise ValueError('Invalid stream identity')
                if stream_id not in streams and len(streams)>=2: raise ValueError('Too many active transcription streams')
                if stream_id not in streams and not len(audio): raise ValueError('Transcription stream expired; repeat the thought')
                stream = streams.get(stream_id,(None,None))[0] or model.create_stream()
                streams[stream_id] = (stream,now)
            else: stream = model.create_stream()
            stream.accept_waveform(16000,audio)
            # Persistent thoughts reuse encoder/decoder state; right context is flushed once.
            if final:
                stream.accept_waveform(16000,np.zeros(16000,dtype=np.float32)); stream.input_finished()
            while model.is_ready(stream): model.decode_stream(stream)
            result = {'text':model.get_result(stream).strip(),'asrMs':(time.perf_counter()-start)*1000,
                      'audioSeconds':len(audio)/16000,'cpuMs':(time.process_time()-cpu)*1000,'rssBytes':rss(),
                      'cumulative':bool(stream_id),'final':final,'activeStreams':len(streams)-(1 if stream_id and final else 0)}
            if stream_id and final: streams.pop(stream_id,None)
        else: raise ValueError('Unknown request')
        print(json.dumps({'id':request['id'],'result':result}),flush=True)
    except Exception as error:
        print(json.dumps({'id':request.get('id'),'error':{'message':str(error)}}),flush=True)
