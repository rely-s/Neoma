"""Convert one verified local recording to a seekable PCM WAV preview."""

import sys
import wave

import av


def render(path: str) -> None:
    converter = av.AudioResampler(format="s16", layout="mono", rate=16000)
    with (
        open(path, "rb") as audio,
        av.open(
            audio,
            options={
                "format_whitelist": "wav,mp3,ogg,matroska,webm,mov,mp4,m4a,3gp,3g2,mj2",
                "protocol_whitelist": "pipe",
            },
        ) as source,
        wave.open(sys.stdout.buffer, "wb") as output,
    ):
        if len(source.streams) != 1 or len(source.streams.audio) != 1:
            raise ValueError
        output.setparams((1, 2, 16000, 0, "NONE", "not compressed"))
        for frame in source.decode(audio=0):
            frame.pts = None
            for chunk in converter.resample(frame):
                output.writeframesraw(bytes(chunk.planes[0])[: chunk.samples * 2])
            if output.tell() > 7200 * 16000:
                raise ValueError
        for chunk in converter.resample(None):
            output.writeframesraw(bytes(chunk.planes[0])[: chunk.samples * 2])
        if not output.tell():
            raise ValueError


if __name__ == "__main__":
    render(sys.argv[1])
