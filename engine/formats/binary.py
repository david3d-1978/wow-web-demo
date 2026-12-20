"""Scalar and array references shared by the model and map formats."""

import struct

import numpy as np


def u(b, p=0):
    return struct.unpack_from("<I", b, p)[0]


def pair(b, p):
    return struct.unpack_from("<II", b, p)


def table(b, p, dtype):
    n, o = pair(b, p)
    return np.frombuffer(b, dtype, n, o)
