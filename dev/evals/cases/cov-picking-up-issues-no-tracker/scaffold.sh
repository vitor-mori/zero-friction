#!/bin/bash
# Lays the fixture for this case into the run's working directory.
set -e
here="$(cd "$(dirname "$0")" && pwd)"
cwd="$(pwd -W 2>/dev/null || pwd)"
node "$here/../../run-local.mjs" scaffold cov-picking-up-issues-no-tracker "$cwd"
