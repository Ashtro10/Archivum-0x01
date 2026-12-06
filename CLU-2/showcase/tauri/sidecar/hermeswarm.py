# CLU 2: a Hermes Agent process started ahead of time (hermes.mjs createHermesWarm), so a background agent on Hermes
# doesn't wait for Python to load Hermes's libraries (OpenAI's client, the MCP client, prompt_toolkit, ...: most of a
# second, more on a slow disk). It loads those libraries, then waits for one job on its standard input: a JSON line
# with the arguments, folder and environment `hermes` would have been started with, and runs Hermes exactly as the
# `hermes` command does. One job per process; CLU starts the next spare.
#
# Only third-party libraries are loaded ahead. Hermes's own modules read their configuration (which depends on the
# job's HERMES_HOME) when they load, so they load after the job arrives.
import importlib
import json
import os
import sys

for name in ('openai', 'openai.resources.chat', 'httpx', 'pydantic', 'yaml', 'rich.console', 'prompt_toolkit',
             'prompt_toolkit.application', 'mcp.client.session', 'mcp.client.stdio', 'mcp.client.auth', 'mcp.server.fastmcp'):
    try:
        importlib.import_module(name)
    except Exception:  # not in this Hermes version: it loads what it needs itself
        pass

line = sys.stdin.readline()
if not line.strip():
    sys.exit(0)  # closed without a job (CLU quitting, or the spare replaced)
job = json.loads(line)
os.chdir(job['cwd'])
os.environ.clear()
os.environ.update({str(k): str(v) for k, v in job['env'].items()})
sys.argv = [str(a) for a in job['argv']]

from hermes_cli.main import main  # noqa: E402  (after the job's environment is in place)

sys.exit(main())
