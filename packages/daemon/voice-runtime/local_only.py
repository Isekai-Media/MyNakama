"""Speech workers need files and stdio, never network sockets."""
import os
import socket

def deny_network(*args, **kwargs):
    raise RuntimeError('Local speech worker: network access is disabled')

def install():
    os.environ.update(HF_HUB_OFFLINE='1', TRANSFORMERS_OFFLINE='1', HF_HUB_DISABLE_TELEMETRY='1', DO_NOT_TRACK='1', SCARF_NO_ANALYTICS='true')
    socket.socket.connect = deny_network
    socket.socket.connect_ex = deny_network
    socket.socket.sendto = deny_network
    socket.create_connection = deny_network

