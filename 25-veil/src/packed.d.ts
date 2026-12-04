export function packField(half: Uint16Array, dims: number[]): Uint8Array;
export function unpackField(bytes: Uint8Array, dims: number[]): Uint16Array<ArrayBuffer>;
export function packMesh(quant: Uint16Array, index: Uint32Array): Uint8Array;
export function unpackMesh(bytes: Uint8Array, V: number, I: number): { quant: Uint16Array<ArrayBuffer>; index: Uint32Array<ArrayBuffer> };
export function packStart(floats: Float32Array): Uint8Array;
export function unpackStart(bytes: Uint8Array): Float32Array<ArrayBuffer>;
export function fetchPacked(url: string): Promise<Uint8Array<ArrayBuffer> | null>;
