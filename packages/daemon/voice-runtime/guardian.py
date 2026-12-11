"""Own a Windows Job: closing/crashing this guardian kills its entire child tree.

The parent handle is opened once (not PID-polled), so PID reuse cannot defeat
cleanup. Job assignment is completed before any worker process is launched.
"""
import ctypes
from ctypes import wintypes as w
import os
import subprocess
import sys
import threading

k = ctypes.WinDLL('kernel32', use_last_error=True)
k.CreateJobObjectW.argtypes = [ctypes.c_void_p, w.LPCWSTR]
k.CreateJobObjectW.restype = w.HANDLE
k.OpenProcess.argtypes = [w.DWORD, w.BOOL, w.DWORD]
k.OpenProcess.restype = w.HANDLE
k.GetCurrentProcess.restype = w.HANDLE
k.AssignProcessToJobObject.argtypes = [w.HANDLE, w.HANDLE]
k.SetInformationJobObject.argtypes = [w.HANDLE, ctypes.c_int, ctypes.c_void_p, w.DWORD]
k.WaitForSingleObject.argtypes = [w.HANDLE, w.DWORD]

class Basic(ctypes.Structure):
    _fields_ = [('process_time', ctypes.c_int64), ('job_time', ctypes.c_int64),
                ('flags', w.DWORD), ('min_ws', ctypes.c_size_t), ('max_ws', ctypes.c_size_t),
                ('active', w.DWORD), ('affinity', ctypes.c_size_t), ('priority', w.DWORD), ('scheduling', w.DWORD)]
class IO(ctypes.Structure):
    _fields_ = [(n, ctypes.c_uint64) for n in ('read_ops', 'write_ops', 'other_ops', 'read_bytes', 'write_bytes', 'other_bytes')]
class Extended(ctypes.Structure):
    _fields_ = [('basic', Basic), ('io', IO), ('process_mem', ctypes.c_size_t),
                ('job_mem', ctypes.c_size_t), ('peak_process', ctypes.c_size_t), ('peak_job', ctypes.c_size_t)]

job = k.CreateJobObjectW(None, None)
limits = Extended()
limits.basic.flags = 0x2000  # JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE; handle is not inherited.
if not job or not k.SetInformationJobObject(job, 9, ctypes.byref(limits), ctypes.sizeof(limits)):
    raise ctypes.WinError(ctypes.get_last_error())
if not k.AssignProcessToJobObject(job, k.GetCurrentProcess()):
    raise ctypes.WinError(ctypes.get_last_error())
parent = k.OpenProcess(0x100000, False, int(sys.argv[1]))
if not parent:
    raise ctypes.WinError(ctypes.get_last_error())

def watch():
    k.WaitForSingleObject(parent, 0xFFFFFFFF)
    os._exit(0)

threading.Thread(target=watch, daemon=True).start()
child = subprocess.Popen(sys.argv[2:], stdin=sys.stdin, stdout=sys.stdout, stderr=sys.stderr,
                         creationflags=subprocess.CREATE_NO_WINDOW)
sys.exit(child.wait())
