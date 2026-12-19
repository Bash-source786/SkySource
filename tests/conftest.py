import os
import sys
from pathlib import Path

os.environ.setdefault("SKYSOURCE_ACCESS_TOKEN", "test-token")
sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
