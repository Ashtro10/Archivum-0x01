# Archivum-0x01

## CLU Console (`clu/`)

Touch-first assistant dashboard sized for a 16:10 tablet (Xiaomi Pad 6). Open `clu/index.html`, or serve the folder and use "Add to Home screen" for fullscreen.

- Link a model in **Tools** (any OpenAI-compatible endpoint, e.g. `http://<pc-ip>:11434/v1` for Ollama with `OLLAMA_ORIGINS=*`).
- If the page is served over https, browsers block plain-http model URLs; serve it over http on your LAN (e.g. `python3 -m http.server` in `clu/`) or give the model an https URL.
