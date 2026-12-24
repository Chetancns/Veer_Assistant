import sys

import numpy as np
from openwakeword.model import Model


def main():
    model = Model(wakeword_models=[sys.argv[1]], inference_framework="onnx")
    print("READY", flush=True)
    while True:
        audio = sys.stdin.buffer.read(2560)
        if len(audio) < 2560:
            return
        scores = model.predict(np.frombuffer(audio, dtype="<i2"))
        if scores and max(float(score) for score in scores.values()) >= 0.5:
            print("WAKE", flush=True)
            model.reset()


if __name__ == "__main__":
    main()
