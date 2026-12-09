// Inspect a small prefix, then replay it without teeing and buffering the entire unused branch.
export const peekAudioStream = async (body: ReadableStream<Uint8Array>) => {
    const reader = body.getReader();
    const chunks: Uint8Array[] = [];
    let size = 0;
    try {
        while (size < 4100) {
            const result = await reader.read();
            if (result.done) break;
            chunks.push(result.value);
            size += result.value.length;
        }
    } catch (error) {
        await reader.cancel(error);
        reader.releaseLock();
        throw error;
    }
    const prefix = new Uint8Array(Math.min(size, 4100));
    let offset = 0;
    for (const chunk of chunks) {
        const length = Math.min(chunk.length, prefix.length - offset);
        prefix.set(chunk.subarray(0, length), offset);
        offset += length;
    }
    const stream = new ReadableStream<Uint8Array>({
        async pull(controller) {
            const chunk = chunks.shift();
            if (chunk) { controller.enqueue(chunk); return; }
            try {
                const result = await reader.read();
                if (result.done) { controller.close(); reader.releaseLock(); }
                else controller.enqueue(result.value);
            } catch (error) { controller.error(error); reader.releaseLock(); }
        },
        async cancel(reason) {
            try { await reader.cancel(reason); }
            finally { reader.releaseLock(); }
        },
    }, { highWaterMark: 0 });
    return { prefix, stream };
};
