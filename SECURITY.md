# Security

## Reporting

Please do not open a public issue for a security problem. Use **Security > Report a vulnerability** on the repository page, so that only the maintainers see it. If that button is missing, open an issue that says only that you found a problem, without the details.

Only the latest version gets fixes.

## What TrueStroke protects against

- **Your art leaving the device.** There is no server. The page's content security policy allows connections only to the place the app was loaded from.
- **Hostile project files.** They are treated as untrusted: known fields are copied one by one, numbers and sizes are limited, file names inside the archive are matched against a fixed list, and nothing in them is run. See [the format](docs/PROJECT_FORMAT.md#safety).
- **Hostile pictures.** They are decoded by the browser's own decoder. Files above 80 MB are refused, and large pictures are reduced before work starts.
- **Script in exported SVG.** Names and colours are escaped, and no script is ever written.

## What it does not protect against

- Someone who can use your browser profile can open your projects. They are not encrypted.
- Clearing the browser's data deletes projects. Export what matters.
- A web host that changes the files it serves. Use one you trust, or run the build yourself.
