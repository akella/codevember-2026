import numpy as np
from pygltflib import GLTF2
def acc(g, i):
    a = g.accessors[i]; bv = g.bufferViews[a.bufferView]
    data = g.binary_blob()
    comp = {5126: np.float32, 5123: np.uint16, 5125: np.uint32, 5121: np.uint8}[a.componentType]
    n = {'SCALAR':1,'VEC2':2,'VEC3':3,'VEC4':4,'MAT4':16}[a.type]
    off = (bv.byteOffset or 0) + (a.byteOffset or 0)
    stride = bv.byteStride or n*np.dtype(comp).itemsize
    raw = np.frombuffer(data, dtype=np.uint8, count=stride*(a.count-1)+n*np.dtype(comp).itemsize, offset=off)
    out = np.lib.stride_tricks.as_strided(raw.view(comp) if stride==n*np.dtype(comp).itemsize else raw, shape=(a.count,n), strides=(stride, np.dtype(comp).itemsize)) if stride==n*np.dtype(comp).itemsize else np.array([np.frombuffer(raw[k*stride:k*stride+n*np.dtype(comp).itemsize].tobytes(), comp) for k in range(a.count)])
    return np.array(out).reshape(a.count, n)
def load(path):
    g = GLTF2().load(path)
    p = g.meshes[0].primitives[0]
    P = acc(g, p.attributes.POSITION).astype(np.float64)
    Nn = acc(g, p.attributes.NORMAL).astype(np.float64)
    F = acc(g, p.indices).reshape(-1,3).astype(np.int64)
    J = acc(g, p.attributes.JOINTS_0).astype(np.int64)
    W = acc(g, p.attributes.WEIGHTS_0).astype(np.float64)
    sk = g.skins[0]
    names = [g.nodes[j].name.replace('mixamorig:','') for j in sk.joints]
    IBM = acc(g, sk.inverseBindMatrices).reshape(-1,4,4).transpose(0,2,1)  # column-major -> row
    return g, P, Nn, F, J, W, names, IBM
