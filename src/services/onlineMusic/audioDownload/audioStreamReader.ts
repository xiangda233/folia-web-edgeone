// Bounded header reads and backpressure preserve streaming even when network chunks split a tag.
export class AudioStreamReader {
    private readonly reader: ReadableStreamDefaultReader<Uint8Array>;
    private chunk: Uint8Array = new Uint8Array();
    private offset = 0;

    constructor(stream: ReadableStream<Uint8Array>) {
        this.reader = stream.getReader();
    }

    async readChunk(): Promise<Uint8Array | null> {
        if (this.offset < this.chunk.length) {
            const chunk = this.chunk.subarray(this.offset);
            this.offset = this.chunk.length;
            return chunk;
        }
        for (;;) {
            const result = await this.reader.read();
            if (result.done) return null;
            if (result.value.length) return result.value;
        }
    }

    async read(size: number): Promise<Uint8Array> {
        if (size < 0 || size > 32 * 1024 * 1024) throw new Error('Audio metadata exceeds size limit');
        const output = new Uint8Array(size);
        let written = 0;
        while (written < size) {
            if (this.offset === this.chunk.length) {
                const next = await this.readChunk();
                if (!next) throw new Error('Truncated audio header');
                this.chunk = next;
                this.offset = 0;
            }
            const length = Math.min(size - written, this.chunk.length - this.offset);
            output.set(this.chunk.subarray(this.offset, this.offset + length), written);
            written += length;
            this.offset += length;
        }
        return output;
    }

    async cancel(reason?: unknown): Promise<void> {
        try { await this.reader.cancel(reason); }
        finally { this.reader.releaseLock(); }
    }
}

export const joinAudioBytes = (...parts: Uint8Array[]): Uint8Array<ArrayBuffer> => {
    const output = new Uint8Array(parts.reduce((size, part) => size + part.length, 0));
    let offset = 0;
    for (const part of parts) { output.set(part, offset); offset += part.length; }
    return output;
};
