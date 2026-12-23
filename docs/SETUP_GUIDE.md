# Local setup

Use Python 3.11 or later and a recent desktop browser. Node.js is used for JavaScript tests, with no npm install step for the web application. The frontend and API share the localhost origin.

## Windows

```powershell
py -3 -m venv .venv
.\.venv\Scripts\python.exe -m pip install -r requirements.txt
.\.venv\Scripts\python.exe server.py
```

Open `http://127.0.0.1:8000`. You can also run `start.bat`. Calling the virtual environment's Python directly avoids PowerShell activation policy issues.

## macOS and Linux

```sh
sh start.sh
```

The launcher creates a virtual environment and installs the runtime dependencies. On subsequent runs you can start directly with `.venv/bin/python server.py`.

## Environment

Set environment variables in the shell that launches the process. LifeOS reads process variables directly.

| Variable | Default or purpose |
| --- | --- |
| `PORT` | 8000. Both launchers display the configured loopback URL. |
| `LIFEGRAPH_DATA` | The project's `data` directory. Set an absolute path to use a separate workspace or synthetic test directory. |
| `LIFEGRAPH_REQUIRE_ACCOUNT` | Set to `1` to require an account from first use. The first account can adopt the existing local workspace. |
| `LIFEGRAPH_OCR_LANG` | `eng+hin`. Choose installed Tesseract languages. |
| `TESSDATA_PREFIX` | Usually set by the Tesseract installation. If `--list-langs` omits `eng` or `hin`, point it at the directory containing the corresponding `.traineddata` files. |
| `LIFEGRAPH_VAULT_KEY` | Optional persistent Fernet key for explicitly protected originals. Keep it in an OS-managed secret or password manager outside the project and backups. |
| `LIFEGRAPH_VAPID_PRIVATE_KEY_FILE` | Optional path to the private PEM used by Web Push. Keep it outside the repository. |
| `LIFEGRAPH_VAPID_SUBJECT` | Optional Web Push contact, such as a valid `mailto:` address. |

The server creates SQLite tables on startup or first use. A separate account database manages local accounts and sessions. SQLite workspace data includes capture and action records, original files, search indexes and reminder occurrences. Stop LifeOS before backing up the entire data directory. Preserve the vault key separately.

## Optional capabilities

- Install the Tesseract executable and the English and Hindi language packs through your platform's package manager or distributor. Confirm availability with `tesseract --version` and `tesseract --list-langs`. Run the image benchmark with `python tests/ocr_benchmark.py`.
- Install `requirements-qr.txt` using the same Python environment for OpenCV server-side QR fallback. The UI can also use browser QR recognition or a pasted supported UPI URI.
- Image and PDF import, PDF text extraction and generation use Pillow and PyMuPDF from the core dependencies.
- For optional Web Push, install `requirements-push.txt`, set both VAPID variables, and enable background push in Notification preferences. The README describes key setup and platform behavior. See [README](../README.md).
- For browser regression testing, install Playwright into the test environment and use installed Microsoft Edge. Run `python tests/browser_acceptance.py`.

## Troubleshooting

- If port 8000 is occupied, set `PORT` to an available local port and reopen the displayed URL.
- If OCR mentions an unavailable engine or language, confirm Tesseract is on the server process's PATH. Use PDF text extraction or correct recognized text in Smart Capture while configuring OCR.
- If camera or speech access is unavailable, use file import and typed commands. If browser notifications are denied, use the in-app notification inbox.
- If an account is required or the session expires, sign in again. Use the same data directory across restarts to retain saved records.
- If PowerShell blocks `npm test`, run `npm.cmd test` to use the Windows command shim.
