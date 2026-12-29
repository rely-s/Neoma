"""Decode in a time-limited subprocess. Only local, single audio streams."""

import sys

import av


def decode(path: str, pcm: bytearray | None = None) -> int:
    converter = (
        av.AudioResampler(format="flt", layout="mono", rate=16000)
        if pcm is not None
        else None
    )
    total = 0.0
    with (
        open(path, "rb") as audio,
        av.open(
            audio,
            options={
                "format_whitelist": "wav,mp3,ogg,matroska,webm,mov,mp4,m4a,3gp,3g2,mj2",
                "protocol_whitelist": "pipe",
            },
        ) as source,
    ):
        if len(source.streams) != 1 or len(source.streams.audio) != 1:
            raise ValueError
        for frame in source.decode(audio=0):
            total += frame.samples / frame.sample_rate
            if total > 7200:
                raise ValueError
            if converter is not None and pcm is not None:
                frame.pts = None
                for out in converter.resample(frame):
                    pcm.extend(out.to_ndarray().tobytes())
        if converter is not None and pcm is not None:
            for out in converter.resample(None):
                pcm.extend(out.to_ndarray().tobytes())
    if total < 0.001:
        raise ValueError
    return round(total * 1000)


if __name__ == "__main__":
    print(decode(sys.argv[1]))
