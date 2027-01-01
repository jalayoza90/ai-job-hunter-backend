"""Print a user-specific LaunchAgent plist. Does not install or load anything."""
import plistlib
import sys
from pathlib import Path

backend = Path(__file__).resolve().parents[1]
node = Path.home() / ".nvm/versions/node/v22.24.0/bin"
log = backend / "local-data/dev/agent.log"
plistlib.dump({
    "Label": "local.ai-job-hunter.stack",
    "ProgramArguments": [sys.executable, str(backend / "scripts/local-stack.py")],
    "WorkingDirectory": str(backend),
    "EnvironmentVariables": {"PATH": f"{node}:/usr/local/bin:/usr/bin:/bin", "SCHEDULE": "on",
        "DISCOVERY":"off","NG_BUILD_MAX_WORKERS":"1","NG_CLI_ANALYTICS":"false"},
    "RunAtLoad": True,
    "StandardOutPath": str(log),
    "StandardErrorPath": str(log),
    "Umask": 63,
},sys.stdout.buffer)
