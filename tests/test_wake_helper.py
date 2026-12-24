import contextlib
import io
import runpy
import sys
import types
import unittest
from unittest.mock import patch


class WakeHelperTests(unittest.TestCase):
    def test_reads_fixed_frames_and_emits_only_wake_events(self):
        frames = []
        resets = []

        class FakeModel:
            def __init__(self, wakeword_models, inference_framework):
                self.assertions = (wakeword_models, inference_framework)

            def predict(self, frame):
                frames.append(frame)
                return {"test": 0.9 if len(frames) == 1 else 0.1}

            def reset(self):
                resets.append(True)

        numpy = types.ModuleType("numpy")
        numpy.frombuffer = lambda data, dtype: (data, dtype)
        package = types.ModuleType("openwakeword")
        model = types.ModuleType("openwakeword.model")
        model.Model = FakeModel
        stdin = types.SimpleNamespace(buffer=io.BytesIO(bytes(5121)))
        stdout = io.StringIO()
        with patch.dict(sys.modules, {"numpy": numpy, "openwakeword": package, "openwakeword.model": model}):
            with patch.object(sys, "stdin", stdin), patch.object(sys, "argv", ["wake_helper.py", "test.onnx"]):
                with contextlib.redirect_stdout(stdout):
                    runpy.run_path("src-tauri/src/wake_helper.py", run_name="__main__")
        self.assertEqual(stdout.getvalue().splitlines(), ["READY", "WAKE"])
        self.assertEqual([len(frame[0]) for frame in frames], [2560, 2560])
        self.assertEqual(resets, [True])


if __name__ == "__main__":
    unittest.main()
