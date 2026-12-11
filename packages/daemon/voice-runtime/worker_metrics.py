"""A point-in-time Windows working-set sample; not total system memory or peak RSS."""
import ctypes
class Memory(ctypes.Structure):
    _fields_ = [('cb',ctypes.c_ulong),('faults',ctypes.c_ulong)] + [(n,ctypes.c_size_t) for n in ['peak','rss','peakPool','pool','peakNonpaged','nonpaged','pagefile','peakPagefile']]
def rss_bytes():
    m=Memory();m.cb=ctypes.sizeof(m)
    handle=ctypes.windll.kernel32.GetCurrentProcess;handle.restype=ctypes.c_void_p
    get=ctypes.windll.psapi.GetProcessMemoryInfo;get.argtypes=[ctypes.c_void_p,ctypes.c_void_p,ctypes.c_ulong]
    if not get(handle(),ctypes.byref(m),m.cb): raise ctypes.WinError()
    return m.rss
