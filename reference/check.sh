#!/usr/bin/env bash
# The Python reference model: its own tests, and proof that the Rust tests' expected values still come from it.
set -euo pipefail
cd "$(dirname "$0")/.."
export PYTHONDONTWRITEBYTECODE=1 PYTHONPATH=$PWD
python3 -m unittest $(find reference/tests -name 'test_*.py' | sort)
python3 reference/export/math_vectors.py --check
python3 reference/export/scenarios.py --check
python3 reference/export/check_lifecycle.py
