"""Harbor agent adapter for Pi + route-ext (spec/02 A15/A16, R9).

Builds on Harbor's built-in Pi agent (harbor.agents.installed.pi.Pi, Harbor 0.28.0), which installs
@earendil-works/pi-coding-agent and runs `pi --print --mode json`. This subclass adds three things:

1. Pins Pi to 1.8.0 (VERSIONS.md) unless --ak version=... says otherwise.
2. Installs route-ext as a GLOBAL Pi extension (~/.pi/agent/extensions/route-ext, discovered through the
   `pi.extensions` field of package.json), so Harbor's own `pi` command loads it without changes.
3. Raises Pi's retry budget for transient provider errors (same for A, B and Best).
4. Passes the provider keys and ROUTE_EXT_* settings to the Pi process, and points traces/receipts at
   /logs/agent/route-ext/, which Harbor downloads into the trial folder after each task.

Run with:  harbor run ... --agent-import-path harbor_adapter.route_ext_agent:RouteExtPi -m router/auto
Config A / B / Best is chosen by --ae ROUTE_EXT_MODE=pin_strong | pin_cheap | route (see scripts/harbor_run.sh).
Secrets: keys are read from the host environment at run time; nothing is written to the repo.
"""
from __future__ import annotations

import json
import os
import re
import shlex
import shutil
import tempfile
from pathlib import Path

from harbor.agents.installed.pi import Pi
from harbor.environments.base import BaseEnvironment

REPO = Path(__file__).resolve().parents[1]
# Only what the plugin needs at runtime. Never .env, node_modules, traces or interim/.
SHIP = ("package.json", "package-lock.json", "src", "config", "policy")
REMOTE_SRC = "/tmp/route-ext-src"
PINNED_PI_VERSION = "1.8.0"
KEY_VARS = ("GEMINI_API_KEY", "OPENROUTER_API_KEY")
# Numbered key pools (GEMINI_API_KEY_1.., OPENROUTER_API_KEY_1..): the plugin rotates them (src/keys/pool.ts).
KEY_POOL_RE = re.compile(r"^(GEMINI_API_KEY|OPENROUTER_API_KEY)_\d+$")
ROUTE_VARS = ("ROUTE_EXT_MODE", "ROUTE_EXT_ENGINE", "ROUTE_EXT_POLICY", "ROUTE_EXT_OFF", "ROUTE_EXT_JEV_TASK_TEXT")
# 8 retries: 4s, 8s, 16s, 32s, then 60s x4 (about 6 minutes) before Pi gives up on one request.
RETRY_SETTINGS = {"enabled": True, "maxRetries": 8, "baseDelayMs": 4000, "maxAgentDelayMs": 60000}
CONFIG_LABEL = {"pin_strong": "A", "pin_cheap": "B", "route": "BEST"}


class RouteExtPi(Pi):
    """Harbor's Pi agent with route-ext installed and configured."""

    def __init__(self, *args, **kwargs):
        extra = dict(kwargs.pop("extra_env", None) or {})
        names = [*KEY_VARS, *ROUTE_VARS, *sorted(k for k in os.environ if KEY_POOL_RE.match(k))]
        for k in names:
            if k not in extra and os.environ.get(k):
                extra[k] = os.environ[k]
        kwargs["extra_env"] = extra
        super().__init__(*args, **kwargs)
        self._route_extra = extra
        if self._version is None:
            self._version = PINNED_PI_VERSION

    # ---- install: Pi (via Harbor), then route-ext as a global extension ---------------------
    async def install(self, environment: BaseEnvironment) -> None:
        await super().install(environment)
        stage = Path(tempfile.mkdtemp(prefix="route-ext-ship-")) / "route-ext"
        stage.mkdir(parents=True)
        try:
            for name in SHIP:
                src = REPO / name
                if src.is_dir():
                    shutil.copytree(src, stage / name)
                elif src.is_file():
                    shutil.copy2(src, stage / name)
                else:
                    raise FileNotFoundError(f"route-ext adapter: missing {src}")
            await self.exec_as_root(environment, command=f"rm -rf {REMOTE_SRC} && mkdir -p {REMOTE_SRC} && chmod 777 {REMOTE_SRC}")
            await environment.upload_dir(stage, REMOTE_SRC)
        finally:
            shutil.rmtree(stage.parent, ignore_errors=True)
        # `docker cp` may nest the folder (REMOTE_SRC/route-ext/...) when the target exists; accept both.
        await self.exec_as_agent(
            environment,
            command=(
                "set -euo pipefail; . ~/.nvm/nvm.sh; "
                f"SRC={REMOTE_SRC}; [ -f \"$SRC/package.json\" ] || SRC={REMOTE_SRC}/route-ext; "
                'DEST="$HOME/.pi/agent/extensions/route-ext"; rm -rf "$DEST"; mkdir -p "$(dirname "$DEST")"; '
                'cp -r "$SRC" "$DEST"; cd "$DEST"; '
                "npm ci --omit=dev --ignore-scripts --no-audit --no-fund; "
                'test -f "$DEST/src/index.ts" && echo "route-ext installed at $DEST"'
            ),
        )
        # Pi's own retry for transient provider errors (503 "high demand", 429, dropped streams).
        # Pi 1.8.0 default is 3 retries at 2s/4s/8s; Gemini 503 bursts outlast that. Same for A, B and
        # Best, so it does not bias the comparison. Every failed attempt still reaches route() and the
        # trace (result.http_status), so retries stay visible.
        settings = json.dumps({"retry": RETRY_SETTINGS})
        await self.exec_as_agent(
            environment,
            command=(
                "set -euo pipefail; . ~/.nvm/nvm.sh; mkdir -p ~/.pi/agent; "
                "node -e 'const fs=require(\"fs\"),p=process.env.HOME+\"/.pi/agent/settings.json\";"
                "let s={};try{s=JSON.parse(fs.readFileSync(p,\"utf8\"))}catch{};"
                "Object.assign(s,JSON.parse(process.argv[1]));fs.writeFileSync(p,JSON.stringify(s,null,2));"
                f"console.log(\"pi settings:\",JSON.stringify(s.retry))' {shlex.quote(settings)}"
            ),
        )

    # ---- run: add route-ext settings to the Pi process only ------------------------------------
    def _route_env(self) -> dict[str, str]:
        trial = self.logs_dir.parent.name if self.logs_dir else "trial"
        task_id = trial.split("__")[0]
        mode = self._route_extra.get("ROUTE_EXT_MODE", "route")
        label = CONFIG_LABEL.get(mode, mode.upper())
        base = f"{self.environment_logs_dir}/route-ext"
        env = {k: v for k, v in self._route_extra.items() if k in KEY_VARS or k in ROUTE_VARS or KEY_POOL_RE.match(k)}
        env.update({
            "ROUTE_EXT_TRACE_DIR": f"{base}/traces",
            "ROUTE_EXT_RECEIPT_DIR": f"{base}/runs",
            "ROUTE_EXT_RUN_ID": f"{label}-{trial}",
            "ROUTE_EXT_TASK_ID": task_id,
        })
        return env

    async def exec_as_agent(self, environment, command, env=None, cwd=None, timeout_sec=None):
        # Harbor's Pi.run launches `pi --print ...`; only that process gets the route-ext settings.
        if "pi --print" in command:
            env = {**(env or {}), **self._route_env()}
            command = f"mkdir -p {shlex.quote(str(self.environment_logs_dir))}/route-ext/traces; {command}"
        return await super().exec_as_agent(environment, command, env=env, cwd=cwd, timeout_sec=timeout_sec)
